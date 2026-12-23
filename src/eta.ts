// The timing record and the measurements built on it.
//
// <tmp>/tiempos.jsonl (the tmp of the checkout where the role works) is an
// append-only log of JSON lines that `abort` keeps:
// - `estimado`: what `next` announced for a role (median and p90, in minutes).
// - `parada`: written by the SubagentStop hook each time a role stops. `inicio`
//   is when that working interval started (the first entry of the subagent's
//   transcript after its previous stop), `fin` when it stopped, `estado` why:
//   DONE (gate OK), QUESTION or BLOCKED (a wait for the user), LIMITE (blocks
//   exhausted, for review). A failed gate is not a stop: the role keeps working.
//   A DONE stop also carries `gate`: the gate executions and the hook's waits for
//   the gate lock that fell inside the run's working intervals (absent in runs
//   recorded before the split).
// - `gate`: written by every `bdd-pipeline gate <rol>` that took the lock: its
//   start, end, outcome and the time of each step that ran.
// - `espera-gate`: written by the hook after waiting for another role's gate.
// A role's run is its stops for one package up to the DONE one: its active time
// is the sum of its working intervals, and the gaps after a non-DONE stop are
// waits for the user, kept apart. History older than the record still counts
// through the gaps between commits.
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, rutaDeCheckout } from './config.ts';
import { MARCA_DE_SALTO } from './salto.ts';

export const REGISTRO = 'tiempos.jsonl';
const MINUTO_MS = 60_000;
const PAUSA_S = 4 * 3600;
const MUESTRAS = 20;
/** A commit made this close to a measured run belongs to it. */
const HOLGURA_MS = MINUTO_MS;

export type Estado = 'DONE' | 'QUESTION' | 'BLOCKED' | 'LIMITE';

export interface Estimado {
	tipo: 'estimado';
	rol: string;
	paquete: string;
	momento: number;
	minutos: number | null;
	hasta: number | null;
}

export interface Parada {
	tipo: 'parada';
	rol: string;
	paquete: string;
	agente: string;
	inicio: number | null;
	fin: number;
	estado: Estado;
	commit?: string;
	/** Only on DONE: the run's active minutes (null when an interval has no start), its waits and the estimate it was launched with. */
	minutos?: number | null;
	esperas?: number;
	estimado?: number | null;
	/** Only on DONE of a complete run: the gate data of the run, for `eta`'s split. */
	gate?: DatosDeGate;
}

export type Evento = Estimado | Parada;

export interface Intervalo {
	inicio: number;
	fin: number;
}

/** `paso` and `fallo` count as gate runs; `reuso` (the whole result of the same commit reused) is gate time but not a run. */
export type ResultadoDeGate = 'paso' | 'fallo' | 'reuso';

/** One execution of a role's gate: its start, end, outcome and the ms of each `gate.steps` name that ran. */
export interface EjecucionDeGate extends Intervalo {
	resultado: ResultadoDeGate;
	pasos: Record<string, number>;
}

export interface DatosDeGate {
	ejecuciones: EjecucionDeGate[];
	/** The hook's waits for the gate lock held by another role's gate. */
	esperas: Intervalo[];
}

export type Medicion = (EjecucionDeGate & { tipo: 'gate'; rol: string }) | (Intervalo & { tipo: 'espera-gate'; rol: string });

export interface Espera {
	rol: string;
	estado: Estado;
	desde: number;
	/** Undefined while the role has not resumed. */
	hasta?: number;
}

export interface Corrida {
	rol: string;
	paquete: string;
	paradas: Parada[];
	cerrada: boolean;
	/** Every working interval has a known start. */
	completa: boolean;
	activoMs: number;
	esperas: Espera[];
	estimado?: number;
	hasta?: number;
}

export function anotarEvento(tmp: string, evento: Evento | Medicion): void {
	mkdirSync(tmp, { recursive: true });
	appendFileSync(join(tmp, REGISTRO), `${JSON.stringify(evento)}\n`);
}

/** The parsed lines of every record given; a line that is not JSON is skipped. */
function lineasDelRegistro(tmps: string[]): { tipo?: unknown }[] {
	const lineas: { tipo?: unknown }[] = [];
	for (const tmp of new Set(tmps)) {
		const ruta = join(tmp, REGISTRO);
		if (!existsSync(ruta)) continue;
		for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
			try {
				const valor = JSON.parse(linea);
				if (valor !== null && typeof valor === 'object') lineas.push(valor);
			} catch {
				// A half-written or foreign line.
			}
		}
	}
	return lineas;
}

