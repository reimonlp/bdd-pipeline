// bdd-pipeline hook — the SubagentStop hook: when a role finishes, run its gate
// where it works (main checkout for the specification roles, shared worktree for
// the others). If it fails, exit 2 and the error goes back to the subagent,
// which keeps working. After hook.maxBlocks blocks of the same subagent it lets
// it stop, to avoid a loop; the orchestrator sees the failure when verifying.
// Each stop that ends the subagent's turn (gate OK, a reported QUESTION or
// BLOCKED, the block limit) is appended to <tmp>/tiempos.jsonl (see eta.ts),
// and so is each wait for the gate lock held by another role's gate.
// OpenCode's plugin runs it with Claude's input. Antigravity's Stop hook runs it as
// `hook --agent antigravity --rol <rol>`: the same rule, with that agent's input and answer.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, type FSWatcher, mkdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODIGO_OCUPADO, CODIGO_SIN_TIEMPO, duenoVivo } from './bloqueo.ts';
import { cargarConfig, type Config, encontrarConfig, expandir, rutaDeCheckout } from './config.ts';
import { anotarEvento, corridas, datosDeGate, type Estado, type Evento as EventoDelRegistro, inicioDelTranscript, leerMediciones, leerRegistro, minutos, type Parada } from './eta.ts';
import { grupoParaleloDe, worktreeParalelo } from './paralelo.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));

/** jq's `a // b`: the alternative when the value is missing, null or false. */
function campo(entrada: Record<string, unknown>, ...claves: string[]): string | undefined {
	for (const clave of claves) {
		const valor = entrada[clave];
		if (valor !== undefined && valor !== null && valor !== false) return String(valor);
	}
	return undefined;
}

function leerEntrada(texto: string): Record<string, unknown> {
	try {
		const datos = JSON.parse(texto);
		return datos !== null && typeof datos === 'object' ? datos : {};
	} catch {
		return {};
	}
}

const MINUTO_MS = 60_000;
const CADA_SONDEO_MS = 1_000;

/** Waits up to `ms` or wakes immediately if `gate.lock` changes in `tmp` (e.g. released by the other gate). */
function esperarBloqueo(tmp: string, ms: number): Promise<void> {
	return new Promise((resolver) => {
		let resuelto = false;
		let observador: FSWatcher | undefined;
		const terminar = () => {
			if (resuelto) return;
			resuelto = true;
			clearTimeout(temporizador);
			observador?.close();
			resolver();
		};
		const temporizador = setTimeout(terminar, ms);
		try {
			observador = watch(tmp, (_evento, archivo) => {
				if (!archivo || archivo === 'gate.lock') terminar();
			});
			observador.on('error', () => {
				observador?.close();
				observador = undefined;
			});
		} catch {
			observador = undefined;
		}
	});
}

const reloj = () => new Date().toTimeString().slice(0, 5);

/** `QUESTION` or `BLOCKED` if the role's report says so and was written after HEAD's commit (an older report belongs to an earlier run). */
function estadoReportado(worktree: string, ruta: string): string | undefined {
	try {
		const estado = /^STATUS: (QUESTION|BLOCKED)\s*$/.exec(readFileSync(ruta, 'utf8').split('\n')[0])?.[1];
		if (!estado) return undefined;
		const commit = spawnSync('git', ['log', '-1', '--format=%ct'], { cwd: worktree, encoding: 'utf8' });
		return statSync(ruta).mtimeMs > Number(commit.stdout) * 1000 ? estado : undefined;
	} catch {
		return undefined;
	}
}

const redondo = (n: number) => Math.round(n * 10) / 10;

/** The status the role's last message ends its turn with, for the timing record only (the gate decision does not use it). */
function estadoDelMensaje(mensaje: string | undefined): Estado | undefined {
	const estado = /^STATUS: (QUESTION|BLOCKED)\s*$/m.exec(mensaje ?? '')?.[1];
	return estado as Estado | undefined;
}

function paqueteActual(tmp: string): string {
	const ruta = join(tmp, 'paquete-actual');
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : '';
}

