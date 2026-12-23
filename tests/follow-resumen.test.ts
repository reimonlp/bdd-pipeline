import { appendFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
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

	it('at the estimate, to the minute, it is not past it yet', () => {
		main(['qa', '30']);
		avanzar(30);
		expect(resumenes()).toEqual([]);
		avanzar(5);
		expect(resumenes()).toHaveLength(1);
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

describe('follow: what it reads', () => {
	const conConfig = (cambios: Parameters<typeof configEjemplo>[0]) => {
		process.env.BDD_PIPELINE_CONFIG = escribirConfig(join(home, 'config.json'), configEjemplo(cambios));
	};
	const carpetaDe = (nombre: string) => {
		const carpeta = join(home, 'Work/tareas-hogar-worktrees', nombre, 'tmp');
		mkdirSync(carpeta, { recursive: true });
		return carpeta;
	};

	it('a role of a parallel group whose own worktree does not exist yet is followed in the shared one', () => {
		conConfig({ roles: { ...configEjemplo().roles, parallel: [['core', 'acceptance']] } });
		main(['acceptance']);
		expect(existsSync(join(tmp, 'seguimiento-acceptance.json'))).toBe(true);
	});

	it('a role outside the parallel groups is followed in the shared one, whatever other folder has its name', () => {
		const ajena = carpetaDe('pipeline-qa');
		main(['qa']);
		expect(existsSync(join(tmp, 'seguimiento-qa.json'))).toBe(true);
		expect(existsSync(join(ajena, 'seguimiento-qa.json'))).toBe(false);
	});

	it.each(['{}', '[]', 'null', '{"start":1,"lastUpdate":2}', '{"start":1,"lastUpdate":"x","leido":0}', '{"start":null,"lastUpdate":2,"leido":0}'])('starts anew when the record is %s', (registro) => {
		writeFileSync(join(tmp, 'seguimiento-qa.json'), registro);
		main(['qa', '27', '--continuar']);
		expect(avisos).toEqual([]);
		expect(resumenes()).toEqual(['qa: lleva 0 min (estimado 27); última novedad hace 0 min']);
		expect(JSON.parse(readFileSync(join(tmp, 'seguimiento-qa.json'), 'utf8'))).toMatchObject({ start: Date.now(), lastUpdate: Date.now(), leido: 16 });
	});

	it('without --continuar it does not resume from the record of an earlier follow', () => {
		escribirRegistro({ start: Date.now() - 50 * MINUTO_MS, lastUpdate: Date.now(), leido: 0 });
		main(['qa', '27']);
		escribir(join(tmp, 'u1.log'), 'x\n');
		avanzar(5);
		expect(avisos).toEqual([]);
		expect(resumenes()).toEqual(['qa: lleva 5 min (estimado 27); última novedad hace 5 min']);
	});

	it('counts the tests again when the log changed only its size or only its time', () => {
		conConfig({ follow: { suiteLogs: { qa: 'tmp/suite.log' } } });
		const suite = join(tmp, 'suite.log');
		main(['qa']);
		const momento = Date.now() + MINUTO_MS;
		const conMomento = (texto: string, ms: number) => {
			writeFileSync(suite, texto);
			utimesSync(suite, ms / 1000, ms / 1000);
			avanzar(5);
			return resumenes().at(-1)?.split('; ').at(-1);
		};
		expect(conMomento('✓✓\n', momento)).toBe('la suite lleva 2 tests pasados');
		expect(conMomento('✓✓✓\n', momento)).toBe('la suite lleva 3 tests pasados');
		expect(conMomento('✓xxxxxx\n', momento + MINUTO_MS)).toBe('la suite lleva 1 tests pasados');
	});

	it('a folder named like a log is no news, nor is a log older than the follow', () => {
		hace(log, 120);
		writeFileSync(join(tmp, 'viejo.log'), 'x\n');
		hace(join(tmp, 'viejo.log'), 60);
		mkdirSync(join(tmp, 'carpeta.log'));
		escribirRegistro({ start: Date.now() - 10 * MINUTO_MS, lastUpdate: Date.now(), leido: 16 });
		main(['qa', '--continuar']);
		expect(resumenes()).toEqual(['qa: lleva 10 min; última novedad hace 120 min']);
	});

	it('does not remove the temporary of a live follower of another user', () => {
		const ajeno = join(tmp, 'seguimiento-qa.json.1');
		writeFileSync(ajeno, '{}');
		main(['qa']);
		expect(existsSync(ajeno)).toBe(true);
	});

	it.each([[[]], [['--continuar']]])('after the release line it prints nothing else, with %j', (opciones: string[]) => {
		const salir = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
		escribirRegistro({ start: Date.now(), lastUpdate: Date.now(), leido: 16 });
		const liberado = '10:31 qa: hook SubagentStop: gate OK, permitiendo cierre del rol\n';
		if (opciones.length > 0) appendFileSync(log, liberado);
		main(['qa', '27', ...opciones]);
		if (opciones.length === 0) appendFileSync(log, liberado);
		avanzar(0.25);
		appendFileSync(log, '10:32 qa: otra cosa\n');
		avanzar(1);
		expect(avisos).toEqual([liberado, '']);
		expect(lineas).toEqual([]);
		// It exits once its output is flushed.
		expect(salir).not.toHaveBeenCalled();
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

	it.each([
		[60 * MINUTO_MS, 180],
		[60 * MINUTO_MS + 1, 0]
	])('after %i ms without a follower the role has been running for %i min', (pausa, lleva) => {
		escribirRegistro({ start: Date.now() - 180 * MINUTO_MS, lastUpdate: Date.now() - pausa, leido: 16 });
		main(['qa', '--continuar']);
		expect(resumenes()[0]).toMatch(new RegExp(`^qa: lleva ${lleva} min;`));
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

describe('follow: the ETA of the role and of the chain, and the waits for the user apart', () => {
	const PAQUETE = 'docs/pipeline/paquetes/una.md';
	const horaDe = (momento: number) => new Date(momento).toTimeString().slice(0, 5);
	const anotar = (evento: Record<string, unknown>) => appendFileSync(join(tmp, 'tiempos.jsonl'), `${JSON.stringify(evento)}\n`);
	/** A finished run of `rol` in another package: `minutos` of work. */
	const corrida = (rol: string, minutos: number, dias: number) => {
		const fin = Date.now() - dias * 24 * 60 * MINUTO_MS;
		anotar({ tipo: 'parada', rol, paquete: 'docs/pipeline/paquetes/vieja.md', agente: `${rol}${dias}`, inicio: fin - minutos * MINUTO_MS, fin, estado: 'DONE' });
	};

	const seguimientoDeHardener = (registro: Record<string, unknown>) => writeFileSync(join(tmp, 'seguimiento-hardener.json'), JSON.stringify(registro));

	beforeEach(() => {
		writeFileSync(join(tmp, 'paquete-actual'), `${PAQUETE}\n`);
		corrida('hardener', 20, 3);
		corrida('hardener', 30, 2);
		corrida('qa', 40, 2);
	});

	it('the summary says what is left of the role, by what it worked, and when the chain would end', () => {
		seguimientoDeHardener({ start: Date.now() - 10 * MINUTO_MS, lastUpdate: Date.now(), leido: 16 });
		main(['hardener', '30', '--continuar']);
		const fin = horaDe(Date.now() + 60 * MINUTO_MS);
		expect(lineas).toEqual([`hardener: lleva 10 min (estimado 30); última novedad hace 0 min; le faltan unos 20 min; lo que falta de la cadena: unos 60 min, cerca de las ${fin}`]);
	});

	it('a role that resumed after a question adds the work it did before it', () => {
		anotar({ tipo: 'parada', rol: 'hardener', paquete: PAQUETE, agente: 'a1', inicio: Date.now() - 40 * MINUTO_MS, fin: Date.now() - 35 * MINUTO_MS, estado: 'QUESTION' });
		seguimientoDeHardener({ start: Date.now() - 10 * MINUTO_MS, lastUpdate: Date.now(), leido: 16 });
		main(['hardener', '30', '--continuar']);
		expect(lineas[0]).toMatch(/^hardener: lleva 10 min \(estimado 30\); última novedad hace 0 min; le faltan unos 15 min; lo que falta de la cadena: unos 55 min/);
	});

	it('past its p90 the role adds nothing more', () => {
		seguimientoDeHardener({ start: Date.now() - 45 * MINUTO_MS, lastUpdate: Date.now(), leido: 16 });
		main(['hardener', '30', '--continuar']);
		expect(lineas[0]).toMatch(/; pasó su p90 \(30 min\); lo que falta de la cadena: unos 40 min, cerca de las \d\d:\d\d$/);
	});

	it('when the role stopped with a question it says it waits for the user instead of «sin actividad», at most every 15 minutes', () => {
		main(['qa', '27']);
		avanzar(2);
		const pregunta = Date.now();
		anotar({ tipo: 'parada', rol: 'qa', paquete: PAQUETE, agente: 'a1', inicio: pregunta - 2 * MINUTO_MS, fin: pregunta, estado: 'QUESTION' });
		hace(log, 0);
		avanzar(3);
		expect(resumenes()).toEqual([`qa: esperando tu respuesta (pregunta) desde las ${horaDe(pregunta)}, hace 3 min; no cuenta en la ETA`]);
		avanzar(10);
		expect(resumenes()).toHaveLength(1);
		avanzar(5);
		expect(resumenes()[1]).toBe(`qa: esperando tu respuesta (pregunta) desde las ${horaDe(pregunta)}, hace 18 min; no cuenta en la ETA`);
		expect(resumenes().join('\n')).not.toContain('sin actividad');
	});

	describe('it does not wait for the user', () => {
		const pregunta = (cambios: Record<string, unknown> = {}, momento = Date.now()) =>
			anotar({ tipo: 'parada', rol: 'qa', paquete: PAQUETE, agente: 'a1', inicio: momento - MINUTO_MS, fin: momento, estado: 'QUESTION', ...cambios });
		const quieto = ['qa: sin actividad desde hace 5 min (lleva 5 min, estimado 1)'];

		beforeEach(() => hace(log, 0));

		it.each([
			['of another role', { rol: 'core' }],
			['about another package', { paquete: 'docs/pipeline/paquetes/otra.md' }]
		])('for a question %s', (_caso, cambios) => {
			main(['qa', '1']);
			pregunta(cambios);
			avanzar(5);
			expect(resumenes()).toEqual(quieto);
		});

		it('for a question from before the follow started, but it does for one asked at that very moment', () => {
			const antes = Date.now() - 1;
			main(['qa', '1']);
			pregunta({}, antes);
			avanzar(5);
			expect(resumenes()).toEqual(quieto);
			vi.clearAllTimers();
			lineas = [];
			main(['qa', '1']);
			pregunta();
			hace(log, 0);
			avanzar(5);
			expect(resumenes()[0]).toContain('qa: esperando tu respuesta (pregunta)');
		});

		it('when there was news more than a minute after the question', () => {
			main(['qa', '1']);
			pregunta();
			avanzar(3);
			hace(log, 0);
			avanzar(2);
			expect(resumenes()).toEqual(['qa: sin actividad desde hace 2 min (lleva 5 min, estimado 1)']);
		});
	});
});
