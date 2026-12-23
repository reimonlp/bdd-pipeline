/** The two reads of the outside world that several commands share: a text file and a git command. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The trimmed text of a file; undefined when it does not exist. */
export function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

/** The text of `nombre` in the first of `directorios` where it is not empty. */
export function leerPrimero(nombre: string, ...directorios: string[]): string | undefined {
	for (const directorio of directorios) {
		const texto = leer(join(directorio, nombre));
		if (texto) return texto;
	}
	return undefined;
}

/** A git command run in `dir`: whether it succeeded and its trimmed output (stdout alone on success, stdout and stderr on failure). */
export function git(dir: string, ...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	const stdout = r.stdout ?? '';
	return { ok: r.status === 0, salida: (r.status === 0 ? stdout : `${stdout}${r.stderr ?? ''}`).trim() };
}

/** The output of a git command in `dir`; empty when it fails (a checkout that does not exist). */
export function salidaDeGit(dir: string, ...args: string[]): string {
	const r = git(dir, ...args);
	return r.ok ? r.salida : '';
}
