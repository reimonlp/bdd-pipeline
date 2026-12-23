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
//
// The summary ends with the ETA (see eta.ts): what is left of the role, by its
// active time (the work before its last wait, from the timing record, plus the
// time since the follow started), and of the chain after it. A role that stopped
// with a QUESTION or BLOCKED after the follow started, with no news since, is
// waiting for the user: that line replaces «sin actividad», also every 15 minutes.
import { closeSync, existsSync, type FSWatcher, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, type Config, rutaDeCheckout } from './config.ts';
import { avanceDelRol, corridas, type Espera, hora, leerRegistro, minutos, MOTIVOS, muestrasPorRol, percentil, plazoPorEtapas, restante } from './eta.ts';
import { agruparEnEtapas, grupoParaleloDe, tmpsParalelos, worktreeParalelo } from './paralelo.ts';

const CADA_LECTURA_MS = 15_000;
const CADA_RESUMEN_MS = 5 * 60_000;
const MINUTO_MS = 60_000;
const PAUSA_MS = 60 * MINUTO_MS;
const CADA_INACTIVIDAD_MS = 15 * MINUTO_MS;
/** How often the record says that a follower is alive while there is no news. */
const CADA_VISTO_MS = MINUTO_MS;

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

const mtime = (ruta: string) => (existsSync(ruta) ? statSync(ruta).mtimeMs : 0);

function estaVivo(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ESRCH';
	}
}

/** Where to resume from, in `anotado`: undefined without a record that can be read. */
function leerSeguimiento(anotado: string): Seguimiento | undefined {
	if (!existsSync(anotado)) return undefined;
	try {
		const previo = normalizarSeguimiento(JSON.parse(readFileSync(anotado, 'utf8')));
		if (![previo.start, previo.lastUpdate, previo.leido].every(Number.isFinite)) return undefined;
		// Nobody was following for over an hour: the role was interrupted and resumed, so its clock starts now (what was logged meanwhile is still shown).
		return Date.now() - Math.max(previo.lastUpdate, previo.visto ?? 0) > PAUSA_MS ? { ...previo, start: Date.now(), lastUpdate: Date.now() } : previo;
	} catch {
		return undefined;
	}
}

/** The record of a follow, and what of progreso.log it already showed. */
class Registro {
	readonly estado: Seguimiento;
	readonly log: string;
	private readonly carpeta: string;
	private readonly nombre: string;
	private ultimaEscritura = 0;

	constructor(carpeta: string, rol: string, continuar: boolean) {
		this.carpeta = carpeta;
		this.nombre = `seguimiento-${rol}.json`;
		this.log = join(carpeta, 'progreso.log');
		this.estado = (continuar ? leerSeguimiento(join(carpeta, this.nombre)) : undefined) ?? { start: Date.now(), lastUpdate: Date.now(), leido: tamano(this.log) };
	}

	anotar(): void {
		mkdirSync(this.carpeta, { recursive: true });
		const anotado = join(this.carpeta, this.nombre);
		// A Monitor can die mid-write: the rename leaves the record whole or as it was. The temporary carries the pid because two followers can overlap when re-armed.
		const temporal = `${anotado}.${process.pid}`;
		writeFileSync(temporal, JSON.stringify(this.estado));
		renameSync(temporal, anotado);
		this.ultimaEscritura = Date.now();
	}

	/** A Monitor that died between writing and renaming leaves its temporary: nobody else overwrites it. */
	borrarTemporalesHuerfanos(): void {
		const prefijo = `${this.nombre}.`;
		for (const nombre of readdirSync(this.carpeta)) {
			if (nombre.startsWith(prefijo) && !estaVivo(Number(nombre.slice(prefijo.length)))) rmSync(join(this.carpeta, nombre), { force: true });
		}
	}

	private leerLoNuevo(): string {
		const hasta = tamano(this.log);
		if (hasta < this.estado.leido) this.estado.leido = 0;
		if (hasta === this.estado.leido) return '';
		const texto = Buffer.alloc(hasta - this.estado.leido);
		const descriptor = openSync(this.log, 'r');
		readSync(descriptor, texto, 0, texto.length, this.estado.leido);
		closeSync(descriptor);
		this.estado.leido = hasta;
		return texto.toString('utf8');
	}

	/** Prints what progreso.log got since the last time and returns it. */
	mostrarNovedades(): string {
		const texto = this.leerLoNuevo();
		const ahora = Date.now();
		this.estado.visto = ahora;
		if (texto !== '') {
			this.estado.lastUpdate = ahora;
			process.stdout.write(texto);
			this.anotar();
		} else if (ahora - this.ultimaEscritura >= CADA_VISTO_MS) {
			this.anotar();
		}
		return texto;
	}

