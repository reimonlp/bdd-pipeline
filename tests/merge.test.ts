import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/una.md';
const ESPECIFICADO = `# una\n\n## Specs\n- **S1**: «regla»\n\n## Artefactos\n- Gherkin: \`features/una.feature\` (S1)\n`;

let raiz: string;
let principal: string;
let worktree: string;
let config: string;

function configurar(parallel: unknown = [['acceptance', 'ui']]): void {
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
	const propio = { steps: ['propio'] };
	config = escribirConfig(
		join(raiz, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: { ...ejemplo.paths, mainCheckout: principal, worktree },
			branches: { ...ejemplo.branches, worktree: 'wt' },
			roles: { ...ejemplo.roles, parallel },
			gate: {
				...gate,
				steps: { ...gate.steps, propio: { command: 'npm run propio --silent' } },
				roles: { ...gate.roles, acceptance: propio, ui: propio }
			}
		})
	);
}

function correr(comando: string[], cwd = worktree, stdin?: string) {
	const r = spawnSync(process.execPath, [CLI, ...comando], {
		cwd,
		input: stdin,
		encoding: 'utf8',
		env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, CLAUDE_PROJECT_DIR: principal }
	});
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

function commitEn(dir: string, archivo: string, texto: string, rol: string): void {
	mkdirSync(join(dir, archivo, '..'), { recursive: true });
	writeFileSync(join(dir, archivo), texto);
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', `cambio de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
}

/** The green stamp the gate leaves for `rol` on the checkout's HEAD (it names the commit, as next requires). */
function sello(checkout: string, rol: string): void {
	mkdirSync(join(checkout, 'tmp'), { recursive: true });
	writeFileSync(join(checkout, 'tmp', `gate-verde-${rol}`), `huella\n${git(checkout, 'rev-parse', 'HEAD')}\n`);
}

function crearParalelo(rol: string): string {
	const wtRol = `${worktree}-${rol}`;
	const ramaRol = `wt-${rol}`;
	git(worktree, 'worktree', 'add', '-q', '-b', ramaRol, wtRol, 'HEAD');
	mkdirSync(join(wtRol, 'tmp'), { recursive: true });
	writeFileSync(join(wtRol, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(wtRol, 'tmp/base-de-feature'), readFileSync(join(worktree, 'tmp/base-de-feature'), 'utf8'));
	return wtRol;
}

beforeEach(() => {
	raiz = directorioTemporal();
	principal = join(raiz, 'principal');
	worktree = join(raiz, 'wt');
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(principal);
	repoNuevo(principal);
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'spec');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt', worktree, 'v2');
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	writeFileSync(join(raiz, 'bin/npm'), '#!/bin/bash\nexit 0\n');
	chmodSync(join(raiz, 'bin/npm'), 0o755);
	configurar();
	commitEn(worktree, 'src/core.ts', 'export const a = 1;\n', 'core');
	sello(worktree, 'core');
});

