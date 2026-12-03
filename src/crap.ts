// CRAP step helpers: what crapper's own report says about the worst functions, and putting its snapshot back.
//
// crapper rewrites `.metrics/crap.edn` on every analysis and prints its table worst first, so the gate's
// tail of the output shows the best functions and hides the offenders. On a failing step the gate runs
// crapper again on the coverage the first run left (`--use-existing-coverage`) and prints the worst rows.
// The table has function, namespace (module path), CC, coverage and CRAP; crapper reports no file or line.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

type Correr = (comando: string) => { ok: boolean; salida: string };

const SNAPSHOT = '.metrics/crap.edn';
const MAX_LINEAS = 8;
const FILA = /^(\S.*?)\s+(\S+)\s+(\d+)\s+(N\/A|\s*[\d.]+%)\s+(N\/A|[\d.]+)\s*$/;

/** The snapshot as the gate found it; `restaurar` puts it back (or removes what crapper created). */
export function guardarSnapshot(): () => void {
	const antes = existsSync(SNAPSHOT) ? readFileSync(SNAPSHOT) : undefined;
	return () => {
		if (antes === undefined) rmSync(SNAPSHOT, { force: true });
		else if (!existsSync(SNAPSHOT) || !readFileSync(SNAPSHOT).equals(antes)) writeFileSync(SNAPSHOT, antes);
	};
}

/** The same crapper command, reading the coverage already on disk instead of regenerating it. */
export function comandoSobreCoberturaExistente(comando: string): string {
	const sin = comando.replace(/\s--coverage-command\s+('[^']*'|"[^"]*"|\S+)/, ' --use-existing-coverage');
	return sin.includes('--use-existing-coverage') ? sin : `${comando} --use-existing-coverage`;
}

/** A line per function above the command's `--threshold`, worst first, ready to append to the failure output; empty if none. */
export function ofensoresDeCrap(comando: string, correr: Correr): string {
	const umbral = Number(/--threshold[= ](\d+(?:\.\d+)?)/.exec(comando)?.[1] ?? 0);
	const { salida } = correr(comandoSobreCoberturaExistente(comando));
	const peores = salida
		.split('\n')
		.map((linea) => FILA.exec(linea))
		.filter((m): m is RegExpExecArray => m !== null && m[5] !== 'N/A' && Number(m[5]) > umbral)
		.sort((a, b) => Number(b[5]) - Number(a[5]))
		.slice(0, MAX_LINEAS - 1);
	if (peores.length === 0) return '';
	const filas = peores.map((m) => `  ${m[2]}: ${m[1]} — CRAP ${m[5]}, complejidad ${m[3]}, cobertura ${m[4].trim()}`);
	return `\nlas peores funciones (CRAP > ${umbral}):\n${filas.join('\n')}`;
}
