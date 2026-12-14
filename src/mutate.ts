// bdd-pipeline mutate <archivo...> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>] [--skip-baseline] [--timeout <dur>] [--lcov <ruta>] [--no-lcov] [--related] [--runner <process|vitest>]
// Lightweight, zero-dependency token-level mutation engine inspired by Uncle Bob's mutate.py.
// Generates atomic defect mutants, executes tests, and verifies test assertions bite.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, tmpdir } from 'node:os';
import { appendFileSync, constants as fsConstants, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODIGO_OCUPADO, CODIGO_SIN_TIEMPO, estaVivo, leerMutacion, plazo, registrarMutacion, restaurarMutacionHuerfana, sinTiempo } from './bloqueo.ts';
import { cargarConfig, encontrarConfig } from './config.ts';
import { commitBaseDeLaFeature, usar } from './gate.ts';
import type { MensajeAlWorker, OpcionesVitestWorker, RespuestaDelWorker } from './mutate-vitest-worker.ts';

const VITEST_WORKER = fileURLToPath(new URL('./mutate-vitest-worker.ts', import.meta.url));

/** The signals of a killed process group: the run stops and restores the file instead of leaving a mutant in the source. */
const INTERRUPCIONES = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

export interface Mutante {
	linea: number; // 1-based
	col: number; // 0-based
	original: string;
	reemplazo: string;
	etiqueta: string;
}

const OP_REEMPLAZOS: [RegExp, string, string][] = [
	[/(?<![<>=!])<=(?![=])/g, '<', 'comparación'],
	[/(?<![<>=!])>=(?![=])/g, '>', 'comparación'],
	[/(?<![<>=!])<(?![=])/g, '<=', 'comparación'],
	[/(?<![<>=!])>(?![=])/g, '>=', 'comparación'],
	[/===/g, '!==', 'igualdad estricta'],
	[/!==/g, '===', 'desigualdad estricta'],
	[/(?<![<>=!])==(?![=])/g, '!=', 'igualdad'],
	[/(?<![<>=!])!=(?![=])/g, '==', 'desigualdad'],
	[/(?<![<>=!+-])\+(?![+=])/g, '-', 'aritmética'],
	[/(?<![<>=!+-])-(?![-=])/g, '+', 'aritmética'],
	[/(?<![<>=!*])\*(?![*=])/g, '/', 'aritmética'],
	[/(?<![<>=!/])\/(?![/=])/g, '*', 'aritmética'],
	[/\btrue\b/g, 'false', 'booleano'],
	[/\bfalse\b/g, 'true', 'booleano'],
	[/&&/g, '||', 'lógico'],
	[/\|\|/g, '&&', 'lógico']
];

