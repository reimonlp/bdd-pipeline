import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git } from './apoyo.ts';
import { ejecutarPaso } from '../src/acceptance/dispatch.ts';
import { generate } from '../src/acceptance/generator.ts';
import { renderEntradaRuntime } from '../src/acceptance/mutation-runtime.ts';
import { crearRuntime } from '../src/acceptance/runtime.ts';
import { proyectoDeAceptacion } from './proyecto-de-aceptacion.ts';

const FILTRO = resolve('clj/mutation-filter.clj');
const WORKER = resolve('src/acceptance-runner-worker.ts');
const SHIM = resolve('src/acceptance/mutation-equivalence.ts');
const RUNTIME = resolve('src/acceptance/runtime.ts');
const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');

let raiz: string;
let proyecto: string;
let config: string;

/** A fake command that logs its argv (one per line) and the env vars named in `variables`, and exits with `codigo`. */
function falso(nombre: string, codigo = 0, variables: string[] = []): void {
	const ruta = join(raiz, 'bin', nombre);
	const vars = variables.map((v) => `echo "${v}=$${v}" >> "${raiz}/${nombre}.log"`).join('\n');
	writeFileSync(ruta, `#!/bin/bash\nprintf '%s\\n' "$@" >> "${raiz}/${nombre}.log"\n${vars}\nexit ${codigo}\n`);
	chmodSync(ruta, 0o755);
}

