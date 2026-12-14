import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const FIRMA = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';
export const CLI = resolve('src/cli.ts');
export const EJEMPLO = resolve('examples/tareas-hogar.config.json');

const temporales: string[] = [];

/** A fresh directory under the system temp dir, removed when the test file ends (see tests/limpieza.ts). */
export function directorioTemporal(): string {
	const directorio = mkdtempSync(join(tmpdir(), 'bdd-pipeline-tests-'));
	temporales.push(directorio);
	return directorio;
}

/** Removes every directory directorioTemporal created: a full run made hundreds, and a full /tmp fails every test. */
export function borrarTemporales(): void {
	for (const directorio of temporales.splice(0)) rmSync(directorio, { recursive: true, force: true });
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
	const r = spawnSync('git', args, opciones);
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
