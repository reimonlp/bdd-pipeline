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
// A role's run is its stops for one package up to the DONE one: its active time
// is the sum of its working intervals, and the gaps after a non-DONE stop are
// waits for the user, kept apart. History older than the record still counts
// through the gaps between commits.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
}

export type Evento = Estimado | Parada;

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

export function anotarEvento(tmp: string, evento: Evento): void {
	mkdirSync(tmp, { recursive: true });
	appendFileSync(join(tmp, REGISTRO), `${JSON.stringify(evento)}\n`);
}

/** The events of every record given, oldest first; a line that is not an event is skipped. */
export function leerRegistro(...tmps: string[]): Evento[] {
	const eventos: Evento[] = [];
	for (const tmp of new Set(tmps)) {
		const ruta = join(tmp, REGISTRO);
		if (!existsSync(ruta)) continue;
		for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
			try {
				const evento = JSON.parse(linea) as Evento;
				if (evento.tipo === 'estimado' || evento.tipo === 'parada') eventos.push(evento);
			} catch {
				// A half-written or foreign line.
			}
		}
	}
	return eventos.sort((a, b) => momentoDe(a) - momentoDe(b));
}

const momentoDe = (evento: Evento) => (evento.tipo === 'parada' ? evento.fin : evento.momento);

function tramosYEsperas(corrida: Corrida, parada: Parada): void {
	const anterior = corrida.paradas.at(-1);
	if (anterior && anterior.estado !== 'DONE') corrida.esperas.push({ rol: corrida.rol, estado: anterior.estado, desde: anterior.fin, hasta: parada.inicio ?? undefined });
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

function git(dir: string, args: string): string {
	return spawnSync('bash', ['-c', `git -C ${dir} ${args}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout?.trim() ?? '';
}

/** History before the record: each run of consecutive commits of one role, since the previous commit; long gaps are pauses, not work. */
function muestrasDeCommits(worktree: string): (Muestra & { commits: number[] })[] {
	const historia = git(worktree, 'log --reverse -n 500 --format=%ct%x09%B%x00 HEAD').split('\0');
	const muestras: (Muestra & { commits: number[] })[] = [];
	let anterior: number | undefined;
	let rolAnterior: string | undefined;
	for (const commit of historia) {
		const tab = commit.indexOf('\t');
		if (tab < 0) continue;
		const momento = Number(commit.slice(0, tab));
		const mensaje = commit.slice(tab + 1);
		// A skipped role took no time: counting it would pull the role's usual duration towards zero.
		const rol = mensaje.split('\n').includes(MARCA_DE_SALTO) ? undefined : /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		const hueco = anterior !== undefined && momento - anterior < PAUSA_S ? (momento - anterior) / 60 : undefined;
		const ultima = muestras.at(-1);
		if (rol && rol === rolAnterior && ultima?.rol === rol) {
			ultima.minutos += hueco ?? 0;
			ultima.momento = momento * 1000;
			ultima.commits.push(momento * 1000);
		} else if (rol && hueco !== undefined) muestras.push({ rol, momento: momento * 1000, minutos: hueco, commits: [momento * 1000] });
		anterior = momento;
		rolAnterior = rol;
	}
	return muestras;
}

/** The minutes each role took, oldest first: measured runs from the record, and commit gaps for what the record does not cover. */
export function muestrasPorRol(worktree: string, eventos: Evento[]): Map<string, number[]> {
	const medidas = corridas(eventos).filter((c) => c.paradas.some((p) => p.inicio !== null));
	const cubierto = (rol: string, momento: number) =>
		medidas.some((c) => c.rol === rol && Math.min(...c.paradas.flatMap((p) => (p.inicio === null ? [] : [p.inicio]))) - HOLGURA_MS <= momento && momento <= c.paradas.at(-1)!.fin + HOLGURA_MS);
	const muestras: Muestra[] = [
		...muestrasDeCommits(worktree).filter((m) => !m.commits.some((momento) => cubierto(m.rol, momento))),
		...medidas.filter((c) => c.cerrada && c.completa).map((c) => ({ rol: c.rol, momento: c.paradas.at(-1)!.fin, minutos: minutos(c.activoMs) }))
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

/** The first entry of a subagent's transcript after `despues`: when that working interval started. */
export function inicioDelTranscript(ruta: string | undefined, despues: number): number | null {
	if (!ruta) return null;
	try {
		for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
			const momento = Date.parse(/"timestamp":"([^"]+)"/.exec(linea)?.[1] ?? '');
			if (!Number.isNaN(momento) && momento > despues) return momento;
		}
	} catch {
		// No transcript: the interval has no known start.
	}
	return null;
}