	/** The newest modification among the other logs written since this follow started (an active role writes to its own logs). */
	otrosLogs(): number {
		if (!existsSync(this.carpeta)) return 0;
		return readdirSync(this.carpeta)
			.filter((nombre) => nombre.endsWith('.log') && nombre !== 'progreso.log')
			.map((nombre) => statSync(join(this.carpeta, nombre)))
			.filter((info) => info.isFile() && info.mtimeMs >= this.estado.start)
			.reduce((mas, info) => Math.max(mas, info.mtimeMs), 0);
	}

	/** When the role last did something visible: progreso.log or another log of its own; the record's own time if there is no log. */
	ultimaNovedad(): number {
		return Math.max(mtime(this.log), this.otrosLogs()) || this.estado.lastUpdate;
	}
}

/** The tests a suite's log says have passed; only a log written after `desde` counts. It reads the file again only when it changed. */
function contadorDeTests(suite: string | undefined, desde: number): () => string {
	let leido: { mtimeMs: number; size: number; texto: string } | undefined;
	return () => {
		if (suite === undefined || !existsSync(suite)) return '';
		const { mtimeMs, size } = statSync(suite);
		if (mtimeMs < desde) return '';
		if (leido?.mtimeMs !== mtimeMs || leido.size !== size) {
			leido = { mtimeMs, size, texto: `; la suite lleva ${readFileSync(suite, 'utf8').split('✓').length - 1} tests pasados` };
		}
		return leido.texto;
	};
}

/** The checkout a role works in: the main one, the shared worktree or its own one in a parallel group. */
function checkoutsDelRol(config: Config, rol: string): { principal: string; worktree: string; directorio: string } {
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	if (config.roles.specification.includes(rol)) return { principal, worktree, directorio: principal };
	const propio = grupoParaleloDe(config, rol) ? worktreeParalelo(worktree, rol) : undefined;
	return { principal, worktree, directorio: propio && existsSync(propio) ? propio : worktree };
}

/** What the timing record says of the role in progress: its ETA and whether it waits for the user. */
class Tiempos {
	private readonly config: Config;
	private readonly rol: string;
	private readonly registro: Registro;
	private readonly worktree: string;
	private readonly carpetaPrincipal: string;
	private readonly paquete: string;
	/** The role and the ones after it in the chain. */
	private readonly faltan: string[];

	constructor(config: Config, rol: string, registro: Registro, { principal, worktree, directorio }: ReturnType<typeof checkoutsDelRol>) {
		this.config = config;
		this.rol = rol;
		this.registro = registro;
		this.worktree = worktree;
		this.carpetaPrincipal = join(principal, config.paths.tmp);
		const actual = join(directorio, config.paths.tmp, 'paquete-actual');
		this.paquete = existsSync(actual) ? readFileSync(actual, 'utf8').trim() : '';
		const cadena = [...config.roles.specification, ...config.roles.implementation];
		this.faltan = [rol, ...cadena.slice(cadena.indexOf(rol) + 1)];
	}

	private eventos() {
		return leerRegistro(this.carpetaPrincipal, join(this.worktree, this.config.paths.tmp), ...tmpsParalelos(this.config, this.worktree));
	}

	/** «; le faltan unos N min; lo que falta de la cadena: ...», by the role's active time; empty without its history. */
	eta(ahora: number): string {
		const { rol } = this;
		const eventos = this.eventos();
		const porRol = muestrasPorRol(this.worktree, eventos, this.faltan);
		const muestras = (r: string) => porRol.get(r) ?? [];
		const activo = minutos(avanceDelRol(corridas(eventos), [], rol, this.paquete, 0, ahora, this.registro.estado.start).activoMs);
		const falta = restante(muestras(rol), activo);
		if (falta === undefined) return '';
		const delRol = falta > 0 ? `le faltan unos ${falta} min` : `pasó su p90 (${percentil(muestras(rol), 0.9)} min)`;
		const etapas = agruparEnEtapas(this.config, this.faltan).map((etapa) => etapa.map((r) => (r === rol ? falta : percentil(muestras(r), 0.5))));
		return `; ${delRol}; lo que falta de la cadena: ${plazoPorEtapas(etapas, ahora)}`;
	}

	/** The role stopped for the user after the follow started, and nothing happened since. */
	esperando(): Espera | undefined {
		const abierta = corridas(this.eventos()).find((c) => c.rol === this.rol && c.paquete === this.paquete && !c.cerrada);
		const espera = abierta?.esperas.at(-1);
		if (!espera || espera.hasta !== undefined || espera.desde < this.registro.estado.start) return undefined;
		return this.registro.ultimaNovedad() > espera.desde + MINUTO_MS ? undefined : espera;
	}
}

