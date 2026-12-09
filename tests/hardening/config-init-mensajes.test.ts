import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig, encontrarConfig, expandir, rutaDeCheckout } from '../../src/config.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig } from '../apoyo.ts';

let dir: string;

beforeEach(() => {
	dir = directorioTemporal();
});

describe('hardening: exact config error messages', () => {
	it('names the tool when no config is found', () => {
		delete process.env.BDD_PIPELINE_CONFIG;
		expect(() => encontrarConfig(dir)).toThrow(/^bdd-pipeline: no encontré bdd-pipeline\.config\.json /);
	});

	it('names the tool and the file when the config is not valid JSON', () => {
		const archivo = join(dir, 'bdd-pipeline.config.json');
		writeFileSync(archivo, '{ no json');
		expect(() => cargarConfig(archivo)).toThrow(/^bdd-pipeline: .+ no es JSON válido: /);
	});

	it('names the tool and the file when sections are missing', () => {
		const archivo = join(dir, 'bdd-pipeline.config.json');
		writeFileSync(archivo, '{}');
		expect(() => cargarConfig(archivo)).toThrow(/^bdd-pipeline: .+ le faltan las secciones: /);
	});
});

describe('hardening: init package template', () => {
	it('writes the package template with the feature placeholder heading', () => {
		spawnSync('git', ['init', '-q'], { cwd: dir });
		const r = spawnSync(process.execPath, [CLI, 'init'], { cwd: dir, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: '' } });
		expect(r.status).toBe(0);
		expect(readFileSync(join(dir, 'docs/pipeline/paquete.plantilla.md'), 'utf8').startsWith('# <feature>\n')).toBe(true);
		expect(readFileSync(join(dir, 'docs/pipeline/paquete.plantilla.md'), 'utf8')).toContain('- L1 (<date>): the user');
	});
});

describe('hardening: waitMinutes message and template expansion', () => {
	it('the hook.waitMinutes error names the tool', () => {
		const archivo = escribirConfig(join(dir, 'c.json'), configEjemplo({ hook: { waitMinutes: 0 } }));
		expect(() => cargarConfig(archivo)).toThrow(/^bdd-pipeline: hook\.waitMinutes 0 no es un número de minutos mayor que 0$/);
	});

	it('a variable name may contain a dash', () => {
		expect(expandir('{{mi-var}}', { vars: { 'mi-var': 'x' } })).toBe('x');
	});

	it('an undefined variable is a named error, also under a null parent', () => {
		expect(() => expandir('{{faltante}}', {})).toThrow(/^bdd-pipeline: la plantilla usa \{\{faltante\}\}, que no está definido$/);
		expect(() => expandir('{{a.b}}', { a: null })).toThrow(/^bdd-pipeline: la plantilla usa \{\{a\.b\}\}, que no está definido$/);
	});

	it('a variable that uses itself is a named error', () => {
		expect(() => expandir('{{x}}', { vars: { x: '{{x}}' } })).toThrow(/^bdd-pipeline: \{\{x\}\} se usa a sí mismo$/);
	});
});

describe('hardening: checkout base outside a standard git layout', () => {
	it('a repository with a separate git dir keeps the config directory as the base', () => {
		const app = join(dir, 'app');
		mkdirSync(app);
		spawnSync('git', ['init', '-q', '--separate-git-dir', join(dir, 'gitdir'), app]);
		const archivo = escribirConfig(join(app, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), mainCheckout: '.', worktree: 'app' } }));
		const config = cargarConfig(archivo);
		expect(rutaDeCheckout(config, config.paths.mainCheckout)).toBe(app);
	});
});
