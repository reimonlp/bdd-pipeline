// bdd-pipeline mutate <archivo...> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>] [--skip-baseline] [--timeout <dur>] [--lcov <ruta>] [--no-lcov] [--related] [--runner <process|vitest>]
// Lightweight, zero-dependency token-level mutation engine inspired by Uncle Bob's mutate.py.
// Generates atomic defect mutants, executes tests, and verifies test assertions bite.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, tmpdir } from 'node:os';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copiasDelProyecto } from './copias.ts';
import { CODIGO_OCUPADO, CODIGO_SIN_TIEMPO, plazo, sinTiempo } from './bloqueo.ts';
import { type Config, cargarConfig, encontrarConfig } from './config.ts';
import { commitBaseDeLaFeature, usar } from './gate.ts';
import { avisoDeConservada, leer, type RegistroTomado, tomarRegistro } from './mutando.ts';
import type { MensajeAlWorker, OpcionesVitestWorker, RespuestaDelWorker } from './mutate-vitest-worker.ts';

const VITEST_WORKER = fileURLToPath(new URL('./mutate-vitest-worker.ts', import.meta.url));

/** The signals that stop a run: it restores the file instead of leaving a mutant in the source. */
const INTERRUPCIONES = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
type Interrupcion = (typeof INTERRUPCIONES)[number];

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

/** `otro` has JavaScript's operators and literals, but there a line that starts with `#` is a comment, as in a shell script. */
export type Lenguaje = 'js' | 'python' | 'blood' | 'otro';

function lenguajeDe(ruta: string): Lenguaje {
	if (ruta.endsWith('.py')) return 'python';
	if (ruta.endsWith('.blood')) return 'blood';
	return /\.[cm]?[jt]sx?$/.test(ruta) ? 'js' : 'otro';
}

/** Blood's operators: JavaScript's, without the `-` and the `>` of `->` and `=>`. */
const OP_REEMPLAZOS_BLOOD: typeof OP_REEMPLAZOS = OP_REEMPLAZOS.map(([regex, reemplazo, etiqueta]) => {
	if (reemplazo === '>=') return [/(?<![<>=!-])>(?![=])/g, reemplazo, etiqueta];
	if (reemplazo === '+' && etiqueta === 'aritmética') return [/(?<![<>=!+-])-(?![-=>])/g, reemplazo, etiqueta];
	return [regex, reemplazo, etiqueta];
});

/** Python's operators: its words for the logical ones, and no `->`, shifts, floor division or power. */
const OP_REEMPLAZOS_PYTHON: typeof OP_REEMPLAZOS = [
	[/<=/g, '<', 'comparación'],
	[/(?<!>)>=/g, '>', 'comparación'],
	[/(?<!<)<(?![=<])/g, '<=', 'comparación'],
	[/(?<![->])>(?![=>])/g, '>=', 'comparación'],
	[/==/g, '!=', 'igualdad'],
	[/!=/g, '==', 'desigualdad'],
	[/\+(?!=)/g, '-', 'aritmética'],
	[/-(?![=>])/g, '+', 'aritmética'],
	[/(?<!\*)\*(?![*=])/g, '/', 'aritmética'],
	[/(?<!\/)\/(?![/=])/g, '*', 'aritmética'],
	[/\bTrue\b/g, 'False', 'booleano'],
	[/\bFalse\b/g, 'True', 'booleano'],
	[/\band\b/g, 'or', 'lógico'],
	[/\bor\b/g, 'and', 'lógico'],
	[/\bis not\b/g, 'is', 'identidad'],
	[/\bnot in\b/g, 'in', 'pertenencia'],
	[/(?<!\bis )\bnot (?!in\b)/g, '', 'lógico']
];

/** Characters after which a `/` opens a regex literal instead of dividing. */
const ANTES_DE_REGEX = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const PALABRAS_ANTES_DE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);
const DESPUES_DE_GENERICO = new Set('(),;{}[]|&=?:\.>'.split(''));