/** The events of every record given, oldest first; a line that is not an event is skipped. */
export function leerRegistro(...tmps: string[]): Evento[] {
	const eventos = lineasDelRegistro(tmps).filter((l): l is Evento => l.tipo === 'estimado' || l.tipo === 'parada');
	return eventos.sort((a, b) => momentoDe(a) - momentoDe(b));
}

/** The gate executions and the hook's waits for the gate lock of every record given. */
export function leerMediciones(...tmps: string[]): Medicion[] {
	return lineasDelRegistro(tmps).filter((l): l is Medicion => l.tipo === 'gate' || l.tipo === 'espera-gate');
}

/** The gate data of a run: the role's gate executions and lock waits that started inside one of its working intervals. */
export function datosDeGate(corrida: Corrida, mediciones: Medicion[]): DatosDeGate {
	const tramos = corrida.paradas.flatMap((p) => (p.inicio === null ? [] : [{ inicio: p.inicio, fin: p.fin }]));
	const propias = mediciones.filter((m) => m.rol === corrida.rol && tramos.some((t) => t.inicio <= m.inicio && m.inicio <= t.fin));
	return {
		ejecuciones: propias.flatMap((m) => (m.tipo === 'gate' ? [{ inicio: m.inicio, fin: m.fin, resultado: m.resultado, pasos: m.pasos }] : [])),
		esperas: propias.flatMap((m) => (m.tipo === 'espera-gate' ? [{ inicio: m.inicio, fin: m.fin }] : []))
	};
}

const momentoDe = (evento: Evento) => (evento.tipo === 'parada' ? evento.fin : evento.momento);

function tramosYEsperas(corrida: Corrida, parada: Parada): void {
	const anterior = corrida.paradas.at(-1);
	// Without the next interval's start the wait has no known end: it is left out rather than guessed.
	if (anterior && anterior.estado !== 'DONE' && parada.inicio !== null) corrida.esperas.push({ rol: corrida.rol, estado: anterior.estado, desde: anterior.fin, hasta: parada.inicio });
	corrida.paradas.push(parada);
	if (parada.inicio === null) corrida.completa = false;
	else corrida.activoMs += Math.max(0, parada.fin - parada.inicio);
}

/** The runs of each role and package, in the order they started. */
export function corridas(eventos: Evento[]): Corrida[] {
	const todas: Corrida[] = [];
	const abiertas = new Map<string, Corrida>();
	const estimados = eventos.filter((e): e is Estimado => e.tipo === 'estimado');
	for (const parada of eventos.filter((e): e is Parada => e.tipo === 'parada')) {
		const clave = `${parada.rol}\n${parada.paquete}`;
		let corrida = abiertas.get(clave);
		if (!corrida) {
			const desde = parada.inicio ?? parada.fin;
			const anunciado = estimados.filter((e) => e.rol === parada.rol && e.paquete === parada.paquete && e.momento <= desde).at(-1);
			corrida = { rol: parada.rol, paquete: parada.paquete, paradas: [], cerrada: false, completa: true, activoMs: 0, esperas: [], estimado: anunciado?.minutos ?? undefined, hasta: anunciado?.hasta ?? undefined };
			abiertas.set(clave, corrida);
			todas.push(corrida);
		}
		tramosYEsperas(corrida, parada);
		if (parada.estado === 'DONE') {
			corrida.cerrada = true;
			abiertas.delete(clave);
		}
	}
	return conEsperasAbiertas(todas);
}

/** A run whose last stop was not DONE is waiting for the user since then. */
function conEsperasAbiertas(todas: Corrida[]): Corrida[] {
	for (const corrida of todas) {
		const ultima = corrida.paradas.at(-1);
		if (!corrida.cerrada && ultima) corrida.esperas.push({ rol: corrida.rol, estado: ultima.estado, desde: ultima.fin });
	}
	return todas;
}

export const minutos = (ms: number) => ms / MINUTO_MS;

/** A sample of how long a role took, and when it ended. */
interface Muestra {
	rol: string;
	momento: number;
	minutos: number;
}

function git(dir: string, ...args: string[]): string {
	return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout?.trim() ?? '';
}

