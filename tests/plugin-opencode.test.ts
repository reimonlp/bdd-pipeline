// The logic of the OpenCode stop plugin, as `install --agent opencode` writes it: OpenCode is played by a fake context
// and the launcher by a script that records how it was called and ends as each case says.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type plugin from '../templates/opencode/bdd-pipeline.ts';
import { correrInstall, directorioTemporal, proyectoParaInstall } from './apoyo.ts';

type Contexto = Parameters<typeof plugin.setup>[0];
type Sesion = Awaited<ReturnType<Contexto['session']['get']>>;
interface Llamada {
	args: string[];
	cwd: string;
	entrada: { agent_type: string; agent_id: string };
	claude: string | null;
	otra: string | null;
}

const LANZADOR_FALSO = `#!/usr/bin/env node
const fs = require('node:fs');
const casa = process.env.HOME;
const entrada = JSON.parse(fs.readFileSync(0, 'utf8'));
const { CLAUDE_PROJECT_DIR: claude = null, OTRA: otra = null } = process.env;
fs.appendFileSync(casa + '/llamadas.jsonl', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), entrada, claude, otra }) + '\\n');
const respuesta = () => JSON.parse(fs.readFileSync(casa + '/' + entrada.agent_id + '.json', 'utf8'));
const terminar = () => {
	const { esperando, codigo = 0, texto = '', matar } = respuesta();
	if (esperando) return void setTimeout(terminar, 10);
	if (matar) process.kill(process.pid, 'SIGKILL');
	process.stderr.write(texto);
	process.exitCode = codigo;
};
terminar();
`;

let casa: string;
let proyecto: string;
let lanzador: string;
let sesiones: Record<string, Sesion>;
let enviados: { sessionID: string; text: string }[];
let limpiar: () => void;
let emitir: (evento: { type: string; data?: { sessionID?: string } }) => void;
let ctx: Contexto;

