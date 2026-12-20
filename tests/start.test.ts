import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { paqueteNuevo } from '../src/start.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from './apoyo.ts';

const PLANTILLA = '# <feature>\n\n## Specs\n\n## Log\n\n- L1 (<date>): the user\'s original request, verbatim.\n';

let principal: string;
let worktree: string;

function start(args: string[], cwd = principal) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'start', ...args], { cwd, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

const hoy = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const leer = (ruta: string) => readFileSync(ruta, 'utf8');
const activa = () => leer(join(principal, 'tmp/paquete-actual'));

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal);
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, 'docs/pipeline/paquete.plantilla.md'), PLANTILLA);
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), mainCheckout: principal, worktree } }));
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
});

describe('start: a new feature', () => {
	it('creates the package from the template with its title and the request verbatim as L1, activates it, and does not commit', () => {
		const head = git(principal, 'rev-parse', 'HEAD');
		const r = start(['mi-feature', '"comillas" y <ángulos>']);
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		const paquete = leer(join(principal, 'docs/pipeline/paquetes/mi-feature.md'));
		expect(paquete.split('\n')[0]).toBe('# mi-feature');
		expect(paquete).toContain(`- L1 (${hoy()}): "comillas" y <ángulos>`);
		expect(paquete).not.toContain("the user's original request");
		expect(activa()).toBe('docs/pipeline/paquetes/mi-feature.md\n');
		expect(r.stdout).toContain('Feature activa: mi-feature\nPedí next (con especificacion si el worktree tiene otra feature en curso): el analyst arranca.\n');
		expect(git(principal, 'rev-parse', 'HEAD')).toBe(head);
	});

	it('writes in the main checkout whatever the current directory, creating tmp', () => {
		const r = start(['mi-feature', 'exportar'], join(principal, 'docs/pipeline'));
		expect(r.codigo).toBe(0);
		expect(activa()).toBe('docs/pipeline/paquetes/mi-feature.md\n');
		expect(existsSync(join(principal, 'docs/pipeline/tmp'))).toBe(false);
	});

	it('without a request and without a package, asks for the request and creates nothing', () => {
		const r = start(['mi-feature']);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline start: mi-feature no tiene paquete; pasá el pedido: start mi-feature "<pedido>"');
		expect(existsSync(join(principal, 'docs/pipeline/paquetes/mi-feature.md'))).toBe(false);
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
	});

	it.each([['Mi-Feature'], ['mi_feature'], ['mi--feature'], ['-mi'], ['mi-'], ['mi.feature']])('refuses the name %s with the usage', (nombre) => {
		const r = start([nombre, 'pedido']);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('uso: bdd-pipeline start <feature> [pedido]');
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
	});

	it('refuses no arguments and more than two', () => {
		expect(start([]).stderr).toContain('uso: bdd-pipeline start <feature> [pedido]');
		expect(start(['mi-feature', 'uno', 'dos']).codigo).toBe(1);
	});

	it('the template without an L1 line gets it appended', () => {
		expect(paqueteNuevo('# <feature>\n\n## Log\n', 'x', 'p', '2026-12-20')).toBe('# x\n\n## Log\n\n- L1 (2026-12-20): p\n');
		expect(paqueteNuevo(PLANTILLA, 'x', 'con $& y $1', '2026-12-20')).toContain('- L1 (2026-12-20): con $& y $1');
	});
});

describe('start: an existing package', () => {
	beforeEach(() => writeFileSync(join(principal, 'docs/pipeline/paquetes/mi-feature.md'), '# mi-feature\n'));

	it('activates it as it is, saying it did not write the request', () => {
		const r = start(['mi-feature', 'otro pedido']);
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('El paquete docs/pipeline/paquetes/mi-feature.md ya existe: lo activé tal cual, sin escribir el pedido.\nFeature activa: mi-feature\n');
		expect(leer(join(principal, 'docs/pipeline/paquetes/mi-feature.md'))).toBe('# mi-feature\n');
	});

	it('without a request says nothing about it', () => {
		const r = start(['mi-feature']);
		expect(r.codigo).toBe(0);
		expect(r.stdout).not.toContain('ya existe');
	});

	it('the feature already active says so', () => {
		start(['mi-feature']);
		const r = start(['mi-feature', 'otro']);
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('mi-feature ya está activa.');
		expect(r.stdout).toContain('ya existe: lo activé tal cual');
	});
});

describe('start: refusals', () => {
	it('the feature the worktree implements', () => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/mi-feature.md\n');
		const r = start(['mi-feature', 'pedido']);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline start: mi-feature ya está en implementación (worktree); pedí next después de su sync para la siguiente.');
		expect(existsSync(join(principal, 'docs/pipeline/paquetes/mi-feature.md'))).toBe(false);
	});

	it('another feature in specification in the main checkout', () => {
		mkdirSync(join(principal, 'tmp'), { recursive: true });
		writeFileSync(join(principal, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/otra.md\n');
		const r = start(['mi-feature', 'pedido']);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline start: ya hay otra feature en especificación (otra); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar mi-feature.');
		expect(activa()).toBe('docs/pipeline/paquetes/otra.md\n');
	});

	it('replaces the main checkout pointer of the feature already in the worktree', () => {
		mkdirSync(join(principal, 'tmp'), { recursive: true });
		writeFileSync(join(principal, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/previa.md\n');
		writeFileSync(join(worktree, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/previa.md\n');
		expect(start(['mi-feature', 'pedido']).codigo).toBe(0);
		expect(activa()).toBe('docs/pipeline/paquetes/mi-feature.md\n');
		expect(leer(join(worktree, 'tmp/paquete-actual'))).toBe('docs/pipeline/paquetes/previa.md\n');
	});
});