const cacheCommits = new Map<string, { head: string; muestras: Muestra[] }>();

/** History before the record: the minutes each commit of each role took, since the previous commit; long gaps are pauses, not work.
 * Author dates, not commit dates: a rebase gives every commit it moves the same commit date, and would make each role take 0 min. */
function muestrasDeCommits(worktree: string): Muestra[] {
	const head = git(worktree, 'rev-parse', 'HEAD');
	if (!head) return [];
	const previo = cacheCommits.get(worktree);
	if (previo && previo.head === head) return previo.muestras;
	const historia = git(worktree, 'log', '--reverse', '-n', '500', '--format=%at%x09%B%x00', 'HEAD').split('\0');
	const muestras: Muestra[] = [];
	let anterior: number | undefined;
	for (const commit of historia) {
		const tab = commit.indexOf('\t');
		if (tab < 0) continue;
		const momento = Number(commit.slice(0, tab));
		const mensaje = commit.slice(tab + 1);
		// A skipped role took no time: counting it would pull the role's usual duration towards zero.
		const rol = mensaje.split('\n').includes(MARCA_DE_SALTO) ? undefined : /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		if (rol && anterior !== undefined && momento >= anterior && momento - anterior < PAUSA_S) muestras.push({ rol, momento: momento * 1000, minutos: (momento - anterior) / 60 });
		anterior = momento;
	}
	cacheCommits.set(worktree, { head, muestras });
	return muestras;
}

/** The minutes each role took, oldest first: measured runs from the record, and commit gaps for what the record does not cover. */
export function muestrasPorRol(worktree: string, eventos: Evento[], roles?: string[]): Map<string, number[]> {
	const medidas = corridas(eventos).filter((c) => c.paradas.some((p) => p.inicio !== null));
	const cerradas = medidas.filter((c) => c.cerrada && c.completa);
	const conteoMedidas = new Map<string, number>();
	for (const c of cerradas) conteoMedidas.set(c.rol, (conteoMedidas.get(c.rol) ?? 0) + 1);
	const suficientes = roles !== undefined && roles.length > 0 && roles.every((r) => (conteoMedidas.get(r) ?? 0) >= MUESTRAS);
	const cubierto = (rol: string, momento: number) =>
		medidas.some((c) => c.rol === rol && Math.min(...c.paradas.flatMap((p) => (p.inicio === null ? [] : [p.inicio]))) - HOLGURA_MS <= momento && momento <= c.paradas.at(-1)!.fin + HOLGURA_MS);
	const deCommits = suficientes ? [] : muestrasDeCommits(worktree).filter((m) => !cubierto(m.rol, m.momento));
	const muestras: Muestra[] = [
		...deCommits,
		...cerradas.map((c) => ({ rol: c.rol, momento: c.paradas.at(-1)!.fin, minutos: minutos(c.activoMs) }))
	].sort((a, b) => a.momento - b.momento);
	const porRol = new Map<string, number[]>();
	for (const { rol, minutos } of muestras) porRol.set(rol, [...(porRol.get(rol) ?? []), minutos]);
	return porRol;
}

export function percentil(valores: number[], p: number): number | undefined {
	if (valores.length === 0) return undefined;
	const orden = [...valores].slice(-MUESTRAS).sort((x, y) => x - y);
	return Math.ceil(orden[Math.min(orden.length - 1, Math.floor(orden.length * p))]);
}

const duracion = (ms: number) => (ms < 2 * MINUTO_MS ? `${Math.round(ms / 1000)} s` : `${Math.round(minutos(ms))} min`);

/**
 * That a gate step took more than twice its usual time (the median of its last passed gates, of any role); undefined
 * when it did not, when the difference is under a minute, or with fewer than five gates to compare with.
 */
export function avisoDeLentitud(paso: string, ms: number, mediciones: Medicion[]): string | undefined {
	const previas = mediciones
		.flatMap((m) => (m.tipo === 'gate' && m.resultado === 'paso' && typeof m.pasos?.[paso] === 'number' ? [{ fin: m.fin, ms: m.pasos[paso] }] : []))
		.sort((a, b) => a.fin - b.fin)
		.slice(-MUESTRAS)
		.map((p) => p.ms);
	const habitual = percentil(previas, 0.5);
	if (habitual === undefined || previas.length < 5 || ms <= 2 * habitual || ms - habitual < MINUTO_MS) return undefined;
	return `${paso} tardó ${duracion(ms)}, más del doble de lo habitual (${duracion(habitual)} en sus últimas ${previas.length} corridas)`;
}

