// The `blood` preset: what generate writes, and, against the real compiler, what the generated suite, the equivalence
// bridge and mutate do with it. The tests that run blood skip when it is not on the PATH: CI does not install it.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { declaracionesBlood, espaciosBlood, renderEntrypointBlood, textoBlood } from '../src/acceptance/blood.ts';
import { CLI, directorioTemporal, git } from './apoyo.ts';

const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');
const hayBlood = spawnSync('blood', ['--version']).status === 0;
const GENERADO = 'tests/acceptance/generated';
const ENTRADA = `${GENERADO}/suma_acceptance_tests.blood`;

const CALC = `namespace calc

pub fn sumar(a: u64, b: u64) -> u64 { a + b }
`;

const FEATURE = `Feature: Suma

  Background:
    Given una calculadora

  Scenario Outline: Sumar
    When yo sumo <a> y <b>
    Then el total es <total>

    Examples:
      | a | b | total |
      | 1 | 2 | 3     |
      | 2 | 2 | 4     |

  Scenario: Sin sumar
    Then el total es 0
`;

/** The steps of FEATURE: the search is not anchored (`sumo` is found in `yo sumo`), the values come as text. */
const PASOS = `namespace calc.acceptance.steps

pub struct World { pub listo: bool, pub total: u64 }

pub fn create_world() -> World { World { listo: false, total: 0 } }

pub fn patterns() -> Vec<str> { [r"^una calculadora$", r"sumo (\\S+) y (\\S+)", r"^el total es (\\S+)$"] }

pub fn run(pattern: str, mut w: World, values: [str]) -> bool fails { std.Malformed, std.Overflow } {
    match pattern {
        r"^una calculadora$" => {
            w.listo = true
            true
        }
        r"sumo (\\S+) y (\\S+)" => {
            w.total = calc.sumar(std.num.parse_u64(values[0])?, std.num.parse_u64(values[1])?)
            true
        }
        r"^el total es (\\S+)$" => {
            assert w.listo
            assert w.total == std.num.parse_u64(values[0])?
            true
        }
        _ => false
    }
}
`;

let proyecto: string;

function cli(args: string[], env: Record<string, string> = {}) {
	const entorno: NodeJS.ProcessEnv = { ...process.env, ...env };
	delete entorno.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, ...args], { cwd: proyecto, encoding: 'utf8', env: entorno });
	return { codigo: r.status, stdout: r.stdout, salida: `${r.stdout}${r.stderr}` };
}

