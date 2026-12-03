// bdd-pipeline follow <rol> [minutos estimados] [--continuar] — a role's progress, line by line.
//
// The orchestrator runs it in a Monitor while a role works in the background:
// each output line is a notification. It repeats what the role and its gate
// log in <tmp>/progreso.log and, every 5 minutes, how long the role has been
// running and when the last news came, to tell a slow role from a stuck one. A
// Monitor expires after 30 minutes: with --continuar it resumes from
// <tmp>/seguimiento-<rol>.json, without losing the role's elapsed time nor what
// was logged while nobody was following. If nobody followed for more than an
// hour (the role was interrupted and resumed), the elapsed clock starts again.
//
// The last news is the newest modification among progreso.log and the other
// <tmp>/*.log files written since the follow started (an active qa role writes
// to its own logs). The 5-minute summary is printed only when something changed
// since the previous one (a test counter, or those logs); when nothing did, a
// role past its estimate says «sin actividad» at most every 15 minutes.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, rutaDelProyecto } from './config.ts';

const CADA_LECTURA_MS = 15_000;
const CADA_RESUMEN_MS = 5 * 60_000;
const MINUTO_MS = 60_000;
const PAUSA_MS = 60 * MINUTO_MS;
const CADA_INACTIVIDAD_MS = 15 * MINUTO_MS;

interface Seguimiento {
	start: number;
	lastUpdate: number;
	leido: number;
	/** The last time a follower was alive: a follow that is re-armed after a quiet hour is not a pause. */
	visto?: number;
}

/** Reads a tracking record, accepting the legacy Spanish keys `inicio` and `ultimaNovedad`. */
export function normalizarSeguimiento(crudo: Record<string, unknown>): Seguimiento {
	const { inicio, ultimaNovedad, ...resto } = crudo;
	return { ...resto, start: crudo.start ?? inicio, lastUpdate: crudo.lastUpdate ?? ultimaNovedad } as Seguimiento;
}

const tamano = (ruta: string) => (existsSync(ruta) ? statSync(ruta).size : 0);