function correr(args: string[]) {
	const r = spawnSync(process.execPath, [CLI, 'acceptance-mutate', ...args], {
		cwd: proyecto,
		encoding: 'utf8',
		env: { ...process.env, HOME: raiz, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config }
	});
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

const registro = (nombre: string) => (existsSync(join(raiz, `${nombre}.log`)) ? readFileSync(join(raiz, `${nombre}.log`), 'utf8').trim().split('\n') : []);

beforeEach(() => {
	raiz = directorioTemporal();
	proyecto = join(raiz, 'proyecto');
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(proyecto);
	config = escribirConfig(join(raiz, 'config.json'), configEjemplo());
	falso('npm');
	falso('npx');
	falso('bb', 0, ['ACCEPTANCE_FEATURE', 'BDD_PIPELINE_CONFIG']);
});

describe('acceptance-mutate', () => {
	it('sin feature es un error de uso con el comando de la config', () => {
		const r = correr([]);
		expect(r.codigo).toBe(2);
		expect(r.salida).toBe('uso: npm run acceptance:mutate -- <feature> [--level hard|soft|full | --survivors] [--workers n]\n');
	});

	it('un feature sin ninguna fila de Examples no tiene qué mutar: falla sin generar ni correr el mutador', () => {
		mkdirSync(join(proyecto, 'features'));
		writeFileSync(
			join(proyecto, 'features/sin-ejemplos.feature'),
			'Feature: sin-ejemplos\n\n  Scenario: uno\n    Given a "1"\n\n  Scenario Outline: dos\n    Given a "<x>"\n\n    Examples:\n      | x |\n'
		);
		const r = correr(['sin-ejemplos.feature', '--level', 'soft']);
		expect(r.codigo).toBe(1);
		expect(r.salida).toBe(
			'bdd-pipeline: features/sin-ejemplos.feature no tiene valores que mutar: la mutación del Gherkin solo cambia las celdas de las tablas Examples. Escribí los valores de sus escenarios en un Scenario Outline con Examples.\n'
		);
		expect(registro('npm')).toEqual([]);
		expect(registro('bb')).toEqual([]);
	});

	it('un feature con una fila de Examples se muta', () => {
		mkdirSync(join(proyecto, 'features'));
		writeFileSync(
			join(proyecto, 'features/con-ejemplos.feature'),
			'Feature: con-ejemplos\n\n  Scenario Outline: uno\n    Given a "<x>"\n\n    Examples:\n      | x |\n      # una fila\n      | 1 |\n'
		);
		expect(correr(['con-ejemplos.feature', '--level', 'soft']).codigo).toBe(0);
		expect(registro('bb')).toContain('features/con-ejemplos.feature');
	});

	it('genera, empaqueta el filtro del proyecto y corre gherkin-mutator con el filtro y el worker de bdd-pipeline', () => {
		expect(correr(['una.feature', '--level', 'soft']).codigo).toBe(0);
		expect(registro('npm')).toEqual(['run', '--silent', 'acceptance:generate']);
		expect(registro('npx')).toEqual([
			'esbuild', 'tmp/mutation-equivalence-entry.ts', '--bundle', '--platform=node', '--format=esm', '--log-level=warning',
			expect.stringMatching(/^--outfile=tmp\/mutation-equivalence\.mjs\.\d+\.mjs$/)
		]);
		expect(registro('bb')).toEqual([
			'--config', join(raiz, 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn'),
			'-f', FILTRO,
			'--feature', 'features/una.feature',
			'--work-dir', 'tmp/acceptance-mutation/una',
			'--generated-dir', 'acceptance/generated',
			'--runner-worker', `node ${WORKER}`,
			'--workers', '4',
			'--status-interval', '30s',
			'--timeout', '30m',
			'--level', 'soft',
			'ACCEPTANCE_FEATURE=una',
			`BDD_PIPELINE_CONFIG=${config}`
		]);
	});

	it('el filtro que empaqueta une el shim de bdd-pipeline con el módulo de equivalencias del proyecto', () => {
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(readFileSync(join(proyecto, 'tmp/mutation-equivalence-entry.ts'), 'utf8')).toBe(
			[
				'// Generado por bdd-pipeline acceptance-mutate. No editar.',
				`import * as equivalence from ${JSON.stringify(join(proyecto, 'acceptance/equivalence.ts'))};`,
				`import { filtrarEquivalentes } from ${JSON.stringify(SHIM)};`,
				'',
				'filtrarEquivalentes(equivalence);',
				''
			].join('\n')
		);
	});

	const feature = { name: 'Saludo', scenarios: [{ name: 'Saludar', steps: [], examples: [{ nombre: 'Ana', saludo: 'Hola Ana' }] }] };
	const candidates = [
		{ scenario: 0, example: 0, key: 'saludo', mutated: 'Hola Luis' },
		{ scenario: 0, example: 0, key: 'saludo', mutated: 'Chau Ana' },
		{ scenario: 0, example: 0, key: 'nombre', mutated: 'Luis' }
	];

	function filtrar(moduloDeEquivalencia?: string): { stderr: string; stdout: string } {
		proyectoDeAceptacion(proyecto);
		if (moduloDeEquivalencia) writeFileSync(join(proyecto, 'acceptance/equivalence.ts'), moduloDeEquivalencia);
		config = escribirConfig(config, configEjemplo());
		expect(correr(['saludo.feature']).codigo).toBe(0);
		return spawnSync(process.execPath, ['tmp/mutation-equivalence-entry.ts'], { cwd: proyecto, encoding: 'utf8', input: JSON.stringify({ feature, candidates }) });
	}

	it('el filtro lee {feature, candidates} por stdin y escribe los índices equivalentes según el proyecto (nombre legado esEquivalente)', () => {
		const r = filtrar();
		expect(r.stderr).toBe('');
		expect(r.stdout).toBe('[0]');
	});

	it('el filtro usa isEquivalent cuando el proyecto lo exporta', () => {
		const r = filtrar("export const isEquivalent = (_f: unknown, c: { key: string }) => c.key === 'nombre';\n");
		expect(r.stderr).toBe('');
		expect(r.stdout).toBe('[2]');
	});

	it('isEquivalent tiene prioridad sobre esEquivalente si el módulo exporta ambos', () => {
		const r = filtrar('export const isEquivalent = () => true;\nexport const esEquivalente = () => false;\n');
		expect(r.stderr).toBe('');
		expect(r.stdout).toBe('[0,1,2]');
	});

	it('un módulo sin ninguno de los dos nombres falla con un mensaje claro', () => {
		const r = filtrar('export const otra = 1;\n');
		expect(r.stderr).toContain('exports neither isEquivalent nor esEquivalente');
	});

	it('con mutationRunner in-process empaqueta una vez los pasos del proyecto con el runtime, antes de mutar', () => {
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationRunner: 'in-process' } }));
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(registro('npx')).toEqual([
			'esbuild', 'tmp/mutation-equivalence-entry.ts', '--bundle', '--platform=node', '--format=esm', '--log-level=warning',
			expect.stringMatching(/^--outfile=tmp\/mutation-equivalence\.mjs\.\d+\.mjs$/),
			'esbuild', 'tmp/mutation-runtime-entry.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--log-level=warning',
			expect.stringMatching(/^--outfile=tmp\/mutation-runtime\.mjs\.\d+\.mjs$/)
		]);
		expect(readFileSync(join(proyecto, 'tmp/mutation-runtime-entry.ts'), 'utf8')).toBe(
			[
				'// Generado por bdd-pipeline acceptance-mutate. No editar.',
				`import { createWorld, steps } from ${JSON.stringify(join(proyecto, 'acceptance/steps/index.ts'))};`,
				`import { crearRuntime } from ${JSON.stringify(RUNTIME)};`,
				'',
				'export const { runFeature } = crearRuntime({ describe: () => {}, it: () => {}, createWorld, steps });',
				''
			].join('\n')
		);
	});

	it('si falla el empaquetado del runtime no corre el mutador', () => {
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationRunner: 'in-process' } }));
		writeFileSync(join(raiz, 'bin', 'npx'), `#!/bin/bash\n[[ "$2" == tmp/mutation-runtime-entry.ts ]] && exit 4\nexit 0\n`);
		expect(correr(['una.feature']).codigo).toBe(4);
		expect(registro('bb')).toEqual([]);
	});

	it('si falla la generación no sigue', () => {
		falso('npm', 3);
		expect(correr(['features/una.feature']).codigo).toBe(3);
		expect(registro('bb')).toEqual([]);
	});

	it('sin un código de salida, el de la generación o el del mutador es 1', () => {
		writeFileSync(join(raiz, 'bin', 'npm'), '#!/bin/bash\nkill -9 $$\n');
		expect(correr(['una.feature']).codigo).toBe(1);
		expect(registro('bb')).toEqual([]);
		falso('npm');
		writeFileSync(join(raiz, 'bin', 'bb'), '#!/bin/bash\nkill -9 $$\n');
		expect(correr(['una.feature']).codigo).toBe(1);
		falso('bb', 7);
		expect(correr(['una.feature']).codigo).toBe(7);
	});

	it('si falla el empaquetado del filtro no empaqueta los pasos ni corre el mutador', () => {
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationRunner: 'in-process' } }));
		falso('npx', 5);
		expect(correr(['una.feature']).codigo).toBe(5);
		expect(registro('npx').filter((l) => l === 'esbuild')).toHaveLength(1);
		expect(registro('bb')).toEqual([]);
	});

	it('el feature es el primer argumento que no es una opción ni el valor de --level o --workers', () => {
		expect(correr(['--level', 'hard', '--workers', '1', 'otra/ruta/una.feature', '--timeout', '5m']).codigo).toBe(0);
		const bb = registro('bb').join(' ');
		expect(bb).toContain(`--feature otra/ruta/una.feature --work-dir tmp/acceptance-mutation/una --generated-dir acceptance/generated --runner-worker node ${WORKER} --status-interval 30s --level hard --workers 1 --timeout 5m`);
		expect(correr(['--level', 'hard']).codigo).toBe(2);
	});

	it('el mutador recibe dónde dejar los sobrevivientes, la huella del feature si existe, y que aísle los workers si son más de uno', () => {
		falso('bb', 0, ['BDD_PIPELINE_SURVIVORS', 'BDD_PIPELINE_ONLY_SURVIVORS', 'BDD_PIPELINE_AISLAR', 'BDD_PIPELINE_FEATURE_HASH']);
		const variables = (...args: string[]) => {
			const antes = registro('bb').length;
			expect(correr(['una.feature', ...args]).codigo).toBe(0);
			return registro('bb').slice(antes).filter((l) => l.startsWith('BDD_PIPELINE_'));
		};
		const lista = 'BDD_PIPELINE_SURVIVORS=tmp/acceptance-mutation/una/sobrevivientes.json';
		expect(variables('--workers', '1')).toEqual([lista, 'BDD_PIPELINE_ONLY_SURVIVORS=', 'BDD_PIPELINE_AISLAR=', 'BDD_PIPELINE_FEATURE_HASH=']);
		expect(variables()).toEqual([lista, 'BDD_PIPELINE_ONLY_SURVIVORS=', 'BDD_PIPELINE_AISLAR=1', 'BDD_PIPELINE_FEATURE_HASH=']);
		mkdirSync(join(proyecto, 'features'));
		writeFileSync(join(proyecto, 'features/una.feature'), 'Feature: una\n\n  Scenario Outline: uno\n    Given a "<x>"\n\n    Examples:\n      | x |\n      | 1 |\n');
		expect(variables('--workers', '2').at(-1)).toMatch(/^BDD_PIPELINE_FEATURE_HASH=[0-9a-f]{64}$/);
	});

	it('--survivors prueba antes la suite sin mutar, sin lo que es solo del mutador, y lo corre a nivel full con la config del proyecto', () => {
		const texto = 'Feature: una\n\n  Scenario Outline: uno\n    Given a "<x>"\n\n    Examples:\n      | x |\n      | 1 |\n';
		const trabajo = join(proyecto, 'tmp/acceptance-mutation/una');
		mkdirSync(join(proyecto, 'features'));
		mkdirSync(join(trabajo, 'base'), { recursive: true });
		writeFileSync(join(proyecto, 'features/una.feature'), texto);
		writeFileSync(join(trabajo, 'base/feature.json'), '{}');
		writeFileSync(join(trabajo, 'sobrevivientes.json'), JSON.stringify({ feature_hash: createHash('sha256').update(texto.trim()).digest('hex'), survivors: [1] }));
		const variables = ['BDD_PIPELINE_CONFIG', 'ACCEPTANCE_FEATURE', 'BDD_PIPELINE_SURVIVORS', 'BDD_PIPELINE_ONLY_SURVIVORS', 'BDD_PIPELINE_AISLAR', 'BDD_PIPELINE_FEATURE_HASH'];
		falso('corredor', 0, variables);
		falso('bb', 0, variables);
		const propia = escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), runCommand: ['corredor'] } }));
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: raiz, PATH: `${join(raiz, 'bin')}:${process.env.PATH}` };
		delete env.BDD_PIPELINE_CONFIG;
		expect(spawnSync(process.execPath, [CLI, 'acceptance-mutate', 'una.feature', '--survivors'], { cwd: proyecto, encoding: 'utf8', env }).status).toBe(0);
		const deTodos = [`BDD_PIPELINE_CONFIG=${propia}`, 'ACCEPTANCE_FEATURE=una'];
		expect(registro('corredor').slice(-6)).toEqual([...deTodos, 'BDD_PIPELINE_SURVIVORS=', 'BDD_PIPELINE_ONLY_SURVIVORS=', 'BDD_PIPELINE_AISLAR=', 'BDD_PIPELINE_FEATURE_HASH=']);
		expect(registro('bb').slice(-8)).toEqual(['--level', 'full', ...deTodos, 'BDD_PIPELINE_SURVIVORS=tmp/acceptance-mutation/una/sobrevivientes.json', 'BDD_PIPELINE_ONLY_SURVIVORS=1', 'BDD_PIPELINE_AISLAR=1', 'BDD_PIPELINE_FEATURE_HASH=']);
	});

	it('un módulo de equivalencias en Python no se empaqueta: el filtro es un puente que lo llama', () => {
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), equivalenceModule: 'tests/acceptance/equivalence.py' } }));
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(registro('npx')).toEqual([]);
		expect(readFileSync(join(proyecto, 'tmp/mutation-equivalence.mjs'), 'utf8')).toContain(join(proyecto, 'tests/acceptance/equivalence.py'));
		expect(registro('bb')).toContain('features/una.feature');
	});

	it('un generateCommand de bdd-pipeline con más argumentos se corre como cualquier otro', () => {
		falso('bdd-pipeline');
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), generateCommand: ['bdd-pipeline', 'generate', 'otro'] } }));
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(registro('bdd-pipeline')).toEqual(['generate', 'otro']);
	});

	it('la config decide los comandos, las rutas y la herramienta APS', () => {
		const acceptance = { ...(configEjemplo().acceptance as object), featuresDir: 'specs', generatedDir: 'gen', generateCommand: ['npm', 'run', 'gen'], equivalenceModule: 'eq.ts', mutationWorkDir: 'tmp/mut' };
		config = escribirConfig(config, configEjemplo({ acceptance, tools: { ...(configEjemplo().tools as object), apsBbEdn: '/aps/bb.edn' } }));
		expect(correr(['una.feature', '--workers', '2']).codigo).toBe(0);
		expect(registro('npm')).toEqual(['run', 'gen']);
		expect(readFileSync(join(proyecto, 'tmp/mutation-equivalence-entry.ts'), 'utf8')).toContain(`import * as equivalence from ${JSON.stringify(join(proyecto, 'eq.ts'))};`);
		const bb = registro('bb');
		expect(bb.slice(0, 10)).toEqual(['--config', '/aps/bb.edn', '-f', FILTRO, '--feature', 'specs/una.feature', '--work-dir', 'tmp/mut/una', '--generated-dir', 'gen']);
		expect(bb.join(' ')).toContain('--status-interval 30s --timeout 30m --workers 2');
	});

	it('acceptance.mutationWorkers de la config reemplaza los 4 workers por defecto, y --workers le gana', () => {
		const acceptance = { ...(configEjemplo().acceptance as object), mutationWorkers: 2 };
		config = escribirConfig(config, configEjemplo({ acceptance }));
		expect(correr(['features/una.feature']).codigo).toBe(0);
		expect(registro('bb').join(' ')).toContain('--workers 2 --status-interval 30s');
		const antes = registro('bb').length;
		expect(correr(['features/una.feature', '--workers', '3']).codigo).toBe(0);
		const segunda = registro('bb').slice(antes).join(' ');
		expect(segunda).toContain('--workers 3');
		expect(segunda).not.toContain('--workers 2');
	});

	it.skipIf(!existsSync(APS))('el filtro carga su extensión de fechas desde bdd-pipeline, no desde el directorio actual', () => {
		const r = spawnSync('bb', ['--config', APS, '-f', FILTRO], { cwd: raiz, encoding: 'utf8', env: { ...process.env, PATH: process.env.PATH!.split(':').filter((p) => !p.startsWith(raiz)).join(':') } });
		expect(r.stderr).toContain('--runner-worker is required');
	});

	it('reusa los bundles de esbuild cuando ni el módulo de equivalencias ni los pasos cambiaron, y los reconstruye al cambiar', () => {
		proyectoDeAceptacion(proyecto, { mutationRunner: 'in-process' });
		config = escribirConfig(config, configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationRunner: 'in-process' } }));
		// Fake npx that creates the --outfile so the bundle exists on disk.
		writeFileSync(
			join(raiz, 'bin', 'npx'),
			`#!/bin/bash
printf '%s\\n' "$@" >> "${raiz}/npx.log"
for arg in "$@"; do
  if [[ "$arg" == --outfile=* ]]; then
    touch "\${arg#--outfile=}"
  fi
done
exit 0
`
		);
		chmodSync(join(raiz, 'bin', 'npx'), 0o755);

		expect(correr(['saludo.feature']).codigo).toBe(0);
		const trasPrimera = registro('npx').length;
		expect(trasPrimera).toBeGreaterThan(0);

		// Second run with identical sources: skips esbuild completely.
		expect(correr(['saludo.feature']).codigo).toBe(0);
		expect(registro('npx').length).toBe(trasPrimera);

		// Editing equivalence.ts invalidates only the equivalence bundle.
		writeFileSync(join(proyecto, 'acceptance/equivalence.ts'), 'export const isEquivalent = () => false;\n');
		expect(correr(['saludo.feature']).codigo).toBe(0);
		const nuevas = registro('npx').slice(trasPrimera);
		expect(nuevas).toContain('tmp/mutation-equivalence-entry.ts');
		expect(nuevas).not.toContain('tmp/mutation-runtime-entry.ts');
	});

	it('invoca node_modules/.bin/esbuild directo sin pasar por npx cuando existe', () => {
		const binDir = join(proyecto, 'node_modules', '.bin');
		mkdirSync(binDir, { recursive: true });
		const esbuildLog = join(raiz, 'esbuild-direct.log');
		const esbuildBin = join(binDir, 'esbuild');
		writeFileSync(esbuildBin, `#!/bin/bash\nprintf '%s\\n' "$@" >> "${esbuildLog}"\nexit 0\n`);
		chmodSync(esbuildBin, 0o755);

		expect(correr(['una.feature']).codigo).toBe(0);
		expect(registro('npx')).toEqual([]);
		const argsEsbuild = readFileSync(esbuildLog, 'utf8').trim().split('\n');
		expect(argsEsbuild.slice(0, -1)).toEqual([
			'tmp/mutation-equivalence-entry.ts',
			'--bundle',
			'--platform=node',
			'--format=esm',
			'--log-level=warning'
		]);
		expect(argsEsbuild.at(-1)).toMatch(/^--outfile=tmp\/mutation-equivalence\.mjs\.\d+\.mjs$/);
	});

	it('ejecuta generate en proceso cuando generateCommand es ["bdd-pipeline", "generate"]', () => {
		mkdirSync(join(proyecto, 'features'), { recursive: true });
		falso('bdd-pipeline', 1);
		config = escribirConfig(
			config,
			configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), generateCommand: ['bdd-pipeline', 'generate'] } })
		);

		const r = correr(['una.feature']);
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('acceptance: 0 features generados');
		expect(registro('bdd-pipeline')).toEqual([]);
	});
});