/** What a DONE stop says of the run it ends: its commit, active minutes, waits, estimate and, when every interval has a start, gate data. */
function datosDeLaCorrida(tmp: string, worktree: string, eventos: EventoDelRegistro[], parada: Parada): Partial<Parada> {
	const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).stdout.trim();
	const corrida = corridas([...eventos, parada]).filter((c) => c.rol === parada.rol && c.paquete === parada.paquete).at(-1)!;
	return {
		commit,
		minutos: corrida.completa ? redondo(minutos(corrida.activoMs)) : null,
		esperas: redondo(minutos(corrida.esperas.reduce((suma, e) => suma + (e.hasta === undefined ? 0 : e.hasta - e.desde), 0))),
		estimado: corrida.estimado ?? null,
		...(corrida.completa ? { gate: datosDeGate(corrida, leerMediciones(tmp)) } : {})
	};
}

/** Appends the stop to the timing record; a DONE stop also carries the data of its run. Never fails the hook. */
function registrarParada(tmp: string, worktree: string, datos: Record<string, unknown>, rol: string, agente: string, estado: Estado): void {
	try {
		const eventos = leerRegistro(tmp);
		const previa = eventos.filter((e): e is Parada => e.tipo === 'parada' && e.agente === agente && e.rol === rol).at(-1);
		const transcript = campo(datos, 'agent_transcript_path');
		// Without a transcript (OpenCode, Antigravity) the interval starts where the previous one ended; the first one has no known start.
		const inicio = transcript ? inicioDelTranscript(transcript, previa?.fin ?? 0) : (previa?.fin ?? null);
		const parada: Parada = { tipo: 'parada', rol, paquete: paqueteActual(tmp), agente, inicio, fin: Date.now(), estado };
		anotarEvento(tmp, estado === 'DONE' ? { ...parada, ...datosDeLaCorrida(tmp, worktree, eventos, parada) } : parada);
	} catch {
		// The record is for the estimates: a role is never kept from stopping by it.
	}
}

/** HEAD of the checkout when its tree is clean, else undefined. */
function commitLimpio(directorio: string): string | undefined {
	const estado = spawnSync('git', ['status', '--porcelain'], { cwd: directorio, encoding: 'utf8' });
	if (estado.status !== 0 || estado.stdout.trim() !== '') return undefined;
	const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: directorio, encoding: 'utf8' });
	return head.status === 0 ? head.stdout.trim() : undefined;
}

const USO = 'uso: bdd-pipeline hook [--agent antigravity --rol <rol>]';

/** What an agent's stop event says: who stopped, and where the project is when the event names it. */
interface Evento {
	/** The event as received, without its trailing newlines. */
	entrada: string;
	/** In the names of Claude's event. */
	datos: Record<string, unknown>;
	/** CLAUDE_PROJECT_DIR, only for the agents that call the hook as Claude does. */
	proyecto?: string;
}

/** $(cat): the trailing newlines go away. */
const leerStdin = () => readFileSync(0, 'utf8').replace(/\n+$/, '');

/** Claude's `SubagentStop`, and OpenCode's plugin: the text for the role goes on stderr with exit 2. */
async function hookDeClaude(): Promise<number> {
	const entrada = leerStdin();
	const texto = await atenderParada({ entrada, datos: leerEntrada(entrada), proyecto: process.env.CLAUDE_PROJECT_DIR });
	if (texto === undefined) return 0;
	process.stderr.write(texto);
	return 2;
}

/** Antigravity's `Stop` (spec «The gate at stop in OpenCode and Antigravity»): the role is the one its hook file names; the text goes in the JSON that makes the loop go on. */
async function hookDeAntigravity(rol: string): Promise<number> {
	const entrada = leerStdin();
	const texto = await atenderParada({ entrada, datos: { agent_type: rol, agent_id: leerEntrada(entrada).conversationId } });
	if (texto !== undefined) process.stdout.write(`${JSON.stringify({ decision: 'continue', reason: texto })}\n`);
	return 0;
}

export async function main(args: string[] = []): Promise<number> {
	if (!args.includes('--agent')) return hookDeClaude();
	const [opcion, agente, opcionDeRol, rol] = args;
	if (args.length === 4 && opcion === '--agent' && agente === 'antigravity' && opcionDeRol === '--rol') return hookDeAntigravity(rol);
	console.error(USO);
	return 1;
}