/** A line that is only types: an `import`, the start of a `type` or an `interface`, the next member of a union. */
const LINEAS_DE_TIPOS = [
	/^\s*import\s+(?!\()/,
	/^\s*(?:export\s+)?(?:type\s+[A-Za-z_$][\w$]*(?:\s*<[^>]*>)?\s*=|interface\s+[A-Za-z_$][\w$]*\b)/,
	/^\s*\|(?!\|)/
];
/** What each bracket other than `<>` adds to the depth. */
const PASO_DE_CORCHETE: Partial<Record<string, number>> = { '(': 1, '{': 1, '[': 1, ')': -1, '}': -1, ']': -1 };
/** What a list of types never has outside its brackets: with it, the `<` was a comparison. */
const CORTA_GENERICO = /^(?:;|&&|\|\||==|!=)/;

/** Whether the character at `p` is a `<` right after a name, as the one of a generic is. */
function abreGenerico(codigo: string, p: number, inicioLinea: number): boolean {
	return codigo[p] === '<' && codigo[p + 1] !== '=' && p > inicioLinea && /[A-Za-z0-9_$]/.test(codigo[p - 1]);
}

/** What the character at `j` adds to the depth of `<>`; the `>` of an arrow closes nothing. */
function pasoDeAngulo(codigo: string, j: number): number {
	if (codigo[j] === '<') return 1;
	return codigo[j] === '>' && codigo[j - 1] !== '=' ? -1 : 0;
}

/** The position after the `>` that closes the `<` at `p`; undefined when the line has none, or what is between is not a list of types. */
function finDeGenerico(codigo: string, esCodigo: boolean[], p: number, finLinea: number): number | undefined {
	let angulos = 1;
	let otros = 0;
	for (let j = p + 1; j < finLinea; j++) {
		if (!esCodigo[j]) continue;
		angulos += pasoDeAngulo(codigo, j);
		if (angulos === 0) return otros === 0 && j > p + 1 ? j + 1 : undefined;
		otros += PASO_DE_CORCHETE[codigo[j]] ?? 0;
		if (otros < 0 || (otros === 0 && CORTA_GENERICO.test(codigo.slice(j, j + 2)))) return undefined;
	}
	return undefined;
}

/** Whether what follows a `<...>` that ends at `fin` can follow a generic: the end of the line or one of `DESPUES_DE_GENERICO`. */
function sigueAGenerico(codigo: string, fin: number, finLinea: number): boolean {
	let k = fin;
	while (k < finLinea && (codigo[k] === ' ' || codigo[k] === '\t')) k++;
	return k === finLinea || DESPUES_DE_GENERICO.has(codigo[k]);
}

/** Masks the generic `<...>` type lists of a line. */
function enmascararGenericos(codigo: string, esCodigo: boolean[], inicio: number, finLinea: number): void {
	for (let p = inicio; p < finLinea; p++) {
		if (!esCodigo[p] || !abreGenerico(codigo, p, inicio)) continue;
		const fin = finDeGenerico(codigo, esCodigo, p, finLinea);
		if (fin === undefined || !sigueAGenerico(codigo, fin, finLinea)) continue;
		esCodigo.fill(false, p, fin);
		p = fin - 1;
	}
}

/** Masks TypeScript type-only lines (`import`, `type`, `interface`, union continuations) and generic `<...>` type lists. */
function enmascararTiposTs(codigo: string, esCodigo: boolean[]): void {
	let inicio = 0;
	for (const linea of codigo.split('\n')) {
		const finLinea = inicio + linea.length;
		if (LINEAS_DE_TIPOS.some((tipo) => tipo.test(linea))) esCodigo.fill(false, inicio, finLinea);
		else enmascararGenericos(codigo, esCodigo, inicio, finLinea);
		inicio = finLinea + 1;
	}
}

/** What the readers of a source share: the mask of code characters, the cursor, and skipping what is not code. */
abstract class LectorDeMascara {
	readonly esCodigo: boolean[];
	protected readonly codigo: string;
	protected i = 0;

	constructor(codigo: string) {
		this.codigo = codigo;
		this.esCodigo = new Array<boolean>(codigo.length).fill(true);
	}

	/** What is from the current position to `hasta` is not code. */
	protected saltar(hasta: number): void {
		this.esCodigo.fill(false, this.i, Math.min(hasta, this.codigo.length));
		this.i = hasta;
	}
}

/** Reads a JavaScript or TypeScript source token by token and marks which characters are code (see `mascaraDeCodigo`). */
class LectorDeCodigo extends LectorDeMascara {
	private llaves = 0;
	/** Each open template remembers the brace depth of its current `${` hole. */
	private readonly plantillas: number[] = [];
	/** The last character that is not space, and the word it ends if it ends one: they tell a regex from a division. */
	private anterior = '';
	private ultimaPalabra = '';

	leer(): boolean[] {
		while (this.i < this.codigo.length) this.leerToken(this.codigo[this.i]);
		return this.esCodigo;
	}

	private leerToken(c: string): void {
		if (c === '/') this.leerBarra();
		else if (c === "'" || c === '"') this.leerCadena(c);
		else if (c === '`') this.leerPlantilla();
		else if (c === '}' && this.plantillas.at(-1) === this.llaves) {
			this.plantillas.pop();
			this.leerPlantilla();
		} else if (/[A-Za-z_$]/.test(c)) this.leerPalabra();
		else this.leerSigno(c);
	}

	/** As `saltar`, for a literal: a value, after which a `/` divides. */
	private saltarLiteral(hasta: number, anterior: string): void {
		this.saltar(hasta);
		this.anterior = anterior;
		this.ultimaPalabra = '';
	}

	/** A `/` opens a comment or a regex, or divides. */
	private leerBarra(): void {
		const siguiente = this.codigo[this.i + 1];
		if (siguiente === '/') this.saltar(this.finDe('\n', this.i, 0));
		else if (siguiente === '*') this.saltar(this.finDe('*/', this.i + 2, 2));
		else if (this.abreRegex()) this.saltarLiteral(this.finDeRegex(), '/re');
		else this.leerSigno('/');
	}

	/** The position `extra` characters after the start of the next `cierre`, or the end of the source. */
	private finDe(cierre: string, desde: number, extra: number): number {
		const fin = this.codigo.indexOf(cierre, desde);
		return fin === -1 ? this.codigo.length : fin + extra;
	}

	private abreRegex(): boolean {
		return this.anterior === '' || ANTES_DE_REGEX.has(this.anterior) || PALABRAS_ANTES_DE_REGEX.has(this.ultimaPalabra);
	}

	/** The position after the regex literal that starts here, flags included. */
	private finDeRegex(): number {
		const { codigo } = this;
		let j = this.i + 1;
		let clase = false;
		while (j < codigo.length && codigo[j] !== '\n' && (clase || codigo[j] !== '/')) {
			if (codigo[j] === '[') clase = true;
			else if (codigo[j] === ']') clase = false;
			j += codigo[j] === '\\' ? 2 : 1;
		}
		return this.finDeLetras(j + 1, /[a-z]/i);
	}

	/** The first position from `desde` whose character is not one of `letras`. */
	private finDeLetras(desde: number, letras: RegExp): number {
		let j = desde;
		while (j < this.codigo.length && letras.test(this.codigo[j])) j++;
		return j;
	}

	private leerCadena(cierre: string): void {
		const { codigo } = this;
		let j = this.i + 1;
		while (j < codigo.length && codigo[j] !== cierre && codigo[j] !== '\n') j += codigo[j] === '\\' ? 2 : 1;
		this.saltarLiteral(j + 1, cierre);
	}

	/** The text of a template, from the backtick or the `}` before it to its end or to its next `${` hole. */
	private leerPlantilla(): void {
		const { codigo } = this;
		let j = this.i + 1;
		while (j < codigo.length && codigo[j] !== '`' && !codigo.startsWith('${', j)) j += codigo[j] === '\\' ? 2 : 1;
		const termina = codigo[j] === '`';
		if (!termina) this.plantillas.push(this.llaves);
		this.saltarLiteral(termina ? j + 1 : j + 2, '`');
	}

	private leerPalabra(): void {
		const fin = this.finDeLetras(this.i + 1, /[A-Za-z0-9_$]/);
		this.ultimaPalabra = this.codigo.slice(this.i, fin);
		this.anterior = this.codigo[fin - 1];
		this.i = fin;
	}

	private leerSigno(c: string): void {
		if (c === '{') this.llaves++;
		else if (c === '}') this.llaves--;
		if (!/\s/.test(c)) {
			this.anterior = c;
			this.ultimaPalabra = '';
		}
		this.i++;
	}
}

/**
 * Which characters of the source are code: string, template and regex literals, comments and TypeScript type-only
 * constructs are not, so their contents are never mutated. The `${…}` holes of a template are code again.
 */
function mascaraDeCodigo(codigo: string): boolean[] {
	const esCodigo = new LectorDeCodigo(codigo).leer();
	enmascararTiposTs(codigo, esCodigo);
	return esCodigo;
}

/** Reads a Blood source and marks which characters are code (see `mascaraDeBlood`). */
class LectorDeBlood extends LectorDeMascara {
	private llaves = 0;
	/** Each open `${` hole remembers the brace depth it opened at and the string it goes back to. */
	private readonly huecos: { llaves: number; cierre: string }[] = [];

	leer(): boolean[] {
		while (this.codigo[this.i] !== undefined) this.leerToken();
		return this.esCodigo;
	}

	private leerToken(): void {
		const { codigo, i } = this;
		const crudo = this.hashesDeCruda();
		if (codigo.startsWith('//', i)) this.saltar(this.finDe('\n', i));
		else if (codigo[i] === '"') this.abrirCadena();
		else if (crudo !== undefined) this.saltar(this.finDe(`"${crudo}`, i + crudo.length + 2) + crudo.length + 1);
		else if (codigo[i] === "'") this.leerCaracter();
		else if (codigo[i] === '}' && this.huecos.at(-1)?.llaves === this.llaves) this.leerCadena(this.huecos.pop()!.cierre, i + 1);
		else this.leerSigno(codigo[i]);
	}

	/** The `#`s of the raw string `r#"…"#` that opens here; undefined when none does (`r#name` is a raw name). */
	private hashesDeCruda(): string | undefined {
		const { codigo, i } = this;
		if (/\w/.test(codigo[i - 1] ?? '')) return undefined;
		return /^r(#*)"/.exec(codigo.slice(i, i + 64))?.[1];
	}

	private abrirCadena(): void {
		const triple = this.codigo.startsWith('"""', this.i);
		this.leerCadena(triple ? '"""' : '"', this.i + (triple ? 3 : 1));
	}

	/** The position of the next `cierre` from `desde`, or the end of the source. */
	private finDe(cierre: string, desde: number): number {
		const fin = this.codigo.indexOf(cierre, desde);
		return fin === -1 ? this.codigo.length : fin;
	}

	/** The text of a string from `desde` to its `cierre` or to its next `${` hole; `$$` is a dollar. */
	private leerCadena(cierre: string, desde: number): void {
		const { codigo } = this;
		let j = desde;
		while (codigo[j] !== undefined && !codigo.startsWith(cierre, j) && !codigo.startsWith('${', j)) j += codigo[j] === '\\' || codigo.startsWith('$$', j) ? 2 : 1;
		const hueco = codigo.startsWith('${', j);
		if (hueco) this.huecos.push({ llaves: this.llaves, cierre });
		this.saltar(j + (hueco ? 2 : cierre.length));
	}

	private leerCaracter(): void {
		const { codigo } = this;
		let j = this.i + 1;
		while (codigo[j] !== undefined && codigo[j] !== "'" && codigo[j] !== '\n') j += codigo[j] === '\\' ? 2 : 1;
		this.saltar(j + 1);
	}

	private leerSigno(c: string): void {
		if (c === '{') this.llaves++;
		else if (c === '}') this.llaves--;
		this.i++;
	}
}

/**
 * Which characters of a Blood source are code: `//` and `///` comments, strings (`"…"`, `"""…"""`, `r"…"`, `r#"…"#`), chars
 * and the angle brackets of a type are not. The `${…}` holes of a string are code again.
 */
function mascaraDeBlood(codigo: string): boolean[] {
	const esCodigo = new LectorDeBlood(codigo).leer();
	let inicio = 0;
	for (const linea of codigo.split('\n')) {
		enmascararGenericos(codigo, esCodigo, inicio, inicio + linea.length);
		inicio += linea.length + 1;
	}
	return esCodigo;
}

/** Which characters of a Python source are code: strings (docstrings and f-strings whole) and comments are not. */
function mascaraDePython(codigo: string): boolean[] {
	const esCodigo = new Array<boolean>(codigo.length).fill(true);
	let i = 0;
	while (i < codigo.length) {
		const c = codigo[i];
		let fin = i + 1;
		if (c === '#') {
			while (fin < codigo.length && codigo[fin] !== '\n') fin++;
		} else if (c === "'" || c === '"') {
			const cierre = codigo.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
			fin = i + cierre.length;
			while (fin < codigo.length && !codigo.startsWith(cierre, fin) && (cierre.length === 3 || codigo[fin] !== '\n')) fin += codigo[fin] === '\\' ? 2 : 1;
			fin = Math.min(fin + cierre.length, codigo.length);
		} else {
			i++;
			continue;
		}
		esCodigo.fill(false, i, fin);
		i = fin;
	}
	return esCodigo;
}

/** A `*` with no operand on its left: star arguments and parameters, unpacking, `import *`. */
function esAsteriscoUnario(codigo: string, pos: number): boolean {
	const antes = codigo.slice(0, pos).trimEnd();
	return antes === '' || /[(,[{=:]$|\b(?:lambda|import|return|yield|in)$/.test(antes);
}

/** `return <expr>` that starts and ends on the line: cutting a longer statement would leave a syntax error. */
function esReturnCompletoPython(codigo: string, esCodigo: boolean[], inicio: number, linea: string): boolean {
	if (!/^\s*return\s+[^\s#]/.test(linea) || /^\s*return\s+(None|True|False)\s*(#.*)?$/.test(linea)) return false;
	const fin = inicio + linea.length;
	if (linea.endsWith('\\') || (fin < codigo.length && !esCodigo[fin])) return false;
	let abiertos = 0;
	for (let p = inicio; p < fin; p++) {
		if (!esCodigo[p]) continue;
		if ('([{'.includes(codigo[p])) abiertos++;
		else if (')]}'.includes(codigo[p])) abiertos--;
	}
	return abiertos === 0;
}

/** A source with its mask: which of its characters are code. */
interface Fuente {
	codigo: string;
	esCodigo: boolean[];
	lenguaje: Lenguaje;
}

const TABLAS: Record<Lenguaje, typeof OP_REEMPLAZOS> = { js: OP_REEMPLAZOS, otro: OP_REEMPLAZOS, python: OP_REEMPLAZOS_PYTHON, blood: OP_REEMPLAZOS_BLOOD };
const MASCARAS: Record<Lenguaje, (codigo: string) => boolean[]> = { js: mascaraDeCodigo, otro: mascaraDeCodigo, python: mascaraDePython, blood: mascaraDeBlood };

/** A line of the source, and where it starts in it. */
interface Linea {
	texto: string;
	numero: number;
	inicio: number;
}

/** The operators and booleans of the line that are code, in the order of their table. */
function mutantesDeOperadores({ codigo, esCodigo, lenguaje }: Fuente, { texto, numero, inicio }: Linea): Mutante[] {
	const seMuta = ({ 0: original, index }: RegExpExecArray) =>
		esCodigo[inicio + index] && !(lenguaje === 'python' && original === '*' && esAsteriscoUnario(codigo, inicio + index));
	return TABLAS[lenguaje].flatMap(([regex, reemplazo, etiqueta]) =>
		[...texto.matchAll(regex)].filter(seMuta).map(({ 0: original, index }) => ({ linea: numero, col: index, original, reemplazo, etiqueta }))
	);
}

/** `return <expr>` that is the whole line and does not give a constant already. */
const esReturnCompletoJs = (linea: string) => /^\s*return\s+[^;]+;?$/.test(linea) && !/^\s*return\s+(undefined|null|None|false|true);?$/.test(linea);

/** `return <expr>` that gives nothing instead, when the line is one. Blood has nothing to give: `return undefined` does not compile. */
function mutantesDeRetorno({ codigo, esCodigo, lenguaje }: Fuente, { texto, numero, inicio }: Linea): Mutante[] {
	const col = texto.indexOf('return ');
	if (lenguaje === 'blood' || !esCodigo[inicio + col]) return [];
	const python = lenguaje === 'python';
	const completo = python ? esReturnCompletoPython(codigo, esCodigo, inicio, texto) : col !== -1 && esReturnCompletoJs(texto);
	return completo ? [{ linea: numero, col, original: texto.trim(), reemplazo: python ? 'return None' : 'return undefined;', etiqueta: 'retorno' }] : [];
}

/** A line that starts with `#`: in JavaScript it is a private member, except the one that says what runs a script; Blood has no `#` comments. */
function esComentarioConNumeral(lenguaje: Lenguaje, { texto, numero }: Linea): boolean {
	if (lenguaje === 'blood') return false;
	return lenguaje === 'js' ? numero === 1 && texto.trim().startsWith('#!') : texto.trim().startsWith('#');
}

export function generarMutantes(original: string, lenguaje: Lenguaje = 'js'): Mutante[] {
	// A mutant says its line and column, which are the same without the \r of each line's end.
	const codigo = original.replaceAll('\r\n', '\n');
	const fuente: Fuente = { codigo, lenguaje, esCodigo: MASCARAS[lenguaje](codigo) };
	let siguiente = 0;
	return codigo.split('\n').flatMap((texto, i) => {
		const linea: Linea = { texto, numero: i + 1, inicio: siguiente };
		siguiente += texto.length + 1;
		if (esComentarioConNumeral(lenguaje, linea)) return [];
		return [...mutantesDeOperadores(fuente, linea), ...mutantesDeRetorno(fuente, linea)];
	});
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

/**
 * A runner's name where it is the program: on its own, at the end of a path, by its file (`vitest.mjs`, `jest.js`) or with
 * a version (`jest@30`). A folder named after it, or a longer name that contains it (`vitest:unit`), is not the runner.
 */
const comoPrograma = (nombre: string) => new RegExp(`(?<![\\w.@:=-])${nombre}(?:\\.[cm]?js|@[^\\s'"]+)?(?![\\w/.@:=-])`);

/** Each known runner, the words that invoke it, its stop-at-the-first-failure flag and how that flag may already be written. */
const CORTES: { nombre: string; runner: RegExp; flag: string; yaEsta: RegExp; aceptaArchivos: boolean }[] = [
	{ nombre: 'vitest', runner: comoPrograma('vitest'), flag: '--bail 1', yaEsta: /(^|\s)--bail\b/, aceptaArchivos: true },
	{ nombre: 'jest', runner: comoPrograma('jest'), flag: '--bail', yaEsta: /(^|\s)--bail\b/, aceptaArchivos: true },
	{ nombre: 'mocha', runner: comoPrograma('(?:ts-)?mocha'), flag: '--bail', yaEsta: /(^|\s)(--bail|-b)\b/, aceptaArchivos: true },
	{ nombre: 'pytest', runner: comoPrograma('pytest'), flag: '-x', yaEsta: /(^|\s)(-x|--exitfirst|--maxfail)\b/, aceptaArchivos: true },
	{ nombre: 'flutter', runner: /\b(?:flutter|dart)\s+test\b/, flag: '--fail-fast', yaEsta: /(^|\s)--fail-fast\b/, aceptaArchivos: true },
	{ nombre: 'go', runner: /\bgo\s+test\b/, flag: '-failfast', yaEsta: /(^|\s)-failfast\b/, aceptaArchivos: false },
	{ nombre: 'blood', runner: /(?<![\w.@:=-])blood\s+test(?![\w/.@:=-])/, flag: '--fail-fast', yaEsta: /(^|\s)(-x|--fail-fast)(?![\w-])/, aceptaArchivos: true }
];

/** What comes before a program whose quoted path opens the command: at most variables and the interpreter that runs it. */
const RUTA_ENTRE_COMILLAS = /^[\s({]*(?:\w+=\S*\s+)*(?:(?:\S*\/)?(?:node|bun|python[\d.]*)\s+(?:-\S+\s+)*)?(['"])(?:[^'"]*\/)?$/;

/**
 * The runner a single command calls: the first one named in it, as the names after it are its arguments. `finPrograma` is
 * where the program ends, with the quote that closes its own path, and `fin` where its words do (`vitest run`). `suelto`
 * says whether they stand outside any open quote or parenthesis, so the command can be cut there and written anew.
 */
function ubicarRunner(comando: string): { corte: (typeof CORTES)[number]; finPrograma: number; fin: number; suelto: boolean } | undefined {
	const [primero] = CORTES.flatMap((corte) => {
		const match = corte.runner.exec(comando);
		return match ? [{ corte, inicio: match.index, fin: match.index + match[0].length }] : [];
	}).sort((a, b) => a.inicio - b.inicio);
	if (!primero) return undefined;
	const { corte } = primero;
	// A quote right after the program is the program's own only when it opened its path; if not, it closes a text that
	// another program runs (`sh -c "cd web && pytest"`), and the flag belongs inside.
	const comilla = RUTA_ENTRE_COMILLAS.exec(comando.slice(0, primero.inicio))?.[1];
	const finPrograma = primero.fin + (comilla !== undefined && comando[primero.fin] === comilla ? 1 : 0);
	const run = corte.nombre === 'vitest' ? /^\s+run(?![\w/.@:=-])/.exec(comando.slice(finPrograma)) : null;
	const suelto = !/['"(`]/.test(comando.slice(0, finPrograma).replace(/'[^']*'|"[^"]*"|\$\([^()]*\)|`[^`]*`/g, ''));
	return { corte, finPrograma, fin: finPrograma + (run?.[0].length ?? 0), suelto };
}

/**
 * The test command with each known runner told to stop at its first failing test: a mutant only needs the suite to
 * fail, so the rest of the run is wasted. The flag goes right after the runner's words (go reads flags before its
 * packages). A command that names no known runner (a script such as `npm test`) stays as written.
 */
export function conCorteAlPrimerFallo(comando: string): { comando: string; reconocido: boolean } {
	let reconocido = false;
	const partes = comando.split(/(\s*(?:&&|\|\||;|\|)\s*)/).map((parte) => {
		const runner = ubicarRunner(parte);
		if (!runner) return parte;
		reconocido = true;
		if (runner.corte.yaEsta.test(parte)) return parte;
		return `${parte.slice(0, runner.fin)} ${runner.corte.flag}${parte.slice(runner.fin)}`;
	});
	return { comando: partes.join(''), reconocido };
}

/** Flags of known test runners that take a separate value argument (so the next token is not treated as a file path). */
const FLAGS_CON_VALOR = new Set([
	'--bail', '--project', '--config', '-c', '--root', '--reporter', '--pool', '--maxWorkers', '--max-workers',
	'--testPathPattern', '--testNamePattern', '-t', '-k', '-m', '--timeout', '--maxfail', '--concurrency', '--shard'
]);

/** The options written after the runner, each with its value, without the path filters. `--bail` takes a value only when it is a number. */
function opciones(resto: string): string[] {
	const tokens = resto.match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
	const flags: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (!t.startsWith('-')) continue;
		flags.push(t);
		const siguiente = tokens[i + 1];
		if (siguiente !== undefined && FLAGS_CON_VALOR.has(t) && (t !== '--bail' || /^\d+$/.test(siguiente))) flags.push(tokens[++i]);
	}
	return flags;
}

/**
 * Builds a fast probe command targeting specific test files for a known single-command runner, stripping any trailing
 * positional path filters from the full command. Returns undefined for compound commands, unsupported runners or a runner
 * inside quotes or parentheses, whose end would be lost: the shell would refuse the command, and that counts as a kill.
 */
export function comandoRapido(testCommand: string, archivosTest: string[]): string | undefined {
	if (archivosTest.length === 0) return undefined;
	if (/&&|\|\||[;|<>]/.test(testCommand)) return undefined;
	const runner = ubicarRunner(testCommand);
	if (!runner?.corte.aceptaArchivos || !runner.suelto) return undefined;
	const prefijo = testCommand.slice(0, runner.fin);
	const resto = testCommand.slice(runner.fin).trim();
	const flags = opciones(resto);
	const citados = archivosTest.map((a) => (/[\s'"]/.test(a) ? JSON.stringify(a) : a));
	return [prefijo, ...flags, ...citados].join(' ');
}

/**
 * Builds a Vitest `related` command for `archivoRel` (`vitest related <file> --run --passWithNoTests ...`) so phase 1
 * covers indirect importers when no stem-matched test file exists. Returns undefined for non-Vitest or compound commands.
 */
export function comandoRelacionados(testCommand: string, archivoRel: string): string | undefined {
	if (/&&|\|\||[;|<>]/.test(testCommand)) return undefined;
	const runner = ubicarRunner(testCommand);
	if (runner?.corte.nombre !== 'vitest' || !runner.suelto) return undefined;
	const programa = testCommand.slice(0, runner.finPrograma);
	const resto = testCommand.slice(runner.fin).trim();
	const flags = opciones(resto);
	if (!flags.includes('--run')) flags.unshift('--run');
	if (!flags.includes('--passWithNoTests')) flags.push('--passWithNoTests');
	const citado = /[\s'"]/.test(archivoRel) ? JSON.stringify(archivoRel) : archivoRel;
	return [programa, 'related', citado, ...flags].join(' ');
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
	const patron = new RegExp(`^(?:${escapado}\\.(?:test|spec)\\.[^.]+|${escapado}_test\\.[^.]+|${escapado}_tests\\.blood|test_${escapado}\\.[^.]+)$`);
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
function extraerTestFallido(salida: string, cwd: string): string | undefined {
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

interface Asesino {
	archivo: string;
	test?: string;
}

/**
 * Writes one version of a mutated file. Python matches a compiled copy by size and mtime in seconds, so a run could take
 * another version's: each write deletes it. Telling Python to keep none is not enough, since an interpreter started with
 * -E (pipx writes it in the scripts it installs) ignores the PYTHON* variables.
 */
function escribirVersion(ruta: string, contenido: string): void {
	writeFileSync(ruta, contenido);
	const cache = join(dirname(ruta), '__pycache__');
	if (!ruta.endsWith('.py') || !existsSync(cache)) return;
	try {
		for (const compilado of readdirSync(cache)) {
			if (compilado.startsWith(`${basename(ruta, '.py')}.`) && compilado.endsWith('.pyc')) rmSync(join(cache, compilado), { force: true });
		}
	} catch {
		// A cache of another user (root in a container): no run compiles a mutant into it either. What it holds is from the
		// past, so a version dated in the future never matches it.
		const fecha = Date.now() / 1000 + 2;
		utimesSync(ruta, fecha, fecha);
	}
}

/** Up when a recorded kill can no longer be trusted. 2: a failure counts only when the same run passes without the mutant. */
const VERSION_MUERTOS = 2;

/**
 * A killed mutant's fingerprint and its enclosing top-level block key (for per-block killer persistence).
 * Lines added elsewhere in the file move it without changing either key; any edit to its block does.
 */
function huellasYBloques(codigo: string, archivo: string, comando: string): { huella: (m: Mutante) => string; bloque: (linea: number) => string } {
	const lineas = codigo.split('\n');
	const inicios = iniciosDeBloque(lineas);
	const textoPorInicio = new Map<number, string>();
	const clavePorInicio = new Map<number, string>();
	const textoDe = (inicio: number): string => {
		let t = textoPorInicio.get(inicio);
		if (t === undefined) {
			let fin = inicio + 1;
			while (fin < lineas.length && inicios[fin] === inicio) fin++;
			t = lineas.slice(inicio, fin).join('\n');
			textoPorInicio.set(inicio, t);
		}
		return t;
	};
	return {
		huella: (m) => {
			const inicio = inicios[m.linea - 1];
			return createHash('sha256')
				.update(JSON.stringify([VERSION_MUERTOS, archivo, comando, textoDe(inicio), m.linea - 1 - inicio, m.col, m.original, m.reemplazo, m.etiqueta]))
				.digest('hex');
		},
		bloque: (linea) => {
			const inicio = inicios[linea - 1];
			let clave = clavePorInicio.get(inicio);
			if (clave === undefined) {
				clave = createHash('sha256').update(JSON.stringify([archivo, textoDe(inicio)])).digest('hex').slice(0, 16);
				clavePorInicio.set(inicio, clave);
			}
			return clave;
		}
	};
}

function leerMuertos(ruta: string): Set<string> {
	try {
		return new Set(JSON.parse(readFileSync(ruta, 'utf8')) as string[]);
	} catch {
		return new Set();
	}
}

function leerAsesinos(ruta: string): Map<string, Asesino> {
	try {
		const crudo = JSON.parse(readFileSync(ruta, 'utf8')) as Record<string, Asesino>;
		return new Map(Object.entries(crudo).filter(([, v]) => v && typeof v.archivo === 'string'));
	} catch {
		return new Map();
	}
}

function escribirAtomico(ruta: string, contenido: string): void {
	const temporal = `${ruta}.${process.pid}.tmp`;
	// The suite may have removed the tmp dir.
	mkdirSync(dirname(ruta), { recursive: true });
	writeFileSync(temporal, contenido);
	renameSync(temporal, ruta);
}

interface Corrida {
	status: number | null;
	senal?: Interrupcion;
	timeout?: boolean;
	salida: string;
	duracionMs: number;
	fallidoArchivo?: string;
	fallidoTest?: string;
	vacio?: boolean;
}

const fallo = (c: Corrida): boolean => c.timeout === true || c.status !== 0;

const ultimasLineas = (salida: string): string => salida.trimEnd().split('\n').slice(-20).join('\n');

const SIN_CORRER: Corrida = { status: null, salida: '', duracionMs: 0 };

/** The timer of a limit; without a limit there is none. */
const alVencer = (limiteMs: number | undefined, hacer: () => void) => (limiteMs === undefined ? undefined : setTimeout(hacer, limiteMs));

/** Kills a detached child with everything it started. */
function matarGrupo(hijo: ChildProcess, senal: NodeJS.Signals = 'SIGKILL'): void {
	try {
		if (hijo.pid !== undefined) process.kill(-hijo.pid, senal);
	} catch {
		hijo.kill(senal);
	}
}

/**
 * The runs in progress. Each child has a process group of its own, so that --timeout can kill it whole, and a signal to
 * this process (Ctrl+C, a killed gate step) does not reach it: it is passed on here. From then on no run starts, and each
 * one answers with the signal, whatever its command says: Vitest ends with an exit code, which would count as a kill.
 */
class EnCurso {
	senal: Interrupcion | undefined;
	private readonly hijos = new Set<ChildProcess>();

	agregar(hijo: ChildProcess): void {
		this.hijos.add(hijo);
		hijo.once('close', () => this.hijos.delete(hijo));
	}

	/** Until its 'close', which waits for what it started and still holds its output, though the child itself is dead. */
	tiene(hijo: ChildProcess): boolean {
		return this.hijos.has(hijo);
	}

	/** What a run answers: once interrupted, the signal and not what the command said. */
	respuesta(r: Corrida): Corrida {
		return this.senal ? { ...r, senal: this.senal } : r;
	}

	interrumpir(senal: Interrupcion): void {
		this.senal ??= senal;
		for (const hijo of this.hijos) {
			matarGrupo(hijo, 'SIGTERM');
			// One that does not end on its own does not hold the run, and what it started does not outlive it.
			const plazo = setTimeout(() => matarGrupo(hijo), 2_000);
			hijo.once('close', () => {
				clearTimeout(plazo);
				matarGrupo(hijo);
			});
		}
	}
}

/** The key a run of `--runner vitest` is remembered by; without arguments, the whole suite. */
const claveDeTests = (filtros?: string[], excluir?: string[], test?: string): string => JSON.stringify([filtros, excluir, test]);

/** Without a callback, a message to a worker that has just died is an 'error' event that ends this process. */
function enviar(hijo: ChildProcess, mensaje: MensajeAlWorker): void {
	hijo.send(mensaje, (error) => {
		if (error) matarGrupo(hijo);
	});
}

class ClienteVitestWorker {
	private hijo: ChildProcess | undefined;
	private seq = 0;
	relacionados: Record<string, string[]> = {};
	private readonly dir: string;
	private readonly opciones: OpcionesVitestWorker;
	private readonly objetivos: string[];
	private readonly enCurso: EnCurso;

	constructor(enCurso: EnCurso, dir: string, opciones: OpcionesVitestWorker, objetivos: string[]) {
		this.enCurso = enCurso;
		this.dir = dir;
		this.opciones = opciones;
		this.objetivos = objetivos;
	}

	async iniciar(): Promise<void> {
		// One that a signal ended has no exit code.
		if (this.hijo?.exitCode === null && this.hijo.signalCode === null && !this.hijo.killed) return;
		const hijo = spawn(process.execPath, [VITEST_WORKER], {
			cwd: this.dir,
			stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
			detached: true
		});
		this.hijo = hijo;
		this.enCurso.agregar(hijo);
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
			enviar(hijo, { tipo: 'init', opciones: this.opciones, objetivos: this.objetivos });
		});
	}

	async correr(archivoAbs: string, filtros?: string[], excluir?: string[], limiteMs?: number, nombreTest?: string): Promise<Corrida> {
		if (this.enCurso.senal) return this.enCurso.respuesta(SIN_CORRER);
		await this.iniciar();
		const hijo = this.hijo!;
		const id = ++this.seq;
		const inicio = Date.now();
		return new Promise<Corrida>((resolver) => {
			let expiro = false;
			const terminar = (r: Corrida) => {
				clearTimeout(temporizador);
				hijo.off('message', alMensaje);
				hijo.off('close', alCerrar);
				resolver(this.enCurso.respuesta(r));
			};
			const temporizador = alVencer(limiteMs, () => {
				expiro = true;
				matarGrupo(hijo);
				this.hijo = undefined;
			});
			const alMensaje = (msg: RespuestaDelWorker) => {
				if (msg.tipo === 'resultado' && msg.id === id) {
					terminar({
						status: msg.ok ? 0 : 1,
						salida: '',
						duracionMs: msg.duracionMs,
						fallidoArchivo: msg.fallidoArchivo,
						fallidoTest: msg.fallidoTest,
						vacio: msg.vacio
					});
				} else if (msg.tipo === 'error' && (msg.id === undefined || msg.id === id)) {
					terminar({ status: 1, salida: msg.mensaje, duracionMs: Date.now() - inicio });
				}
			};
			const alCerrar = (status: number | null, signal: NodeJS.Signals | null) => {
				this.hijo = undefined;
				terminar({
					status,
					senal: expiro ? undefined : INTERRUPCIONES.find((s) => s === signal),
					timeout: expiro || undefined,
					salida: '',
					duracionMs: Date.now() - inicio
				});
			};
			hijo.on('message', alMensaje);
			hijo.on('close', alCerrar);
			enviar(hijo, { tipo: 'correr', id, archivoAbs, filtros, excluir, nombreTest });
		});
	}

	async cerrar(): Promise<void> {
		const hijo = this.hijo;
		this.hijo = undefined;
		if (!hijo || !this.enCurso.tiene(hijo)) return;
		await new Promise<void>((resolver) => {
			const t = setTimeout(() => {
				matarGrupo(hijo);
				resolver();
			}, 2_000);
			hijo.once('close', () => {
				clearTimeout(t);
				resolver();
			});
			enviar(hijo, { tipo: 'cerrar' });
		});
	}
}

interface Sitio {
	/** Its place among the mutants of the file, for the final list. */
	indice: number;
	mutante: Mutante;
}

interface ObjetivoArchivo {
	archivoRel: string;
	rutaAbs: string;
	original: string;
	total: number;
	reusados: number;
	sinCobertura: number;
	porCorrer: Sitio[];
	huella: (m: Mutante) => string;
	bloque: (linea: number) => string;
	relacionados: string[];
	ultimoAsesino?: Asesino;
	hechos: number;
	muertos: number;
	vivos: (Sitio & { sinCobertura?: boolean })[];
	/** The mutants the compiler rejected: neither killed nor survivors. */
	rechazados: number;
}

/**
 * Splits a simple command into [bin, ...args], or returns undefined when only a shell reads it right: shell syntax, or a
 * quote inside a word (`--grep='a b'`).
 */
function comandoDirecto(cmd: string): [string, string[]] | undefined {
	if (/[&|;<>()$`\\*?\[\]{}~\n]/.test(cmd) || /^[A-Za-z_]\w*=/.test(cmd.trimStart())) return undefined;
	if (!/^\s*(?:(?:'[^']*'|"[^"]*"|[^\s'"]+)(?:\s+|$))+$/.test(cmd)) return undefined;
	const [programa, ...argumentos] = cmd.match(/'[^']*'|"[^"]*"|\S+/g)!.map((palabra) => palabra.replace(/^(['"])(.*)\1$/, '$2'));
	return [programa, argumentos];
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

/** The end of the command before its report: what it says, on stderr unless the exit code is 0. */
class Fin extends Error {
	readonly codigo: number;

	constructor(codigo: number, mensaje: string) {
		super(mensaje);
		this.codigo = codigo;
	}
}

interface Opciones {
	archivos: string[];
	maxMutantes?: number;
	testCommand?: string;
	desde?: string;
	fresca: boolean;
	skipBaseline: boolean;
	usarRelated: boolean;
	runner: 'process' | 'vitest';
	workers: number;
	timeoutMs?: number;
	lcov?: string;
	sinLcov: boolean;
}

const INTERRUPTORES = new Map<string, Partial<Opciones>>([
	['--fresh', { fresca: true }],
	['--skip-baseline', { skipBaseline: true }],
	['--related', { usarRelated: true }],
	['--no-lcov', { sinLcov: true }]
]);

/** The options that take a value. The first three refuse a missing one; the others, written last without it, are ignored. */
const CON_VALOR = new Map<string, (valor: string | undefined) => Partial<Opciones>>([
	[
		'--runner',
		(valor = '') => {
			if (valor !== 'process' && valor !== 'vitest') throw new Fin(1, `bdd-pipeline mutate: --runner espera «process» o «vitest», no «${valor}»`);
			return { runner: valor };
		}
	],
	[
		'--workers',
		(valor = '') => {
			if (!/^\d+$/.test(valor) || Number(valor) < 1) throw new Fin(1, `bdd-pipeline mutate: --workers espera un entero positivo, no «${valor}»`);
			return { workers: Number(valor) };
		}
	],
	[
		'--timeout',
		(valor = '') => {
			const timeoutMs = parsearDuracionMs(valor);
			if (timeoutMs === undefined) throw new Fin(1, `bdd-pipeline mutate: --timeout espera una duración positiva (ej. 30s, 500ms, 2m), no «${valor}»`);
			return { timeoutMs };
		}
	],
	['--lcov', (valor) => (valor === undefined ? {} : { lcov: valor })],
	['--max', (valor) => (valor === undefined ? {} : { maxMutantes: Number.parseInt(valor, 10) })],
	['--since', (valor) => (valor === undefined ? {} : { desde: valor })],
	['--test-command', (valor) => (valor === undefined ? {} : { testCommand: valor })]
]);

function leerOpciones(args: string[]): Opciones {
	const opciones: Opciones = { archivos: [], fresca: false, skipBaseline: false, usarRelated: false, runner: 'process', workers: 1, sinLcov: false };
	for (let i = 0; i < args.length; i++) {
		const leer = CON_VALOR.get(args[i]);
		if (leer) Object.assign(opciones, leer(args[++i]));
		else if (!args[i].startsWith('--')) opciones.archivos.push(args[i]);
		else Object.assign(opciones, INTERRUPTORES.get(args[i]));
	}
	if (opciones.archivos.length === 0) {
		throw new Fin(
			1,
			'uso: bdd-pipeline mutate <archivo...> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>] [--skip-baseline] [--timeout <dur>] [--lcov <ruta>] [--no-lcov] [--related] [--runner <process|vitest>]'
		);
	}
	return opciones;
}

const rutaAbsoluta = (cwd: string, ruta: string): string => (isAbsolute(ruta) ? ruta : resolve(cwd, ruta));

/** The root of the repo, or `cwd` outside one, where there is no way to copy the project for more workers. */
function raizDelRepo(cwd: string, workers: number): string {
	const raiz = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
	if (raiz.status === 0) return raiz.stdout.trim();
	if (workers > 1) throw new Fin(1, 'bdd-pipeline mutate: --workers necesita un repo git para copiar el proyecto');
	return cwd;
}

function leerLcov(opciones: Opciones, cwd: string, top: string): string | undefined {
	if (opciones.lcov !== undefined) {
		const ruta = rutaAbsoluta(cwd, opciones.lcov);
		if (!existsSync(ruta)) throw new Fin(1, `bdd-pipeline mutate: el archivo lcov ${opciones.lcov} no existe`);
		return readFileSync(ruta, 'utf8');
	}
	const archivosAbs = opciones.archivos.map((a) => rutaAbsoluta(cwd, a));
	const reciente = opciones.sinLcov ? undefined : descubrirLcovFresco(cwd, top, archivosAbs);
	return reciente && readFileSync(reciente, 'utf8');
}

function leerConfig(cwd: string): Config | undefined {
	try {
		return cargarConfig(encontrarConfig(cwd));
	} catch {
		return undefined;
	}
}

/** The pipeline's tmp dir records the run: one at a time, and a killed run's mutant does not become the next one's original. */
function registrarCorrida(tmp: string, cwd: string, archivo: string): RegistroTomado {
	const toma = tomarRegistro(tmp, archivo);
	if (!toma.tomado) {
		const { otra } = toma;
		throw new Fin(CODIGO_OCUPADO, `bdd-pipeline mutate: ${otra ? `otra corrida (pid ${otra.pid}) está mutando ${otra.archivo}` : 'no pude tomar el registro mutando.json'}; esperá a que termine`);
	}
	if (toma.huerfana) {
		const { pid, conservado } = toma.huerfana;
		const nombrar = (ruta: string) => relative(cwd, ruta);
		const hecho = conservado
			? avisoDeConservada({ ...toma.huerfana, conservado }, nombrar)
			: `restauré ${nombrar(toma.huerfana.archivo)}, que quedó mutado por una corrida anterior (pid ${pid})`;
		console.log(`bdd-pipeline mutate: ${hecho}`);
	}
	return toma.registro;
}

/** In a pipeline project the gate measures what the feature changed: without --since, so does a manual run. */
function baseDeLosCambios(opciones: Opciones, config: Config | undefined): string | undefined {
	if (opciones.desde !== undefined || !config) return opciones.desde;
	usar(config);
	const desde = commitBaseDeLaFeature();
	if (desde) console.log(`Líneas cambiadas desde ${desde.slice(0, 7)} (base de la feature)`);
	return desde;
}

/** The kills of earlier runs and of this one, saved in the pipeline's tmp dir every ten or every two seconds. */
function abrirMuertos(tmp: string | undefined) {
	const ruta = tmp ? join(tmp, 'mutantes-muertos.json') : undefined;
	const muertos = ruta ? leerMuertos(ruta) : new Set<string>();
	let sinGuardar = 0;
	let guardado = Date.now();
	const guardar = () => {
		if (!ruta || sinGuardar === 0) return;
		escribirAtomico(ruta, JSON.stringify([...muertos]));
		sinGuardar = 0;
		guardado = Date.now();
	};
	return {
		tiene: (huella: string) => muertos.has(huella),
		anotar: (huella: string) => {
			muertos.add(huella);
			sinGuardar++;
			if (sinGuardar >= 10 || Date.now() - guardado >= 2_000) guardar();
		},
		/** With --fresh a mutant that an earlier run killed can survive, or have no test that covers it. */
		olvidar: (huella: string) => {
			if (muertos.delete(huella)) sinGuardar++;
		},
		guardar
	};
}

/** The test that last killed a mutant of each block, tried first on the next one. */
function abrirAsesinos(tmp: string | undefined) {
	const ruta = tmp ? join(tmp, 'mutantes-asesinos.json') : undefined;
	const porBloque = ruta ? leerAsesinos(ruta) : new Map<string, Asesino>();
	let cambio = false;
	return {
		de: (bloque: string) => porBloque.get(bloque),
		anotar: (bloque: string, asesino: Asesino) => {
			porBloque.set(bloque, asesino);
			cambio = true;
		},
		guardar: () => {
			if (ruta && cambio) escribirAtomico(ruta, JSON.stringify(Object.fromEntries(porBloque)));
		}
	};
}

/** Where a worker runs its mutants: the project itself, or a copy of it. */
interface Lugar {
	dir: string;
	raizCopia?: string;
	vitest?: ClienteVitestWorker;
	/** The file that holds a mutant there, with its original. */
	mutado?: { ruta: string; original: string };
}

interface Trabajo extends Sitio {
	objetivo: ObjetivoArchivo;
}

interface Corte {
	codigo: number;
	motivo: string;
	archivoRel: string;
	salida?: string;
}

/** What the parts of a run share: what to measure, how, and what is known so far. */
interface Medicion {
	opciones: Opciones;
	cwd: string;
	top: string;
	config?: Config;
	tmp?: string;
	/** One line per mutant for the orchestrator's Monitor (bdd-pipeline follow), only where the pipeline keeps its tmp dir. */
	progreso?: string;
	comandoEscrito: string;
	/** The command as written, told to stop at the first failure when its runner is known. */
	testCommand: string;
	reconocido: boolean;
	/** The one of the two that runs the whole suite. */
	comandoEntero: string;
	muertos: ReturnType<typeof abrirMuertos>;
	asesinos: ReturnType<typeof abrirAsesinos>;
	/** Only where the pipeline keeps its tmp dir. */
	registro?: RegistroTomado;
	/** The files this run already mutated in place: what they hold is its own. */
	tocados: Set<string>;
	objetivos: ObjetivoArchivo[];
	trabajos: Trabajo[];
	siguiente: number;
	hechos: number;
	limite?: number;
	limiteMutanteMs?: number;
	entorno: NodeJS.ProcessEnv;
	enCurso: EnCurso;
	/**
	 * What the runs that failed with a mutant do without it. A command built here can be wrong (an option it does not
	 * know, a path it cut), and a test may not pass alone: such a run fails with every mutant, and kills none.
	 */
	sinMutante: Map<string, Promise<Corrida>>;
	descartados: string[];
	clientes: ClienteVitestWorker[];
	copias?: { dirs: string[]; borrar: () => void };
	corte?: Corte;
}

/** What decides which mutants of a file run. */
type Seleccion = Pick<Medicion, 'opciones' | 'cwd' | 'testCommand' | 'muertos'> & { desde?: string; lcov?: string };

function candidatosDe(s: Seleccion, archivoRel: string, rutaAbs: string, original: string): Mutante[] {
	const { archivos, maxMutantes } = s.opciones;
	let candidatos = generarMutantes(original, lenguajeDe(rutaAbs));
	if (s.desde !== undefined) {
		const cambios = lineasCambiadas(rutaAbs, s.desde, s.cwd);
		if ('error' in cambios) throw new Fin(1, `bdd-pipeline mutate: no pude leer los cambios de ${archivoRel} desde ${s.desde}: ${cambios.error}`);
		candidatos = candidatos.filter((m) => cambios.lineas.has(m.linea));
	}
	if (candidatos.length === 0 && archivos.length === 1) {
		const donde = s.desde === undefined ? `no se encontraron sitios de mutación en ${archivoRel}` : `no hay sitios de mutación en las líneas de ${archivoRel} cambiadas desde ${s.desde}`;
		throw new Fin(0, `\nbdd-pipeline mutate: ${donde}.\n`);
	}
	return maxMutantes !== undefined && maxMutantes > 0 ? candidatos.slice(0, maxMutantes) : candidatos;
}

/** The mutants of a file, apart from the ones an earlier run killed and the ones no test covers; undefined when it has none. */
function objetivoDe(s: Seleccion, archivoRel: string): ObjetivoArchivo | undefined {
	const rutaAbs = rutaAbsoluta(s.cwd, archivoRel);
	const original = readFileSync(rutaAbs, 'utf8');
	const candidatos = candidatosDe(s, archivoRel, rutaAbs, original);
	if (candidatos.length === 0) return undefined;
	const { huella, bloque } = huellasYBloques(original, relative(s.cwd, rutaAbs), s.testCommand);
	const restantes = s.opciones.fresca ? candidatos : candidatos.filter((m) => !s.muertos.tiene(huella(m)));
	const reusados = candidatos.length - restantes.length;
	const lineasSinCobertura = s.lcov === undefined ? undefined : lineasSinCoberturaLcov(s.lcov, rutaAbs, s.cwd);
	const sitios = restantes.map((mutante, indice) => ({ indice, mutante }));
	const vivos = sitios.filter(({ mutante }) => lineasSinCobertura?.has(mutante.linea)).map((sitio) => ({ ...sitio, sinCobertura: true }));
	for (const { mutante } of vivos) s.muertos.olvidar(huella(mutante));
	return {
		archivoRel,
		rutaAbs,
		original,
		total: candidatos.length,
		reusados,
		sinCobertura: vivos.length,
		porCorrer: sitios.filter(({ mutante }) => !lineasSinCobertura?.has(mutante.linea)),
		huella,
		bloque,
		relacionados: testsRelacionados(s.cwd, archivoRel),
		hechos: vivos.length,
		muertos: reusados,
		vivos,
		rechazados: 0
	};
}

/** Python matches a .pyc by size and mtime in seconds, so a mutant could run the compiled original: read and write none. */
function entornoDeLosTests(objetivos: ObjetivoArchivo[]): NodeJS.ProcessEnv {
	if (!objetivos.some((o) => o.rutaAbs.endsWith('.py'))) return process.env;
	return { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPYCACHEPREFIX: join(tmpdir(), `bdd-pipeline-sin-pyc-${process.pid}`) };
}

/** The project's config and its tmp dir, with the run recorded there and the file a killed run left mutated back. */
function leerProyecto(cwd: string, archivo: string): Pick<Medicion, 'config' | 'tmp' | 'progreso' | 'registro'> {
	const config = leerConfig(cwd);
	if (!config) return {};
	const carpeta = join(cwd, config.paths.tmp);
	const progreso = join(carpeta, 'progreso.log');
	if (!existsSync(carpeta)) return { config, progreso };
	return { config, progreso, tmp: carpeta, registro: registrarCorrida(carpeta, cwd, archivo) };
}

function prepararMedicion(args: string[], enCurso: EnCurso): Medicion {
	const opciones = leerOpciones(args);
	const cwd = process.cwd();
	const inexistente = opciones.archivos.find((a) => !existsSync(rutaAbsoluta(cwd, a)));
	if (inexistente !== undefined) throw new Fin(1, `bdd-pipeline mutate: el archivo ${inexistente} no existe`);
	const top = raizDelRepo(cwd, opciones.workers);
	const lcov = leerLcov(opciones, cwd, top);
	const { config, tmp, progreso, registro } = leerProyecto(cwd, rutaAbsoluta(cwd, opciones.archivos[0]));
	const comandoEscrito = opciones.testCommand || config?.gate.vars?.testCommand || 'npm test';
	const { comando: testCommand, reconocido } = conCorteAlPrimerFallo(comandoEscrito);
	const desde = baseDeLosCambios(opciones, config);
	const muertos = abrirMuertos(tmp);
	const seleccion: Seleccion = { opciones, cwd, testCommand, muertos, desde, lcov };
	const objetivos = opciones.archivos.flatMap((archivoRel) => objetivoDe(seleccion, archivoRel) ?? []);
	if (objetivos.length === 0) throw new Fin(0, '\nbdd-pipeline mutate: no se encontraron sitios de mutación.\n');
	return {
		opciones,
		cwd,
		top,
		config,
		tmp,
		progreso,
		comandoEscrito,
		testCommand,
		reconocido,
		comandoEntero: testCommand,
		muertos,
		asesinos: abrirAsesinos(tmp),
		registro,
		tocados: new Set(),
		objetivos,
		trabajos: objetivos.flatMap((objetivo) => objetivo.porCorrer.map((sitio) => ({ ...sitio, objetivo }))),
		siguiente: 0,
		hechos: 0,
		limite: plazo(),
		limiteMutanteMs: opciones.timeoutMs,
		entorno: entornoDeLosTests(objetivos),
		enCurso,
		sinMutante: new Map(),
		descartados: [],
		clientes: []
	};
}

const sumar = (objetivos: ObjetivoArchivo[], cuantos: (o: ObjetivoArchivo) => number): number => objetivos.reduce((s, o) => s + cuantos(o), 0);

function anunciar(m: Medicion): void {
	const { archivos } = m.opciones;
	const reusados = sumar(m.objetivos, (o) => o.reusados);
	const sinCobertura = sumar(m.objetivos, (o) => o.sinCobertura);
	console.log(`\n--- Mutación Nativa bdd-pipeline (${archivos.length === 1 ? archivos[0] : `${m.objetivos.length} archivos (${m.objetivos.map((o) => o.archivoRel).join(', ')})`}) ---`);
	console.log(`Sitios identificados: ${sumar(m.objetivos, (o) => o.total)}`);
	if (reusados > 0) console.log(`Ya muertos en una corrida anterior: ${reusados} (no se repiten)`);
	if (sinCobertura > 0) console.log(`Sin cobertura (lcov): ${sinCobertura} sobrevivientes sin correr la suite`);
	console.log(`Comando de test: ${m.testCommand}\n`);
	if (!m.reconocido) console.log(`bdd-pipeline mutate: no sé cortar en el primer fallo con «${m.comandoEscrito}»: cada mutante corre la suite entera\n`);
}

function correrComando(m: Medicion, dir: string, cmd: string, limiteMs?: number): Promise<Corrida> {
	if (m.enCurso.senal) return Promise.resolve(m.enCurso.respuesta(SIN_CORRER));
	return new Promise<Corrida>((resolver) => {
		const inicio = Date.now();
		const [programa, argumentos] = comandoDirecto(cmd) ?? ['bash', ['-c', cmd]];
		const hijo = spawn(programa, argumentos, { cwd: dir, detached: true, env: m.entorno });
		m.enCurso.agregar(hijo);
		let salida = '';
		let expiro = false;
		let resuelto = false;
		hijo.stdout.on('data', (d) => (salida += d));
		hijo.stderr.on('data', (d) => (salida += d));
		const temporizador = alVencer(limiteMs, () => {
			expiro = true;
			matarGrupo(hijo);
		});
		const terminar = (status: number | null, signal: NodeJS.Signals | null) => {
			if (resuelto) return;
			resuelto = true;
			clearTimeout(temporizador);
			const senal = expiro ? undefined : INTERRUPCIONES.find((s) => s === signal);
			resolver(m.enCurso.respuesta({ status, senal, timeout: expiro || undefined, salida, duracionMs: Date.now() - inicio }));
		};
		hijo.on('error', (err) => {
			salida += String(err);
			terminar(127, null);
		});
		hijo.on('close', terminar);
	});
}

const interrumpido = (senal: Interrupcion, archivoRel: string): Corte => ({
	codigo: 128 + constants.signals[senal],
	motivo: `interrumpido por ${senal}`,
	archivoRel
});

/** What the copies of the project must not share: the mutated files, and the folders the suite writes in. */
function rutasSinCompartir(m: Medicion): Set<string> {
	const rutas = new Set<string>(m.objetivos.map((o) => relative(m.top, o.rutaAbs)));
	const carpetas = m.config ? [m.config.acceptance.generatedDir, ...m.config.gate.manifests] : [];
	for (const carpeta of carpetas) {
		const rel = relative(m.top, resolve(m.cwd, carpeta));
		if (rel && !rel.startsWith('..')) rutas.add(`${rel}/`);
	}
	return rutas;
}

/** One worker mutates the file in place; more run each in its own copy, where the same paths are relative to its root. */
function abrirLugares(m: Medicion, workers: number): Lugar[] {
	if (workers <= 1) return [{ dir: m.cwd }];
	m.copias = copiasDelProyecto(m.top, workers, m.tmp ? resolve(m.tmp) : undefined, rutasSinCompartir(m));
	return m.copias.dirs.map((raizCopia) => ({ dir: join(raizCopia, relative(m.top, m.cwd)), raizCopia }));
}

/** A mutant hangs when it takes five times what the suite does, and never before 30 s. */
export const limiteSegun = (base: Pick<Corrida, 'duracionMs'>): number => Math.max(30_000, base.duracionMs * 5);

/** A suite that already fails would kill every mutant and report a perfect score: measure only from green. */
function exigirVerde(base: Corrida, salida: string | undefined): void {
	if (base.status === 0) return;
	const motivo = `bdd-pipeline mutate: la suite falla sin mutantes (exit ${base.status}): no hay nada que medir`;
	throw new Fin(1, salida === undefined ? motivo : `${motivo}\n${ultimasLineas(salida)}`);
}

async function baseConVitest(m: Medicion, inicios: Promise<unknown>): Promise<void> {
	const [primero] = m.objetivos;
	const base = await m.clientes[0].correr(primero.rutaAbs);
	if (base.senal) {
		m.corte = interrumpido(base.senal, primero.archivoRel);
		return;
	}
	if (base.status !== 0) await inicios.catch(() => {});
	exigirVerde(base, base.salida || undefined);
	m.limiteMutanteMs ??= limiteSegun(base);
	if (base.duracionMs <= m.limiteMutanteMs) m.sinMutante.set(claveDeTests(), Promise.resolve(base));
}

async function prepararVitest(m: Medicion): Promise<Lugar[]> {
	// Avoid paying repo-clone + extra Vitest boot overhead when fewer than 4 mutants remain.
	const workers = m.trabajos.length < 4 ? 1 : Math.min(m.opciones.workers, Math.ceil(m.trabajos.length / 2));
	const lugares = abrirLugares(m, workers);
	const opciones: OpcionesVitestWorker = { ...parsearOpcionesVitest(m.testCommand), ...(workers > 1 ? { singleWorker: true } : {}) };
	m.clientes = lugares.map((lugar, i) => {
		// Only worker 0 walks Vitest's module graph for related specs; workers 1..N-1 skip that startup cost.
		lugar.vitest = new ClienteVitestWorker(m.enCurso, lugar.dir, opciones, i === 0 ? m.objetivos.map((o) => relative(m.cwd, o.rutaAbs)) : []);
		return lugar.vitest;
	});
	const inicios = m.clientes.map((c) => c.iniciar());
	// One can fail while another is awaited: unhandled, it would end the process before the file is back.
	const todos = Promise.all(inicios);
	todos.catch(() => {});
	await inicios[0];
	// Merge Vitest's module-graph related specs after any stem-matched tests so indirect importers run in phase 1 too.
	for (const objetivo of m.objetivos) {
		const descubiertos = m.clientes[0].relacionados[relative(m.cwd, objetivo.rutaAbs)] ?? [];
		objetivo.relacionados = [...new Set([...objetivo.relacionados, ...descubiertos])];
	}
	// Overlap baseline on worker 0 with startup of workers 1..N-1.
	if (!m.opciones.skipBaseline) await baseConVitest(m, todos);
	await todos;
	return lugares;
}

/** The suite without mutants. With every mutant already killed there is nothing to measure, so it does not run either. */
async function baseConComando(m: Medicion): Promise<Corrida | undefined> {
	if (m.opciones.skipBaseline || sinTiempo(m.limite) || m.trabajos.length === 0) return undefined;
	const base = await correrComando(m, m.cwd, m.testCommand);
	// When no test is named as the one that failed, the stop flag may have broken the command: try it as written.
	if (base.senal || !fallo(base) || m.testCommand === m.comandoEscrito || extraerTestFallido(base.salida, m.cwd)) return base;
	const escrita = await correrComando(m, m.cwd, m.comandoEscrito);
	if (!fallo(escrita)) {
		m.comandoEntero = m.comandoEscrito;
		m.descartados.push(m.testCommand);
	}
	return escrita;
}

/** Without copies, what is known of the whole suite before the first mutant. */
function confiarEnLaBase(m: Medicion, base: Corrida | undefined): void {
	if (base) {
		if (base.duracionMs <= (m.limiteMutanteMs ?? Infinity)) m.sinMutante.set(m.comandoEntero, Promise.resolve(base));
	} else if (m.opciones.skipBaseline && m.testCommand === m.comandoEscrito && m.opciones.timeoutMs === undefined) {
		// Without a baseline, a command with nothing added to it is taken at its word: --skip-baseline vouches for it, but
		// not for the time it takes.
		m.sinMutante.set(m.comandoEscrito, Promise.resolve({ status: 0, salida: '', duracionMs: 0 }));
	}
}

async function prepararComando(m: Medicion): Promise<Lugar[]> {
	const base = await baseConComando(m);
	if (base?.senal) m.corte = interrumpido(base.senal, m.objetivos[0].archivoRel);
	else if (base) exigirVerde(base, base.salida);
	m.limiteMutanteMs ??= base && limiteSegun(base);
	const lugares = abrirLugares(m, m.corte || sinTiempo(m.limite) ? 1 : Math.min(m.opciones.workers, m.trabajos.length));
	// What passed in the project may fail in a copy of it, so there nothing is known beforehand.
	if (!m.copias) confiarEnLaBase(m, base);
	return lugares;
}

/** A mutant written in its place, on its way through the runs that may kill it. */
interface Prueba {
	objetivo: ObjetivoArchivo;
	lugar: Lugar;
	ruta: string;
	mutado: string;
	bloque: string;
	/** The test to try first: the last killer in the mutant's block, or in its file. */
	asesino?: Asesino;
	/** The last run that failed without the mutant too. */
	roja?: Corrida;
}

/**
 * Runs `correr` on the mutant, and the first time it fails, once among all the workers, on the original file.
 * Undefined when it fails there too: it says nothing about the mutant, and it never runs again.
 */
async function intentar(m: Medicion, p: Prueba, clave: string, correr: () => Promise<Corrida>): Promise<Corrida | undefined> {
	const previa = await m.sinMutante.get(clave);
	if (previa && fallo(previa)) {
		p.roja = previa;
		return previa.senal ? previa : undefined;
	}
	const intento = await correr();
	if (previa || intento.senal || !fallo(intento)) return intento;
	let prueba = m.sinMutante.get(clave);
	if (!prueba) {
		escribirVersion(p.ruta, p.objetivo.original);
		prueba = correr().finally(() => escribirVersion(p.ruta, p.mutado));
		m.sinMutante.set(clave, prueba);
	}
	const roja = await prueba;
	p.roja = roja;
	if (roja.senal) return roja;
	return fallo(roja) ? undefined : intento;
}

function anotarAsesino(m: Medicion, p: Prueba, asesino: Asesino): void {
	p.objetivo.ultimoAsesino = asesino;
	m.asesinos.anotar(p.bloque, asesino);
}

/** A run of the persistent worker: only `filtros`, only the test `test` of them, or everything but `excluir`. */
async function intentarTests(m: Medicion, p: Prueba, vitest: ClienteVitestWorker, { filtros, excluir, test }: { filtros?: string[]; excluir?: string[]; test?: string } = {}) {
	const intento = await intentar(m, p, claveDeTests(filtros, excluir, test), () => vitest.correr(p.ruta, filtros, excluir, m.limiteMutanteMs, test));
	if (intento?.fallidoArchivo && fallo(intento)) anotarAsesino(m, p, { archivo: intento.fallidoArchivo, ...(intento.fallidoTest ? { test: intento.fallidoTest } : {}) });
	return intento;
}

/** The runs to try before the wide ones, from the most likely killer: a run without `test` leaves its files out of the next. */
function primerasFases({ asesino, objetivo: { relacionados } }: Prueba): { filtros: string[]; test?: string }[] {
	if (!asesino) return [{ filtros: relacionados }];
	const { archivo, test } = asesino;
	return [
		// Phase 0: re-run only the single test case that killed a mutant in this block/file (~10x-30x faster).
		...(test ? [{ filtros: [archivo], test }] : []),
		// Phase 1: the killer file without test-name filter.
		{ filtros: [archivo] },
		// Phase 1.5: the related specs besides the killer file.
		{ filtros: relacionados.filter((f) => f !== archivo) }
	];
}

/** The run that decides on a mutant with --runner vitest, from the most likely killer to the whole suite. */
async function juzgarConVitest(m: Medicion, p: Prueba, vitest: ClienteVitestWorker): Promise<Corrida | undefined> {
	const probados: string[] = [];
	for (const fase of primerasFases(p)) {
		const intento = fase.filtros.length === 0 ? undefined : await intentarTests(m, p, vitest, fase);
		if (!intento) continue;
		if (fallo(intento)) return intento;
		if (!fase.test) probados.push(...fase.filtros);
	}
	// Phase 2: the specs not executed yet, or the whole suite when they cannot run without those.
	const resto = probados.length > 0 ? await intentarTests(m, p, vitest, { excluir: probados }) : undefined;
	return resto ?? intentarTests(m, p, vitest);
}

async function intentarComando(m: Medicion, p: Prueba, cmd: string): Promise<Corrida | undefined> {
	const intento = await intentar(m, p, cmd, () => correrComando(m, p.lugar.dir, cmd, m.limiteMutanteMs));
	if (!intento) {
		if (!m.descartados.includes(cmd)) m.descartados.push(cmd);
		return undefined;
	}
	const archivo = !fallo(intento) || intento.senal || intento.timeout ? undefined : extraerTestFallido(intento.salida, p.lugar.dir);
	if (archivo) anotarAsesino(m, p, { archivo });
	return intento;
}

/** The whole suite, with the command as written when the one with the stop flag fails without mutants. */
async function correrSuiteEntera(m: Medicion, p: Prueba): Promise<Corrida | undefined> {
	const entero = m.comandoEntero;
	const intento = await intentarComando(m, p, entero);
	if (intento || entero === m.comandoEscrito) return intento;
	m.comandoEntero = m.comandoEscrito;
	return intentarComando(m, p, m.comandoEscrito);
}

/** The run that decides on a mutant: the last killer or the related tests first, and the whole suite when they pass. */
async function juzgarConComando(m: Medicion, p: Prueba): Promise<Corrida | undefined> {
	const { asesino } = p;
	const { relacionados, rutaAbs } = p.objetivo;
	const probar = async (cmd: string | undefined) => {
		const intento = cmd === undefined ? undefined : await intentarComando(m, p, cmd);
		return intento && fallo(intento) ? intento : undefined;
	};
	const porGrafo = () => (m.opciones.usarRelated ? comandoRelacionados(m.comandoEntero, relative(m.cwd, rutaAbs)) : undefined);
	return (
		(await probar(comandoRapido(m.comandoEntero, asesino ? [asesino.archivo] : relacionados) ?? porGrafo())) ??
		(asesino ? await probar(comandoRapido(m.comandoEntero, relacionados.filter((f) => f !== asesino.archivo))) : undefined) ??
		(await correrSuiteEntera(m, p))
	);
}

function restaurar(m: Medicion, lugar: Lugar): void {
	if (!lugar.mutado) return;
	escribirVersion(lugar.mutado.ruta, lugar.mutado.original);
	lugar.mutado = undefined;
	if (!lugar.raizCopia) m.registro?.restaurado();
}

/** Before a mutant goes into the project: the file is the one the run read, and the record can put it back. */
function anotarEnElProyecto(m: Medicion, { rutaAbs, archivoRel, original }: ObjetivoArchivo, { linea }: Mutante, mutado: string): void {
	if (!m.tocados.has(rutaAbs) && leer(rutaAbs) !== original) {
		throw new Fin(1, `bdd-pipeline mutate: ${archivoRel} cambió mientras corría la suite: no lo toqué; volvé a correr mutate`);
	}
	m.tocados.add(rutaAbs);
	m.registro?.anotar(rutaAbs, original, { linea, texto: mutado.split('\n')[linea - 1] });
}

function escribirMutante(m: Medicion, lugar: Lugar, { objetivo, mutante }: Trabajo): Prueba {
	const ruta = lugar.raizCopia ? join(lugar.raizCopia, relative(m.top, objetivo.rutaAbs)) : objetivo.rutaAbs;
	if (lugar.mutado?.ruta !== ruta) restaurar(m, lugar);
	const mutado = aplicarMutante(objetivo.original, mutante);
	if (!lugar.raizCopia) anotarEnElProyecto(m, objetivo, mutante, mutado);
	lugar.mutado = { ruta, original: objetivo.original };
	escribirVersion(ruta, mutado);
	const bloque = objetivo.bloque(mutante.linea);
	return { objetivo, lugar, ruta, mutado, bloque, asesino: m.asesinos.de(bloque) ?? objetivo.ultimoAsesino };
}

function sinNadaQueMedir({ objetivo, lugar, roja }: Prueba): Corte {
	const causa = roja?.fallidoArchivo ?? (roja?.timeout ? 'pasó el --timeout' : `exit ${roja?.status}`);
	return {
		codigo: 1,
		motivo: `la suite falla sin mutantes${lugar.raizCopia ? ' en una copia de --workers' : ''} (${causa}): no hay nada que medir`,
		archivoRel: objetivo.archivoRel,
		salida: roja?.salida
	};
}

/** Exit 2 of a `.blood` target's run is the compiler refusing the mutant: a program the tests never judged. A timeout still kills. */
const rechazadoPorElCompilador = (objetivo: ObjetivoArchivo, r: Corrida): boolean => r.status === 2 && !r.timeout && objetivo.rutaAbs.endsWith('.blood');

function anotarResultado(m: Medicion, { objetivo, indice, mutante }: Trabajo, r: Corrida): void {
	m.hechos++;
	objetivo.hechos++;
	if (rechazadoPorElCompilador(objetivo, r)) {
		// Not recorded as killed: it runs again next time.
		objetivo.rechazados++;
		process.stdout.write('R');
	} else if (fallo(r)) {
		objetivo.muertos++;
		process.stdout.write(r.timeout ? 'T' : '.');
		m.muertos.anotar(objetivo.huella(mutante));
	} else {
		objetivo.vivos.push({ indice, mutante });
		process.stdout.write('S');
		m.muertos.olvidar(objetivo.huella(mutante));
	}
	if (!m.progreso || !existsSync(dirname(m.progreso))) return;
	const cuenta = `${objetivo.reusados + objetivo.hechos}/${objetivo.total} mutantes (${objetivo.muertos} muertos, ${objetivo.vivos.length} vivos)`;
	appendFileSync(m.progreso, `${new Date().toTimeString().slice(0, 5)} mutate ${objetivo.archivoRel}: ${cuenta}\n`);
}

/** A worker: takes the next mutant until none is left or something cuts the run, and leaves its place as it was. */
async function trabajar(m: Medicion, lugar: Lugar): Promise<void> {
	try {
		while (!m.corte && m.siguiente < m.trabajos.length) {
			const trabajo = m.trabajos[m.siguiente];
			if (sinTiempo(m.limite)) {
				const motivo = `sin tiempo (BDD_PIPELINE_DEADLINE) tras ${m.hechos} de ${m.trabajos.length} mutantes`;
				m.corte = { codigo: CODIGO_SIN_TIEMPO, motivo, archivoRel: trabajo.objetivo.archivoRel };
				return;
			}
			m.siguiente++;
			const p = escribirMutante(m, lugar, trabajo);
			const r = lugar.vitest ? await juzgarConVitest(m, p, lugar.vitest) : await juzgarConComando(m, p);
			if (!r || r.senal) {
				m.corte ??= r?.senal ? interrumpido(r.senal, trabajo.objetivo.archivoRel) : sinNadaQueMedir(p);
				return;
			}
			anotarResultado(m, trabajo, r);
		}
	} finally {
		restaurar(m, lugar);
	}
}

function avisarDescartados({ descartados, comandoEscrito }: Medicion): void {
	if (descartados.length === 0 || descartados.includes(comandoEscrito)) return;
	const resto = descartados.length - 1;
	console.log(`bdd-pipeline mutate: descarté «${descartados[0]}»${resto > 0 ? ` y ${resto} más: fallan` : ': falla'} también sin mutantes\n`);
}

async function prepararLugares(m: Medicion): Promise<Lugar[]> {
	const conVitest = m.opciones.runner === 'vitest' && !sinTiempo(m.limite) && m.trabajos.length > 0;
	return conVitest ? prepararVitest(m) : prepararComando(m);
}

/** Saves what the run learned and removes what it made. Each worker already put back what it mutated, and nothing else is written. */
async function cerrar(m: Medicion): Promise<void> {
	await Promise.all(m.clientes.map((c) => c.cerrar()));
	m.muertos.guardar();
	m.asesinos.guardar();
	m.copias?.borrar();
}

/** Runs every mutant and leaves the project as it was, whatever happens. */
async function medir(m: Medicion): Promise<void> {
	try {
		const lugares = await prepararLugares(m);
		await Promise.all(lugares.map((lugar) => trabajar(m, lugar)));
		console.log('\n');
		avisarDescartados(m);
	} catch (error) {
		// A worker of Vitest cut while it starts is an error; the signal explains it.
		if (!m.enCurso.senal) throw error;
		m.corte = interrumpido(m.enCurso.senal, m.objetivos[0].archivoRel);
	} finally {
		await cerrar(m);
	}
	if (!m.corte) return;
	const { codigo, motivo, archivoRel, salida } = m.corte;
	throw new Fin(codigo, `bdd-pipeline mutate: ${motivo}; restauré ${archivoRel}${salida ? `\n${ultimasLineas(salida)}` : ''}`);
}

function informar(objetivos: ObjetivoArchivo[]): number {
	const total = sumar(objetivos, (o) => o.total);
	const muertos = sumar(objetivos, (o) => o.muertos);
	const vivos = sumar(objetivos, (o) => o.vivos.length);
	const rechazados = sumar(objetivos, (o) => o.rechazados);
	// The score counts only the mutants the tests judged: the ones the compiler rejected are out of it.
	const medidos = muertos + vivos;
	console.log('--------------------------------------------------');
	console.log(`Total mutantes:    ${total}`);
	console.log(`Muertos (killed):  ${muertos}`);
	console.log(`Vivos (survived):  ${vivos}`);
	if (rechazados > 0) console.log(`Rechazados por el compilador (exit 2): ${rechazados}`);
	console.log(`Score de mutación: ${medidos === 0 ? 'sin mutantes medidos' : `${Math.round((muertos / medidos) * 100)}%`}\n`);
	if (vivos === 0) {
		console.log(medidos === 0 ? 'Resultado: MUTACIÓN OK — el compilador rechazó todos los mutantes: ninguno sobrevivió.\n' : 'Resultado: MUTACIÓN OK — 100% de los mutantes fueron aniquilados.\n');
		return 0;
	}
	console.log('Mutantes SOBREVIVIENTES (huecos en los tests):');
	for (const objetivo of objetivos) {
		for (const { mutante, sinCobertura } of objetivo.vivos.sort((a, b) => a.indice - b.indice)) {
			const nota = sinCobertura ? ' [sin cobertura]' : '';
			console.log(`  ✗ ${objetivo.archivoRel}:${mutante.linea}  ${mutante.etiqueta} ('${mutante.original}' -> '${mutante.reemplazo}')${nota}`);
		}
	}
	console.log('\nResultado: MUTACIÓN FALLA — cubrí los mutantes sobrevivientes con tests.\n');
	return 1;
}

async function preparar(args: string[], enCurso: EnCurso): Promise<Medicion> {
	try {
		return prepararMedicion(args, enCurso);
	} catch (error) {
		// It runs without a pause, so a signal that came meanwhile is handled only now: it may be what made it fail.
		await new Promise((seguir) => setImmediate(seguir));
		if (enCurso.senal) throw new Fin(128 + constants.signals[enCurso.senal], `bdd-pipeline mutate: interrumpido por ${enCurso.senal}`);
		throw error;
	}
}

export async function main(args: string[]): Promise<number> {
	const enCurso = new EnCurso();
	let registro: RegistroTomado | undefined;
	// Without a handler Node dies on the signal before `finally` restores the file; with one, the run it cuts ends the loop.
	const interrumpir = (senal: NodeJS.Signals) => enCurso.interrumpir(senal as Interrupcion);
	for (const senal of INTERRUPCIONES) process.on(senal, interrumpir);
	try {
		const m = await preparar(args, enCurso);
		registro = m.registro;
		anunciar(m);
		await medir(m);
		return informar(m.objetivos);
	} catch (error) {
		if (!(error instanceof Fin)) throw error;
		(error.codigo === 0 ? console.log : console.error)(error.message);
		return error.codigo;
	} finally {
		registro?.liberar();
		for (const senal of INTERRUPCIONES) process.off(senal, interrumpir);
	}
}
