import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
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
