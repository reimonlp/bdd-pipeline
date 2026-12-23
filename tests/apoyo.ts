import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

export const FIRMA = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';
export const CLI = resolve('src/cli.ts');
export const EJEMPLO = resolve('examples/tareas-hogar.config.json');

export const PREFIJO_TEMPORAL = 'bdd-pipeline-tests-';
const temporales: string[] = [];

/** A fresh directory under the system temp dir, removed when the test file ends (see tests/limpieza.ts). */
export function directorioTemporal(): string {
	const directorio = mkdtempSync(join(tmpdir(), PREFIJO_TEMPORAL));
	temporales.push(directorio);
	return directorio;
}

/** Removes every directory directorioTemporal created: a full run made hundreds, and a full /tmp fails every test. */
export function borrarTemporales(): void {
	for (const directorio of temporales.splice(0)) rmSync(directorio, { recursive: true, force: true });
}

/**
 * Removes what the test files of a killed process left in `carpeta`: their afterAll never ran. The folder of a test file
 * has the pid of its process in the name (tests/limpieza.ts).
 */
export function borrarAbandonados(carpeta: string): void {
	for (const nombre of readdirSync(carpeta)) {
		const pid = new RegExp(`^${PREFIJO_TEMPORAL}(\\d+)-`).exec(nombre)?.[1];
		if (pid && !vive(Number(pid))) rmSync(join(carpeta, nombre), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	}
}

export function vive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** The tareas-hogar example config with `cambios` applied on top (shallow per top-level section). */
export function configEjemplo(cambios: Record<string, Record<string, unknown>> = {}): Record<string, Record<string, unknown>> {
	const base = JSON.parse(readFileSync(EJEMPLO, 'utf8')) as Record<string, Record<string, unknown>>;
	for (const [seccion, valores] of Object.entries(cambios)) base[seccion] = { ...base[seccion], ...valores };
	return base;
}

export function escribirConfig(ruta: string, config: unknown): string {
	writeFileSync(ruta, JSON.stringify(config, null, '\t'));
	return ruta;
}

export function git(repo: string, ...args: string[]): string {
	return gitConFecha(repo, undefined, ...args);
}

/** `fecha` in seconds since the epoch, for the durations derived from commits. */
export function gitConFecha(repo: string, fecha: number | undefined, ...args: string[]): string {
	const momento = fecha === undefined ? {} : { GIT_COMMITTER_DATE: `${fecha} +0000`, GIT_AUTHOR_DATE: `${fecha} +0000` };
	const opciones: SpawnSyncOptions = {
		cwd: repo,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
		env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', ...momento }
	};
	// A commit starts git's maintenance in the background, and its files in .git/objects vanish while repoNuevo copies the repo.
	const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], opciones);
	if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
	return String(r.stdout).trim();
}

/** The first repo of each branch and date, built with git once per test file; the next ones are copies of it. */
const plantillas = new Map<string, string>();

/** A repo on branch `rama` (the integration branch), one commit and tmp/ ignored. */
export function repoNuevo(repo: string, fecha?: number, rama = 'v2'): void {
	const clave = `${fecha}:${rama}`;
	const plantilla = plantillas.get(clave);
	if (plantilla) {
		cpSync(plantilla, repo, { recursive: true });
		return;
	}
	mkdirSync(join(repo, 'tmp'), { recursive: true });
	mkdirSync(join(repo, 'features'), { recursive: true });
	writeFileSync(join(repo, '.gitignore'), 'tmp/\n');
	writeFileSync(join(repo, 'features', '.gitkeep'), '');
	git(repo, 'init', '-q', '-b', rama);
	git(repo, 'add', '-A');
	gitConFecha(repo, fecha, 'commit', '-q', '-m', 'inicio');
	const copia = join(directorioTemporal(), 'plantilla');
	cpSync(repo, copia, { recursive: true });
	plantillas.set(clave, copia);
}

/** Runs `bdd-pipeline install` in the project. By default HOME is a directory that does not hold this checkout, so the launcher stays absolute. */
export function correrInstall(proyecto: string, args: string[] = [], home = '/sin-este-checkout') {
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'install', ...args], { cwd: proyecto, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A project with the tareas-hogar config and overlays, ready for `install`. */
export function proyectoParaInstall(cambios: Parameters<typeof configEjemplo>[0] = {}): string {
	const proyecto = directorioTemporal();
	cpSync(resolve('examples/tareas-hogar/bdd-pipeline/agents'), join(proyecto, 'bdd-pipeline/agents'), { recursive: true });
	escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo(cambios));
	return proyecto;
}

/** Every file of a directory with its text, by relative path. */
export function archivosDe(directorio: string): Record<string, string> {
	const rutas = readdirSync(directorio, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
	return Object.fromEntries(rutas.map((e) => [relative(directorio, join(e.parentPath, e.name)), readFileSync(join(e.parentPath, e.name), 'utf8')]).sort());
}