describe('el runner worker', () => {
	const job = async (linea: object) => (await enOrden([linea]))[0];

	/** Sends each job once the one before was answered, as the mutator does. */
	function enOrden(lineas: object[]): Promise<Record<string, unknown>[]> {
		return new Promise((resolver) => {
			const proceso = spawn(process.execPath, [WORKER], {
				cwd: proyecto,
				env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, ACCEPTANCE_FEATURE: 'una' }
			});
			const respuestas: Record<string, unknown>[] = [];
			const mandar = () => {
				const linea = lineas[respuestas.length];
				if (linea) proceso.stdin.write(`${JSON.stringify(linea)}\n`);
				else proceso.stdin.end();
			};
			createInterface({ input: proceso.stdout }).on('line', (linea) => {
				respuestas.push(JSON.parse(linea) as Record<string, unknown>);
				mandar();
			});
			proceso.on('close', () => resolver(respuestas));
			mandar();
		});
	}

	it('corre el test generado del feature con el IR mutado y avisa el resultado', async () => {
		falso('npx', 0, ['ACCEPTANCE_IR']);
		const r = await job({ id: 'm1', feature_json: 'tmp/m1.json', generated_dir: 'acceptance/generated' });
		expect(r).toMatchObject({ id: 'm1', outcome: 'test_success', error: '' });
		expect(registro('npx')).toEqual(['vitest', 'run', '--project', 'acceptance', 'acceptance/generated/una.acceptance.test.ts', `ACCEPTANCE_IR=${join(proyecto, 'tmp/m1.json')}`]);
	});

	/** A test command that fails with a mutated IR, and without one exits with `sinMutar`. */
	function fallaMutado(sinMutar: number): void {
		falso('npx');
		writeFileSync(join(raiz, 'bin/npx'), `#!/bin/bash\necho "ir=$ACCEPTANCE_IR" | tee -a "${raiz}/npx.log"\n[ -n "$ACCEPTANCE_IR" ] && exit 1\nexit ${sinMutar}\n`);
	}

	it('un test que falla es test_failure si sin mutar pasa, también con un ACCEPTANCE_IR en el entorno', async () => {
		fallaMutado(0);
		process.env.ACCEPTANCE_IR = 'ajeno.json';
		try {
			expect(await job({ id: 'm2', feature_json: 'x.json', generated_dir: 'g' })).toMatchObject({ id: 'm2', outcome: 'test_failure', error: '' });
		} finally {
			delete process.env.ACCEPTANCE_IR;
		}
		expect(registro('npx')).toEqual([`ir=${join(proyecto, 'x.json')}`, 'ir=']);
	});

	it('un test que falla también sin mutar es infrastructure_error, con lo que dijo la suite', async () => {
		fallaMutado(1);
		expect(await job({ id: 'm2', feature_json: 'x.json', generated_dir: 'g' })).toMatchObject({
			id: 'm2',
			outcome: 'infrastructure_error',
			output: 'ir=\n',
			error: 'la suite sin mutar falla en el proyecto: no hay nada que medir'
		});
	});

	const TRES = ['m1', 'm2', 'm3'].map((id) => ({ id, feature_json: `${id}.json`, generated_dir: 'g' }));

	it('la suite sin mutar corre una sola vez: en verde vale para los mutantes que siguen, en rojo ya no se corre ninguno', async () => {
		fallaMutado(0);
		expect((await enOrden(TRES)).map((r) => r.outcome)).toEqual(['test_failure', 'test_failure', 'test_failure']);
		expect(registro('npx').filter((l) => l === 'ir=')).toHaveLength(1);
		rmSync(join(raiz, 'npx.log'));
		fallaMutado(1);
		expect((await enOrden(TRES)).map((r) => [r.id, r.outcome])).toEqual([['m1', 'infrastructure_error'], ['m2', 'infrastructure_error'], ['m3', 'infrastructure_error']]);
		expect(registro('npx')).toEqual([`ir=${join(proyecto, 'm1.json')}`, 'ir=']);
	});

	it('si la suite sin mutar no llega a terminar no hay nada medido: tampoco se vuelve a correr', async () => {
		fallaMutado(0);
		const ruta = join(raiz, 'bin/npx');
		writeFileSync(ruta, readFileSync(ruta, 'utf8').replace('exit 0', () => 'kill -9 $$'));
		const r = await enOrden(TRES);
		expect(r.map((x) => x.outcome)).toEqual(['infrastructure_error', 'infrastructure_error', 'infrastructure_error']);
		expect(r[2].error).toBe('la suite sin mutar falla en el proyecto: no hay nada que medir (señal SIGKILL)');
		expect(registro('npx')).toHaveLength(2);
	});

	it('la suite sin mutar no tiene el límite de un mutante: corre todo el feature', async () => {
		fallaMutado(0);
		const ruta = join(raiz, 'bin/npx');
		writeFileSync(ruta, readFileSync(ruta, 'utf8').replace('exit 0', 'exec sleep 3'));
		expect(await job({ id: 'm1', feature_json: 'x.json', generated_dir: 'g', timeout: '1500ms' })).toMatchObject({ outcome: 'test_failure' });
	});

	it('la config decide el comando de los tests y el sufijo del test generado', async () => {
		falso('corredor');
		const acceptance = { ...(configEjemplo().acceptance as object), runCommand: ['corredor', '--uno'], generatedSuffix: '.spec.ts' };
		config = escribirConfig(config, configEjemplo({ acceptance }));
		await job({ id: 'm3', feature_json: 'x.json', generated_dir: 'g' });
		expect(registro('corredor')).toEqual(['--uno', 'g/una.spec.ts']);
	});
});

