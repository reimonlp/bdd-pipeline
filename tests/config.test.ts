import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig, encontrarConfig, expandir, rutaDeCheckout, rutaDelProyecto } from '../src/config.ts';
import { configEjemplo, directorioTemporal, EJEMPLO, escribirConfig, git, repoNuevo } from './apoyo.ts';

let raiz: string;
const entorno = { ...process.env };

beforeEach(() => {
	raiz = directorioTemporal();
	delete process.env.BDD_PIPELINE_CONFIG;
	delete process.env.CLAUDE_PROJECT_DIR;
});

afterEach(() => {
	process.env = { ...entorno };
});

describe('finding the config', () => {
	it('BDD_PIPELINE_CONFIG wins', () => {
		process.env.BDD_PIPELINE_CONFIG = EJEMPLO;
		expect(encontrarConfig(raiz)).toBe(EJEMPLO);
	});

	it('walks up from the working directory to the project root', () => {
		const ruta = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo());
		mkdirSync(join(raiz, 'a/b'), { recursive: true });
		expect(encontrarConfig(join(raiz, 'a/b'))).toBe(ruta);
	});

	it('a preferred directory (the hook passes CLAUDE_PROJECT_DIR) goes before the working directory', () => {
		const preferida = join(raiz, 'proyecto');
		mkdirSync(preferida);
		const ruta = escribirConfig(join(preferida, 'bdd-pipeline.config.json'), configEjemplo());
		escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo());
		expect(encontrarConfig(raiz, preferida)).toBe(ruta);
	});

	it('without a config it says where it looked', () => {
		expect(() => encontrarConfig(raiz)).toThrow(/bdd-pipeline\.config\.json/);
	});
});

describe('paths', () => {
	it('~ is the HOME of the moment and a relative path is relative to the config file', () => {
		process.env.HOME = join(raiz, 'casa');
		const config = cargarConfig(escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ paths: { worktree: 'otro/wt' } })));
		expect(rutaDelProyecto(config, config.paths.mainCheckout)).toBe(join(raiz, 'casa/Work/tareas-hogar'));
		expect(rutaDelProyecto(config, config.paths.worktree)).toBe(join(raiz, 'otro/wt'));
	});

	describe('from a linked git worktree', () => {
		/** A main checkout at raiz/app with the config committed, and linked worktrees of it. */
		function proyecto(worktree: string): string {
			const app = join(raiz, 'app');
			repoNuevo(app);
			escribirConfig(join(app, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), mainCheckout: '.', worktree } }));
			git(app, 'add', '-A');
			git(app, 'commit', '-q', '-m', 'config');
			return realpathSync(app);
		}

		it('the pipeline worktree names the main checkout and itself as from the main checkout', () => {
			const app = proyecto('../app-wt');
			git(app, 'worktree', 'add', '-q', '-b', 'wt/pipeline', join(raiz, 'app-wt'));
			const config = cargarConfig(join(raiz, 'app-wt/bdd-pipeline.config.json'));
			expect(rutaDeCheckout(config, config.paths.mainCheckout)).toBe(app);
			expect(rutaDeCheckout(config, config.paths.worktree)).toBe(join(app, '../app-wt'));
		});

		it('every other relative path, such as a tool, stays relative to the worktree copy of the config', () => {
			proyecto('../app-wt');
			git(join(raiz, 'app'), 'worktree', 'add', '-q', '-b', 'wt/pipeline', join(raiz, 'app-wt'));
			const config = cargarConfig(join(raiz, 'app-wt/bdd-pipeline.config.json'));
			expect(rutaDelProyecto(config, 'tools/mutator')).toBe(join(raiz, 'app-wt/tools/mutator'));
		});

		it('a linked worktree that is not the pipeline worktree keeps its own "."', () => {
			proyecto('../app-wt');
			git(join(raiz, 'app'), 'worktree', 'add', '-q', '-b', 'otra', join(raiz, 'otro'));
			const config = cargarConfig(join(raiz, 'otro/bdd-pipeline.config.json'));
			expect(rutaDeCheckout(config, config.paths.mainCheckout)).toBe(join(raiz, 'otro'));
		});
	});

	it('a missing section is an error that names it', () => {
		const sinRamas = configEjemplo();
		delete sinRamas.branches;
		expect(() => cargarConfig(escribirConfig(join(raiz, 'c.json'), sinRamas))).toThrow(/branches/);
	});

	it('acceptance.mutationWorkers that is not a positive integer is an error', () => {
		for (const workers of [0, 1.5, '2']) {
			const config = configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationWorkers: workers } });
			expect(() => cargarConfig(escribirConfig(join(raiz, 'c.json'), config))).toThrow(`bdd-pipeline: acceptance.mutationWorkers ${JSON.stringify(workers)} no es un entero mayor que 0`);
		}
	});

	it('an unknown acceptance.mutationRunner is an error that names the valid ones', () => {
		const config = configEjemplo({ acceptance: { ...(configEjemplo().acceptance as object), mutationRunner: 'inprocess' } });
		expect(() => cargarConfig(escribirConfig(join(raiz, 'c.json'), config))).toThrow('bdd-pipeline: acceptance.mutationRunner "inprocess" no es process ni in-process');
	});

	it('invalid JSON is an error that names the file', () => {
		writeFileSync(join(raiz, 'c.json'), '{');
		expect(() => cargarConfig(join(raiz, 'c.json'))).toThrow(/c\.json/);
	});
});

