import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig, encontrarConfig, expandir, rutaDelProyecto } from '../src/config.ts';
import { configEjemplo, directorioTemporal, EJEMPLO, escribirConfig } from './apoyo.ts';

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