// The real mutator end to end: APS, the filter, the bundles and the runner worker.
describe.skipIf(!existsSync(APS))('acceptance-mutate --survivors', () => {
	const FEATURE_SALUDO = 'features/saludo.feature';
	const LISTA = 'tmp/acceptance-mutation/saludo/sobrevivientes.json';
	// The greeting is compared with the known ones, whoever was named: the mutated names survive.
	const PASOS = (control: string) => `export const createWorld = () => ({ nombre: '' });
export const steps = [
	{ pattern: /^un saludador$/, run: () => {} },
	{ pattern: /^el nombre (.+)$/, run: (world: { nombre: string }, nombre: string) => void (world.nombre = nombre) },
	{ pattern: /^el saludo es (.+)$/, run: (world: { nombre: string }, saludo: string) => { ${control} } }
];
`;
	const DEBIL = PASOS("if (!['Hola', 'Hola Ana', 'Hola Luis'].includes(saludo)) throw new Error('saludo');");
	const FIRME = PASOS("if (saludo !== ['Hola', world.nombre].filter(Boolean).join(' ')) throw new Error('saludo');");
	const ROTO = PASOS("throw new Error('paso roto');");

	const leer = (ruta: string) => readFileSync(join(proyecto, ruta), 'utf8');
	const pasos = (texto: string) => writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), texto);

	/** Runs with the real bb and esbuild; babashka finds its APS dependencies from the real HOME. */
	function mutar(...args: string[]) {
		const r = spawnSync(process.execPath, [CLI, 'acceptance-mutate', FEATURE_SALUDO, ...args], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: config } });
		return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
	}

	function preparar(acceptance: Record<string, unknown> = {}) {
		config = proyectoDeAceptacion(proyecto, {
			mutationRunner: 'in-process',
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['./node_modules/.bin/vitest', 'run', '--project', 'acceptance'],
			...acceptance
		});
		// Every mutant is run: none is equivalent.
		writeFileSync(join(proyecto, 'acceptance/equivalence.ts'), 'export const isEquivalent = () => false;\n');
		pasos(DEBIL);
	}

	it('la pasada normal guarda sus sobrevivientes y --survivors corre solo esos, sin tocar el .feature ni la lista', () => {
		preparar();
		const completa = mutar('--level', 'full');
		expect(completa.codigo).toBe(1);
		expect(completa.stdout).toMatch(/^total=4 /m);
		const vivos = completa.stdout.split('\n').filter((l) => l.startsWith('survived')).sort();
		expect(vivos).toEqual([expect.stringContaining('examples[0].nombre: Ana'), expect.stringContaining('examples[1].nombre: Luis')]);
		const feature = leer(FEATURE_SALUDO);
		const lista = leer(LISTA);

		const repetida = mutar('--survivors');
		expect(repetida.codigo).toBe(1);
		expect(repetida.stdout.split('\n').filter((l) => l.startsWith('survived')).sort()).toEqual(vivos);
		expect(repetida.stdout).toContain('total=2 killed=0 survived=2 errors=0');

		pasos(FIRME);
		const firme = mutar('--survivors');
		expect(firme.codigo).toBe(0);
		expect(firme.stdout).toContain('total=2 killed=2 survived=0 errors=0');
		expect(firme.stderr).toContain(`no registra nada como verificado; para cerrar, corré npm run acceptance:mutate -- ${FEATURE_SALUDO} --level full`);
		expect(leer(FEATURE_SALUDO)).toBe(feature);
		expect(leer(LISTA)).toBe(lista);

		// The final verification measures every mutant, and then there is nothing to repeat.
		expect(mutar('--level', 'full').stdout).toContain('total=4 killed=4 survived=0 errors=0');
		const vacia = mutar('--survivors');
		expect(vacia.codigo).toBe(0);
		expect(vacia.stderr).toContain(`la última pasada de ${FEATURE_SALUDO} no dejó sobrevivientes`);
		expect(vacia.stdout).not.toMatch(/^total=/m);
	});

	it.each(['in-process', 'process'])('con %s, una suite sin mutar en rojo corta antes de mutar: si no, todos parecerían muertos', (mutationRunner) => {
		preparar({ mutationRunner });
		expect(mutar('--level', 'full').codigo).toBe(1);
		pasos(ROTO);
		const r = mutar('--survivors');
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`la suite sin mutar de ${FEATURE_SALUDO} no está en verde`);
		expect(r.stderr).toContain('paso roto');
		expect(r.stdout).not.toMatch(/^total=/m);
		pasos(FIRME);
		expect(mutar('--survivors').codigo).toBe(0);
	});

	it('sin una pasada completa, o si el .feature cambió después, pide una pasada normal', () => {
		preparar();
		const sinPasada = mutar('--survivors');
		expect(sinPasada.codigo).toBe(1);
		expect(sinPasada.stderr).toContain(`no hay una pasada completa de ${FEATURE_SALUDO}`);

		mutar('--level', 'full');
		writeFileSync(join(proyecto, FEATURE_SALUDO), leer(FEATURE_SALUDO).replace('| Luis   | Hola Luis |', '| Eva    | Hola Eva  |'));
		const cambiada = mutar('--survivors');
		expect(cambiada.codigo).toBe(1);
		expect(cambiada.stderr).toContain(`${FEATURE_SALUDO} cambió desde la última pasada`);
		expect(cambiada.stdout).not.toMatch(/^total=/m);
	});

	it('una pasada normal que no termina no deja la lista de la anterior', () => {
		preparar();
		mutar('--level', 'full');
		expect(existsSync(join(proyecto, LISTA))).toBe(true);
		expect(correr([FEATURE_SALUDO]).codigo).toBe(0); // the fake bb measures nothing
		expect(existsSync(join(proyecto, LISTA))).toBe(false);
	});

	// Like a site build: the step empties an ignored output dir, writes the example's value and reads it back a moment later.
	const BUILD = PASOS(`
		rmSync('salida', { recursive: true, force: true });
		mkdirSync('salida');
		writeFileSync('salida/saludo', saludo);
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
		const leido = readFileSync('salida/saludo', 'utf8');
		if (leido !== saludo) throw new Error(\`pisado: \${leido}\`);`).replace('export const', "import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';\nexport const");

	/** A git project whose ignored `salida/` exists, as a built `dist/` does: every mutant survives unless two workers share it. */
	function conBuild(acceptance: Record<string, unknown> = {}) {
		preparar(acceptance);
		pasos(BUILD);
		writeFileSync(join(proyecto, '.gitignore'), 'salida/\ntmp/\nnode_modules\nacceptance/generated/\n');
		mkdirSync(join(proyecto, 'salida'));
		writeFileSync(join(proyecto, 'salida/original'), 'intacto');
		git(proyecto, 'init', '-q');
	}

	it.each(['in-process', 'process'])('con %s, cada worker corre en su copia del proyecto: un build en una carpeta ignorada no mata mutantes de otro worker', (mutationRunner) => {
		conBuild({ mutationRunner });
		const r = mutar('--level', 'full', '--workers', '4');
		expect(r.stdout).toContain('total=4 killed=0 survived=4 errors=0');
		expect(r.stdout).not.toContain('pisado');
		expect(readFileSync(join(proyecto, 'salida/original'), 'utf8')).toBe('intacto');
		expect(existsSync(join(proyecto, 'salida/saludo'))).toBe(false);
		const repetida = mutar('--survivors', '--workers', '4');
		expect(repetida.stdout).toContain('total=4 killed=0 survived=4 errors=0');
	});

	it.each(['generados', 'generados/', './generados'])('una carpeta de tests generados ignorada en el primer nivel (%s) también es propia de cada copia', (generatedDir) => {
		conBuild({ mutationRunner: 'process', generatedDir });
		const vitest = leer('vitest.config.ts');
		writeFileSync(join(proyecto, 'vitest.config.ts'), vitest.replace('acceptance/generated/', 'generados/'));
		writeFileSync(join(proyecto, '.gitignore'), `${leer('.gitignore')}generados/\n`);
		// The steps are the copy's: a link to the folder would load the project's.
		pasos(PASOS("if (!import.meta.url.includes('bdd-pipeline-mutacion-gherkin-')) throw new Error(import.meta.url);"));
		expect(mutar('--level', 'full', '--workers', '2').stdout).toContain('total=4 killed=0 survived=4 errors=0');
		expect(leer('generados/saludo.acceptance.test.ts')).toContain('Generado');
	});

	it('los tests generados dentro de una carpeta ignorada enlazada corren desde el proyecto', () => {
		conBuild({ mutationRunner: 'process', generatedDir: 'gen/aceptacion' });
		writeFileSync(join(proyecto, 'vitest.config.ts'), leer('vitest.config.ts').replace('acceptance/generated/', 'gen/aceptacion/'));
		writeFileSync(join(proyecto, '.gitignore'), `${leer('.gitignore')}gen/\n`);
		pasos(DEBIL);
		expect(mutar('--level', 'full', '--workers', '2').stdout).toContain('total=4 killed=2 survived=2 errors=0');
	});

	it('una carpeta de tests generados fuera del proyecto no se copia a ningún lado, y el error lo dice', () => {
		// One level deeper than a copy is: from there the same path is another folder.
		proyecto = join(raiz, 'hondo/proyecto');
		mkdirSync(proyecto, { recursive: true });
		conBuild({ mutationRunner: 'process', generatedDir: '../../generados-afuera' });
		const copiada = join(tmpdir(), 'generados-afuera');
		try {
			expect(mutar('--level', 'full', '--workers', '2').stdout).toContain('la suite sin mutar falla en la copia');
			expect(existsSync(join(raiz, 'generados-afuera'))).toBe(true);
			expect(existsSync(copiada)).toBe(false);
		} finally {
			rmSync(copiada, { recursive: true, force: true });
		}
	});

	it('sin git no hay copias: el error dice que la suite falla en el proyecto', () => {
		preparar();
		pasos(ROTO);
		expect(mutar('--level', 'full', '--workers', '2').stdout).toContain('la suite sin mutar falla en el proyecto: no hay nada que medir');
	});

	it.each([
		['in-process', '1'],
		['process', '1'],
		['in-process', '2'],
		['process', '2']
	])('con %s y %s workers, si la suite falla sin mutar ningún mutante cuenta como muerto', (mutationRunner, workers) => {
		conBuild({ mutationRunner });
		pasos(ROTO);
		const r = mutar('--level', 'full', '--workers', workers);
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('total=4 killed=0 survived=0 errors=4');
		expect(r.stdout).toContain('la suite sin mutar falla');
		expect(r.stdout).toContain('paso roto');
		expect(leer(FEATURE_SALUDO)).not.toContain('mutation-stamp');
	});

	it('una suite verde en el proyecto que falla en la copia, por algo ignorado que la copia no tiene, es un error y lo dice', () => {
		conBuild({ mutationRunner: 'process' });
		pasos(PASOS("readFileSync('datos/cache/x');").replace('export const', "import { readFileSync } from 'node:fs';\nexport const"));
		mkdirSync(join(proyecto, 'datos/cache'), { recursive: true });
		writeFileSync(join(proyecto, 'datos/cache/x'), '');
		writeFileSync(join(proyecto, 'datos/leer.txt'), '');
		writeFileSync(join(proyecto, '.gitignore'), `${leer('.gitignore')}datos/cache/\n`);
		expect(mutar('--level', 'full', '--workers', '1').stdout).toContain('total=4 killed=0 survived=4 errors=0');
		const r = mutar('--level', 'full', '--workers', '2');
		expect(r.stdout).toContain('total=4 killed=0 survived=0 errors=4');
		expect(r.stdout).toContain('la suite sin mutar falla en la copia del proyecto donde trabaja el worker');
	});

	it('las copias de los workers se borran al terminar', () => {
		conBuild();
		const antes = new Set(readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-mutacion-gherkin-')));
		mutar('--level', 'full', '--workers', '2');
		expect(readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-mutacion-gherkin-') && !antes.has(d))).toEqual([]);
	});

	it('un worker que el mutador corta mientras hace su copia la borra igual', async () => {
		conBuild();
		// The copy waits in `git ls-files`, so the signal always finds it half made.
		const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
		const listando = join(raiz, 'listando');
		writeFileSync(join(raiz, 'bin/git'), `#!/bin/bash\nif [ "$1" = ls-files ]; then touch "${listando}"; sleep 0.5; fi\nexec "${real}" "$@"\n`);
		chmodSync(join(raiz, 'bin/git'), 0o755);
		const copias = () => readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-mutacion-gherkin-'));
		const antes = copias();
		const worker = spawn(process.execPath, [WORKER], {
			cwd: proyecto,
			env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, ACCEPTANCE_FEATURE: 'saludo', BDD_PIPELINE_AISLAR: '1' },
			stdio: ['pipe', 'ignore', 'ignore']
		});
		const fin = new Promise((resolver) => worker.on('exit', resolver));
		await vi.waitFor(() => expect(existsSync(listando)).toBe(true), { timeout: 10_000 });
		expect(copias().length).toBe(antes.length + 1);
		worker.kill('SIGTERM');
		expect(await fin).toBe(128);
		expect(copias()).toEqual(antes);
	});

	it('--survivors con --level es un error de uso', () => {
		preparar();
		const r = mutar('--survivors', '--level', 'soft');
		expect(r.codigo).toBe(2);
		expect(r.stderr).toContain('--survivors no se combina con --level');
	});
});

