// The `python` preset end to end: generated pytest entrypoints, Gherkin mutation with a Python
// equivalence module, and code mutation that reads Python.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { aplicarMutante, generarMutantes } from '../src/mutate.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig } from './apoyo.ts';
import { FEATURE } from './proyecto-de-aceptacion.ts';

const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');
const hayPytest = spawnSync('pytest', ['--version']).status === 0;
const WORKER = resolve('src/acceptance-runner-worker.ts');

const SALUDO = `def saludar(nombre):
    return " ".join(p for p in ["Hola", nombre] if p)
`;

const PASOS = `import re

from saludo import saludar

from .mundo import Mundo


def create_world():
    return Mundo()


def preparar(world):
    world.listo = True


def nombrar(world, nombre):
    world.nombre = nombre


def comprobar(world, saludo):
    esperado = saludar(world.nombre) if world.listo else ""
    assert saludo == esperado


steps = [
    (r"^un saludador$", preparar),
    (re.compile(r"^el nombre (.+)$"), nombrar),
    (r"^el saludo es (.+)$", comprobar),
]
`;

const MUNDO = `class Mundo:
    listo = False
    nombre = ""
`;

const EQUIVALENCIAS = `def is_equivalent(feature, candidate):
    original = feature["scenarios"][candidate["scenario"]]["examples"][candidate["example"]][candidate["key"]]
    return original.lower() == candidate["mutated"].lower()
`;

let proyecto: string;

function cli(args: string[], env: Record<string, string> = {}) {
	const entorno: NodeJS.ProcessEnv = { ...process.env, ...env };
	delete entorno.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, ...args], { cwd: proyecto, encoding: 'utf8', env: entorno });
	return { codigo: r.status, stdout: r.stdout, salida: `${r.stdout}${r.stderr}` };
}