/** How the fake launcher ends for a child session. */
const responder = (sesion: string, respuesta: { codigo?: number; texto?: string; matar?: boolean; esperando?: boolean }) => {
	// Renamed into place: a launcher that waits reads it every 10 ms, and would break on a half-written file.
	writeFileSync(join(casa, `${sesion}.json.nuevo`), JSON.stringify(respuesta));
	renameSync(join(casa, `${sesion}.json.nuevo`), join(casa, `${sesion}.json`));
};
const llamadas = (): Llamada[] => (existsSync(join(casa, 'llamadas.jsonl')) ? readFileSync(join(casa, 'llamadas.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Llamada) : []);
const parar = (sessionID: string) => emitir({ type: 'session.execution.succeeded', data: { sessionID } });
const enviadosA = (sesion: string) => enviados.filter((e) => e.sessionID === sesion).map((e) => e.text);
const hasta = (comprobar: () => void) => vi.waitFor(comprobar, { timeout: 10_000, interval: 10 });
/** Time for a wrong message or hook to show up, once what had to happen did. */
const unRato = () => new Promise((r) => setTimeout(r, 150));

/** A later stop of another child is still handled: its hook runs and its failure is sent. */
async function siguienteParadaAtendida(): Promise<void> {
	responder('ses_testigo', { codigo: 2, texto: 'falla del testigo\n' });
	sesiones.ses_testigo = { parentID: 'ses_principal', agent: 'qa' };
	parar('ses_testigo');
	await hasta(() => expect(enviadosA('ses_testigo')).toEqual(['falla del testigo\n']));
	await unRato();
}

/** An event stream like OpenCode's: it ends when the signal aborts, unless `sorda`, which keeps delivering. */
function flujo(sorda = false): Contexto['event'] {
	const cola: { type: string }[] = [];
	let despertar = () => {};
	emitir = (evento) => {
		cola.push(evento);
		despertar();
	};
	return {
		async *subscribe({ signal }) {
			signal.addEventListener('abort', () => despertar());
			while (sorda || !signal.aborted) {
				if (cola.length > 0) yield cola.shift()!;
				else await new Promise<void>((r) => (despertar = r));
			}
			throw new Error('aborted');
		}
	};
}

async function cargar(): Promise<void> {
	const { default: instalado } = (await import(pathToFileURL(join(proyecto, '.opencode/plugins/bdd-pipeline.ts')).href)) as { default: typeof plugin };
	expect(instalado.id).toBe('bdd-pipeline');
	limpiar = await instalado.setup(ctx);
}

beforeEach(async () => {
	casa = directorioTemporal();
	proyecto = proyectoParaInstall();
	// Installed under the home, so the plugin finds the launcher in the home of whoever runs OpenCode: here, the fake one.
	expect(correrInstall(proyecto, ['--agent', 'opencode'], resolve('..')).codigo).toBe(0);
	lanzador = join(casa, basename(resolve('.')), 'bdd-pipeline');
	mkdirSync(join(lanzador, '..'));
	writeFileSync(lanzador, LANZADOR_FALSO);
	chmodSync(lanzador, 0o755);
	vi.stubEnv('HOME', casa);
	vi.stubEnv('CLAUDE_PROJECT_DIR', '/otro/proyecto');
	vi.stubEnv('OTRA', 'se conserva');
	enviados = [];
	sesiones = { ses_principal: { agent: 'build' }, ses_42: { parentID: 'ses_principal', agent: 'core' }, ses_43: { parentID: 'ses_principal', agent: 'acceptance' } };
	ctx = {
		event: flujo(),
		session: {
			get: async ({ sessionID }) => sesiones[sessionID] ?? Promise.reject(new Error('no existe')),
			prompt: async (mensaje) => void enviados.push(mensaje)
		}
	};
	await cargar();
});

afterEach(() => {
	limpiar();
	vi.unstubAllEnvs();
});

describe("OpenCode's stop plugin", () => {
	it('runs the hook in the project root with the child\'s agent and id, without CLAUDE_PROJECT_DIR, and sends its failure to that child once', async () => {
		responder('ses_42', { codigo: 2, texto: 'GATE core: FALLA en crap\nseñal «ñ»\n' });
		parar('ses_42');
		await hasta(() => expect(enviados).toEqual([{ sessionID: 'ses_42', text: 'GATE core: FALLA en crap\nseñal «ñ»\n' }]));
		await unRato();
		expect(enviados).toHaveLength(1);
		expect(llamadas()).toEqual([{ args: ['hook'], cwd: proyecto, entrada: { agent_type: 'core', agent_id: 'ses_42' }, claude: null, otra: 'se conserva' }]);
	});

	it('runs nothing for the main session, a session without agent or another event', async () => {
		sesiones.ses_sin_agente = { parentID: 'ses_principal' };
		parar('ses_principal');
		parar('ses_sin_agente');
		emitir({ type: 'session.execution.started', data: { sessionID: 'ses_42' } });
		emitir({ type: 'session.execution.succeeded' });
		await siguienteParadaAtendida();
		expect(llamadas().map((l) => l.entrada.agent_id)).toEqual(['ses_testigo']);
	});

	it('runs nothing for a child that works in another project, and runs it for one in this project', async () => {
		mkdirSync(join(proyecto, 'docs'));
		responder('ses_42', {});
		responder('ses_43', {});
		sesiones.ses_42 = { ...sesiones.ses_42, location: { directory: join(proyecto, 'docs') } };
		sesiones.ses_43 = { ...sesiones.ses_43, location: { directory: casa } };
		parar('ses_43');
		parar('ses_42');
		await siguienteParadaAtendida();
		expect(llamadas().map((l) => l.entrada.agent_id).sort()).toEqual(['ses_42', 'ses_testigo']);
	});

	it.each([
		['the gate passes', { codigo: 0, texto: 'un aviso' }],
		['the hook fails with another code', { codigo: 1, texto: 'bdd-pipeline: no encontré la config' }],
		['the hook is killed', { matar: true }]
	])('sends nothing when %s, and handles the next stop', async (_, respuesta) => {
		responder('ses_42', respuesta);
		parar('ses_42');
		await hasta(() => expect(llamadas()).toHaveLength(1));
		await siguienteParadaAtendida();
		expect(enviadosA('ses_42')).toEqual([]);
	});

	it('survives a launcher that is not there', async () => {
		rmSync(lanzador);
		parar('ses_42');
		await unRato();
		writeFileSync(lanzador, LANZADOR_FALSO, { mode: 0o755 });
		await siguienteParadaAtendida();
		expect(enviadosA('ses_42')).toEqual([]);
	});

	it('survives a hook that ends without reading its input', async () => {
		writeFileSync(lanzador, '#!/bin/sh\nexec <&-\necho falla >&2\nexit 2\n');
		sesiones.ses_42 = { parentID: 'ses_principal', agent: 'x'.repeat(1_000_000) };
		parar('ses_42');
		await hasta(() => expect(enviadosA('ses_42')).toEqual(['falla\n']));
	});

	it('survives a session it cannot read and a message that is refused', async () => {
		const { prompt } = ctx.session;
		const intentos: string[] = [];
		ctx.session.prompt = async (mensaje) => {
			intentos.push(mensaje.sessionID);
			if (mensaje.sessionID === 'ses_42') throw new Error('sesión cerrada');
			return prompt(mensaje);
		};
		responder('ses_42', { codigo: 2, texto: 'falla' });
		parar('ses_inexistente');
		parar('ses_42');
		await hasta(() => expect(intentos).toEqual(['ses_42']));
		await siguienteParadaAtendida();
		expect(intentos).toEqual(['ses_42', 'ses_testigo']);
	});

	it('runs the hook again when the child stops after a message', async () => {
		responder('ses_42', { codigo: 2, texto: 'primera' });
		parar('ses_42');
		await hasta(() => expect(enviadosA('ses_42')).toEqual(['primera']));
		responder('ses_42', { codigo: 2, texto: 'segunda' });
		parar('ses_42');
		await hasta(() => expect(enviadosA('ses_42')).toEqual(['primera', 'segunda']));
		responder('ses_42', { codigo: 0 });
		parar('ses_42');
		await hasta(() => expect(llamadas()).toHaveLength(3));
		await unRato();
		expect(enviadosA('ses_42')).toHaveLength(2);
	});

	it('a hook that takes long does not hold back another child\'s, and each gets its own result', async () => {
		responder('ses_42', { esperando: true });
		responder('ses_43', { codigo: 2, texto: 'falla de acceptance' });
		parar('ses_42');
		await hasta(() => expect(llamadas()).toHaveLength(1));
		parar('ses_43');
		await hasta(() => expect(enviados).toEqual([{ sessionID: 'ses_43', text: 'falla de acceptance' }]));
		responder('ses_42', { codigo: 2, texto: 'falla de core' });
		await hasta(() => expect(enviados).toEqual([{ sessionID: 'ses_43', text: 'falla de acceptance' }, { sessionID: 'ses_42', text: 'falla de core' }]));
	});

	it('its cleanup ends the subscription: later events run nothing and a hook still running sends nothing', async () => {
		limpiar();
		ctx.event = flujo(true);
		await cargar();
		responder('ses_42', { esperando: true });
		parar('ses_42');
		await hasta(() => expect(llamadas()).toHaveLength(1));
		limpiar();
		parar('ses_43');
		responder('ses_42', { codigo: 2, texto: 'tarde' });
		await unRato();
		await unRato();
		expect(llamadas()).toHaveLength(1);
		expect(enviados).toEqual([]);
	});

	it.each([
		['throws', () => { throw new Error('sin eventos'); }],
		['fails', async function* () { throw new Error('sin eventos'); }]
	])('setup does not fail when the subscription %s', async (_, subscribe) => {
		limpiar();
		ctx.event = { subscribe } as unknown as Contexto['event'];
		await cargar();
		await unRato();
	});
});

describe('when the event subscription ends without the plugin closed', () => {
	/** Subscriptions that end, or fail, when the case says; `emitir` reaches only the open one, and `ctx` counts them. */
	let abiertas: number;
	let maximoAbiertas: number;
	let momentos: number[];
	let cortar: (error?: Error) => void;

	/** `alAbrir` runs in each subscription before its first event: it may end it at once by calling `cortar`. */
	function suscripciones(alAbrir: (n: number) => void = () => {}): Contexto['event'] {
		[abiertas, maximoAbiertas, momentos] = [0, 0, []];
		return {
			async *subscribe({ signal }) {
				const cola: { type: string }[] = [];
				let fin: { error?: Error } | undefined;
				let despertar = () => {};
				emitir = (evento) => {
					cola.push(evento);
					despertar();
				};
				cortar = (error) => {
					fin = { error };
					despertar();
				};
				momentos.push(Date.now());
				maximoAbiertas = Math.max(maximoAbiertas, ++abiertas);
				signal.addEventListener('abort', () => cortar());
				try {
					alAbrir(momentos.length);
					for (;;) {
						if (cola.length > 0) yield cola.shift()!;
						else if (fin) break;
						else await new Promise<void>((r) => (despertar = r));
					}
					if (fin.error) throw fin.error;
				} finally {
					abiertas--;
				}
			}
		};
	}

	async function conEventos(event: Contexto['event']): Promise<void> {
		limpiar();
		ctx.event = event;
		await cargar();
	}

	const esperas = () => momentos.slice(1).map((m, i) => m - momentos[i]);

	afterEach(() => {
		limpiar();
		vi.useRealTimers();
	});

	it.each([
		['ends', undefined],
		['fails', new Error('se cortó')]
	])('and it %s, the next stop is handled, and a hook that was running still sends its result', async (_, error) => {
		await conEventos(suscripciones());
		responder('ses_42', { esperando: true });
		parar('ses_42');
		await hasta(() => expect(llamadas()).toHaveLength(1));
		cortar(error);
		await hasta(() => expect(momentos).toHaveLength(2));
		await siguienteParadaAtendida();
		responder('ses_42', { codigo: 2, texto: 'falla de core' });
		await hasta(() => expect(enviadosA('ses_42')).toEqual(['falla de core']));
		expect(maximoAbiertas).toBe(1);
	});

	it('and subscribing itself throws, it tries again and handles the next stop', async () => {
		const event = suscripciones();
		let intentos = 0;
		await conEventos({
			subscribe(opciones) {
				if (++intentos < 3) throw new Error('sin servidor');
				return event.subscribe(opciones);
			}
		});
		await hasta(() => expect(momentos).toHaveLength(1));
		await siguienteParadaAtendida();
		expect(intentos).toBe(3);
	});

	it('waits longer after each failed try, up to a cap, and again from the shortest after an event', async () => {
		vi.useFakeTimers();
		await conEventos(suscripciones((n) => {
			if (n === 12) emitir({ type: 'otro' });
			cortar();
		}));
		await vi.advanceTimersByTimeAsync(120_000);
		const [primeras, siguientes] = [esperas().slice(0, 11), esperas().slice(11)];
		const tope = Math.max(...primeras);
		expect(primeras[0]).toBeGreaterThan(0);
		expect(tope).toBeLessThanOrEqual(10_000);
		for (const [i, espera] of primeras.entries()) if (i > 0) expect(espera === tope || espera > primeras[i - 1]).toBe(true);
		expect(primeras.at(-1)).toBe(tope);
		expect(siguientes.slice(0, 11)).toEqual(primeras);
		expect(Math.max(...siguientes)).toBe(tope);
		expect(maximoAbiertas).toBe(1);
	});

	it.each([
		['subscribed', () => {}, 1],
		['waiting', () => cortar(), 1]
	])('closed while %s, it does not subscribe again and leaves no timer', async (_, alAbrir, veces) => {
		vi.useFakeTimers();
		await conEventos(suscripciones(alAbrir));
		await vi.advanceTimersByTimeAsync(0);
		limpiar();
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(momentos).toHaveLength(veces);
		expect(abiertas).toBe(0);
	});
});