describe('templates', () => {
	it('replaces {{name}} and {{a.b}}, and expands variables that use other variables', () => {
		const valores = { tools: { mutator: '~/m' }, file: 'x.ts', vars: { t: 'run {{file}}', c: '{{t}} --coverage' } };
		expect(expandir('{{tools.mutator}} {{c}}', valores)).toBe('~/m run x.ts --coverage');
	});

	it('expands a variable named as {{vars.x}} too, so an agent slot may name a project var', () => {
		const valores = { vars: { coreDir: 'tools', crap: 'crapper sobre `{{vars.coreDir}}`' } };
		expect(expandir('3. {{vars.crap}}', valores)).toBe('3. crapper sobre `tools`');
	});

	it('a variable that names itself through {{vars.x}} is an error', () => {
		expect(() => expandir('{{vars.a}}', { vars: { a: 'x {{b}}', b: '{{vars.a}}' } })).toThrow(/a sí mismo/);
	});

	it('leaves single braces alone (awk and bash groups use them)', () => {
		expect(expandir("awk '{ x = 1 }' && { a; }", {})).toBe("awk '{ x = 1 }' && { a; }");
	});

	it('an unknown name is an error, not an empty string', () => {
		expect(() => expandir('{{nada}}', {})).toThrow(/nada/);
	});
});

