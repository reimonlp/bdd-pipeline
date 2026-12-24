// Copies of the project for workers that run side by side (mutate --workers, acceptance-mutate's runner workers).
import { spawnSync } from 'node:child_process';
import { constants as fsConstants, copyFileSync, existsSync, linkSync, lstatSync, readlinkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/**
 * `n` copies of the project in the system's temp dir, for workers that run mutants side by side: what git sees in the
 * working tree (tracked and untracked files, not the ignored ones), plus a link to each top-level ignored entry
 * (node_modules, a virtualenv) except the pipeline's tmp dir and __pycache__, where one worker would run the mutant
 * another one compiled. Outside the project, so its own suite never finds them.
 *
 * The first copy clones from `raiz` with COPYFILE_FICLONE (CoW on Btrfs/XFS/APFS, copy fallback elsewhere) so the
 * working tree is never shared by inode. Additional copies hardlink immutable files from the first copy (same FS,
 * O(1), zero extra space) and materialize independent copies for `noCompartir` (mutated targets and generated dirs).
 */
export function copiasDelProyecto(
	raiz: string,
	n: number,
	excluida: string | undefined,
	noCompartir: Set<string> = new Set(),
	prefijo = 'bdd-pipeline-mutate-'
): { dirs: string[]; borrar: () => void } {
	const base = mkdtempSync(join(tmpdir(), prefijo));
	const borrar = () => rmSync(base, { recursive: true, force: true });
	try {
		return { dirs: llenarCopias(raiz, base, n, excluida, noCompartir), borrar };
	} catch (error) {
		// A copy that failed halfway leaves nothing behind.
		borrar();
		throw error;
	}
}

/** A file as it is: a link git lists as a file (to a directory, or tracked) stays a link instead of being followed. */
function copiar(origen: string, destino: string): void {
	if (lstatSync(origen).isSymbolicLink()) symlinkSync(readlinkSync(origen), destino);
	else copyFileSync(origen, destino, fsConstants.COPYFILE_FICLONE);
}

/** What git sees in the working tree, and the top-level ignored entries that the copies link. */
function entradasDe(raiz: string, excluida: string | undefined): { candidatos: string[]; ignoradas: string[] } {
	const git = (...args: string[]) => spawnSync('git', args, { cwd: raiz, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\0').filter(Boolean);
	const candidatos = git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
	const ignoradas = [...new Set(git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory').map((r) => r.split('/')[0]))].filter(
		(r) => resolve(raiz, r) !== excluida && r !== '__pycache__'
	);
	return { candidatos, ignoradas };
}

/** Creates `dir`, and gives a function that creates the folder of a file in it, once each. */
function asegurarDirs(dir: string): (rutaArchivo: string) => void {
	mkdirSync(dir, { recursive: true });
	const creados = new Set([dir]);
	return (rutaArchivo) => {
		const padre = dirname(rutaArchivo);
		if (creados.has(padre)) return;
		mkdirSync(padre, { recursive: true });
		creados.add(padre);
	};
}

/** Clones the files from the project and gives the ones it copied: git also lists a tracked file that is deleted. */
function clonar(raiz: string, dir: string, archivos: string[]): string[] {
	const asegurar = asegurarDirs(dir);
	return archivos.filter((archivo) => {
		const dst = join(dir, archivo);
		try {
			asegurar(dst);
			copiar(join(raiz, archivo), dst);
			return true;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
			return false;
		}
	});
}

/** The same file in both copies, without its bytes twice; a copy of it where the file system does not link. */
function compartir(origen: string, destino: string): void {
	try {
		linkSync(origen, destino);
	} catch {
		copiar(origen, destino);
	}
}

/** Fills one more copy from the first one. */
function repetir(primero: string, dir: string, archivos: string[], noCompartir: Set<string>): void {
	const asegurar = asegurarDirs(dir);
	const prefijos = [...noCompartir].filter((p) => p.endsWith('/'));
	const esMutable = (archivo: string) => noCompartir.has(archivo) || prefijos.some((p) => archivo.startsWith(p));
	for (const archivo of archivos) {
		const dst = join(dir, archivo);
		asegurar(dst);
		(esMutable(archivo) ? copiar : compartir)(join(primero, archivo), dst);
	}
}

function enlazar(raiz: string, dir: string, ignoradas: string[]): void {
	for (const ignorada of ignoradas) if (!existsSync(join(dir, ignorada))) symlinkSync(join(raiz, ignorada), join(dir, ignorada));
}

function llenarCopias(raiz: string, base: string, n: number, excluida: string | undefined, noCompartir: Set<string>): string[] {
	const { candidatos, ignoradas } = entradasDe(raiz, excluida);
	const dirs = Array.from({ length: n }, (_, i) => join(base, String(i + 1)));
	let copiados: string[] = [];
	for (const [i, dir] of dirs.entries()) {
		if (i === 0) copiados = clonar(raiz, dir, candidatos);
		else repetir(dirs[0], dir, copiados, noCompartir);
		enlazar(raiz, dir, ignoradas);
	}
	return dirs;
}
