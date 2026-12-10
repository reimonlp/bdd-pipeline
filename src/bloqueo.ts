// The gate's exclusive lock: <tmp>/gate.lock holds {pid, role, since}. Two gates at once
// (the SubagentStop hook and a manual run) share emulator and preview ports and each
// registers the other's collisions as failures.
//
// There are no SIGINT/SIGTERM handlers on purpose: the gate runs its steps with spawnSync,
// which blocks the event loop, so a JS handler would not run until the step ended and would
// replace the default death of the process. A gate killed by a signal leaves a lock whose pid is
// dead, and the next gate takes it over. A normal exit, a failure or an exception release it.
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

export function leerBloqueo(ruta: string): Bloqueo | undefined {
	try {
		const datos = JSON.parse(readFileSync(ruta, 'utf8')) as Partial<Bloqueo>;
		return typeof datos.pid === 'number' ? (datos as Bloqueo) : undefined;
	} catch {
		return undefined;
	}
}

const hora = (momento: number) => new Date(momento).toTimeString().slice(0, 5);

/** Creates the lock file only if it does not exist. */
function crear(ruta: string, bloqueo: Bloqueo): boolean {
	try {
		const descriptor = openSync(ruta, 'wx');
		closeSync(descriptor);
		writeFileSync(ruta, JSON.stringify(bloqueo));
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
		throw error;
	}
}

export type Toma = { tomado: true; liberar: () => void } | { tomado: false; mensaje: string };

/** Takes the lock of the gate directory `tmp`; a lock of a dead pid is taken over. */
export function tomarBloqueo(tmp: string, role: string, pid: number = process.pid): Toma {
	mkdirSync(tmp, { recursive: true });
	const ruta = join(tmp, 'gate.lock');
	const propio: Bloqueo = { pid, role, since: Date.now() };
	for (let intento = 0; intento < 2; intento++) {
		if (crear(ruta, propio)) {
			const liberar = () => {
				if (existsSync(ruta) && leerBloqueo(ruta)?.pid === pid) rmSync(ruta, { force: true });
			};
			process.once('exit', liberar);
			return { tomado: true, liberar };
		}
		const otro = leerBloqueo(ruta);
		if (otro && otro.pid !== pid && estaVivo(otro.pid)) {
			return { tomado: false, mensaje: `otro gate corre: ${otro.role} (pid ${otro.pid}, desde ${hora(otro.since)}); esperá a que termine` };
		}
		rmSync(ruta, { force: true });
	}
	return { tomado: false, mensaje: 'otro gate corre: no pude tomar el bloqueo gate.lock; esperá a que termine' };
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