export function main(args: string[]): number | void {
	const config = cargarConfig();
	const continuar = args.includes('--continuar');
	const [rol, estimado] = args.filter((a) => a !== '--continuar');
	if (!rol) {
		console.error(`uso: ${config.commands.follow} <rol> [minutos estimados] [--continuar]`);
		return 1;
	}
	const directorio = rutaDelProyecto(config, config.roles.specification.includes(rol) ? config.paths.mainCheckout : config.paths.worktree);
	const carpeta = join(directorio, config.paths.tmp);
	const log = join(carpeta, 'progreso.log');
	const anotado = join(carpeta, `seguimiento-${rol}.json`);

	function estadoInicial(): Seguimiento {
		const nuevo = { start: Date.now(), lastUpdate: Date.now(), leido: tamano(log) };
		if (!continuar || !existsSync(anotado)) return nuevo;
		try {
			const previo = normalizarSeguimiento(JSON.parse(readFileSync(anotado, 'utf8')));
			// Nobody was following for over an hour: the role was interrupted and resumed, so its clock starts now (what was logged meanwhile is still shown).
			return Date.now() - Math.max(previo.lastUpdate, previo.visto ?? 0) > PAUSA_MS ? { ...previo, start: Date.now(), lastUpdate: Date.now() } : previo;
		} catch {
			return nuevo;
		}
	}

	const estado = estadoInicial();

	function anotar(): void {
		mkdirSync(carpeta, { recursive: true });
		// A Monitor can die mid-write: the rename leaves the record whole or as it was. The temporary carries the pid because two followers can overlap when re-armed.
		const temporal = `${anotado}.${process.pid}`;
		writeFileSync(temporal, JSON.stringify(estado));
		renameSync(temporal, anotado);
	}

	function estaVivo(pid: number): boolean {
		try {
			process.kill(pid, 0);
			return true;
		} catch (error) {
			return (error as NodeJS.ErrnoException).code !== 'ESRCH';
		}
	}

	/** A Monitor that died between writing and renaming leaves its temporary: nobody else overwrites it. */
	function borrarTemporalesHuerfanos(): void {
		const prefijo = `seguimiento-${rol}.json.`;
		for (const nombre of readdirSync(carpeta)) {
			if (nombre.startsWith(prefijo) && !estaVivo(Number(nombre.slice(prefijo.length)))) rmSync(join(carpeta, nombre), { force: true });
		}
	}

	function novedades(): string {
		const hasta = tamano(log);
		if (hasta < estado.leido) estado.leido = 0;
		if (hasta === estado.leido) return '';
		const texto = Buffer.alloc(hasta - estado.leido);
		const descriptor = openSync(log, 'r');
		readSync(descriptor, texto, 0, texto.length, estado.leido);
		closeSync(descriptor);
		estado.leido = hasta;
		return texto.toString('utf8');
	}

	/** The tests the role's suite already passed; only a log written during this role counts. */
	function testsPasados(): string {
		const relativa = config.follow.suiteLogs[rol];
		if (!relativa) return '';
		const suite = join(directorio, relativa);
		if (!existsSync(suite) || statSync(suite).mtimeMs < estado.start) return '';
		return `; la suite lleva ${readFileSync(suite, 'utf8').split('✓').length - 1} tests pasados`;
	}

	function mostrarNovedades(): void {
		const texto = novedades();
		estado.visto = Date.now();
		if (texto !== '') {
			estado.lastUpdate = Date.now();
			process.stdout.write(texto);
		}
		anotar();
		if (texto !== '' && liberado(texto)) process.stdout.write('', () => process.exit(0));
	}

	/** The hook logs this line when the role's gate passed and the role may stop: only a line read after the follow started gets here. */
	function liberado(texto: string): boolean {
		return texto.split('\n').some((linea) => new RegExp(`^\\d\\d:\\d\\d ${rol}: hook SubagentStop: gate OK, permitiendo cierre del rol$`).test(linea));
	}

	/** The newest modification among the other logs written since this follow started (an active role writes to its own logs). */
	function otrosLogs(): number {
		if (!existsSync(carpeta)) return 0;
		return readdirSync(carpeta)
			.filter((nombre) => nombre.endsWith('.log') && nombre !== 'progreso.log')
			.map((nombre) => statSync(join(carpeta, nombre)))
			.filter((info) => info.isFile() && info.mtimeMs >= estado.start)
			.reduce((mas, info) => Math.max(mas, info.mtimeMs), 0);
	}

	/** When the role last did something visible: progreso.log or another log of its own; the record's own time if there is no log. */
	function ultimaNovedad(): number {
		const momentos = [existsSync(log) ? statSync(log).mtimeMs : 0, otrosLogs()];
		return Math.max(...momentos) || estado.lastUpdate;
	}

	/** What the previous summary saw: the test counter and the other logs' time. */
	let resumen = { tests: testsPasados(), logs: otrosLogs() };
	let ultimaInactividad: number | undefined;

	function resumir(siempre = false): void {
		const ahora = Date.now();
		const antes = resumen;
		resumen = { tests: testsPasados(), logs: otrosLogs() };
		const lleva = Math.round((ahora - estado.start) / MINUTO_MS);
		const quieto = Math.max(0, Math.round((ahora - ultimaNovedad()) / MINUTO_MS));
		if (siempre || resumen.tests !== antes.tests || resumen.logs > antes.logs) {
			console.log(`${rol}: lleva ${lleva} min${estimado ? ` (estimado ${estimado})` : ''}; última novedad hace ${quieto} min${resumen.tests}`);
			return;
		}
		if (!estimado || lleva <= Number(estimado) || (ultimaInactividad !== undefined && ahora - ultimaInactividad < CADA_INACTIVIDAD_MS)) return;
		ultimaInactividad = ahora;
		console.log(`${rol}: sin actividad desde hace ${quieto} min (lleva ${lleva} min, estimado ${estimado})`);
	}

	anotar();
	borrarTemporalesHuerfanos();
	if (continuar) {
		mostrarNovedades();
		resumir(true);
	}
	setInterval(mostrarNovedades, Number(process.env.BDD_PIPELINE_FOLLOW_POLL_MS) || CADA_LECTURA_MS);
	setInterval(resumir, CADA_RESUMEN_MS);
}