/** The periodic line: a summary when something changed since the previous one, else why the role is quiet. */
class Resumen {
	private readonly rol: string;
	private readonly estimado: string | undefined;
	private readonly registro: Registro;
	private readonly tiempos: Tiempos;
	private readonly tests: () => string;
	/** What the previous summary saw: the test counter and the other logs' time. */
	private visto: { tests: string; logs: number };
	private ultimaInactividad: number | undefined;

	constructor(rol: string, estimado: string | undefined, registro: Registro, tiempos: Tiempos, tests: () => string) {
		this.rol = rol;
		this.estimado = estimado;
		this.registro = registro;
		this.tiempos = tiempos;
		this.tests = tests;
		this.visto = this.mirar();
	}

	private mirar() {
		return { tests: this.tests(), logs: this.registro.otrosLogs() };
	}

	imprimir(siempre = false): void {
		const ahora = Date.now();
		const antes = this.visto;
		this.visto = this.mirar();
		const lleva = Math.round((ahora - this.registro.estado.start) / MINUTO_MS);
		const quieto = Math.max(0, Math.round((ahora - this.registro.ultimaNovedad()) / MINUTO_MS));
		if (siempre || this.visto.tests !== antes.tests || this.visto.logs > antes.logs) {
			console.log(`${this.rol}: lleva ${lleva} min${this.estimado ? ` (estimado ${this.estimado})` : ''}; última novedad hace ${quieto} min${this.visto.tests}${this.tiempos.eta(ahora)}`);
			return;
		}
		const motivo = this.motivoDeLaQuietud(ahora, lleva, quieto);
		if (motivo === undefined || (this.ultimaInactividad !== undefined && ahora - this.ultimaInactividad < CADA_INACTIVIDAD_MS)) return;
		this.ultimaInactividad = ahora;
		console.log(`${this.rol}: ${motivo}`);
	}

	/** It waits for the user, or it is past its estimate; undefined when being quiet is no news. */
	private motivoDeLaQuietud(ahora: number, lleva: number, quieto: number): string | undefined {
		const espera = this.tiempos.esperando();
		if (espera) return `esperando tu respuesta (${MOTIVOS[espera.estado]}) desde las ${hora(espera.desde)}, hace ${Math.round(minutos(ahora - espera.desde))} min; no cuenta en la ETA`;
		if (!this.estimado || lleva <= Number(this.estimado)) return undefined;
		return `sin actividad desde hace ${quieto} min (lleva ${lleva} min, estimado ${this.estimado})`;
	}
}

/** Calls `alCambiar` when progreso.log changes; undefined where the folder cannot be watched: the poll is enough. */
function observar(carpeta: string, alCambiar: () => void): FSWatcher | undefined {
	try {
		const observador = watch(carpeta, (_evento, archivo) => {
			if (!archivo || archivo === 'progreso.log') alCambiar();
		});
		observador.on('error', () => observador.close());
		return observador;
	} catch {
		return undefined;
	}
}

export function main(args: string[]): number | void {
	const config = cargarConfig();
	const continuar = args.includes('--continuar');
	const [rol, estimado] = args.filter((a) => a !== '--continuar');
	if (!rol) {
		console.error(`uso: ${config.commands.follow} <rol> [minutos estimados] [--continuar]`);
		return 1;
	}
	const checkouts = checkoutsDelRol(config, rol);
	const carpeta = join(checkouts.directorio, config.paths.tmp);
	const registro = new Registro(carpeta, rol, continuar);
	const suite = config.follow.suiteLogs[rol];
	const tests = contadorDeTests(suite ? join(checkouts.directorio, suite) : undefined, registro.estado.start);
	const resumen = new Resumen(rol, estimado, registro, new Tiempos(config, rol, registro, checkouts), tests);

	const liberado = new RegExp(`^\\d\\d:\\d\\d ${rol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: hook SubagentStop: gate OK, permitiendo cierre del rol$`, 'm');
	let saliendo = false;
	let observador: FSWatcher | undefined;
	const mostrarNovedades = () => {
		if (saliendo || !liberado.test(registro.mostrarNovedades())) return;
		saliendo = true;
		observador?.close();
		process.stdout.write('', () => process.exit(0));
	};

	registro.anotar();
	registro.borrarTemporalesHuerfanos();
	if (continuar) {
		mostrarNovedades();
		if (saliendo) return;
		resumen.imprimir(true);
	}
	observador = observar(carpeta, mostrarNovedades);
	setInterval(mostrarNovedades, Number(process.env.BDD_PIPELINE_FOLLOW_POLL_MS) || CADA_LECTURA_MS);
	setInterval(() => resumen.imprimir(), CADA_RESUMEN_MS);
}
