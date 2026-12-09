import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/doctor.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from '../apoyo.ts';

let proyecto: string;
let worktree: string;

/** A project whose doctor run is clean: real linked worktree, spec, pending, features dir, no tools, no bb steps. */
function sano(cambios: { tools?: Record<string, string>; steps?: Record<string, unknown>; detached?: boolean } = {}): void {
	if (cambios.detached) git(proyecto, 'worktree', 'add', '--detach', worktree);
	else git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
	mkdirSync(join(proyecto, 'features'), { recursive: true });
	const config = configEjemplo({
		paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
		branches: { integration: 'v2', worktree: 'wt/pipeline' },
		gate: { steps: cambios.steps ?? {} }
	});
	config.tools = cambios.tools ?? {}; // configEjemplo merges per section: replace the whole tools section
	escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), config);
}

function doctor() {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'doctor'], { cwd: proyecto, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout };
}

function hook(settings: unknown): void {
	mkdirSync(join(proyecto, '.claude'), { recursive: true });
	writeFileSync(join(proyecto, '.claude/settings.json'), JSON.stringify(settings));
}

beforeEach(() => {
	proyecto = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(proyecto, undefined, 'v2');
	mkdirSync(join(proyecto, 'docs/pipeline'), { recursive: true });
	writeFileSync(join(proyecto, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
});

describe('hardening: doctor output and result', () => {
	it('a clean project prints one icon per kind and the exact clean result', () => {
		sano();
		const r = doctor();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('✓ Archivo de especificación: docs/spec.md');
		expect(r.stdout).toContain('Resultado: TODO OK. El entorno está listo para el pipeline.');
	});

	it('a warning prints the "!" icon and the warnings result, with exit 0', () => {
		sano();
		writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
		const r = spawnSync('rm', [join(proyecto, 'docs/pipeline/pendientes.txt')]);
		expect(r.status).toBe(0);
		const d = doctor();
		expect(d.codigo).toBe(0);
		expect(d.stdout).toContain('! Archivo de pendientes no encontrado en docs/pipeline/pendientes.txt');
		expect(d.stdout).toContain('Resultado: TODO OK (1 advertencia(s) no bloqueante(s)).');
	});

	it('an error prints the "✗" icon and the errors result, with exit 1', () => {
		sano();
		spawnSync('rm', [join(proyecto, 'docs/spec.md')]);
		const d = doctor();
		expect(d.codigo).toBe(1);
		expect(d.stdout).toContain('✗ Falta archivo de especificación en docs/spec.md');
		expect(d.stdout).toContain('Resultado: 1 error(es) bloqueante(s), 0 advertencia(s).');
	});

	it('main returns exactly 0 for a clean run and for a run with only warnings', () => {
		sano();
		const cwd = process.cwd();
		const antes = process.env.BDD_PIPELINE_CONFIG;
		delete process.env.BDD_PIPELINE_CONFIG;
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			process.chdir(proyecto);
			expect(main()).toBe(0);
			spawnSync('rm', [join(proyecto, 'docs/pipeline/pendientes.txt')]);
			expect(main()).toBe(0);
		} finally {
			process.chdir(cwd);
			log.mockRestore();
			if (antes !== undefined) process.env.BDD_PIPELINE_CONFIG = antes;
		}
	});
});

describe('hardening: doctor worktree', () => {
	it('a detached pipeline worktree is reported as linked, not as being on another branch', () => {
		sano({ detached: true });
		const r = doctor();
		expect(r.stdout).toContain('Worktree vinculado');
		expect(r.stdout).not.toContain('está en la rama');
	});

	it('the hint for a missing worktree is the exact git command', () => {
		sano();
		spawnSync('git', ['worktree', 'remove', '--force', worktree], { cwd: proyecto });
		const r = doctor();
		expect(r.stdout).toContain(`git worktree add ${worktree} -b wt/pipeline v2`);
	});
});

describe('hardening: doctor tools', () => {
	it('data files are reported as present, never checked for +x', () => {
		writeFileSync(join(proyecto, 'a.json'), '{}');
		writeFileSync(join(proyecto, 'b.edn'), '{}');
		sano({ tools: { uno: join(proyecto, 'a.json'), dos: join(proyecto, 'b.edn') } });
		const r = doctor();
		expect(r.stdout).toContain(`✓ Herramienta 'uno': archivo presente (${join(proyecto, 'a.json')})`);
		expect(r.stdout).toContain(`✓ Herramienta 'dos': archivo presente (${join(proyecto, 'b.edn')})`);
	});

	it('a tool without the execute bit gets the exact warning', () => {
		writeFileSync(join(proyecto, 'herramienta'), '#!/bin/sh\n');
		chmodSync(join(proyecto, 'herramienta'), 0o644);
		sano({ tools: { x: join(proyecto, 'herramienta') } });
		expect(doctor().stdout).toContain("! Herramienta 'x' existe pero no tiene permisos de ejecución (+x)");
	});
});

describe('hardening: doctor babashka check', () => {
	it('is not done when no tool is apsBbEdn and no step command uses bb', () => {
		sano({ steps: { a: { command: 'echo hola' }, b: { command: 'npm test' } } });
		expect(doctor().stdout).not.toContain('abashka');
	});

	it('is done when a step command uses bb', () => {
		sano({ steps: { a: { command: 'bb tests' } } });
		expect(doctor().stdout).toContain('babashka');
	});

	it('is done when the apsBbEdn tool is declared, even with no bb step', () => {
		writeFileSync(join(proyecto, 'bb.edn'), '{}');
		sano({ tools: { apsBbEdn: join(proyecto, 'bb.edn') }, steps: { a: { command: 'echo hola' } } });
		expect(doctor().stdout).toContain('babashka');
	});
});

describe('hardening: doctor SubagentStop hook', () => {
	it('a hook group without a hooks array is not connected and not a JSON error', () => {
		sano();
		hook({ hooks: { SubagentStop: [{}] } });
		const r = doctor().stdout;
		expect(r).toContain('hook SubagentStop no configurado');
		expect(r).not.toContain('no es JSON válido');
	});

	it('a hook command that is not ours is not connected', () => {
		sano();
		hook({ hooks: { SubagentStop: [{ hooks: [{ type: 'command', command: 'echo hola' }] }] } });
		const r = doctor().stdout;
		expect(r).toContain('hook SubagentStop no configurado');
		expect(r).not.toContain('conectado');
	});

	it('a hook entry without a command is not connected', () => {
		sano();
		hook({ hooks: { SubagentStop: [{ hooks: [{ type: 'command' }] }] } });
		expect(doctor().stdout).toContain('hook SubagentStop no configurado');
	});
});
