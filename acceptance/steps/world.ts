// Scenario state for the acceptance suite: a throwaway project directory and the last CLI run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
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
}

export interface StepDefinition {
	pattern: RegExp;
	run: (world: World, ...values: string[]) => void;
}

export function createWorld(): World {
	return { dir: mkdtempSync(join(tmpdir(), 'bdd-pipeline-acceptance-')) };
}

/** Runs the CLI under test in the scenario's project, isolated from the pipeline that runs the suite. */
export function runCli(world: World, args: string[]): Run {
	const env = { ...process.env };
	// The gate and the hook export these for the real project: the CLI under test must find the scenario's config.
	delete env.BDD_PIPELINE_CONFIG;
	delete env.CLAUDE_PROJECT_DIR;
	const r = spawnSync(CLI, args, { cwd: world.dir, encoding: 'utf8', env });
	world.last = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
	return world.last;
}