/** Where a role of the chain works: the main checkout, the shared worktree or its own one in a parallel group. Undefined for any other agent. */
function checkoutDelRol(config: Config, rol: string, proyecto: string): string | undefined {
	if (config.roles.specification.includes(rol)) return proyecto;
	if (!config.roles.implementation.includes(rol)) return undefined;
	const compartido = rutaDeCheckout(config, config.paths.worktree);
	const paralelo = grupoParaleloDe(config, rol) ? worktreeParalelo(compartido, rol) : undefined;
	return paralelo && existsSync(paralelo) ? paralelo : compartido;
}

/** A stop of a role of the chain, and where it leaves its data. */
interface ParadaDeRol {
	config: Config;
	rol: string;
	worktree: string;
	tmp: string;
	/** Adds a line to the progress log. */
	anotar: (mensaje: string) => void;
}

interface CorridaDelGate {
	status: number | null;
	/** One stream, in write order, as `$(gate 2>&1)` gives it. */
	salida: string;
}

/** The role waits while the hook runs, and an agent idle for too long is killed with its gate: the gate gets a deadline instead. */
const minutosDeGate = (config: Config) => config.hook.gateMinutes ?? 8;

/** The gate uses the hook's own config, as the old hook ran the main checkout's gate. */
function correrGate({ config, rol, worktree }: ParadaDeRol): Promise<CorridaDelGate> {
	return new Promise((resolver) => {
		const hijo = spawn(process.execPath, [CLI, 'gate', rol], {
			cwd: worktree,
			env: { ...process.env, BDD_PIPELINE_CONFIG: config.archivo, BDD_PIPELINE_DEADLINE: String(Date.now() + minutosDeGate(config) * MINUTO_MS) }
		});
		let salida = '';
		hijo.stdout.on('data', (d) => (salida += String(d)));
		hijo.stderr.on('data', (d) => (salida += String(d)));
		hijo.on('error', (err) => resolver({ status: 1, salida: `${salida}${err.message}\n` }));
		hijo.on('close', (status) => resolver({ status, salida }));
	});
}

/** The wait for the lock, from the first refused try to the try that ran: `eta` shows it apart from the gate. */
function anotarEspera(tmp: string, rol: string, inicio: number, fin: number): void {
	try {
		anotarEvento(tmp, { tipo: 'espera-gate', rol, inicio, fin });
	} catch {
		// The record is for the estimates.
	}
}

/** Who holds the lock, for a message; nothing when no live gate does. */
const nombreDelDueno = (dueno: ReturnType<typeof duenoVivo>) => (dueno ? ` (${dueno.role}, pid ${dueno.pid})` : '');

/**
 * Runs the gate. One refused by the lock is not a failed gate: it waits for the other one (no block counted, nothing
 * sent to the subagent) and runs again. After `hook.waitMinutes` it returns the text for the role instead.
 */
async function correrGateEnTurno(parada: ParadaDeRol): Promise<CorridaDelGate | string> {
	const { config, rol, tmp, anotar } = parada;
	const minutosDeEspera = config.hook.waitMinutes ?? 45;
	const desde = Date.now();
	let intento = desde;
	let gate = await correrGate(parada);
	if (gate.status !== CODIGO_OCUPADO) return gate;
	let ultimoAviso = 0;
	const vencida = () => Date.now() - desde >= minutosDeEspera * MINUTO_MS;
	const rendirse = (dueno: ReturnType<typeof duenoVivo>) => {
		anotarEspera(tmp, rol, desde, Date.now());
		const aviso = `otro gate sigue corriendo tras ${minutosDeEspera} min${nombreDelDueno(dueno)}`;
		anotar(aviso);
		return `${aviso}; volvé a terminar cuando haya terminado\n`;
	};
	while (gate.status === CODIGO_OCUPADO) {
		const dueno = duenoVivo(tmp);
		if (!dueno) {
			intento = Date.now();
			gate = await correrGate(parada);
			// Refused with no owner: a gate stuck in its turn to take the lock.
			if (gate.status === CODIGO_OCUPADO && vencida()) return rendirse(duenoVivo(tmp));
			continue;
		}
		if (vencida()) return rendirse(dueno);
		if (Date.now() - ultimoAviso >= MINUTO_MS) {
			anotar(`esperando a otro gate${nombreDelDueno(dueno)}`);
			ultimoAviso = Date.now();
		}
		await esperarBloqueo(tmp, Number(process.env.BDD_PIPELINE_HOOK_POLL_MS) || CADA_SONDEO_MS);
	}
	anotarEspera(tmp, rol, desde, intento);
	return gate;
}

