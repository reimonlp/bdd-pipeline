// Ports of the servers a gate step starts (the qa preview, an emulator). A listener left by an
// interrupted run blocks the next one; the gate kills it only when it is demonstrably the
// project's own orphan preview, and never anything else.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export interface Servidor {
	port: number;
	/** The project's preview command (or its distinctive part): the listener's command line must contain it. */
	command: string;
}

export interface Sistema {
	/** Pids listening on the TCP port. */
	escuchando: (puerto: number) => number[];
	comando: (pid: number) => string;
	padre: (pid: number) => number;
	matar: (pid: number) => void;
}

const normalizar = (texto: string) => texto.replace(/\s+/g, ' ').trim();

function pidsDe(salida: string, patron: RegExp): number[] {
	return [...new Set([...salida.matchAll(patron)].map((m) => Number(m[1])))];
}

function existeProceso(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return !/^Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, ''));
	} catch {
		return false;
	}
}

export const SISTEMA: Sistema = {
	escuchando(puerto) {
		const ss = spawnSync('ss', ['-ltnpH', `sport = :${puerto}`], { encoding: 'utf8' });
		if (ss.status === 0) return pidsDe(ss.stdout, /pid=(\d+)/g);
		const lsof = spawnSync('lsof', ['-t', '-iTCP:' + puerto, '-sTCP:LISTEN'], { encoding: 'utf8' });
		return lsof.status === 0 ? pidsDe(lsof.stdout, /^(\d+)$/gm) : [];
	},
	comando(pid) {
		try {
			return normalizar(readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '));
		} catch {
			return '';
		}
	},
	padre(pid) {
		try {
			// The command name is in parentheses and may contain spaces: the fields start after the last one.
			const resto = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '');
			return Number(resto.split(' ')[1]);
		} catch {
			return -1;
		}
	},
	matar(pid) {
		process.kill(pid, 'SIGTERM');
		// The port is free once the process is gone: wait for it (up to 3 s) so the step that follows can bind it.
		for (let i = 0; i < 30 && existeProceso(pid); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
	}
};

/** `… preview --mode qa --port 4173 …` in a step command: the port and the command to recognise it by. */
export function servidoresDeComando(comando: string): Servidor[] {
	return [...comando.matchAll(/\b(preview\b[^\n&|;"']*?--port[= ](\d+))/g)].map((m) => ({ port: Number(m[2]), command: normalizar(m[1]) }));
}

export type Revision = { ok: true; matados: number[] } | { ok: false; mensaje: string };

/**
 * Frees the ports of `servidores`: a listener whose command line contains the declared preview command and whose
 * parent is pid 1 (an orphan of an interrupted run) is killed; any other listener aborts with its pid and command.
 */
export function liberarPuertos(servidores: Servidor[], sistema: Sistema = SISTEMA): Revision {
	const matados: number[] = [];
	for (const { port, command } of servidores) {
		for (const pid of sistema.escuchando(port)) {
			const linea = sistema.comando(pid);
			if (!linea.includes(normalizar(command)) || sistema.padre(pid) !== 1) {
				return { ok: false, mensaje: `el puerto ${port} está ocupado por el pid ${pid} (${linea || 'comando desconocido'}); no es un preview huérfano del proyecto, no lo toco` };
			}
			sistema.matar(pid);
			matados.push(pid);
		}
	}
	return { ok: true, matados };
}