/** Characters after which a `/` opens a regex literal instead of dividing. */
const ANTES_DE_REGEX = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const PALABRAS_ANTES_DE_REGEX = /\b(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * Which characters of the source are code: string, template and regex literals and comments are not, so their
 * contents are never mutated. The `${…}` holes of a template are code again.
 */
export function mascaraDeCodigo(codigo: string): boolean[] {
	const esCodigo = new Array<boolean>(codigo.length).fill(true);
	// Each open template remembers the brace depth of its current `${` hole.
	const plantillas: number[] = [];
	let llaves = 0;
	let anterior = '';
	const literal = (desde: number, hasta: number) => esCodigo.fill(false, desde, Math.min(hasta, codigo.length));
	let i = 0;
	const cerrarCadena = (cierre: string) => {
		let j = i + 1;
		while (j < codigo.length && codigo[j] !== cierre && codigo[j] !== '\n') j += codigo[j] === '\\' ? 2 : 1;
		return j + 1;
	};
	// The text of a template from `desde` to its end or to its next `${` hole.
	const recorrerPlantilla = (desde: number) => {
		let j = desde;
		while (j < codigo.length && codigo[j] !== '`' && !(codigo[j] === '$' && codigo[j + 1] === '{')) j += codigo[j] === '\\' ? 2 : 1;
		if (codigo[j] === '`') {
			literal(desde, j + 1);
			return j + 1;
		}
		literal(desde, j + 2);
		plantillas.push(llaves);
		return j + 2;
	};
	while (i < codigo.length) {
		const c = codigo[i];
		if (c === '/' && codigo[i + 1] === '/') {
			const fin = codigo.indexOf('\n', i);
			literal(i, fin === -1 ? codigo.length : fin);
			i = fin === -1 ? codigo.length : fin;
		} else if (c === '/' && codigo[i + 1] === '*') {
			const fin = codigo.indexOf('*/', i + 2);
			const hasta = fin === -1 ? codigo.length : fin + 2;
			literal(i, hasta);
			i = hasta;
		} else if (c === "'" || c === '"') {
			const hasta = cerrarCadena(c);
			literal(i, hasta);
			i = hasta;
			anterior = c;
		} else if (c === '`') {
			literal(i, i + 1);
			i = recorrerPlantilla(i + 1);
			anterior = '`';
		} else if (c === '/' && (anterior === '' || ANTES_DE_REGEX.has(anterior) || PALABRAS_ANTES_DE_REGEX.test(codigo.slice(0, i).trimEnd()))) {
			let j = i + 1;
			let clase = false;
			while (j < codigo.length && codigo[j] !== '\n' && (clase || codigo[j] !== '/')) {
				if (codigo[j] === '\\') j++;
				else if (codigo[j] === '[') clase = true;
				else if (codigo[j] === ']') clase = false;
				j++;
			}
			j++;
			while (j < codigo.length && /[a-z]/i.test(codigo[j])) j++;
			literal(i, j);
			i = j;
			anterior = '/re';
		} else if (c === '}' && plantillas.length > 0 && plantillas[plantillas.length - 1] === llaves) {
			plantillas.pop();
			literal(i, i + 1);
			i = recorrerPlantilla(i + 1);
			anterior = '`';
		} else {
			if (c === '{') llaves++;
			else if (c === '}') llaves--;
			if (!/\s/.test(c)) anterior = c;
			i++;
		}
	}
	return esCodigo;
}

export function generarMutantes(codigo: string): Mutante[] {
	const mutantes: Mutante[] = [];
	const lineas = codigo.split('\n');
	const esCodigo = mascaraDeCodigo(codigo);
	let inicio = 0;

	for (let i = 0; i < lineas.length; i++, inicio += lineas[i - 1].length + 1) {
		const numLinea = i + 1;
		const linea = lineas[i];

		// Shell and Python comments: the lexer reads JavaScript only.
		if (linea.trim().startsWith('#')) continue;

		// 1. Operadores y booleanos, only where the lexer sees code
		for (const [regex, reemplazo, etiqueta] of OP_REEMPLAZOS) {
			regex.lastIndex = 0;
			let match: RegExpExecArray | null;
			while ((match = regex.exec(linea)) !== null) {
				const pos = match.index;
				if (!esCodigo[inicio + pos]) continue;

				mutantes.push({
					linea: numLinea,
					col: pos,
					original: match[0],
					reemplazo,
					etiqueta
				});
			}
		}

		// 2. Mutación de return: `return <expr>` -> `return undefined` (si no es ya void)
		const col = linea.indexOf('return ');
		if (col !== -1 && esCodigo[inicio + col] && /^\s*return\s+[^;]+;?$/.test(linea) && !/^\s*return\s+(undefined|null|None|false|true);?$/.test(linea)) {
			mutantes.push({
				linea: numLinea,
				col,
				original: linea.trim(),
				reemplazo: 'return undefined;',
				etiqueta: 'retorno'
			});
		}
	}

	return mutantes;
}

/** The lines of the file added or changed since `ref`, from the hunks of `git diff -U0`. */
function lineasCambiadas(archivo: string, ref: string, cwd: string): { lineas: Set<number> } | { error: string } {
	const r = spawnSync('git', ['diff', '-U0', '--no-color', ref, '--', archivo], { cwd, encoding: 'utf8' });
	if (r.status !== 0) return { error: (r.stderr || r.stdout || `git terminó con ${r.status}`).trim() };
	const lineas = new Set<number>();
	for (const [, inicio, cantidad] of r.stdout.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
		for (let n = Number(inicio); n < Number(inicio) + Number(cantidad ?? 1); n++) lineas.add(n);
	}
	return { lineas };
}

/** Each known runner, the words that invoke it, its stop-at-the-first-failure flag and how that flag may already be written. */
const CORTES: { runner: RegExp; flag: string; yaEsta: RegExp; aceptaArchivos: boolean }[] = [
	{ runner: /\bvitest(?:\s+run)?\b/, flag: '--bail 1', yaEsta: /(^|\s)--bail\b/, aceptaArchivos: true },
	{ runner: /\bjest\b/, flag: '--bail', yaEsta: /(^|\s)--bail\b/, aceptaArchivos: true },
	{ runner: /\bmocha\b/, flag: '--bail', yaEsta: /(^|\s)(--bail|-b)\b/, aceptaArchivos: true },
	{ runner: /\bpytest\b/, flag: '-x', yaEsta: /(^|\s)(-x|--exitfirst|--maxfail)\b/, aceptaArchivos: true },
	{ runner: /\b(?:flutter|dart)\s+test\b/, flag: '--fail-fast', yaEsta: /(^|\s)--fail-fast\b/, aceptaArchivos: true },
	{ runner: /\bgo\s+test\b/, flag: '-failfast', yaEsta: /(^|\s)-failfast\b/, aceptaArchivos: false }
];

/**
 * The test command with each known runner told to stop at its first failing test: a mutant only needs the suite to
 * fail, so the rest of the run is wasted. The flag goes right after the runner's words (go reads flags before its
 * packages). A command that names no known runner (a script such as `npm test`) stays as written.
 */
export function conCorteAlPrimerFallo(comando: string): { comando: string; reconocido: boolean } {
	let reconocido = false;
	const partes = comando.split(/(\s*(?:&&|\|\||;|\|)\s*)/).map((parte) => {
		const corte = CORTES.find(({ runner }) => runner.test(parte));
		if (!corte) return parte;
		reconocido = true;
		if (corte.yaEsta.test(parte)) return parte;
		const encontrado = corte.runner.exec(parte)!;
		const fin = encontrado.index + encontrado[0].length;
		return `${parte.slice(0, fin)} ${corte.flag}${parte.slice(fin)}`;
	});
	return { comando: partes.join(''), reconocido };
}

/** Flags of known test runners that take a separate value argument (so the next token is not treated as a file path). */
const FLAGS_CON_VALOR = new Set([
	'--bail', '--project', '--config', '-c', '--root', '--reporter', '--pool', '--maxWorkers', '--max-workers',
	'--testPathPattern', '--testNamePattern', '-t', '-k', '-m', '--timeout', '--maxfail', '--concurrency', '--shard'
]);

/**
 * Builds a fast probe command targeting specific test files for a known single-command runner, stripping any trailing
 * positional path filters from the full command. Returns undefined for compound commands or unsupported runners.
 */
export function comandoRapido(testCommand: string, archivosTest: string[]): string | undefined {
	if (archivosTest.length === 0) return undefined;
	if (/&&|\|\||[;|<>]/.test(testCommand)) return undefined;
	const corte = CORTES.find(({ runner, aceptaArchivos }) => aceptaArchivos && runner.test(testCommand));
	if (!corte) return undefined;
	const match = corte.runner.exec(testCommand)!;
	const prefijo = testCommand.slice(0, match.index + match[0].length).trimEnd();
	const resto = testCommand.slice(match.index + match[0].length).trim();
	const tokens = resto === '' ? [] : resto.match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
	const flags: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t.startsWith('-')) {
			flags.push(t);
			if (!t.includes('=') && FLAGS_CON_VALOR.has(t) && i + 1 < tokens.length) flags.push(tokens[++i]);
		}
	}
	const citados = archivosTest.map((a) => (/[\s'"]/.test(a) ? JSON.stringify(a) : a));
	return [prefijo, ...flags, ...citados].join(' ');
}

/**
 * Builds a Vitest `related` command for `archivoRel` (`vitest related <file> --run --passWithNoTests ...`) so phase 1
 * covers indirect importers when no stem-matched test file exists. Returns undefined for non-Vitest or compound commands.
 */
export function comandoRelacionados(testCommand: string, archivoRel: string): string | undefined {
	if (/&&|\|\||[;|<>]/.test(testCommand)) return undefined;
	const match = /\bvitest(?:\s+run)?\b/.exec(testCommand);
	if (!match) return undefined;
	const prefijo = testCommand.slice(0, match.index).trimEnd();
	const resto = testCommand.slice(match.index + match[0].length).trim();
	const tokens = resto === '' ? [] : resto.match(/'[^']*'|\"[^\"]*\"|\S+/g) ?? [];
	const flags: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t.startsWith('-')) {
			flags.push(t);
			if (!t.includes('=') && FLAGS_CON_VALOR.has(t) && i + 1 < tokens.length) flags.push(tokens[++i]);
		}
	}
	if (!flags.includes('--run')) flags.unshift('--run');
	if (!flags.includes('--passWithNoTests')) flags.push('--passWithNoTests');
	const citado = /[\s'"]/.test(archivoRel) ? JSON.stringify(archivoRel) : archivoRel;
	return [prefijo, 'vitest', 'related', citado, ...flags].filter(Boolean).join(' ');
}

/** Extracts `--project` and `--config`/`-c` options from a Vitest command for the persistent worker. */
export function parsearOpcionesVitest(testCommand: string): OpcionesVitestWorker {
	const tokens = testCommand.match(/'[^']*'|\"[^\"]*\"|\S+/g) ?? [];
	const unquote = (s: string) => s.replace(/^['"]|['"]$/g, '');
	const project: string[] = [];
	let config: string | undefined;
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t === '--project' && i + 1 < tokens.length) project.push(unquote(tokens[++i]));
		else if (t.startsWith('--project=')) project.push(unquote(t.slice('--project='.length)));
		else if ((t === '--config' || t === '-c') && i + 1 < tokens.length) config = unquote(tokens[++i]);
		else if (t.startsWith('--config=')) config = unquote(t.slice('--config='.length));
	}
	return { ...(project.length > 0 ? { project } : {}), ...(config ? { config } : {}) };
}

const DIRECTORIOS_IGNORADOS = new Set(['node_modules', '.git', 'tmp', 'dist', 'build', '.svelte-kit', '.next', 'coverage']);

/** Test files in the project whose filename stem matches the source file's stem (e.g. `src/skip.ts` -> `tests/skip.test.ts`). */
export function testsRelacionados(cwd: string, archivoRel: string): string[] {
	const nombre = basename(archivoRel);
	const ext = extname(nombre);
	const stem = ext ? nombre.slice(0, -ext.length) : nombre;
	if (!stem) return [];
	const escapado = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const patron = new RegExp(`^(?:${escapado}\\.(?:test|spec)\\.[^.]+|${escapado}_test\\.[^.]+|test_${escapado}\\.[^.]+)$`);
	const encontrados = new Set<string>();
	const raices = [join(cwd, 'tests'), join(cwd, 'test'), resolve(cwd, dirname(archivoRel))];
	const recorrer = (dir: string, profundidad: number) => {
		if (profundidad > 4 || !existsSync(dir)) return;
		for (const entrada of readdirSync(dir, { withFileTypes: true })) {
			if (DIRECTORIOS_IGNORADOS.has(entrada.name)) continue;
			const ruta = join(dir, entrada.name);
			if (entrada.isDirectory()) recorrer(ruta, profundidad + 1);
			else if (entrada.isFile() && patron.test(entrada.name)) encontrados.add(relative(cwd, ruta));
		}
	};
	for (const raiz of new Set(raices)) recorrer(raiz, 0);
	return [...encontrados].sort();
}

/** Extracts the first failing test file path reported by Vitest, Jest, Mocha, Pytest or Flutter/Dart, if it exists in `cwd`. */
export function extraerTestFallido(salida: string, cwd: string): string | undefined {
	const limpio = salida.replace(/\x1b\[[0-9;]*m/g, '');
	const patrones = [
		/^\s*(?:FAIL|❯)\s+(?:\|[^|]+\|\s+)?([^\s:]+\.(?:[cm]?[jt]sx?))/m,
		/^FAILED\s+([^\s:]+\.py)/m,
		/^\d+:\d+\s+\+\d+\s+-\d+:\s+([^\s:]+\.dart)/m
	];
	for (const patron of patrones) {
		const m = patron.exec(limpio);
		if (!m) continue;
		const candidato = m[1];
		const abs = resolve(cwd, candidato);
		if (existsSync(abs)) return relative(cwd, abs);
	}
	return undefined;
}

/** Parses a positive duration string (`200ms`, `30s`, `2m`, or bare seconds) into milliseconds; undefined when invalid. */
export function parsearDuracionMs(valor: string): number | undefined {
	const m = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(valor.trim());
	if (!m) return undefined;
	const n = Number(m[1]);
	if (!(n > 0)) return undefined;
	const factor = { ms: 1, s: 1000, m: 60_000 }[m[2] ?? 's']!;
	return Math.ceil(n * factor);
}

/** Lines with 0 hits in an LCOV report for `archivoAbs`, or undefined if the file is not in the report. */
export function lineasSinCoberturaLcov(lcovContenido: string, archivoAbs: string, cwd: string): Set<number> | undefined {
	let coincide = false;
	let encontrado = false;
	const sinCobertura = new Set<number>();
	for (const linea of lcovContenido.split('\n')) {
		const trimmed = linea.trim();
		if (trimmed.startsWith('SF:')) {
			const sf = trimmed.slice(3);
			coincide = resolve(cwd, sf) === archivoAbs;
			if (coincide) encontrado = true;
		} else if (trimmed === 'end_of_record') {
			coincide = false;
		} else if (coincide && trimmed.startsWith('DA:')) {
			const [num, hits] = trimmed.slice(3).split(',').map(Number);
			if (Number.isInteger(num) && hits === 0) sinCobertura.add(num);
		}
	}
	return encontrado ? sinCobertura : undefined;
}

export function aplicarMutante(codigo: string, mutante: Mutante): string {
	const lineas = codigo.split('\n');
	const idx = mutante.linea - 1;
	const linea = lineas[idx];

	if (mutante.etiqueta === 'retorno') {
		const indent = linea.match(/^\s*/)?.[0] || '';
		lineas[idx] = `${indent}${mutante.reemplazo}`;
	} else {
		lineas[idx] = linea.slice(0, mutante.col) + mutante.reemplazo + linea.slice(mutante.col + mutante.original.length);
	}

	return lineas.join('\n');
}

/** Where each line's top-level block starts: a line at column 0 that is not a closing bracket opens one, and it runs to the next. */
function iniciosDeBloque(lineas: string[]): number[] {
	let inicio = 0;
	return lineas.map((linea, i) => {
		if (/^[^\s)\]}]/.test(linea)) inicio = i;
		return inicio;
	});
}

