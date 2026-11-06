import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, gitConFecha, repoNuevo } from './apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function runStatus() {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'status'], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');

	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(principal, 'docs/pipeline/pendientes.txt'), 'features/login.feature\n');

	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: {
				mainCheckout: principal,
				worktree: worktree,
				spec: 'docs/spec.md',
				pending: 'docs/pipeline/pendientes.txt',
				tmp: 'tmp',
				agents: '.claude/agents'
			},
			branches: {
				integration: 'v2',
				worktree: 'wt/pipeline'
			},
			tools: {}
		})
	);
});

describe('bdd-pipeline status', () => {
	it('reports when no active package is set', () => {
		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('No hay feature activa');
	});

	it('reports specification phase progress', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n\n## Log\n- L1 pedido del usuario\n\n## Specs\n\n## Artefactos\n');

		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Feature: docs/pipeline/paquetes/login.md');
		expect(r.stdout).toContain('analyst');
		expect(r.stdout).toContain('spec-writer');
	});

	it('reports implementation progress with commits and gates', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()}\n`);
		writeFileSync(
			join(principal, PAQUETE),
			'# login\n\n## Log\n- L1 pedido\n\n## Specs\n- **S1** (§1): «regla»\n\n## Artefactos\n- `features/login.feature` (S1)\n'
		);

		// Commit de core en el worktree
		gitConFecha(worktree, 1_700_000_100, 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		// Marcar gate verde de core
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), 'huella-ok\n');

		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('[✓] core');
		expect(r.stdout).toContain('[→] acceptance');
	});
});
