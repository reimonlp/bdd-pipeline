import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { textoDeStatus, type DatosDeStatus } from '../../src/status.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from '../apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function status(): { codigo: number | null; stdout: string } {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'status'], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({ paths: { mainCheckout: principal, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' }, branches: { integration: 'v2', worktree: 'wt/pipeline' }, tools: {} })
	);
});

describe('bdd-pipeline status: paquete y base de feature', () => {
	it('con el paquete anotado y sin su archivo, dice que no existe y no muestra la feature', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const r = status();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain(`El paquete actual '${PAQUETE}' no existe en disco.\n`);
		expect(r.stdout).not.toContain('Feature:');
	});

	it('la base de feature se muestra como su commit en una línea: hash corto y asunto', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n');
		const base = git(worktree, 'rev-parse', 'HEAD');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${base}\n`);
		const r = status();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain(`Base de feature: ${git(worktree, 'log', '-1', '--oneline', base)}\n`);
		expect(git(worktree, 'log', '-1', '--oneline', base)).toMatch(/^[0-9a-f]{7,} inicio$/);
	});
});

describe('textoDeStatus: las secciones opcionales', () => {
	const datos = (cambios: Partial<DatosDeStatus> = {}): DatosDeStatus => ({
		tmp: 'tmp',
		feature: 'login',
		paquete: 'docs/pipeline/paquetes/login.md',
		ramas: { integracion: 'v2', worktree: 'wt/pipeline' },
		especificacion: [{ rol: 'analyst', marca: '[✓]', detalle: 'listo' }],
		implementacion: [{ rol: 'core', marca: '[ ]', detalle: 'pendiente' }],
		etaDeLaCadena: [],
		archivoDePendientes: 'docs/pipeline/pendientes.txt',
		pendientes: [],
		traspaso: undefined,
		...cambios
	});
	const cabeza = ['', '=== BDD Pipeline Status ===', 'Feature: docs/pipeline/paquetes/login.md (login)', 'Ramas: v2 (integración) | wt/pipeline (worktree)', '', 'Fase de Especificación (checkout principal):', '  [✓] analyst        - listo', '', 'Fase de Implementación (worktree compartido):', '  [ ] core           - pendiente'];

	it('sin ETA de la cadena ni pendientes no agrega sus bloques ni líneas vacías', () => {
		expect(textoDeStatus(datos())).toBe(`${[...cabeza, ''].join('\n')}\n`);
	});

	it('con ETA y pendientes, cada bloque va tras una línea vacía', () => {
		expect(textoDeStatus(datos({ etaDeLaCadena: ['ETA de la cadena: 1 h'], pendientes: ['features/a.feature'] }))).toBe(
			`${[...cabeza, '', 'ETA de la cadena: 1 h', '', 'Escenarios pendientes en docs/pipeline/pendientes.txt:', '  - features/a.feature', ''].join('\n')}\n`
		);
	});

	it('con el paquete faltante solo dice eso', () => {
		expect(textoDeStatus(datos({ paqueteFaltante: true }))).toBe("\n=== BDD Pipeline Status ===\nEl paquete actual 'docs/pipeline/paquetes/login.md' no existe en disco.\n");
	});
});
