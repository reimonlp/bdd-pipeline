import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, directorioTemporal, EJEMPLO } from './apoyo.ts';

const MINUTO_MS = 60_000;
let home: string;
let principal: string;
let worktree: string;

function eta(...args: string[]) {
	const r = spawnSync(process.execPath, [CLI, 'eta', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: EJEMPLO } });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A DONE stop as the hook records it, at `fin`, local time. */
function terminada(directorio: string, rol: string, paquete: string, fin: Date, real: number | null, estimado: number | null, esperas = 0): void {
	const parada = { tipo: 'parada', rol, paquete: `docs/pipeline/paquetes/${paquete}.md`, agente: 'a', inicio: real === null ? null : fin.getTime() - real * MINUTO_MS, fin: fin.getTime(), estado: 'DONE', commit: 'abc1234', minutos: real, esperas, estimado };
	appendFileSync(join(directorio, 'tmp/tiempos.jsonl'), `${JSON.stringify(parada)}\n`);
}

beforeEach(() => {
	home = directorioTemporal();
	principal = join(home, 'Work/tareas-hogar');
	worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
	for (const directorio of [principal, worktree]) mkdirSync(join(directorio, 'tmp'), { recursive: true });
});

describe('bdd-pipeline eta: estimado contra real', () => {
	it('las últimas corridas de cada rol con su estimado, su real, el error y las esperas aparte, y el error medio', () => {
		terminada(worktree, 'core', 'una', new Date(2026, 11, 8, 10, 5), 12, 10, 15);
		terminada(worktree, 'core', 'dos', new Date(2026, 11, 9, 9, 30), 6, 8);
		terminada(principal, 'spec-writer', 'dos', new Date(2026, 11, 9, 9, 0), 2.4, null);
		const r = eta();
		expect(r.codigo).toBe(0);
		expect(r.stderr).toBe('');
		expect(r.stdout).toBe(
			[
				'=== Estimado contra real (últimas 5 corridas por rol) ===',
				'analyst: sin corridas medidas.',
				'spec-writer:',
				'  2026-12-09 09:00 dos: real 2 min, sin estimado',
				'gherkin-writer: sin corridas medidas.',
				'core:',
				'  2026-12-08 10:05 una: estimado 10 min, real 12 min, error +2 min (+20%); esperas por vos 15 min aparte',
				'  2026-12-09 09:30 dos: estimado 8 min, real 6 min, error -2 min (-25%)',
				'  error medio: 2 min (23%) en 2 corridas',
				...['acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'].map((rol) => `${rol}: sin corridas medidas.`),
				''
			].join('\n')
		);
	});

	it('un rol y cuántas corridas; las que no tienen tiempo medido no cuentan', () => {
		for (const dia of [1, 2, 3]) terminada(worktree, 'qa', `f${dia}`, new Date(2026, 11, dia, 12, 0), 10 + dia, 10);
		terminada(worktree, 'qa', 'sin-inicio', new Date(2026, 11, 4, 12, 0), null, 10);
		const r = eta('qa', '--ultimas', '2');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe(
			[
				'=== Estimado contra real (últimas 2 corridas por rol) ===',
				'qa:',
				'  2026-12-02 12:00 f2: estimado 10 min, real 12 min, error +2 min (+20%)',
				'  2026-12-03 12:00 f3: estimado 10 min, real 13 min, error +3 min (+30%)',
				'  error medio: 3 min (25%) en 2 corridas',
				''
			].join('\n')
		);
	});

	it('un rol que no es de la cadena, o un número inválido, da el uso y sale con 1', () => {
		for (const args of [['nadie'], ['--ultimas', 'x'], ['--ultimas']]) {
			const r = eta(...args);
			expect(r.codigo).toBe(1);
			expect(r.stdout).toBe('');
			expect(r.stderr).toBe('uso: bdd-pipeline eta [rol] [--ultimas N]\n');
		}
	});
});
