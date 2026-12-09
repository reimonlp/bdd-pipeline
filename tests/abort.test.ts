import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, gitConFecha, repoNuevo } from './apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function runAbort(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'abort', ...args], { cwd: principal, encoding: 'utf8', env });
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

describe('bdd-pipeline abort / reset', () => {
	it('resets worktree commits back to base and cleans ephemeral gate files', () => {
		const baseSha = spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${baseSha}\n`);

		// Cometer cambios y crear archivos temporales
		gitConFecha(worktree, 1_700_000_100, 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), 'huella\n');
		writeFileSync(join(worktree, 'tmp/gate-bloqueos-agente1'), '2\n');
		writeFileSync(join(worktree, 'tmp/reabierto'), 'docs/pipeline/paquetes/una.md\nqa\nabc\n');
		writeFileSync(join(worktree, 'archivo-sucio.txt'), 'sucio\n');

		expect(spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()).not.toBe(baseSha);

		const r = runAbort();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Worktree restaurado');

		// El HEAD del worktree volvió a baseSha
		expect(spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()).toBe(baseSha);
		// El archivo sucio no rastreado fue eliminado
		expect(existsSync(join(worktree, 'archivo-sucio.txt'))).toBe(false);
		// Los sellos temporales fueron eliminados
		expect(existsSync(join(worktree, 'tmp/gate-verde-core'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-agente1'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/reabierto'))).toBe(false);
		// Sin flag --hard, paquete-actual se preserva para reintentar
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(true);
	});

	it('cleans paquete-actual when --hard flag is passed', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);

		const r = runAbort('--hard');
		expect(r.codigo).toBe(0);
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/paquete-actual'))).toBe(false);
		expect(r.stdout).toContain('paquete-actual eliminado');
	});
});
