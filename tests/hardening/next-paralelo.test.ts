import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { rolesJuzgados, textoDeNext } from '../../src/next.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from '../apoyo.ts';

const INICIO = 1_700_000_000;
const PAQUETE = 'docs/pipeline/paquetes/una.md';
const ESPECIFICADO = '# una\n\n## Specs\n- **S1**: «regla»\n\n## Artefactos\n- Gherkin: `features/una.feature` (S1)\n';
/** A previous feature's chain, in minutes per role: what the estimates of this one are made of. */
const ANTERIOR: [string, number][] = [
	['core', 10],
	['acceptance', 60],
	['ui', 30],
	['cleaner', 5],
	['architect', 5],
	['hardener', 40],
	['qa', 50]
];

let raiz: string;
let principal: string;
let worktree: string;
let config: string;
let momento: number;

/** A commit of `rol` in `dir`, `minutos` after the previous one. */
function commitEn(dir: string, rol: string, minutos: number): string {
	momento += minutos * 60;
	gitConFecha(dir, momento, 'commit', '-q', '--allow-empty', '-m', `cambio de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
	return git(dir, 'rev-parse', 'HEAD');
}

function sello(checkout: string, rol: string): void {
	writeFileSync(join(checkout, 'tmp', `gate-verde-${rol}`), `huella\n${git(checkout, 'rev-parse', 'HEAD')}\n`);
}

/** The parallel worktree of `rol`, as next's prompt tells the role to create it. */
function paralelo(rol: string): string {
	const dir = `${worktree}-${rol}`;
	git(worktree, 'worktree', 'add', '-q', '-b', `wt-${rol}`, dir, 'HEAD');
	mkdirSync(join(dir, 'tmp'), { recursive: true });
	for (const archivo of ['paquete-actual', 'base-de-feature']) writeFileSync(join(dir, 'tmp', archivo), readFileSync(join(worktree, 'tmp', archivo), 'utf8'));
	return dir;
}

function next(...args: string[]): string {
	const r = spawnSync(process.execPath, [CLI, 'next', ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: config } });
	expect(r.stderr).toBe('');
	expect(r.status).toBe(0);
	return r.stdout;
}

beforeEach(() => {
	raiz = directorioTemporal();
	principal = join(raiz, 'principal');
	worktree = join(raiz, 'wt');
	mkdirSync(principal);
	repoNuevo(principal, INICIO);
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
	git(principal, 'add', '-A');
	gitConFecha(principal, INICIO, 'commit', '-q', '-m', 'spec');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt', worktree, 'v2');
	for (const dir of [principal, worktree]) mkdirSync(join(dir, 'tmp'), { recursive: true });
	for (const dir of [principal, worktree]) writeFileSync(join(dir, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	momento = INICIO;
	for (const [rol, minutos] of ANTERIOR) commitEn(worktree, rol, minutos);
	writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	const ejemplo = configEjemplo();
	config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...ejemplo.paths, mainCheckout: principal, worktree }, branches: { ...ejemplo.branches, worktree: 'wt' }, roles: { ...ejemplo.roles, parallel: [['acceptance', 'ui']] } }));
	commitEn(worktree, 'core', 10);
	sello(worktree, 'core');
});

describe('next: un rol paralelo hecho sin gate verde', () => {
	it('con los dos hechos y uno sin gate verde, da solo ese, en su worktree, y estima lo que sigue sin repetirlo', () => {
		const acceptance = paralelo('acceptance');
		const ui = paralelo('ui');
		commitEn(acceptance, 'acceptance', 20);
		sello(acceptance, 'acceptance');
		const sha = commitEn(ui, 'ui', 30);
		const salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha.slice(0, 7)} de ui no tiene gate verde: corré node scripts/gate.ts ui donde trabaja el rol antes de seguir; si falla, relanzá a ui.`);
		expect(salida).not.toContain('PARALELO');
		expect(salida).not.toContain('SIGUIENTE: acceptance');
		expect(salida).toContain(`SIGUIENTE: ui\n\nRol: ui. Feature: una.\nWorktree: ${ui} (rama wt-ui).`);
		// ui (30) and then cleaner, architect, hardener and qa (5 + 5 + 40 + 50); acceptance, green, adds nothing (it would be 60).
		expect(salida).toContain('Lo que falta de la cadena: unos 130 min');
	});

	it('con uno hecho sin gate verde y el otro sin empezar, siguen los dos en paralelo, con el preámbulo del hecho', () => {
		const acceptance = paralelo('acceptance');
		const sha = commitEn(acceptance, 'acceptance', 20);
		const salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha.slice(0, 7)} de acceptance no tiene gate verde: corré node scripts/gate.ts acceptance donde trabaja el rol antes de seguir; si falla, relanzá a acceptance.`);
		expect(salida).toContain('PARALELO: acceptance, ui');
		expect(salida).toContain('SIGUIENTE: acceptance');
		expect(salida).toContain('SIGUIENTE: ui');
	});
});

describe('next: qué da de un grupo paralelo', () => {
	const cierre = () => `Cuando terminen, correr \`bdd-pipeline merge\` para integrarlos en ${worktree}.\n`;

	it('con todos hechos y con gate verde pide el merge, y nada más', () => {
		for (const rol of ['acceptance', 'ui']) {
			const dir = paralelo(rol);
			commitEn(dir, rol, 20);
			sello(dir, rol);
		}
		expect(next()).toBe(`SIGUIENTE: merge — terminaron acceptance, ui en paralelo. Correr \`bdd-pipeline merge\` para integrarlos en ${worktree} (wt).\n`);
	});

	it('con ninguno empezado da los dos, aunque todavía no haya ramas', () => {
		const salida = next();
		expect(salida).toMatch(/^PARALELO: acceptance, ui\n\nESTIMADO: acceptance /);
		expect(salida).toContain(`SIGUIENTE: ui\n\nRol: ui. Feature: una.\nWorktree: ${worktree}-ui (rama wt-ui).`);
		expect(salida.endsWith(`\n\n${cierre()}`)).toBe(true);
	});

	it('la espera por la aprobación es de los roles que siguen, no del primero que se lanza', () => {
		const actual = JSON.parse(readFileSync(config, 'utf8')) as { roles: object };
		escribirConfig(config, { ...actual, roles: { ...actual.roles, parallel: [['core', 'acceptance']] } });
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		const salida = next();
		expect(salida).toContain('PARALELO: core, acceptance');
		expect(salida).not.toContain('ESPERAS');
	});

	it('con uno hecho y verde da solo el otro, en su worktree', () => {
		const dir = paralelo('acceptance');
		commitEn(dir, 'acceptance', 20);
		sello(dir, 'acceptance');
		const salida = next();
		expect(salida).toMatch(/^PARALELO: ui\n\nESTIMADO: ui /);
		expect(salida).not.toContain('SIGUIENTE: acceptance');
		expect(salida.endsWith(`\n\n${cierre()}`)).toBe(true);
	});

	it('con el otro ya integrado, el que falta va en el worktree compartido; si ya tiene su rama, en la suya', () => {
		commitEn(worktree, 'acceptance', 20);
		sello(worktree, 'acceptance');
		const salida = next();
		expect(salida).not.toContain('PARALELO');
		expect(salida).not.toContain('bdd-pipeline merge');
		expect(salida).toContain(`SIGUIENTE: ui\n\nRol: ui. Feature: una.\nWorktree: ${worktree}. Antes de empezar:`);
		paralelo('ui');
		const conRama = next();
		expect(conRama).toMatch(/^PARALELO: ui\n\n/);
		expect(conRama).toContain(`Worktree: ${worktree}-ui (rama wt-ui).`);
	});

	it('un rol del grupo ya integrado y sin gate verde vuelve al worktree compartido, solo', () => {
		const sha = commitEn(worktree, 'acceptance', 20);
		const salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha.slice(0, 7)} de acceptance no tiene gate verde: corré node scripts/gate.ts acceptance donde trabaja el rol antes de seguir; si falla, relanzá a acceptance.`);
		expect(salida).not.toContain('PARALELO');
		expect(salida).toContain(`Worktree: ${worktree}. Antes de empezar:`);
	});

	it('propone saltear al que no empezó, no al que ya commiteó; con --auto-skip no saltea ninguno mientras haya una rama', () => {
		const actual = JSON.parse(readFileSync(config, 'utf8')) as { roles: object };
		escribirConfig(config, { ...actual, roles: { ...actual.roles, skippable: { acceptance: { maxChangedLines: 5 }, ui: { maxChangedLines: 5 } } } });
		const acceptance = paralelo('acceptance');
		commitEn(acceptance, 'acceptance', 20);
		const antes = git(worktree, 'rev-parse', 'HEAD');
		for (const salida of [next(), next('--auto-skip')]) {
			expect(salida).toContain('PARALELO: acceptance, ui');
			expect(salida).toContain('SALTEAR: ui — ');
			expect(salida).not.toContain('SALTEAR: acceptance');
			expect(salida).not.toContain('SALTEADO');
			expect(salida).not.toContain('AUTO-SKIP');
		}
		expect(git(worktree, 'rev-parse', 'HEAD')).toBe(antes);
	});
});

describe('rolesJuzgados: dónde se juzga un rol de un grupo paralelo', () => {
	const juzgado = (rol: string) => rolesJuzgados(cargarConfig(config)).roles.find((r) => r.rol === rol);

	it('pendiente y con su worktree, ahí, aunque no haya commiteado; sin worktree, en el compartido', () => {
		const acceptance = paralelo('acceptance');
		expect(juzgado('acceptance')).toEqual({ rol: 'acceptance', checkout: acceptance, commit: undefined, verdeParaNext: false });
		expect(juzgado('ui')).toEqual({ rol: 'ui', checkout: worktree, commit: undefined, verdeParaNext: false });
	});

	it('con su commit en la rama paralela, ese commit, también si su worktree ya no está', () => {
		const ui = paralelo('ui');
		const sha = commitEn(ui, 'ui', 30);
		sello(ui, 'ui');
		expect(juzgado('ui')).toEqual({ rol: 'ui', checkout: ui, commit: sha, verdeParaNext: true });
		git(worktree, 'worktree', 'remove', '--force', ui);
		expect(juzgado('ui')).toEqual({ rol: 'ui', checkout: ui, commit: sha, verdeParaNext: false });
	});

	it('ya integrado, en el compartido, aunque su worktree paralelo siga; un rol fuera del grupo, siempre en el compartido', () => {
		const ui = paralelo('ui');
		commitEn(ui, 'ui', 30);
		const sha = commitEn(worktree, 'ui', 30);
		sello(worktree, 'ui');
		paralelo('cleaner');
		expect(juzgado('ui')).toEqual({ rol: 'ui', checkout: worktree, commit: sha, verdeParaNext: true });
		expect(juzgado('cleaner')).toEqual({ rol: 'cleaner', checkout: worktree, commit: undefined, verdeParaNext: false });
	});
});

describe('textoDeNext: el bloque de cada rol', () => {
	const rol = (nombre: string) => ({ rol: nombre, prompt: `prompt de ${nombre}`, traspaso: [] });
	it('en paralelo cada prompt termina con una línea vacía; un rol solo, no', () => {
		expect(textoDeNext({ accion: 'paralelo', salteados: [], roles: [rol('a'), rol('b')] })).toBe('PARALELO: a, b\n\nSIGUIENTE: a\n\nprompt de a\n\nSIGUIENTE: b\n\nprompt de b\n\n');
		expect(textoDeNext({ accion: 'rol', salteados: [], roles: [rol('a')] })).toBe('SIGUIENTE: a\n\nprompt de a\n');
	});
});
