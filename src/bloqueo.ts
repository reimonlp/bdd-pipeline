// The gate's exclusive lock: <tmp>/gate.lock holds {pid, role, since}. Two gates at once
// (the SubagentStop hook and a manual run) share emulator and preview ports and each
// registers the other's collisions as failures.
//
// There are no SIGINT/SIGTERM handlers on purpose: the gate runs its steps with spawnSync,
// which blocks the event loop, so a JS handler would not run until the step ended and would
// replace the default death of the process. A gate killed by a signal leaves a lock whose pid is
// dead, and the next gate takes it over. A normal exit, a failure or an exception release it.
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Bloqueo {
	pid: number;
	role: string;
	since: number;
}

export const CODIGO_OCUPADO = 3;

/** The gate or mutate ran past BDD_PIPELINE_DEADLINE (the hook's time budget): stopped cleanly, not a failure. Same code as timeout(1). */
export const CODIGO_SIN_TIEMPO = 124;

/** The time BDD_PIPELINE_DEADLINE (epoch ms) set, if any. */
export function plazo(): number | undefined {
	const valor = Number(process.env.BDD_PIPELINE_DEADLINE);
	return Number.isFinite(valor) && valor > 0 ? valor : undefined;
}

export const sinTiempo = (limite = plazo()) => limite !== undefined && Date.now() >= limite;

export function estaVivo(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

function leerBloqueo(ruta: string): Bloqueo | undefined {
	try {
		const datos = JSON.parse(readFileSync(ruta, 'utf8')) as Partial<Bloqueo>;
		return typeof datos.pid === 'number' ? (datos as Bloqueo) : undefined;
	} catch {
		return undefined;
	}
}

const hora = (momento: number) => new Date(momento).toTimeString().slice(0, 5);

const ESPERA_BUF = new Int32Array(new SharedArrayBuffer(4));
const TURNO = /^gate\.lock\.(\d+)-/;

/** The turn files of other live processes in `tmp`; those of dead ones are removed (no process reuses a name). */
function turnosAjenos(tmp: string, propio: string): string[] {
	return readdirSync(tmp).filter((nombre) => {
		const pid = Number(TURNO.exec(nombre)?.[1]);
		if (!pid || nombre === propio) return false;
		if (pid !== process.pid && estaVivo(pid)) return true;
		rmSync(join(tmp, nombre), { force: true });
		return false;
	});
}

/**
 * Waits for the turn to read and replace gate.lock, up to `espera` ms: the path of its turn file, or undefined.
 *
 * Node has no file locks, and checking a lock and then replacing it are two steps: without turns, two gates can find
 * the same dead lock and the slower one removes the lock the other just took. Each process announces itself with a file
 * of its own and only then looks for the others': of two at once, at least one sees the other. The one with the lower
 * name keeps its turn and waits; the other withdraws. Nobody removes the file of a live process, and a dead one's does
 * not count, so a gate killed here blocks nobody.
 */
function pedirTurno(tmp: string, espera: number): string | undefined {
	const turno = `gate.lock.${process.pid}-${randomUUID()}`;
	const ruta = join(tmp, turno);
	const limite = Date.now() + espera;
	let pedido = false;
	for (;;) {
		const otros = turnosAjenos(tmp, turno);
		if (otros.length === 0) {
			if (pedido) return ruta;
			writeFileSync(ruta, '');
			pedido = true;
			continue;
		}
		const vencido = Date.now() >= limite;
		if (pedido && (vencido || otros.some((otro) => otro < turno))) {
			rmSync(ruta, { force: true });
			pedido = false;
		}
		if (vencido) return undefined;
		Atomics.wait(ESPERA_BUF, 0, 0, 10);
	}
}

export type Toma = { tomado: true; liberar: () => void } | { tomado: false; mensaje: string };

/** Takes the lock of the gate directory `tmp`, waiting up to `espera` ms for its turn; a lock of a dead pid is taken over. */
export function tomarBloqueo(tmp: string, role: string, pid: number = process.pid, espera = 5000): Toma {
	mkdirSync(tmp, { recursive: true });
	const ruta = join(tmp, 'gate.lock');
	const turno = pedirTurno(tmp, espera);
	if (!turno) return { tomado: false, mensaje: 'otro gate corre: no pude tomar el bloqueo gate.lock; esperá a que termine' };
	try {
		const otro = leerBloqueo(ruta);
		if (otro && otro.pid !== pid && estaVivo(otro.pid)) {
			return { tomado: false, mensaje: `otro gate corre: ${otro.role} (pid ${otro.pid}, desde ${hora(otro.since)}); esperá a que termine` };
		}
		const propio: Bloqueo = { pid, role, since: Date.now() };
		writeFileSync(turno, JSON.stringify(propio));
		// In one step the lock appears complete, a dead one goes away and the turn ends.
		renameSync(turno, ruta);
	} finally {
		rmSync(turno, { force: true });
	}
	const liberar = () => {
		if (existsSync(ruta) && leerBloqueo(ruta)?.pid === pid) rmSync(ruta, { force: true });
	};
	process.once('exit', liberar);
	return { tomado: true, liberar };
}

/** The holder of the lock in `tmp` if it is alive; a missing, unreadable or dead-pid lock has none. */
export function duenoVivo(tmp: string): Bloqueo | undefined {
	const otro = leerBloqueo(join(tmp, 'gate.lock'));
	return otro && estaVivo(otro.pid) ? otro : undefined;
}

/**
 * The run of `mutate` in progress: <tmp>/mutando.json holds {pid, archivo, copia} and <tmp>/mutando.original the file's
 * original text. A SIGKILL skips mutate's restore, so the next mutate or doctor finds a record whose pid is dead and puts
 * the original back.
 */
export interface Mutacion {
	pid: number;
	archivo: string;
	copia: string;
}

const registroDeMutacion = (tmp: string) => join(tmp, 'mutando.json');

export function leerMutacion(tmp: string): Mutacion | undefined {
	try {
		const datos = JSON.parse(readFileSync(registroDeMutacion(tmp), 'utf8')) as Partial<Mutacion>;
		return typeof datos.pid === 'number' && typeof datos.archivo === 'string' && typeof datos.copia === 'string' ? (datos as Mutacion) : undefined;
	} catch {
		return undefined;
	}
}

/** Records the run before the first mutant: the copy first, so a record always has its copy. Returns the release. */
export function registrarMutacion(tmp: string, archivo: string, original: string): () => void {
	const copia = join(tmp, 'mutando.original');
	writeFileSync(copia, original);
	writeFileSync(registroDeMutacion(tmp), JSON.stringify({ pid: process.pid, archivo, copia }));
	return () => {
		rmSync(registroDeMutacion(tmp), { force: true });
		rmSync(copia, { force: true });
	};
}

/** Puts back the original of a run whose process died, and removes its record; the run it restored, if any. */
export function restaurarMutacionHuerfana(tmp: string): Mutacion | undefined {
	const mutacion = leerMutacion(tmp);
	if (!mutacion || estaVivo(mutacion.pid)) return undefined;
	if (existsSync(mutacion.copia)) copyFileSync(mutacion.copia, mutacion.archivo);
	rmSync(registroDeMutacion(tmp), { force: true });
	rmSync(mutacion.copia, { force: true });
	return mutacion;
}
