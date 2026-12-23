import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/mi-feature.md';
let principal: string;
let worktree: string;

function sync(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'sync', ...args], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A commit of `rol` in the worktree changing `archivo`, with its green stamp unless `sinGate`. */
function commitDe(rol: string, archivo: string, sinGate = false): string {
	writeFileSync(join(worktree, archivo), `${rol} ${Math.random()}\n`);
	git(worktree, 'add', '-A');
	git(worktree, 'commit', '-q', '-m', `Cambio de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
	const sha = git(worktree, 'rev-parse', 'HEAD');
	if (!sinGate) writeFileSync(join(worktree, 'tmp', `gate-verde-${rol}`), `huella\n${sha}\n`);
	return sha;
}

const ramas = () => [git(principal, 'rev-parse', 'v2'), git(principal, 'rev-parse', 'wt/x')];

beforeEach(() => {
	const raiz = directorioTemporal();
	principal = join(raiz, 'app');
	worktree = join(raiz, 'app-wt');
	repoNuevo(principal);
	const paths = { ...(configEjemplo().paths as object), mainCheckout: principal, worktree };
	const roles = { ...(configEjemplo().roles as object), implementation: ['core', 'qa'], parallel: undefined, handoff: {} };
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths, roles, branches: { integration: 'v2', worktree: 'wt/x' } }));
	writeFileSync(join(principal, '.gitignore'), 'tmp/\nbdd-pipeline.config.json\n');
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'ignorar');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt/x', worktree);
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(principal, 'rev-parse', 'v2')}\n`);
});

describe('sync: the final sync', () => {
	it.each([['--help', 0], ['--dry-run', 1]])('%s on a feature that is ready integrates nothing and does not close it', (arg, codigo) => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		const antes = ramas();
		expect(sync(arg).codigo).toBe(codigo);
		expect(ramas()).toEqual(antes);
		for (const checkout of [principal, worktree]) expect(existsSync(join(checkout, 'tmp/paquete-actual'))).toBe(true);
		expect(existsSync(join(worktree, 'tmp/base-de-feature'))).toBe(true);
	});

	it('fast-forwards both branches, closes the feature in both checkouts and lists the integrated commits', () => {
		const core = commitDe('core', 'core.txt');
		const qa = commitDe('qa', 'qa.txt');
		writeFileSync(join(worktree, 'tmp/reabierto'), `${PAQUETE}\nqa\n${core}\n`);
		const r = sync();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe(`SYNC mi-feature: v2 y wt/x en ${qa.slice(0, 7)}\nCommits integrados (2):\n${core.slice(0, 7)} Cambio de core\n${qa.slice(0, 7)} Cambio de qa\n`);
		expect(ramas()).toEqual([qa, qa]);
		for (const archivo of ['paquete-actual', 'base-de-feature', 'reabierto']) expect(existsSync(join(worktree, 'tmp', archivo))).toBe(false);
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
		expect(sync().stderr).toContain('bdd-pipeline sync: no hay feature en implementación (el worktree no tiene tmp/paquete-actual).');
	});

	it('keeps the main checkout pointer of a feature specified meanwhile', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		writeFileSync(join(principal, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/otra.md\n');
		expect(sync().codigo).toBe(0);
		expect(readFileSync(join(principal, 'tmp/paquete-actual'), 'utf8')).toBe('docs/pipeline/paquetes/otra.md\n');
	});

	it('merges when the integration branch advanced', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		writeFileSync(join(principal, 'otro.md'), 'x\n');
		git(principal, 'add', '-A');
		git(principal, 'commit', '-q', '-m', 'Arreglo en main');
		const r = sync();
		expect(r.codigo).toBe(0);
		const [integracion, deWorktree] = ramas();
		expect(integracion).toBe(deWorktree);
		expect(r.stdout).toContain(`SYNC mi-feature: v2 y wt/x en ${integracion.slice(0, 7)}`);
		expect(git(principal, 'log', '--format=%s', 'v2')).toContain('Arreglo en main');
	});

	it('aborts a conflicting merge and leaves both branches as they were', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		writeFileSync(join(principal, 'core.txt'), 'otro texto\n');
		git(principal, 'add', '-A');
		git(principal, 'commit', '-q', '-m', 'choca');
		const antes = ramas();
		const r = sync();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline sync: conflicto al integrar wt/x en v2: core.txt');
		expect(ramas()).toEqual(antes);
		expect(git(principal, 'status', '--porcelain', '--untracked-files=no')).toBe('');
		expect(existsSync(join(worktree, 'tmp/paquete-actual'))).toBe(true);
	});
});

describe('sync: preconditions', () => {
	it('the chain must be complete', () => {
		commitDe('core', 'core.txt');
		const antes = ramas();
		const r = sync();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline sync: la cadena de mi-feature no terminó (falta qa).');
		expect(ramas()).toEqual(antes);
	});

	it('the last role must be green', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt', true);
		expect(sync().stderr).toContain('bdd-pipeline sync: el commit de qa no tiene gate verde.');
	});

	it('each checkout on its branch', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		git(principal, 'checkout', '-q', '-b', 'otra');
		const r = sync();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline sync: ${principal} está en otra, no en v2.`);
	});

	it('no uncommitted changes to tracked files; untracked files do not count', () => {
		commitDe('core', 'core.txt');
		commitDe('qa', 'qa.txt');
		writeFileSync(join(principal, 'notas.txt'), 'x');
		writeFileSync(join(worktree, 'core.txt'), 'cambio sin commitear');
		const r = sync();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline sync: ${worktree} tiene cambios sin commitear en archivos versionados.`);
		git(worktree, 'checkout', '--', 'core.txt');
		expect(sync().codigo).toBe(0);
	});
});
