// Antigravity's Stop hook at the block limit (hook-antigravity 5): the stops under hook.maxBlocks block, and only
// the one past it lets the role stop. And while another gate holds the lock, it checks the holder every
// BDD_PIPELINE_HOOK_POLL_MS.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from '../apoyo.ts';

let home: string;
let principal: string;
let worktree: string;

/** The example config with one gate step that always passes: only the uncommitted change fails the gate. */
function config(maxBlocks: number): void {
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { roles: Record<string, unknown> };
	const roles = Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: ['propio'] }]));
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gate, steps: { propio: { command: 'true' } }, roles }, hook: { ...ejemplo.hook, maxBlocks } }));
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', `config\n\nBy spec-writer.\n\n${FIRMA}`);
}

/** The environment and directory of `hook --agent antigravity --rol core` as Antigravity runs it. */
function comoAntigravity(): { env: NodeJS.ProcessEnv; cwd: string; input: string } {
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
	delete env.BDD_PIPELINE_CONFIG;
	delete env.CLAUDE_PROJECT_DIR;
	const cwd = join(principal, '.agents/hooks');
	mkdirSync(cwd, { recursive: true });
	const input = JSON.stringify({ conversationId: 'conv_7', rootConversationId: 'conv_1', hookEventName: 'Stop', cwd: principal });
	return { env, cwd, input };
}

/** The hook as Antigravity runs it: in .agents/hooks, with the Stop payload on stdin. */
function parada() {
	const { env, cwd, input } = comoAntigravity();
	const r = spawnSync(process.execPath, [CLI, 'hook', '--agent', 'antigravity', '--rol', 'core'], { cwd, input, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

const progreso = () => readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8');
const paradas = () =>
	existsSync(join(worktree, 'tmp/tiempos.jsonl'))
		? readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.tipo === 'parada')
		: [];

beforeEach(() => {
	home = directorioTemporal();
	principal = join(home, 'Work/tareas-hogar');
	worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
	for (const repo of [principal, worktree]) {
		mkdirSync(repo, { recursive: true });
		repoNuevo(repo);
	}
	git(worktree, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy core.\n\n${FIRMA}`);
});

describe("Antigravity's Stop hook with an uncommitted change, at the block limit", () => {
	it.each([1, 2])('with hook.maxBlocks %i, each stop up to the limit blocks with the JSON, and the next one lets the role stop', (limite) => {
		config(limite);
		mkdirSync(join(worktree, 'src'), { recursive: true });
		writeFileSync(join(worktree, 'src/a.ts'), 'export const a = 1;\n');
		for (let n = 1; n <= limite; n++) {
			const r = parada();
			expect(r.codigo).toBe(0);
			expect(r.stderr).toBe('');
			expect(r.stdout.endsWith('\n')).toBe(true);
			const respuesta = JSON.parse(r.stdout);
			expect(Object.keys(respuesta)).toEqual(['decision', 'reason']);
			expect(respuesta.decision).toBe('continue');
			expect(respuesta.reason).toContain('sin commitear');
			expect(readFileSync(join(worktree, 'tmp/gate-bloqueos-conv_7'), 'utf8')).toBe(`${n}\n`);
			expect(progreso()).toContain(`core: hook SubagentStop: gate falló (intento ${n} de ${limite}), devolviendo errores al subagente`);
			expect(paradas()).toEqual([]);
		}
		expect(parada()).toEqual({ codigo: 0, stdout: '', stderr: '' });
		expect(progreso()).toContain(`core: hook SubagentStop: límite de ${limite} bloqueos alcanzado, permitiendo parada para revisión`);
		expect(paradas()).toEqual([expect.objectContaining({ rol: 'core', agente: 'conv_7', estado: 'LIMITE' })]);
	});
});

describe('the hook waiting for another gate', () => {
	it('checks the holder of the lock every BDD_PIPELINE_HOOK_POLL_MS, so a holder that dies is noticed at the next check', async () => {
		config(3);
		const dueno = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
		try {
			mkdirSync(join(worktree, 'tmp'), { recursive: true });
			writeFileSync(join(worktree, 'tmp/gate.lock'), JSON.stringify({ pid: dueno.pid, role: 'hardener', since: Date.now() }));
			const { env, cwd, input } = comoAntigravity();
			const hook = spawn(process.execPath, [CLI, 'hook', '--agent', 'antigravity', '--rol', 'core'], { cwd, env: { ...env, BDD_PIPELINE_HOOK_POLL_MS: '20' } });
			hook.stdin.end(input);
			let stdout = '';
			hook.stdout.on('data', (t) => (stdout += String(t)));
			const codigo = new Promise((resolver) => hook.on('close', resolver));
			await vi.waitFor(() => expect(existsSync(join(worktree, 'tmp/progreso.log')) && progreso().includes('esperando a otro gate')).toBe(true), { timeout: 10_000, interval: 5 });
			// The lock file stays: only a check of its holder can tell that it died.
			const muerte = Date.now();
			dueno.kill('SIGKILL');
			expect(await codigo).toBe(0);
			expect(stdout).toBe('');
			const espera = readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, number | string>).find((e) => e.tipo === 'espera-gate')!;
			expect(espera.fin as number).toBeGreaterThanOrEqual(muerte);
			expect((espera.fin as number) - muerte).toBeLessThan(500);
		} finally {
			dueno.kill('SIGKILL');
		}
	});
});