/** The lines of an open file, read by blocks: the entry looked for is usually among the first of many MB. */
function* lineasDe(fd: number): Generator<string> {
	const buf = Buffer.allocUnsafe(64 * 1024);
	let resto = '';
	let leidos: number;
	while ((leidos = readSync(fd, buf, 0, buf.length, null)) > 0) {
		const lineas = (resto + buf.toString('utf8', 0, leidos)).split('\n');
		resto = lineas.pop() ?? '';
		yield* lineas;
	}
	yield resto;
}

/** When an entry of the transcript was written: NaN, which is not after any moment, for a line that does not say it. */
const momentoDeEntrada = (linea: string) => Date.parse(/"timestamp":"([^"]+)"/.exec(linea)?.[1] ?? '');

function cerrar(fd: number): void {
	try {
		closeSync(fd);
	} catch {
		// It was only read.
	}
}

/** The first entry of a subagent's transcript after `despues`: when that working interval started. */
export function inicioDelTranscript(ruta: string | undefined, despues: number): number | null {
	if (!ruta) return null;
	let fd: number | undefined;
	try {
		fd = openSync(ruta, 'r');
		for (const linea of lineasDe(fd)) {
			const momento = momentoDeEntrada(linea);
			if (momento > despues) return momento;
		}
	} catch {
		// No transcript: the interval has no known start.
	} finally {
		if (fd !== undefined) cerrar(fd);
	}
	return null;
}

/** A line a role wrote in progreso.log (not its gate's nor the hook's), with its date rebuilt. */
export interface Paso {
	rol: string;
	momento: number;
}

/**
 * The roles' own lines of a progreso.log. The lines carry only HH:MM: going back from the file's
 * modification time, a line later in the day than the one after it belongs to the day before.
 */
export function pasosDelLog(ruta: string): Paso[] {
	if (!existsSync(ruta)) return [];
	const fin = new Date(statSync(ruta).mtimeMs);
	const dia = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate());
	let siguiente = fin.getHours() * 60 + fin.getMinutes();
	const pasos: Paso[] = [];
	for (const linea of readFileSync(ruta, 'utf8').split('\n').reverse()) {
		const partes = /^(\d\d):(\d\d) ([\w-]+): (.*)$/.exec(linea);
		if (!partes) continue;
		const minutoDelDia = Number(partes[1]) * 60 + Number(partes[2]);
		if (minutoDelDia > siguiente) dia.setDate(dia.getDate() - 1);
		siguiente = minutoDelDia;
		if (/^(gate: |hook SubagentStop: )/.test(partes[4])) continue;
		pasos.push({ rol: partes[3], momento: new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), Number(partes[1]), Number(partes[2])).getTime() });
	}
	return pasos.reverse();
}

/** Where a role stands in its run for a package. */
export interface Avance {
	/** Active milliseconds so far: its closed working intervals plus the one in progress. */
	activoMs: number;
	trabajando: boolean;
	/** The wait for the user still open (the role has not resumed). */
	espera?: Espera;
	/** When the role resumed after its last wait, which closes that wait. */
	reanudado?: number;
}

const minutoDe = (momento: number) => Math.floor(momento / MINUTO_MS);

/**
 * The role's progress: its open run's closed intervals and, when it wrote a progress line after its last
 * stop (or, for a run not started yet, since `desde`, the last commit of its checkout), the interval in
 * progress from that line; `desdeSeguimiento` (a follower's start) replaces that line when given.
 */
export function avanceDelRol(todas: Corrida[], pasos: Paso[], rol: string, paquete: string, desde: number, ahora: number, desdeSeguimiento?: number): Avance {
	const abierta = todas.find((c) => c.rol === rol && c.paquete === paquete && !c.cerrada);
	const cerradoMs = abierta?.activoMs ?? 0;
	const ultima = abierta?.paradas.at(-1)?.fin;
	const propio = pasos.find((p) => p.rol === rol && (ultima === undefined ? minutoDe(p.momento) >= minutoDe(desde) : minutoDe(p.momento) > minutoDe(ultima)));
	const empezo = desdeSeguimiento === undefined ? propio?.momento : Math.max(desdeSeguimiento, ultima ?? 0);
	if (empezo === undefined) return { activoMs: cerradoMs, trabajando: false, espera: abierta?.esperas.at(-1) };
	return { activoMs: cerradoMs + Math.max(0, ahora - empezo), trabajando: true, reanudado: abierta ? empezo : undefined };
}

