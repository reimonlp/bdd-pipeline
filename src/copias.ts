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

function llenarCopias(raiz: string, base: string, n: number, excluida: string | undefined, noCompartir: Set<string>): string[] {
	const git = (...args: string[]) => spawnSync('git', args, { cwd: raiz, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\0').filter(Boolean);
	const candidatos = git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
	const ignoradas = [...new Set(git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory').map((r) => r.split('/')[0]))].filter(
		(r) => resolve(raiz, r) !== excluida && r !== '__pycache__'
	);
	const dirs = Array.from({ length: n }, (_, i) => join(base, String(i + 1)));
	const prefijos = [...noCompartir].filter((p) => p.endsWith('/'));
	const esMutable = (archivo: string) => noCompartir.has(archivo) || prefijos.some((p) => archivo.startsWith(p));

	const asegurarDirs = (dir: string) => {
		const creados = new Set<string>();
		mkdirSync(dir, { recursive: true });
		creados.add(dir);
		return (rutaArchivo: string) => {
			const padre = dirname(rutaArchivo);
			if (!creados.has(padre)) {
				mkdirSync(padre, { recursive: true });
				creados.add(padre);
			}
		};
	};

	const copiados: string[] = [];
	const primero = dirs[0];
	if (primero) {
		const asegurar = asegurarDirs(primero);
		for (const archivo of candidatos) {
			const dst = join(primero, archivo);
			try {
				asegurar(dst);
				copiar(join(raiz, archivo), dst);
				copiados.push(archivo);
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
			}
		}
		for (const ignorada of ignoradas) if (!existsSync(join(primero, ignorada))) symlinkSync(join(raiz, ignorada), join(primero, ignorada));
	}

	for (let i = 1; i < dirs.length; i++) {
		const dir = dirs[i];
		const asegurar = asegurarDirs(dir);
		for (const archivo of copiados) {
			const src = join(primero, archivo);
			const dst = join(dir, archivo);
			asegurar(dst);
			if (esMutable(archivo)) {
				copiar(src, dst);
			} else {
				try {
					linkSync(src, dst);
				} catch {
					copiar(src, dst);
				}
			}
		}
		for (const ignorada of ignoradas) if (!existsSync(join(dir, ignorada))) symlinkSync(join(raiz, ignorada), join(dir, ignorada));
	}
	return dirs;
}
