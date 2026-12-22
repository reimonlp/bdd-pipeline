// The project of the doctor tests: tests/smoke runs its gates for real, tests/doctor-comandos.test.ts only reads its config.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from './apoyo.ts';
import { proyectoDeAceptacion } from './proyecto-de-aceptacion.ts';

export const IMPLEMENTACION = ['core', 'acceptance', 'hardener'];
export const VITEST = './node_modules/.bin/vitest run';
export const MUTAR = {
	kind: 'perChangedFile',
	match: '^src/[^/]+\\.ts$',
	exclude: '\\.test\\.ts$',
	name: 'mutate {{file}}',
	command: `bdd-pipeline mutate {{file}} --test-command '${VITEST} --project unit'`
};

export interface ProyectoConGates {
	proyecto: string;
	/** The TMPDIR of its doctor. */
	temporal: string;
	/** First in the PATH of its doctor. */
	bin: string;
	/** Writes and commits the config, with three implementation roles; `pasos` replaces or adds gate steps. */
	configurar(pasos?: Record<string, unknown>, acceptance?: Record<string, unknown>, core?: string[]): void;
	doctor(...args: string[]): { codigo: number | null; salida: string; error: string };
}

/** A git project with a unit test, the acceptance seams and the gates of core, acceptance and hardener. */
export function proyectoConGates(): ProyectoConGates {
	const raiz = directorioTemporal();
	const proyecto = join(raiz, 'proyecto');
	const worktree = join(raiz, 'wt');
	const temporal = join(raiz, 'tmpdir');
	const bin = join(raiz, 'bin');
	for (const dir of [proyecto, temporal, bin]) mkdirSync(dir);
	repoNuevo(proyecto, undefined, 'v2');
	proyectoDeAceptacion(proyecto);
	mkdirSync(join(proyecto, 'docs/pipeline'), { recursive: true });
	mkdirSync(join(proyecto, 'src'));
	writeFileSync(join(proyecto, 'src/uno.test.ts'), "import { expect, test } from 'vitest';\ntest('uno', () => expect(1).toBe(1));\n");
	writeFileSync(join(proyecto, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
	writeFileSync(join(proyecto, '.gitignore'), 'tmp/\nnode_modules\n');
	writeFileSync(
		join(proyecto, 'vitest.config.ts'),
		`import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { projects: [
	{ test: { name: 'unit', include: ['src/**/*.test.ts'] } },
	{ test: { name: 'acceptance', include: ['acceptance/generated/**/*.test.ts'] } }
] } });
`
	);

	function configurar(pasos: Record<string, unknown> = {}, acceptance: Record<string, unknown> = {}, core: string[] = ['unit', 'acceptance']): void {
		const base = configEjemplo();
		const config = {
			...base,
			paths: { ...base.paths, mainCheckout: '.', worktree: '../wt' },
			branches: { integration: 'v2', worktree: 'wt/pipeline' },
			roles: { ...base.roles, implementation: IMPLEMENTACION, withSurface: ['core', 'acceptance'], mergesIntegration: 'core', handoff: {}, skippable: {} },
			tools: { apsBbEdn: (base.tools as Record<string, string>).apsBbEdn },
			acceptance: {
				...base.acceptance,
				generateCommand: ['bdd-pipeline', 'generate'],
				runCommand: ['./node_modules/.bin/vitest', 'run', '--project', 'acceptance'],
				mutationRunner: 'in-process',
				...acceptance
			},
			gate: {
				...base.gate,
				manifests: ['features'],
				servers: undefined,
				steps: {
					unit: { command: `${VITEST} --project unit` },
					acceptance: { command: `bdd-pipeline generate && ${VITEST} --project acceptance {{packageTests}}` },
					mutate: { ...MUTAR, command: `${MUTAR.command} --fresh`, inputs: ['src/*.test.ts'] },
					...pasos
				},
				roles: { core: { steps: core }, acceptance: { steps: ['unit', 'acceptance'] }, hardener: { steps: ['unit', 'mutate'] } }
			},
			agents: { overlayDir: 'x', roles: {}, vars: { coreDir: 'src' } }
		};
		escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), config);
		git(proyecto, 'add', '-A');
		git(proyecto, 'commit', '-q', '-m', 'proyecto');
		git(proyecto, 'worktree', 'add', '-q', worktree, '-b', 'wt/pipeline');
	}

	function doctor(...args: string[]) {
		const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: temporal, PATH: `${bin}:${process.env.PATH}` };
		delete env.BDD_PIPELINE_CONFIG;
		const r = spawnSync(process.execPath, [CLI, 'doctor', ...args], { cwd: proyecto, encoding: 'utf8', env });
		return { codigo: r.status, salida: r.stdout, error: r.stderr };
	}

	return { proyecto, temporal, bin, configurar, doctor };
}
