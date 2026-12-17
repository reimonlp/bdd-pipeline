import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig } from './apoyo.ts';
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
		expect(r.salida).toBe('uso: npm run acceptance:mutate -- <feature> [--level hard|soft|full] [--workers n]\n');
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
	function job(linea: object): Promise<Record<string, unknown>> {
		return new Promise((resolver) => {
			const proceso = spawn(process.execPath, [WORKER], {
				cwd: proyecto,
				env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, ACCEPTANCE_FEATURE: 'una' }
			});
			let salida = '';
			proceso.stdout.on('data', (t) => (salida += String(t)));
			proceso.on('close', () => resolver(JSON.parse(salida.trim())));
			proceso.stdin.end(`${JSON.stringify(linea)}\n`);
		});
	}

	it('corre el test generado del feature con el IR mutado y avisa el resultado', async () => {
		falso('npx', 0, ['ACCEPTANCE_IR']);
		const r = await job({ id: 'm1', feature_json: 'tmp/m1.json', generated_dir: 'acceptance/generated' });
		expect(r).toMatchObject({ id: 'm1', outcome: 'test_success', error: '' });
		expect(registro('npx')).toEqual(['vitest', 'run', '--project', 'acceptance', 'acceptance/generated/una.acceptance.test.ts', `ACCEPTANCE_IR=${join(proyecto, 'tmp/m1.json')}`]);
	});

	it('un test que falla es test_failure', async () => {
		falso('npx', 1);
		expect(await job({ id: 'm2', feature_json: 'x.json', generated_dir: 'g' })).toMatchObject({ outcome: 'test_failure' });
	});

	it('la config decide el comando de los tests y el sufijo del test generado', async () => {
		falso('corredor');
		const acceptance = { ...(configEjemplo().acceptance as object), runCommand: ['corredor', '--uno'], generatedSuffix: '.spec.ts' };
		config = escribirConfig(config, configEjemplo({ acceptance }));
		await job({ id: 'm3', feature_json: 'x.json', generated_dir: 'g' });
		expect(registro('corredor')).toEqual(['--uno', 'g/una.spec.ts']);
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

	it('corre cada IR mutado sin Vitest y con los pasos cargados una sola vez: el original pasa y un valor que el handler verifica falla', async () => {
		const chau = (f: typeof IR) => void (f.scenarios[0].examples[1].saludo = 'Chau Luis');
		const r = await jobs([mutante('m1', chau), mutante('m2', chau), mutante('m3')]);
		for (const id of ['m1', 'm2']) {
			expect(r[id]).toMatchObject({ outcome: 'test_failure', error: '' });
			expect(r[id].output).toContain('saludo Chau Luis, esperaba Hola Luis');
		}
		expect(r.m3).toMatchObject({ outcome: 'test_success', error: '' });
		expect(registro('npx')).toEqual([]);
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n');
	});

	it('un mutante que sobrevive descarta el hilo: corrió toda la suite y lo que retuvo no llega al siguiente', async () => {
		const r = await jobs([mutante('m1'), mutante('m2'), mutante('m3', (f) => void (f.scenarios[0].examples[0].saludo = 'Chau'))]);
		expect([r.m1.outcome, r.m2.outcome, r.m3.outcome]).toEqual(['test_success', 'test_success', 'test_failure']);
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n'.repeat(3));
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
		expect(readFileSync(join(proyecto, 'cargas.log'), 'utf8')).toBe('carga\n'.repeat(3));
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
