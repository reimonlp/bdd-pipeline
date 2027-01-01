// The run of `mutate` in progress. <tmp>/mutando.json holds {pid, archivo, copia, cambios} and lets one run at a time
// mutate in that tmp dir; while a mutant may be in the source, <tmp>/mutando.original (`copia`) has the original text of
// `archivo`. A SIGKILL skips mutate's restore, so the next mutate or doctor finds a record whose pid is dead and puts the
// original back, but only over what that run wrote: work done on the file since then stays.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { estaVivo, pedirTurno } from './bloqueo.ts';

const REGISTRO = 'mutando.json';

/** What a mutant does to the original: line `linea` (1-based) reads `texto`. */
export interface Cambio {
	linea: number;
	texto: string;
}

export interface Mutacion {
	pid: number;
	archivo: string;
	copia: string;
	/** The mutants the file may hold: the one being written and the one before it. The records of older versions have none. */
	cambios?: Cambio[];
}

/** What was done with the file of a run that died. */
export interface Huerfana {
	pid: number;
	archivo: string;
	/** Where the original is, when the file had changed since and was left as it was. */
	conservado?: string;
	/** The mutant it seems to keep then. */
	mutante?: { antes: string; despues: string };
}

export function leer(ruta: string): string | undefined {
	try {
		return readFileSync(ruta, 'utf8');
	} catch {
		return undefined;
	}
}

const leerCambios = (datos: unknown): Cambio[] =>
	Array.isArray(datos) ? datos.filter((cambio) => typeof cambio?.linea === 'number' && typeof cambio.texto === 'string') : [];

function leerMutacion(tmp: string): Mutacion | undefined {
	try {
		const datos = JSON.parse(readFileSync(join(tmp, REGISTRO), 'utf8')) as Partial<Mutacion>;
		if (typeof datos.pid !== 'number' || typeof datos.archivo !== 'string' || typeof datos.copia !== 'string') return undefined;
		const { pid, archivo, copia, cambios } = datos;
		// Changes that cannot be read are none: nothing proves then that the run wrote what the file has.
		return { pid, archivo, copia, cambios: cambios === undefined ? undefined : leerCambios(cambios) };
	} catch {
		return undefined;
	}
}

// A process that reuses the pid of the one that died may be this one.
const enCurso = (mutacion: Mutacion) => mutacion.pid !== process.pid && estaVivo(mutacion.pid);

const conCambio = (original: string, { linea, texto }: Cambio): string =>
	original
		.split('\n')
		.map((actual, i) => (i === linea - 1 ? texto : actual))
		.join('\n');

/** Whether `actual` is something the run wrote: one of its mutants, or the empty file of a write it did not finish. */
function loDejoLaCorrida(actual: string, original: string, cambios: Cambio[] | undefined): boolean {
	return !cambios || actual === '' || cambios.some((cambio) => actual === conCambio(original, cambio));
}

/** The mutant whose line is in `actual` more times than in the original. */
function mutanteQueQueda(actual: string, original: string, cambios: Cambio[]): Huerfana['mutante'] {
	const lineas = original.split('\n');
	const veces = (texto: string, linea: string) => texto.split('\n').filter((l) => l.trim() === linea.trim()).length;
	const queda = cambios.find(({ texto }) => veces(actual, texto) > veces(original, texto));
	return queda && { antes: (lineas[queda.linea - 1] ?? '').trim(), despues: queda.texto.trim() };
}

/** Keeps `original` in the tmp dir, next to the ones kept before. */
function conservar(tmp: string, original: string): string {
	const base = join(tmp, 'mutando.conservado');
	let ruta = base;
	for (let n = 2; existsSync(ruta) && leer(ruta) !== original; n++) ruta = `${base}-${n}`;
	writeFileSync(ruta, original);
	return ruta;
}

function reponer(tmp: string, { pid, archivo, copia, cambios }: Mutacion): Huerfana | undefined {
	const original = leer(copia);
	const actual = leer(archivo);
	// Without its copy the run had not written any mutant yet.
	if (original === undefined || actual === original) return undefined;
	if (actual === undefined || !loDejoLaCorrida(actual, original, cambios)) {
		return { pid, archivo, conservado: conservar(tmp, original), mutante: mutanteQueQueda(actual ?? '', original, cambios ?? []) };
	}
	writeFileSync(archivo, original);
	return { pid, archivo };
}

