// Scenario state for the acceptance suite: a throwaway project directory and the last CLI run.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Mensaje, SesionMcp } from './sesion-mcp.ts';

/**
 * The launcher of the checkout under test, never the installed `bdd-pipeline`:
 * the installed one is the stable copy that judges this code.
 */
export const CLI = join(raizDelCheckout(), 'bdd-pipeline');

/**
 * The checkout under test: the nearest directory above this module with the launcher and package.json. Searched
 * rather than taken as `../..`, because `acceptance-mutate` runs these steps bundled into a file under tmp/.
 */
export function raizDelCheckout(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	while (!(existsSync(join(dir, 'bdd-pipeline')) && existsSync(join(dir, 'package.json')))) {
		const padre = dirname(dir);
		if (padre === dir) throw new Error(`no encontré el checkout bajo prueba arriba de ${fileURLToPath(import.meta.url)}`);
		dir = padre;
	}
	return dir;
}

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
	/** The runs `eta` reads, as the scenario recorded them (see eta-desglose.ts). */
	corridas?: CorridaSembrada[];
	/** What the hook and the gate work on while a role works (see eta-registro.ts). */
	registro?: Registro;
	/** The scenario goes through the chain of a feature: the config rewrites are committed in the main checkout (see contexto.ts). */
	cadena?: boolean;
	/** Local branches and their commits just before the last When. */
	ramasAntes?: Map<string, string>;
	/** The MCP session the steps talk to and the last answer it gave (see sesion-mcp.ts). */
	sesion?: SesionMcp;
	respuesta?: Mensaje;
	/** The HOME of the runs: an empty directory of the scenario (see casaDe) unless a step chose another. Never the user's. */
	home?: string;
	/** `disabledTools` of the MCP server the last Then read in an Antigravity agent. */
	toolsNegadas?: string[];
	/** The directory of the fake `blood` of the scenario (see blood.ts). */
	falsoBlood?: string;
	/** Environment variables every CLI run of the scenario gets (the PATH with the fake blood first). */
	entorno?: Record<string, string>;
}

/** A DONE run of a role, written to the timing record with its gate data (undefined: recorded before the split). */
export interface CorridaSembrada {
	rol: string;
	paquete: string;
	fin: number;
	real: number;
	estimado: number;
	conDatos: boolean;
	ejecuciones: number;
	fallidas: number;
	gateMs: number;
	pasosMs: Record<string, number>;
	reusoMs: number;
	esperaMs: number;
}

/** The scenario's gate, hook and roles: the config is rewritten from this each time it changes. */
export interface Registro {
	/** Surface of each role in the current package. */
	superficies: Map<string, string[]>;
	fallan: Set<string>;
	lentos: Set<string>;
	/** `when.paths` of the common steps. */
	soloCuando?: string;
	extras: { rol: string; nombre: string; porArchivo: boolean; dir: string }[];
	gateMinutes?: number;
	paralelo?: string[][];
	/** Transcript of each role's agent, and the files the scenario made (so every commit changes something). */
	transcripts: Map<string, string>;
	cambios: number;
	/** The process that holds the gate lock in the scenario, if any. */
	dueno?: number;
	/** The config the scenario started with, which every rewrite starts from. */
	base?: Record<string, unknown>;
}

/** Git identity and no signing for every git the CLI under test runs (a merge commits). */
export const ENTORNO_GIT = {
	GIT_AUTHOR_NAME: 't',
	GIT_AUTHOR_EMAIL: 't@t',
	GIT_COMMITTER_NAME: 't',
	GIT_COMMITTER_EMAIL: 't@t',
	GIT_CONFIG_COUNT: '1',
	GIT_CONFIG_KEY_0: 'commit.gpgsign',
	GIT_CONFIG_VALUE_0: 'false'
};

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
const cierres: (() => void)[] = [];

/** Something to undo when the test file ends, before the directories go (a process the scenario left running). */
export function registrarCierre(cierre: () => void): void {
	cierres.push(cierre);
}

/** A fresh directory for a scenario, removed by removeScenarioDirs when the scenario ends. */
export function scenarioDir(prefijo = 'bdd-pipeline-acceptance-'): string {
	const directorio = realpathSync(mkdtempSync(join(tmpdir(), prefijo)));
	temporales.push(directorio);
	return directorio;
}

/** Registers a directory made outside scenarioDir (a git worktree) to be removed with the rest. */
export function registrarTemporal(directorio: string): void {
	temporales.push(directorio);
}

/** Undoes what the scenario registered and removes its directories. */
export function removeScenarioDirs(): void {
	for (const cierre of cierres.splice(0)) cierre();
	for (const directorio of temporales.splice(0)) rmSync(directorio, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/**
 * Cleans up after the previous scenario first, and after this one as soon as it ends (a scenario runs in one go, so
 * nothing else runs before): `acceptance-mutate` runs them without the test file's end.
 */
export function createWorld(): World {
	removeScenarioDirs();
	setImmediate(removeScenarioDirs);
	return { dir: scenarioDir() };
}

/** The HOME the scenario's runs see. */
export function casaDe(world: World): string {
	return (world.home ??= scenarioDir('bdd-pipeline-acceptance-home-'));
}

/** Runs the CLI under test in the scenario's project, isolated from the pipeline that runs the suite. */
export function runCli(world: World, args: string[], opciones: Opciones = {}): Run {
	const env = { ...process.env };
	// The gate and the hook export these for the real project: the CLI under test must find the scenario's config.
	delete env.BDD_PIPELINE_CONFIG;
	delete env.CLAUDE_PROJECT_DIR;
	const r = spawnSync(CLI, args, { cwd: opciones.cwd ?? world.dir, encoding: 'utf8', env: { ...env, ...ENTORNO_GIT, HOME: casaDe(world), ...world.entorno, ...opciones.env } });
	world.last = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
	return world.last;
}
