import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { inicioDelTranscript } from '../src/eta.ts';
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
				'    sin desglose',
				'gherkin-writer: sin corridas medidas.',
				'core:',
				'  2026-12-08 10:05 una: estimado 10 min, real 12 min, error +2 min (+20%); esperas por vos 15 min aparte',
				'    sin desglose',
				'  2026-12-09 09:30 dos: estimado 8 min, real 6 min, error -2 min (-25%)',
				'    sin desglose',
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
				'    sin desglose',
				'  2026-12-03 12:00 f3: estimado 10 min, real 13 min, error +3 min (+30%)',
				'    sin desglose',
				'  error medio: 3 min (25%) en 2 corridas',
				''
			].join('\n')
		);
	});

	it('un estimado de 0 min da el error en minutos, sin porcentaje, y no entra al porcentaje medio', () => {
		terminada(worktree, 'core', 'una', new Date(2026, 11, 8, 10, 5), 7, 0);
		terminada(worktree, 'core', 'dos', new Date(2026, 11, 9, 9, 30), 6, 8);
		const r = eta('core');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe(
			[
				'=== Estimado contra real (últimas 5 corridas por rol) ===',
				'core:',
				'  2026-12-08 10:05 una: estimado 0 min, real 7 min, error +7 min',
				'    sin desglose',
				'  2026-12-09 09:30 dos: estimado 8 min, real 6 min, error -2 min (-25%)',
				'    sin desglose',
				'  error medio: 5 min (25%) en 2 corridas',
				''
			].join('\n')
		);
		expect(r.stdout).not.toContain('Infinity');
	});

	it('si ninguna corrida tiene porcentaje, el error medio va solo en minutos', () => {
		terminada(worktree, 'core', 'una', new Date(2026, 11, 8, 10, 5), 7, 0);
		const r = eta('core');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('  error medio: 7 min en 1 corridas\n');
		expect(r.stdout).not.toContain('Infinity');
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

/** A DONE stop with gate data: `ejecuciones` as [seconds, resultado, steps in seconds], `esperas` in seconds; all inside the run. */
function conGate(directorio: string, rol: string, paquete: string, fin: Date, real: number, estimado: number, ejecuciones: [number, 'paso' | 'fallo' | 'reuso', Record<string, number>?][], esperas: number[] = []): void {
	const inicio = fin.getTime() - real * MINUTO_MS;
	const gate = {
		ejecuciones: ejecuciones.map(([segundos, resultado, pasos = {}]) => ({ inicio, fin: inicio + segundos * 1000, resultado, pasos: Object.fromEntries(Object.entries(pasos).map(([p, s]) => [p, s * 1000])) })),
		esperas: esperas.map((segundos) => ({ inicio, fin: inicio + segundos * 1000 }))
	};
	const parada = { tipo: 'parada', rol, paquete: `docs/pipeline/paquetes/${paquete}.md`, agente: 'a', inicio, fin: fin.getTime(), estado: 'DONE', commit: 'abc1234', minutos: real, esperas: 0, estimado, gate };
	appendFileSync(join(directorio, 'tmp/tiempos.jsonl'), `${JSON.stringify(parada)}\n`);
}

describe('bdd-pipeline eta: desglose de cada corrida en gate y modelo', () => {
	it('bajo cada corrida, el gate con sus corridas y fallidas y el modelo; la espera por otro gate solo si no es cero', () => {
		conGate(worktree, 'core', 'a', new Date(2026, 11, 13, 10, 0), 32, 30, [[300, 'fallo'], [300, 'fallo'], [120, 'paso'], [30, 'reuso']], [120]);
		conGate(worktree, 'core', 'b', new Date(2026, 11, 14, 10, 0), 30.4, 30, [[100, 'fallo'], [0, 'paso']], [25]);
		const r = eta('core');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe(
			[
				'=== Estimado contra real (últimas 5 corridas por rol) ===',
				'core:',
				'  2026-12-13 10:00 a: estimado 30 min, real 32 min, error +2 min (+7%)',
				'    gate 13 min (3 corridas, 2 fallidas), modelo 17 min, esperando otro gate 2 min',
				'  2026-12-14 10:00 b: estimado 30 min, real 30 min, error +0 min (+1%)',
				'    gate 2 min (2 corridas, 1 fallidas), modelo 28 min',
				'  error medio: 1 min (4%) en 2 corridas',
				'  desglose medio: gate 7 min, modelo 23 min, esperando otro gate 1 min (23% gate) en 2 corridas',
				''
			].join('\n')
		);
	});

	it('el modelo toma la diferencia redondeada y nunca baja de 0', () => {
		conGate(worktree, 'core', 'a', new Date(2026, 11, 14, 10, 0), 2.4, 30, [[100, 'fallo']], [40]);
		expect(eta('core').stdout).toContain('\n    gate 2 min (1 corridas, 1 fallidas), modelo 0 min, esperando otro gate 1 min\n');
	});

	it('los pasos del gate, media por corrida, del más lento al más rápido, y el resumen; una corrida sin datos no cuenta', () => {
		terminada(worktree, 'core', 'viejo', new Date(2026, 11, 12, 10, 0), 30, 30);
		conGate(worktree, 'core', 'a', new Date(2026, 11, 13, 10, 0), 30, 30, [[300, 'fallo', { tests: 240, check: 180 }], [300, 'paso', { mutación: 400 }]]);
		conGate(worktree, 'core', 'b', new Date(2026, 11, 14, 10, 0), 30, 30, [[480, 'paso', { tests: 480, check: 60 }]]);
		const r = eta('core');
		expect(r.stdout).toBe(
			[
				'=== Estimado contra real (últimas 5 corridas por rol) ===',
				'core:',
				'  2026-12-12 10:00 viejo: estimado 30 min, real 30 min, error +0 min (+0%)',
				'    sin desglose',
				'  2026-12-13 10:00 a: estimado 30 min, real 30 min, error +0 min (+0%)',
				'    gate 10 min (2 corridas, 1 fallidas), modelo 20 min',
				'  2026-12-14 10:00 b: estimado 30 min, real 30 min, error +0 min (+0%)',
				'    gate 8 min (1 corridas, 0 fallidas), modelo 22 min',
				'  error medio: 0 min (0%) en 3 corridas',
				'  pasos del gate, media por corrida: tests 6 min, mutación 3 min, check 2 min en 2 corridas',
				'  desglose medio: gate 9 min, modelo 21 min (30% gate) en 2 corridas',
				''
			].join('\n')
		);
	});

	it('sin ninguna ejecución del gate: gate 0 y todo modelo; sin corridas con datos no hay resumen', () => {
		conGate(worktree, 'core', 'a', new Date(2026, 11, 14, 10, 0), 32, 30, []);
		terminada(worktree, 'qa', 'a', new Date(2026, 11, 14, 10, 0), 32, 30);
		expect(eta('core').stdout).toContain(
			['    gate 0 min (0 corridas, 0 fallidas), modelo 32 min', '  error medio: 2 min (7%) en 1 corridas', '  desglose medio: gate 0 min, modelo 32 min (0% gate) en 1 corridas', ''].join('\n')
		);
		const qa = eta('qa').stdout;
		expect(qa).toContain('    sin desglose\n  error medio: 2 min (7%) en 1 corridas\n');
		expect(qa).not.toContain('desglose medio');
		expect(qa).not.toContain('pasos del gate');
	});
});

describe('inicioDelTranscript: when the working interval of a subagent started', () => {
	const BLOQUE = 64 * 1024;
	const T = Date.parse('2026-12-09T10:00:00.000Z');
	const entrada = (momento: number, texto = '') => JSON.stringify({ texto, timestamp: new Date(momento).toISOString() });
	/** A line without a moment, of `largo` bytes with its end of line. */
	const relleno = (largo: number) => `${'x'.repeat(largo - 1)}\n`;
	function leer(texto: string, despues = 0): number | null {
		const ruta = join(home, 'agente.jsonl');
		writeFileSync(ruta, texto);
		return inicioDelTranscript(ruta, despues);
	}

	it('is the first entry after the moment given, not one at that same moment', () => {
		const texto = [entrada(T), entrada(T + 1), entrada(T + 2), ''].join('\n');
		expect(leer(texto)).toBe(T);
		expect(leer(texto, T - 1)).toBe(T);
		expect(leer(texto, T)).toBe(T + 1);
		expect(leer(texto, T + 1)).toBe(T + 2);
		expect(leer(texto, T + 2)).toBeNull();
	});

	it('follows the order of the file, and passes over what has no moment', () => {
		expect(leer(`no es json\n\n{"timestamp":"ayer"}\n{"timestamp":""}\n${entrada(T + 5)}\n${entrada(T)}\n`)).toBe(T + 5);
	});

	it('reads the last line without its end of line', () => {
		expect(leer(entrada(T))).toBe(T);
		expect(leer(`${entrada(T)}\n${entrada(T + 1)}`, T)).toBe(T + 1);
		expect(leer(`${entrada(T)}\n${entrada(T + 1)}`, T + 1)).toBeNull();
	});

	it.each([
		['right after the first block', BLOQUE],
		['cut by the end of a block', BLOQUE - 30],
		['cut in its end of line', BLOQUE - entrada(T).length],
		['some blocks later', 3 * BLOQUE + 7]
	])('finds an entry %s', (_, antes) => {
		expect(leer(`${relleno(antes)}${entrada(T)}\n`)).toBe(T);
		expect(leer(`${relleno(antes)}${entrada(T)}`)).toBe(T);
	});

	it('finds the moment of an entry longer than two blocks, also with a letter cut by a block', () => {
		expect(leer(`${entrada(T, 'x'.repeat(2 * BLOQUE + 10))}\n`)).toBe(T);
		expect(leer(`${entrada(T, `x${'ñ'.repeat(BLOQUE)}`)}\n`)).toBe(T);
	});

	it('a short last block does not read what is left of the one before', () => {
		const clave = '"timestamp":"';
		const hora = `${'x'.repeat(clave.length)}2026-12-09T10:00:00.000Z"`;
		expect(leer(`${hora}${relleno(BLOQUE - hora.length)}${clave}`)).toBeNull();
	});

	it('without a transcript, or with one it cannot read, is null', () => {
		expect(inicioDelTranscript(undefined, 0)).toBeNull();
		expect(inicioDelTranscript('', 0)).toBeNull();
		expect(inicioDelTranscript(join(home, 'no-existe'), 0)).toBeNull();
		expect(inicioDelTranscript(home, 0)).toBeNull();
		expect(leer('')).toBeNull();
	});

	it.skipIf(!existsSync('/proc/self/fd'))('leaves no file open, whether it finds the entry, does not or cannot read', () => {
		leer(`${entrada(T)}\n${relleno(BLOQUE)}`);
		const abiertos = () => readdirSync('/proc/self/fd').length;
		const antes = abiertos();
		for (let i = 0; i < 40; i++) {
			expect(inicioDelTranscript(join(home, 'agente.jsonl'), 0)).toBe(T);
			expect(inicioDelTranscript(join(home, 'agente.jsonl'), T)).toBeNull();
			expect(inicioDelTranscript(home, 0)).toBeNull();
		}
		// Others in this process may open one meanwhile, but not one for each call.
		expect(abiertos() - antes).toBeLessThan(20);
	});
});