describe('el runner worker en proceso', () => {
	// Counts its loads, prints from a handler, and never ends for the name Bucle.
	const PASOS = `import { appendFileSync } from 'node:fs';

appendFileSync('cargas.log', 'carga\\n');

interface World { nombre: string }

export function createWorld(): World {
	return { nombre: '' };
}

export const steps = [
	{ pattern: /^un saludador$/, run: () => {} },
	{
		pattern: /^el nombre (.+)$/,
		run: (world: World, nombre: string) => {
			while (nombre === 'Bucle');
			world.nombre = nombre;
		}
	},
	{
		pattern: /^el saludo es (.+)$/,
		run: (world: World, saludo: string) => {
			console.log('el handler imprime');
			const esperado = ['Hola', world.nombre].filter(Boolean).join(' ');
			if (saludo !== esperado) throw new Error(\`saludo \${saludo}, esperaba \${esperado}\`);
		}
	}
];
`;
	const IR = {
		name: 'Saludo',
		background: [{ keyword: 'Given', text: 'un saludador' }],
		scenarios: [
			{
				name: 'Saludar',
				steps: [{ keyword: 'Given', text: 'el nombre <nombre>' }, { keyword: 'Then', text: 'el saludo es <saludo>' }],
				examples: [{ nombre: 'Ana', saludo: 'Hola Ana' }, { nombre: 'Luis', saludo: 'Hola Luis' }]
			},
			{ name: 'Sin nombre', steps: [{ keyword: 'Then', text: 'el saludo es Hola' }], examples: [] }
		]
	};

	beforeEach(() => {
		config = proyectoDeAceptacion(proyecto, { mutationRunner: 'in-process' });
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), PASOS);
		mkdirSync(join(proyecto, 'acceptance/generated/ir'), { recursive: true });
		writeFileSync(join(proyecto, 'acceptance/generated/ir/saludo.json'), JSON.stringify(IR));
		// The worker loads what acceptance-mutate bundles; without imports to resolve, the entry itself serves as the bundle.
		mkdirSync(join(proyecto, 'tmp'), { recursive: true });
		writeFileSync(join(proyecto, 'tmp/mutation-runtime.mjs'), renderEntradaRuntime(join(proyecto, 'acceptance/steps/index.ts')));
	});

	/** Writes the IR with `cambio` applied as tmp/<id>.json and returns its job. */
	function mutante(id: string, cambio: (feature: typeof IR) => void = () => {}, timeout?: string): object {
		const feature = structuredClone(IR);
		cambio(feature);
		writeFileSync(join(proyecto, 'tmp', `${id}.json`), JSON.stringify(feature));
		return { id, feature_json: `tmp/${id}.json`, generated_dir: 'acceptance/generated', ...(timeout ? { timeout } : {}) };
	}

	/** Sends every job to one worker process and returns its answers by id; every stdout line must be a protocol line. */
	function jobs(lineas: object[], entorno: NodeJS.ProcessEnv = {}): Promise<Record<string, Record<string, unknown>>> {
		return new Promise((resolver) => {
			const proceso = spawn(process.execPath, [WORKER], {
				cwd: proyecto,
				env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, ACCEPTANCE_FEATURE: 'saludo', ...entorno }
			});
			let salida = '';
			proceso.stdout.on('data', (t) => (salida += String(t)));
			proceso.on('close', () => {
				const respuestas = salida.trim().split('\n').map((linea) => JSON.parse(linea) as Record<string, unknown>);
				resolver(Object.fromEntries(respuestas.map((r) => [r.id, r])));
			});
			proceso.stdin.end(lineas.map((linea) => `${JSON.stringify(linea)}\n`).join(''));
		});
	}

	it('corre cada IR mutado sin Vitest y sin volver a cargar los pasos en cada uno: el original pasa y un valor que el handler verifica falla', async () => {
		const chau = (f: typeof IR) => void (f.scenarios[0].examples[1].saludo = 'Chau Luis');
		const r = await jobs([mutante('m1', chau), mutante('m2', chau), mutante('m3')]);
		for (const id of ['m1', 'm2']) {
			expect(r[id]).toMatchObject({ outcome: 'test_failure', error: '' });
			expect(r[id].output).toContain('saludo Chau Luis, esperaba Hola Luis');
		}
		expect(r.m3).toMatchObject({ outcome: 'test_success', error: '' });
		expect(registro('npx')).toEqual([]);
		// The unmutated run that the first failure asks for gets a thread of its own; m2 and m3 share the next.
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n'.repeat(3));
	});

	it('la suite sin mutar corre en un hilo nuevo: lo que dejó a medias el mutante no la pone en rojo', async () => {
		const sucios = PASOS.replace('export function createWorld', 'let ocupado = false;\n\nexport function createWorld')
			.replace("console.log('el handler imprime');", "if (ocupado) throw new Error('ocupado');\n\t\t\tocupado = true;")
			.replace(/(throw new Error\(`saludo.*\n)/, '$1\t\t\tocupado = false;\n');
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), sucios);
		const r = await jobs([mutante('m1', (f) => void (f.scenarios[0].examples[0].saludo = 'Chau'))]);
		expect(r.m1).toMatchObject({ outcome: 'test_failure', error: '' });
	});

	it('la suite sin mutar corre cuando el hilo del mutante ya terminó: lo que dejó tomado queda libre', async () => {
		const conLock = PASOS.replace("import { appendFileSync } from 'node:fs';", "import { appendFileSync } from 'node:fs';\nimport { DatabaseSync } from 'node:sqlite';\n\nconst db = new DatabaseSync('lock.db');")
			.replace("console.log('el handler imprime');", "db.exec('BEGIN EXCLUSIVE');")
			.replace(/(throw new Error\(`saludo.*\n)/, "$1\t\t\tdb.exec('ROLLBACK');\n");
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), conLock);
		const chau = (f: typeof IR) => void (f.scenarios[0].examples[0].saludo = 'Chau');
		const r = await jobs([mutante('m1', chau), mutante('m2', chau)]);
		expect([r.m1, r.m2].map((x) => [x.outcome, x.error])).toEqual([['test_failure', ''], ['test_failure', '']]);
	});

	it('lo que los pasos dejan para limpiar apenas termina el escenario corre antes de que el hilo se descarte', async () => {
		const limpian = PASOS.replace("import { appendFileSync } from 'node:fs';", "import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';").replace(
			"return { nombre: '' };",
			"const dir = mkdtempSync('escenario-');\n\tsetImmediate(() => rmSync(dir, { recursive: true }));\n\treturn { nombre: '' };"
		);
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), limpian);
		const r = await jobs([mutante('m1', (f) => void (f.scenarios[0].examples[0].saludo = 'Chau')), mutante('m2'), mutante('m3')]);
		expect([r.m1.outcome, r.m2.outcome, r.m3.outcome]).toEqual(['test_failure', 'test_success', 'test_success']);
		expect(readdirSync(proyecto).filter((d) => d.startsWith('escenario-'))).toEqual([]);
	});

	it('un mutante que sobrevive descarta el hilo: corrió toda la suite y lo que retuvo no llega al siguiente', async () => {
		const r = await jobs([mutante('m1'), mutante('m2'), mutante('m3', (f) => void (f.scenarios[0].examples[0].saludo = 'Chau'))]);
		expect([r.m1.outcome, r.m2.outcome, r.m3.outcome]).toEqual(['test_success', 'test_success', 'test_failure']);
		// The fourth is the unmutated run that m3's failure asks for.
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n'.repeat(4));
	});

	// Every execution retains about 40 MB in the module: several jobs exhaust a thread that one job fits in.
	const RETIENE = PASOS.replace('export function createWorld', 'const retenido: number[][] = [];\n\nexport function createWorld').replace(
		"while (nombre === 'Bucle');",
		"do retenido.push(new Array(5_000_000).fill(1.5)); while (nombre === 'Gigante');"
	);

	it('un hilo sin memoria por lo que retuvieron los mutantes anteriores repite el mutante en un hilo nuevo', async () => {
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), RETIENE);
		const ids = Array.from({ length: 8 }, (_, i) => `m${i + 1}`);
		const r = await jobs(ids.map((id) => mutante(id, (f) => void (f.scenarios[0].examples[0].saludo = 'Chau'))), { NODE_OPTIONS: '--max-old-space-size=150' });
		expect(ids.map((id) => r[id].outcome)).toEqual(ids.map(() => 'test_failure'));
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8').length).toBeGreaterThan('carga\n'.length);
	});

	it('un mutante que agota la memoria también en un hilo nuevo es infrastructure_error, y el worker sigue', async () => {
		writeFileSync(join(proyecto, 'acceptance/steps/index.ts'), RETIENE);
		const chau = (f: typeof IR) => void (f.scenarios[0].examples[0].saludo = 'Chau');
		const r = await jobs([mutante('m0', chau), mutante('m1', (f) => void (f.scenarios[0].examples[0].nombre = 'Gigante')), mutante('m2', chau)], { NODE_OPTIONS: '--max-old-space-size=150' });
		expect(r.m1).toMatchObject({ outcome: 'infrastructure_error' });
		expect(r.m1.error).toContain('ERR_WORKER_OUT_OF_MEMORY');
		expect(r.m2).toMatchObject({ outcome: 'test_failure' });
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n'.repeat(4));
	});

	it('un escenario que el IR mutado ya no tiene con ese nombre es test_failure, como en el test generado', async () => {
		const r = await jobs([mutante('m1', (f) => void (f.scenarios[1].name = 'Otro'))]);
		expect(r.m1).toMatchObject({ outcome: 'test_failure' });
		expect(r.m1.output).toContain('El IR no tiene el escenario 1 "Sin nombre"');
	});

	it('un mutante que no termina es infrastructure_error al vencer su timeout, y el worker sigue con el job siguiente', async () => {
		const r = await jobs([mutante('m1', (f) => void (f.scenarios[0].examples[0].nombre = 'Bucle'), '300ms'), mutante('m2')]);
		expect(r.m1).toMatchObject({ outcome: 'infrastructure_error', error: 'timeout 300ms' });
		expect(r.m2).toMatchObject({ outcome: 'test_success' });
	});

	it('lo que imprime un handler va al output del job, no al stdout del protocolo', async () => {
		const r = await jobs([mutante('m1')]);
		expect(r.m1.output).toContain('el handler imprime');
	});

	it('ejecuta primero el escenario/ejemplo mutado antes que los sin cambios para cortar rápido', async () => {
		const ejecutados: string[] = [];
		const rt = crearRuntime({
			describe: () => {},
			it: () => {},
			createWorld: () => ({}),
			steps: [
				{
					pattern: /^paso (.+)$/,
					run: (_w, nombre) => {
						ejecutados.push(nombre);
						if (nombre === 'mutado') throw new Error('boom');
					}
				}
			]
		});
		const base = {
			name: 'Demo',
			background: [],
			scenarios: [
				{ name: 'Uno', steps: [{ keyword: 'Then', text: 'paso uno' }], examples: [] },
				{ name: 'Dos', steps: [{ keyword: 'Then', text: 'paso dos' }], examples: [] }
			]
		};
		const mutado = {
			name: 'Demo',
			background: [],
			scenarios: [
				{ name: 'Uno', steps: [{ keyword: 'Then', text: 'paso uno' }], examples: [] },
				{ name: 'Dos', steps: [{ keyword: 'Then', text: 'paso mutado' }], examples: [] }
			]
		};
		expect(() => rt.runFeature(base, mutado)).toThrow('boom');
		// Scenario 1 ('Dos') was mutated so it ran first and aborted before scenario 0 ('Uno').
		expect(ejecutados).toEqual(['mutado']);
	});

	it('memoriza la búsqueda de steps repetidos en dispatch y preserva mtime cuando generate no cambia nada', () => {
		let llamadas = 0;
		const pasos = [{ pattern: /^valor (.+)$/, run: (_w: object, n: string) => void (llamadas += Number(n)) }];
		ejecutarPaso(pasos, {}, { keyword: 'Then', text: 'valor <n>' }, { n: '3' });
		ejecutarPaso(pasos, {}, { keyword: 'Then', text: 'valor <n>' }, { n: '3' });
		expect(llamadas).toBe(6);

		const irPath = join(proyecto, 'acceptance/generated/ir/saludo.json');
		const outDir = join(proyecto, 'acceptance/generated');
		const [testFile] = generate(irPath, outDir, { featuresDir: 'features', generatedSuffix: '.acceptance.test.ts' });
		const viejo = Date.now() / 1000 - 120;
		utimesSync(testFile, viejo, viejo);
		const mtimeAntes = statSync(testFile).mtimeMs;
		generate(irPath, outDir, { featuresDir: 'features', generatedSuffix: '.acceptance.test.ts' });
		expect(statSync(testFile).mtimeMs).toBe(mtimeAntes);
	});
});