function blood(args: string[], env: Record<string, string> = {}) {
	const r = spawnSync('blood', args, { cwd: proyecto, encoding: 'utf8', env: { ...process.env, ...env } });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

const leer = (ruta: string) => readFileSync(join(proyecto, ruta), 'utf8');
function escribir(ruta: string, texto: string): void {
	mkdirSync(dirname(join(proyecto, ruta)), { recursive: true });
	writeFileSync(join(proyecto, ruta), texto);
}

/** Every *.blood file of the project, relative to it. */
const archivosBlood = () =>
	readdirSync(proyecto, { recursive: true, encoding: 'utf8' })
		.filter((ruta) => ruta.endsWith('.blood') && !ruta.startsWith('.git'))
		.sort();

/** A Blood package `calc` initialized with the blood preset, its source and FEATURE with its steps. */
function proyectoBlood(destino: string, conRegex: boolean): void {
	proyecto = destino;
	escribir('package.blood', 'Package {\n    name: "calc"\n    version: "0.1.0"\n}\n');
	expect(cli(['init']).codigo).toBe(0);
	if (conRegex) expect(blood(['pkg', 'add', 'regex', '--test', '--offline']).codigo).toBe(0);
	escribir('src/calc.blood', CALC);
	escribir('features/suma.feature', FEATURE);
	escribir('tests/acceptance/steps_tests.blood', PASOS);
	const config = JSON.parse(leer('bdd-pipeline.config.json'));
	config.tools.apsBbEdn = APS;
	escribir('bdd-pipeline.config.json', JSON.stringify(config, null, '\t'));
}

describe('generate for Blood, without blood', () => {
	beforeEach(() => {
		proyecto = directorioTemporal();
	});

	it('a test name or a value carries ", \\, $ and { as text', () => {
		expect(textoBlood('a "b" c\\d $x ${y} {z}')).toBe('a \\"b\\" c\\\\d $$x $${y} {z}');
	});

	it('the namespaces come from the package and from the namespace the steps module declares', () => {
		escribir('package.blood', 'Package {\n    name: "mi-app.core"\n}\n');
		escribir('tests/acceptance/steps_tests.blood', '// pasos\nnamespace mi_app.pasos\n\npub fn run(p: str, mut w: W, v: [str]) -> bool needs { std.sys.Fs } { true }\n');
		expect(espaciosBlood(join(proyecto, 'tests/acceptance/generated'), join(proyecto, 'tests/acceptance/steps_tests.blood'))).toEqual({
			runtime: 'mi_app.core.acceptance_generated.runtime',
			features: 'mi_app.core.acceptance_generated.features',
			pasos: 'mi_app.pasos',
			runFalla: false
		});
	});

	it('without a steps module yet, its namespace is <package>.steps and its run may fail; outside a package the root is acceptance', () => {
		expect(espaciosBlood(join(proyecto, 'gen'), join(proyecto, 'no-existe.blood'))).toMatchObject({ runtime: 'acceptance.acceptance_generated.runtime', pasos: 'acceptance.steps', runFalla: true });
		escribir('package.blood', 'Package {\n    name: "9calc"\n}\n');
		expect(espaciosBlood(join(proyecto, 'gen'), join(proyecto, 'no-existe.blood')).pasos).toBe('_9calc.steps');
	});

	it.each([
		['-> bool fails { std.Malformed } {', true],
		['-> bool needs { std.sys.Fs } fails { E } {', true],
		['-> bool needs { std.sys.Fs } {', false],
		['-> bool {', false]
	])('a run declared %s fails: %s', (firma, falla) => {
		escribir('m.blood', `namespace a\n\npub fn run(p: str, mut w: W, v: [str]) ${firma}\n    true\n}\n`);
		expect(declaracionesBlood(join(proyecto, 'm.blood'), 'run')).toEqual({ espacio: 'a', falla });
	});

	it('one test per scenario and per Examples row, named by their numbers; run is called with ? only when it fails', () => {
		const feature = { name: 'F', scenarios: [{ name: 'Uno "x"', steps: [], examples: [] }, { name: 'Dos', steps: [], examples: [{ a: '1' }, { a: '2' }] }] };
		const espacios = { runtime: 'c.rt', features: 'c.f', pasos: 'c.p', runFalla: false };
		const texto = renderEntrypointBlood(feature, 'suma-doble', 'gen/ir/suma-doble.json', espacios);
		expect([...texto.matchAll(/^test "(.*)" \{$/gm)].map((m) => m[1])).toEqual(['1 Uno \\"x\\"', '2 Dos [example_1]', '2 Dos [example_2]']);
		expect(texto).toMatch(/^\/\/ Generado por bdd-pipeline generate\. No editar\.\nnamespace c\.f\.suma_doble\n/);
		expect(texto).toContain('let execution = c.rt.execution(c.rt.load_feature("gen/ir/suma-doble.json")?, 1, "Dos", 1)');
		expect(texto).toContain('if !c.p.run(call.pattern, mut world, call.values) { c.rt.unsupported(step.text) }');
		expect(renderEntrypointBlood(feature, 's', 'ir.json', { ...espacios, runFalla: true })).toContain('if !c.p.run(call.pattern, mut world, call.values)? {');
	});

	it.skipIf(!existsSync(APS))('writes the IR, the entrypoint and one full copy of the runtime, and leaves package.blood as it was', () => {
		proyectoBlood(proyecto, false);
		escribir('features/resta-doble.feature', FEATURE.replace('Feature: Suma', 'Feature: Resta'));
		const r = cli(['generate']);
		expect(r.salida).toBe(`acceptance: 2 features generados en ${GENERADO}\n`);
		expect(r.codigo).toBe(0);
		expect(readdirSync(join(proyecto, GENERADO)).sort()).toEqual(['ir', 'metadata', 'resta-doble_acceptance_tests.blood', 'runtime_tests.blood', 'suma_acceptance_tests.blood']);
		expect(leer(`${GENERADO}/resta-doble_acceptance_tests.blood`)).toContain('namespace calc.acceptance_generated.features.resta_doble\n');
		expect(leer(ENTRADA)).toContain('calc.acceptance.steps.run(call.pattern, mut world, call.values)?');
		const runtime = leer(`${GENERADO}/runtime_tests.blood`);
		expect(runtime).toMatch(/^\/\/ Generado por bdd-pipeline generate\. No editar\.\n/);
		expect(runtime).toContain('\nnamespace calc.acceptance_generated.runtime\n');
		expect(runtime).not.toContain(resolve('.'));
		expect(leer('package.blood')).toBe('Package {\n    name: "calc"\n    version: "0.1.0"\n}\n');
	});

	it.skipIf(!existsSync(APS))('the entrypoints follow the steps module: its namespace and its fails', () => {
		proyectoBlood(proyecto, false);
		cli(['generate']);
		escribir('tests/acceptance/steps_tests.blood', PASOS.replace('namespace calc.acceptance.steps', 'namespace calc.otros').replace(' fails { std.Malformed, std.Overflow }', ''));
		cli(['generate']);
		expect(leer(ENTRADA)).toContain('if !calc.otros.run(call.pattern, mut world, call.values) {');
	});
});

// The real compiler. Each test builds its project from one template: init, the regex package and the sources.
describe.skipIf(!hayBlood || !existsSync(APS))('the generated Blood suite under blood test', () => {
	let plantilla: string;

	beforeAll(() => {
		plantilla = join(directorioTemporal(), 'calc');
		proyectoBlood(plantilla, true);
	});

	beforeEach(() => {
		proyecto = join(directorioTemporal(), 'calc');
		cpSync(plantilla, proyecto, { recursive: true });
	});

	const generarYCorrer = (args: string[] = ['test', 'tests/acceptance'], env: Record<string, string> = {}) => {
		expect(cli(['generate']).codigo).toBe(0);
		return blood(args, env);
	};
	const conPasos = (viejo: string, nuevo: string) => escribir('tests/acceptance/steps_tests.blood', PASOS.replace(viejo, nuevo));

	it('runs each Examples row and each scenario, the Background first, with the row values in place of the placeholders', () => {
		const r = generarYCorrer();
		expect(r.salida).toContain('passed=3 failed=0');
		expect(r.codigo).toBe(0);
		const lista = blood(['test', ENTRADA, '--list']).salida;
		for (const nombre of ['1 Sumar [example_1]', '1 Sumar [example_2]', '2 Sin sumar']) expect(lista).toContain(`calc.acceptance_generated.features.suma.${nombre} `);
	});

	it('a step that fails, also in the Background, fails its test', () => {
		conPasos('w.listo = true', 'w.listo = false');
		const r = generarYCorrer();
		expect(r.salida).toContain('passed=0 failed=3');
		expect(r.codigo).toBe(1);
	});

	it('reads ACCEPTANCE_IR at run time, and a cached green verdict never hides the mutated IR', () => {
		expect(generarYCorrer(['test', ENTRADA]).codigo).toBe(0);
		const ir = JSON.parse(leer(`${GENERADO}/ir/suma.json`));
		ir.scenarios[0].examples[1].total = '5';
		escribir('mutado.json', JSON.stringify(ir));
		const r = blood(['test', ENTRADA], { ACCEPTANCE_IR: join(proyecto, 'mutado.json') });
		expect(r.salida).toContain('passed=2 failed=1');
		expect(r.codigo).toBe(1);
		ir.scenarios[0].examples[1].total = '4';
		escribir('mutado.json', JSON.stringify(ir));
		expect(blood(['test', ENTRADA], { ACCEPTANCE_IR: join(proyecto, 'mutado.json') }).codigo).toBe(0);
	});

	it('the generated runtime and entrypoint pass blood lint', () => {
		expect(cli(['generate']).codigo).toBe(0);
		for (const archivo of [`${GENERADO}/runtime_tests.blood`, ENTRADA]) {
			const r = blood(['lint', archivo]);
			expect(r.salida).not.toMatch(/warning|error/);
			expect(r.codigo).toBe(0);
		}
	});

	it('a scenario missing from the IR fails asking to regenerate the entrypoints', () => {
		expect(cli(['generate']).codigo).toBe(0);
		const ir = JSON.parse(leer(`${GENERADO}/ir/suma.json`));
		ir.scenarios[1].name = 'Otro';
		escribir(`${GENERADO}/ir/suma.json`, JSON.stringify(ir));
		const r = blood(['test', ENTRADA]);
		expect(r.salida).toContain('El IR no tiene el escenario 1 "Sin sumar"; regenerar los entrypoints.');
		expect(r.salida).toContain('passed=2 failed=1');
	});

	it.each([
		['no pattern matches', 'r"^una calculadora$", ', '', 'Paso no soportado: "una calculadora"'],
		['two patterns match', 'r"^una calculadora$", ', 'r"^una calculadora$", r"calculadora", ', 'Paso ambiguo (2 handlers): "una calculadora"'],
		['run does not handle a listed pattern', 'r"^una calculadora$" => {', 'r"^otra$" => {', 'Paso no soportado: "una calculadora"'],
		['a pattern is not a regular expression', 'r"^una calculadora$", ', 'r"^una calculadora$", r"(abierto", ', 'El patrón "(abierto" del módulo de pasos no es una expresión regular válida']
	])('when %s the step fails and says so', (_caso, viejo, nuevo, mensaje) => {
		conPasos(viejo, nuevo);
		const r = generarYCorrer(['test', ENTRADA]);
		expect(r.salida).toContain(mensaje);
		expect(r.codigo).toBe(1);
	});

	it('a placeholder the row lacks fails the step', () => {
		escribir('features/suma.feature', FEATURE.replace('Then el total es <total>', 'Then el total es <otro>'));
		const r = generarYCorrer(['test', ENTRADA]);
		expect(r.salida).toContain('Falta el valor de <otro> en el ejemplo');
		expect(r.codigo).toBe(1);
	});

	it('a group that did not take part arrives as ""; run may need files and fail with any error', () => {
		escribir('features/suma.feature', FEATURE.replace('    Then el total es 0\n', '    Then el total es 0\n    And el archivo datos.txt dice hola\n'));
		const archivo = 'r"^el archivo (\\S+) dice (\\S+)( y nada más)?$"';
		const brazo = [`        ${archivo} => {`, '            assert std.sys.Fs.read_text(values[0])?.trim() == values[1]', '            assert values[2] == ""', '            true', '        }', '        _ => false'];
		escribir(
			'tests/acceptance/steps_tests.blood',
			PASOS.replace('r"^el total es (\\S+)$"] }', `r"^el total es (\\S+)$", ${archivo}] }`)
				.replace('-> bool fails { std.Malformed, std.Overflow }', '-> bool needs { std.sys.Fs } fails { std.Malformed, std.Overflow, std.sys.IoError }')
				.replace('        _ => false', brazo.join('\n'))
		);
		const sinArchivo = generarYCorrer(['test', ENTRADA]);
		expect(sinArchivo.salida).toContain('passed=2 failed=1');
		expect(sinArchivo.salida).toContain('std.sys.IoError');
		escribir('datos.txt', 'hola\n');
		expect(blood(['test', ENTRADA]).codigo).toBe(0);
	});

	it('a run without fails is called without ?, and a step that does not hold still fails', () => {
		conPasos(' fails { std.Malformed, std.Overflow }', '');
		escribir('tests/acceptance/steps_tests.blood', leer('tests/acceptance/steps_tests.blood').replaceAll('std.num.parse_u64(values[0])?', '(std.num.parse_u64(values[0]) ?? 0)').replace('std.num.parse_u64(values[1])?', '(std.num.parse_u64(values[1]) ?? 0)'));
		expect(generarYCorrer(['test', ENTRADA]).codigo).toBe(0);
		escribir('features/suma.feature', FEATURE.replace('| 2 | 2 | 4     |', '| 2 | 2 | 5     |'));
		expect(generarYCorrer(['test', ENTRADA]).salida).toContain('passed=2 failed=1');
	});

	it('a scenario name with ", \\, $ or { and a feature file with dashes give tests that compile and carry the name', () => {
		const nombre = 'Sumar "dos" \\ $x ${y} {z}';
		rmSync(join(proyecto, 'features/suma.feature'));
		escribir('features/suma-rara.feature', FEATURE.replace('Scenario: Sin sumar', `Scenario: ${nombre}`));
		expect(cli(['generate']).codigo).toBe(0);
		const r = blood(['test', `${GENERADO}/suma-rara_acceptance_tests.blood`, '--show-output']);
		expect(r.codigo).toBe(0);
		expect(blood(['test', `${GENERADO}/suma-rara_acceptance_tests.blood`, '--list']).salida).toContain(`calc.acceptance_generated.features.suma_rara.2 ${nombre} `);
	});

	it('without the regex package the generated suite does not compile: exit 2', () => {
		escribir('package.blood', 'Package {\n    name: "calc"\n    version: "0.1.0"\n}\n');
		rmSync(join(proyecto, 'package.lock'));
		const r = generarYCorrer(['test', ENTRADA]);
		expect(r.salida).toMatch(/regex\.\S+ is not bound/);
		expect(r.codigo).toBe(2);
	});

	describe('acceptance-mutate', () => {
		const EQUIVALENCIAS = `namespace calc.acceptance.equivalence

pub fn is_equivalent(feature: calc.acceptance_generated.runtime.Feature, candidate: calc.acceptance_generated.runtime.Candidate) -> bool {
    candidate.key == "a" && feature.scenarios.len() > candidate.scenario
}
`;
		beforeEach(() => escribir('tests/acceptance/equivalence_tests.blood', EQUIVALENCIAS));

		it('the .blood equivalence module answers through the bridge, the steps kill the rest, and no bridge is left', () => {
			const r = cli(['acceptance-mutate', 'suma.feature', '--level', 'full', '--workers', '2']);
			expect(r.salida).toMatch(/equivalente omitida: \$\.scenarios\[0\]\.examples\[0\]\.a: 1 -> /);
			expect(r.salida).toMatch(/equivalentes_omitidas=[1-9]/);
			expect(r.salida).toMatch(/total=[1-9]\d* killed=[1-9]\d* survived=0 errors=0/);
			expect(r.codigo).toBe(0);
			expect(archivosBlood()).toEqual(['package.blood', 'src/calc.blood', 'tests/acceptance/equivalence_tests.blood', `${GENERADO}/runtime_tests.blood`, ENTRADA, 'tests/acceptance/steps_tests.blood'].sort());
		});

		it('an is_equivalent that fails is an infrastructure error of the run', () => {
			escribir('tests/acceptance/equivalence_tests.blood', EQUIVALENCIAS.replace('-> bool {', '-> bool fails { std.Malformed } {\n    fail std.Malformed { at: 0 }'));
			const r = cli(['acceptance-mutate', 'suma.feature', '--level', 'full']);
			expect(r.salida).toContain('el filtro de equivalentes falló');
			expect(r.codigo).toBe(1);
			expect(existsSync(join(proyecto, `${GENERADO}/equivalence_bridge_tests.blood`))).toBe(false);
		});
	});

	it.each([['1'], ['2']])('mutate with %s workers: a cached verdict never hides a mutated source', (workers) => {
		expect(cli(['generate']).codigo).toBe(0);
		// --workers copies the project from git.
		git(proyecto, 'init', '-q');
		git(proyecto, 'add', '-A');
		git(proyecto, 'commit', '-q', '-m', 'calc');
		expect(blood(['test', 'tests/acceptance']).codigo).toBe(0);
		const r = cli(['mutate', 'src/calc.blood', '--test-command', 'blood test tests/acceptance', '--workers', workers]);
		expect(r.stdout).toContain("Comando de test: blood test --fail-fast tests/acceptance\n");
		expect(r.stdout).toContain('Muertos (killed):  1\n');
		expect(r.codigo).toBe(0);
		expect(leer('src/calc.blood')).toBe(CALC);
		expect(blood(['test', 'tests/acceptance']).codigo).toBe(0);
	});
});