/** Ends the record of a run that died, if it is still there. Only with the turn. */
function cerrarHuerfana(tmp: string): Huerfana | undefined {
	const mutacion = leerMutacion(tmp);
	if (!mutacion || enCurso(mutacion)) return undefined;
	const huerfana = reponer(tmp, mutacion);
	rmSync(join(tmp, REGISTRO), { force: true });
	rmSync(mutacion.copia, { force: true });
	return huerfana;
}

/** Puts back the original of a run whose process died, and removes its record; undefined when there was nothing to do. */
export function restaurarMutacionHuerfana(tmp: string): Huerfana | undefined {
	const mutacion = leerMutacion(tmp);
	if (!mutacion || enCurso(mutacion)) return undefined;
	const turno = pedirTurno(tmp, REGISTRO, 5000);
	if (!turno) return undefined;
	try {
		return cerrarHuerfana(tmp);
	} finally {
		rmSync(turno, { force: true });
	}
}

/** Says that the file was left as it was. `nombrar` gives the paths as the command that says it does. */
export function avisoDeConservada({ pid, archivo, conservado, mutante }: Huerfana & { conservado: string }, nombrar = (ruta: string) => ruta): string {
	const resto = mutante ? `, y parece conservar su mutante («${mutante.despues}», antes «${mutante.antes}»)` : '';
	return `no restauré ${nombrar(archivo)}: cambió después de que murió la corrida que lo mutaba (pid ${pid})${resto}; el original quedó en ${nombrar(conservado)}`;
}

/** The record of the run that took it. */
export interface RegistroTomado {
	/** Before writing a mutant in `archivo`: from here on, a run that dies leaves what is needed to put it back. */
	anotar: (archivo: string, original: string, cambio: Cambio) => void;
	/** The file is as it was. */
	restaurado: () => void;
	/** Removes the record, unless a file could not be put back: then the next run does it. */
	liberar: () => void;
}

export type TomaDeRegistro = { tomado: true; registro: RegistroTomado; huerfana?: Huerfana } | { tomado: false; otra?: Mutacion };

function abrirRegistro(tmp: string): RegistroTomado {
	const ruta = join(tmp, REGISTRO);
	const copia = join(tmp, 'mutando.original');
	// Named as a turn, so that the next one to ask for it removes the file of a process that died writing it.
	const escribir = (destino: string, contenido: string) => {
		const temporal = `${ruta}.${process.pid}-${randomUUID()}`;
		mkdirSync(tmp, { recursive: true });
		writeFileSync(temporal, contenido);
		renameSync(temporal, destino);
	};
	let actual: string | undefined;
	let anterior: Cambio | undefined;
	let sucio = false;
	return {
		anotar: (archivo, original, cambio) => {
			// A record never has the copy of another file: between two files it has none, and nothing is mutated then.
			if (archivo !== actual) rmSync(copia, { force: true });
			const cambios = archivo === actual && anterior ? [anterior, cambio] : [cambio];
			escribir(ruta, JSON.stringify({ pid: process.pid, archivo, copia, cambios } satisfies Mutacion));
			// The suite may have emptied the tmp dir.
			if (!existsSync(copia)) escribir(copia, original);
			actual = archivo;
			anterior = cambio;
			sucio = true;
		},
		restaurado: () => {
			sucio = false;
		},
		liberar: () => {
			if (sucio || leerMutacion(tmp)?.pid !== process.pid) return;
			rmSync(ruta, { force: true });
			rmSync(copia, { force: true });
		}
	};
}

/**
 * Takes the record for this run before it reads any original, so two runs never mutate at once nor take the other's
 * mutant for an original. The file of a run that died is put back first.
 */
export function tomarRegistro(tmp: string, archivo: string): TomaDeRegistro {
	const turno = pedirTurno(tmp, REGISTRO, 5000);
	if (!turno) return { tomado: false };
	try {
		const otra = leerMutacion(tmp);
		if (otra && enCurso(otra)) return { tomado: false, otra };
		const huerfana = cerrarHuerfana(tmp);
		const copia = join(tmp, 'mutando.original');
		rmSync(copia, { force: true });
		writeFileSync(turno, JSON.stringify({ pid: process.pid, archivo, copia, cambios: [] } satisfies Mutacion));
		renameSync(turno, join(tmp, REGISTRO));
		const registro = abrirRegistro(tmp);
		process.once('exit', registro.liberar);
		return { tomado: true, registro, huerfana };
	} finally {
		rmSync(turno, { force: true });
	}
}
