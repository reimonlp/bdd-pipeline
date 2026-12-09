import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig, encontrarConfig } from '../../src/config.ts';
import { CLI, directorioTemporal } from '../apoyo.ts';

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
	});
});
