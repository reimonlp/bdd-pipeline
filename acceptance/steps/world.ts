// Scenario state for the acceptance suite: a throwaway project directory and the last CLI run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The launcher of the checkout under test, never the installed `bdd-pipeline`:
 * the installed one is the stable copy that judges this code.
 */
export const CLI = fileURLToPath(new URL('../../bdd-pipeline', import.meta.url));

export interface Run {
	status: number | null;
	stdout: string;
	stderr: string;
}

export interface World {
	/** The project the scenario works in (a fresh temporary directory). */
	dir: string;
	/** The last `bdd-pipeline` run, for the Then steps. */
	last?: Run;
	/** The pipeline worktree of a project that has one (see the project steps). */
	worktree?: string;
	/** Every file of the project and its worktree just before the last When, by absolute path. */
	antes?: Map<string, string>;
	/** The HEAD commit just before the last When ('' when there is none). */
	headAntes?: string;
	/** Index in the last output's lines of the line the last Then matched. */
	cursor?: number;
}

export interface Opciones {
	/** Working directory of the run; defaults to the project directory. */
	cwd?: string;
	/** Extra environment variables for the run. */
	env?: Record<string, string>;
}

export interface StepDefinition {
	pattern: RegExp;
	run: (world: World, ...values: string[]) => void;
}

const temporales: string[] = [];

/** A fresh directory for a scenario, removed by removeScenarioDirs when the test file ends (see acceptance/limpieza.ts). */
export function scenarioDir(prefijo = 'bdd-pipeline-acceptance-'): string {
	const directorio = realpathSync(mkdtempSync(join(tmpdir(), prefijo)));
	temporales.push(directorio);
	return directorio;
}

export function removeScenarioDirs(): void {
	for (const directorio of temporales.splice(0)) rmSync(directorio, { recursive: true, force: true });
}

export function createWorld(): World {
	return { dir: scenarioDir() };
}

/** Runs the CLI under test in the scenario's project, isolated from the pipeline that runs the suite. */
export function runCli(world: World, args: string[], opciones: Opciones = {}): Run {
	const env = { ...process.env };
	// The gate and the hook export these for the real project: the CLI under test must find the scenario's config.
	delete env.BDD_PIPELINE_CONFIG;
	delete env.CLAUDE_PROJECT_DIR;
	const r = spawnSync(CLI, args, { cwd: opciones.cwd ?? world.dir, encoding: 'utf8', env: { ...env, ...opciones.env } });
	world.last = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
	return world.last;
}
