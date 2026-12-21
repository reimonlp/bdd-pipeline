// Steps of hook-opencode and hook-antigravity: the hook as each agent runs it when a role stops, and the stops it records.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compartido, confirmarConfig, expandir, instantanea, leerEn } from './contexto.ts';
import { envDelHook, escribirReporte } from './eta-registro.ts';
import { CLI, scenarioDir, type StepDefinition, type World } from './world.ts';

function pararCon(world: World, args: string[], evento: object, cwd: string): void {
	confirmarConfig(world);
	instantanea(world);
	const r = spawnSync(CLI, ['hook', ...args], { cwd, input: JSON.stringify(evento), encoding: 'utf8', env: envDelHook(world), timeout: 60_000 });
	world.last = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** A transcript whose only entry is of now, after any earlier stop: a hook that read it would start the run there. */
function transcriptDeAhora(): string {
	const ruta = join(scenarioDir('bdd-pipeline-acceptance-transcript-'), 'transcript.jsonl');
	writeFileSync(ruta, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString() })}\n`);
	return ruta;
}

interface Parada {
	tipo: string;
	rol: string;
	agente: string;
	estado: string;
	inicio: number;
	fin: number;
}

function paradas(world: World, rol: string, agente: string): Parada[] {
	const ruta = join(compartido(world), 'tmp', 'tiempos.jsonl');
	if (!existsSync(ruta)) throw new Error('el worktree no tiene tmp/tiempos.jsonl');
	return readFileSync(ruta, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l) as Parada)
		.filter((p) => p.tipo === 'parada' && p.rol === rol && p.agente === agente);
}

function exigirLineaCon(texto: string, buscado: string, donde: string): void {
	if (!texto.split('\n').some((l) => l.includes(buscado))) throw new Error(`ninguna línea de ${donde} contiene ${JSON.stringify(buscado)}:\n${texto}`);
}

export const pasosDeParada: StepDefinition[] = [
	{
		pattern: /^the OpenCode plugin runs the hook for the agent "([^"]+)" in the child session "([^"]+)"$/,
		run(world, agente, sesion) {
			pararCon(world, [], { agent_type: agente, agent_id: sesion }, world.dir);
		}
	},
	{
		pattern: /^Antigravity's Stop hook of the role "([^"]+)" runs in the conversation "([^"]+)"$/,
		run(world, rol, conversacion) {
			const cwd = join(world.dir, '.agents', 'hooks');
			mkdirSync(cwd, { recursive: true });
			const evento = {
				conversationId: conversacion,
				rootConversationId: `raiz-de-${conversacion}`,
				hookEventName: 'Stop',
				cwd: world.dir,
				workspacePaths: [world.dir],
				executionNum: 1,
				terminationReason: 'NO_TOOL_CALL',
				fullyIdle: true,
				transcriptPath: transcriptDeAhora()
			};
			pararCon(world, ['--agent', 'antigravity', '--rol', rol], evento, cwd);
		}
	},
	{
		pattern: /^([\w-]+) reported STATUS: (\S+) after its last commit$/,
		run(world, rol, estado) {
			escribirReporte(world, rol, estado);
		}
	},
	{
		pattern: /^the error output has a line containing "([^"]+)"$/,
		run(world, texto) {
			exigirLineaCon(world.last?.stderr ?? '', expandir(world, texto), 'stderr');
		}
	},
	{
		pattern: /^the command prints on stdout only a JSON object with "decision" set to "([^"]+)" and a "reason" that contains "([^"]+)"$/,
		run(world, decision, texto) {
			const stdout = world.last?.stdout ?? '';
			let objeto: { decision?: unknown; reason?: unknown };
			try {
				objeto = JSON.parse(stdout) as typeof objeto;
			} catch {
				throw new Error(`stdout no es un único objeto JSON: ${JSON.stringify(stdout)}\nstderr:\n${world.last?.stderr}`);
			}
			if (Object.keys(objeto).sort().join() !== 'decision,reason' || objeto.decision !== decision) throw new Error(`esperaba solo decision "${decision}" y reason: ${stdout}`);
			if (typeof objeto.reason !== 'string' || !objeto.reason.includes(expandir(world, texto))) throw new Error(`reason no contiene ${JSON.stringify(texto)}: ${stdout}`);
		}
	},
	{
		pattern: /^the worktree's timing record has a stop of ([\w-]+) by the agent "([^"]+)" with the state "([^"]+)"$/,
		run(world, rol, agente, estado) {
			const estados = paradas(world, rol, agente).map((p) => p.estado);
			if (!estados.includes(estado)) throw new Error(`las paradas de ${rol} por ${agente} tienen los estados [${estados.join(', ')}], esperaba ${estado}`);
		}
	},
	{
		pattern: /^the last stop of ([\w-]+) by the agent "([^"]+)" in the worktree's timing record starts where the previous one ended$/,
		run(world, rol, agente) {
			const [anterior, ultima] = paradas(world, rol, agente).slice(-2);
			if (!ultima) throw new Error(`${rol} no tiene dos paradas por ${agente}`);
			if (!Number.isFinite(ultima.inicio) || ultima.inicio !== anterior.fin) throw new Error(`la última parada empieza en ${ultima.inicio} y la anterior terminó en ${anterior.fin}`);
		}
	},
	{
		pattern: /^the worktree's "([^"]+)" has a line containing "([^"]+)"$/,
		run(world, ruta, texto) {
			exigirLineaCon(leerEn(compartido(world), ruta), expandir(world, texto), `"${ruta}" del worktree`);
		}
	}
];