describe('cargarConfig: what it accepts and the whole message of what it does not', () => {
	/** The example config with one value changed: `clave` is a path, as acceptance.mutationRunner; undefined removes it. */
	function con(clave: string, valor: unknown): string {
		const config = configEjemplo() as Record<string, unknown>;
		const partes = clave.split('.');
		const ultima = partes.pop() as string;
		const destino = partes.reduce<Record<string, unknown>>((d, parte) => (d[parte] ??= {}) as Record<string, unknown>, config);
		if (valor === undefined) delete destino[ultima];
		else destino[ultima] = valor;
		return escribirConfig(join(raiz, 'c.json'), config);
	}
	const errorDe = (archivo: string) => {
		try {
			cargarConfig(archivo);
			return undefined;
		} catch (error) {
			return (error as Error).message;
		}
	};
	const SECCIONES = ['paths', 'branches', 'roles', 'tools', 'acceptance', 'gate', 'models', 'commands', 'prompts', 'follow', 'hook'];

	it('gives the data of the file, where it is and its text', () => {
		const archivo = con('acceptance.mutationWorkers', 2);
		const texto = readFileSync(archivo, 'utf8');
		expect(cargarConfig(archivo)).toEqual({ ...(JSON.parse(texto) as object), archivo, texto });
	});

	it('names every missing section, in order; one that is not an object is missing', () => {
		const archivo = join(raiz, 'c.json');
		writeFileSync(archivo, '{}');
		expect(errorDe(archivo)).toBe(`bdd-pipeline: a ${archivo} le faltan las secciones: ${SECCIONES.join(', ')}`);
		for (const valor of [undefined, null, 'x', 3]) for (const seccion of SECCIONES) expect(errorDe(con(seccion, valor))).toBe(`bdd-pipeline: a ${archivo} le faltan las secciones: ${seccion}`);
	});

	it.each([
		['acceptance.mutationRunner', 'process'],
		['acceptance.mutationRunner', 'in-process'],
		['acceptance.mutationWorkers', 1],
		['hook.waitMinutes', 0.5],
		['hook.gateMinutes', 1],
		['gate.steps.build.reuse', true],
		['gate.steps.build.reuse', null],
		['gate.steps.build.reuse', 0],
		['gate.steps', undefined]
	])('accepts %s %j', (clave, valor) => {
		expect(errorDe(con(clave, valor))).toBeUndefined();
	});

	const MINUTOS = 'no es un número de minutos mayor que 0';
	it.each([
		['acceptance.mutationRunner', null, 'bdd-pipeline: acceptance.mutationRunner null no es process ni in-process'],
		['acceptance.mutationRunner', '', 'bdd-pipeline: acceptance.mutationRunner "" no es process ni in-process'],
		['acceptance.mutationWorkers', -1, 'bdd-pipeline: acceptance.mutationWorkers -1 no es un entero mayor que 0'],
		['acceptance.mutationWorkers', null, 'bdd-pipeline: acceptance.mutationWorkers null no es un entero mayor que 0'],
		...['waitMinutes', 'gateMinutes'].flatMap((c) => [0, -3, '5', null].map((v) => [`hook.${c}`, v, `bdd-pipeline: hook.${c} ${JSON.stringify(v)} ${MINUTOS}`])),
		['gate.steps.build.reuse', false, 'bdd-pipeline: gate.steps.build.reuse false no existe: el gate siempre reusa los archivos que ya pasaron; para repetirlos todos, borrá tmp/gate-pasos-<rol>.json']
	] as [string, unknown, string][])('refuses %s %j', (clave, valor, mensaje) => {
		expect(errorDe(con(clave, valor))).toBe(mensaje);
	});

	const LISTA = 'tiene que ser una lista no vacía de rutas no vacías';
	it.each([
		...['when.paths', 'inputs'].flatMap((clave) => ['src/', {}, [], [''], ['src/', ''], ['src/', 3], [null], null].map((v) => [clave, v, LISTA])),
		...['batch', 'parallel'].flatMap((clave) => ['true', 1, 0, null, []].map((v) => [clave, v, 'tiene que ser booleano']))
	] as [string, unknown, string][])('refuses the %s %j of a step, and names both', (clave, valor, forma) => {
		expect(errorDe(con(`gate.steps.build.${clave}`, valor))).toBe(`bdd-pipeline: el paso build: ${clave} ${forma}`);
	});

	it.each([
		['when.paths', ['src/']],
		['inputs', ['src', 'package.json']],
		['inputs', [' ']],
		['batch', true],
		['batch', false],
		['parallel', true],
		['parallel', false]
	])('accepts the %s %j of a step', (clave, valor) => {
		expect(errorDe(con(`gate.steps.build.${clave}`, valor))).toBeUndefined();
	});

	it('a `when` without paths is refused, also one that is not an object', () => {
		for (const when of [{}, false, 0, '', null]) expect(errorDe(con('gate.steps.build.when', when))).toBe(`bdd-pipeline: el paso build: when.paths ${LISTA}`);
	});

	it.each([['src/'], [{}], [3], [true], [false], [null], [['src/', 3]], [[null]]] as [unknown][])('refuses the untouched %j of a role, and names both', (valor) => {
		expect(errorDe(con('roles.skippable', { qa: { untouched: valor } }))).toBe('bdd-pipeline: roles.skippable.qa.untouched tiene que ser una lista de rutas');
	});

	it('a step that is null is refused, in its place among the others', () => {
		const deLosPasos = (steps: object) => errorDe(con('gate.steps', steps));
		expect(deLosPasos({ a: { command: 'x' }, b: null, c: { command: 'x', inputs: [] } })).toBe('bdd-pipeline: el paso b tiene que ser un objeto, no null');
		expect(deLosPasos({ a: { command: 'x', inputs: [] }, b: null })).toBe(`bdd-pipeline: el paso a: inputs ${LISTA}`);
		expect(deLosPasos({ '//': 'a comment', a: { command: 'x' } })).toBeUndefined();
	});

	it('looks at the untouched of every role', () => {
		expect(errorDe(con('roles.skippable', { core: { untouched: ['src/'] }, qa: { untouched: 'src/' } }))).toBe('bdd-pipeline: roles.skippable.qa.untouched tiene que ser una lista de rutas');
	});

	it.each([[['src/']], [['src/', 'package.json']], [[]], [['']], [undefined]])('accepts the untouched %j of a role', (valor) => {
		expect(errorDe(con('roles.skippable', { qa: { untouched: valor } }))).toBeUndefined();
	});

	it('of several faults in the steps says the first of the first step: when.paths, inputs, batch and parallel', () => {
		const mal = () => ({ command: 'x', when: { paths: [] }, inputs: [], batch: 'x', parallel: 'x' }) as Record<string, unknown>;
		const steps: Record<string, Record<string, unknown>> = { a: { command: 'x' }, b: mal(), c: mal() };
		const vistos: (string | undefined)[] = [];
		for (const [paso, clave] of ['b', 'c'].flatMap((n) => ['when', 'inputs', 'batch', 'parallel'].map((k) => [n, k]))) {
			vistos.push(errorDe(escribirConfig(join(raiz, 'c.json'), configEjemplo({ gate: { steps, roles: {} }, roles: { skippable: undefined } })))?.split(' ').slice(2, 5).join(' '));
			delete steps[paso][clave];
		}
		expect(vistos).toEqual(['b', 'c'].flatMap((n) => ['when.paths', 'inputs', 'batch', 'parallel'].map((k) => `paso ${n}: ${k}`)));
		expect(errorDe(escribirConfig(join(raiz, 'c.json'), configEjemplo({ gate: { steps, roles: {} }, roles: { skippable: undefined } })))).toBeUndefined();
	});

	it('the message of reuse false names the tmp folder of the config, or tmp without one', () => {
		const config = configEjemplo({ gate: { steps: { a: { command: 'x' }, b: { command: 'x', reuse: false } } }, paths: { tmp: 'otra/carpeta' } });
		const mensaje = (carpeta: string) => `bdd-pipeline: gate.steps.b.reuse false no existe: el gate siempre reusa los archivos que ya pasaron; para repetirlos todos, borrá ${carpeta}/gate-pasos-<rol>.json`;
		expect(errorDe(escribirConfig(join(raiz, 'c.json'), config))).toBe(mensaje('otra/carpeta'));
		config.paths.tmp = '';
		expect(errorDe(escribirConfig(join(raiz, 'c.json'), config))).toBe(mensaje(''));
		delete config.paths.tmp;
		expect(errorDe(escribirConfig(join(raiz, 'c.json'), config))).toBe(mensaje('tmp'));
	});

	it('with several faults says the first: the runner, the workers, reuse, the minutes to wait, those of the gate, and then the steps and the roles', () => {
		const config = configEjemplo({
			acceptance: { mutationRunner: 'x', mutationWorkers: 0 },
			hook: { waitMinutes: 0, gateMinutes: 0 },
			gate: { steps: { a: { command: 'x', reuse: false, batch: 1 } }, roles: { qa: { steps: [[]] } } },
			roles: { skippable: { qa: { maxChangedLines: -1 } }, parallel: 'x', handoff: 'x' }
		}) as Record<string, Record<string, any>>;
		const arreglos: [RegExp, () => unknown][] = [
			[/mutationRunner/, () => delete config.acceptance.mutationRunner],
			[/mutationWorkers/, () => delete config.acceptance.mutationWorkers],
			[/reuse/, () => delete config.gate.steps.a.reuse],
			[/waitMinutes/, () => delete config.hook.waitMinutes],
			[/gateMinutes/, () => delete config.hook.gateMinutes],
			[/batch/, () => delete config.gate.steps.a.batch],
			[/grupo paralelo/, () => (config.gate.roles.qa.steps = [])],
			[/maxChangedLines/, () => delete config.roles.skippable],
			[/roles\.parallel/, () => delete config.roles.parallel],
			[/roles\.handoff/, () => delete config.roles.handoff]
		];
		for (const [mensaje, arreglar] of arreglos) {
			expect(errorDe(escribirConfig(join(raiz, 'c.json'), config))).toMatch(mensaje);
			arreglar();
		}
		expect(errorDe(escribirConfig(join(raiz, 'c.json'), config))).toBeUndefined();
	});
});