/**
 * Minutes left for a role that has worked `activo` minutes: up to its median, else up to its p90, else
 * none (it is past its p90 and may end any time). Undefined without history.
 */
export function restante(muestras: number[], activo: number): number | undefined {
	const mediana = percentil(muestras, 0.5);
	const p90 = percentil(muestras, 0.9);
	if (mediana === undefined || p90 === undefined) return undefined;
	if (activo < mediana) return Math.ceil(mediana - activo);
	return Math.max(0, Math.ceil(p90 - activo));
}

export const hora = (momento: number) => new Date(momento).toTimeString().slice(0, 5);

/** «unos N min, cerca de las HH:MM», or «al menos N min» when a role has no history; undefined when none has. */
export function plazo(minutosPorRol: (number | undefined)[], ahora: number): string | undefined {
	const conocidos = minutosPorRol.filter((m) => m !== undefined);
	if (conocidos.length === 0) return undefined;
	const total = conocidos.reduce((suma, m) => suma + m, 0);
	if (conocidos.length < minutosPorRol.length) return `al menos ${total} min`;
	return `unos ${total} min, cerca de las ${hora(ahora + total * MINUTO_MS)}`;
}

/** Like `plazo`, taking the maximum within each parallel stage instead of summing. */
export function plazoPorEtapas(etapas: (number | undefined)[][], ahora: number): string | undefined {
	let total = 0;
	let conAlgunDato = false;
	let faltanDatos = false;
	for (const etapa of etapas) {
		const conocidos = etapa.filter((m): m is number => m !== undefined);
		if (conocidos.length === 0) {
			if (etapa.length > 0) faltanDatos = true;
			continue;
		}
		conAlgunDato = true;
		if (conocidos.length < etapa.length) faltanDatos = true;
		total += Math.max(...conocidos);
	}
	if (!conAlgunDato) return undefined;
	if (faltanDatos) return `al menos ${total} min`;
	return `unos ${total} min, cerca de las ${hora(ahora + total * MINUTO_MS)}`;
}

/** What the role in progress has worked and what is left of it, after «Lleva»; undefined while it has worked under a minute. */
export function textoDelAvance(muestras: number[], activo: number): string | undefined {
	if (activo < 1) return undefined;
	const lleva = `${Math.round(activo)} min de trabajo`;
	const falta = restante(muestras, activo);
	if (falta === undefined) return lleva;
	return falta > 0 ? `${lleva}: le faltan unos ${falta} min` : `${lleva}: pasó su p90 (${percentil(muestras, 0.9)} min), puede terminar en cualquier momento`;
}

export const MOTIVOS: Record<Estado, string> = { QUESTION: 'pregunta', BLOCKED: 'bloqueo', LIMITE: 'revisión tras el límite de bloqueos', DONE: '' };

/** The package's waits for the user, apart from the work: each one closed, and the open one with its start. */
export function textoDeEsperas(todas: Corrida[], paquete: string, ahora: number, reanudados: Map<string, number> = new Map()): string[] {
	return todas
		.filter((c) => c.paquete === paquete)
		.flatMap((c) => c.esperas.map((e) => ({ ...e, hasta: e.hasta ?? (c.cerrada ? undefined : reanudados.get(c.rol)) })))
		.sort((a, b) => a.desde - b.desde)
		.map((e) =>
			e.hasta === undefined
				? `${e.rol}, ${MOTIVOS[e.estado]}, abierta desde las ${hora(e.desde)} (${Math.round(minutos(ahora - e.desde))} min)`
				: `${e.rol}, ${MOTIVOS[e.estado]}, ${Math.round(minutos(e.hasta - e.desde))} min`
		);
}

/** The time of the last commit of a checkout, in ms (0 without one). */
export function ultimoCommit(directorio: string): number {
	return Number(git(directorio, 'log', '-1', '--format=%ct')) * 1000 || 0;
}

