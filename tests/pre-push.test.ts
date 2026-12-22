// The pre-push hook: a push of main promotes the stable copy, so it runs every check first.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { directorioTemporal, git, repoNuevo } from './apoyo.ts';

/** A repo with this checkout's hooks, a bare remote and an `npm` that only records its calls and fails on `falla`. */
function proyecto(falla = 'nada') {
	const repo = directorioTemporal();
	const remoto = directorioTemporal();
	const bin = directorioTemporal();
	const registro = join(bin, 'llamadas');
	repoNuevo(repo, undefined, 'main');
	git(remoto, 'init', '-q', '--bare');
	git(repo, 'remote', 'add', 'origin', remoto);
	git(repo, 'config', 'core.hooksPath', resolve('.githooks'));
	writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$* GIT_DIR=$GIT_DIR" >> '${registro}'\n[ "$*" != '${falla}' ]\n`);
	chmodSync(join(bin, 'npm'), 0o755);
	return {
		repo,
		empujar: (...args: string[]) => spawnSync('git', ['push', '-q', 'origin', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_DIR: join(repo, '.git'), PATH: `${bin}${delimiter}${process.env.PATH}` } }),
		chequeos: () => (existsSync(registro) ? readFileSync(registro, 'utf8').trim().split('\n') : []),
		publicado: (rama: string) => git(remoto, 'for-each-ref', '--format=%(objectname)', `refs/heads/${rama}`).trim()
	};
}

const TODOS = ['run check GIT_DIR=', 'test GIT_DIR=', 'run acceptance GIT_DIR='];

describe('pre-push', () => {
	it('publica main cuando pasan los tipos, los tests y la aceptación', () => {
		const p = proyecto();
		const r = p.empujar('main');
		expect(r.status, r.stderr).toBe(0);
		expect(p.chequeos()).toEqual(TODOS);
		expect(p.publicado('main')).toBe(git(p.repo, 'rev-parse', 'main').trim());
	});

	it('no publica main si un chequeo falla, ni corre los que siguen', () => {
		const p = proyecto('test');
		expect(p.empujar('main').status).not.toBe(0);
		expect(p.chequeos()).toEqual(TODOS.slice(0, 2));
		expect(p.publicado('main')).toBe('');
	});

	it('no publica main desde otro commit ni con archivos sin commitear: los chequeos correrían sobre otro código', () => {
		const p = proyecto();
		writeFileSync(join(p.repo, 'suelto.txt'), 'x');
		const sucio = p.empujar('main');
		expect(sucio.status).not.toBe(0);
		expect(sucio.stderr).toContain('pre-push: main se publica desde un checkout limpio y parado en ese commit');
		git(p.repo, 'add', '.');
		git(p.repo, 'commit', '-qm', 'otro');
		expect(p.empujar('HEAD~1:refs/heads/main').status).not.toBe(0);
		expect(p.chequeos()).toEqual([]);
		expect(p.publicado('main')).toBe('');
	});

	it('las demás ramas salen sin chequeos', () => {
		const p = proyecto();
		git(p.repo, 'branch', 'feat/x');
		expect(p.empujar('feat/x').status).toBe(0);
		expect(p.chequeos()).toEqual([]);
		expect(p.publicado('feat/x')).toBe(git(p.repo, 'rev-parse', 'main').trim());
	});
});