describe('roles.parallel: config validation', () => {
	it('rejects non-consecutive, unknown, duplicate or singleton parallel groups', () => {
		configurar([['core', 'cleaner']]);
		expect(correr(['next']).salida).toContain('consecutivos');
		configurar([['acceptance']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
		configurar([['acceptance', 'ui'], ['ui', 'cleaner']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
		configurar([['acceptance', 'inexistente']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
	});
});

describe('roles.parallel: next, hook, merge and status', () => {
	it('next announces PARALELO with prompts for both parallel roles and their worktree paths', () => {
		const r = correr(['next']);
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('PARALELO: acceptance, ui');
		expect(r.salida).toContain(`SIGUIENTE: acceptance`);
		expect(r.salida).toContain(`Worktree: ${worktree}-acceptance`);
		expect(r.salida).toContain(`SIGUIENTE: ui`);
		expect(r.salida).toContain(`Worktree: ${worktree}-ui`);
		expect(r.salida).toContain('bdd-pipeline merge');
	});

	it('hook runs the gate inside the parallel worktree when it exists', () => {
		const wtAcc = crearParalelo('acceptance');
		commitEn(wtAcc, 'src/acc.ts', 'export const acc = 1;\n', 'acceptance');
		const evento = JSON.stringify({ agent_type: 'acceptance', agent_id: 'a1' });
		const r = correr(['hook'], principal, evento);
		expect(r.codigo).toBe(0);
		expect(existsSync(join(wtAcc, 'tmp/gate-verde-acceptance'))).toBe(true);
		expect(existsSync(join(worktree, 'tmp/gate-verde-acceptance'))).toBe(false);
	});

	it('next announces SIGUIENTE: merge once all parallel branches have commits, and merge integrates and cleans up', () => {
		const wtAcc = crearParalelo('acceptance');
		const wtUi = crearParalelo('ui');
		commitEn(wtAcc, 'src/acc.ts', 'export const acc = 1;\n', 'acceptance');
		commitEn(wtUi, 'src/ui.ts', 'export const ui = 1;\n', 'ui');
		sello(wtAcc, 'acceptance');
		sello(wtUi, 'ui');
		writeFileSync(
			join(wtAcc, 'tmp/tiempos.jsonl'),
			`${JSON.stringify({ tipo: 'gate', rol: 'acceptance', inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } })}\n${JSON.stringify({ tipo: 'parada', rol: 'acceptance', paquete: PAQUETE, agente: 'a1', inicio: 1000, fin: 61000, estado: 'DONE', minutos: 1, gate: { ejecuciones: [{ inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } }], esperas: [] } })}\n`
		);
		writeFileSync(
			join(wtUi, 'tmp/tiempos.jsonl'),
			`${JSON.stringify({ tipo: 'parada', rol: 'ui', paquete: PAQUETE, agente: 'u1', inicio: 1000, fin: 121000, estado: 'DONE', minutos: 2 })}\n`
		);
		writeFileSync(join(wtAcc, 'tmp/gate-pasos-comunes.json'), JSON.stringify({ check: 'hash-check' }));
		writeFileSync(join(wtUi, 'tmp/gate-pasos-comunes.json'), JSON.stringify({ lint: 'hash-lint' }));
		writeFileSync(join(wtAcc, 'tmp/mutantes-muertos.json'), JSON.stringify(['m1', 'm2']));
		writeFileSync(join(wtUi, 'tmp/mutantes-muertos.json'), JSON.stringify(['m2', 'm3']));
		writeFileSync(join(wtAcc, 'tmp/mutantes-asesinos.json'), JSON.stringify({ b1: { archivo: 'tests/a.test.ts' } }));

		const st = correr(['status']);
		expect(st.codigo).toBe(0);
		expect(st.salida).toContain('paralelo');

		const nxt = correr(['next']);
		expect(nxt.codigo).toBe(0);
		expect(nxt.salida).toContain('SIGUIENTE: merge');

		const m = correr(['merge']);
		expect(m.codigo).toBe(0);
		expect(m.salida).toContain('MERGE: OK');
		expect(existsSync(join(worktree, 'src/acc.ts'))).toBe(true);
		expect(existsSync(join(worktree, 'src/ui.ts'))).toBe(true);
		expect(existsSync(wtAcc)).toBe(false);
		expect(existsSync(wtUi)).toBe(false);
		const tiempos = readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8');
		expect(tiempos).toContain('"rol":"acceptance"');
		expect(tiempos).toContain('"rol":"ui"');
		expect(tiempos).toContain(JSON.stringify({ tipo: 'gate', rol: 'acceptance', inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } }));
		expect(correr(['eta', 'acceptance']).salida).toContain('\n    gate 0 min (1 corridas, 0 fallidas), modelo 1 min\n');
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/gate-pasos-comunes.json'), 'utf8'))).toEqual({
			check: 'hash-check',
			lint: 'hash-lint'
		});
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/mutantes-muertos.json'), 'utf8'))).toEqual(['m1', 'm2', 'm3']);
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/mutantes-asesinos.json'), 'utf8'))).toEqual({
			b1: { archivo: 'tests/a.test.ts' }
		});

		// After merge, next advances to cleaner.
		const despues = correr(['next']);
		expect(despues.salida).toContain('SIGUIENTE: cleaner');
	});

	it.each([['--help', 0], ['--dry-run', 1]])('merge %s with the branches ready integrates nothing and leaves their worktrees', (arg, codigo) => {
		const roles = ['acceptance', 'ui'].map((rol) => {
			const wtRol = crearParalelo(rol);
			commitEn(wtRol, `src/${rol}.ts`, 'export const x = 1;\n', rol);
			sello(wtRol, rol);
			return wtRol;
		});
		const antes = git(worktree, 'rev-parse', 'HEAD');
		expect(correr(['merge', arg]).codigo).toBe(codigo);
		expect(git(worktree, 'rev-parse', 'HEAD')).toBe(antes);
		expect(roles.map((dir) => existsSync(dir))).toEqual([true, true]);
	});

	it('merge aborts cleanly on conflict and preserves parallel worktrees', () => {
		const wtAcc = crearParalelo('acceptance');
		const wtUi = crearParalelo('ui');
		commitEn(wtAcc, 'src/compartido.ts', 'export const x = "acc";\n', 'acceptance');
		commitEn(wtUi, 'src/compartido.ts', 'export const x = "ui";\n', 'ui');

		const m = correr(['merge']);
		expect(m.codigo).toBe(1);
		expect(m.salida).toContain('CONFLICTO');
		expect(existsSync(wtAcc)).toBe(true);
		expect(existsSync(wtUi)).toBe(true);
		expect(git(worktree, 'status', '--porcelain')).toBe('');
	});

	it('uses max instead of sum for parallel stage ETA', () => {
		const eventos = [
			{ tipo: 'parada', rol: 'acceptance', paquete: 'p1.md', agente: 'a', inicio: 0, fin: 10 * 60_000, estado: 'DONE', minutos: 10 },
			{ tipo: 'parada', rol: 'ui', paquete: 'p1.md', agente: 'u', inicio: 0, fin: 20 * 60_000, estado: 'DONE', minutos: 20 },
			{ tipo: 'parada', rol: 'cleaner', paquete: 'p1.md', agente: 'c', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'architect', paquete: 'p1.md', agente: 'ar', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'hardener', paquete: 'p1.md', agente: 'h', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'qa', paquete: 'p1.md', agente: 'q', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 }
		];
		writeFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${eventos.map((e) => JSON.stringify(e)).join('\n')}\n`);
		// max(10, 20) + 5 + 5 + 5 + 5 = 40 min (sum would be 50 min)
		const r = correr(['next']);
		expect(r.salida).toContain('unos 40 min');
	});
});
