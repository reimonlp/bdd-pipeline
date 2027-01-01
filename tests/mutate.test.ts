import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { copiasDelProyecto } from '../src/copias.ts';
import { aplicarMutante, comandoRapido, comandoRelacionados, conCorteAlPrimerFallo, descubrirLcovFresco, generarMutantes, limiteSegun, lineasSinCoberturaLcov, parsearDuracionMs, parsearOpcionesVitest, testsRelacionados } from '../src/mutate.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, vive } from './apoyo.ts';

let proyecto: string;

function runMutate(...args: string[]) {
	return runMutateCon({}, ...args);
}

function entornoDeMutate(entorno: Record<string, string> = {}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env, ...entorno };
	delete env.BDD_PIPELINE_CONFIG;
	if (!('BDD_PIPELINE_DEADLINE' in entorno)) delete env.BDD_PIPELINE_DEADLINE;
	return env;
}

function runMutateCon(entorno: Record<string, string>, ...args: string[]) {
	const r = spawnSync(process.execPath, [CLI, 'mutate', ...args], { cwd: proyecto, encoding: 'utf8', env: entornoDeMutate(entorno) });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A run in the background, to send it a signal while it works. */
function lanzarMutate(...args: string[]) {
	return lanzarMutateCon({}, ...args);
}

function lanzarMutateCon(entorno: Record<string, string>, ...args: string[]) {
	const hijo = spawn(process.execPath, [CLI, 'mutate', ...args], { cwd: proyecto, env: entornoDeMutate(entorno) });
	const r = { codigo: null as number | null, stdout: '', stderr: '' };
	hijo.stdout.on('data', (d) => (r.stdout += d));
	hijo.stderr.on('data', (d) => (r.stderr += d));
	onTestFinished(() => void hijo.kill('SIGKILL'));
	return { hijo, fin: new Promise<typeof r>((resolver) => hijo.on('close', (codigo) => resolver({ ...r, codigo }))) };
}

const hastaQue = async (listo: () => boolean): Promise<void> => {
	while (!listo()) await new Promise((resolver) => setTimeout(resolver, 20));
};

beforeEach(() => {
	proyecto = directorioTemporal();
	mkdirSync(join(proyecto, 'src'), { recursive: true });
	mkdirSync(join(proyecto, 'bin'), { recursive: true });

	escribirConfig(
		join(proyecto, 'bdd-pipeline.config.json'),
		configEjemplo({
			gate: {
				vars: {
					testCommand: 'node test.js'
				}
			}
		})
	);
});

describe('what it mutates in JavaScript and TypeScript', () => {
	const mutar = (codigo: string) => generarMutantes(codigo).map((m) => aplicarMutante(codigo, m));

	it.each([
		['a <= b', ['a < b']],
		['a >= b', ['a > b']],
		['a < b', ['a <= b']],
		['a > b', ['a >= b']],
		['a === b', ['a !== b']],
		['a !== b', ['a === b']],
		['a == b', ['a != b']],
		['a != b', ['a == b']],
		['a + b', ['a - b']],
		['a - b', ['a + b']],
		['a * b', ['a / b']],
		['a / b', ['a * b']],
		['x = true', ['x = false']],
		['x = false', ['x = true']],
		['a && b', ['a || b']],
		['a || b', ['a && b']],
		['\treturn a;', ['\treturn undefined;']],
		['\treturn a', ['\treturn undefined;']]
	])('%s', (codigo, esperados) => {
		expect(mutar(codigo)).toEqual(esperados);
	});

	it.each([
		['a return without a value', 'return;'],
		['a return of nothing', '\treturn undefined;\n\treturn null;'],
		['a return that is not the whole line', 'if (a) return b;'],
		['a return inside a template', 'x = `\nreturn a;\n`'],
		['the first line of a script', '#!/usr/bin/env node --a - b'],
		['a line comment', 'x = 1 // a - b'],
		['a line comment that ends in an operator', 'x = 1 // a -'],
		['a line comment where a regex could start', 'x =\n// a - b\n1'],
		['a string after a line comment', "// a\nx = 'b - c'"],
		['a block comment', 'x = 1 /* a - b */'],
		['a block comment that starts like it ends', '/*/ a - b */'],
		['a block comment without an end', '/* a - b'],
		['a double quoted string', 'x = "a - b"'],
		['a string after an escaped quote', "x = 'it\\'s a - b'"],
		['a template', 'x = `a - b`'],
		['a template that ends in an operator', 'x = `a -`'],
		['an operator right before a hole', 'x = `a -${b}`'],
		['the text after a hole', 'x = `${a} - b`'],
		['the text after a hole with a template', 'x = `${`a`} - b`'],
		['a template after an escaped quote', 'x = `a \\` - b`'],
		['a template with a loose dollar', 'x = `$a - b`'],
		['a regex at the start', '/a-b/.test(c)'],
		['a regex after a parenthesis', 'f(/a-b/)'],
		['a regex after a word', 'typeof /a-b/'],
		['a regex after an escaped slash', 'f(/\\/-a/)'],
		['a regex after a slash in a class', 'f(/[a/]-b/)'],
		['an import', "import * as fs from 'node:fs';"],
		['a type', 'type A = true;'],
		['an exported type', 'export type A = true;'],
		['a type in several lines', 'type A =\n\t| true\n\t| false;'],
		['a type some lines below', 'a;\nb;\nc;\nd;\ntype A = true;'],
		['an interface', 'interface A { b: true }'],
		['type arguments', 'f<A>(b)'],
		['type arguments before a space', 'f<A> (b)'],
		['type arguments before a tab', 'f<A>\t(b)'],
		['type arguments at the end of a line', 'new Set<A>'],
		['type arguments inside others', 'f<A<B>>(c)'],
		['a function as type argument', 'f<(a) => b>(c)'],
		['an object as type argument', 'f<{ a: b }>(c)'],
		['a tuple as type argument', 'f<[a, b]>(c)'],
		['an intersection as type argument', 'f<A & B>(c)'],
		['a union as type argument', 'f<A | B>(c)'],
		['a default type', 'class A<B = C> {}']
	])('leaves %s alone', (_caso, codigo) => {
		expect(mutar(codigo)).toEqual([]);
	});

	it.each([
		['after a string', "'a - b' + c", ["'a - b' - c"]],
		['after a line comment', '// a - b\nc + d', ['// a - b\nc - d']],
		['after a block comment', 'a /* b - c */ + d', ['a /* b - c */ - d']],
		['after a template', '`a - b` + c', ['`a - b` - c']],
		['in the hole of a template', 'x = `a - ${b * c} - d`', ['x = `a - ${b / c} - d`']],
		['in a hole after its own braces', 'x = `${{ a: 1 }.a + b} - c`', ['x = `${{ a: 1 }.a - b} - c`']],
		['after a regex', 'f(/a/) + b', ['f(/a/) - b']],
		['after a regex with a class', 'f(/[a]/) + b', ['f(/[a]/) - b']],
		['between two divisions', 'a / b - c / d', ['a / b + c / d', 'a * b - c / d', 'a / b - c * d']],
		['in a division by a parenthesis', 'a/(b - c)/d', ['a/(b + c)/d', 'a*(b - c)/d', 'a/(b - c)*d']],
		['in a comparison without spaces', 'a<bc', ['a<=bc']],
		['in comparisons with a space before', 'a <b>(c)', ['a <=b>(c)', 'a <b>=(c)']],
		['in two comparisons', 'a<b> c', ['a<=b> c', 'a<b>= c']],
		['in a comparison with a parenthesis', 'a<(b>(c))', ['a<=(b>(c))', 'a<(b>=(c))']],
		['in a comparison before a semicolon', 'a<b; c>(d)', ['a<=b; c>(d)', 'a<b; c>=(d)']],
		['in comparisons joined by &&', 'a<b && c>(d)', ['a<=b && c>(d)', 'a<b && c>=(d)', 'a<b || c>(d)']],
		['in comparisons joined by ||', 'a<b || c>(d)', ['a<=b || c>(d)', 'a<b || c>=(d)', 'a<b && c>(d)']],
		['in comparisons joined by ==', 'a<b == c>(d)', ['a<=b == c>(d)', 'a<b == c>=(d)', 'a<b != c>(d)']],
		['in comparisons joined by !=', 'a<b != c>(d)', ['a<=b != c>(d)', 'a<b != c>=(d)', 'a<b == c>(d)']],
		['in a <= that looks like a type argument', 'a<=b>(c)', ['a<b>(c)', 'a<=b>=(c)']]
	])('mutates the code %s', (_caso, codigo, esperados) => {
		expect(mutar(codigo)).toEqual(esperados);
	});
});

describe('generarMutantes: what it says of each mutant', () => {
	const m = (linea: number, col: number, original: string, reemplazo: string, etiqueta: string) => ({ linea, col, original, reemplazo, etiqueta });

	it('line by line: the operators in the order of its table, not of the line, and the return last', () => {
		expect(generarMutantes('const a = 1;\n\n\treturn a - b + c - d && e <= f;\nx = a+b;')).toEqual([
			m(3, 27, '<=', '<', 'comparación'),
			m(3, 14, '+', '-', 'aritmética'),
			m(3, 10, '-', '+', 'aritmética'),
			m(3, 18, '-', '+', 'aritmética'),
			m(3, 22, '&&', '||', 'lógico'),
			m(3, 1, 'return a - b + c - d && e <= f;', 'return undefined;', 'retorno'),
			m(4, 5, '+', '-', 'aritmética')
		]);
	});

	it('the same in Python, where the return ends without a semicolon', () => {
		expect(generarMutantes('def f(*a):\n    return a * b and not c\n', 'python')).toEqual([
			m(2, 13, '*', '/', 'aritmética'),
			m(2, 17, 'and', 'or', 'lógico'),
			m(2, 21, 'not ', '', 'lógico'),
			m(2, 4, 'return a * b and not c', 'return None', 'retorno')
		]);
	});

	it('each language has its own words', () => {
		expect(generarMutantes('a and True')).toEqual([]);
		expect(generarMutantes('a && true || b === c', 'python').map((x) => x.original)).toEqual(['==']);
	});

	it('leaves out a line that starts with #, a comment in Python and in what is not JavaScript, and counts it', () => {
		for (const lenguaje of ['python', 'otro'] as const) expect(generarMutantes('# a + b\n\t#a + b\na + b', lenguaje)).toEqual([m(3, 2, '+', '-', 'aritmética')]);
	});

	it('tells the code from the text and the comments on every line, not only on the first', () => {
		const suma = [m(3, 4, '+', '-', 'aritmética'), m(5, 2, '-', '+', 'aritmética')];
		expect(generarMutantes("a\n\n'+' + b\n// -\nc - '-'")).toEqual(suma);
		expect(generarMutantes("a\n\n'+' + b\n# -\nc - '-'", 'python')).toEqual(suma);
		expect(generarMutantes('`\nreturn a;\n`;\nreturn b;')).toEqual([m(4, 0, 'return b;', 'return undefined;', 'retorno')]);
		expect(generarMutantes('"""\nreturn a\n"""\nreturn b', 'python')).toEqual([m(4, 0, 'return b', 'return None', 'retorno')]);
	});

	it('a * with nothing on its left is an operator in JavaScript only', () => {
		expect(generarMutantes('f(1,\n* b)')).toEqual([m(2, 0, '*', '/', 'aritmética')]);
		expect(generarMutantes('f(1,\n* b)', 'python')).toEqual([]);
		expect(generarMutantes('x = (a\n* b)', 'python')).toEqual([m(2, 0, '*', '/', 'aritmética')]);
	});

	it('in JavaScript a line that starts with # is a private member, except the first of a script', () => {
		expect(generarMutantes('#!/usr/bin/env node --a - b\nclass A {\n\t#a = 1 + b;\n\t#b() { return this.#a < 2; }\n}')).toEqual([
			m(3, 8, '+', '-', 'aritmética'),
			m(4, 23, '<', '<=', 'comparación')
		]);
		expect(generarMutantes('#a + b')).toEqual([m(1, 3, '+', '-', 'aritmética')]);
		expect(generarMutantes('a;\n#! + b')).toEqual([m(2, 3, '+', '-', 'aritmética')]);
	});

	it('leaves out the text and the types of a private member', () => {
		expect(generarMutantes("class A {\n\t#a = 'b - c'; // d - e\n\t#f: Map<string, Set<number>> = new Map<string, Set<number>>();\n\t#g = `\n# a - b ${c - d}`;\n}")).toEqual([
			m(5, 12, '-', '+', 'aritmética')
		]);
	});

	it.each([
		["a\nb\nc\n'+' + b\n", 'js'],
		["a\nb\nc\n'+' + b\n", 'python'],
		['\treturn a;\n\treturn b\n\treturn null;\n\treturn undefined\n\treturn a; b\n', 'js'],
		['  return a\n  return None\n  return a + \\\n    b\n  return a  # b\n', 'python'],
		["x = 'a \\\nb - c';\ny = d - e;\n", 'js'],
		['# a - b\n\treturn a - b;\n', 'otro']
	] as const)('gives for %j with CRLF the same as without it, in %s', (codigo, lenguaje) => {
		const esperados = generarMutantes(codigo, lenguaje);
		expect(esperados).not.toEqual([]);
		expect(generarMutantes(codigo.replaceAll('\n', '\r\n'), lenguaje)).toEqual(esperados);
	});

	it('names the return without the spaces around it', () => {
		expect(generarMutantes('\treturn a  ')).toEqual([m(1, 1, 'return a', 'return undefined;', 'retorno')]);
		expect(generarMutantes('\treturn a  ', 'python')).toEqual([m(1, 1, 'return a', 'return None', 'retorno')]);
	});

	it('a \\r that does not end a line is one more character of it', () => {
		const codigo = 'a;\r\nb;\rc + d;\r\n';
		const suma = m(2, 5, '+', '-', 'aritmética');
		expect(generarMutantes(codigo)).toEqual([suma]);
		expect(aplicarMutante(codigo, suma)).toBe('a;\r\nb;\rc - d;\r\n');
	});

	it('the first line of a script says what runs it also after a BOM', () => {
		expect(generarMutantes('\uFEFF#!/usr/bin/env node --a - b\r\na - b')).toEqual([m(2, 2, '-', '+', 'aritmética')]);
	});

	it.each(['', '\n\n', 'a'])('%j has none', (codigo) => {
		expect(generarMutantes(codigo)).toEqual([]);
		expect(generarMutantes(codigo, 'python')).toEqual([]);
	});

	it('gives the same the second time', () => {
		const codigo = 'return a < b;\na < b < c';
		expect(generarMutantes(codigo)).toEqual(generarMutantes(codigo));
	});

	it.each([
		['return undefined;', []],
		['return null', []],
		['return None;', []],
		['return true;', []],
		['return false', []],
		["return f('return x');", ['return undefined;']],
		['return a; b', []],
		['return  a;', ['return undefined;']],
		['a;\nreturn\ta;', []],
		['return nullable;', ['return undefined;']]
	])('the return of %j becomes %j', (codigo, esperados) => {
		expect(generarMutantes(codigo).filter((x) => x.etiqueta === 'retorno').map((x) => x.reemplazo)).toEqual(esperados);
	});

	it.each([
		['return True', []],
		['return False  # no', []],
		['return None', []],
		['return Nones', ['return None']],
		['x = 1\nreturn\ta', ['return None']],
		['return a  # a (b', ['return None']],
		['return f(a)', ['return None']],
		['return f(a', []],
		['return a)', []],
		['return "(" + a', ['return None']],
		['return  # nada', []],
		['x = 1; return a', []]
	])('the return of %j in Python becomes %j', (codigo, esperados) => {
		expect(generarMutantes(codigo, 'python').filter((x) => x.etiqueta === 'retorno').map((x) => x.reemplazo)).toEqual(esperados);
	});
});

describe('bdd-pipeline mutate', () => {
	it('fails if target file does not exist', () => {
		const r = runMutate('src/inexistente.ts');
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('no existe');
	});

	it.each(['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'])('in a .%s file a line that starts with # is code', (extension) => {
		const ruta = `src/privado.${extension}`;
		writeFileSync(join(proyecto, ruta), 'class A {\n\t#a = 1 + b;\n}\n');
		const r = runMutate(ruta, '--test-command', 'true');
		expect(r.stdout).toContain('Total mutantes:    1\n');
		expect(r.stdout).toContain(`✗ ${ruta}:2  aritmética ('+' -> '-')`);
		expect(r.codigo).toBe(1);
	});

	it.each(['sh', 'rb', 'py', 'vue', 'tsx.sh', 'xts'])('in a .%s file a line that starts with # is a comment', (extension) => {
		const ruta = `src/otro.${extension}`;
		writeFileSync(join(proyecto, ruta), '# a + b\n\t#a - b\n');
		const r = runMutate(ruta, '--test-command', 'true');
		expect(r.stdout).toContain(`no se encontraron sitios de mutación en ${ruta}`);
		expect(r.codigo).toBe(0);
	});

	it('detects killed and surviving mutants and always restores original file', () => {
		const codeFile = join(proyecto, 'src/math.js');
		const originalCode = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		writeFileSync(codeFile, originalCode);

		// Test script: solo prueba que sumar(2, 2) dé 4
		// Si se muta '+' a '-', 2 - 2 = 0 !== 4 -> Falla el test -> Mutante MUERTO!
		const testFile = join(proyecto, 'test.js');
		writeFileSync(
			testFile,
			`const { sumar } = require('./src/math.js');
if (sumar(2, 2) !== 4) process.exit(1);
`
		);

		const r = runMutate('src/math.js', '--test-command', 'node test.js');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Score de mutación: 100%');
		expect(r.stdout).toContain('Muertos (killed):');
		expect(r.stdout).toContain('Vivos (survived):  0');

		// El archivo original SIEMPRE debe quedar restaurado exactamente
		expect(readFileSync(codeFile, 'utf8')).toBe(originalCode);
	});

	it('flags surviving mutant when test assert is weak or missing', () => {
		const codeFile = join(proyecto, 'src/compare.js');
		const originalCode = 'function esMayor(a, b) {\n\treturn a > b;\n}\nmodule.exports = { esMayor };\n';
		writeFileSync(codeFile, originalCode);

		// Test script que NO prueba el caso borde '>' a '>='
		const testFile = join(proyecto, 'test.js');
		writeFileSync(
			testFile,
			`const { esMayor } = require('./src/compare.js');
// Solo prueba 10 > 5, pero si '>' se muta a '>=', 10 >= 5 sigue siendo true! Sobrevive!
if (esMayor(10, 5) !== true) process.exit(1);
`
		);

		const r = runMutate('src/compare.js', '--test-command', 'node test.js');
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('SOBREVIVIENTE');
		expect(readFileSync(codeFile, 'utf8')).toBe(originalCode);
	});

	it('a run cut short by a signal restores the file and stops: the group got SIGTERM, the test command died of it', () => {
		const codeFile = join(proyecto, 'src/math.js');
		const originalCode = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		writeFileSync(codeFile, originalCode);
		// Like a killed process group: mutate (the parent) and the test command both get SIGTERM.
		writeFileSync(join(proyecto, 'corridas'), '');
		const r = runMutate('src/math.js', '--test-command', 'echo x >> corridas; kill -TERM $PPID; kill -TERM $$');
		expect(r.codigo).toBe(143);
		expect(r.stderr).toContain('bdd-pipeline mutate: interrumpido por SIGTERM; restauré src/math.js');
		expect(readFileSync(codeFile, 'utf8')).toBe(originalCode);
		expect(readFileSync(join(proyecto, 'corridas'), 'utf8')).toBe('x\n');
	});

	describe('a signal that reaches only mutate, as Ctrl+C does', () => {
		const original = 'export function sumar(a, b) {\n\treturn a + b;\n}\n';
		const pidDelTest = () => Number(readFileSync(join(proyecto, 'pid'), 'utf8'));
		const empezo = () => existsSync(join(proyecto, 'pid')) && pidDelTest() > 0;

		// A failure of these tests leaves nothing running.
		afterEach(() => {
			if (empezo() && vive(pidDelTest())) process.kill(pidDelTest(), 'SIGKILL');
		});

		/** The test hangs with a mutant (or always), and ends with an exit code when a signal stops it, as Vitest does. */
		function proyectoColgado(cuando: string): void {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
			writeFileSync(join(proyecto, 'src/math.js'), original);
			writeFileSync(
				join(proyecto, 'test.js'),
				`import { readFileSync, writeFileSync } from 'node:fs';
process.on('SIGTERM', () => process.exit(1));
if (${cuando}) {
	setTimeout(() => {}, 20_000);
	writeFileSync('pid', String(process.pid));
}
`
			);
		}

		it.each([
			['SIGINT', 130],
			['SIGTERM', 143],
			['SIGHUP', 129]
		] as const)('%s stops the test command, restores the file and counts no kill', async (senal, codigo) => {
			proyectoColgado("readFileSync('src/math.js', 'utf8').includes('a - b')");
			const { hijo, fin } = lanzarMutate('src/math.js', '--test-command', 'node test.js');
			await hastaQue(empezo);
			hijo.kill(senal);

			const r = await fin;

			expect(r.codigo).toBe(codigo);
			expect(r.stderr).toBe(`bdd-pipeline mutate: interrumpido por ${senal}; restauré src/math.js\n`);
			expect(r.stdout).not.toContain('Score de mutación');
			expect(readFileSync(join(proyecto, 'src/math.js'), 'utf8')).toBe(original);
			expect(vive(pidDelTest())).toBe(false);
			expect(existsSync(join(proyecto, 'tmp/mutantes-muertos.json'))).toBe(false);
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
		});

		it('before the first mutant it does not say that the suite fails', async () => {
			proyectoColgado('true');
			const { hijo, fin } = lanzarMutate('src/math.js', '--test-command', 'node test.js');
			await hastaQue(empezo);
			hijo.kill('SIGINT');

			const r = await fin;

			expect(r.codigo).toBe(130);
			expect(r.stderr).toBe('bdd-pipeline mutate: interrumpido por SIGINT; restauré src/math.js\n');
			expect(vive(pidDelTest())).toBe(false);
		});

		it('a test command that ignores the signal does not hold it', async () => {
			proyectoColgado("readFileSync('src/math.js', 'utf8').includes('a - b')");
			const test = readFileSync(join(proyecto, 'test.js'), 'utf8');
			writeFileSync(join(proyecto, 'test.js'), test.replace('() => process.exit(1)', '() => {}'));
			const { hijo, fin } = lanzarMutate('src/math.js', '--test-command', 'node test.js');
			await hastaQue(empezo);
			hijo.kill('SIGINT');

			expect((await fin).codigo).toBe(130);
			expect(vive(pidDelTest())).toBe(false);
		});

		it('what the test command started and ignores the signal ends too', async () => {
			proyectoColgado("readFileSync('src/math.js', 'utf8').includes('a - b')");
			const test = readFileSync(join(proyecto, 'test.js'), 'utf8');
			// It shares no output with the test command, which ends right away and does not wait for it.
			const terco = `trap '' TERM; echo $$ > pid; while :; do sleep 0.1; done`;
			writeFileSync(
				join(proyecto, 'test.js'),
				`import { spawn } from 'node:child_process';\n${test.replace("writeFileSync('pid', String(process.pid));", () => `spawn('bash', ['-c', ${JSON.stringify(terco)}], { stdio: 'ignore' });`)}`
			);
			const { hijo, fin } = lanzarMutate('src/math.js', '--test-command', 'node test.js');
			await hastaQue(empezo);
			hijo.kill('SIGINT');

			expect((await fin).codigo).toBe(130);
			await hastaQue(() => !vive(pidDelTest()));
		});

		/** A test that loops forever on a mutant: its process answers nothing. */
		function proyectoVitestColgado(): void {
			mkdirSync(join(proyecto, 'tests'));
			mkdirSync(join(proyecto, 'tmp'));
			symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
			writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
			writeFileSync(join(proyecto, 'src/math.js'), original);
			writeFileSync(
				join(proyecto, 'tests/math.test.js'),
				`import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { sumar } from '../src/math.js';
it('suma', () => {
	if (sumar(2, 1) !== 3) {
		writeFileSync('pid', String(process.pid));
		while (true) {}
	}
});
`
			);
		}

		it.each([[[]], [['--skip-baseline']]])('--runner vitest: SIGINT stops its workers too (%s)', async (extra) => {
			proyectoVitestColgado();
			const { hijo, fin } = lanzarMutate('src/math.js', '--runner', 'vitest', ...extra, '--test-command', 'npx vitest run');
			await hastaQue(empezo);
			hijo.kill('SIGINT');

			const r = await fin;

			expect(r.codigo).toBe(130);
			expect(r.stderr).toBe('bdd-pipeline mutate: interrumpido por SIGINT; restauré src/math.js\n');
			expect(readFileSync(join(proyecto, 'src/math.js'), 'utf8')).toBe(original);
			expect(existsSync(join(proyecto, 'tmp/mutantes-muertos.json'))).toBe(false);
			await hastaQue(() => !vive(pidDelTest()));
		});

		describe('--runner vitest with several workers', () => {
			let temporal: string;
			const deTmp = (nombre: string) => join(proyecto, 'tmp', nombre);
			const mutar = (workers: string) => {
				temporal = directorioTemporal();
				return lanzarMutateCon({ TMPDIR: temporal }, 'src/calc.js', '--runner', 'vitest', '--workers', workers, '--test-command', 'npx vitest run');
			};

			/** Six mutants, enough for three workers. The last one hangs. */
			function seisMutantes(config: string): void {
				git(proyecto, 'init', '-q');
				symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
				writeFileSync(join(proyecto, '.gitignore'), 'node_modules\ntmp/\npid\n');
				writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
				mkdirSync(join(proyecto, 'tmp'));
				mkdirSync(join(proyecto, 'tests'));
				writeFileSync(join(proyecto, 'vitest.config.js'), config);
				writeFileSync(join(proyecto, 'src/calc.js'), 'export const a = (x) => {\n\treturn x + 1;\n};\nexport const b = (x) => {\n\treturn x * 2;\n};\nexport const c = (x) => {\n\treturn x - 3;\n};\n');
				writeFileSync(
					join(proyecto, 'tests/calc.test.js'),
					`import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { a, b, c } from '../src/calc.js';
it('calcula', () => {
	if (c(5) === undefined) {
		writeFileSync(${JSON.stringify(join(proyecto, 'pid'))}, String(process.pid));
		while (true) {}
	}
	expect([a(1), b(3), c(5)]).toEqual([2, 6, 2]);
});
`
				);
			}
			function quedaLimpio(r: { codigo: number | null; stderr: string }): void {
				expect(r.stderr).toBe('bdd-pipeline mutate: interrumpido por SIGINT; restauré src/calc.js\n');
				expect(r.codigo).toBe(130);
				// With its record left behind, the next run would take the file for a mutant and undo what was edited since.
				expect(existsSync(deTmp('mutando.json'))).toBe(false);
				expect(readdirSync(temporal).filter((d) => d.startsWith('bdd-pipeline-mutate-'))).toEqual([]);
			}

			it.each([
				['1', 'mutando.json'],
				['1', 'arrancando'],
				['3', 'mutando.json'],
				['3', 'arrancando']
			])('a signal while Vitest starts, with --workers %s, once there is %s', async (workers, senal) => {
				seisMutantes(`import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(deTmp('arrancando'))}, '');\nawait new Promise((resolver) => setTimeout(resolver, 1_000));\nexport default {};\n`);
				const { hijo, fin } = mutar(workers);
				await hastaQue(() => existsSync(deTmp(senal)));
				hijo.kill('SIGINT');

				quedaLimpio(await fin);
			});

			it('a signal when only one of them still has work', async () => {
				seisMutantes('export default {};\n');
				const { hijo, fin } = mutar('3');
				await hastaQue(() => empezo() && readFileSync(deTmp('progreso.log'), 'utf8').includes(' 5/6 mutantes'));
				hijo.kill('SIGINT');

				quedaLimpio(await fin);
				expect(JSON.parse(readFileSync(deTmp('mutantes-muertos.json'), 'utf8'))).toHaveLength(5);
				await hastaQue(() => !vive(pidDelTest()));
			});

			it('a signal ends what the others started too, although it ignores SIGTERM', async () => {
				// Only in the copies 2 and 3: the first worker ends at once.
				seisMutantes(`import { spawn } from 'node:child_process';
if (!process.cwd().endsWith('/1')) spawn('bash', ['-c', "trap '' TERM; echo $$ >> ${deTmp('sordos')}; sleep 60; :"], { stdio: 'inherit' });
await new Promise((resolver) => setTimeout(resolver, 3_000));
export default {};
`);
				const sordos = () => (existsSync(deTmp('sordos')) ? readFileSync(deTmp('sordos'), 'utf8').trim().split('\n').map(Number) : []);
				const { hijo, fin } = mutar('3');
				await hastaQue(() => sordos().length === 2);
				hijo.kill('SIGINT');

				quedaLimpio(await fin);
				expect(sordos().filter(vive)).toEqual([]);
			});

			it('a configuration that fails leaves no copy behind', async () => {
				seisMutantes("throw new Error('config rota');\n");

				const r = await mutar('3').fin;

				expect(r.codigo).toBe(1);
				expect(r.stderr).toContain('config rota');
				expect(existsSync(deTmp('mutando.json'))).toBe(false);
				expect(readdirSync(temporal).filter((d) => d.startsWith('bdd-pipeline-mutate-'))).toEqual([]);
			});
		});

		it('--runner vitest: its workers end with mutate even when it dies of a SIGKILL', async () => {
			proyectoVitestColgado();
			const { hijo, fin } = lanzarMutate('src/math.js', '--runner', 'vitest', '--test-command', 'npx vitest run');
			await hastaQue(empezo);
			hijo.kill('SIGKILL');
			await fin;

			await hastaQue(() => !vive(pidDelTest()));
		});
	});

	it('past BDD_PIPELINE_DEADLINE it runs no more mutants, restores the file and exits 124', () => {
		const codeFile = join(proyecto, 'src/math.js');
		const originalCode = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		writeFileSync(codeFile, originalCode);
		writeFileSync(join(proyecto, 'corridas'), '');
		const r = runMutateCon({ BDD_PIPELINE_DEADLINE: String(Date.now() - 1) }, 'src/math.js', '--test-command', 'echo x >> corridas; exit 1');
		expect(r.codigo).toBe(124);
		expect(r.stderr).toContain('bdd-pipeline mutate: sin tiempo (BDD_PIPELINE_DEADLINE) tras 0 de 2 mutantes; restauré src/math.js');
		expect(readFileSync(codeFile, 'utf8')).toBe(originalCode);
		expect(readFileSync(join(proyecto, 'corridas'), 'utf8')).toBe('');
	});
	it('mutates only code: never inside strings, templates, regex literals or comments', () => {
		const codigo = [
			"const a = 'x + y' + \"<= z\";",
			'const t = `a - b ${a * 2} c > d`;',
			'const r = /a+b/.test(a) && true;',
			'// a + b',
			'/* a - b',
			'   c > d */',
			"const s = 'it\\'s - fine';",
			'module.exports = { a, t, r, s };',
			''
		].join('\n');
		const archivo = join(proyecto, 'src/lexico.js');
		writeFileSync(archivo, codigo);

		const r = runMutate('src/lexico.js', '--test-command', 'true');

		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('Sitios identificados: 4');
		expect(r.stdout.split('\n').filter((l) => l.includes('✗'))).toEqual([
			"  ✗ src/lexico.js:1  aritmética ('+' -> '-')",
			"  ✗ src/lexico.js:2  aritmética ('*' -> '/')",
			"  ✗ src/lexico.js:3  booleano ('true' -> 'false')",
			"  ✗ src/lexico.js:3  lógico ('&&' -> '||')"
		]);
		expect(readFileSync(archivo, 'utf8')).toBe(codigo);
	});
	describe('--since <ref>', () => {
		const archivo = () => join(proyecto, 'src/calc.js');
		const original = ['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}', ''].join('\n');

		function repoConCambio(): string {
			git(proyecto, 'init', '-q');
			writeFileSync(archivo(), original);
			git(proyecto, 'add', 'src/calc.js');
			git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
			const cambiado = original.replace('x * 2', 'x * 3 - 1');
			writeFileSync(archivo(), cambiado);
			return cambiado;
		}

		it('mutates only the lines added or changed since the ref', () => {
			const cambiado = repoConCambio();

			const r = runMutate('src/calc.js', '--since', 'HEAD', '--test-command', 'true');

			expect(r.codigo).toBe(1);
			expect(r.stdout).toContain('Sitios identificados: 3');
			expect(r.stdout.split('\n').filter((l) => l.includes('✗'))).toEqual([
				"  ✗ src/calc.js:5  aritmética ('-' -> '+')",
				"  ✗ src/calc.js:5  aritmética ('*' -> '/')",
				"  ✗ src/calc.js:5  retorno ('return x * 3 - 1;' -> 'return undefined;')"
			]);
			expect(readFileSync(archivo(), 'utf8')).toBe(cambiado);
		});

		it('leaves alone the line next to a changed one', () => {
			repoConCambio();
			writeFileSync(archivo(), 'const a = 1 + 2;\nconst b = 3 + 4;\n');
			git(proyecto, 'add', '.');
			git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'dos');
			writeFileSync(archivo(), 'const a = 1 + 9;\nconst b = 3 + 4;\n');

			const r = runMutate('src/calc.js', '--since', 'HEAD', '--test-command', 'true');

			expect(r.stdout.split('\n').filter((l) => l.includes('✗'))).toEqual(["  ✗ src/calc.js:1  aritmética ('+' -> '-')"]);
		});

		it('a file without changes since the ref has nothing to mutate', () => {
			repoConCambio();
			writeFileSync(archivo(), original);

			const r = runMutate('src/calc.js', '--since', 'HEAD', '--test-command', 'false');

			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('bdd-pipeline mutate: no hay sitios de mutación en las líneas de src/calc.js cambiadas desde HEAD.');
		});

		it('fails on a ref git does not know', () => {
			repoConCambio();

			const r = runMutate('src/calc.js', '--since', 'no-existe', '--test-command', 'true');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toMatch(/^bdd-pipeline mutate: no pude leer los cambios de src\/calc\.js desde no-existe: .*no-existe/m);
			expect(r.stdout).not.toContain('Sitios identificados');
		});
	});
	it('refuses to measure when the suite already fails on the original code', () => {
		const codeFile = join(proyecto, 'src/math.js');
		const originalCode = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		writeFileSync(codeFile, originalCode);
		writeFileSync(join(proyecto, 'test.js'), `require('node:fs').appendFileSync('corridas', 'x\\n');\nconst { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 5) { console.log('esperaba 5'); process.exit(1); }\n`);

		const r = runMutate('src/math.js', '--test-command', 'node test.js');

		expect(r.codigo).toBe(1);
		expect(r.stderr).toMatch(/^bdd-pipeline mutate: la suite falla sin mutantes \(exit 1\): no hay nada que medir$/m);
		expect(r.stderr).toContain('esperaba 5');
		expect(r.stdout).not.toContain('MUTACIÓN OK');
		expect(readFileSync(join(proyecto, 'corridas'), 'utf8')).toBe('x\n');
		expect(readFileSync(codeFile, 'utf8')).toBe(originalCode);
	});
	describe('progress in progreso.log', () => {
		function sumarConTest(): void {
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			writeFileSync(join(proyecto, 'test.js'), `const { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);
		}

		it('appends one line per mutant when the tmp dir exists, so follow shows it', () => {
			sumarConTest();
			mkdirSync(join(proyecto, 'tmp'));

			expect(runMutate('src/math.js', '--test-command', 'node test.js').codigo).toBe(0);

			const lineas = readFileSync(join(proyecto, 'tmp/progreso.log'), 'utf8').trimEnd().split('\n');
			expect(lineas.map((l) => l.replace(/^\d\d:\d\d /, ''))).toEqual([
				'mutate src/math.js: 1/2 mutantes (1 muertos, 0 vivos)',
				'mutate src/math.js: 2/2 mutantes (2 muertos, 0 vivos)'
			]);
			expect(lineas.every((l) => /^\d\d:\d\d mutate /.test(l))).toBe(true);
		});

		it('writes nothing when there is no tmp dir', () => {
			sumarConTest();

			expect(runMutate('src/math.js', '--test-command', 'node test.js').codigo).toBe(0);

			expect(existsSync(join(proyecto, 'tmp'))).toBe(false);
		});
	});
	describe('reuses the mutants an earlier run killed', () => {
		const archivo = () => join(proyecto, 'src/calc.js');
		const corridas = () => (existsSync(join(proyecto, 'corridas')) ? readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n').length : 0);
		const COMANDO = 'echo x >> corridas; node test.js';
		const muertas = ['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}'];
		const vivas = ['function c(x) {', '\treturn x >= 0;', '}'];

		/** a and b are tested (their 4 mutants die), c is not (its 2 survive). */
		function proyectoConTmp(lineas = [...muertas, ...vivas]): void {
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
			writeFileSync(archivo(), [...lineas, 'module.exports = { a, b };', ''].join('\n'));
			writeFileSync(join(proyecto, 'test.js'), `const { a, b } = require('./src/calc.js');\nif (a(1) !== 2 || b(3) !== 6) process.exit(1);\n`);
		}
		const corridasDe = (correr: () => ReturnType<typeof runMutate>) => {
			const antes = corridas();
			const r = correr();
			return { r, corridas: corridas() - antes };
		};

		it('a second run skips them and runs the suite only for the rest', () => {
			proyectoConTmp();
			const primera = corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO));
			expect(primera.corridas).toBe(7);
			expect(primera.r.stdout).not.toContain('Ya muertos');

			const { r, corridas: n } = corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO));

			expect(n).toBe(3);
			expect(r.codigo).toBe(1);
			expect(r.stdout).toContain('Ya muertos en una corrida anterior: 4 (no se repiten)');
			expect(r.stdout).toContain('Muertos (killed):  4');
			expect(r.stdout).toContain('Vivos (survived):  2');
			expect(r.stdout.split('\n').filter((l) => l.includes('✗'))).toEqual(primera.r.stdout.split('\n').filter((l) => l.includes('✗')));
			const progreso = readFileSync(join(proyecto, 'tmp/progreso.log'), 'utf8').trimEnd().split('\n').slice(-2);
			expect(progreso.map((l) => l.replace(/^\d\d:\d\d /, ''))).toEqual(['mutate src/calc.js: 5/6 mutantes (4 muertos, 1 vivos)', 'mutate src/calc.js: 6/6 mutantes (4 muertos, 2 vivos)']);
			expect(readFileSync(archivo(), 'utf8')).toContain('return x + 1;');
		});

		it('a change inside a function runs its mutants again; the other functions keep theirs, even if their lines moved', () => {
			proyectoConTmp();
			runMutate('src/calc.js', '--test-command', COMANDO);
			proyectoConTmp(['function a(x) {', '\tconst y = x;', '\treturn y + 1;', '}', ...muertas.slice(3), ...vivas]);

			const { r, corridas: n } = corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO));

			expect(n).toBe(5);
			expect(r.stdout).toContain('Ya muertos en una corrida anterior: 2 (no se repiten)');
			expect(r.stdout).toContain('Muertos (killed):  4');
		});

		it.each([
			// The mutated line of `a` is the same, in the same place: only the text of the function says that it changed.
			['inside the first function', ['function a(x) {', '	const y = Number(x);', '	return y + 1;', '}', ...muertas.slice(3), ...vivas], 2],
			['inside the last function', ['function a(x) {', '	const y = x;', '	return y + 1;', '}', ...muertas.slice(3), 'function c(x) {', '	return x > 0;', '}'], 4]
		])('a change %s runs again the mutants of that function alone', (_, despues, reusados) => {
			proyectoConTmp(['function a(x) {', '	const y = x;', '	return y + 1;', '}', ...muertas.slice(3), ...vivas]);
			runMutate('src/calc.js', '--test-command', COMANDO);
			proyectoConTmp(despues);

			expect(runMutate('src/calc.js', '--test-command', COMANDO).stdout).toContain(`Ya muertos en una corrida anterior: ${reusados} (no se repiten)`);
		});

		it('another test command measures from scratch', () => {
			proyectoConTmp();
			runMutate('src/calc.js', '--test-command', COMANDO);

			const { r, corridas: n } = corridasDe(() => runMutate('src/calc.js', '--test-command', `echo y >> corridas; node test.js`));

			expect(n).toBe(7);
			expect(r.stdout).not.toContain('Ya muertos');
		});

		it('--fresh runs every mutant again and still records the kills', () => {
			proyectoConTmp();
			runMutate('src/calc.js', '--test-command', COMANDO);

			const fresca = corridasDe(() => runMutate('src/calc.js', '--fresh', '--test-command', COMANDO));
			expect(fresca.corridas).toBe(7);
			expect(fresca.r.stdout).not.toContain('Ya muertos');
			expect(fresca.r.stdout).toContain('Muertos (killed):  4');

			rmSync(join(proyecto, 'tmp/mutantes-muertos.json'));
			runMutate('src/calc.js', '--fresh', '--test-command', COMANDO);
			expect(corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO)).corridas).toBe(3);
		});

		it('a mutant that survives with --fresh is no longer a recorded kill', () => {
			proyectoConTmp();
			runMutate('src/calc.js', '--test-command', COMANDO);
			writeFileSync(join(proyecto, 'test.js'), `const { a } = require('./src/calc.js');\nif (a(1) !== 2) process.exit(1);\n`);
			expect(runMutate('src/calc.js', '--fresh', '--test-command', COMANDO).stdout).toContain('Muertos (killed):  2');

			const r = runMutate('src/calc.js', '--test-command', COMANDO);

			expect(r.stdout).toContain('Ya muertos en una corrida anterior: 2 (no se repiten)');
			expect(r.stdout).toContain('Muertos (killed):  2\nVivos (survived):  4');
		});

		it('a recorded kill on a line that no test covers any more is forgotten too', () => {
			proyectoConTmp();
			runMutate('src/calc.js', '--test-command', COMANDO);
			writeFileSync(join(proyecto, 'lcov.info'), 'SF:src/calc.js\nDA:2,1\nDA:5,0\nDA:8,1\nend_of_record\n');

			expect(runMutate('src/calc.js', '--fresh', '--lcov', 'lcov.info', '--test-command', COMANDO).stdout).toContain('Sin cobertura (lcov): 2 sobrevivientes');

			expect(runMutate('src/calc.js', '--test-command', COMANDO).stdout).toContain('Ya muertos en una corrida anterior: 2 (no se repiten)');
		});

		it('when every mutant died before, it does not run the suite at all', () => {
			proyectoConTmp(muertas);
			expect(runMutate('src/calc.js', '--test-command', COMANDO).codigo).toBe(0);

			const { r, corridas: n } = corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO));

			expect(n).toBe(0);
			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('Ya muertos en una corrida anterior: 4 (no se repiten)');
			expect(r.stdout).toContain('MUTACIÓN OK');
		});

		it('without a tmp dir it records nothing and reuses nothing', () => {
			proyectoConTmp();
			rmSync(join(proyecto, 'tmp'), { recursive: true });
			runMutate('src/calc.js', '--test-command', COMANDO);

			expect(corridasDe(() => runMutate('src/calc.js', '--test-command', COMANDO)).corridas).toBe(7);
			expect(existsSync(join(proyecto, 'tmp'))).toBe(false);
		});
	});
	describe('--workers n runs n mutants at a time, each in its own copy of the project', () => {
		let temporal: string;
		const archivo = () => join(proyecto, 'src/calc.js');
		const codigo = ['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}', 'function c(x) {', '\treturn x >= 0;', '}', 'module.exports = { a, b };', ''].join('\n');
		const log = () => join(proyecto, 'log');
		/** Each run logs where it ran and the original file's checksum, waits so runs overlap, then runs the test. */
		const comando = () => `echo "inicio $PWD $(cksum < ${archivo()})" >> ${log()}; sleep 0.4; echo fin >> ${log()}; node test.js`;
		const conWorkers = (...args: string[]) => runMutateCon({ TMPDIR: temporal }, ...args);

		/** A git project whose test needs an ignored dependency (node_modules) and an untracked file (test.js). */
		function repo(): void {
			temporal = directorioTemporal();
			git(proyecto, 'init', '-q');
			writeFileSync(join(proyecto, '.gitignore'), 'node_modules/\ntmp/\nlog\n');
			mkdirSync(join(proyecto, 'node_modules/dep'), { recursive: true });
			writeFileSync(join(proyecto, 'node_modules/dep/index.js'), 'module.exports = 2;\n');
			writeFileSync(archivo(), codigo);
			git(proyecto, 'add', '.gitignore', 'src/calc.js');
			git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
			writeFileSync(join(proyecto, 'test.js'), `const dos = require('dep');\nconst { a, b } = require('./src/calc.js');\nif (a(1) !== dos || b(3) !== 6) process.exit(1);\n`);
		}

		it('measures the same as one at a time, never touches the original file and leaves no copy behind', () => {
			repo();
			const suma = spawnSync('bash', ['-c', `cksum < ${archivo()}`], { encoding: 'utf8' }).stdout.trim();

			const r = conWorkers('src/calc.js', '--workers', '2', '--test-command', comando());

			expect(r.codigo).toBe(1);
			expect(r.stdout).toContain('Muertos (killed):  4');
			expect(r.stdout).toContain('Vivos (survived):  2');
			expect(r.stdout.split('\n').filter((l) => l.includes('✗'))).toEqual([
				"  ✗ src/calc.js:8  comparación ('>=' -> '>')",
				"  ✗ src/calc.js:8  retorno ('return x >= 0;' -> 'return undefined;')"
			]);
			const inicios = readFileSync(log(), 'utf8').split('\n').filter((l) => l.startsWith('inicio'));
			// The baseline, the six mutants, and the suite once without a mutant in a copy.
			expect(inicios).toHaveLength(8);
			expect(inicios.every((l) => l.endsWith(suma))).toBe(true);
			const lugares = new Set(inicios.slice(1).map((l) => l.split(' ')[1]));
			expect(lugares.size).toBe(2);
			expect([...lugares].every((l) => l.startsWith(temporal))).toBe(true);
			expect(readFileSync(archivo(), 'utf8')).toBe(codigo);
			expect(readdirSync(temporal)).toEqual([]);
		});

		it('the runs overlap', () => {
			repo();

			conWorkers('src/calc.js', '--workers', '2', '--test-command', comando());

			const eventos = readFileSync(log(), 'utf8').split('\n').map((l) => l.split(' ')[0]);
			expect(eventos.some((e, i) => e === 'inicio' && eventos[i + 1] === 'inicio')).toBe(true);
		});

		it('each copy compiles its own Python: it does not share the __pycache__ of the project', () => {
			repo();
			writeFileSync(join(proyecto, '.gitignore'), 'node_modules/\ntmp/\nlog\n__pycache__/\n');
			mkdirSync(join(proyecto, '__pycache__'));

			const r = conWorkers('src/calc.js', '--workers', '2', '--test-command', 'test ! -L __pycache__');

			expect(r.stdout).toContain('Muertos (killed):  0');
			expect(r.stdout).toContain('Vivos (survived):  6');
		});

		it('records the kills for the next run, as one worker does', () => {
			repo();
			mkdirSync(join(proyecto, 'tmp'));
			conWorkers('src/calc.js', '--workers', '2', '--test-command', comando());

			const r = conWorkers('src/calc.js', '--workers', '2', '--test-command', comando());

			expect(r.stdout).toContain('Ya muertos en una corrida anterior: 4 (no se repiten)');
		});

		it('past BDD_PIPELINE_DEADLINE it starts no mutant, exits 124 and leaves no copy behind', () => {
			repo();

			const r = runMutateCon({ TMPDIR: temporal, BDD_PIPELINE_DEADLINE: String(Date.now() - 1000) }, 'src/calc.js', '--workers', '2', '--test-command', comando());

			expect(r.codigo).toBe(124);
			expect(existsSync(log())).toBe(false);
			expect(readdirSync(temporal)).toEqual([]);
		});

		it('outside a git repo it cannot copy the project and says so', () => {
			temporal = directorioTemporal();
			writeFileSync(archivo(), codigo);

			const r = conWorkers('src/calc.js', '--workers', '2', '--test-command', 'true');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toBe('bdd-pipeline mutate: --workers necesita un repo git para copiar el proyecto\n');
			expect(readdirSync(temporal)).toEqual([]);
		});

		it.each(['0', 'dos', '1.5'])('--workers %s is refused', (valor) => {
			writeFileSync(archivo(), codigo);

			const r = runMutate('src/calc.js', '--workers', valor, '--test-command', 'true');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toBe(`bdd-pipeline mutate: --workers espera un entero positivo, no «${valor}»\n`);
		});
	});
	describe('a mutant left behind by a killed run', () => {
		const original = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		const codeFile = () => join(proyecto, 'src/math.js');

		/** A run killed with SIGKILL (no handler, no finally) while the first mutant is in the file. */
		function corridaMatada(): void {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			writeFileSync(join(proyecto, 'test.js'), `const { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);
			const r = runMutate('src/math.js', '--test-command', "grep -q 'a - b' src/math.js && kill -KILL $PPID; node test.js");
			expect(r.codigo).toBeNull();
			expect(readFileSync(codeFile(), 'utf8')).toContain('a - b');
		}

		it('the next run restores the file first, then measures', () => {
			corridaMatada();

			const r = runMutate('src/math.js', '--test-command', 'node test.js');

			expect(r.stdout).toMatch(/^bdd-pipeline mutate: restauré src\/math\.js, que quedó mutado por una corrida anterior \(pid \d+\)$/m);
			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('MUTACIÓN OK');
			expect(readFileSync(codeFile(), 'utf8')).toBe(original);
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
			expect(existsSync(join(proyecto, 'tmp/mutando.original'))).toBe(false);
		});

		it('a finished run leaves no record', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			writeFileSync(join(proyecto, 'test.js'), `const { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);

			expect(runMutate('src/math.js', '--test-command', 'node test.js').codigo).toBe(0);

			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
			expect(existsSync(join(proyecto, 'tmp/mutando.original'))).toBe(false);
		});

		it('a file that changed after the run died is left as it is, with a warning that names the mutant it still has', () => {
			corridaMatada();
			const registro = JSON.parse(readFileSync(join(proyecto, 'tmp/mutando.json'), 'utf8'));
			const seguido = `${readFileSync(codeFile(), 'utf8')}// trabajo posterior\n`;
			writeFileSync(codeFile(), seguido);
			writeFileSync(join(proyecto, 'src/otro.js'), 'module.exports = (a) => a * 2;\n');

			const r = runMutate('src/otro.js', '--test-command', "grep -q 'a \\* 2' src/otro.js");

			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain(
				`bdd-pipeline mutate: no restauré src/math.js: cambió después de que murió la corrida que lo mutaba (pid ${registro.pid}), y parece conservar su mutante («return a - b;», antes «return a + b;»); el original quedó en tmp/mutando.conservado\n`
			);
			expect(readFileSync(codeFile(), 'utf8')).toBe(seguido);
			expect(readFileSync(join(proyecto, 'tmp/mutando.conservado'), 'utf8')).toBe(original);
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
			expect(existsSync(join(proyecto, 'tmp/mutando.original'))).toBe(false);
		});

		it('later work without the mutant is left as it is too, and a file that already is the original needs no word', () => {
			for (const [contenido, aviso] of [[original.replace('sumar', 'total'), true], [original, false]] as const) {
				rmSync(join(proyecto, 'tmp'), { recursive: true, force: true });
				corridaMatada();
				writeFileSync(codeFile(), contenido);
				const r = runMutate('src/math.js', '--test-command', "grep -q 'a + b' src/math.js");
				expect(r.codigo).toBe(0);
				expect(/no restauré src\/math\.js: cambió después de que murió la corrida que lo mutaba \(pid \d+\); el original quedó/.test(r.stdout)).toBe(aviso);
				expect(r.stdout.includes('restauré')).toBe(aviso);
				expect(readFileSync(codeFile(), 'utf8')).toBe(contenido);
			}
		});

		it.each([['the previous mutant', true], ['a write cut in the middle', false]])('a run that died with %s in the file is restored', (_, previo) => {
			mkdirSync(join(proyecto, 'tmp'));
			const dos = `${original}const por = (a, b) => a * b;\n`;
			writeFileSync(codeFile(), dos);
			// Dies on the second mutant; then the file is as if it had died before writing it, or while writing it.
			expect(runMutate('src/math.js', '--test-command', "grep -q 'a / b' src/math.js && kill -KILL $PPID; grep -q 'a + b' src/math.js").codigo).toBeNull();
			const { cambios } = JSON.parse(readFileSync(join(proyecto, 'tmp/mutando.json'), 'utf8')) as { cambios: { linea: number; texto: string }[] };
			expect(cambios).toHaveLength(2);
			expect(readFileSync(codeFile(), 'utf8')).toBe(dos.split('\n').with(cambios[1].linea - 1, cambios[1].texto).join('\n'));
			writeFileSync(codeFile(), previo ? dos.split('\n').with(cambios[0].linea - 1, cambios[0].texto).join('\n') : '');
			const r = runMutate('src/math.js', '--test-command', "grep -q 'a + b' src/math.js && grep -q 'a \\* b' src/math.js");
			expect(r.stdout).toContain('bdd-pipeline mutate: restauré src/math.js, que quedó mutado');
			expect(readFileSync(codeFile(), 'utf8')).toBe(dos);
		});

		it('a run that died in its second file restores that one, and leaves the first alone', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			const otro = join(proyecto, 'src/otro.js');
			writeFileSync(otro, 'module.exports = (a) => a * 2;\n');
			expect(runMutate('src/math.js', 'src/otro.js', '--test-command', "grep -q 'a / 2' src/otro.js && kill -KILL $PPID; grep -q 'a + b' src/math.js").codigo).toBeNull();
			expect(readFileSync(otro, 'utf8')).toContain('a / 2');
			writeFileSync(codeFile(), `${original}// trabajo posterior\n`);
			const r = runMutate('src/otro.js', '--test-command', "grep -q 'a \\* 2' src/otro.js");
			expect(r.stdout).toContain('bdd-pipeline mutate: restauré src/otro.js, que quedó mutado');
			expect(readFileSync(otro, 'utf8')).toBe('module.exports = (a) => a * 2;\n');
			expect(readFileSync(codeFile(), 'utf8')).toBe(`${original}// trabajo posterior\n`);
		});

		it('with copies, what is edited in the project during the run stays', async () => {
			mkdirSync(join(proyecto, 'tmp'));
			git(proyecto, 'init', '-q');
			writeFileSync(join(proyecto, '.gitignore'), 'tmp/\nempezo\n');
			writeFileSync(codeFile(), original);
			const aviso = join(proyecto, 'empezo');
			const prueba = `grep -q 'a - b' src/math.js && { touch ${aviso}; sleep 1; }; grep -q 'a + b' src/math.js && grep -q 'sumar }' src/math.js`;
			writeFileSync(codeFile(), `${original}const mas = (a, b) => a * b;\n`);
			const { fin } = lanzarMutate('src/math.js', '--workers', '2', '--test-command', prueba);
			await hastaQue(() => existsSync(aviso));
			const editado = `${original}// editado durante la corrida\n`;
			writeFileSync(codeFile(), editado);
			await fin;
			expect(readFileSync(codeFile(), 'utf8')).toBe(editado);
			expect(readdirSync(join(proyecto, 'tmp')).filter((f) => f.startsWith('mutando'))).toEqual([]);
		});

		it('without copies, a file edited before its first mutant is not touched and the run stops', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			// The baseline run is the one that edits it.
			const r = runMutate('src/math.js', '--test-command', "echo '// editado' >> src/math.js");
			expect(r.codigo).toBe(1);
			expect(r.stderr).toBe('bdd-pipeline mutate: src/math.js cambió mientras corría la suite: no lo toqué; volvé a correr mutate\n');
			expect(readFileSync(codeFile(), 'utf8')).toBe(`${original}// editado\n`);
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
		});

		it('of several runs that start at once only one measures, and the others exit 3', async () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			const corridas = [1, 2, 3].map(() => lanzarMutate('src/math.js', '--test-command', "sleep 2; grep -q 'a + b' src/math.js"));
			const codigos = (await Promise.all(corridas.map((c) => c.fin))).map((r) => r.codigo).sort();
			expect(codigos).toEqual([0, 3, 3]);
			expect(readFileSync(codeFile(), 'utf8')).toBe(original);
			expect(readdirSync(join(proyecto, 'tmp')).filter((f) => f.startsWith('mutando'))).toEqual([]);
		}, 30_000);

		it('a record with changes that make no sense leaves the file alone, and is closed', () => {
			for (const cambios of [[{ linea: 99, texto: 'x' }], 'x', [null]]) {
				mkdirSync(join(proyecto, 'tmp'), { recursive: true });
				writeFileSync(codeFile(), `${original}// trabajo posterior\n`);
				writeFileSync(join(proyecto, 'tmp/mutando.original'), original);
				writeFileSync(join(proyecto, 'tmp/mutando.json'), JSON.stringify({ pid: spawnSync('true').pid, archivo: codeFile(), copia: join(proyecto, 'tmp/mutando.original'), cambios }));
				const r = runMutate('src/math.js', '--test-command', "grep -q 'a + b' src/math.js");
				expect(r.codigo).toBe(0);
				expect(r.stdout).toContain('bdd-pipeline mutate: no restauré src/math.js: cambió');
				expect(readFileSync(codeFile(), 'utf8')).toBe(`${original}// trabajo posterior\n`);
				expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
			}
		});

		it('another original kept before is not overwritten', () => {
			corridaMatada();
			writeFileSync(join(proyecto, 'tmp/mutando.conservado'), 'otro');
			writeFileSync(codeFile(), `${original}// trabajo posterior\n`);
			const r = runMutate('src/math.js', '--test-command', "grep -q 'a + b' src/math.js");
			expect(r.stdout).toContain('el original quedó en tmp/mutando.conservado-2\n');
			expect(readFileSync(join(proyecto, 'tmp/mutando.conservado'), 'utf8')).toBe('otro');
			expect(readFileSync(join(proyecto, 'tmp/mutando.conservado-2'), 'utf8')).toBe(original);
		});

		it('a suite that removes the tmp dir does not stop the run', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			const r = runMutate('src/math.js', '--test-command', "rm -rf tmp; grep -q 'a + b' src/math.js");
			expect(r.codigo).toBe(0);
			expect(readFileSync(codeFile(), 'utf8')).toBe(original);
		});

		it('a file deleted before its first mutant stops the run', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			const r = runMutate('src/math.js', '--test-command', 'rm -f src/math.js');
			expect(r).toMatchObject({ codigo: 1, stderr: 'bdd-pipeline mutate: src/math.js cambió mientras corría la suite: no lo toqué; volvé a correr mutate\n' });
		});

		it('a signal while it reads the changes explains why it ends', async () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			git(proyecto, 'init', '-q');
			git(proyecto, 'add', 'src');
			git(proyecto, 'commit', '-q', '-m', 'base');
			const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
			const aviso = join(proyecto, 'leyendo');
			writeFileSync(join(proyecto, 'bin/git'), `#!/bin/bash\ncase " $* " in *" diff "*) touch ${aviso}; sleep 1;; esac\nexec ${real} "$@"\n`);
			chmodSync(join(proyecto, 'bin/git'), 0o755);
			// No line changed since HEAD: without the signal it ends with exit 0.
			const { hijo, fin } = lanzarMutateCon({ PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` }, 'src/math.js', '--since', 'HEAD', '--test-command', 'true');
			await hastaQue(() => existsSync(aviso));
			hijo.kill('SIGTERM');
			const r = await fin;
			expect(r.codigo).toBe(143);
			expect(r.stderr).toBe('bdd-pipeline mutate: interrumpido por SIGTERM\n');
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
		});

		it('refuses while another live run is mutating', () => {
			mkdirSync(join(proyecto, 'tmp'));
			writeFileSync(codeFile(), original);
			writeFileSync(join(proyecto, 'tmp/mutando.json'), JSON.stringify({ pid: process.pid, archivo: codeFile(), copia: join(proyecto, 'tmp/mutando.original') }));

			const r = runMutate('src/math.js', '--test-command', 'true');

			expect(r.codigo).toBe(3);
			expect(r.stderr).toBe(`bdd-pipeline mutate: otra corrida (pid ${process.pid}) está mutando ${codeFile()}; esperá a que termine\n`);
			expect(readFileSync(codeFile(), 'utf8')).toBe(original);
		});
	});
	describe('every run stops at the first failing test when the runner is known', () => {
		/** A fake runner on PATH: logs its arguments, then runs the real test. */
		function runnerFalso(nombre: string): void {
			const ruta = join(proyecto, 'bin', nombre);
			writeFileSync(ruta, `#!/bin/bash\necho "$@" >> ${join(proyecto, 'args')}\nexec node ${join(proyecto, 'test.js')}\n`);
			chmodSync(ruta, 0o755);
		}
		function sumarConTest(): void {
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			writeFileSync(join(proyecto, 'test.js'), `const { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);
		}
		const conRunners = (...args: string[]) => runMutateCon({ PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` }, ...args);
		const llamadas = () => readFileSync(join(proyecto, 'args'), 'utf8').trimEnd().split('\n');

		it.each([
			['vitest', 'vitest run --project unit src/', 'run --bail 1 --project unit src/'],
			['vitest', 'vitest --project unit', '--bail 1 --project unit'],
			['jest', 'jest tests/', '--bail tests/'],
			['mocha', 'mocha tests/', '--bail tests/'],
			['pytest', 'pytest tests/', '-x tests/'],
			['flutter', 'flutter test test/', 'test --fail-fast test/'],
			['dart', 'dart test test/', 'test --fail-fast test/'],
			['go', 'go test ./...', 'test -failfast ./...'],
			['vitest', 'true && vitest run src/', 'run --bail 1 src/'],
			['vitest', 'vitest run --bail 3 src/', 'run --bail 3 src/'],
			['pytest', 'pytest --exitfirst tests/', '--exitfirst tests/']
		])('%s: «%s» runs as «%s»', (runner, comando, esperado) => {
			runnerFalso(runner);
			sumarConTest();

			const r = conRunners('src/math.js', '--test-command', comando);

			expect(r.codigo).toBe(0);
			expect(llamadas()).toEqual([esperado, esperado, esperado]);
			expect(r.stdout).not.toContain('no sé cortar');
		});

		it.each([
			// By its file in node_modules: the folder has the runner's name too.
			['node node_modules/vitest/vitest.mjs run src/', 'node node_modules/vitest/vitest.mjs run --bail 1 src/'],
			['node --experimental-vm-modules node_modules/jest/bin/jest.js src/', 'node --experimental-vm-modules node_modules/jest/bin/jest.js --bail src/'],
			['node node_modules/mocha/bin/mocha.js', 'node node_modules/mocha/bin/mocha.js --bail'],
			['./node_modules/.bin/vitest run', './node_modules/.bin/vitest run --bail 1'],
			// The interpreter lives in a folder named after the runner, as pipx makes it.
			['/opt/venvs/pytest/bin/python -m pytest -q', '/opt/venvs/pytest/bin/python -m pytest -x -q'],
			// With a version.
			['npx vitest@4 run src/', 'npx vitest@4 run --bail 1 src/'],
			['npx jest@^30.1', 'npx jest@^30.1 --bail'],
			// Between quotes: the program's own path, or the text a shell runs.
			['"/home/ana maria/app/node_modules/.bin/vitest" run src/', '"/home/ana maria/app/node_modules/.bin/vitest" run --bail 1 src/'],
			["'/home/ana maria/app/node_modules/.bin/jest'", "'/home/ana maria/app/node_modules/.bin/jest' --bail"],
			["sh -c 'npx vitest'", "sh -c 'npx vitest --bail 1'"],
			['bash -lc "npx jest" ', 'bash -lc "npx jest --bail" '],
			['(cd web; npx vitest run)', '(cd web; npx vitest run --bail 1)'],
			['node "/home/ana maria/node_modules/jest/bin/jest.js" src/', 'node "/home/ana maria/node_modules/jest/bin/jest.js" --bail src/'],
			['TZ=UTC "/home/ana maria/.bin/vitest" run', 'TZ=UTC "/home/ana maria/.bin/vitest" run --bail 1'],
			['cd web && "../my app/.bin/jest"', 'cd web && "../my app/.bin/jest" --bail'],
			// The last word of a text that another program runs, whichever way it takes it.
			['bash -c "cd web && pytest"', 'bash -c "cd web && pytest -x"'],
			['bash -c "source .venv/bin/activate && pytest"', 'bash -c "source .venv/bin/activate && pytest -x"'],
			['script -qec "cd web; pytest" /dev/null', 'script -qec "cd web; pytest -x" /dev/null'],
			["npx start-server-and-test start http://localhost:3000 'mocha'", "npx start-server-and-test start http://localhost:3000 'mocha --bail'"],
			['firebase emulators:exec "./node_modules/.bin/jest"', 'firebase emulators:exec "./node_modules/.bin/jest --bail"'],
			['nix-shell --run "npx vitest run"', 'nix-shell --run "npx vitest run --bail 1"'],
			['sh -c "./node_modules/.bin/vitest"', 'sh -c "./node_modules/.bin/vitest --bail 1"'],
			['cd web && "./my app/jest --ci"', 'cd web && "./my app/jest --bail --ci"'],
			['npx ts-mocha tests/', 'npx ts-mocha --bail tests/'],
			// Another runner's name among the arguments.
			['pytest tests/jest -k mocha', 'pytest -x tests/jest -k mocha'],
			['pytest tests/vitest/test_a.py', 'pytest -x tests/vitest/test_a.py'],
			['npx jest --config vitest.config.js', 'npx jest --bail --config vitest.config.js']
		])('the flag goes after the runner, never inside a path: «%s»', (comando, esperado) => {
			expect(conCorteAlPrimerFallo(comando)).toEqual({ comando: esperado, reconocido: true });
		});

		it.each(['npm run vitest:unit', 'npm run test:jest', 'node scripts/vitest-ci.mjs', 'node node_modules/vitest/dist/cli.js run', 'make pytest/all'])(
			'a name that only contains the runner\'s is not the runner: «%s»',
			(comando) => {
				expect(conCorteAlPrimerFallo(comando)).toEqual({ comando, reconocido: false });
			}
		);

		it.each([
			['node node_modules/vitest/vitest.mjs run --bail 1 src/', 'node node_modules/vitest/vitest.mjs run --bail 1 tests/a.test.js'],
			['"/home/ana maria/.bin/vitest" run --bail 1 src/', '"/home/ana maria/.bin/vitest" run --bail 1 tests/a.test.js'],
			['/opt/venvs/pytest/bin/python -m pytest -x tests/', '/opt/venvs/pytest/bin/python -m pytest -x tests/a.test.js'],
			['npx jest --bail tests/', 'npx jest --bail tests/a.test.js'],
			['npx mocha --bail tests/', 'npx mocha --bail tests/a.test.js'],
			// Without a number, --bail takes no value: what follows it is another option.
			['npx jest --bail --config jest.config.js tests/', 'npx jest --bail --config jest.config.js tests/a.test.js'],
			['npx jest --bail 2 --config jest.config.js', 'npx jest --bail 2 --config jest.config.js tests/a.test.js'],
			['flutter test --fail-fast test/', 'flutter test --fail-fast tests/a.test.js'],
			['$(npm bin)/vitest run --bail 1 src/', '$(npm bin)/vitest run --bail 1 tests/a.test.js'],
			// go tests packages, not files.
			['go test -failfast ./...', undefined]
		])('the probe of one test file keeps the program whole: «%s»', (comando, esperado) => {
			expect(comandoRapido(comando, ['tests/a.test.js'])).toBe(esperado);
		});

		it.each(['(npx vitest run --bail 1 src/)', "sh -c 'pytest -x tests/'", 'bash -lc "npx jest --bail src/"', 'echo $(npx vitest run --bail 1)', "npx start-server-and-test start http://localhost:3000 'npx vitest --bail 1'"])(
			'no probe is cut out of quotes or parentheses: «%s»',
			(comando) => {
				expect(comandoRapido(comando, ['tests/a.test.js'])).toBeUndefined();
				expect(comandoRelacionados(comando, 'src/a.js')).toBeUndefined();
			}
		);

		it('reports a survivor when the command goes between parentheses', () => {
			runnerFalso('vitest');
			sumarConTest();
			writeFileSync(join(proyecto, 'test.js'), '');
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'tests/math.test.js'), '');

			const r = conRunners('src/math.js', '--skip-baseline', '--test-command', '(vitest run)');

			expect(r.codigo).toBe(1);
			expect(new Set(llamadas())).toEqual(new Set(['run --bail 1']));
		});

		it('reports a survivor when a shell runs the command as the end of a quoted text', () => {
			runnerFalso('pytest');
			sumarConTest();
			writeFileSync(join(proyecto, 'test.js'), '');

			const r = conRunners('src/math.js', '--skip-baseline', '--test-command', 'bash -c "cd . && pytest"');

			expect(r.codigo).toBe(1);
			expect(new Set(llamadas())).toEqual(new Set(['-x']));
		});

		it('kills with a runner called by its file, in a folder that also runs on its own', () => {
			sumarConTest();
			const paquete = join(proyecto, 'node_modules', 'jest');
			mkdirSync(join(paquete, 'bin'), { recursive: true });
			// `node node_modules/jest` runs this and passes: a flag cut into the path made every mutant survive.
			writeFileSync(join(paquete, 'index.js'), '');
			writeFileSync(
				join(paquete, 'bin/jest.js'),
				`require('node:fs').appendFileSync(${JSON.stringify(join(proyecto, 'args'))}, process.argv.slice(2).join(' ') + '\\n');\nrequire(${JSON.stringify(join(proyecto, 'test.js'))});\n`
			);

			const r = runMutate('src/math.js', '--test-command', 'node node_modules/jest/bin/jest.js src/');

			expect(r.codigo).toBe(0);
			expect(llamadas()).toEqual(['--bail src/', '--bail src/', '--bail src/']);
			expect(r.stdout).not.toContain('no sé cortar');
		});

		it('a command whose runner it cannot see runs as written and says so once', () => {
			sumarConTest();

			const r = runMutate('src/math.js', '--test-command', 'node test.js');

			expect(r.codigo).toBe(0);
			expect(r.stdout.split('\n').filter((l) => l.includes('no sé cortar'))).toEqual(['bdd-pipeline mutate: no sé cortar en el primer fallo con «node test.js»: cada mutante corre la suite entera']);
		});
	});
	describe('without --since it mutates only what the feature changed', () => {
		const archivo = () => join(proyecto, 'src/calc.js');
		const base = ['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}', ''].join('\n');
		const commit = (mensaje: string) => {
			git(proyecto, 'add', 'src/calc.js');
			git(proyecto, 'commit', '-q', '-m', mensaje);
			return git(proyecto, 'rev-parse', 'HEAD');
		};

		/** The integration branch (v2 in the example config) at the base; the worktree branch changes line 2, then line 5. */
		function feature(): { despuesDeLinea2: string } {
			git(proyecto, 'init', '-q', '-b', 'v2');
			writeFileSync(join(proyecto, '.gitignore'), 'tmp/\n');
			writeFileSync(archivo(), base);
			commit('base');
			git(proyecto, 'checkout', '-q', '-b', 'wt');
			writeFileSync(archivo(), base.replace('x + 1', 'x + 2'));
			const despuesDeLinea2 = commit('linea 2');
			writeFileSync(archivo(), base.replace('x + 1', 'x + 2').replace('x * 2', 'x * 3'));
			commit('linea 5');
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
			return { despuesDeLinea2 };
		}
		const sobrevivientes = (stdout: string) => [...new Set(stdout.split('\n').filter((l) => l.includes('✗')).map((l) => /calc\.js:(\d+)/.exec(l)![1]))];

		it('takes the merge-base with the integration branch', () => {
			feature();

			const r = runMutate('src/calc.js', '--test-command', 'true');

			expect(r.stdout).toContain(`Líneas cambiadas desde ${git(proyecto, 'rev-parse', '--short', 'v2')} (base de la feature)`);
			expect(sobrevivientes(r.stdout)).toEqual(['2', '5']);
		});

		it('takes the base recorded for the current package over the merge-base', () => {
			const { despuesDeLinea2 } = feature();
			writeFileSync(join(proyecto, 'tmp/paquete-actual'), 'docs/p.md\n');
			writeFileSync(join(proyecto, 'tmp/base-de-feature'), `docs/p.md\n${despuesDeLinea2}\n`);

			const r = runMutate('src/calc.js', '--test-command', 'true');

			expect(r.stdout).toContain(`Líneas cambiadas desde ${despuesDeLinea2.slice(0, 7)} (base de la feature)`);
			expect(sobrevivientes(r.stdout)).toEqual(['5']);
		});

		it('an explicit --since wins over the feature base', () => {
			feature();

			const r = runMutate('src/calc.js', '--since', 'HEAD~1', '--test-command', 'true');

			expect(r.stdout).not.toContain('base de la feature');
			expect(sobrevivientes(r.stdout)).toEqual(['5']);
		});

		it('outside a git repo it mutates the whole file', () => {
			writeFileSync(archivo(), base);

			const r = runMutate('src/calc.js', '--test-command', 'true');

			expect(r.stdout).not.toContain('Líneas cambiadas');
			expect(sobrevivientes(r.stdout)).toEqual(['2', '5']);
			expect(r.stdout).toContain('Sitios identificados: 4');
		});
	});

	describe('killer-first two-phase test selection', () => {
		function runnerConLog(): void {
			const ruta = join(proyecto, 'bin', 'vitest');
			// Logs every invocation, runs the specific test file when passed, else runs all tests and prints FAIL <file>.
			writeFileSync(
				ruta,
				`#!/bin/bash
echo "$@" >> ${join(proyecto, 'args')}
for arg in "$@"; do
  if [ -f "$arg" ]; then
    exec node "$arg"
  fi
done
for t in tests/*.test.js; do
  if ! node "$t"; then
    echo " FAIL  $t"
    exit 1
  fi
done
exit 0
`
			);
			chmodSync(ruta, 0o755);
		}
		const conRunner = (...args: string[]) => runMutateCon({ PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` }, ...args);
		const llamadas = () => readFileSync(join(proyecto, 'args'), 'utf8').trimEnd().split('\n');

		it('runs the matching test file by stem first and skips the full suite when it kills the mutant', () => {
			runnerConLog();
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			writeFileSync(join(proyecto, 'tests/math.test.js'), `const { sumar } = require('../src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);
			writeFileSync(join(proyecto, 'tests/otro.test.js'), 'process.exit(0);\n');

			const r = conRunner('src/math.js', '--test-command', 'vitest run --project unit');

			expect(r.codigo).toBe(0);
			// 1 baseline (full) + 2 mutants (each killed in phase 1 by tests/math.test.js, no fallback to full suite) + that test once without a mutant.
			expect(llamadas()).toEqual([
				'run --bail 1 --project unit',
				'run --bail 1 --project unit tests/math.test.js',
				'run --bail 1 --project unit tests/math.test.js',
				'run --bail 1 --project unit tests/math.test.js'
			]);
		});

		it('falls back to the full suite when the fast test passes, and remembers the actual killer for later mutants', () => {
			runnerConLog();
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			// No tests/math.test.js: killer has a different name (tests/integracion.test.js).
			writeFileSync(join(proyecto, 'tests/integracion.test.js'), `const { sumar } = require('../src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);

			const r = conRunner('src/math.js', '--test-command', 'vitest run --project unit');

			expect(r.codigo).toBe(0);
			// 1 baseline + mutant 1 full suite (discovers FAIL tests/integracion.test.js) + mutant 2 fast phase only, and that once without a mutant.
			expect(llamadas()).toEqual([
				'run --bail 1 --project unit',
				'run --bail 1 --project unit',
				'run --bail 1 --project unit tests/integracion.test.js',
				'run --bail 1 --project unit tests/integracion.test.js'
			]);
		});

		it('still catches surviving mutants via the full suite when the fast test does not kill them', () => {
			runnerConLog();
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/compare.js'), 'function esMayor(a, b) {\n\treturn a > b;\n}\nmodule.exports = { esMayor };\n');
			writeFileSync(join(proyecto, 'tests/compare.test.js'), `const { esMayor } = require('../src/compare.js');\nif (esMayor(10, 5) !== true) process.exit(1);\n`);

			const r = conRunner('src/compare.js', '--test-command', 'vitest run --project unit');

			expect(r.codigo).toBe(1);
			// Mutant 1 (> -> >=): passes fast test, falls back to full suite, survives.
			// Mutant 2 (return undefined): killed in fast test, which then runs once without a mutant.
			expect(llamadas()).toEqual([
				'run --bail 1 --project unit',
				'run --bail 1 --project unit tests/compare.test.js',
				'run --bail 1 --project unit',
				'run --bail 1 --project unit tests/compare.test.js',
				'run --bail 1 --project unit tests/compare.test.js'
			]);
		});
	});

	describe('a failure counts only when the same run passes without the mutant', () => {
		const llamadas = () => readFileSync(join(proyecto, 'args'), 'utf8').trimEnd().split('\n');
		const ORIGINAL = 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n';
		/** A vitest in `ruta` that logs its arguments and refuses, as the real one, a test file taken for an environment. */
		function vitestFalso(ruta = 'bin/vitest', antes = ''): void {
			mkdirSync(dirname(join(proyecto, ruta)), { recursive: true });
			writeFileSync(
				join(proyecto, ruta),
				`#!/bin/bash
echo "$@" >> ${join(proyecto, 'args')}
${antes}
case "$*" in *"--environment tests/"*) echo "Cannot find package"; exit 1 ;; esac
archivos=()
for arg in "$@"; do [ -f "$arg" ] && archivos+=("$arg"); done
[ \${#archivos[@]} -eq 0 ] && archivos=(tests/*.test.js)
for t in "\${archivos[@]}"; do node "$t" || { echo " FAIL  $t"; exit 1; }; done
`
			);
			chmodSync(join(proyecto, ruta), 0o755);
		}
		function proyectoConTest(test: string, nombre = 'math'): void {
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/math.js'), ORIGINAL);
			writeFileSync(join(proyecto, `tests/${nombre}.test.js`), `const { sumar } = require('../src/math.js');\n${test}\n`);
		}
		// `+` -> `-` survives: 2 + 0 is 2 - 0. The other mutant returns undefined.
		const DEBIL = 'if (sumar(2, 0) !== 2) process.exit(1);';
		const conRunner = (...args: string[]) => runMutateCon({ PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` }, 'src/math.js', ...args);

		it.each([[[]], [['--skip-baseline']]])('a quick probe that fails on its own is dropped, and the suite decides (%s)', (extra) => {
			vitestFalso();
			proyectoConTest(DEBIL);

			const r = conRunner(...extra, '--test-command', 'vitest run --environment node');

			expect(r.stdout).toContain('Muertos (killed):  1\nVivos (survived):  1');
			expect(r.codigo).toBe(1);
			const sonda = 'run --bail 1 --environment tests/math.test.js';
			// The probe runs with the first mutant and once without it, and never again.
			expect(llamadas().filter((l) => l === sonda)).toHaveLength(2);
			expect(r.stdout).toContain('bdd-pipeline mutate: descarté «vitest run --bail 1 --environment tests/math.test.js»: falla también sin mutantes\n');
			expect(readFileSync(join(proyecto, 'src/math.js'), 'utf8')).toBe(ORIGINAL);
		});

		it.each([[[]], [['--skip-baseline']]])('a command broken by the stop flag runs as written (%s)', (extra) => {
			vitestFalso('mi app/vitest');
			proyectoConTest(DEBIL);

			const r = conRunner(...extra, '--test-command', 'timeout 60 "./mi app/vitest" run');

			expect(r.stdout).toContain('Muertos (killed):  1\nVivos (survived):  1');
			expect(r.codigo).toBe(1);
			expect(new Set(llamadas())).toEqual(new Set(['run']));
			expect(r.stdout).toContain('bdd-pipeline mutate: descarté «timeout 60 "./mi app/vitest --bail 1" run»: falla también sin mutantes\n');
		});

		it('a test file that fails when it runs alone kills no mutant by itself', () => {
			vitestFalso('bin/vitest', 'case "$*" in *tests/*) rm -f hecho ;; *) touch hecho ;; esac');
			proyectoConTest(`if (!require('node:fs').existsSync('hecho')) process.exit(1);\n${DEBIL}`);

			const r = conRunner('--test-command', 'vitest run');

			expect(r.stdout).toContain('Muertos (killed):  1\nVivos (survived):  1');
			expect(r.codigo).toBe(1);
		});

		it('a good probe is checked once, and the mutants it kills count', () => {
			vitestFalso();
			proyectoConTest('if (sumar(2, 1) !== 3) process.exit(1);');

			const r = conRunner('--test-command', 'vitest run');

			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain('descarté');
			expect(llamadas()).toEqual(['run --bail 1', 'run --bail 1 tests/math.test.js', 'run --bail 1 tests/math.test.js', 'run --bail 1 tests/math.test.js']);
		});

		it('names the first command it dropped and counts the rest', () => {
			vitestFalso();
			proyectoConTest('if (sumar(2, 1) !== 3) process.exit(1);', 'uno');
			proyectoConTest('', 'math');

			const r = conRunner('--test-command', 'vitest run --environment node');

			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('bdd-pipeline mutate: descarté «vitest run --bail 1 --environment tests/math.test.js» y 1 más: fallan también sin mutantes\n');
		});

		it('a suite in red is not run twice when the runner names the test that fails', () => {
			vitestFalso();
			proyectoConTest('process.exit(1);');

			const r = conRunner('--test-command', 'vitest run');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('la suite falla sin mutantes (exit 1): no hay nada que medir');
			expect(llamadas()).toEqual(['run --bail 1']);
		});

		it('a suite in red as written too has nothing to measure', () => {
			vitestFalso('mi app/vitest');
			proyectoConTest('process.exit(1);');

			const r = conRunner('--test-command', 'timeout 60 "./mi app/vitest" run');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('la suite falla sin mutantes');
			// The reason of the command as written, not that of the flag.
			expect(r.stderr).toContain('FAIL  tests/math.test.js');
			expect(r.stdout).not.toContain('descarté');
			expect(llamadas()).toEqual(['run']);
		});

		it('without a baseline, a suite in red measures nothing, with the flag or as written', () => {
			vitestFalso();
			proyectoConTest('console.log("el motivo"); process.exit(1);');

			const r = conRunner('--skip-baseline', '--test-command', 'vitest run');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('bdd-pipeline mutate: la suite falla sin mutantes (exit 1): no hay nada que medir; restauré src/math.js\nel motivo\n');
			expect(r.stdout).not.toContain('descarté');
			expect(r.stdout).not.toContain('Total mutantes');
			expect(readFileSync(join(proyecto, 'src/math.js'), 'utf8')).toBe(ORIGINAL);
			expect(llamadas()).toContain('run');
		});

		it('a kill recorded by a version that did not check it runs again', () => {
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
			vitestFalso();
			proyectoConTest('if (sumar(2, 1) !== 3) process.exit(1);');
			const muertos = join(proyecto, 'tmp/mutantes-muertos.json');
			const comando = 'vitest run --bail 1';
			const bloque = 'function sumar(a, b) {\n\treturn a + b;\n}';
			const vieja = createHash('sha256').update(JSON.stringify(['src/math.js', comando, bloque, 1, 10, '+', '-', 'aritmética'])).digest('hex');
			writeFileSync(muertos, JSON.stringify([vieja]));

			const r = conRunner('--test-command', 'vitest run');

			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain('Ya muertos en una corrida anterior');
			expect(conRunner('--test-command', 'vitest run').stdout).toContain('Ya muertos en una corrida anterior: 2');
		});

		it('a signal that cuts the run of a mutant ends everything, with no run to check it', () => {
			vitestFalso('bin/vitest', 'case "$*" in *tests/*) kill -TERM $$ ;; esac');
			proyectoConTest(DEBIL);

			const r = conRunner('--test-command', 'vitest run');

			expect(r.codigo).toBe(143);
			expect(r.stderr).toContain('interrumpido por SIGTERM; restauré src/math.js');
			expect(llamadas()).toEqual(['run --bail 1', 'run --bail 1 tests/math.test.js']);
		});

		it('with two related files, tries the other one before the whole suite', () => {
			vitestFalso();
			proyectoConTest('', 'math');
			writeFileSync(
				join(proyecto, 'src/math.js'),
				'function uno(a, b) {\n\treturn a + b;\n}\nfunction dos(a, b) {\n\treturn a + b;\n}\nmodule.exports = { uno, dos };\n'
			);
			writeFileSync(join(proyecto, 'tests/math.test.js'), `if (require('../src/math.js').uno(2, 1) !== 3) process.exit(1);\n`);
			writeFileSync(join(proyecto, 'tests/math.spec.js'), `if (require('../src/math.js').dos(2, 1) !== 3) process.exit(1);\n`);

			const r = conRunner('--test-command', 'vitest run');

			expect(r.stdout).toContain('Muertos (killed):  4\nVivos (survived):  0');
			// The whole suite runs only as the baseline.
			expect(llamadas().filter((l) => l === 'run --bail 1')).toHaveLength(1);
		});

		it.each([
			['vitest run', []],
			['vitest run', ['--skip-baseline']],
			['node test.js', []],
			['node test.js', ['--skip-baseline']]
		])('a suite that passes in the project and fails in the copies of --workers measures nothing: %s %s', (comando, extra) => {
			vitestFalso();
			// A nested ignored folder does not reach the copies.
			mkdirSync(join(proyecto, 'src/generado'), { recursive: true });
			writeFileSync(join(proyecto, 'src/generado/datos.js'), '');
			proyectoConTest(`require('../src/generado/datos.js');\n${DEBIL}`);
			writeFileSync(join(proyecto, 'test.js'), `require('./tests/math.test.js');\n`);
			writeFileSync(join(proyecto, '.gitignore'), 'args\nsrc/generado/\n');
			git(proyecto, 'init', '-q');
			git(proyecto, 'add', '-A');
			git(proyecto, 'commit', '-q', '-m', 'base');

			const r = conRunner('--workers', '2', '--fresh', '--since', git(proyecto, 'hash-object', '-t', 'tree', '/dev/null'), ...extra, '--test-command', comando);

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('bdd-pipeline mutate: la suite falla sin mutantes en una copia de --workers (exit 1): no hay nada que medir; restauré src/math.js\n');
			expect(r.stderr).toContain('MODULE_NOT_FOUND');
			expect(r.stdout).not.toContain('Total mutantes');
		});

		it('a --timeout the suite does not fit in measures nothing', () => {
			proyectoConTest(`${DEBIL}\nsetTimeout(() => {}, 1_500);`);

			const r = conRunner('--timeout', '500ms', '--test-command', 'node tests/math.test.js');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('la suite falla sin mutantes (pasó el --timeout): no hay nada que medir');
			expect(r.stdout).not.toContain('Total mutantes');
		});

		it('each worker checks in its own copy, once among all', () => {
			vitestFalso();
			proyectoConTest(DEBIL);
			writeFileSync(join(proyecto, 'src/math.js'), `${ORIGINAL}function restar(a, b) {\n\treturn a - b;\n}\nmodule.exports.restar = restar;\n`);
			writeFileSync(join(proyecto, '.gitignore'), 'args\n');
			git(proyecto, 'init', '-q');
			git(proyecto, 'add', '-A');
			git(proyecto, 'commit', '-q', '-m', 'base');

			const r = conRunner('--workers', '2', '--fresh', '--since', git(proyecto, 'hash-object', '-t', 'tree', '/dev/null'), '--test-command', 'vitest run --environment node');

			expect(r.stdout).toContain('Muertos (killed):  1\nVivos (survived):  3');
			// Up to one failed run per worker with a mutant, and only one without it.
			expect(llamadas().filter((l) => l.includes('--environment tests/')).length).toBeLessThanOrEqual(3);
			expect(git(proyecto, 'status', '--porcelain')).toBe('');
		});

		describe('--runner vitest', () => {
			function proyectoVitest(test: string): void {
				symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
				writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
				mkdirSync(join(proyecto, 'tests'), { recursive: true });
				writeFileSync(join(proyecto, 'src/math.ts'), 'export function sumar(a: number, b: number): number {\n\treturn a + b;\n}\n');
				writeFileSync(join(proyecto, 'tests/math.test.ts'), `import * as math from '../src/math.ts';\nconst { doble, sumar } = math as Record<string, (...n: number[]) => number>;\n${test}`);
			}

			it('with two related files, tries both before a file that is not related', () => {
				proyectoVitest(`import { expect, it } from 'vitest';\nit('doble', () => expect(doble(3)).toBe(6));\n`);
				writeFileSync(
					join(proyecto, 'src/math.ts'),
					'export function doble(a: number): number {\n\treturn a * 2;\n}\nexport function sumar(a: number, b: number): number {\n\treturn a + b;\n}\n'
				);
				writeFileSync(join(proyecto, 'tests/math.spec.ts'), `import { expect, it } from 'vitest';\nimport { sumar } from '../src/math.ts';\nit('suma', () => expect(sumar(2, 1)).toBe(3));\n`);
				const otro = join(proyecto, 'otro.log');
				writeFileSync(join(proyecto, 'tests/otro.test.ts'), `import { writeFileSync } from 'node:fs';\nimport { it } from 'vitest';\nit('otro', () => writeFileSync(${JSON.stringify(otro)}, ''));\n`);

				const r = runMutate('src/math.ts', '--runner', 'vitest', '--skip-baseline', '--test-command', 'npx vitest run');

				expect(r.stdout).toContain('Muertos (killed):  4\nVivos (survived):  0');
				expect(existsSync(otro)).toBe(false);
			});

			it.each([[[]], [['--skip-baseline']]])('the files left fail without the others: the whole suite decides (%s)', (extra) => {
				proyectoVitest(`import { expect, it } from 'vitest';\nit('suma', () => expect(sumar(2, 0)).toBe(2));\n`);
				// As a coverage threshold does: a run with fewer files than the whole suite fails.
				writeFileSync(
					join(proyecto, 'vitest.config.ts'),
					`import { writeFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
class Anota extends BaseSequencer {
	async sort(archivos: TestSpecification[]) {
		writeFileSync('cuantos', String(archivos.length));
		return super.sort(archivos);
	}
}
export default defineConfig({ test: { sequence: { sequencer: Anota } } });
`
				);
				writeFileSync(join(proyecto, 'tests/zeta.test.ts'), `import { readFileSync } from 'node:fs';\nimport { expect, it } from 'vitest';\nit('todos', () => expect(readFileSync('cuantos', 'utf8')).toBe('2'));\n`);

				const r = runMutate('src/math.ts', '--runner', 'vitest', ...extra, '--test-command', 'npx vitest run');

				expect(r.stdout).toContain('Muertos (killed):  1\nVivos (survived):  1');
				expect(r.codigo).toBe(1);
			});

			it('without a baseline, a test that passes alone in a file in red kills nothing', () => {
				proyectoVitest(`import { expect, it } from 'vitest';
const vistos: string[] = [];
it('ensucia', () => { vistos.push('x'); });
it('espera limpio', () => { expect(vistos).toEqual([]); expect(sumar(2, 0)).toBe(2); });
`);

				const r = runMutate('src/math.ts', '--runner', 'vitest', '--skip-baseline', '--test-command', 'npx vitest run');

				expect(r.codigo).toBe(1);
				expect(r.stderr).toContain('la suite falla sin mutantes (tests/math.test.ts): no hay nada que medir');
				expect(r.stdout).not.toContain('Total mutantes');
			});

			it('without a baseline, a suite that already fails in it measures nothing', () => {
				// The command has `--globals`, which this runner does not pass on: every test fails, with or without a mutant.
				proyectoVitest(`it('suma', () => { expect(sumar(2, 1)).toBe(3); });\n`);

				const r = runMutate('src/math.ts', '--runner', 'vitest', '--skip-baseline', '--test-command', 'npx vitest run --globals');

				expect(r.codigo).toBe(1);
				expect(r.stderr).toContain('bdd-pipeline mutate: la suite falla sin mutantes (tests/math.test.ts): no hay nada que medir; restauré src/math.ts');
				expect(r.stdout).not.toContain('MUTACIÓN OK');
				expect(readFileSync(join(proyecto, 'src/math.ts'), 'utf8')).toContain('return a + b;');
			});

			it.each([[[]], [['--skip-baseline']]])('a test that needs the one before it kills no mutant alone (%s)', (extra) => {
				proyectoVitest(`import { expect, it } from 'vitest';
let listo = false;
it('prepara', () => { listo = true; });
it('usa lo anterior', () => { expect(listo).toBe(true); expect(doble(2)).toBe(4); expect(sumar(2, 0)).toBe(2); });
`);
				writeFileSync(
					join(proyecto, 'src/math.ts'),
					'export function doble(a: number): number {\n\treturn a * 2;\n}\nexport function sumar(a: number, b: number): number {\n\treturn a + b;\n}\n'
				);

				const r = runMutate('src/math.ts', '--runner', 'vitest', '--fresh', ...extra, '--test-command', 'npx vitest run');
				const proceso = runMutate('src/math.ts', '--fresh', '--test-command', 'npx vitest run');

				const resultado = (t: string) => t.slice(t.indexOf('Total mutantes'));
				expect(resultado(r.stdout)).toBe(resultado(proceso.stdout));
				expect(r.stdout).toContain("aritmética ('+' -> '-')");
			});
		});
	});

	it.each(["--grep='a b'", '--project="unit"', "'a b' c", "'a'b", `"it's"`, "''", 'a  b'])('the test command gets the arguments a shell would give it: %s', (argumentos) => {
		writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
		writeFileSync(join(proyecto, 'test.js'), `require('node:fs').writeFileSync('argumentos', JSON.stringify(process.argv.slice(2)));\nif (require('./src/math.js').sumar(2, 1) !== 3) process.exit(1);\n`);
		const comando = `node test.js ${argumentos}`;
		const recibidos = () => readFileSync(join(proyecto, 'argumentos'), 'utf8');
		spawnSync('bash', ['-c', comando], { cwd: proyecto });
		const esperados = recibidos();
		rmSync(join(proyecto, 'argumentos'));

		expect(runMutate('src/math.js', '--test-command', comando).codigo).toBe(0);

		expect(recibidos()).toBe(esperados);
	});

	describe('--skip-baseline', () => {
		it('skips the baseline suite run on the original file', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			writeFileSync(join(proyecto, 'test.js'), `require('node:fs').appendFileSync('corridas', 'x\\n');\nconst { sumar } = require('./src/math.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);

			const r = runMutate('src/math.js', '--skip-baseline', '--test-command', 'node test.js');

			expect(r.codigo).toBe(0);
			// Only 2 mutant runs, no baseline run.
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n')).toHaveLength(2);
		});

		it('a suite that does not fit in --timeout kills no mutant', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\n');

			const r = runMutate('src/math.js', '--skip-baseline', '--timeout', '200ms', '--test-command', 'echo x >> corridas; sleep 5');

			expect(r.codigo).toBe(1);
			expect(r.stdout).not.toContain('Score de mutación');
			expect(r.stderr).toBe('bdd-pipeline mutate: la suite falla sin mutantes (pasó el --timeout): no hay nada que medir; restauré src/math.js\n');
			// The first mutant, and the same run without it.
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8')).toBe('x\nx\n');
		});
	});

	describe('--timeout', () => {
		it.each([
			[5_999, 30_000],
			[7_000, 35_000]
		])('without it, after a baseline of %i ms a mutant has %i ms', (duracionMs, limite) => {
			expect(limiteSegun({ duracionMs })).toBe(limite);
		});

		it('kills a mutant that hangs past --timeout and counts it as killed', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			// Original passes fast; mutated '+' -> '-' hangs for 10s, which --timeout 200ms kills.
			writeFileSync(
				join(proyecto, 'test.js'),
				`const src = require('node:fs').readFileSync('./src/math.js', 'utf8');
if (src.includes('a - b')) { setTimeout(() => {}, 10_000); }
else { const { sumar } = require('./src/math.js'); if (sumar(2, 2) !== 4) process.exit(1); }
`
			);

			const inicio = Date.now();
			const r = runMutate('src/math.js', '--timeout', '200ms', '--test-command', 'node test.js');
			const elapsed = Date.now() - inicio;

			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('Muertos (killed):  2');
			expect(elapsed).toBeLessThan(5000);
		});

		it('takes --workers 1 outside a repo, where there is nothing to copy', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'const x = 1 + 2;\n');

			expect(runMutate('src/math.js', '--workers', '1', '--test-command', 'true').stdout).toContain('Vivos (survived):  1');
		});

		it.each(['node test.js', 'node test.js; exit $?'])('kills what the test command started too: %s', (comando) => {
			writeFileSync(join(proyecto, 'src/math.js'), 'const x = 1 + 2;\n');
			writeFileSync(
				join(proyecto, 'test.js'),
				`const { spawnSync } = require('node:child_process');
if (require('node:fs').readFileSync('src/math.js', 'utf8').includes('1 - 2')) spawnSync('sleep', ['20'], { stdio: 'inherit' });
`
			);

			const inicio = Date.now();
			const r = runMutate('src/math.js', '--timeout', '1s', '--test-command', comando);

			expect(r.stdout).toContain('\nT\n');
			expect(Date.now() - inicio).toBeLessThan(15_000);
		});

		it('refuses an invalid --timeout value', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'const x = 1 + 2;\n');

			const r = runMutate('src/math.js', '--timeout', 'abc', '--test-command', 'true');

			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('--timeout');
		});
	});

	describe('--lcov', () => {
		it('marks mutants on uncovered lines as surviving immediately without running the suite', () => {
			writeFileSync(
				join(proyecto, 'src/calc.js'),
				['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}', 'module.exports = { a, b };', ''].join('\n')
			);
			writeFileSync(join(proyecto, 'test.js'), `require('node:fs').appendFileSync('corridas', 'x\\n');\nconst { a } = require('./src/calc.js');\nif (a(1) !== 2) process.exit(1);\n`);
			writeFileSync(
				join(proyecto, 'lcov.info'),
				['SF:src/calc.js', 'DA:2,1', 'DA:5,0', 'end_of_record', ''].join('\n')
			);

			const r = runMutate('src/calc.js', '--lcov', 'lcov.info', '--test-command', 'node test.js');

			expect(r.codigo).toBe(1);
			// 1 baseline + 2 mutants of line 2 only; line 5's 2 mutants skipped immediately as uncovered survivors.
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n')).toHaveLength(3);
			expect(r.stdout).toContain('Muertos (killed):  2');
			expect(r.stdout).toContain('Vivos (survived):  2');
			expect(r.stdout).toContain('sin cobertura');
		});
	});

	it('reads from an LCOV report only the lines of its file', () => {
		const lcov = ['DA:1,0', 'SF:src/otro.js', 'DA:2,0', 'end_of_record', 'SF:src/calc.js', 'DA:3,0', 'DA:4,2', 'end_of_record', 'DA:5,0', ''].join('\n');

		expect(lineasSinCoberturaLcov(lcov, '/p/src/calc.js', '/p')).toEqual(new Set([3]));
		expect(lineasSinCoberturaLcov(lcov, '/p/src/no-esta.js', '/p')).toBeUndefined();
	});

	it.each([
		['200ms', 200],
		['1.5s', 1500],
		['30', 30_000],
		['2m', 120_000],
		['0s', undefined],
		['-1s', undefined],
		['5h', undefined]
	])('reads the duration %s as %s ms', (texto, ms) => {
		expect(parsearDuracionMs(texto)).toBe(ms);
	});

	it('looks for the tests of a file four folders deep at most', () => {
		for (const carpeta of ['tests/1/2/3/4', 'tests/1/2/3/4/5']) {
			mkdirSync(join(proyecto, carpeta), { recursive: true });
			writeFileSync(join(proyecto, carpeta, 'calc.test.js'), '');
		}

		expect(testsRelacionados(proyecto, 'src/calc.js')).toEqual(['tests/1/2/3/4/calc.test.js']);
	});

	it('without a file it shows how to use it', () => {
		const r = runMutate('--fresh');

		expect(r.codigo).toBe(1);
		expect(r.stderr).toMatch(/^uso: bdd-pipeline mutate <archivo\.\.\.> /);
	});

	it('fails when the --lcov report does not exist', () => {
		writeFileSync(join(proyecto, 'src/calc.js'), 'const x = 1 + 2;\n');

		expect(runMutate('src/calc.js', '--lcov', 'no-esta.info', '--test-command', 'true')).toEqual({
			codigo: 1,
			stdout: '',
			stderr: 'bdd-pipeline mutate: el archivo lcov no-esta.info no existe\n'
		});
	});

	it.each([
		['2', 2],
		['0', 3]
	])('--max %s measures %i of 3 mutants', (max, total) => {
		writeFileSync(join(proyecto, 'src/calc.js'), 'const x = 1 + 2 * 3 - 4;\n');

		const r = runMutate('src/calc.js', '--max', max, '--test-command', 'true');

		expect(r.stdout).toContain(`\n--- Mutación Nativa bdd-pipeline (src/calc.js) ---\nSitios identificados: ${total}\n`);
		expect(r.stdout).toContain(`Vivos (survived):  ${total}\n`);
	});

	it('a file without mutation sites is said by name when it is the only one, and left out of several', () => {
		writeFileSync(join(proyecto, 'src/nada.js'), 'const x = 1;\n');
		writeFileSync(join(proyecto, 'src/calc.js'), 'const x = 1 + 2;\n');

		const solo = runMutate('src/nada.js', '--test-command', 'true');
		const varios = runMutate('src/nada.js', 'src/calc.js', '--test-command', 'true');
		const ninguno = runMutate('src/nada.js', 'src/nada.js', '--test-command', 'true');

		expect([solo.codigo, varios.codigo, ninguno.codigo]).toEqual([0, 1, 0]);
		expect(solo.stdout).toContain('no se encontraron sitios de mutación en src/nada.js.');
		expect(varios.stdout).toContain('--- Mutación Nativa bdd-pipeline (1 archivos (src/calc.js)) ---');
		expect(ninguno.stdout).toContain('no se encontraron sitios de mutación.');
	});

	it('lists the survivors by file and line, whatever order they were found in', () => {
		const lcov: string[] = [];
		for (const nombre of ['a', 'b']) {
			writeFileSync(join(proyecto, `src/${nombre}.js`), 'const x = 1 + 2;\nconst y = 3 * 4;\nconst z = 5 - 6;\n');
			lcov.push(`SF:src/${nombre}.js`, 'DA:1,1', 'DA:2,0', 'DA:3,1', 'end_of_record');
		}
		writeFileSync(join(proyecto, 'lcov.info'), lcov.join('\n'));

		const r = runMutate('src/a.js', 'src/b.js', '--lcov', 'lcov.info', '--test-command', 'true');

		expect(r.stdout.split('\n').flatMap((l) => /✗ (\S+)/.exec(l)?.[1] ?? [])).toEqual(['a:1', 'a:2', 'a:3', 'b:1', 'b:2', 'b:3'].map((l) => `src/${l.replace(':', '.js:')}`));
	});

	it('records the only file before the baseline, so that no other run starts meanwhile', () => {
		mkdirSync(join(proyecto, 'tmp'));
		writeFileSync(join(proyecto, 'src/calc.js'), 'const x = 1 + 2;\n');

		expect(runMutate('src/calc.js', '--test-command', 'test -f tmp/mutando.json').stdout).toContain('Vivos (survived):  1');
	});

	it('from a folder of the repo, each worker copies the whole repo', () => {
		git(proyecto, 'init', '-q');
		mkdirSync(join(proyecto, 'paquete'));
		writeFileSync(join(proyecto, 'comun.js'), 'module.exports = 3;\n');
		writeFileSync(join(proyecto, 'paquete/calc.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
		writeFileSync(join(proyecto, 'paquete/test.js'), `if (require('./calc.js').sumar(2, 1) !== require('../comun.js')) process.exit(1);\n`);
		const r = spawnSync(process.execPath, [CLI, 'mutate', 'calc.js', '--workers', '2', '--test-command', 'node test.js'], { cwd: join(proyecto, 'paquete'), encoding: 'utf8' });

		expect(r.stderr).toBe('');
		expect(r.stdout).toContain('Muertos (killed):  2\nVivos (survived):  0');
	});

	describe('multiple files in one invocation', () => {
		it('mutates several files with one baseline and one shared worker copy pool', () => {
			const temporal = directorioTemporal();
			git(proyecto, 'init', '-q');
			writeFileSync(join(proyecto, '.gitignore'), 'tmp/\ncorridas\n');
			writeFileSync(join(proyecto, 'src/a.js'), 'function a(x) {\n\treturn x + 1;\n}\nmodule.exports = { a };\n');
			writeFileSync(join(proyecto, 'src/b.js'), 'function b(x) {\n\treturn x * 2;\n}\nmodule.exports = { b };\n');
			git(proyecto, 'add', '.gitignore', 'src/a.js', 'src/b.js');
			git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
			writeFileSync(
				join(proyecto, 'test.js'),
				`require('node:fs').appendFileSync(${JSON.stringify(join(proyecto, 'corridas'))}, 'x\\n');
const { a } = require('./src/a.js');
const { b } = require('./src/b.js');
if (a(1) !== 2 || b(3) !== 6) process.exit(1);
`
			);

			const r = runMutateCon({ TMPDIR: temporal }, 'src/a.js', 'src/b.js', '--workers', '2', '--test-command', 'node test.js');

			expect(r.codigo).toBe(0);
			// 1 shared baseline + 2 mutants of a.js + 2 mutants of b.js + 1 without a mutant in a copy = 6 runs total.
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n')).toHaveLength(6);
			expect(r.stdout).toContain('Total mutantes:    4');
			expect(r.stdout).toContain('Muertos (killed):  4');
			expect(r.stdout).toContain('MUTACIÓN OK');
			expect(readdirSync(temporal)).toEqual([]);
		});
	});

	describe('zero-copy hardlinked worker copies', () => {
		it('isolates the working tree and mutable targets while hardlinking immutable files across workers', () => {
			git(proyecto, 'init', '-q');
			writeFileSync(join(proyecto, 'src/target.js'), 'export const a = 1 + 2;\n');
			writeFileSync(join(proyecto, 'src/readonly.js'), 'export const b = 3;\n');
			mkdirSync(join(proyecto, 'gen'), { recursive: true });
			writeFileSync(join(proyecto, 'gen/out.js'), 'export const c = 4;\n');
			git(proyecto, 'add', '.');
			git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');

			const copias = copiasDelProyecto(proyecto, 2, undefined, new Set(['src/target.js', 'gen/']));
			try {
				const [d1, d2] = copias.dirs;
				// Working tree is never shared by inode with any worker copy.
				expect(statSync(join(proyecto, 'src/readonly.js')).ino).not.toBe(statSync(join(d1, 'src/readonly.js')).ino);
				// Immutable files are hardlinked between workers 1 and 2 (zero extra bytes).
				expect(statSync(join(d1, 'src/readonly.js')).ino).toBe(statSync(join(d2, 'src/readonly.js')).ino);
				// Mutable targets and excluded prefixes get independent copies in every worker.
				expect(statSync(join(d1, 'src/target.js')).ino).not.toBe(statSync(join(d2, 'src/target.js')).ino);
				expect(statSync(join(d1, 'gen/out.js')).ino).not.toBe(statSync(join(d2, 'gen/out.js')).ino);
			} finally {
				copias.borrar();
			}
		});
	});

	describe('--related phase-1 probing', () => {
		it('builds a vitest related command and extracts options cleanly', () => {
			expect(comandoRelacionados('npx vitest run --bail 1 --project unit src/', 'src/salto.ts')).toBe(
				'npx vitest related src/salto.ts --run --bail 1 --project unit --passWithNoTests'
			);
			expect(comandoRelacionados('node test.js', 'src/salto.ts')).toBeUndefined();
			expect(parsearOpcionesVitest('npx vitest run --project unit -c vitest.custom.ts')).toEqual({
				project: ['unit'],
				config: 'vitest.custom.ts'
			});
		});

		it.each(['npx vitest run', 'npx vitest run --project', 'npx vitest run --config', 'npx vitest run -c'])('takes no option from %s', (comando) => {
			expect(parsearOpcionesVitest(comando)).toEqual({});
		});

		it.each([
			['./node_modules/.bin/vitest run', './node_modules/.bin/vitest related src/salto.ts --run --passWithNoTests'],
			['node node_modules/vitest/vitest.mjs run', 'node node_modules/vitest/vitest.mjs related src/salto.ts --run --passWithNoTests'],
			['npx vitest@4 run', 'npx vitest@4 related src/salto.ts --run --passWithNoTests'],
			['"/home/ana maria/.bin/vitest" run', '"/home/ana maria/.bin/vitest" related src/salto.ts --run --passWithNoTests'],
			['TZ=UTC ./node_modules/.bin/vitest run --project unit', 'TZ=UTC ./node_modules/.bin/vitest related src/salto.ts --run --project unit --passWithNoTests'],
			['vitest', 'vitest related src/salto.ts --run --passWithNoTests']
		])('keeps the path vitest is called by: %s', (comando, relacionado) => {
			expect(comandoRelacionados(comando, 'src/salto.ts')).toBe(relacionado);
		});

		it.each(['npm run vitest:unit', 'node scripts/vitest-ci.mjs', 'pytest tests/vitest'])(
			'builds no related command when vitest is not the runner: %s',
			(comando) => {
				expect(comandoRelacionados(comando, 'src/salto.ts')).toBeUndefined();
			}
		);

		it('reports a survivor when vitest is called by its path in node_modules', () => {
			const bin = join(proyecto, 'node_modules', '.bin');
			mkdirSync(bin, { recursive: true });
			writeFileSync(join(bin, 'vitest'), `#!/bin/bash\necho "$@" >> ${join(proyecto, 'args')}\nexit 0\n`);
			chmodSync(join(bin, 'vitest'), 0o755);
			writeFileSync(join(proyecto, 'src/logica.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');

			const r = runMutate('src/logica.js', '--related', '--skip-baseline', '--test-command', './node_modules/.bin/vitest run');

			expect(r.codigo).toBe(1);
			const llamadas = readFileSync(join(proyecto, 'args'), 'utf8').trimEnd().split('\n');
			expect(llamadas.slice(0, 2)).toEqual(['related src/logica.js --run --bail 1 --passWithNoTests', 'run --bail 1']);
		});

		it('runs vitest related in phase 1 when no stem-matched test exists and remembers the killer', () => {
			const ruta = join(proyecto, 'bin', 'vitest');
			writeFileSync(
				ruta,
				`#!/bin/bash
echo "$@" >> ${join(proyecto, 'args')}
for arg in "$@"; do
  if [ -f "$arg" ] && [[ "$arg" == tests/* ]]; then
    exec node "$arg"
  fi
done
if [ "$1" = "related" ]; then
  if ! node tests/indirecto.test.js; then
    echo " FAIL  tests/indirecto.test.js"
    exit 1
  fi
  exit 0
fi
for t in tests/*.test.js; do
  if ! node "$t"; then
    echo " FAIL  $t"
    exit 1
  fi
done
exit 0
`
			);
			chmodSync(ruta, 0o755);
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/logica.js'), 'function sumar(a, b) {\n\treturn a + b;\n}\nmodule.exports = { sumar };\n');
			writeFileSync(join(proyecto, 'tests/indirecto.test.js'), `const { sumar } = require('../src/logica.js');\nif (sumar(2, 2) !== 4) process.exit(1);\n`);

			const r = runMutateCon(
				{ PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` },
				'src/logica.js',
				'--related',
				'--skip-baseline',
				'--test-command',
				'vitest run --project unit'
			);

			expect(r.codigo).toBe(0);
			const llamadas = readFileSync(join(proyecto, 'args'), 'utf8').trimEnd().split('\n');
			// Mutant 1 runs `vitest related`, catches FAIL tests/indirecto.test.js; mutant 2 runs tests/indirecto.test.js directly.
			// Each of the two commands runs once more, without a mutant.
			expect(llamadas).toEqual([
				'related src/logica.js --run --bail 1 --project unit --passWithNoTests',
				'related src/logica.js --run --bail 1 --project unit --passWithNoTests',
				'run --bail 1 --project unit tests/indirecto.test.js',
				'run --bail 1 --project unit tests/indirecto.test.js'
			]);
		});
	});

	describe('--runner vitest (persistent worker)', () => {
		it('refuses unknown --runner values', () => {
			writeFileSync(join(proyecto, 'src/math.js'), 'export const a = 1 + 2;\n');
			const r = runMutate('src/math.js', '--runner', 'invalido', '--test-command', 'true');
			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('--runner');
		});

		it('kills and detects surviving mutants in a persistent Vitest worker without cold-booting per mutant', () => {
			symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
			writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			const original = 'export function sumar(a: number, b: number): number {\n\treturn a + b;\n}\nexport function mayor(a: number, b: number): boolean {\n\treturn a > b;\n}\n';
			writeFileSync(join(proyecto, 'src/calc.ts'), original);
			writeFileSync(
				join(proyecto, 'tests/indirect.test.ts'),
				`import { expect, it } from 'vitest';
import { sumar, mayor } from '../src/calc.ts';
it('sumar', () => expect(sumar(2, 3)).toBe(5));
it('mayor', () => expect(mayor(5, 2)).toBe(true));
`
			);

			const r = runMutate('src/calc.ts', '--runner', 'vitest', '--test-command', 'npx vitest run');

			expect(r.codigo).toBe(1);
			// sumar's '+' and return are killed; mayor's return is killed; mayor's '>' -> '>=' survives (5 >= 2 is still true).
			expect(r.stdout).toContain('Total mutantes:    4');
			expect(r.stdout).toContain('Muertos (killed):  3');
			expect(r.stdout).toContain('Vivos (survived):  1');
			expect(r.stdout).toContain("'>' -> '>='");
			expect(readFileSync(join(proyecto, 'src/calc.ts'), 'utf8')).toBe(original);
		});

		describe('its workers and its records', () => {
			/** No test is related to src/calc.js by name: `indirecto` imports it and `otro` does not. Each run logs its test and folder. */
			function proyectoVitest(): void {
				git(proyecto, 'init', '-q');
				symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
				writeFileSync(join(proyecto, '.gitignore'), 'node_modules\ntmp/\ncorridas\n');
				writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
				mkdirSync(join(proyecto, 'tmp'));
				mkdirSync(join(proyecto, 'tests'));
				writeFileSync(join(proyecto, 'src/calc.js'), 'export function sumar(a, b) {\n\treturn a + b;\n}\nexport function doble(a) {\n\treturn a * 2;\n}\n');
				const anotar = (nombre: string) => `appendFileSync(${JSON.stringify(join(proyecto, 'corridas'))}, '${nombre} ' + process.cwd() + '\\n');`;
				writeFileSync(
					join(proyecto, 'tests/indirecto.test.js'),
					`import { appendFileSync } from 'node:fs';\nimport { expect, it } from 'vitest';\nimport { doble, sumar } from '../src/calc.js';\nit('calcula', () => {\n\t${anotar('indirecto')}\n\texpect([sumar(2, 1), doble(3)]).toEqual([3, 6]);\n});\n`
				);
				writeFileSync(join(proyecto, 'tests/otro.test.js'), `import { appendFileSync } from 'node:fs';\nimport { it } from 'vitest';\nit('otro', () => ${anotar('otro').slice(0, -1)});\n`);
			}
			const corridas = () => readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n').map((l) => l.split(' '));
			const conVitest = (...extra: string[]) => runMutate('src/calc.js', '--runner', 'vitest', ...extra, '--test-command', 'npx vitest run');

			it('runs first the tests that import the file, and remembers the one that kills', () => {
				proyectoVitest();

				expect(conVitest('--skip-baseline').stdout).toContain('Muertos (killed):  4\nVivos (survived):  0');

				expect(new Set(corridas().map(([test]) => test))).toEqual(new Set(['indirecto']));
				const asesinos = Object.values(JSON.parse(readFileSync(join(proyecto, 'tmp/mutantes-asesinos.json'), 'utf8')) as object);
				expect(asesinos).toEqual([
					{ archivo: 'tests/indirecto.test.js', test: 'calcula' },
					{ archivo: 'tests/indirecto.test.js', test: 'calcula' }
				]);
			});

			it('when every mutant died before, it does not run the suite at all', () => {
				proyectoVitest();
				conVitest();
				rmSync(join(proyecto, 'corridas'));

				const r = conVitest();

				expect(r.stdout).toContain('Ya muertos en una corrida anterior: 4 (no se repiten)');
				expect(r.codigo).toBe(0);
				expect(existsSync(join(proyecto, 'corridas'))).toBe(false);
			});

			it('starts a worker for every two mutants at most', () => {
				proyectoVitest();

				expect(conVitest('--skip-baseline', '--workers', '4').stdout).toContain('Muertos (killed):  4\nVivos (survived):  0');

				expect(new Set(corridas().map(([, carpeta]) => carpeta)).size).toBe(2);
			});

			it('a suite that already fails has nothing to measure', () => {
				proyectoVitest();
				writeFileSync(join(proyecto, 'tests/otro.test.js'), `import { it } from 'vitest';\nit('otro', () => { throw new Error('roto'); });\n`);

				const r = conVitest();

				expect(r.codigo).toBe(1);
				expect(r.stderr).toBe('bdd-pipeline mutate: la suite falla sin mutantes (exit 1): no hay nada que medir\n');
				expect(r.stdout).not.toContain('Score de mutación');
			});
		});

		describe('when the worker is lost', () => {
			/** Its only test does `conMutante` when the code under test is not the original; `runs` has the worker of each run. */
			function proyectoVitest(conMutante: string): void {
				symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
				writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
				mkdirSync(join(proyecto, 'tests'), { recursive: true });
				writeFileSync(join(proyecto, 'src/math.js'), 'export function sumar(a, b) {\n\treturn a + b;\n}\n');
				writeFileSync(
					join(proyecto, 'tests/math.test.js'),
					`import { appendFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { sumar } from '../src/math.js';
it('suma', () => {
	const suma = sumar(2, 1);
	appendFileSync('corridas', suma + ' ' + process.ppid + '\\n');
	${conMutante}
	expect(suma).toBe(3);
});
`
				);
			}
			const corridas = () => readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n').map((l) => l.split(' '));

			it('one that hangs past --timeout is killed whole, and counts as a kill', async () => {
				proyectoVitest("if (suma === undefined) { writeFileSync('pid', String(process.pid)); while (true) {} }");

				const r = runMutate('src/math.js', '--runner', 'vitest', '--timeout', '5s', '--test-command', 'npx vitest run');

				expect(r.stderr).toBe('');
				expect(r.stdout).toContain('\n.T\n');
				expect(r.stdout).toContain('Muertos (killed):  2\nVivos (survived):  0');
				expect(r.codigo).toBe(0);
				const pid = Number(readFileSync(join(proyecto, 'pid'), 'utf8'));
				await vi.waitFor(() => expect(vive(pid)).toBe(false));
			});

			it('the next run starts another one, and only then', () => {
				proyectoVitest("if (suma === 1) for (const pid of [process.ppid, process.pid]) process.kill(pid, 'SIGKILL');");

				const r = runMutate('src/math.js', '--runner', 'vitest', '--test-command', 'npx vitest run');

				expect(r.stdout).toContain('\n..\n');
				expect(r.stdout).toContain('Muertos (killed):  2\nVivos (survived):  0');
				const [base, primero, ...resto] = corridas();
				expect(primero).toEqual(['1', base[1]]);
				expect(resto.length).toBeGreaterThan(0);
				expect(new Set(resto.map(([, worker]) => worker)).size).toBe(1);
				expect(resto[0][1]).not.toBe(base[1]);
			});

			it('one that cannot start says why and leaves the file as it was', () => {
				proyectoVitest('');
				writeFileSync(join(proyecto, 'vitest.config.js'), "throw new Error('config rota');\n");

				const r = runMutate('src/math.js', '--runner', 'vitest', '--test-command', 'npx vitest run');

				expect(r.codigo).toBe(1);
				expect(r.stderr).toContain('config rota');
				expect(r.stdout).not.toContain('Score de mutación');
				expect(readFileSync(join(proyecto, 'src/math.js'), 'utf8')).toContain('return a + b;');
			});
		});

		it.each([[[]], [['--skip-baseline']]])('a test file that failed with one mutant kills no other one when it does not run (%s)', (extra) => {
			symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
			writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			for (const nombre of ['uno', 'dos']) {
				writeFileSync(join(proyecto, `src/${nombre}.ts`), `export function ${nombre}(a: number, b: number): number {\n\treturn a + b;\n}\n`);
			}
			writeFileSync(join(proyecto, 'tests/uno.test.ts'), `import { expect, it } from 'vitest';\nimport { uno } from '../src/uno.ts';\nit('uno', () => expect(uno(2, 1)).toBe(3));\n`);
			writeFileSync(join(proyecto, 'tests/dos.test.ts'), `import { expect, it } from 'vitest';\nimport { dos } from '../src/dos.ts';\nit('dos', () => expect(dos).toBeTypeOf('function'));\n`);

			const r = runMutate('src/uno.ts', 'src/dos.ts', '--runner', 'vitest', ...extra, '--test-command', 'npx vitest run');

			expect(r.stdout).toContain('Muertos (killed):  2\nVivos (survived):  2');
			expect(r.stdout).not.toContain('src/uno.ts:');
			expect(r.codigo).toBe(1);
		});

		it('re-runs only the single killer test case in Phase 0 without re-running earlier tests in the file', () => {
			symlinkSync(join(process.cwd(), 'node_modules'), join(proyecto, 'node_modules'));
			writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ type: 'module' }));
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/calc.ts'), 'export function calc(a: number, b: number): number {\n\treturn a + b * 2;\n}\n');
			const contador = join(proyecto, 'primero.log');
			writeFileSync(
				join(proyecto, 'tests/calc.test.ts'),
				`import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calc } from '../src/calc.ts';
describe('suite', () => {
	it('primero lento no relacionado', () => {
		appendFileSync(${JSON.stringify(contador)}, 'x\\n');
		expect(1).toBe(1);
	});
	it('segundo mata calc', () => {
		expect(calc(3, 4)).toBe(11);
	});
});
`
			);

			const r = runMutate('src/calc.ts', '--runner', 'vitest', '--skip-baseline', '--test-command', 'npx vitest run');

			expect(r.codigo).toBe(0);
			// 3 mutants (+ -> -, * -> /, return -> void): mutant 1 runs both tests, and they run once more without it (2 lines in
			// primero.log); mutants 2 and 3 are killed in Phase 0 by 'segundo mata calc' alone, so 'primero' never runs again!
			expect(r.stdout).toContain('Muertos (killed):  3');
			const vecesPrimero = readFileSync(contador, 'utf8').trimEnd().split('\n').length;
			expect(vecesPrimero).toBe(2);
		});
	});

	describe('auto-LCOV discovery', () => {
		it('auto-uses coverage/lcov.info when fresher than target, ignores stale lcov, and honors --no-lcov', () => {
			const src = join(proyecto, 'src/calc.js');
			writeFileSync(
				src,
				['function a(x) {', '\treturn x + 1;', '}', 'function b(x) {', '\treturn x * 2;', '}', 'module.exports = { a, b };', ''].join('\n')
			);
			writeFileSync(join(proyecto, 'test.js'), `require('node:fs').appendFileSync('corridas', 'x\\n');\nconst { a } = require('./src/calc.js');\nif (a(1) !== 2) process.exit(1);\n`);
			mkdirSync(join(proyecto, 'coverage'), { recursive: true });
			const lcov = join(proyecto, 'coverage/lcov.info');
			writeFileSync(lcov, ['SF:src/calc.js', 'DA:2,1', 'DA:5,0', 'end_of_record', ''].join('\n'));
			const ahora = Date.now() / 1000;
			utimesSync(src, ahora - 10, ahora - 10);
			utimesSync(lcov, ahora, ahora);

			expect(descubrirLcovFresco(proyecto, proyecto, [src])).toBe(lcov);
			const rFresh = runMutate('src/calc.js', '--skip-baseline', '--test-command', 'node test.js');
			expect(rFresh.stdout).toContain('Sin cobertura (lcov): 2');
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n')).toHaveLength(2);

			// --no-lcov disables auto-discovery even when fresh: the run above wrote the source again.
			rmSync(join(proyecto, 'corridas'));
			utimesSync(src, ahora, ahora);
			expect(descubrirLcovFresco(proyecto, proyecto, [src])).toBe(lcov);
			const rDisabled = runMutate('src/calc.js', '--no-lcov', '--skip-baseline', '--test-command', 'node test.js');
			expect(rDisabled.stdout).not.toContain('Sin cobertura (lcov)');
			expect(readFileSync(join(proyecto, 'corridas'), 'utf8').trimEnd().split('\n')).toHaveLength(4);

			// Stale lcov (older than source file) is ignored automatically.
			utimesSync(lcov, ahora - 60, ahora - 60);
			expect(descubrirLcovFresco(proyecto, proyecto, [src])).toBeUndefined();
		});
	});

	describe('TypeScript type-level filtering', () => {
		it('ignores TS imports, type aliases, interfaces, and generic arguments while keeping runtime comparisons', () => {
			const codigo = [
				"import type { Foo } from './foo.ts';",
				'type Estado = "ok" | "error" | "pendiente";',
				'interface Mapa<K, V> {',
				'\tvalor: Map<K, Array<V>>;',
				'}',
				'export function filtrar<T extends number>(items: ReadonlyArray<T>, limite: number): Set<T> {',
				'\tconst salida = new Set<T>();',
				'\tfor (const x of items) {',
				'\t\tif (x > limite && x < 100) salida.add(x);',
				'\t}',
				'\treturn salida;',
				'}',
				''
			].join('\n');

			const mutantes = generarMutantes(codigo);
			// Lines 1-5 (import, type, interface) and generic <T>/<K,V>/<T extends number>/Set<T> must produce 0 mutants.
			expect(mutantes.every((m) => m.linea >= 9)).toBe(true);
			// Runtime comparisons `>`, `&&`, `<`, and `return` are still mutated.
			const descripciones = mutantes.map((m) => `'${m.original}' -> '${m.reemplazo}'`);
			expect(descripciones).toContain("'>' -> '>='");
			expect(descripciones).toContain("'&&' -> '||'");
			expect(descripciones).toContain("'<' -> '<='");
			expect(descripciones).toContain("'return salida;' -> 'return undefined;'");
		});
	});

	describe('per-block killer persistence and Phase 1.5 related fallback', () => {
		it('persists discovered killer per top-level block in tmp/mutantes-asesinos.json and reuses it on --fresh runs', () => {
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/calc.js'), 'function calc(a, b) {\n\treturn a + b;\n}\nmodule.exports = { calc };\n');
			writeFileSync(join(proyecto, 'tests/real.test.js'), '// real killer');
			writeFileSync(
				join(proyecto, 'bin/vitest'),
				`#!/bin/bash
echo "ARGS:$*" >> corridas.log
if [[ "$*" == *"tests/real.test.js"* ]]; then
  node -e "const { calc } = require('./src/calc.js'); if (calc(2, 3) !== 5) { console.log('FAIL tests/real.test.js'); process.exit(1); }"
  exit $?
fi
node -e "const { calc } = require('./src/calc.js'); if (calc(2, 3) !== 5) { console.log('FAIL tests/real.test.js'); process.exit(1); }"
`
			);
			chmodSync(join(proyecto, 'bin/vitest'), 0o755);

			const env = { PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` };
			const r1 = runMutateCon(env, 'src/calc.js', '--skip-baseline', '--test-command', 'vitest run');
			expect(r1.codigo).toBe(0);
			const asesinos = JSON.parse(readFileSync(join(proyecto, 'tmp/mutantes-asesinos.json'), 'utf8')) as Record<string, { archivo: string }>;
			expect(Object.values(asesinos).map((a) => a.archivo)).toContain('tests/real.test.js');

			// Second --fresh run must use the persisted killer right from mutant 1 (zero full-suite fallback).
			rmSync(join(proyecto, 'corridas.log'));
			const r2 = runMutateCon(env, 'src/calc.js', '--fresh', '--skip-baseline', '--test-command', 'vitest run');
			expect(r2.codigo).toBe(0);
			const corridas = readFileSync(join(proyecto, 'corridas.log'), 'utf8').trimEnd().split('\n');
			expect(corridas.length).toBeGreaterThan(0);
			expect(corridas.every((l) => l.includes('tests/real.test.js'))).toBe(true);
		});

		/** Two functions, each killed by its own test file; no test is related to the source by name. */
		function dosFunciones(): Record<string, string> {
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/calc.js'), 'function a(x) {\n\treturn x + 1;\n}\nfunction b(x) {\n\treturn x * 2;\n}\nmodule.exports = { a, b };\n');
			writeFileSync(join(proyecto, 'tests/uno.test.js'), `const { a } = require('../src/calc.js');\nif (a(1) !== 2) { console.log('FAIL tests/uno.test.js'); process.exit(1); }\n`);
			writeFileSync(join(proyecto, 'tests/dos.test.js'), `const { b } = require('../src/calc.js');\nif (b(3) !== 6) { console.log('FAIL tests/dos.test.js'); process.exit(1); }\n`);
			writeFileSync(
				join(proyecto, 'bin/vitest'),
				'#!/bin/bash\necho "$*" >> corridas.log\narchivos=$(grep -o "tests/[a-z]*.test.js" <<< "$*")\nfor t in ${archivos:-tests/uno.test.js tests/dos.test.js}; do node "$t" || exit 1; done\n'
			);
			chmodSync(join(proyecto, 'bin/vitest'), 0o755);
			return { PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` };
		}
		const llamadas = () => readFileSync(join(proyecto, 'corridas.log'), 'utf8').trimEnd().split('\n');

		it('an edit in a function keeps the killer of the others', () => {
			const env = dosFunciones();
			expect(runMutateCon(env, 'src/calc.js', '--test-command', 'vitest run').codigo).toBe(0);
			writeFileSync(join(proyecto, 'src/calc.js'), readFileSync(join(proyecto, 'src/calc.js'), 'utf8').replace('return x * 2;', 'return 2 * x;'));
			rmSync(join(proyecto, 'corridas.log'));

			expect(runMutateCon(env, 'src/calc.js', '--fresh', '--test-command', 'vitest run').codigo).toBe(0);

			// The baseline, and then the killer of `a` right away, once more without the mutant.
			expect(llamadas().slice(0, 3)).toEqual(['run --bail 1', 'run --bail 1 tests/uno.test.js', 'run --bail 1 tests/uno.test.js']);
		});

		it.each(['{}', 'null', '{"archivo": 3}'])('a recorded killer that names no file (%s) is not used', (valor) => {
			const env = dosFunciones();
			runMutateCon(env, 'src/calc.js', '--test-command', 'vitest run');
			const ruta = join(proyecto, 'tmp/mutantes-asesinos.json');
			const claves = Object.keys(JSON.parse(readFileSync(ruta, 'utf8')) as object);
			expect(claves).toHaveLength(2);
			writeFileSync(ruta, JSON.stringify(Object.fromEntries(claves.map((clave) => [clave, JSON.parse(valor)]))));
			rmSync(join(proyecto, 'corridas.log'));

			const r = runMutateCon(env, 'src/calc.js', '--fresh', '--test-command', 'vitest run');

			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain('descarté');
			expect(llamadas().slice(0, 2)).toEqual(['run --bail 1', 'run --bail 1']);
		});

		it('probes remaining related test files in Phase 1.5 before falling back to the full suite', () => {
			mkdirSync(join(proyecto, 'tests'), { recursive: true });
			writeFileSync(join(proyecto, 'src/calc.js'), 'function calc(a, b) {\n\treturn a + b;\n}\nmodule.exports = { calc };\n');
			writeFileSync(join(proyecto, 'tests/calc.spec.js'), '// decoy stem test (sorted before calc.test.js)');
			writeFileSync(join(proyecto, 'tests/calc.test.js'), '// real related test');
			writeFileSync(
				join(proyecto, 'bin/vitest'),
				`#!/bin/bash
echo "ARGS:$*" >> corridas.log
if [[ "$*" == *"tests/calc.test.js"* ]]; then
  node -e "const { calc } = require('./src/calc.js'); if (calc(2, 3) !== 5) { console.log('FAIL tests/calc.test.js'); process.exit(1); }"
  exit $?
fi
if [[ "$*" == *"tests/calc.spec.js"* ]]; then
  exit 0
fi
echo "FULL_SUITE" >> corridas.log
exit 1
`
			);
			chmodSync(join(proyecto, 'bin/vitest'), 0o755);

			const env = { PATH: `${join(proyecto, 'bin')}:${process.env.PATH}` };
			const r = runMutateCon(env, 'src/calc.js', '--skip-baseline', '--test-command', 'vitest run');
			expect(r.codigo).toBe(0);
			const log = readFileSync(join(proyecto, 'corridas.log'), 'utf8');
			expect(log).toContain('tests/calc.test.js');
			expect(log).not.toContain('FULL_SUITE');
		});
	});
});




describe('Blood', () => {
	const m = (linea: number, col: number, original: string, reemplazo: string, etiqueta: string) => ({ linea, col, original, reemplazo, etiqueta });
	const sitios = (codigo: string) => generarMutantes(codigo, 'blood').map(({ linea, original }) => `${linea} ${original}`);

	describe('generarMutantes reads a .blood source as Blood', () => {
		it('mutates the operators of JavaScript, and never ->, =>, ?, ??, .., ..= or the angle brackets of a type', () => {
			expect(generarMutantes('fn f(x: Vec<int>) -> Option<u64> { x.len() > 0 }', 'blood')).toEqual([m(1, 43, '>', '>=', 'comparación')]);
			expect(sitios('let v: Option<Vec<str>> = f(a)? ?? g(n - 1)')).toEqual(['1 -']);
			expect(sitios('let r = match k { .A => 0, _ => n / 2 }')).toEqual(['1 /']);
			expect(sitios('for i in 0..=n { t.push(i * 2) }\nfor j in 0..n { a <= b }')).toEqual(['1 *', '2 <=']);
			expect(sitios('let d = std.json.decode<Feature>(t)? && a != b || true')).toEqual(['1 !=', '1 true', '1 &&', '1 ||']);
		});

		it('has no return mutation, and a line that starts with # is code', () => {
			expect(generarMutantes('return a + b', 'blood')).toEqual([m(1, 9, '+', '-', 'aritmética')]);
			expect(sitios('#a + b')).toEqual(['1 +']);
		});

		it('// and /// comments are not code, to the end of their line', () => {
			expect(sitios('let c = a - b // a > b && c\n/// a + b\nlet d = a <= b /// a > b')).toEqual(['1 -', '3 <=']);
		});

		it('strings, raw strings and chars are not code, also over several lines', () => {
			expect(sitios('let s = "a > \\" b" + t\nlet c = \'>\' >= k\nlet e = \'\\\'\' == q')).toEqual(['1 +', '2 >=', '3 ==']);
			expect(sitios('let m = """x > y\na + b\n""" + ok\nn - 1')).toEqual(['3 +', '4 -']);
			// A raw string has no escapes: its backslash is text, and the next quote ends it.
			expect(sitios('let s = r"a \\ > b" == t\nlet u = r"a \\" > b')).toEqual(['1 ==', '2 >']);
			expect(sitios('let s = r#"a "<" b\nc + "d" - e"# != t\nlet q = r##"x "# y > z"## * 2')).toEqual(['2 !=', '3 *']);
		});

		it('the ${…} holes of a string are code, nested strings and braces included', () => {
			expect(sitios('let s = "total ${a * b} > 0"')).toEqual(['1 *']);
			expect(sitios('let s = "x ${f("a > b", { c: d - 1 }) + 1} y > z" + w')).toEqual(['1 +', '1 +', '1 -']);
			expect(sitios('let s = """\n${a + b}\nc > d\n"""\nlet t = "$a + b"')).toEqual(['2 +']);
		});

		it('r# that opens no string is a raw name, which is code', () => {
			expect(sitios('let r#region = a + b')).toEqual(['1 +']);
		});
	});

	it('blood test is a known runner: --fail-fast goes after its words unless -x or --fail-fast is there', () => {
		expect(conCorteAlPrimerFallo('blood test')).toEqual({ comando: 'blood test --fail-fast', reconocido: true });
		expect(conCorteAlPrimerFallo('blood test tests/unit')).toEqual({ comando: 'blood test --fail-fast tests/unit', reconocido: true });
		expect(conCorteAlPrimerFallo('blood test -x').comando).toBe('blood test -x');
		expect(conCorteAlPrimerFallo('blood test --fail-fast').comando).toBe('blood test --fail-fast');
		expect(conCorteAlPrimerFallo('blood build && blood test').comando).toBe('blood build && blood test --fail-fast');
		expect(conCorteAlPrimerFallo('blood check').reconocido).toBe(false);
	});

	it('the test files of a .blood source are <stem>_tests.blood, which blood test takes as targets', () => {
		mkdirSync(join(proyecto, 'tests'), { recursive: true });
		mkdirSync(join(proyecto, 'src/money'), { recursive: true });
		for (const archivo of ['tests/calc_tests.blood', 'src/money/pago_tests.blood', 'tests/calc_test.blood', 'tests/otro_tests.blood']) writeFileSync(join(proyecto, archivo), '');
		expect(testsRelacionados(proyecto, 'src/calc.blood')).toEqual(['tests/calc_test.blood', 'tests/calc_tests.blood']);
		expect(testsRelacionados(proyecto, 'src/money/pago.blood')).toEqual(['src/money/pago_tests.blood']);
		expect(comandoRapido('blood test --fail-fast tests/unit', ['tests/calc_tests.blood'])).toBe('blood test --fail-fast tests/calc_tests.blood');
	});

	describe('a mutant of a .blood file that the compiler rejects (exit 2)', () => {
		/** The test command: exits with `codigo` when the source holds `texto`, 0 when it is the original, 1 otherwise. */
		function suite(archivo: string, original: string, reglas: [string, string][]): string {
			const casos = reglas.map(([texto, salida]) => `grep -qF '${texto}' ${archivo} && exit ${salida}`);
			writeFileSync(join(proyecto, 'suite.sh'), [`grep -qxF '${original}' ${archivo} && exit 0`, ...casos, 'exit 1', ''].join('\n'));
			return 'bash suite.sh';
		}
		const original = 'let r = a + b > c && d * e == f || g';

		beforeEach(() => {
			mkdirSync(join(proyecto, 'tmp'), { recursive: true });
		});

		it('is neither killed nor a survivor: out of the score, on its own line, not recorded, and it runs again', () => {
			writeFileSync(join(proyecto, 'src/calc.blood'), original);
			const comando = suite('src/calc.blood', original, [['a - b', '2'], ['b >= c', '0']]);

			const r = runMutate('src/calc.blood', '--test-command', comando);

			expect(r.stdout).toContain('Sitios identificados: 6\n');
			expect(r.stdout).toContain('Total mutantes:    6\n');
			expect(r.stdout).toContain('Muertos (killed):  4\n');
			expect(r.stdout).toContain('Vivos (survived):  1\n');
			expect(r.stdout).toContain('Rechazados por el compilador (exit 2): 1\n');
			expect(r.stdout).toContain('Score de mutación: 80%\n');
			expect(r.stdout).toContain("✗ src/calc.blood:1  comparación ('>' -> '>=')");
			expect(r.stdout).not.toContain("aritmética ('+' -> '-')");
			expect(r.codigo).toBe(1);
			expect(JSON.parse(readFileSync(join(proyecto, 'tmp/mutantes-muertos.json'), 'utf8'))).toHaveLength(4);
			expect(readFileSync(join(proyecto, 'src/calc.blood'), 'utf8')).toBe(original);

			const otra = runMutate('src/calc.blood', '--test-command', comando);
			expect(otra.stdout).toContain('Ya muertos en una corrida anterior: 4 (no se repiten)\n');
			expect(otra.stdout).toContain('Rechazados por el compilador (exit 2): 1\n');
			expect(otra.stdout).toContain('Score de mutación: 80%\n');
		});

		it.each([
			['src/calc.blood', '3'],
			['src/calc.ts', '2']
		])('in %s, exit %s kills as before', (archivo, codigo) => {
			writeFileSync(join(proyecto, archivo), original);
			const r = runMutate(archivo, '--test-command', suite(archivo, original, [['a - b', codigo], ['b >= c', '0']]));
			expect(r.stdout).toContain('Muertos (killed):  5\n');
			expect(r.stdout).toContain('Score de mutación: 83%\n');
			expect(r.stdout).not.toContain('Rechazados');
		});

		it('with every mutant rejected nothing survived, and there is no score to compute', () => {
			writeFileSync(join(proyecto, 'src/calc.blood'), 'let c = a + b');
			const r = runMutate('src/calc.blood', '--test-command', suite('src/calc.blood', 'let c = a + b', [['a - b', '2']]));
			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain('Vivos (survived):  0\n');
			expect(r.stdout).toContain('Rechazados por el compilador (exit 2): 1\n');
			expect(r.stdout).not.toContain('NaN');
			expect(r.stdout).not.toContain('100%');
		});

		it('a suite that exits 2 without mutants still has nothing to measure', () => {
			writeFileSync(join(proyecto, 'src/calc.blood'), 'let c = a + b');
			const r = runMutate('src/calc.blood', '--test-command', "bash -c 'exit 2'");
			expect(r.codigo).toBe(1);
			expect(r.stderr).toContain('bdd-pipeline mutate: la suite falla sin mutantes (exit 2): no hay nada que medir');
		});
	});
});
