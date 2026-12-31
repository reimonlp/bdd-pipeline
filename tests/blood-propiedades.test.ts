// Properties of the Blood pieces that need no `blood` binary: tables of inputs, each checked against a rule.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { espaciosBlood, textoBlood } from '../src/acceptance/blood.ts';
import { aplicarMutante, generarMutantes } from '../src/mutate.ts';
import { directorioTemporal } from './apoyo.ts';

/** The inverse of `textoBlood`, as Blood reads the contents of a string. */
function leerTexto(escrito: string): string {
	const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
	return escrito.replace(/\\(.)|\$\$/g, (_, c: string | undefined) => (c === undefined ? '$' : (escapes[c] ?? c)));
}

const TEXTOS = ['', 'plain', 'a "b" c', 'back\\slash', '$x ${y} $$', 'línea\nnueva\r\n\ttab', '\\"', '\\n literal', '"""', '$"\\$'];

describe('textoBlood', () => {
	it.each(TEXTOS)('round-trips %j', (texto) => {
		expect(leerTexto(textoBlood(texto))).toBe(texto);
	});

	it.each(TEXTOS)('leaves no raw control character, quote or lone dollar in %j', (texto) => {
		const escrito = textoBlood(texto);
		expect(escrito).not.toMatch(/[\n\r\t]/);
		expect(escrito.replace(/\\./g, '').replace(/\$\$/g, '')).not.toMatch(/["$]/);
	});
});

describe('the namespaces of a Blood package', () => {
	it.each(['tareas', 'mi-paquete', '9lives', 'a.b-c.d e', 'ñandú', '-', 'x.1y'])('are valid segments for the package %s', (nombre) => {
		const dir = directorioTemporal();
		mkdirSync(join(dir, 'gen'), { recursive: true });
		writeFileSync(join(dir, 'package.blood'), `Package {\n    name: "${nombre}"\n}\n`);
		const { runtime, features, pasos } = espaciosBlood(join(dir, 'gen'), join(dir, 'no-existe.blood'));
		for (const espacio of [runtime, features, pasos]) {
			for (const segmento of espacio.split('.')) expect(segmento).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
		}
	});
});

const FUENTES = [
	'fn f(a: u64, b: u64) -> bool { a > b && a != b }',
	'// a > b && c == d\nlet x = a + b // y - z',
	'let s = "a > b && c" + t',
	'let s = """\na > b\n"""\nlet y = a == b',
	'let r = r#"a "> b"# + 1',
	"let c = '>'\nlet d = a < b",
	'let s = "n = ${a > b} done"\nlet z = a >= b',
	'let m = x ?? y\nlet r = 0..n\nlet g: Vec<Option<u64>> = h => a - b',
	'fn g(x: Result<u64, str>) -> Option<u64> => x.ok()'
];

/** Where the mutant starts in the source. */
const inicioDe = (fuente: string, { linea, col }: { linea: number; col: number }): number =>
	fuente.split('\n').slice(0, linea - 1).reduce((n, l) => n + l.length + 1, 0) + col;

describe('mutating a Blood source', () => {
	it.each(FUENTES)('only changes the span of each mutant in %j', (fuente) => {
		for (const m of generarMutantes(fuente, 'blood')) {
			const inicio = inicioDe(fuente, m);
			const mutado = aplicarMutante(fuente, m);
			expect(fuente.slice(inicio, inicio + m.original.length)).toBe(m.original);
			expect(mutado.slice(0, inicio)).toBe(fuente.slice(0, inicio));
			expect(mutado.slice(inicio)).toBe(m.reemplazo + fuente.slice(inicio + m.original.length));
		}
	});

	it.each(FUENTES)('never mutates a comment, a string, a char, ->, =>, ?? or .. in %j', (fuente) => {
		const sinTexto = fuente
			.replace(/\/\/.*$/gm, (s) => ' '.repeat(s.length))
			.replace(/"""[\s\S]*?"""|r#"[\s\S]*?"#|"[^"\n]*"|'[^'\n]*'/g, (s) => {
				// The `${…}` holes of a string are code.
				const huecos = [...s.matchAll(/\$\{[^}]*\}/g)];
				const blanco = s.replace(/[^\n]/g, ' ');
				return huecos.reduce((t, { 0: h, index }) => t.slice(0, index + 2) + h.slice(2) + t.slice(index + h.length), blanco);
			});
		for (const m of generarMutantes(fuente, 'blood')) {
			expect(['->', '=>', '??', '..']).not.toContain(m.original);
			expect(m.etiqueta).not.toBe('retorno');
			const inicio = inicioDe(fuente, m);
			expect(sinTexto.slice(inicio, inicio + m.original.length)).toBe(m.original);
		}
	});

	it('finds no mutant in a source that is all comments and strings', () => {
		expect(generarMutantes('// a > b\nlet s = "a == b && c"\nlet t = r"x < y"', 'blood')).toEqual([]);
	});
});
