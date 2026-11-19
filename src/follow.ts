// bdd-pipeline follow <rol> [minutos estimados] [--continuar] — a role's progress, line by line.
//
// The orchestrator runs it in a Monitor while a role works in the background:
// each output line is a notification. It repeats what the role and its gate
// log in <tmp>/progreso.log and, every 5 minutes, how long the role has been
// running and when the last news came, to tell a slow role from a stuck one. A
// Monitor expires after 30 minutes: with --continuar it resumes from
// <tmp>/seguimiento-<rol>.json, without losing the role's elapsed time nor what
// was logged while nobody was following.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, rutaDelProyecto } from './config.ts';

const CADA_LECTURA_MS = 15_000;
const CADA_RESUMEN_MS = 5 * 60_000;
const MINUTO_MS = 60_000;

interface Seguimiento {
	start: number;
	lastUpdate: number;
	leido: number;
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
			return normalizarSeguimiento(JSON.parse(readFileSync(anotado, 'utf8')));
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
		if (texto === '') return;
		estado.lastUpdate = Date.now();
		process.stdout.write(texto);
		anotar();
	}

	function resumir(): void {
		const lleva = Math.round((Date.now() - estado.start) / MINUTO_MS);
		const quieto = Math.round((Date.now() - estado.lastUpdate) / MINUTO_MS);
		console.log(`${rol}: lleva ${lleva} min${estimado ? ` (estimado ${estimado})` : ''}; última novedad hace ${quieto} min${testsPasados()}`);
	}

	anotar();
	borrarTemporalesHuerfanos();
	if (continuar) {
		mostrarNovedades();
		resumir();
	}
	setInterval(mostrarNovedades, CADA_LECTURA_MS);
	setInterval(resumir, CADA_RESUMEN_MS);
}
