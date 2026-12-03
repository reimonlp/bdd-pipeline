import { appendFileSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/follow.ts';
import { configEjemplo, directorioTemporal, EJEMPLO, escribirConfig } from './apoyo.ts';

const MINUTO_MS = 60_000;

let home: string;
let tmp: string;
let log: string;
let lineas: string[];
let avisos: string[];
let entorno: NodeJS.ProcessEnv;

/** Sets a file's modification time to `minutos` ago on the (fake) clock. */
function hace(ruta: string, minutos: number): void {
	const momento = (Date.now() - minutos * MINUTO_MS) / 1000;
	utimesSync(ruta, momento, momento);
}

/** Writes a file whose modification time is the (fake) present, as a role writing now would. */
function escribir(ruta: string, texto: string): void {
	writeFileSync(ruta, texto);
	hace(ruta, 0);
}

function avanzar(minutos: number): void {
	vi.advanceTimersByTime(minutos * MINUTO_MS);
}

function escribirRegistro(registro: Record<string, unknown>): void {
	writeFileSync(join(tmp, 'seguimiento-qa.json'), JSON.stringify(registro));
}

const resumenes = () => lineas.filter((l) => l.startsWith('qa: '));

beforeEach(() => {
	vi.useFakeTimers({ now: Date.now(), toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
	entorno = { ...process.env };
	home = directorioTemporal();
	process.env.HOME = home;
	process.env.BDD_PIPELINE_CONFIG = EJEMPLO;
	tmp = join(home, 'Work/tareas-hogar-worktrees/pipeline/tmp');
	mkdirSync(tmp, { recursive: true });
	log = join(tmp, 'progreso.log');
	writeFileSync(log, '10:00 qa: viejo\n');
	lineas = [];
	avisos = [];
	vi.spyOn(console, 'log').mockImplementation((...args) => void lineas.push(args.join(' ')));
	vi.spyOn(process.stdout, 'write').mockImplementation((texto) => (avisos.push(String(texto)), true));
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
	process.env = entorno;
});

describe('follow: the periodic summary only says something new', () => {
	it('prints no summary while nothing changed, but still prints a new progress line', () => {
		main(['qa']);
		avanzar(5);
		avanzar(5);
		expect(resumenes()).toEqual([]);
		appendFileSync(log, '10:12 qa: un paso\n');
		avanzar(0.25);
		expect(avisos).toEqual(['10:12 qa: un paso\n']);
		expect(resumenes()).toEqual([]);
	});

	it('prints the summary when the suite test counter changed, and not again until it changes', () => {
		escribirConfig(join(home, 'config.json'), configEjemplo({ follow: { suiteLogs: { qa: 'tmp/suite.log' } } }));
		process.env.BDD_PIPELINE_CONFIG = join(home, 'config.json');
		main(['qa', '27']);
		escribir(join(tmp, 'suite.log'), '✓ uno\n✓ dos\n');
		avanzar(5);
		expect(resumenes()).toEqual(['qa: lleva 5 min (estimado 27); última novedad hace 5 min; la suite lleva 2 tests pasados']);
		avanzar(5);
		expect(resumenes()).toHaveLength(1);
		escribir(join(tmp, 'suite.log'), '✓ uno\n✓ dos\n✓ tres\n');
		avanzar(5);
		expect(resumenes()[1]).toBe('qa: lleva 15 min (estimado 27); última novedad hace 5 min; la suite lleva 3 tests pasados');
	});

	it('a log of the role in tmp/ that changed since the follow started is news, and the last news comes from it', () => {
		hace(log, 55);
		main(['qa', '27']);
		avanzar(3);
		escribir(join(tmp, 'u1.log'), 'trabajando\n');
		avanzar(2);
		expect(resumenes()).toEqual(['qa: lleva 5 min (estimado 27); última novedad hace 2 min']);
	});

	it('ignores logs older than the follow and anything that is not a .log', () => {
		writeFileSync(join(tmp, 'viejo.log'), 'x\n');
		hace(join(tmp, 'viejo.log'), 120);
		hace(log, 120);
		main(['qa']);
		writeFileSync(join(tmp, 'notas.txt'), 'x\n');
		avanzar(10);
		expect(resumenes()).toEqual([]);
	});

	it('once past the estimate it says there was no activity, at most every 15 minutes', () => {
		main(['qa', '27']);
		hace(log, 0);
		avanzar(25);
		expect(resumenes()).toEqual([]);
		avanzar(5);
		expect(resumenes()).toEqual(['qa: sin actividad desde hace 30 min (lleva 30 min, estimado 27)']);
		avanzar(10);
		expect(resumenes()).toHaveLength(1);
		avanzar(5);
		expect(resumenes()[1]).toBe('qa: sin actividad desde hace 45 min (lleva 45 min, estimado 27)');
	});

	it('without an estimate there is no inactivity line', () => {
		main(['qa']);
		avanzar(60);
		expect(resumenes()).toEqual([]);
	});

	it('activity ends the silence: the summary comes back with the news', () => {
		main(['qa', '27']);
		avanzar(30);
		expect(resumenes()).toHaveLength(1);
		escribir(join(tmp, 'u1.log'), 'otra vez\n');
		avanzar(5);
		expect(resumenes()[1]).toBe('qa: lleva 35 min (estimado 27); última novedad hace 5 min');
	});
});

describe('follow --continuar: the elapsed clock', () => {
	const DOS_DIAS = 2 * 24 * 60;

	it('starts a fresh clock after a pause of days, and still shows what was logged meanwhile', () => {
		hace(log, DOS_DIAS);
		escribirRegistro({ start: Date.now() - (DOS_DIAS + 120) * MINUTO_MS, lastUpdate: Date.now() - DOS_DIAS * MINUTO_MS, leido: 0 });
		appendFileSync(log, '10:30 qa: retomado\n');
		main(['qa', '57', '--continuar']);
		expect(avisos.join('')).toContain('10:30 qa: retomado');
		expect(resumenes()).toEqual(['qa: lleva 0 min (estimado 57); última novedad hace 0 min']);
	});

	it('keeps the clock when it is resumed within the hour', () => {
		hace(log, 59);
		escribirRegistro({ start: Date.now() - 180 * MINUTO_MS, lastUpdate: Date.now() - 59 * MINUTO_MS, leido: 16 });
		main(['qa', '57', '--continuar']);
		expect(resumenes()).toEqual(['qa: lleva 180 min (estimado 57); última novedad hace 59 min']);
	});

	it('keeps the clock of a role that was quiet for an hour while a follower was alive', () => {
		hace(log, 90);
		escribirRegistro({ start: Date.now() - 100 * MINUTO_MS, lastUpdate: Date.now() - 90 * MINUTO_MS, visto: Date.now() - 10 * MINUTO_MS, leido: 16 });
		main(['qa', '57', '--continuar']);
		expect(resumenes()).toEqual(['qa: lleva 100 min (estimado 57); última novedad hace 90 min']);
	});

	it('a follower records that it is alive, so a quiet hour is not mistaken for a pause', () => {
		main(['qa']);
		avanzar(70);
		const registro = JSON.parse(readFileSync(join(tmp, 'seguimiento-qa.json'), 'utf8'));
		expect(Date.now() - registro.visto).toBeLessThan(MINUTO_MS);
	});
});
