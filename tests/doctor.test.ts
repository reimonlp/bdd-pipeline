import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from './apoyo.ts';

let proyecto: string;
let worktree: string;

function runDoctor(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'doctor', ...args], { cwd: proyecto, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	proyecto = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(proyecto, undefined, 'v2');
	mkdirSync(join(proyecto, 'docs'), { recursive: true });
	mkdirSync(join(proyecto, 'docs/pipeline'), { recursive: true });
	writeFileSync(join(proyecto, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
});

describe('bdd-pipeline doctor', () => {
	it('fails if bdd-pipeline.config.json is missing', () => {
		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline.config.json');
	});

	it('passes when config, git, paths, worktree and tools are healthy', () => {
		// Crear worktree real
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');

		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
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

		const r = runDoctor();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Configuración: OK');
		expect(r.stdout).toContain('Worktree vinculado');
		expect(r.stdout).toContain('TODO OK');
	});

	it('recognizes the quoted hook command that install writes', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
				branches: { integration: 'v2', worktree: 'wt/pipeline' },
				tools: {}
			})
		);
		mkdirSync(join(proyecto, '.claude'), { recursive: true });
		const hook = { type: 'command', command: '"$HOME/Work/bdd-pipeline/bdd-pipeline" hook' };
		writeFileSync(join(proyecto, '.claude/settings.json'), JSON.stringify({ hooks: { SubagentStop: [{ hooks: [hook] }] } }));

		const r = runDoctor();
		expect(r.stdout).toContain('hook SubagentStop conectado');
		expect(r.stdout).not.toContain('no configurado');
	});

	it('detects and flags missing worktree', () => {
		const wtInexistente = join(proyecto, 'wt-inexistente');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: wtInexistente,
					spec: 'docs/spec.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {}
			})
		);

		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('Worktree no vinculado');
		expect(r.stdout).toContain('git worktree add');
	});

	it('detects missing spec or pending file', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: worktree,
					spec: 'docs/spec-inexistente.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {}
			})
		);

		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('Falta archivo de especificación');
	});

	it('checks tools and marks missing paths', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: worktree,
					spec: 'docs/spec.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {
					mutatorInexistente: '/ruta/falsa/al/mutator'
				}
			})
		);

		const r = runDoctor();
		// Alertas en herramientas inexistentes
		expect(r.stdout).toContain('mutatorInexistente');
		expect(r.stdout).toContain('no existe');
	});
});