/**
 * A killed mutant's fingerprint: its top-level block (the function around it) and its place there, the mutation and the
 * test command. Lines added elsewhere in the file move it without changing it; any edit to its block does.
 */
function huellasDeMutantes(codigo: string, archivo: string, comando: string): (m: Mutante) => string {
	const lineas = codigo.split('\n');
	const inicios = iniciosDeBloque(lineas);
	return (m) => {
		const inicio = inicios[m.linea - 1];
		let fin = m.linea;
		while (fin < lineas.length && inicios[fin] === inicio) fin++;
		const bloque = lineas.slice(inicio, fin).join('\n');
		return createHash('sha256')
			.update(JSON.stringify([archivo, comando, bloque, m.linea - 1 - inicio, m.col, m.original, m.reemplazo, m.etiqueta]))
			.digest('hex');
	};
}

function leerMuertos(ruta: string): Set<string> {
	try {
		return new Set(JSON.parse(readFileSync(ruta, 'utf8')) as string[]);
	} catch {
		return new Set();
	}
}

/**
 * `n` copies of the project in the system's temp dir, for workers that run mutants side by side: what git sees in the
 * working tree (tracked and untracked files, not the ignored ones), plus a link to each top-level ignored entry
 * (node_modules, a virtualenv) except the pipeline's tmp dir. Outside the project, so its own suite never finds them.
 *
 * The first copy clones from `raiz` with COPYFILE_FICLONE (CoW on Btrfs/XFS/APFS, copy fallback elsewhere) so the
 * working tree is never shared by inode. Additional copies hardlink immutable files from the first copy (same FS,
 * O(1), zero extra space) and materialize independent copies for `noCompartir` (mutated targets and generated dirs).
 */
