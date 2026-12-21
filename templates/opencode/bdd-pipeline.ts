// Written by `bdd-pipeline install --agent opencode`: do not edit, the next install replaces it.
// The gate at stop in OpenCode: when a child session (a subagent) finishes a run, it runs
// `bdd-pipeline hook` with the session's agent, and sends the failure back to that session.
// No error may leave this file: OpenCode would lose the plugin, or more. A gate that could
// not run lets the role stop, and `bdd-pipeline next` still asks for it.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Sesion {
	parentID?: string;
	agent?: string;
	location?: { directory?: string };
}

/** What the plugin uses of OpenCode's context. */
interface Contexto {
	event: { subscribe(opciones: { signal: AbortSignal }): AsyncIterable<{ type: string; data?: { sessionID?: string } }> };
	session: {
		get(pedido: { sessionID: string }): Promise<Sesion>;
		prompt(mensaje: { sessionID: string; text: string }): Promise<unknown>;
	};
}

/** Relative to the home of whoever runs OpenCode, or absolute. */
const LANZADOR = resolve(homedir(), '{{lanzador}}');
const PROYECTO = fileURLToPath(new URL('../..', import.meta.url));
/** The hook's exit code when the role must go on, with the reason on stderr. */
const CODIGO_DE_BLOQUEO = 2;
/** Before subscribing again: it doubles after each subscription that brought no event. */
const ESPERA_MINIMA_MS = 50;
const ESPERA_MAXIMA_MS = 5_000;

/** One OpenCode may serve several projects: a session that says it works outside this one is not ours. */
function esDeOtroProyecto(sesion: Sesion): boolean {
	const directorio = sesion.location?.directory;
	if (!directorio) return false;
	const ruta = relative(realpathSync(PROYECTO), realpathSync(directorio));
	return ruta.split('/')[0] === '..' || isAbsolute(ruta);
}

/** Runs the hook without blocking OpenCode; gives the text for the role when it must go on. */
function correrHook(agente: string, sessionID: string): Promise<string | undefined> {
	return new Promise((resolver, rechazar) => {
		const { CLAUDE_PROJECT_DIR: _, ...env } = process.env;
		const hijo = spawn(LANZADOR, ['hook'], { cwd: PROYECTO, env, stdio: ['pipe', 'ignore', 'pipe'] });
		let errores = '';
		hijo.stderr.setEncoding('utf8');
		hijo.stderr.on('data', (texto: string) => (errores += texto));
		hijo.on('error', rechazar);
		hijo.on('close', (codigo) => resolver(codigo === CODIGO_DE_BLOQUEO ? errores : undefined));
		// A hook that ends without reading its input breaks the pipe: its exit code already says what happened.
		hijo.stdin.on('error', () => {});
		hijo.stdin.end(JSON.stringify({ agent_type: agente, agent_id: sessionID }));
	});
}

async function atenderParada(ctx: Contexto, sessionID: string, senal: AbortSignal): Promise<void> {
	try {
		const sesion = await ctx.session.get({ sessionID });
		// Without a parent it is the main session, the orchestrator's.
		if (senal.aborted || !sesion.parentID || !sesion.agent || esDeOtroProyecto(sesion)) return;
		const falla = await correrHook(sesion.agent, sessionID);
		if (falla !== undefined && !senal.aborted) await ctx.session.prompt({ sessionID, text: falla });
	} catch {
		// The role stops without this gate; the next stop is handled as usual.
	}
}

/** Waits `ms`, or until the plugin closes. The timer does not keep OpenCode running. */
function pausa(ms: number, senal: AbortSignal): Promise<void> {
	return new Promise((resolver) => {
		const terminar = () => {
			clearTimeout(temporizador);
			senal.removeEventListener('abort', terminar);
			resolver();
		};
		const temporizador = setTimeout(terminar, ms);
		temporizador.unref();
		senal.addEventListener('abort', terminar);
	});
}

/** Handles the stops until the plugin closes. The subscription ends when OpenCode's server restarts: then it subscribes again. */
async function escuchar(ctx: Contexto, senal: AbortSignal): Promise<void> {
	let espera = ESPERA_MINIMA_MS;
	while (!senal.aborted) {
		try {
			for await (const evento of ctx.event.subscribe({ signal: senal })) {
				if (senal.aborted) return;
				espera = ESPERA_MINIMA_MS;
				// Not awaited: a gate takes minutes, and the other sessions' stops keep coming.
				if (evento.type === 'session.execution.succeeded' && evento.data?.sessionID) void atenderParada(ctx, evento.data.sessionID, senal);
			}
		} catch {
			// A subscription that fails is one that ended.
		}
		if (senal.aborted) return;
		await pausa(espera, senal);
		espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
	}
}

export default {
	id: 'bdd-pipeline',
	async setup(ctx: Contexto): Promise<() => void> {
		const cierre = new AbortController();
		void escuchar(ctx, cierre.signal);
		return () => cierre.abort();
	}
};