const USO = 'uso: bdd-pipeline eta [rol] [--ultimas N]';
const fecha = (momento: number) => {
	const d = new Date(momento);
	const dos = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};
const conSigno = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(Math.round(n))}`;

/** One measured run against its estimate; the run's waits for the user stay apart. */
function lineaDeCorrida(parada: Parada & { minutos: number }): { texto: string; error?: { minutos: number; porcentaje?: number } } {
	const nombre = basename(parada.paquete).replace(/\.md$/, '');
	const esperas = parada.esperas ? `; esperas por vos ${Math.round(parada.esperas)} min aparte` : '';
	const real = `real ${Math.round(parada.minutos)} min`;
	if (parada.estimado === null || parada.estimado === undefined) return { texto: `  ${fecha(parada.fin)} ${nombre}: ${real}, sin estimado${esperas}` };
	const diferencia = parada.minutos - parada.estimado;
	// An estimate of 0 min has no relative error: the error stays in minutes.
	const porcentaje = parada.estimado > 0 ? (diferencia / parada.estimado) * 100 : undefined;
	const relativo = porcentaje === undefined ? '' : ` (${conSigno(porcentaje)}%)`;
	return {
		texto: `  ${fecha(parada.fin)} ${nombre}: estimado ${Math.round(parada.estimado)} min, ${real}, error ${conSigno(diferencia)} min${relativo}${esperas}`,
		error: { minutos: Math.abs(diferencia), porcentaje: porcentaje === undefined ? undefined : Math.abs(porcentaje) }
	};
}

/** A run's split in minutes, unrounded: gate (every execution, reuses included), the hook's lock waits and its steps. */
interface Desglose {
	real: number;
	gate: number;
	esperando: number;
	corridas: number;
	fallidas: number;
	pasos: Map<string, number>;
}

const sumaDeMinutos = (intervalos: Intervalo[]) => minutos(intervalos.reduce((suma, i) => suma + Math.max(0, i.fin - i.inicio), 0));

function desgloseDe(parada: Parada & { minutos: number }): Desglose | undefined {
	if (!parada.gate) return undefined;
	const { ejecuciones, esperas } = parada.gate;
	const corridas = ejecuciones.filter((e) => e.resultado !== 'reuso');
	const pasos = new Map<string, number>();
	for (const e of ejecuciones) for (const [nombre, ms] of Object.entries(e.pasos)) pasos.set(nombre, (pasos.get(nombre) ?? 0) + minutos(ms));
	return { real: parada.minutos, gate: sumaDeMinutos(ejecuciones), esperando: sumaDeMinutos(esperas), corridas: corridas.length, fallidas: corridas.filter((e) => e.resultado === 'fallo').length, pasos };
}

const textoDeEspera = (esperando: number) => (Math.round(esperando) === 0 ? '' : `, esperando otro gate ${Math.round(esperando)} min`);

/** Rule: the gate and wait parts are rounded, the model part takes the difference from the shown real (never below 0); the wait shows only when not 0. */
function lineaDeDesglose(desglose: Desglose | undefined): string {
	if (!desglose) return '    sin desglose';
	const gate = Math.round(desglose.gate);
	const esperando = Math.round(desglose.esperando);
	const modelo = Math.max(0, Math.round(desglose.real) - gate - esperando);
	return `    gate ${gate} min (${desglose.corridas} corridas, ${desglose.fallidas} fallidas), modelo ${modelo} min${textoDeEspera(esperando)}`;
}

const media = (valores: number[]) => valores.reduce((a, b) => a + b, 0) / valores.length;

/** Rule: the step means and the split means over the shown runs that have a split, computed before rounding; none without such runs. */
function resumenDelDesglose(desgloses: Desglose[]): string[] {
	if (desgloses.length === 0) return [];
	const n = desgloses.length;
	const nombres = [...new Set(desgloses.flatMap((d) => [...d.pasos.keys()]))];
	const pasos = nombres.map((nombre) => ({ nombre, media: media(desgloses.map((d) => d.pasos.get(nombre) ?? 0)) })).sort((a, b) => b.media - a.media);
	const gate = media(desgloses.map((d) => d.gate));
	const esperando = media(desgloses.map((d) => d.esperando));
	const real = media(desgloses.map((d) => d.real));
	const modelo = Math.max(0, real - gate - esperando);
	const porcentaje = real > 0 ? Math.round((gate / real) * 100) : 0;
	return [
		...(pasos.length > 0 ? [`  pasos del gate, media por corrida: ${pasos.map((p) => `${p.nombre} ${Math.round(p.media)} min`).join(', ')} en ${n} corridas`] : []),
		`  desglose medio: gate ${Math.round(gate)} min, modelo ${Math.round(modelo)} min${textoDeEspera(esperando)} (${porcentaje}% gate) en ${n} corridas`
	];
}

/** One role in `eta`: its measured runs against their estimates (each with its split), the mean error and the mean split. */
export interface RolDeEta {
	rol: string;
	corridas: { linea: string; desglose: string }[];
	errorMedio?: string;
	resumen: string[];
}

/** What `eta` reports for the last `ultimas` runs of `rol` (every role of the chain without one). */
export interface DatosDeEta {
	ultimas: number;
	roles: RolDeEta[];
}

/** `eta`'s data (spec «eta»): from the DONE stops of the timing record of both checkouts. It writes nothing. */
export function datosDeEta(config: Config, rol: string | undefined, ultimas: number): DatosDeEta {
	const cadena = [...config.roles.specification, ...config.roles.implementation];
	const eventos = leerRegistro(join(rutaDeCheckout(config, config.paths.mainCheckout), config.paths.tmp), join(rutaDeCheckout(config, config.paths.worktree), config.paths.tmp));
	const medidas = eventos.filter((e): e is Parada & { minutos: number } => e.tipo === 'parada' && e.estado === 'DONE' && typeof e.minutos === 'number');
	const roles = (rol ? [rol] : cadena).map((nombre): RolDeEta => {
		const mostradas = medidas.filter((p) => p.rol === nombre).slice(-ultimas);
		const lineas = mostradas.map(lineaDeCorrida);
		const desgloses = mostradas.map(desgloseDe);
		const errores = lineas.flatMap((l) => (l.error ? [l.error] : []));
		const porcentajes = errores.flatMap((e) => (e.porcentaje === undefined ? [] : [e.porcentaje]));
		const relativo = porcentajes.length > 0 ? ` (${Math.round(media(porcentajes))}%)` : '';
		return {
			rol: nombre,
			corridas: lineas.map((l, i) => ({ linea: l.texto, desglose: lineaDeDesglose(desgloses[i]) })),
			...(errores.length > 0 ? { errorMedio: `  error medio: ${Math.round(media(errores.map((e) => e.minutos)))} min${relativo} en ${errores.length} corridas` } : {}),
			resumen: resumenDelDesglose(desgloses.filter((d) => d !== undefined))
		};
	});
	return { ultimas, roles };
}

/** What `eta` prints: a function of its data alone. */
export function textoDeEta(datos: DatosDeEta): string {
	const salida = [`=== Estimado contra real (últimas ${datos.ultimas} corridas por rol) ===`];
	for (const { rol, corridas, errorMedio, resumen } of datos.roles) {
		if (corridas.length === 0) {
			salida.push(`${rol}: sin corridas medidas.`);
			continue;
		}
		salida.push(`${rol}:`, ...corridas.flatMap((c) => [c.linea, c.desglose]), ...(errorMedio ? [errorMedio] : []), ...resumen);
	}
	return `${salida.join('\n')}\n`;
}

/** The arguments of `eta [rol] [--ultimas N]`; undefined when they are not valid. */
export function argumentosDeEta(config: Config, args: string[]): { rol?: string; ultimas: number } | undefined {
	const cadena = [...config.roles.specification, ...config.roles.implementation];
	let ultimas = 5;
	let rol: string | undefined;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--ultimas') {
			ultimas = Number(args[++i]);
			if (!Number.isInteger(ultimas) || ultimas < 1) return undefined;
		} else if (cadena.includes(args[i]) && rol === undefined) rol = args[i];
		else return undefined;
	}
	return { rol, ultimas };
}

/** `bdd-pipeline eta [rol] [--ultimas N]`: whether the estimates hit, from the DONE stops of the timing record. */
export function main(args: string[]): number {
	const config = cargarConfig();
	const argumentos = argumentosDeEta(config, args);
	if (!argumentos) return uso();
	process.stdout.write(textoDeEta(datosDeEta(config, argumentos.rol, argumentos.ultimas)));
	return 0;
}

function uso(): number {
	console.error(USO);
	return 1;
}
