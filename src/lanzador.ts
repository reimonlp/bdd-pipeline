// How the files `install` writes name this checkout's launcher: a file that may be
// committed does not carry the user name, and a shell reads the path as one word.
import { relative, sep } from 'node:path';

/** `ruta` relative to `home`, or undefined when it is not under it: how a file that may be committed avoids the user name. */
export function relativaAlHome(ruta: string, home: string): string | undefined {
	const bajoElHome = home !== '' && home !== sep && ruta.startsWith(home.endsWith(sep) ? home : `${home}${sep}`);
	return bajoElHome ? relative(home, ruta) : undefined;
}

const PALABRA_DE_SHELL = /^[\p{L}\p{N}_@%+=:,./-]+$/u;
const entreComillas = (texto: string) => texto.replace(/["\\$`]/g, '\\$&');

/**
 * The launcher as a word of a shell command: `"$HOME/<relative path>"` under the user's home, which the shell resolves
 * when it runs, else the absolute path, quoted only when the shell would not take it as it is.
 */
export function lanzadorEnShell(lanzador: string, home: string): string {
	const relativa = relativaAlHome(lanzador, home);
	if (relativa !== undefined) return `"$HOME/${entreComillas(relativa)}"`;
	return PALABRA_DE_SHELL.test(lanzador) ? lanzador : `"${entreComillas(lanzador)}"`;
}
