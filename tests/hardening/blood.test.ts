// Hardening of the Blood pieces: sites the unit tests left alive under mutation, killed here with exact expectations
// and without the `blood` binary.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderPuenteDeEquivalenciaBlood } from '../../src/acceptance/blood.ts';
import { generate } from '../../src/acceptance/generator.ts';
import { generarMutantes } from '../../src/mutate.ts';
import { directorioTemporal } from '../apoyo.ts';

describe('the equivalence bridge', () => {
	function puente(modulo: string | undefined): string {
		const dir = directorioTemporal();
		mkdirSync(join(dir, 'gen'));
		writeFileSync(join(dir, 'package.blood'), 'Package {\n    name: "calc"\n}\n');
		const ruta = join(dir, 'equivalence_tests.blood');
		if (modulo !== undefined) writeFileSync(ruta, modulo);
		return renderPuenteDeEquivalenciaBlood(join(dir, 'gen'), ruta);
	}

	it('calls an is_equivalent that does not declare fails without ?, and also when the module has no such function or does not exist', () => {
		const llamada = 'calc.equivalence.is_equivalent(input.feature, input.candidates[i]) { found.push(i) }';
		expect(puente('namespace calc.equivalence\n\npub fn is_equivalent(f: F, c: C) -> bool { true }\n')).toContain(llamada);
		expect(puente('namespace calc.equivalence\n\npub fn otra() -> bool { true }\n')).toContain(llamada);
		expect(puente(undefined)).toContain(llamada);
	});

	it('calls an is_equivalent that declares fails with ?', () => {
		const modulo = 'namespace calc.equivalence\n\npub fn is_equivalent(f: F, c: C) -> bool fails { std.Malformed } { true }\n';
		expect(puente(modulo)).toContain('calc.equivalence.is_equivalent(input.feature, input.candidates[i])? { found.push(i) }');
	});
});

describe('generate', () => {
	function entrada(generatedSuffix: string, espacios?: { runtime: string; features: string; pasos: string; runFalla: boolean }): string {
		const dir = directorioTemporal();
		mkdirSync(join(dir, 'ir'));
		const ir = join(dir, 'ir/uno.json');
		writeFileSync(ir, JSON.stringify({ name: 'Uno', scenarios: [] }));
		const [archivo] = generate(ir, join(dir, 'out'), { featuresDir: 'features', generatedSuffix, espacios });
		return readFileSync(archivo, 'utf8');
	}
	const ESPACIOS = { runtime: 'c.rt', features: 'c.f', pasos: 'c.p', runFalla: false };

	it('writes the Blood entrypoint only for a Blood suffix with its namespaces', () => {
		expect(entrada('_acceptance_tests.blood', ESPACIOS)).toContain('namespace c.f.uno\n');
	});

	it('writes the TypeScript entrypoint for a Blood suffix without namespaces, and for another suffix even with them', () => {
		for (const texto of [entrada('_acceptance_tests.blood'), entrada('.acceptance.test.ts', ESPACIOS)]) {
			expect(texto).not.toContain('namespace');
			expect(texto).toContain("import { describe } from 'vitest'");
		}
	});
});

/** What the mutants of a Blood source touch: the text of each, with the line it is on. */
const tocados = (fuente: string): string[] => generarMutantes(fuente, 'blood').map((m) => `${m.linea}:${m.original}`);

describe('the code mask of a Blood source', () => {
	it.each([
		['a raw string whose content starts with the hash of its closing', 'let r = r#"#a * b"# + 1', ['1:+']],
		['a raw string with two hashes', 'let r = r##"##a * b"## + 1', ['1:+']],
		['a raw string with a quote and a hash inside', 'let r = r##"a "# - b"## + 1\nlet z = c * d', ['1:+', '2:*']],
		['a raw string and the code after it, on the next line too', 'let r = r#"a + b"# + 1\nlet y = 2 * 3', ['1:+', '2:*']],
		['an r that ends a name is not a raw string', 'let x = ar"a\\" * b" + 1', ['1:+']],
		['a hole that ends with a string', 'let s = "${"a"}" + 1\nlet y = 2 * 3', ['1:+', '2:*']],
		['a char', "let c = 'x' + 1\nlet y = 2 * 3", ['1:+', '2:*']],
		['a char that is a quote escaped', "let c = '\\'' + 1\nlet y = 2 * 3", ['1:+', '2:*']],
		['an unterminated char, which stops at the end of its line', "let c = 'x\nlet y = 2 * 3", ['2:*']],
		['an unterminated raw string, which runs to the end', 'let a = 1 + 2\nlet r = r#"a * b', ['1:+']],
		['a char of several characters is masked whole', "let c = 'a+b' - 1", ['1:-']],
		['the generics that end the last lines', 'let a = 1\nlet b = 2\nlet g: Vec<Option<u64>>', []]
	])('%s', (_, fuente, esperados) => {
		expect(tocados(fuente)).toEqual(esperados);
	});
});
