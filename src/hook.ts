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
import { cargarConfig, encontrarConfig, expandir, rutaDeCheckout } from './config.ts';
import { anotarEvento, corridas, datosDeGate, type Estado, inicioDelTranscript, leerMediciones, leerRegistro, minutos, type Parada } from './eta.ts';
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

/** Appends the stop to the timing record; a DONE stop also carries its run's active minutes, waits, estimate and gate data. Never fails the hook. */
function registrarParada(tmp: string, worktree: string, datos: Record<string, unknown>, rol: string, agente: string, estado: Estado): void {
	try {
		const eventos = leerRegistro(tmp);
		const previa = eventos.filter((e): e is Parada => e.tipo === 'parada' && e.agente === agente && e.rol === rol).at(-1);
		const paquete = existsSync(join(tmp, 'paquete-actual')) ? readFileSync(join(tmp, 'paquete-actual'), 'utf8').trim() : '';
		const transcript = campo(datos, 'agent_transcript_path');
		// Without a transcript (OpenCode, Antigravity) the interval starts where the previous one ended; the first one has no known start.
		const inicio = transcript ? inicioDelTranscript(transcript, previa?.fin ?? 0) : (previa?.fin ?? null);
		const parada: Parada = { tipo: 'parada', rol, paquete, agente, inicio, fin: Date.now(), estado };
		if (estado === 'DONE') {
			parada.commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).stdout.trim();
			const corrida = corridas([...eventos, parada]).filter((c) => c.rol === rol && c.paquete === paquete).at(-1)!;
			parada.minutos = corrida.completa ? redondo(minutos(corrida.activoMs)) : null;
			parada.esperas = redondo(minutos(corrida.esperas.reduce((suma, e) => suma + (e.hasta === undefined ? 0 : e.hasta - e.desde), 0)));
			parada.estimado = corrida.estimado ?? null;
			if (corrida.completa) parada.gate = datosDeGate(corrida, leerMediciones(tmp));
		}
		anotarEvento(tmp, parada);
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

/** Runs the stopped role's gate where it works. Returns the text for a role that must go on, or undefined when it may stop. */
async function atenderParada({ entrada, datos, proyecto: indicado }: Evento): Promise<string | undefined> {
	const archivo = encontrarConfig(process.cwd(), indicado);
	const config = cargarConfig(archivo);
	const proyecto = indicado || rutaDeCheckout(config, config.paths.mainCheckout);
	const rol = campo(datos, 'agent_type', 'subagent_type') ?? '';
	const agente = campo(datos, 'agent_id', 'session_id') ?? 'sin-id';
	let worktree: string;
	if (config.roles.specification.includes(rol)) worktree = proyecto;
	else if (config.roles.implementation.includes(rol)) {
		const compartido = rutaDeCheckout(config, config.paths.worktree);
		const paralelo = grupoParaleloDe(config, rol) ? worktreeParalelo(compartido, rol) : undefined;
		worktree = paralelo && existsSync(paralelo) ? paralelo : compartido;
	} else return undefined;

	const tmp = join(worktree, config.paths.tmp);
	const contador = join(tmp, `gate-bloqueos-${agente}`);
	mkdirSync(tmp, { recursive: true });
	writeFileSync(join(tmp, 'ultimo-subagent-stop.json'), `${entrada}\n`);

	const anotar = (mensaje: string) => {
		try {
			appendFileSync(join(tmp, 'progreso.log'), `${reloj()} ${rol}: hook SubagentStop: ${mensaje}\n`);
		} catch {
			// The log is only for the orchestrator's Monitor.
		}
	};

	const parada = (estado: Estado) => registrarParada(tmp, worktree, datos, rol, agente, estado);
	const reportado = estadoReportado(worktree, join(tmp, `reporte-${rol}.txt`));
	if (reportado) {
		anotar(`el rol reportó STATUS: ${reportado}; no corro el gate`);
		parada(reportado as Estado);
		return undefined;
	}
	anotar('verificando gate...');
	// One stream, in write order, as `$(gate 2>&1)` gives it. The gate uses this same config, as the old hook ran the main checkout's gate.
	// The role waits while the hook runs, and an agent idle for too long is killed with its gate: the gate gets a deadline instead.
	const minutosDeGate = config.hook.gateMinutes ?? 8;
	const correrGate = () =>
		new Promise<{ status: number | null; stdout: string }>((resolver) => {
			const hijo = spawn(process.execPath, [CLI, 'gate', rol], {
				cwd: worktree,
				env: { ...process.env, BDD_PIPELINE_CONFIG: archivo, BDD_PIPELINE_DEADLINE: String(Date.now() + minutosDeGate * MINUTO_MS) }
			});
			let salida = '';
			hijo.stdout.on('data', (d) => (salida += String(d)));
			hijo.stderr.on('data', (d) => (salida += String(d)));
			hijo.on('error', (err) => resolver({ status: 1, stdout: `${salida}${err.message}\n` }));
			hijo.on('close', (status) => resolver({ status, stdout: salida }));
		});
	const desde = Date.now();
	let intento = desde;
	let gate = await correrGate();
	// A gate refused by the lock is not a failed gate: wait for the other one (no block counted, nothing sent to the subagent) and run again.
	const tope = (config.hook.waitMinutes ?? 45) * MINUTO_MS;
	let ultimoAviso = 0;
	/** The wait for the lock, from the first refused try to the try that ran: `eta` shows it apart from the gate. */
	const anotarEspera = (hasta: number) => {
		try {
			anotarEvento(tmp, { tipo: 'espera-gate', rol, inicio: desde, fin: hasta });
		} catch {
			// The record is for the estimates.
		}
	};
	const espero = gate.status === CODIGO_OCUPADO;
	while (gate.status === CODIGO_OCUPADO) {
		const dueno = duenoVivo(tmp);
		if (dueno) {
			if (Date.now() - desde >= tope) {
				anotarEspera(Date.now());
				const minutos = config.hook.waitMinutes ?? 45;
				anotar(`otro gate sigue corriendo tras ${minutos} min (${dueno.role}, pid ${dueno.pid})`);
				return `otro gate sigue corriendo tras ${minutos} min (${dueno.role}, pid ${dueno.pid}); volvé a terminar cuando haya terminado\n`;
			}
			if (Date.now() - ultimoAviso >= MINUTO_MS) {
				anotar(`esperando a otro gate (${dueno.role}, pid ${dueno.pid})`);
				ultimoAviso = Date.now();
			}
			await esperarBloqueo(tmp, Number(process.env.BDD_PIPELINE_HOOK_POLL_MS) || CADA_SONDEO_MS);
			continue;
		}
		intento = Date.now();
		gate = await correrGate();
	}
	if (espero) anotarEspera(intento);
	if (gate.status === CODIGO_SIN_TIEMPO) {
		anotar(`el gate no terminó en ${minutosDeGate} min; dejo parar al rol, el orquestador corre el gate`);
		return undefined;
	}
	const commitBloqueado = `${contador}.head`;
	if (gate.status === 0) {
		rmSync(contador, { force: true });
		rmSync(commitBloqueado, { force: true });
		anotar('gate OK, permitiendo cierre del rol');
		parada(estadoDelMensaje(campo(datos, 'last_assistant_message')) ?? 'DONE');
		return undefined;
	}
	// A role that stops again on the same commit with a clean tree changed nothing: the gate would fail the same way
	// (it returns the recorded failure), so another round only spends the role's turns. Let it stop for review.
	const head = commitLimpio(worktree);
	if (head && existsSync(commitBloqueado) && readFileSync(commitBloqueado, 'utf8') === head) {
		anotar('el rol no cambió nada desde el bloqueo anterior (mismo commit); permitiendo parada para revisión');
		parada('LIMITE');
		return undefined;
	}
	if (head) writeFileSync(commitBloqueado, head);
	else rmSync(commitBloqueado, { force: true });
	const previo = existsSync(contador) ? Number.parseInt(readFileSync(contador, 'utf8'), 10) : 0;
	const n = (Number.isNaN(previo) ? 0 : previo) + 1;
	writeFileSync(contador, `${n}\n`);
	const limite = config.hook.maxBlocks;
	if (n > limite) {
		anotar(`límite de ${limite} bloqueos alcanzado, permitiendo parada para revisión`);
		parada('LIMITE');
		return undefined;
	}
	anotar(`gate falló (intento ${n} de ${limite}), devolviendo errores al subagente`);
	const salida = (gate.stdout ?? '').replace(/\n+$/, '').split('\n').slice(-70).join('\n');
	const comando = expandir(config.commands.hookGate, { projectDir: proyecto });
	return `${salida}\n\nCorregí la falla, commiteá y volvé a terminar. Para correr el gate vos: ${comando} ${rol}\n`;
}