export function copiasDelProyecto(
	raiz: string,
	n: number,
	excluida: string | undefined,
	noCompartir: Set<string> = new Set()
): { dirs: string[]; borrar: () => void } {
	const git = (...args: string[]) => spawnSync('git', args, { cwd: raiz, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\0').filter(Boolean);
	const archivos = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').filter((a) => existsSync(join(raiz, a)));
	const ignoradas = [...new Set(git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory').map((r) => r.split('/')[0]))].filter(
		(r) => resolve(raiz, r) !== excluida
	);
	const base = mkdtempSync(join(tmpdir(), 'bdd-pipeline-mutate-'));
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

	const primero = dirs[0];
	if (primero) {
		const asegurar = asegurarDirs(primero);
		for (const archivo of archivos) {
			const dst = join(primero, archivo);
			asegurar(dst);
			copyFileSync(join(raiz, archivo), dst, fsConstants.COPYFILE_FICLONE);
		}
		for (const ignorada of ignoradas) if (!existsSync(join(primero, ignorada))) symlinkSync(join(raiz, ignorada), join(primero, ignorada));
	}

	for (let i = 1; i < dirs.length; i++) {
		const dir = dirs[i];
		const asegurar = asegurarDirs(dir);
		for (const archivo of archivos) {
			const src = join(primero, archivo);
			const dst = join(dir, archivo);
			asegurar(dst);
			if (esMutable(archivo)) {
				copyFileSync(src, dst, fsConstants.COPYFILE_FICLONE);
			} else {
				try {
					linkSync(src, dst);
				} catch {
					copyFileSync(src, dst, fsConstants.COPYFILE_FICLONE);
				}
			}
		}
		for (const ignorada of ignoradas) if (!existsSync(join(dir, ignorada))) symlinkSync(join(raiz, ignorada), join(dir, ignorada));
	}
	return { dirs, borrar: () => rmSync(base, { recursive: true, force: true }) };
}

interface Corrida {
	status: number | null;
	senal?: (typeof INTERRUPCIONES)[number];
	timeout?: boolean;
	salida: string;
	duracionMs: number;
	fallidoArchivo?: string;
	fallidoTest?: string;
	vacio?: boolean;
}

class ClienteVitestWorker {
	private hijo: ChildProcess | undefined;
	private seq = 0;
	relacionados: Record<string, string[]> = {};
	private readonly dir: string;
	private readonly opciones: OpcionesVitestWorker;
	private readonly objetivos: string[];

	constructor(dir: string, opciones: OpcionesVitestWorker, objetivos: string[]) {
		this.dir = dir;
		this.opciones = opciones;
		this.objetivos = objetivos;
	}

	async iniciar(): Promise<void> {
		if (this.hijo && this.hijo.exitCode === null && !this.hijo.killed) return;
		const hijo = spawn(process.execPath, [VITEST_WORKER], {
			cwd: this.dir,
			stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
			detached: true
		});
		this.hijo = hijo;
		let stderr = '';
		hijo.stderr?.on('data', (d) => (stderr += d));
		await new Promise<void>((resolver, rechazar) => {
			const alMensaje = (msg: RespuestaDelWorker) => {
				if (msg.tipo === 'listo') {
					limpiar();
					this.relacionados = msg.relacionados;
					resolver();
				} else if (msg.tipo === 'error') {
					limpiar();
					rechazar(new Error(msg.mensaje));
				}
			};
			const alCerrar = (code: number | null) => {
				limpiar();
				rechazar(new Error(`worker de vitest terminó al iniciar (exit ${code}): ${stderr.trim()}`));
			};
			const limpiar = () => {
				hijo.off('message', alMensaje);
				hijo.off('close', alCerrar);
			};
			hijo.on('message', alMensaje);
			hijo.on('close', alCerrar);
			hijo.send({ tipo: 'init', opciones: this.opciones, objetivos: this.objetivos } satisfies MensajeAlWorker);
		});
	}

	async correr(archivoAbs: string, filtros?: string[], excluir?: string[], limiteMs?: number, nombreTest?: string): Promise<Corrida> {
		await this.iniciar();
		const hijo = this.hijo!;
		const id = ++this.seq;
		const inicio = Date.now();
		return new Promise<Corrida>((resolver) => {
			let expiro = false;
			const limpiar = () => {
				if (temporizador) clearTimeout(temporizador);
				hijo.off('message', alMensaje);
				hijo.off('close', alCerrar);
			};
			const matar = () => {
				try {
					if (hijo.pid !== undefined) process.kill(-hijo.pid, 'SIGKILL');
				} catch {
					hijo.kill('SIGKILL');
				}
				this.hijo = undefined;
			};
			const temporizador =
				limiteMs === undefined
					? undefined
					: setTimeout(() => {
							expiro = true;
							matar();
						}, limiteMs);
			const alMensaje = (msg: RespuestaDelWorker) => {
				if (msg.tipo === 'resultado' && msg.id === id) {
					limpiar();
					resolver({
						status: msg.ok ? 0 : 1,
						salida: '',
						duracionMs: msg.duracionMs,
						fallidoArchivo: msg.fallidoArchivo,
						fallidoTest: msg.fallidoTest,
						vacio: msg.vacio
					});
				} else if (msg.tipo === 'error' && (msg.id === undefined || msg.id === id)) {
					limpiar();
					resolver({ status: 1, salida: msg.mensaje, duracionMs: Date.now() - inicio });
				}
			};
			const alCerrar = (status: number | null, signal: NodeJS.Signals | null) => {
				limpiar();
				this.hijo = undefined;
				resolver({
					status,
					senal: expiro ? undefined : INTERRUPCIONES.find((s) => s === signal),
					timeout: expiro || undefined,
					salida: '',
					duracionMs: Date.now() - inicio
				});
			};
			hijo.on('message', alMensaje);
			hijo.on('close', alCerrar);
			hijo.send({ tipo: 'correr', id, archivoAbs, filtros, excluir, nombreTest } satisfies MensajeAlWorker);
		});
	}

	async cerrar(): Promise<void> {
		const hijo = this.hijo;
		this.hijo = undefined;
		if (!hijo || hijo.exitCode !== null) return;
		await new Promise<void>((resolver) => {
			const t = setTimeout(() => {
				try {
					if (hijo.pid !== undefined) process.kill(-hijo.pid, 'SIGKILL');
				} catch {
					hijo.kill('SIGKILL');
				}
				resolver();
			}, 2_000);
			hijo.once('close', () => {
				clearTimeout(t);
				resolver();
			});
			try {
				hijo.send({ tipo: 'cerrar' } satisfies MensajeAlWorker);
			} catch {
				hijo.kill('SIGKILL');
			}
		});
	}
}

interface ObjetivoArchivo {
	archivoRel: string;
	rutaAbs: string;
	original: string;
	total: number;
	reusados: number;
	sinCobertura: { indice: number; mutante: Mutante }[];
	porCorrer: { indice: number; mutante: Mutante }[];
	huella: (m: Mutante) => string;
	relacionados: string[];
	ultimoAsesino?: string;
	ultimoAsesinoTest?: string;
	hechos: number;
	muertos: number;
	vivos: number;
}

/** Auto-discovers a fresh `coverage/lcov.info` (mtime >= every target file's mtime) to skip 0-hit mutants instantly. */
export function descubrirLcovFresco(cwd: string, top: string, archivosAbs: string[]): string | undefined {
	const candidatos = [...new Set([join(cwd, 'coverage', 'lcov.info'), join(top, 'coverage', 'lcov.info')])];
	let maxObjetivoMs = 0;
	for (const abs of archivosAbs) {
		try {
			maxObjetivoMs = Math.max(maxObjetivoMs, statSync(abs).mtimeMs);
		} catch {
			return undefined;
		}
	}
	for (const ruta of candidatos) {
		if (!existsSync(ruta)) continue;
		try {
			if (statSync(ruta).mtimeMs >= maxObjetivoMs) return ruta;
		} catch {
			continue;
		}
	}
	return undefined;
}

export async function main(args: string[]): Promise<number> {
	const cwd = process.cwd();
	const archivosRel: string[] = [];
	let maxMutantes: number | undefined;
	let testCmdOverride: string | undefined;
	let desde: string | undefined;
	let fresca = false;
	let skipBaseline = false;
	let usarRelated = false;
	let runner: 'process' | 'vitest' = 'process';
	let workers = 1;
	let timeoutMs: number | undefined;
	let lcovRuta: string | undefined;
	let sinLcov = false;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--fresh') {
			fresca = true;
		} else if (arg === '--skip-baseline') {
			skipBaseline = true;
		} else if (arg === '--related') {
			usarRelated = true;
		} else if (arg === '--runner') {
			const valor = args[++i] ?? '';
			if (valor !== 'process' && valor !== 'vitest') {
				console.error(`bdd-pipeline mutate: --runner espera «process» o «vitest», no «${valor}»`);
				return 1;
			}
			runner = valor;
		} else if (arg === '--workers') {
			const valor = args[++i] ?? '';
			if (!/^\d+$/.test(valor) || Number(valor) < 1) {
				console.error(`bdd-pipeline mutate: --workers espera un entero positivo, no «${valor}»`);
				return 1;
			}
			workers = Number(valor);
		} else if (arg === '--timeout') {
			const valor = args[++i] ?? '';
			const parsed = parsearDuracionMs(valor);
			if (parsed === undefined) {
				console.error(`bdd-pipeline mutate: --timeout espera una duración positiva (ej. 30s, 500ms, 2m), no «${valor}»`);
				return 1;
			}
			timeoutMs = parsed;
		} else if (arg === '--no-lcov') {
			sinLcov = true;
		} else if (arg === '--lcov' && i + 1 < args.length) {
			lcovRuta = args[++i];
		} else if (arg === '--max' && i + 1 < args.length) {
			maxMutantes = Number.parseInt(args[++i], 10);
		} else if (arg === '--since' && i + 1 < args.length) {
			desde = args[++i];
		} else if (arg === '--test-command' && i + 1 < args.length) {
			testCmdOverride = args[++i];
		} else if (!arg.startsWith('--')) {
			archivosRel.push(arg);
		}
	}

	if (archivosRel.length === 0) {
		console.error('uso: bdd-pipeline mutate <archivo...> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>] [--skip-baseline] [--timeout <dur>] [--lcov <ruta>] [--no-lcov] [--related] [--runner <process|vitest>]');
		return 1;
	}

	const archivosAbs: string[] = [];
	for (const rel of archivosRel) {
		const abs = isAbsolute(rel) ? rel : resolve(cwd, rel);
		if (!existsSync(abs)) {
			console.error(`bdd-pipeline mutate: el archivo ${rel} no existe`);
			return 1;
		}
		archivosAbs.push(abs);
	}

	const raiz = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
	if (workers > 1 && raiz.status !== 0) {
		console.error('bdd-pipeline mutate: --workers necesita un repo git para copiar el proyecto');
		return 1;
	}
	const top = raiz.status === 0 ? raiz.stdout.trim() : cwd;

	let lcovContenido: string | undefined;
	if (lcovRuta !== undefined) {
		const lcovAbs = isAbsolute(lcovRuta) ? lcovRuta : resolve(cwd, lcovRuta);
		if (!existsSync(lcovAbs)) {
			console.error(`bdd-pipeline mutate: el archivo lcov ${lcovRuta} no existe`);
			return 1;
		}
		lcovContenido = readFileSync(lcovAbs, 'utf8');
	} else if (!sinLcov) {
		const autoLcov = descubrirLcovFresco(cwd, top, archivosAbs);
		if (autoLcov) lcovContenido = readFileSync(autoLcov, 'utf8');
	}

	let config: ReturnType<typeof cargarConfig> | undefined;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch {
		config = undefined;
	}
	const comandoEscrito = testCmdOverride || config?.gate.vars?.testCommand || 'npm test';
	const { comando: testCommand, reconocido } = conCorteAlPrimerFallo(comandoEscrito);
	// One line per mutant for the orchestrator's Monitor (bdd-pipeline follow), only where the pipeline keeps its tmp dir.
	const progreso = config ? join(cwd, config.paths.tmp, 'progreso.log') : undefined;
	const anotarArchivo = (archivoRel: string, mensaje: string) => {
		if (progreso && existsSync(dirname(progreso))) appendFileSync(progreso, `${new Date().toTimeString().slice(0, 5)} mutate ${archivoRel}: ${mensaje}\n`);
	};

	// The pipeline's tmp dir records the run, so a killed run's mutant does not become the next run's original.
	const tmp = progreso && existsSync(dirname(progreso)) ? dirname(progreso) : undefined;
	if (tmp) {
		const previa = leerMutacion(tmp);
		if (previa && estaVivo(previa.pid)) {
			console.error(`bdd-pipeline mutate: otra corrida (pid ${previa.pid}) está mutando ${previa.archivo}; esperá a que termine`);
			return CODIGO_OCUPADO;
		}
		const restaurada = restaurarMutacionHuerfana(tmp);
		if (restaurada) console.log(`bdd-pipeline mutate: restauré ${relative(cwd, restaurada.archivo)}, que quedó mutado por una corrida anterior (pid ${restaurada.pid})`);
	}

	// In a pipeline project the gate measures what the feature changed: without --since, so does a manual run.
	if (desde === undefined && config) {
		usar(config);
		desde = commitBaseDeLaFeature();
		if (desde) console.log(`Líneas cambiadas desde ${desde.slice(0, 7)} (base de la feature)`);
	}

	const muertosRuta = tmp ? join(tmp, 'mutantes-muertos.json') : undefined;
	const muertosAntes = muertosRuta ? leerMuertos(muertosRuta) : new Set<string>();

	const objetivos: ObjetivoArchivo[] = [];
	for (const archivoRel of archivosRel) {
		const rutaAbs = isAbsolute(archivoRel) ? archivoRel : resolve(cwd, archivoRel);
		const original = readFileSync(rutaAbs, 'utf8');
		let candidatos = generarMutantes(original);
		if (desde !== undefined) {
			const cambios = lineasCambiadas(rutaAbs, desde, cwd);
			if ('error' in cambios) {
				console.error(`bdd-pipeline mutate: no pude leer los cambios de ${archivoRel} desde ${desde}: ${cambios.error}`);
				return 1;
			}
			candidatos = candidatos.filter((m) => cambios.lineas.has(m.linea));
			if (candidatos.length === 0) {
				if (archivosRel.length === 1) {
					console.log(`\nbdd-pipeline mutate: no hay sitios de mutación en las líneas de ${archivoRel} cambiadas desde ${desde}.\n`);
					return 0;
				}
				continue;
			}
		}
		if (maxMutantes !== undefined && maxMutantes > 0) {
			candidatos = candidatos.slice(0, maxMutantes);
		}
		if (candidatos.length === 0) {
			if (archivosRel.length === 1) {
				console.log(`\nbdd-pipeline mutate: no se encontraron sitios de mutación en ${archivoRel}.\n`);
				return 0;
			}
			continue;
		}
		const huella = huellasDeMutantes(original, relative(cwd, rutaAbs), testCommand);
		const reusados = fresca ? [] : candidatos.filter((m) => muertosAntes.has(huella(m)));
		const restantes = candidatos.filter((m) => !reusados.includes(m));
		const lineasNoCubiertas = lcovContenido !== undefined ? lineasSinCoberturaLcov(lcovContenido, rutaAbs, cwd) : undefined;
		const sinCobertura: { indice: number; mutante: Mutante }[] = [];
		const porCorrer: { indice: number; mutante: Mutante }[] = [];
		restantes.forEach((mutante, indice) => {
			if (lineasNoCubiertas?.has(mutante.linea)) sinCobertura.push({ indice, mutante });
			else porCorrer.push({ indice, mutante });
		});
		objetivos.push({
			archivoRel,
			rutaAbs,
			original,
			total: candidatos.length,
			reusados: reusados.length,
			sinCobertura,
			porCorrer,
			huella,
			relacionados: testsRelacionados(cwd, archivoRel),
			hechos: sinCobertura.length,
			muertos: reusados.length,
			vivos: sinCobertura.length
		});
	}

	if (objetivos.length === 0) {
		console.log(`\nbdd-pipeline mutate: no se encontraron sitios de mutación.\n`);
		return 0;
	}

	const totalSitios = objetivos.reduce((s, o) => s + o.total, 0);
	const totalReusados = objetivos.reduce((s, o) => s + o.reusados, 0);
	const totalSinCobertura = objetivos.reduce((s, o) => s + o.sinCobertura.length, 0);
	const etiquetaArchivos = archivosRel.length === 1 ? archivosRel[0] : `${objetivos.length} archivos (${objetivos.map((o) => o.archivoRel).join(', ')})`;

	console.log(`\n--- Mutación Nativa bdd-pipeline (${etiquetaArchivos}) ---`);
	console.log(`Sitios identificados: ${totalSitios}`);
	if (totalReusados > 0) console.log(`Ya muertos en una corrida anterior: ${totalReusados} (no se repiten)`);
	if (totalSinCobertura > 0) console.log(`Sin cobertura (lcov): ${totalSinCobertura} sobrevivientes sin correr la suite`);
	console.log(`Comando de test: ${testCommand}\n`);
	if (!reconocido) console.log(`bdd-pipeline mutate: no sé cortar en el primer fallo con «${comandoEscrito}»: cada mutante corre la suite entera\n`);

	const trabajos: { objetivoIdx: number; objetivo: ObjetivoArchivo; indice: number; mutante: Mutante }[] = [];
	objetivos.forEach((objetivo, objetivoIdx) => {
		for (const item of objetivo.porCorrer) trabajos.push({ objetivoIdx, objetivo, indice: item.indice, mutante: item.mutante });
	});

	let muertos = totalReusados;
	const sobrevivientes: { objetivoIdx: number; archivoRel: string; indice: number; mutante: Mutante; sinCobertura?: boolean }[] = [];
	objetivos.forEach((objetivo, objetivoIdx) => {
		for (const item of objetivo.sinCobertura) {
			sobrevivientes.push({ objetivoIdx, archivoRel: objetivo.archivoRel, indice: item.indice, mutante: item.mutante, sinCobertura: true });
		}
	});
	let corte: { codigo: number; motivo: string; archivoRel: string } | undefined;
	const limite = plazo();
	// Without a handler Node dies on the signal before `finally` restores the file; with one, the dying test command ends the loop.
	const ignorar = () => {};
	for (const senal of INTERRUPCIONES) process.on(senal, ignorar);

	const correrComando = (dir: string, cmd: string, limiteMs?: number) =>
		new Promise<Corrida>((resolver) => {
			const inicio = Date.now();
			const hijo = spawn('bash', ['-c', cmd], { cwd: dir, detached: true });
			let salida = '';
			let expiro = false;
			hijo.stdout.on('data', (d) => (salida += d));
			hijo.stderr.on('data', (d) => (salida += d));
			const temporizador =
				limiteMs === undefined
					? undefined
					: setTimeout(() => {
							expiro = true;
							try {
								if (hijo.pid !== undefined) process.kill(-hijo.pid, 'SIGKILL');
							} catch {
								hijo.kill('SIGKILL');
							}
						}, limiteMs);
			hijo.on('close', (status, signal) => {
				if (temporizador) clearTimeout(temporizador);
				resolver({
					status,
					senal: expiro ? undefined : INTERRUPCIONES.find((s) => s === signal),
					timeout: expiro || undefined,
					salida,
					duracionMs: Date.now() - inicio
				});
			});
		});
	const interrumpido = (senal: string, archivoRel: string) => ({
		codigo: 128 + constants.signals[senal as (typeof INTERRUPCIONES)[number]],
		motivo: `interrumpido por ${senal}`,
		archivoRel
	});

	let liberarRegistro: () => void = () => {};
	let registradoAbs: string | undefined;
	const registrarSiCambia = (objetivo: ObjetivoArchivo) => {
		if (!tmp || registradoAbs === objetivo.rutaAbs) return;
		liberarRegistro();
		liberarRegistro = registrarMutacion(tmp, objetivo.rutaAbs, objetivo.original);
		registradoAbs = objetivo.rutaAbs;
	};
	if (objetivos.length === 1) registrarSiCambia(objetivos[0]);

	let copias: { dirs: string[]; borrar: () => void } | undefined;
	const clientesVitest: ClienteVitestWorker[] = [];
	try {
		// One worker mutates the file in place; more run each in its own copy, where the same paths are relative to its root.
		const noCompartir = new Set<string>(objetivos.map((o) => relative(top, o.rutaAbs)));
		if (config) {
			const genRel = relative(top, resolve(cwd, config.acceptance.generatedDir));
			if (genRel && !genRel.startsWith('..')) noCompartir.add(`${genRel.replace(/\/$/, '')}/`);
			for (const m of config.gate.manifests) {
				const mRel = relative(top, resolve(cwd, m));
				if (mRel && !mRel.startsWith('..')) noCompartir.add(mRel.endsWith('/') ? mRel : `${mRel}/`);
			}
		}

		let base: Corrida | undefined;
		let limiteMutanteMs = timeoutMs;
		const lugares: { dir: string; raizCopia?: string; vitest?: ClienteVitestWorker }[] = [{ dir: cwd }];
		const objetivosRelAlCwd = objetivos.map((o) => relative(cwd, o.rutaAbs));

		if (runner === 'vitest' && !sinTiempo(limite) && trabajos.length > 0) {
			if (workers > 1 && trabajos.length > 1) {
				copias = copiasDelProyecto(top, Math.min(workers, trabajos.length), tmp ? resolve(tmp) : undefined, noCompartir);
				lugares.splice(0, 1, ...copias.dirs.map((raizCopia) => ({ dir: join(raizCopia, relative(top, cwd)), raizCopia })));
			}
			const opciones = parsearOpcionesVitest(testCommand);
			lugares.forEach((lugar, idx) => {
				// Only worker 0 walks Vitest's module graph for related specs; workers 1..N-1 skip that startup cost.
				const cliente = new ClienteVitestWorker(lugar.dir, opciones, idx === 0 ? objetivosRelAlCwd : []);
				clientesVitest.push(cliente);
				lugar.vitest = cliente;
			});
			await Promise.all(clientesVitest.map((c) => c.iniciar()));
			// Merge Vitest's module-graph related specs after any stem-matched tests so indirect importers run in phase 1 too.
			const descubiertos = clientesVitest[0]?.relacionados ?? {};
			for (const objetivo of objetivos) {
				const clave = relative(cwd, objetivo.rutaAbs);
				const extras = (descubiertos[clave] ?? []).filter((r) => !objetivo.relacionados.includes(r));
				if (extras.length > 0) objetivo.relacionados = [...objetivo.relacionados, ...extras];
			}
			if (!skipBaseline) {
				base = await clientesVitest[0].correr(objetivos[0].rutaAbs);
				if (base.senal) corte = interrumpido(base.senal, objetivos[0].archivoRel);
				else if (base.status !== 0) {
					console.error(`bdd-pipeline mutate: la suite falla sin mutantes (exit ${base.status}): no hay nada que medir`);
					if (base.salida) console.error(base.salida.trimEnd().split('\n').slice(-20).join('\n'));
					return 1;
				}
				limiteMutanteMs ??= Math.max(30_000, base.duracionMs * 5);
			}
		} else {
			// A suite that already fails would kill every mutant and report a perfect score: measure only from green.
			// With every mutant already killed there is nothing to measure, so the suite does not run either.
			base = skipBaseline || sinTiempo(limite) || trabajos.length === 0 ? undefined : await correrComando(cwd, testCommand);
			if (base?.senal) corte = interrumpido(base.senal, objetivos[0].archivoRel);
			else if (base && base.status !== 0) {
				console.error(`bdd-pipeline mutate: la suite falla sin mutantes (exit ${base.status}): no hay nada que medir`);
				console.error(base.salida.trimEnd().split('\n').slice(-20).join('\n'));
				return 1;
			}
			limiteMutanteMs = timeoutMs ?? (base ? Math.max(30_000, base.duracionMs * 5) : undefined);

			if (workers > 1 && !corte && !sinTiempo(limite) && trabajos.length > 1) {
				copias = copiasDelProyecto(top, Math.min(workers, trabajos.length), tmp ? resolve(tmp) : undefined, noCompartir);
				lugares.splice(0, 1, ...copias.dirs.map((raizCopia) => ({ dir: join(raizCopia, relative(top, cwd)), raizCopia })));
			}
		}

		let siguiente = 0;
		let hechosTotales = 0;
		const trabajar = async (lugar: { dir: string; raizCopia?: string; vitest?: ClienteVitestWorker }) => {
			while (!corte && siguiente < trabajos.length) {
				if (sinTiempo(limite)) {
					const actual = trabajos[siguiente]?.objetivo ?? objetivos[0];
					corte ??= {
						codigo: CODIGO_SIN_TIEMPO,
						motivo: `sin tiempo (BDD_PIPELINE_DEADLINE) tras ${hechosTotales} de ${trabajos.length} mutantes`,
						archivoRel: actual.archivoRel
					};
					return;
				}
				const trabajo = trabajos[siguiente++];
				const { objetivo, indice, mutante } = trabajo;
				const archivoEnLugar = lugar.raizCopia ? join(lugar.raizCopia, relative(top, objetivo.rutaAbs)) : objetivo.rutaAbs;
				if (!lugar.raizCopia) registrarSiCambia(objetivo);

				writeFileSync(archivoEnLugar, aplicarMutante(objetivo.original, mutante));

				let r: Corrida | undefined;
				if (lugar.vitest) {
					const registrarAsesino = (c: Corrida) => {
						if (c.fallidoArchivo) objetivo.ultimoAsesino = c.fallidoArchivo;
						if (c.fallidoTest) objetivo.ultimoAsesinoTest = c.fallidoTest;
					};
					// Phase 0: re-run only the single test case that killed the previous mutant (~10x-30x faster on large files).
					if (objetivo.ultimoAsesino && objetivo.ultimoAsesinoTest) {
						const intento0 = await lugar.vitest.correr(archivoEnLugar, [objetivo.ultimoAsesino], undefined, limiteMutanteMs, objetivo.ultimoAsesinoTest);
						if (intento0.senal || intento0.timeout || intento0.status !== 0) {
							r = intento0;
							registrarAsesino(intento0);
						}
					}
					// Phase 1: killer file or related specs without test-name filter.
					const rapidos = objetivo.ultimoAsesino ? [objetivo.ultimoAsesino] : objetivo.relacionados;
					if (!r && rapidos.length > 0) {
						const intento = await lugar.vitest.correr(archivoEnLugar, rapidos, undefined, limiteMutanteMs);
						if (intento.senal || intento.timeout || intento.status !== 0) {
							r = intento;
							registrarAsesino(intento);
						}
					}
					// Phase 2: remaining specs not already executed in Phase 1.
					if (!r) {
						r = await lugar.vitest.correr(archivoEnLugar, undefined, rapidos.length > 0 ? rapidos : undefined, limiteMutanteMs);
						if (!r.senal && !r.timeout && r.status !== 0) registrarAsesino(r);
					}
				} else {
					// Two-phase execution: try the last killer, stem-matching test file(s), or vitest related first; fall back to the full suite on green.
					const rapidos = objetivo.ultimoAsesino ? [objetivo.ultimoAsesino] : objetivo.relacionados;
					const rapido =
						comandoRapido(testCommand, rapidos) ??
						(usarRelated ? comandoRelacionados(testCommand, relative(cwd, objetivo.rutaAbs)) : undefined);
					if (rapido) {
						const intento = await correrComando(lugar.dir, rapido, limiteMutanteMs);
						if (intento.senal || intento.timeout || intento.status !== 0) {
							r = intento;
							if (!intento.senal && !intento.timeout) {
								const asesino = extraerTestFallido(intento.salida, lugar.dir);
								if (asesino) objetivo.ultimoAsesino = asesino;
							}
						}
					}
					if (!r) {
						r = await correrComando(lugar.dir, testCommand, limiteMutanteMs);
						if (!r.senal && !r.timeout && r.status !== 0) {
							const asesino = extraerTestFallido(r.salida, lugar.dir);
							if (asesino) objetivo.ultimoAsesino = asesino;
						}
					}
				}

				writeFileSync(archivoEnLugar, objetivo.original);
				if (r.senal) {
					corte ??= interrumpido(r.senal, objetivo.archivoRel);
					return;
				}
				hechosTotales++;
				objetivo.hechos++;
				if (r.timeout || r.status !== 0) {
					muertos++;
					objetivo.muertos++;
					process.stdout.write(r.timeout ? 'T' : '.');
					if (muertosRuta) {
						muertosAntes.add(objetivo.huella(mutante));
						writeFileSync(muertosRuta, JSON.stringify([...muertosAntes]));
					}
				} else {
					objetivo.vivos++;
					sobrevivientes.push({ objetivoIdx: trabajo.objetivoIdx, archivoRel: objetivo.archivoRel, indice, mutante });
					process.stdout.write('S');
				}
				anotarArchivo(objetivo.archivoRel, `${objetivo.reusados + objetivo.hechos}/${objetivo.total} mutantes (${objetivo.muertos} muertos, ${objetivo.vivos} vivos)`);
			}
		};
		await Promise.all(lugares.map(trabajar));
		console.log('\n');
	} finally {
		// Restauración GARANTIZADA de todos los archivos originales
		await Promise.all(clientesVitest.map((c) => c.cerrar()));
		for (const objetivo of objetivos) writeFileSync(objetivo.rutaAbs, objetivo.original);
		copias?.borrar();
		liberarRegistro();
		for (const senal of INTERRUPCIONES) process.off(senal, ignorar);
	}
	if (corte) {
		console.error(`bdd-pipeline mutate: ${corte.motivo}; restauré ${corte.archivoRel}`);
		return corte.codigo;
	}
	sobrevivientes.sort((a, b) => a.objetivoIdx - b.objetivoIdx || a.indice - b.indice);

	const score = Math.round((muertos / totalSitios) * 100);

	console.log('--------------------------------------------------');
	console.log(`Total mutantes:    ${totalSitios}`);
	console.log(`Muertos (killed):  ${muertos}`);
	console.log(`Vivos (survived):  ${sobrevivientes.length}`);
	console.log(`Score de mutación: ${score}%\n`);

	if (sobrevivientes.length > 0) {
		console.log('Mutantes SOBREVIVIENTES (huecos en los tests):');
		for (const { archivoRel, mutante, sinCobertura } of sobrevivientes) {
			const nota = sinCobertura ? ' [sin cobertura]' : '';
			console.log(`  ✗ ${archivoRel}:${mutante.linea}  ${mutante.etiqueta} ('${mutante.original}' -> '${mutante.reemplazo}')${nota}`);
		}
		console.log('\nResultado: MUTACIÓN FALLA — cubrí los mutantes sobrevivientes con tests.\n');
		return 1;
	}

	console.log('Resultado: MUTACIÓN OK — 100% de los mutantes fueron aniquilados.\n');
	return 0;
}
