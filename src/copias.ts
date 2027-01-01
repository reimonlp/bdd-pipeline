// Copies of the project for workers that run side by side (mutate --workers, acceptance-mutate's runner workers).
import { spawnSync } from 'node:child_process';
import { constants as fsConstants, copyFileSync, existsSync, lstatSync, readlinkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/**
 * `n` copies of the project in the system's temp dir, for workers that run mutants side by side: what git sees in the
 * working tree (tracked and untracked files, not the ignored ones), plus a link to each top-level ignored entry
 * (node_modules, a virtualenv) except the pipeline's tmp dir and __pycache__, where one worker would run the mutant
 * another one compiled. Outside the project, so its own suite never finds them.
 *
 * No file is shared by inode, neither with the project nor between copies: a suite can write in any of them. Each file is
 * cloned with COPYFILE_FICLONE (CoW on Btrfs/XFS/APFS, a copy elsewhere), and the other copies are made from the first
 * one, so all of them have the project as it was at one moment.
 */
export function copiasDelProyecto(
	raiz: string,
	n: number,
	excluida: string | undefined,
	prefijo = 'bdd-pipeline-mutate-'
): { dirs: string[]; borrar: () => void } {
	const base = mkdtempSync(join(tmpdir(), prefijo));
	const borrar = () => rmSync(base, { recursive: true, force: true });
	try {
		return { dirs: llenarCopias(raiz, base, n, excluida), borrar };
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
	mkdirSync(dir);
	const creados = new Set([dir]);
	return (rutaArchivo) => {
		const padre = dirname(rutaArchivo);
		if (creados.has(padre)) return;
		mkdirSync(padre, { recursive: true });
		creados.add(padre);
	};
}

/** Clones the files of `raiz` in `dir` and gives the ones it copied: git also lists a tracked file that is deleted. */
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

function enlazar(raiz: string, dir: string, ignoradas: string[]): void {
	for (const ignorada of ignoradas) if (!existsSync(join(dir, ignorada))) symlinkSync(join(raiz, ignorada), join(dir, ignorada));
}

function llenarCopias(raiz: string, base: string, n: number, excluida: string | undefined): string[] {
	const { candidatos, ignoradas } = entradasDe(raiz, excluida);
	const dirs = Array.from({ length: n }, (_, i) => join(base, String(i + 1)));
	let archivos = candidatos;
	for (const [i, dir] of dirs.entries()) {
		archivos = clonar(i === 0 ? raiz : dirs[0], dir, archivos);
		enlazar(raiz, dir, ignoradas);
	}
	return dirs;
}
