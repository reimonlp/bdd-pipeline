import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, gitConFecha, repoNuevo } from './apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function runStatus() {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'status'], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');

	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(principal, 'docs/pipeline/pendientes.txt'), 'features/login.feature\n');

	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: {
				mainCheckout: principal,
				worktree: worktree,
				spec: 'docs/spec.md',
				pending: 'docs/pipeline/pendientes.txt',
				tmp: 'tmp',
				agents: '.claude/agents'
			},
			branches: {
				integration: 'v2',
				worktree: 'wt/pipeline'
			},
			tools: {}
		})
	);
});

describe('bdd-pipeline status', () => {
	it('reports when no active package is set', () => {
		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('No hay feature activa');
	});

	it('reports specification phase progress', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n\n## Log\n- L1 pedido del usuario\n\n## Specs\n\n## Artefactos\n');

		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Feature: docs/pipeline/paquetes/login.md');
		expect(r.stdout).toContain('analyst');
		expect(r.stdout).toContain('spec-writer');
	});

	it('reports implementation progress with commits and gates', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()}\n`);
		writeFileSync(
			join(principal, PAQUETE),
			'# login\n\n## Log\n- L1 pedido\n\n## Specs\n- **S1** (§1): «regla»\n\n## Artefactos\n- `features/login.feature` (S1)\n'
		);

		// Commit de core en el worktree
		gitConFecha(worktree, 1_700_000_100, 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		// Marcar gate verde de core
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), 'huella-ok\n');

		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('[✓] core');
		expect(r.stdout).toContain('[→] acceptance');
	});
});

describe('bdd-pipeline status: la ETA de cada rol y de la cadena', () => {
	const MINUTO_MS = 60_000;
	const horaDe = (momento: number) => new Date(momento).toTimeString().slice(0, 5);
	const anotar = (evento: Record<string, unknown>) => writeFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${JSON.stringify(evento)}\n`, { flag: 'a' });

	/** A finished feature's history (core 10, acceptance 20, ui 30 ... qa 50 min), then the current feature from HEAD. */
	beforeEach(() => {
		let momento = 1_700_000_000;
		for (const [rol, minutos] of [['core', 10], ['acceptance', 20], ['ui', 30], ['cleaner', 5], ['architect', 5], ['hardener', 40], ['qa', 50]] as const) {
			momento += minutos * 60;
			gitConFecha(worktree, momento, 'commit', '-q', '--allow-empty', '-m', `antes\n\nBy ${rol}.\n\n${FIRMA}`);
		}
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n\n## Log\n- L1 pedido\n\n## Specs\n- **S1** (§1): «regla»\n\n## Artefactos\n- `features/login.feature` (S1)\n');
	});

	it('cada rol pendiente con su estimado, el que terminó con su real contra el estimado, y la cadena con su hora', () => {
		const ahora = Date.now();
		gitConFecha(worktree, Math.floor(ahora / 1000), 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		anotar({ tipo: 'parada', rol: 'core', paquete: PAQUETE, agente: 'a1', inicio: ahora - 12 * MINUTO_MS, fin: ahora, estado: 'DONE', commit: 'abc1234', minutos: 12, esperas: 0, estimado: 10 });
		const r = runStatus();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toMatch(/\[✓\] core +- commit \w+ \(sin gate verde\) · tomó 12 min \(estimado 10\)/);
		expect(r.stdout).toMatch(/\[→\] acceptance +- en progreso \/ siguiente rol · unos 20 min \(hasta 20\)/);
		expect(r.stdout).toMatch(/\[ \] ui +- pendiente · unos 30 min/);
		expect(r.stdout).toMatch(/^ETA de la cadena: unos 150 min, cerca de las \d\d:\d\d \(sin contar las esperas por vos\)\.$/m);
		expect(r.stdout).not.toContain('Esperas por vos');
	});

	it('el rol en curso suma lo que lleva desde su primer paso, y una pregunta ya respondida queda aparte', () => {
		const ahora = Date.now();
		gitConFecha(worktree, Math.floor((ahora - 30 * MINUTO_MS) / 1000), 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		const pregunta = ahora - 10 * MINUTO_MS;
		anotar({ tipo: 'parada', rol: 'acceptance', paquete: PAQUETE, agente: 'a2', inicio: ahora - 15 * MINUTO_MS, fin: pregunta, estado: 'QUESTION' });
		writeFileSync(join(worktree, 'tmp/progreso.log'), `${horaDe(ahora - 15 * MINUTO_MS)} acceptance: leer paquete\n${horaDe(ahora)} acceptance: sigo con la respuesta\n`);
		const r = runStatus();
		expect(r.stdout).toMatch(/\[→\] acceptance +- en progreso \/ siguiente rol · lleva [56] min de trabajo: le faltan unos 1[45] min/);
		expect(r.stdout).toMatch(/^ETA de la cadena: unos 1[45]\d min/m);
		expect(r.stdout).toMatch(/^Esperas por vos \(aparte de la ETA\): acceptance, pregunta, (9|10) min\.$/m);
	});

	it('un rol que preguntó y no volvió muestra la espera abierta, que no cuenta como trabajo', () => {
		const ahora = Date.now();
		const pregunta = ahora - 10 * MINUTO_MS;
		anotar({ tipo: 'parada', rol: 'core', paquete: PAQUETE, agente: 'a1', inicio: ahora - 13 * MINUTO_MS, fin: pregunta, estado: 'QUESTION' });
		const r = runStatus();
		expect(r.stdout).toContain(`[→] core           - en progreso / siguiente rol · esperando tu respuesta (pregunta) desde las ${horaDe(pregunta)}; lleva 3 min de trabajo`);
		expect(r.stdout).toContain(`Esperas por vos (aparte de la ETA): core, pregunta, abierta desde las ${horaDe(pregunta)} (10 min).`);
		expect(r.stdout).toMatch(/^ETA de la cadena: unos 157 min/m);
	});

	it('con la especificación sin terminar, la cadena cubre las 10 etapas y la aprobación queda aparte', () => {
		writeFileSync(join(principal, PAQUETE), '# login\n\n## Log\n- L1 pedido\n\n## Specs\n\n## Artefactos\n');
		const r = runStatus();
		expect(r.stdout).toMatch(/\[→\] spec-writer +- esperando especificación · sin historial/);
		expect(r.stdout).toMatch(/\[ \] gherkin-writer - esperando Gherkin · sin historial/);
		expect(r.stdout).toMatch(/\[ \] core +- pendiente · unos 10 min/);
		expect(r.stdout).toMatch(/^ETA de la cadena: al menos 160 min \(sin contar las esperas por vos\)\.$/m);
		expect(r.stdout).toMatch(/^Esperas por vos \(aparte de la ETA\): la aprobación de la especificación antes de core \(no se mide\)\.$/m);
	});
});
