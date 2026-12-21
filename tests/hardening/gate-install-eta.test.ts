import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { argumentosDeEta } from '../../src/eta.ts';
import { registroRojo } from '../../src/gate.ts';
import { CLI, configEjemplo, directorioTemporal, EJEMPLO, escribirConfig } from '../apoyo.ts';

describe('registroRojo: un registro sin commit o sin paso de texto no cuenta', () => {
	it.each([
		['sin paso', { commit: 'abc', falla: 'x' }],
		['paso que no es texto', { commit: 'abc', paso: 3, falla: 'x' }],
		['sin commit', { paso: 'tests', falla: 'x' }]
	])('%s', (_caso, registro) => {
		const tmp = directorioTemporal();
		writeFileSync(join(tmp, 'gate-rojo-core'), JSON.stringify(registro));
		expect(registroRojo(tmp, 'core')).toBeUndefined();
	});

	it('con los dos, da commit, paso y la falla', () => {
		const tmp = directorioTemporal();
		writeFileSync(join(tmp, 'gate-rojo-core'), JSON.stringify({ commit: 'abc', paso: 'tests', falla: 'x' }));
		expect(registroRojo(tmp, 'core')).toEqual({ commit: 'abc', paso: 'tests', mensaje: 'x' });
	});
});

describe('argumentosDeEta: --ultimas', () => {
	it('acepta desde 1 y rechaza 0', () => {
		const config = cargarConfig(EJEMPLO);
		expect(argumentosDeEta(config, ['core', '--ultimas', '1'])).toEqual({ rol: 'core', ultimas: 1 });
		expect(argumentosDeEta(config, ['--ultimas', '0'])).toBeUndefined();
	});
});

describe('install: un mcpServers que no es un objeto', () => {
	it('se reemplaza por uno con solo el servidor de bdd-pipeline', () => {
		const proyecto = directorioTemporal();
		cpSync(resolve('examples/tareas-hogar/bdd-pipeline/agents'), join(proyecto, 'bdd-pipeline/agents'), { recursive: true });
		escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo());
		writeFileSync(join(proyecto, '.mcp.json'), JSON.stringify({ mcpServers: 'x', otra: 1 }));
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: '/sin-este-checkout' };
		delete env.BDD_PIPELINE_CONFIG;
		const r = spawnSync(process.execPath, [CLI, 'install'], { cwd: proyecto, encoding: 'utf8', env });
		expect(r.status).toBe(0);
		const mcp = JSON.parse(readFileSync(join(proyecto, '.mcp.json'), 'utf8'));
		expect(Object.keys(mcp.mcpServers)).toEqual(['bdd-pipeline']);
		expect(mcp.otra).toBe(1);
	});
});
