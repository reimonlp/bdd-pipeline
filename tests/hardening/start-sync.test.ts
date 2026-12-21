import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from '../apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/mi-feature.md';
let principal: string;
let worktree: string;

/** What the exported `main` of a command returns: the exit code cli.ts takes from it. */
function devuelve(modulo: string, args: string[]): string {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const programa = `const m = await import(${JSON.stringify(resolve(modulo))}); process.stderr.write('codigo=' + m.main(${JSON.stringify(args)}));`;
	return spawnSync(process.execPath, ['--input-type=module', '-e', programa], { cwd: principal, encoding: 'utf8', env }).stderr;
}

function commitDe(rol: string, archivo: string): string {
	writeFileSync(join(worktree, archivo), `${rol}\n`);
	git(worktree, 'add', '-A');
	git(worktree, 'commit', '-q', '-m', `Cambio de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
	const sha = git(worktree, 'rev-parse', 'HEAD');
	writeFileSync(join(worktree, 'tmp', `gate-verde-${rol}`), `huella\n${sha}\n`);
	return sha;
}

beforeEach(() => {
	const raiz = directorioTemporal();
	principal = join(raiz, 'app');
	worktree = join(raiz, 'app-wt');
	repoNuevo(principal);
	const ejemplo = configEjemplo();
	const paths = { ...(ejemplo.paths as object), mainCheckout: principal, worktree };
	const roles = { ...(ejemplo.roles as object), implementation: ['core', 'qa'], parallel: undefined, handoff: {} };
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths, roles, branches: { integration: 'v2', worktree: 'wt/x' } }));
	writeFileSync(join(principal, '.gitignore'), 'tmp/\nbdd-pipeline.config.json\n');
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'ignorar');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt/x', worktree);
	for (const checkout of [principal, worktree]) mkdirSync(join(checkout, 'tmp'), { recursive: true });
});

describe('start y sync, casos límite', () => {
	it('start devuelve 0 cuando activa la feature', () => {
		mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(principal, PAQUETE), '# mi-feature\n');
		expect(devuelve('src/start.ts', ['mi-feature'])).toBe('codigo=0');
		expect(readFileSync(join(principal, 'tmp/paquete-actual'), 'utf8')).toBe(`${PAQUETE}\n`);
	});

	it('sync rechazado por la cadena sin terminar no anota la base de la feature', () => {
		for (const checkout of [principal, worktree]) writeFileSync(join(checkout, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const env: NodeJS.ProcessEnv = { ...process.env };
		delete env.BDD_PIPELINE_CONFIG;
		const r = spawnSync(process.execPath, [CLI, 'sync'], { cwd: principal, encoding: 'utf8', env });
		expect(r.status).toBe(1);
		expect(r.stderr).toBe('bdd-pipeline sync: la cadena de mi-feature no terminó (falta core).\n');
		expect(existsSync(join(worktree, 'tmp/base-de-feature'))).toBe(false);
	});

	describe('con la cadena terminada', () => {
		beforeEach(() => {
			for (const checkout of [principal, worktree]) writeFileSync(join(checkout, 'tmp/paquete-actual'), `${PAQUETE}\n`);
			writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(principal, 'rev-parse', 'v2')}\n`);
			commitDe('core', 'core.txt');
			commitDe('qa', 'qa.txt');
		});

		it('sync devuelve 0 cuando integra', () => {
			expect(devuelve('src/sync.ts', [])).toBe('codigo=0');
			expect(git(principal, 'rev-parse', 'v2')).toBe(git(worktree, 'rev-parse', 'HEAD'));
			expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
		});

		it('un merge que falla sin conflictos dice lo que dijo git, no un conflicto sin archivos', () => {
			writeFileSync(join(principal, 'core.txt'), 'sin versionar\n');
			const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };
			delete env.BDD_PIPELINE_CONFIG;
			const r = spawnSync(process.execPath, [CLI, 'sync'], { cwd: principal, encoding: 'utf8', env });
			expect(r.status).toBe(1);
			expect(r.stderr).toContain('core.txt');
			expect(r.stderr).toContain('untracked working tree files would be overwritten');
			expect(r.stderr).not.toContain('conflicto al integrar');
			expect(readFileSync(join(principal, 'core.txt'), 'utf8')).toBe('sin versionar\n');
		});
	});
});
