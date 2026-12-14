import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, directorioTemporal, EJEMPLO } from '../apoyo.ts';

let home: string;
let worktree: string;

function eta(...args: string[]) {
	const r = spawnSync(process.execPath, [CLI, 'eta', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: EJEMPLO } });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

function parada(real: number, extra: object = {}): string {
	const fin = new Date(2026, 11, 14, 10, 0).getTime();
	return JSON.stringify({ tipo: 'parada', rol: 'core', paquete: 'docs/pipeline/paquetes/a.md', agente: 'a', inicio: fin - real * 60_000, fin, estado: 'DONE', commit: 'abc1234', minutos: real, esperas: 0, estimado: 30, ...extra });
}

beforeEach(() => {
	home = directorioTemporal();
	worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
});

describe('bdd-pipeline eta: registro y desglose, casos límite', () => {
	it('una línea JSON que no es un objeto (null) se ignora y el resto se lee', () => {
		appendFileSync(join(worktree, 'tmp/tiempos.jsonl'), `null\n5\n${parada(30)}\n`);
		const r = eta('core');
		expect(r.codigo).toBe(0);
		expect(r.stderr).toBe('');
		expect(r.stdout).toContain('a: estimado 30 min, real 30 min');
	});

	it('con real 0 el porcentaje de gate es 0% y no NaN', () => {
		const gate = { ejecuciones: [{ inicio: 0, fin: 0, resultado: 'paso', pasos: {} }], esperas: [] };
		appendFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${parada(0, { gate })}\n`);
		const r = eta('core');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('(0% gate) en 1 corridas');
		expect(r.stdout).not.toContain('NaN');
	});
});