/** Whether the role stops again on the commit in `registro` with a clean tree. If not, `registro` keeps the commit of this block. */
function repiteElBloqueo(worktree: string, registro: string): boolean {
	const head = commitLimpio(worktree);
	if (head && existsSync(registro) && readFileSync(registro, 'utf8') === head) return true;
	if (head) writeFileSync(registro, head);
	else rmSync(registro, { force: true });
	return false;
}

/** Adds one to the agent's blocks and returns how many it has. */
function contarBloqueo(contador: string): number {
	const previo = existsSync(contador) ? Number.parseInt(readFileSync(contador, 'utf8'), 10) : 0;
	const n = (Number.isNaN(previo) ? 0 : previo) + 1;
	writeFileSync(contador, `${n}\n`);
	return n;
}

/** Runs the stopped role's gate where it works. Returns the text for a role that must go on, or undefined when it may stop. */
async function atenderParada({ entrada, datos, proyecto: indicado }: Evento): Promise<string | undefined> {
	const config = cargarConfig(encontrarConfig(process.cwd(), indicado));
	const proyecto = indicado || rutaDeCheckout(config, config.paths.mainCheckout);
	const rol = campo(datos, 'agent_type', 'subagent_type') ?? '';
	const agente = campo(datos, 'agent_id', 'session_id') ?? 'sin-id';
	const worktree = checkoutDelRol(config, rol, proyecto);
	if (worktree === undefined) return undefined;

	const tmp = join(worktree, config.paths.tmp);
	mkdirSync(tmp, { recursive: true });
	writeFileSync(join(tmp, 'ultimo-subagent-stop.json'), `${entrada}\n`);

	const anotar = (mensaje: string) => {
		try {
			appendFileSync(join(tmp, 'progreso.log'), `${reloj()} ${rol}: hook SubagentStop: ${mensaje}\n`);
		} catch {
			// The log is only for the orchestrator's Monitor.
		}
	};
	const registrar = (estado: Estado) => registrarParada(tmp, worktree, datos, rol, agente, estado);

	const reportado = estadoReportado(worktree, join(tmp, `reporte-${rol}.txt`));
	if (reportado) {
		anotar(`el rol reportó STATUS: ${reportado}; no corro el gate`);
		registrar(reportado as Estado);
		return undefined;
	}
	anotar('verificando gate...');
	const gate = await correrGateEnTurno({ config, rol, worktree, tmp, anotar });
	if (typeof gate === 'string') return gate;
	if (gate.status === CODIGO_SIN_TIEMPO) {
		anotar(`el gate no terminó en ${minutosDeGate(config)} min; dejo parar al rol, el orquestador corre el gate`);
		return undefined;
	}
	const contador = join(tmp, `gate-bloqueos-${agente}`);
	const commitBloqueado = `${contador}.head`;
	if (gate.status === 0) {
		rmSync(contador, { force: true });
		rmSync(commitBloqueado, { force: true });
		anotar('gate OK, permitiendo cierre del rol');
		registrar(estadoDelMensaje(campo(datos, 'last_assistant_message')) ?? 'DONE');
		return undefined;
	}
	// A role that stops again on the same commit with a clean tree changed nothing: the gate would fail the same way
	// (it returns the recorded failure), so another round only spends the role's turns. Let it stop for review.
	if (repiteElBloqueo(worktree, commitBloqueado)) {
		anotar('el rol no cambió nada desde el bloqueo anterior (mismo commit); permitiendo parada para revisión');
		registrar('LIMITE');
		return undefined;
	}
	const n = contarBloqueo(contador);
	const limite = config.hook.maxBlocks;
	if (n > limite) {
		anotar(`límite de ${limite} bloqueos alcanzado, permitiendo parada para revisión`);
		registrar('LIMITE');
		return undefined;
	}
	anotar(`gate falló (intento ${n} de ${limite}), devolviendo errores al subagente`);
	const salida = gate.salida.replace(/\n+$/, '').split('\n').slice(-70).join('\n');
	const comando = expandir(config.commands.hookGate, { projectDir: proyecto });
	return `${salida}\n\nCorregí la falla, commiteá y volvé a terminar. Para correr el gate vos: ${comando} ${rol}\n`;
}
