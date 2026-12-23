import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, directorioTemporal } from './apoyo.ts';
import { proyectoDeAceptacion } from './proyecto-de-aceptacion.ts';

const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');
const RUNTIME = resolve('src/acceptance/runtime.ts');

let proyecto: string;
let config: string;

function generar(...args: string[]) {
	const r = spawnSync(process.execPath, [CLI, 'generate', ...args], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: config } });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

function vitest(env: Record<string, string> = {}) {
	const r = spawnSync('npx', ['vitest', 'run', '--project', 'acceptance'], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, ...env } });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

const leer = (ruta: string) => readFileSync(join(proyecto, ruta), 'utf8');

beforeEach(() => {
	proyecto = directorioTemporal();
	config = proyectoDeAceptacion(proyecto);
});

describe.skipIf(!existsSync(APS))('generate', () => {
	it('parsea cada feature a IR y escribe su entrypoint, que importa el runtime generado', () => {
		const r = generar();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe('acceptance: 1 features generados en acceptance/generated\n');
		expect(leer('acceptance/generated/saludo.acceptance.test.ts')).toBe(
			[
				'// Generado por acceptance/generator.ts. No editar.',
				"import { describe } from 'vitest';",
				"import { loadFeature, scenario } from './runtime';",
				'',
				'const feature = loadFeature(new URL("./ir/saludo.json", import.meta.url));',
				'',
				'describe("Saludo", () => {',
				'\tscenario(feature, 0, "Saludar");',
				'\tscenario(feature, 1, "Sin nombre");',
				'});',
				''
			].join('\n')
		);
		expect(JSON.parse(leer('acceptance/generated/ir/saludo.json')).scenarios).toHaveLength(2);
	});

	it('el runtime generado une el runtime de bdd-pipeline con el vitest y los step handlers del proyecto', () => {
		generar();
		expect(leer('acceptance/generated/runtime.ts')).toBe(
			[
				'// Generado por bdd-pipeline generate. No editar.',
				"import { describe, it } from 'vitest';",
				'import { createWorld, steps } from "../steps/index.ts";',
				`import { crearRuntime } from ${JSON.stringify(RUNTIME)};`,
				'',
				'export const { loadFeature, scenario, runExecution } = crearRuntime({ describe, it, createWorld, steps });',
				''
			].join('\n')
		);
	});

	it('escribe la metadata del entrypoint con la ruta del feature y el hash del test generado', () => {
		generar();
		const metadata = JSON.parse(leer('acceptance/generated/metadata/features-saludo-feature.json'));
		expect(metadata).toMatchObject({
			schema_version: 1,
			feature_path: 'features/saludo.feature',
			ir_path: 'acceptance/generated/ir/saludo.json',
			hash_scope: 'generated_files',
			generated_files: ['acceptance/generated/saludo.acceptance.test.ts']
		});
		expect(metadata.implementation_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	it('los tests generados corren bajo el Vitest del proyecto, con el Background y los ejemplos', () => {
		generar();
		const r = vitest();
		expect(r.salida).toContain('3 passed');
		expect(r.codigo).toBe(0);
	});

	it('ACCEPTANCE_IR cambia el IR que corren, sin regenerar (el runner de mutación)', () => {
		generar();
		const ir = JSON.parse(leer('acceptance/generated/ir/saludo.json'));
		ir.scenarios[0].examples[1].saludo = 'Chau Luis';
		const mutado = join(proyecto, 'mutado.json');
		writeFileSync(mutado, JSON.stringify(ir));
		const r = vitest({ ACCEPTANCE_IR: mutado });
		expect(r.salida).toContain('saludo Chau Luis, esperaba Hola Luis');
		expect(r.codigo).toBe(1);
	});

	it('--silent, que pasan las configs de otros proyectos, genera lo mismo y dice lo mismo', () => {
		expect(generar('--silent')).toEqual({ codigo: 0, stdout: 'acceptance: 1 features generados en acceptance/generated\n', stderr: '' });
		expect(readdirSync(join(proyecto, 'acceptance/generated')).sort()).toEqual(['ir', 'metadata', 'runtime.ts', 'saludo.acceptance.test.ts']);
	});

	it('borra lo generado antes y vuelve a generar', () => {
		generar();
		writeFileSync(join(proyecto, 'acceptance/generated/viejo.acceptance.test.ts'), '');
		generar();
		expect(readdirSync(join(proyecto, 'acceptance/generated')).sort()).toEqual(['ir', 'metadata', 'runtime.ts', 'saludo.acceptance.test.ts']);
	});

	it('la config decide los features, el directorio generado, el sufijo y el módulo de pasos', () => {
		proyecto = directorioTemporal();
		config = proyectoDeAceptacion(proyecto, { featuresDir: 'specs', generatedDir: 'gen/acc', generatedSuffix: '.spec.ts', stepsModule: 'acceptance/steps' });
		spawnSync('mv', ['features', 'specs'], { cwd: proyecto });
		expect(generar().codigo).toBe(0);
		expect(existsSync(join(proyecto, 'gen/acc/saludo.spec.ts'))).toBe(true);
		expect(leer('gen/acc/runtime.ts')).toContain('import { createWorld, steps } from "../../acceptance/steps";');
		expect(JSON.parse(leer('gen/acc/metadata/specs-saludo-feature.json'))).toMatchObject({ feature_path: 'specs/saludo.feature', ir_path: 'gen/acc/ir/saludo.json' });
	});

	it('un feature que no parsea corta la generación con error', () => {
		writeFileSync(join(proyecto, 'features', 'roto.feature'), 'esto no es gherkin\n');
		expect(generar().codigo).not.toBe(0);
	});

	it('una segunda generación sin cambios en los features no vuelve a invocar bb', () => {
		expect(generar().codigo).toBe(0);
		const irMtimeAntes = readFileSync(join(proyecto, 'acceptance/generated/ir/saludo.json'), 'utf8');
		const bin = join(proyecto, 'bin');
		spawnSync('mkdir', ['-p', bin]);
		writeFileSync(join(bin, 'bb'), '#!/bin/bash\necho "bb no debía correr" >&2\nexit 99\n');
		spawnSync('chmod', ['+x', join(bin, 'bb')]);
		const r = spawnSync(process.execPath, [CLI, 'generate'], {
			cwd: proyecto,
			encoding: 'utf8',
			env: { ...process.env, BDD_PIPELINE_CONFIG: config, PATH: `${bin}:${process.env.PATH}` }
		});
		expect(r.status).toBe(0);
		expect(readFileSync(join(proyecto, 'acceptance/generated/ir/saludo.json'), 'utf8')).toBe(irMtimeAntes);
	});

	it.each(['saludo.acceptance.test.ts', 'ir/saludo.json', 'metadata/features-saludo-feature.json'])('regenera %s cuando no es el que escribió la última generación', (salida) => {
		generar();
		const ruta = join(proyecto, 'acceptance/generated', salida);
		const correcto = readFileSync(ruta, 'utf8');
		writeFileSync(ruta, correcto.replaceAll('Saludar', 'Otro').replaceAll('saludo', 'viejo'));
		expect(generar().codigo).toBe(0);
		expect(readFileSync(ruta, 'utf8')).toBe(correcto);
	});

	it('cuando hay varios features nuevos o cambiados los parsea en una sola invocación de bb', () => {
		const segundo = readFileSync(join(proyecto, 'features/saludo.feature'), 'utf8').replace('Feature: Saludo', 'Feature: Despedida');
		writeFileSync(join(proyecto, 'features/despedida.feature'), segundo);
		const bin = join(proyecto, 'bin');
		const realBb = spawnSync('which', ['bb'], { encoding: 'utf8' }).stdout.trim();
		const log = join(proyecto, 'bb-calls.log');
		spawnSync('mkdir', ['-p', bin]);
		writeFileSync(join(bin, 'bb'), `#!/bin/bash\necho call >> ${JSON.stringify(log)}\nexec ${JSON.stringify(realBb)} "$@"\n`);
		spawnSync('chmod', ['+x', join(bin, 'bb')]);
		const r = spawnSync(process.execPath, [CLI, 'generate'], {
			cwd: proyecto,
			encoding: 'utf8',
			env: { ...process.env, BDD_PIPELINE_CONFIG: config, PATH: `${bin}:${process.env.PATH}` }
		});
		expect(r.status).toBe(0);
		expect(existsSync(join(proyecto, 'acceptance/generated/despedida.acceptance.test.ts'))).toBe(true);
		expect(existsSync(join(proyecto, 'acceptance/generated/saludo.acceptance.test.ts'))).toBe(true);
		expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1);
	});
});