describe('acceptance-mutate on a Blood project, with a fake blood', () => {
	const PUENTE = 'tests/acceptance/generated/equivalence_bridge_tests.blood';
	const MODULO = 'tests/acceptance/equivalence_tests.blood';

	/** The Blood preset's acceptance paths, with the fake npm as the generate command so no feature is parsed. */
	function configBlood(): void {
		const acceptance = {
			...(configEjemplo().acceptance as object),
			generatedDir: 'tests/acceptance/generated',
			generatedSuffix: '_acceptance_tests.blood',
			stepsModule: 'tests/acceptance/steps_tests.blood',
			runCommand: ['blood', 'test'],
			equivalenceModule: MODULO
		};
		config = escribirConfig(config, configEjemplo({ acceptance }));
		mkdirSync(join(proyecto, 'tests/acceptance/generated'), { recursive: true });
		writeFileSync(join(proyecto, 'package.blood'), 'Package {\n    name: "calc"\n}\n');
	}

	/** A fake blood that logs its arguments and BLOOD_NO_VERDICT_CACHE, writes `respuesta` where the bridge reads it and exits with `codigo`. */
	function bloodFalso(codigo: number, respuesta = '[1]'): void {
		const ruta = join(raiz, 'bin', 'blood');
		writeFileSync(
			ruta,
			`#!/bin/bash\nprintf '%s\\n' "$@" "BLOOD_NO_VERDICT_CACHE=$BLOOD_NO_VERDICT_CACHE" >> "${raiz}/blood.log"\n[ -f "$2" ] && cp "$2" "${raiz}/puente.blood"\n[ -n "$BDD_PIPELINE_EQUIVALENCE_OUT" ] && echo '${respuesta}' > "$BDD_PIPELINE_EQUIVALENCE_OUT"\nexit ${codigo}\n`
		);
		chmodSync(ruta, 0o755);
	}

	const filtrar = () =>
		spawnSync(process.execPath, ['tmp/mutation-equivalence.mjs'], {
			cwd: proyecto,
			encoding: 'utf8',
			input: JSON.stringify({ feature: { name: 'f', scenarios: [] }, candidates: [] }),
			env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}` }
		});

	beforeEach(configBlood);

	it('a missing .blood equivalence module stops the run naming it, before the mutator', () => {
		const r = correr(['una.feature']);
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(`bdd-pipeline: no encontré el módulo de equivalencias ${MODULO}`);
		expect(registro('bb')).toEqual([]);
	});

	it('the filter of a .blood module runs a bridge test with blood, without the verdict cache, and answers with what it wrote', () => {
		writeFileSync(join(proyecto, MODULO), 'namespace calc.equivalence\n\npub fn is_equivalent(feature: calc.acceptance_generated.runtime.Feature, candidate: calc.acceptance_generated.runtime.Candidate) -> bool { true }\n');
		bloodFalso(0);
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(existsSync(join(proyecto, PUENTE))).toBe(false);

		const r = filtrar();
		expect(r.stdout).toBe('[1]\n');
		expect(r.status).toBe(0);
		expect(registro('blood')).toEqual(['test', PUENTE, 'BLOOD_NO_VERDICT_CACHE=1']);
		const puente = readFileSync(join(raiz, 'puente.blood'), 'utf8');
		expect(puente).toContain('namespace calc.acceptance_generated.equivalence_bridge\n');
		expect(puente).toContain('if calc.equivalence.is_equivalent(input.feature, input.candidates[i]) { found.push(i) }');
		expect(existsSync(join(proyecto, PUENTE))).toBe(false);
	});

	it('an is_equivalent that declares fails is called with ?', () => {
		writeFileSync(join(proyecto, MODULO), 'namespace calc.eq\n\npub fn is_equivalent(f: F, c: C) -> bool needs { std.sys.Fs } fails { std.Malformed } { true }\n');
		bloodFalso(0);
		correr(['una.feature']);
		filtrar();
		expect(readFileSync(join(raiz, 'puente.blood'), 'utf8')).toContain('if calc.eq.is_equivalent(input.feature, input.candidates[i])? { found.push(i) }');
	});

	it.each([2, 1])('a bridge run that exits %s fails the filter, says why and leaves no bridge', (codigo) => {
		writeFileSync(join(proyecto, MODULO), 'namespace calc.equivalence\n');
		bloodFalso(codigo);
		correr(['una.feature']);
		const r = filtrar();
		expect(r.status).toBe(1);
		expect(r.stdout).toBe('');
		expect(r.stderr).toContain(`blood test ${PUENTE} terminó con ${codigo}`);
		expect(existsSync(join(proyecto, PUENTE))).toBe(false);
	});

	it('a bridge that passes without writing an answer fails the filter', () => {
		writeFileSync(join(proyecto, MODULO), 'namespace calc.equivalence\n');
		writeFileSync(join(raiz, 'bin', 'blood'), '#!/bin/bash\nexit 0\n');
		chmodSync(join(raiz, 'bin', 'blood'), 0o755);
		correr(['una.feature']);
		expect(filtrar().status).toBe(1);
	});

	it('the run removes a bridge that a killed filter left', () => {
		writeFileSync(join(proyecto, MODULO), 'namespace calc.equivalence\n');
		writeFileSync(join(proyecto, PUENTE), '');
		expect(correr(['una.feature']).codigo).toBe(0);
		expect(existsSync(join(proyecto, PUENTE))).toBe(false);
	});

	describe('the runner worker', () => {
		function job(codigo: number, sinMutar = 0) {
			writeFileSync(join(raiz, 'bin', 'blood'), `#!/bin/bash\nprintf '%s\\n' "$@" >> "${raiz}/blood.log"\n[ -n "$ACCEPTANCE_IR" ] && exit ${codigo}\nexit ${sinMutar}\n`);
			chmodSync(join(raiz, 'bin', 'blood'), 0o755);
			const r = spawnSync(process.execPath, [WORKER], {
				cwd: proyecto,
				encoding: 'utf8',
				input: `${JSON.stringify({ id: 'm1', feature_json: 'x.json', generated_dir: 'tests/acceptance/generated' })}\n`,
				env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, ACCEPTANCE_FEATURE: 'suma' }
			});
			return JSON.parse(r.stdout) as { outcome: string; error: string };
		}

		it('runs blood test with the feature file appended', () => {
			job(0);
			expect(registro('blood')).toEqual(['test', 'tests/acceptance/generated/suma_acceptance_tests.blood']);
		});

		it('only exit 1 kills a mutant', () => {
			expect(job(1)).toMatchObject({ outcome: 'test_failure', error: '' });
			expect(job(0)).toMatchObject({ outcome: 'test_success' });
		});

		it.each([2, 3])('exit %s is an infrastructure error of the run', (codigo) => {
			expect(job(codigo)).toMatchObject({ outcome: 'infrastructure_error', error: `blood test terminó con ${codigo}` });
		});
	});
});