function pytest(args: string[] = [], env: Record<string, string> = {}) {
	const r = spawnSync('pytest', args, { cwd: proyecto, encoding: 'utf8', env: { ...process.env, ...env } });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

const leer = (ruta: string) => readFileSync(join(proyecto, ruta), 'utf8');
const escribir = (ruta: string, texto: string) => writeFileSync(join(proyecto, ruta), texto);
const GENERADO = 'tests/acceptance/generated';

beforeEach(() => {
	proyecto = directorioTemporal();
});

function proyectoPython() {
	expect(cli(['init', '--preset', 'python']).codigo).toBe(0);
	mkdirSync(join(proyecto, 'tests/acceptance/steps'), { recursive: true });
	escribir('saludo.py', SALUDO);
	escribir('features/saludo.feature', FEATURE);
	escribir('tests/acceptance/steps/__init__.py', PASOS);
	escribir('tests/acceptance/steps/mundo.py', MUNDO);
	escribir('tests/acceptance/equivalence.py', EQUIVALENCIAS);
}

describe.skipIf(!existsSync(APS) || !hayPytest)('python acceptance', () => {
	beforeEach(proyectoPython);

	it('generate writes a pytest entrypoint and a Python runtime that pass with the Background and the Examples', () => {
		const r = cli(['generate']);
		expect(r.stdout).toBe(`acceptance: 1 features generados en ${GENERADO}\n`);
		expect(r.codigo).toBe(0);
		expect(existsSync(join(proyecto, GENERADO, 'runtime.ts'))).toBe(false);
		expect(leer(`${GENERADO}/saludo_acceptance_test.py`)).toMatch(/^# Generado por bdd-pipeline generate\. No editar\.\n/);
		const t = pytest(['-v']);
		expect(t.salida).toContain('test_1_saludar[example_1] PASSED');
		expect(t.salida).toContain('test_1_saludar[example_2] PASSED');
		expect(t.salida).toContain('test_2_sin_nombre[example_1] PASSED');
		expect(t.salida).toContain('3 passed');
		expect(t.codigo).toBe(0);
	});

	it('writes the metadata of the Python entrypoint', () => {
		cli(['generate']);
		expect(JSON.parse(leer(`${GENERADO}/metadata/features-saludo-feature.json`))).toMatchObject({
			feature_path: 'features/saludo.feature',
			implementation_hash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
			generated_files: [`${GENERADO}/saludo_acceptance_test.py`]
		});
	});

	it('ACCEPTANCE_IR replaces the IR without regenerating', () => {
		cli(['generate']);
		const ir = JSON.parse(leer(`${GENERADO}/ir/saludo.json`));
		ir.scenarios[0].examples[1].saludo = 'Chau Luis';
		escribir('mutado.json', JSON.stringify(ir));
		const r = pytest([], { ACCEPTANCE_IR: join(proyecto, 'mutado.json') });
		expect(r.salida).toContain('1 failed, 2 passed');
		expect(r.codigo).toBe(1);
	});

	it.each([
		['no handler', '(r"^un saludador$", preparar)', '(r"^otro$", preparar)', 'Paso no soportado: "un saludador"'],
		['two handlers', 'steps = [', 'steps = [\n    (r"saludador", preparar),', 'Paso ambiguo (2 handlers): "un saludador"']
	])('a step with %s fails and names the step', (_caso, viejo, nuevo, mensaje) => {
		escribir('tests/acceptance/steps/__init__.py', PASOS.replace(viejo, nuevo));
		cli(['generate']);
		const r = pytest();
		expect(r.salida).toContain(mensaje);
		expect(r.codigo).toBe(1);
	});

	it('a scenario renamed in the IR fails and asks to regenerate', () => {
		cli(['generate']);
		const ir = JSON.parse(leer(`${GENERADO}/ir/saludo.json`));
		ir.scenarios[1].name = 'Otro';
		escribir(`${GENERADO}/ir/saludo.json`, JSON.stringify(ir));
		const r = pytest();
		expect(r.salida).toContain('El IR no tiene el escenario 1 "Sin nombre"; regenerar los entrypoints.');
		expect(r.salida).toContain('1 failed, 2 passed');
	});

	it('acceptance-mutate runs only the mutated feature and reads the Python equivalence module', () => {
		// The other feature fails against any IR but its own: it must not run, or it would kill every mutant.
		escribir('features/otro.feature', FEATURE.replace('Feature: Saludo', 'Feature: Otro').replace('Scenario: Sin nombre', 'Scenario: Otro final'));
		// A handler that checks nothing leaves every mutant alive.
		escribir('tests/acceptance/steps/__init__.py', PASOS.replace('assert saludo == esperado', 'pass'));
		const r = cli(['acceptance-mutate', 'saludo.feature', '--level', 'full']);
		// is_equivalent drops the three mutants that only change case; the other one survives.
		expect(r.salida).toContain('equivalentes_omitidas=3');
		expect(r.salida).toContain('total=1 killed=0 survived=1 errors=0');
		expect(r.codigo).not.toBe(0);
	});

	it('acceptance-mutate kills the mutants the steps check', () => {
		const r = cli(['acceptance-mutate', 'saludo.feature', '--level', 'full']);
		expect(r.salida).toContain('total=1 killed=1 survived=0 errors=0');
		expect(r.codigo).toBe(0);
	});

	it('acceptance-mutate skips the mutants the Python module calls equivalent', () => {
		escribir('tests/acceptance/equivalence.py', 'def is_equivalent(feature, candidate):\n    return True\n');
		const r = cli(['acceptance-mutate', 'saludo.feature', '--level', 'full']);
		expect(r.salida).toMatch(/equivalentes_omitidas=[1-9]/);
		expect(r.codigo).toBe(0);
	});

	it('an equivalence module without is_equivalent fails and says so', () => {
		escribir('tests/acceptance/equivalence.py', '');
		const r = cli(['acceptance-mutate', 'saludo.feature', '--level', 'full']);
		expect(r.salida).toContain('is_equivalent');
		expect(r.codigo).not.toBe(0);
	});

	it.each([
		['a failing test', 'import re', 'import re', 'test_failure'],
		['a suite that fails without the mutant too', 'assert saludo == esperado', 'assert False', 'infrastructure_error'],
		['a passing test', 'assert saludo == esperado', 'pass', 'test_success'],
		['a steps module that does not load', 'import re', 'import modulo_que_no_existe', 'infrastructure_error']
	])('the mutation runner reports %s', (_caso, viejo, nuevo, outcome) => {
		cli(['generate']);
		escribir('tests/acceptance/steps/__init__.py', PASOS.replace(viejo, nuevo));
		escribir('mutado.json', leer(`${GENERADO}/ir/saludo.json`).replace('Hola Ana', 'Chau Ana'));
		const job = { id: 'm1', feature_json: 'mutado.json', generated_dir: GENERADO };
		const r = spawnSync(process.execPath, [WORKER], {
			cwd: proyecto,
			encoding: 'utf8',
			input: `${JSON.stringify(job)}\n`,
			env: { ...process.env, ACCEPTANCE_FEATURE: 'saludo', BDD_PIPELINE_CONFIG: join(proyecto, 'bdd-pipeline.config.json') }
		});
		expect(JSON.parse(r.stdout)).toMatchObject({ id: 'm1', outcome });
	});
});

describe('mutate on Python', () => {
	const mutar = (codigo: string) => generarMutantes(codigo, 'python').map((m) => aplicarMutante(codigo, m));

	it.each([
		['a and b', ['a or b']],
		['a or b', ['a and b']],
		['x = True', ['x = False']],
		['x = not a', ['x = a']],
		['a is not b', ['a is b']],
		['a not in b', ['a in b']],
		['a <= b', ['a < b']],
		['a == b', ['a != b']],
		['a + 1', ['a - 1']],
		['a * b', ['a / b']],
		['    return x', ['    return None']]
	])('%s', (codigo, esperados) => {
		expect(mutar(codigo)).toEqual(esperados);
	});

	it.each([
		['a comment', 'x = 1  # a + b and c'],
		['a comment on a line of its own', 'x = 1\n# a + b'],
		['a string', `x = "a + b and 'c' == d"`],
		['a docstring', '"""\na + b\nTrue and not c\n"""'],
		['a string after an escaped quote', "x = 'it\\'s a + b'"],
		['a raw triple quoted string', "x = r'''a \"\"\" + b\nc < d'''"],
		['the arrow of an annotation', 'def f(a) -> int:'],
		['star parameters', 'def f(a, *, b, *args, **kwargs):'],
		['star arguments', 'f(*a, **b)'],
		['a star at the start of a line', 'f(\n    *a,\n)'],
		['a star import', 'from a import *'],
		['floor division and power', 'a // b ** c'],
		['names that contain operators', 'android = notable.order'],
		['a return that goes on in the next line', 'return f(\n    a,\n)'],
		['a return of a string in several lines', 'return """a\nb"""'],
		['a return cut by a backslash', 'return a \\\n    if b else c'],
		['a return of None', 'return None']
	])('leaves %s alone', (_caso, codigo) => {
		expect(mutar(codigo)).toEqual([]);
	});

	it('code after a docstring is code again', () => {
		expect(mutar('"""doc"""\na + b')).toEqual(['"""doc"""\na - b']);
	});

	// pipx writes `-E` in the scripts it installs, and with it Python ignores every PYTHON* variable.
	it.skipIf(!hayPytest).each([
		['pytest', 'pytest'],
		['a pytest that ignores the environment', 'bash sin-entorno.sh']
	])('runs the suite on each mutant even when a compiled copy of another version looks fresh: %s', (_, testCommand) => {
		escribir('suma.py', 'def suma(a, b):\n    return a + b\n');
		escribir('test_suma.py', 'from suma import suma\n\n\ndef test_suma():\n    assert suma(2, 1) == 3\n');
		// pyc files are matched by size and mtime in seconds: one dated in the second of every mutant is the worst case.
		escribir(
			'conftest.py',
			'import os\nimport sys\n\nos.utime("suma.py", (1_000_000_000, 1_000_000_000))\nopen("sin-entorno.sh", "w").write(f"exec \'{sys.executable}\' -E -m pytest\\n")\n'
		);
		expect(pytest().codigo).toBe(0);
		escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo({ gate: { vars: { testCommand } } }));
		expect(Math.round(statSync(join(proyecto, 'suma.py')).mtimeMs / 1000)).toBe(1_000_000_000);
		const r = cli(['mutate', 'suma.py', '--fresh']);
		expect(r.salida).toMatch(/killed\):\s+2\n/);
		expect(r.codigo).toBe(0);
		expect(leer('suma.py')).toBe('def suma(a, b):\n    return a + b\n');
		// No mutant stays compiled behind the restored file.
		expect(readdirSync(join(proyecto, '__pycache__')).filter((f) => f.startsWith('suma.'))).toEqual([]);
		utimesSync(join(proyecto, 'suma.py'), new Date(), new Date());
	});

	it('deletes the compiled copies of the mutated file and no other', () => {
		escribir('suma.py', 'def suma(a, b):\n    return a + b\n');
		mkdirSync(join(proyecto, '__pycache__'));
		for (const compilado of ['suma.cpython-314.pyc', 'suma_doble.cpython-314.pyc', 'otro.cpython-314.pyc']) escribir(join('__pycache__', compilado), '');

		cli(['mutate', 'suma.py', '--test-command', 'true']);

		expect(readdirSync(join(proyecto, '__pycache__')).sort()).toEqual(['otro.cpython-314.pyc', 'suma_doble.cpython-314.pyc']);
	});

	it.skipIf(!hayPytest)('measures and restores the file even when its compiled copy cannot be deleted', () => {
		escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo({ gate: { vars: { testCommand: 'pytest' } } }));
		mkdirSync(join(proyecto, 'tmp'));
		escribir('suma.py', 'def suma(a, b):\n    return a + b\n');
		escribir('test_suma.py', 'from suma import suma\n\n\ndef test_suma():\n    assert suma(2, 1) == 3\n');
		expect(pytest().codigo).toBe(0);
		// A cache that belongs to someone else, such as the root of a container.
		chmodSync(join(proyecto, '__pycache__'), 0o555);
		try {
			const r = cli(['mutate', 'suma.py', '--fresh']);
			expect(r.salida).toMatch(/killed\):\s+2\n/);
			expect(r.codigo).toBe(0);
			expect(leer('suma.py')).toBe('def suma(a, b):\n    return a + b\n');
			// Without this record the next run does not take the file for one left mutated, and keeps its edits.
			expect(existsSync(join(proyecto, 'tmp/mutando.json'))).toBe(false);
		} finally {
			chmodSync(join(proyecto, '__pycache__'), 0o755);
		}
	});

	it.skipIf(!hayPytest)('a compiled copy that cannot be deleted never passes for a mutant written in the same second', () => {
		escribir('suma.py', 'def suma(a, b):\n    return a + b\n');
		escribir('test_suma.py', 'from suma import suma\n\n\ndef test_suma():\n    assert suma(2, 1) == 3\n');
		escribir('conftest.py', `import sys\n\nopen("correr.sh", "w").write(f"'{sys.executable}' fechar.py && exec '{sys.executable}' -E -m pytest\\n")\n`);
		// The worst case, on every run: the compiled original says that its source is from the second the file was last written.
		escribir(
			'fechar.py',
			`import glob\nimport os\nimport struct\n\nfor ruta in glob.glob("__pycache__/suma.*.pyc"):\n    with open(ruta, "r+b") as f:\n        f.seek(8)\n        f.write(struct.pack("<I", int(os.stat("suma.py").st_ctime)))\n`
		);
		expect(pytest().codigo).toBe(0);
		expect(readdirSync(join(proyecto, '__pycache__')).filter((f) => f.startsWith('suma.'))).toHaveLength(1);
		chmodSync(join(proyecto, '__pycache__'), 0o555);
		try {
			const r = cli(['mutate', 'suma.py', '--fresh', '--test-command', 'bash correr.sh']);
			expect(r.salida).toMatch(/killed\):\s+2\n/);
			expect(leer('suma.py')).toBe('def suma(a, b):\n    return a + b\n');
		} finally {
			chmodSync(join(proyecto, '__pycache__'), 0o755);
		}
	});
});
