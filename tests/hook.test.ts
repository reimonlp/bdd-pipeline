import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

let home: string;
let principal: string;
let worktree: string;

/** The example config with every role's steps replaced by one that fails while `<home>/falla` exists. */
function config(cambios: Parameters<typeof configEjemplo>[0] = {}): void {
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { roles: Record<string, unknown> };
	const roles = Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: ['propio'] }]));
	const steps = { propio: { command: `if [ -f ${home}/falla ]; then echo "salida del gate"; exit 1; fi` } };
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gate, steps, roles }, ...cambios }));
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', `config\n\nBy spec-writer.\n\n${FIRMA}`);
}

function hook(entrada: unknown, entorno: Record<string, string> = { CLAUDE_PROJECT_DIR: principal }) {
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, ...entorno };
	delete env.BDD_PIPELINE_CONFIG;
	if (!('CLAUDE_PROJECT_DIR' in entorno)) delete env.CLAUDE_PROJECT_DIR;
	const r = spawnSync(process.execPath, [CLI, 'hook'], { cwd: principal, input: typeof entrada === 'string' ? entrada : JSON.stringify(entrada), encoding: 'utf8', env });
	return { codigo: r.status, stderr: r.stderr, stdout: r.stdout };
}

beforeEach(() => {
	home = directorioTemporal();
	principal = join(home, 'Work/tareas-hogar');
	worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
	for (const repo of [principal, worktree]) {
		mkdirSync(repo, { recursive: true });
		repoNuevo(repo);
	}
	git(worktree, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy core.\n\n${FIRMA}`);
	config();
});

describe('el hook SubagentStop', () => {
	it('un agente que no es un rol del pipeline termina sin correr nada', () => {
		const r = hook({ agent_type: 'Explore', agent_id: 'a1' });
		expect(r.codigo).toBe(0);
		expect(existsSync(join(worktree, 'tmp/ultimo-subagent-stop.json'))).toBe(false);
		expect(existsSync(join(principal, 'tmp/ultimo-subagent-stop.json'))).toBe(false);
	});

	it('una entrada que no es JSON no bloquea', () => {
		expect(hook('no es json').codigo).toBe(0);
	});

	it('con el gate verde deja terminar al rol, en el worktree compartido', () => {
		const entrada = { agent_type: 'core', agent_id: 'a1' };
		const r = hook(entrada);
		expect(r.codigo).toBe(0);
		expect(r.stderr).toBe('');
		expect(readFileSync(join(worktree, 'tmp/ultimo-subagent-stop.json'), 'utf8')).toBe(`${JSON.stringify(entrada)}\n`);
		const log = readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8');
		expect(log).toMatch(/^\d\d:\d\d core: hook SubagentStop: verificando gate\.\.\.$/m);
		expect(log).toMatch(/^\d\d:\d\d core: gate: OK$/m);
		expect(log).toMatch(/^\d\d:\d\d core: hook SubagentStop: gate OK, permitiendo cierre del rol$/m);
	});

	it('un rol de especificación corre su gate en el checkout principal', () => {
		writeFileSync(join(home, 'falla'), '');
		const r = hook({ subagent_type: 'spec-writer', session_id: 's1' });
		expect(r.codigo).toBe(2);
		expect(existsSync(join(principal, 'tmp/gate-bloqueos-s1'))).toBe(true);
		expect(existsSync(join(worktree, 'tmp/ultimo-subagent-stop.json'))).toBe(false);
	});

	/** The role commits an attempt that still fails the gate. */
	const intentoDeCore = () => git(worktree, 'commit', '-q', '--allow-empty', '-m', `intento\n\nBy core.\n\n${FIRMA}`);

	it('con el gate en rojo devuelve el error al rol, y tras 3 bloqueos lo deja parar', () => {
		writeFileSync(join(home, 'falla'), '');
		const entrada = { agent_type: 'core', agent_id: 'a1' };
		for (const n of [1, 2, 3]) {
			if (n > 1) intentoDeCore();
			const r = hook(entrada);
			expect(r.codigo).toBe(2);
			expect(r.stderr).toContain('GATE core: FALLA en propio\nsalida del gate');
			expect(r.stderr.endsWith(`\n\nCorregí la falla, commiteá y volvé a terminar. Para correr el gate vos: node ${principal}/scripts/gate.ts core\n`)).toBe(true);
			expect(readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8')).toContain(`core: hook SubagentStop: gate falló (intento ${n} de 3), devolviendo errores al subagente`);
		}
		intentoDeCore();
		expect(hook(entrada).codigo).toBe(0);
		expect(readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8')).toContain('core: hook SubagentStop: límite de 3 bloqueos alcanzado, permitiendo parada para revisión');
	});

	it('si el rol vuelve a parar sin un commit nuevo, lo deja parar para revisión sin gastar los otros intentos', () => {
		writeFileSync(join(home, 'falla'), '');
		const entrada = { agent_type: 'core', agent_id: 'a1' };
		expect(hook(entrada).codigo).toBe(2);
		const r = hook(entrada);
		expect(r.codigo).toBe(0);
		expect(r.stderr).toBe('');
		const log = readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8');
		expect(log).toContain('core: hook SubagentStop: gate falló (intento 1 de 3), devolviendo errores al subagente');
		expect(log).toContain('core: hook SubagentStop: el rol no cambió nada desde el bloqueo anterior (mismo commit); permitiendo parada para revisión');
		expect(log).not.toContain('intento 2 de 3');
	});

	it('con cambios sin commitear sigue bloqueando aunque el commit sea el mismo', () => {
		writeFileSync(join(home, 'falla'), '');
		const entrada = { agent_type: 'core', agent_id: 'a1' };
		expect(hook(entrada).codigo).toBe(2);
		writeFileSync(join(worktree, 'suelto.txt'), 'x\n');
		const r = hook(entrada);
		expect(r.codigo).toBe(2);
		expect(r.stderr).toContain('hay cambios sin commitear');
		expect(readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8')).toContain('gate falló (intento 2 de 3)');
	});

	it('cuando el gate vuelve a pasar, el contador de bloqueos se reinicia', () => {
		writeFileSync(join(home, 'falla'), '');
		hook({ agent_type: 'core', agent_id: 'a1' });
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-a1'))).toBe(true);
		rmSync(join(home, 'falla'));
		intentoDeCore();
		expect(hook({ agent_type: 'core', agent_id: 'a1' }).codigo).toBe(0);
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-a1'))).toBe(false);
	});

	it('sin CLAUDE_PROJECT_DIR usa el checkout principal de la config', () => {
		writeFileSync(join(home, 'falla'), '');
		const r = hook({ agent_type: 'spec-writer', agent_id: 'a2' }, {});
		expect(r.codigo).toBe(2);
		expect(existsSync(join(principal, 'tmp/gate-bloqueos-a2'))).toBe(true);
	});
});

describe('la config decide', () => {
	it('la ruta del worktree, el límite de bloqueos y el comando que se le sugiere al rol', () => {
		const otro = join(home, 'otro-wt');
		mkdirSync(otro);
		repoNuevo(otro);
		git(otro, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy qa.\n\n${FIRMA}`);
		const ejemplo = configEjemplo();
		config({
			paths: { ...(ejemplo.paths as object), worktree: '~/otro-wt' },
			hook: { maxBlocks: 1 },
			commands: { ...(ejemplo.commands as object), hookGate: 'bdd-pipeline gate' }
		});
		writeFileSync(join(home, 'falla'), '');
		const r = hook({ agent_type: 'qa', agent_id: 'a3' });
		expect(r.codigo).toBe(2);
		expect(r.stderr).toContain('Para correr el gate vos: bdd-pipeline gate qa\n');
		expect(readFileSync(join(otro, 'tmp/progreso.log'), 'utf8')).toContain('gate falló (intento 1 de 1)');
		expect(hook({ agent_type: 'qa', agent_id: 'a3' }).codigo).toBe(0);
	});
});

describe('el hook con otro gate corriendo', () => {
	let dueno: ChildProcess;
	const bloqueos = () => join(worktree, 'tmp/gate-bloqueos-a1');
	const registro = () => readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8');

	beforeEach(() => {
		dueno = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
		mkdirSync(join(worktree, 'tmp'), { recursive: true });
		writeFileSync(join(worktree, 'tmp/gate.lock'), JSON.stringify({ pid: dueno.pid, role: 'hardener', since: Date.now() }));
	});

	afterEach(() => void dueno.kill('SIGKILL'));

	/** Runs the hook for core without blocking, polling the lock every 50 ms. */
	function hookAsincrono(): Promise<{ codigo: number | null; stderr: string }> {
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: principal, BDD_PIPELINE_HOOK_POLL_MS: '50' };
		delete env.BDD_PIPELINE_CONFIG;
		const proceso = spawn(process.execPath, [CLI, 'hook'], { cwd: principal, env });
		proceso.stdin.end(JSON.stringify({ agent_type: 'core', agent_id: 'a1' }));
		let stderr = '';
		proceso.stderr.on('data', (t) => (stderr += String(t)));
		return new Promise((resolver) => proceso.on('close', (codigo) => resolver({ codigo, stderr })));
	}

	/** Resolves once the hook has logged that it waits: starting the CLI takes as long as the machine's load makes it. */
	const enEspera = () => vi.waitFor(() => expect(registro()).toContain('esperando a otro gate'), { timeout: 15_000, interval: 10 });
	const soltarTrasEsperar = (ms: number) => enEspera().then(() => setTimeout(() => dueno.kill('SIGKILL'), ms));

	it('waits for the other gate without counting a block, then lets the role stop when the gate passes', async () => {
		const [r] = await Promise.all([hookAsincrono(), soltarTrasEsperar(100)]);
		expect(r).toEqual({ codigo: 0, stderr: '' });
		expect(existsSync(bloqueos())).toBe(false);
		expect(registro()).toContain(`core: hook SubagentStop: esperando a otro gate (hardener, pid ${dueno.pid})\n`);
		expect(registro().match(/esperando a otro gate/g)).toHaveLength(1);
		expect(registro()).not.toContain('gate falló');
		expect(registro()).toContain('hook SubagentStop: gate OK, permitiendo cierre del rol');
	});

	it('anota cuánto esperó el bloqueo, y la corrida que termina en DONE lo lleva aparte de la ejecución del gate', async () => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/una.md\n');
		const transcript = join(home, 'agente.jsonl');
		writeFileSync(transcript, `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 60_000).toISOString() })}\n`);
		const antes = Date.now();
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: principal, BDD_PIPELINE_HOOK_POLL_MS: '50' };
		delete env.BDD_PIPELINE_CONFIG;
		const proceso = spawn(process.execPath, [CLI, 'hook'], { cwd: principal, env });
		proceso.stdin.end(JSON.stringify({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript }));
		const [codigo] = await Promise.all([new Promise((resolver) => proceso.on('close', resolver)), soltarTrasEsperar(500)]);
		expect(codigo).toBe(0);
		const eventos = readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
		const espera = eventos.find((e) => e.tipo === 'espera-gate')!;
		expect(espera).toMatchObject({ rol: 'core' });
		expect(espera.inicio as number).toBeGreaterThanOrEqual(antes);
		expect((espera.fin as number) - (espera.inicio as number)).toBeGreaterThanOrEqual(400);
		const gates = eventos.filter((e) => e.tipo === 'gate');
		expect(gates).toHaveLength(1);
		expect(gates[0].inicio as number).toBeGreaterThanOrEqual(espera.fin as number);
		const parada = eventos.at(-1)!;
		expect(parada).toMatchObject({ tipo: 'parada', estado: 'DONE' });
		expect(parada.gate).toEqual({ ejecuciones: [{ inicio: gates[0].inicio, fin: gates[0].fin, resultado: 'paso', pasos: gates[0].pasos }], esperas: [{ inicio: espera.inicio, fin: espera.fin }] });
	});

	it('wakes immediately via fs.watch when gate.lock is removed without waiting for the poll interval', async () => {
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: principal, BDD_PIPELINE_HOOK_POLL_MS: '60000' };
		delete env.BDD_PIPELINE_CONFIG;
		const proceso = spawn(process.execPath, [CLI, 'hook'], { cwd: principal, env });
		proceso.stdin.end(JSON.stringify({ agent_type: 'core', agent_id: 'a1' }));
		const salida = new Promise<number | null>((resolver) => proceso.on('close', resolver));
		await enEspera();
		// The watch starts right after that write.
		await new Promise((r) => setTimeout(r, 200));
		const t0 = Date.now();
		rmSync(join(worktree, 'tmp/gate.lock'), { force: true });
		const codigo = await salida;
		expect(codigo).toBe(0);
		expect(Date.now() - t0).toBeLessThan(3000);
	});

	it('a real failure after the wait still counts as a block and returns the gate output', async () => {
		writeFileSync(join(home, 'falla'), '');
		const [r] = await Promise.all([hookAsincrono(), soltarTrasEsperar(100)]);
		expect(r.codigo).toBe(2);
		expect(r.stderr).toContain('GATE core: FALLA en propio\nsalida del gate');
		expect(r.stderr).not.toContain('otro gate corre');
		expect(readFileSync(bloqueos(), 'utf8')).toBe('1\n');
		expect(registro()).toContain('gate falló (intento 1 de 3)');
	});

	it('gives up after hook.waitMinutes too when the other gate never ends its turn to take the lock', async () => {
		config({ hook: { waitMinutes: 0.01 } });
		rmSync(join(worktree, 'tmp/gate.lock'));
		writeFileSync(join(worktree, `tmp/gate.lock.${dueno.pid}-x`), '');
		const r = await hookAsincrono();
		expect(r).toEqual({ codigo: 2, stderr: 'otro gate sigue corriendo tras 0.01 min; volvé a terminar cuando haya terminado\n' });
		expect(existsSync(bloqueos())).toBe(false);
		expect(registro()).toContain('otro gate sigue corriendo tras 0.01 min\n');
	}, 15_000);

	it('gives up after hook.waitMinutes with a clear message and no block counted', async () => {
		config({ hook: { waitMinutes: 0.01 } });
		const r = await hookAsincrono();
		expect(r.codigo).toBe(2);
		expect(r.stderr).toBe(`otro gate sigue corriendo tras 0.01 min (hardener, pid ${dueno.pid}); volvé a terminar cuando haya terminado\n`);
		expect(existsSync(bloqueos())).toBe(false);
		expect(registro()).toContain(`otro gate sigue corriendo tras 0.01 min (hardener, pid ${dueno.pid})`);
		expect(readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8')).toMatch(/"tipo":"espera-gate","rol":"core"/);
		expect(registro()).not.toContain('gate falló');
	});

	it.each([0, -1, 'x'])('rejects hook.gateMinutes %j', (valor) => {
		config({ hook: { gateMinutes: valor } });
		const r = hook({ agent_type: 'core', agent_id: 'a1' });
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('hook.gateMinutes');
	});

	it.each([0, -1, 'x'])('rejects hook.waitMinutes %j', (valor) => {
		config({ hook: { waitMinutes: valor } });
		const r = hook({ agent_type: 'core', agent_id: 'a1' });
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('hook.waitMinutes');
	});
});

describe('el hook no corre el gate si el rol reportó QUESTION o BLOCKED', () => {
	const entrada = { agent_type: 'core', agent_id: 'a1' };
	const progreso = () => readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8');

	/** Writes the report with its mtime `segundos` from now (negative: before HEAD's commit). */
	function reporte(texto: string, segundos: number): void {
		mkdirSync(join(worktree, 'tmp'), { recursive: true });
		const ruta = join(worktree, 'tmp/reporte-core.txt');
		writeFileSync(ruta, texto);
		const cuando = new Date(Date.now() + segundos * 1000);
		utimesSync(ruta, cuando, cuando);
	}

	beforeEach(() => writeFileSync(join(home, 'falla'), ''));

	it.each(['QUESTION', 'BLOCKED'])('with a fresh STATUS: %s it exits 0, logs it and counts no block', (estado) => {
		reporte(`STATUS: ${estado}\nCOMMIT: abc\n`, 60);
		const r = hook(entrada);
		expect(r.codigo).toBe(0);
		expect(r.stderr).toBe('');
		expect(progreso()).toMatch(new RegExp(`^\\d\\d:\\d\\d core: hook SubagentStop: el rol reportó STATUS: ${estado}; no corro el gate$`, 'm'));
		expect(progreso()).not.toContain('gate: ');
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-a1'))).toBe(false);
	});

	const sigueCorriendoElGate = () => {
		const r = hook(entrada);
		expect(r.codigo).toBe(2);
		expect(r.stderr).toContain('GATE core: FALLA en propio');
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-a1'))).toBe(true);
		expect(progreso()).not.toContain('no corro el gate');
	};

	it.each([
		['STATUS: DONE'],
		['COMMIT: abc\nSTATUS: QUESTION'],
		['STATUS: QUESTIONS'],
		['']
	])('a fresh report whose first line is %j runs the gate as before', (texto) => {
		reporte(texto, 60);
		sigueCorriendoElGate();
	});

	it('without a report it runs the gate as before', () => {
		sigueCorriendoElGate();
	});

	it('an unreadable report (a directory) runs the gate as before', () => {
		mkdirSync(join(worktree, 'tmp/reporte-core.txt'), { recursive: true });
		sigueCorriendoElGate();
	});

	it('a QUESTION report older than the last commit of HEAD is stale: the gate runs as before', () => {
		reporte('STATUS: QUESTION\n', -3600);
		sigueCorriendoElGate();
	});
});

describe('the hook gives the gate hook.gateMinutes: past them the role stops and the orchestrator runs the gate', () => {
	it('a gate out of time lets the role stop without counting a block, and logs it', () => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { roles: Record<string, unknown> };
		const roles = Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: ['lento', 'despues'] }]));
		const steps = { lento: { command: 'sleep 1.2' }, despues: { command: `touch ${home}/corrio-despues` } };
		escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gate, steps, roles }, hook: { ...(ejemplo.hook as object), gateMinutes: 0.01 } }));
		git(principal, 'add', '-A');
		git(principal, 'commit', '-q', '-m', `config\n\nBy spec-writer.\n\n${FIRMA}`);
		const r = hook({ agent_type: 'core', agent_id: 'a1' });
		expect(r.codigo).toBe(0);
		expect(existsSync(join(home, 'corrio-despues'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-a1'))).toBe(false);
		expect(readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8')).toMatch(/^\d\d:\d\d core: hook SubagentStop: el gate no terminó en 0\.01 min; dejo parar al rol, el orquestador corre el gate$/m);
	});
});

describe('el hook anota cada parada del rol en tmp/tiempos.jsonl', () => {
	const PAQUETE = 'docs/pipeline/paquetes/una.md';
	const MINUTO = 60_000;
	const transcript = () => join(home, 'agente.jsonl');
	const registro = () =>
		existsSync(join(worktree, 'tmp/tiempos.jsonl'))
			? readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
			: [];
	const anotado = (evento: Record<string, unknown>) => writeFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${JSON.stringify(evento)}\n`, { flag: 'a' });

	/** The subagent's transcript, one entry per moment given in minutes before now. */
	function conversacion(ahora: number, ...minutosAtras: number[]): number[] {
		const momentos = minutosAtras.map((m) => ahora - m * MINUTO);
		writeFileSync(transcript(), momentos.map((m) => `${JSON.stringify({ type: 'user', timestamp: new Date(m).toISOString() })}\n`).join(''));
		return momentos;
	}

	beforeEach(() => {
		mkdirSync(join(worktree, 'tmp'), { recursive: true });
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	});

	it('con el gate verde anota DONE: inicio del transcript, fin, commit, minutos de trabajo y el estimado de next', () => {
		const ahora = Date.now();
		anotado({ tipo: 'estimado', rol: 'core', paquete: PAQUETE, momento: ahora - 11 * MINUTO, minutos: 8, hasta: 12 });
		const [inicio] = conversacion(ahora, 10, 5);
		const r = hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript(), last_assistant_message: 'STATUS: DONE\nlisto' });
		const despues = Date.now();
		expect(r.codigo).toBe(0);
		const parada = registro().at(-1)!;
		expect(parada).toMatchObject({ tipo: 'parada', rol: 'core', paquete: PAQUETE, agente: 'a1', estado: 'DONE', inicio, commit: git(worktree, 'rev-parse', '--short', 'HEAD'), estimado: 8 });
		expect(parada.fin as number).toBeGreaterThanOrEqual(ahora);
		expect(parada.fin as number).toBeLessThanOrEqual(despues);
		expect(parada.minutos as number).toBeCloseTo(10, 0);
		expect(parada.esperas).toBe(0);
	});

	it('DONE lleva los datos del gate de la corrida: las ejecuciones del gate del rol dentro de sus tramos de trabajo', () => {
		const ahora = Date.now();
		conversacion(ahora, 10, 5);
		const propia = { tipo: 'gate', rol: 'core', inicio: ahora - 5 * MINUTO, fin: ahora - 4 * MINUTO, resultado: 'fallo', pasos: { propio: 50_000 } };
		anotado({ tipo: 'gate', rol: 'core', inicio: ahora - 20 * MINUTO, fin: ahora - 19 * MINUTO, resultado: 'paso', pasos: {} });
		anotado(propia);
		anotado({ tipo: 'gate', rol: 'acceptance', inicio: ahora - 3 * MINUTO, fin: ahora - 2 * MINUTO, resultado: 'paso', pasos: {} });
		expect(hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() }).codigo).toBe(0);
		const parada = registro().at(-1)!;
		const { ejecuciones, esperas } = parada.gate as { ejecuciones: Record<string, unknown>[]; esperas: unknown[] };
		const { tipo: _tipo, rol: _rol, ...comoEnLaParada } = propia;
		expect(ejecuciones).toHaveLength(2);
		expect(ejecuciones[0]).toEqual(comoEnLaParada);
		expect(ejecuciones[1]).toMatchObject({ resultado: 'paso', pasos: { propio: expect.any(Number) } });
		expect(ejecuciones[1].inicio as number).toBeGreaterThanOrEqual(ahora);
		expect(esperas).toEqual([]);
	});

	it('una QUESTION o un LIMITE no llevan datos del gate; una corrida sin inicio conocido tampoco', () => {
		writeFileSync(transcript(), 'no es json\n');
		hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() });
		expect(registro().at(-1)).toMatchObject({ estado: 'DONE', minutos: null });
		expect(registro().at(-1)).not.toHaveProperty('gate');
		conversacion(Date.now(), 3);
		hook({ agent_type: 'core', agent_id: 'a2', agent_transcript_path: transcript(), last_assistant_message: 'STATUS: QUESTION' });
		expect(registro().at(-1)).toMatchObject({ estado: 'QUESTION' });
		expect(registro().at(-1)).not.toHaveProperty('gate');
	});

	it('un STATUS: QUESTION abre una espera por vos que no cuenta como trabajo cuando el rol vuelve y termina', () => {
		writeFileSync(join(worktree, 'tmp/reporte-core.txt'), 'STATUS: QUESTION\n');
		const reciente = new Date(Date.now() + 60_000);
		utimesSync(join(worktree, 'tmp/reporte-core.txt'), reciente, reciente);
		const ahora = Date.now();
		conversacion(ahora, 30, 25);
		expect(hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() }).codigo).toBe(0);
		const pregunta = registro().at(-1)!;
		expect(pregunta).toMatchObject({ tipo: 'parada', rol: 'core', estado: 'QUESTION', inicio: ahora - 30 * MINUTO });
		expect(pregunta).not.toHaveProperty('commit');
		expect(pregunta).not.toHaveProperty('minutos');

		// The same question, as if it had been recorded 20 minutes ago; the user answered and the role resumed 5 minutes ago.
		rmSync(join(worktree, 'tmp/reporte-core.txt'));
		writeFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${JSON.stringify({ ...pregunta, fin: ahora - 20 * MINUTO })}\n`);
		const [, , vuelta] = conversacion(ahora, 30, 25, 5);
		hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() });
		const fin = registro().at(-1)!;
		expect(fin).toMatchObject({ estado: 'DONE', inicio: vuelta });
		expect(fin.minutos as number).toBeCloseTo(15, 0);
		expect(fin.esperas as number).toBeCloseTo(15, 0);
	});

	it('una pregunta en el último mensaje del rol también es una espera, aunque el gate pase', () => {
		conversacion(Date.now(), 3);
		const r = hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript(), last_assistant_message: 'Resumen\nSTATUS: QUESTION\n¿A o B?' });
		expect(r.codigo).toBe(0);
		expect(registro().at(-1)).toMatchObject({ estado: 'QUESTION' });
	});

	it('un gate en rojo no es una parada: el rol sigue trabajando y no se anota nada', () => {
		writeFileSync(join(home, 'falla'), '');
		conversacion(Date.now(), 3);
		expect(hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() }).codigo).toBe(2);
		expect(registro().filter((e) => e.tipo === 'parada')).toEqual([]);
	});

	it('al llegar al límite de bloqueos anota LIMITE (para revisión), sin commit', () => {
		writeFileSync(join(home, 'falla'), '');
		writeFileSync(join(worktree, 'tmp/gate-bloqueos-a1'), '3\n');
		expect(hook({ agent_type: 'core', agent_id: 'a1' }).codigo).toBe(0);
		expect(registro().at(-1)).toMatchObject({ tipo: 'parada', estado: 'LIMITE', inicio: null });
		expect(registro().at(-1)).not.toHaveProperty('commit');
	});

	it('sin transcript (u otro formato) anota la parada sin inicio y deja terminar igual', () => {
		writeFileSync(transcript(), 'no es json\n');
		const r = hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() });
		expect(r.codigo).toBe(0);
		expect(registro().at(-1)).toMatchObject({ tipo: 'parada', estado: 'DONE', inicio: null, minutos: null });
	});

	const redondo = (ms: number) => Math.round((ms / MINUTO) * 10) / 10;

	it('a DONE stop, whole: its minutes and waits of all the stops of the run, with one decimal, and an estimate of null without one', () => {
		const ahora = Date.now();
		const parada = (rol: string, agente: string, paquete: string, desde: number, hasta: number, estado: string) =>
			anotado({ tipo: 'parada', rol, paquete, agente, inicio: ahora - desde * MINUTO, fin: ahora - hasta * MINUTO, estado });
		parada('core', 'a1', PAQUETE, 90, 80, 'DONE');
		parada('core', 'a1', PAQUETE, 60, 50.25, 'QUESTION');
		parada('core', 'a1', PAQUETE, 40.13, 30.5, 'BLOCKED');
		parada('core', 'a2', 'docs/pipeline/paquetes/otra.md', 29, 28, 'QUESTION');
		parada('acceptance', 'a1', PAQUETE, 27, 2, 'QUESTION');
		anotado({ tipo: 'estimado', rol: 'acceptance', paquete: PAQUETE, momento: ahora - 95 * MINUTO, minutos: 8, hasta: 12 });
		const [, , inicio] = conversacion(ahora, 60, 35, 20.33);
		expect(hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() }).codigo).toBe(0);
		const { fin, gate, ...resto } = registro().at(-1) as { fin: number; gate: { ejecuciones: unknown[]; esperas: unknown[] } } & Record<string, unknown>;
		expect(resto).toEqual({
			tipo: 'parada',
			rol: 'core',
			paquete: PAQUETE,
			agente: 'a1',
			inicio,
			estado: 'DONE',
			commit: git(worktree, 'rev-parse', '--short', 'HEAD'),
			minutos: redondo(9.75 * MINUTO + 9.63 * MINUTO + (fin - inicio)),
			esperas: redondo((50.25 - 40.13 + (30.5 - 20.33)) * MINUTO),
			estimado: null
		});
		expect(gate).toEqual({ ejecuciones: [expect.objectContaining({ resultado: 'paso' })], esperas: [] });
		expect(Object.keys(registro().at(-1)!)).toEqual(['tipo', 'rol', 'paquete', 'agente', 'inicio', 'fin', 'estado', 'commit', 'minutos', 'esperas', 'estimado', 'gate']);
	});

	it('a stop that is not DONE has only who, when and why', () => {
		const [inicio] = conversacion(Date.now(), 3);
		hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript(), last_assistant_message: 'STATUS: BLOCKED' });
		expect(registro().at(-1)).toEqual({ tipo: 'parada', rol: 'core', paquete: PAQUETE, agente: 'a1', inicio, fin: expect.any(Number), estado: 'BLOCKED' });
	});

	it('without the package noted, or with a stop that never had a start, the run says so', () => {
		rmSync(join(worktree, 'tmp/paquete-actual'));
		anotado({ tipo: 'parada', rol: 'core', paquete: '', agente: 'a1', inicio: null, fin: Date.now() - 9 * MINUTO, estado: 'QUESTION' });
		const [, inicio] = conversacion(Date.now(), 12, 5);
		hook({ agent_type: 'core', agent_id: 'a1', agent_transcript_path: transcript() });
		expect(registro().at(-1)).toEqual({
			tipo: 'parada',
			rol: 'core',
			paquete: '',
			agente: 'a1',
			inicio,
			fin: expect.any(Number),
			estado: 'DONE',
			commit: git(worktree, 'rev-parse', '--short', 'HEAD'),
			minutos: null,
			esperas: 4,
			estimado: null
		});
	});

	it('without a transcript the interval starts where the last stop of that agent in that role ended', () => {
		const fin = Date.now() - 7 * MINUTO;
		for (const [rol, agente, cuando] of [['core', 'a1', fin - MINUTO], ['core', 'a1', fin], ['core', 'a2', fin + MINUTO], ['acceptance', 'a1', fin + 2 * MINUTO]]) {
			anotado({ tipo: 'parada', rol, paquete: PAQUETE, agente, inicio: null, fin: cuando, estado: 'DONE' });
		}
		hook({ agent_type: 'core', agent_id: 'a1' });
		expect(registro().at(-1)).toMatchObject({ agente: 'a1', inicio: fin, estado: 'DONE' });
	});

	it('a record it cannot write does not keep the role from stopping', () => {
		mkdirSync(join(worktree, 'tmp/tiempos.jsonl'));
		writeFileSync(join(worktree, 'tmp/reporte-core.txt'), 'STATUS: QUESTION\n');
		const reciente = new Date(Date.now() + MINUTO);
		utimesSync(join(worktree, 'tmp/reporte-core.txt'), reciente, reciente);
		expect(hook({ agent_type: 'core', agent_id: 'a1' })).toEqual({ codigo: 0, stdout: '', stderr: '' });
		expect(readFileSync(join(worktree, 'tmp/progreso.log'), 'utf8')).toContain('el rol reportó STATUS: QUESTION; no corro el gate');
	});

	it('un rol de especificación anota en el tmp del checkout principal', () => {
		conversacion(Date.now(), 2);
		expect(hook({ agent_type: 'spec-writer', agent_id: 's1', agent_transcript_path: transcript() }).codigo).toBe(0);
		const lineas = readFileSync(join(principal, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n');
		expect(JSON.parse(lineas.at(-1)!)).toMatchObject({ tipo: 'parada', rol: 'spec-writer', estado: 'DONE' });
		expect(registro()).toEqual([]);
	});
});

describe('the hook without a transcript: OpenCode and Antigravity', () => {
	const paradas = () => readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.tipo === 'parada');
	const enRojo = () => writeFileSync(join(home, 'falla'), '');

	/** `hook --agent antigravity --rol <rol>` as Antigravity runs it: in .agents/hooks, with the Stop payload on stdin. */
	function antigravity(rol: string, cambios: Record<string, unknown> = {}, args = ['--agent', 'antigravity', '--rol', rol], entorno: Record<string, string> = {}) {
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, ...entorno };
		delete env.BDD_PIPELINE_CONFIG;
		if (!('CLAUDE_PROJECT_DIR' in entorno)) delete env.CLAUDE_PROJECT_DIR;
		const cwd = join(principal, '.agents/hooks');
		mkdirSync(cwd, { recursive: true });
		const input = JSON.stringify({ conversationId: 'conv_7', rootConversationId: 'conv_1', hookEventName: 'Stop', cwd: principal, terminationReason: 'NO_TOOL_CALL', ...cambios });
		const r = spawnSync(process.execPath, [CLI, 'hook', ...args], { cwd, input, encoding: 'utf8', env });
		return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
	}
	const NADA = { codigo: 0, stdout: '', stderr: '' };

	it("an event without a transcript starts where the agent's previous stop ended; the first one has no known start", () => {
		for (let i = 0; i < 2; i++) expect(hook({ agent_type: 'core', agent_id: 'ses_42' }, {}).codigo).toBe(0);
		const [primera, segunda] = paradas();
		expect(primera).toMatchObject({ agente: 'ses_42', estado: 'DONE', inicio: null });
		expect(segunda).toMatchObject({ agente: 'ses_42', estado: 'DONE', inicio: primera.fin });
	});

	it("Antigravity: a red gate prints only the JSON that makes the role go on, with the text of Claude's hook", () => {
		enRojo();
		const claude = hook({ agent_type: 'core', agent_id: 'a1' });
		// Without the recorded failure the gate runs again, and both agents get the same output.
		rmSync(join(worktree, 'tmp/gate-rojo-core'));
		const r = antigravity('core');
		expect(r).toMatchObject({ codigo: 0, stderr: '' });
		expect(JSON.parse(r.stdout)).toEqual({ decision: 'continue', reason: claude.stderr });
		expect(claude.stderr).toContain('GATE core: FALLA en propio');
		expect(readFileSync(join(worktree, 'tmp/gate-bloqueos-conv_7'), 'utf8')).toBe('1\n');
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-conv_1'))).toBe(false);
		expect(antigravity('core')).toEqual(NADA);
		expect(paradas().at(-1)).toMatchObject({ agente: 'conv_7', estado: 'LIMITE' });
	});

	it('Antigravity: a green gate prints nothing, and its transcript is not used', () => {
		const transcriptPath = join(home, 'conversacion.jsonl');
		writeFileSync(transcriptPath, `${JSON.stringify({ timestamp: new Date(Date.now() + 1000).toISOString() })}\n`);
		for (let i = 0; i < 2; i++) expect(antigravity('core', { transcriptPath, agent_transcript_path: transcriptPath })).toEqual(NADA);
		const [primera, segunda] = paradas();
		expect(primera).toMatchObject({ rol: 'core', agente: 'conv_7', estado: 'DONE', inicio: null });
		expect(segunda.inicio).toBe(primera.fin);
	});

	it('Antigravity: a specification role is checked in the main checkout, found from the hook directory and not from CLAUDE_PROJECT_DIR', () => {
		enRojo();
		const r = antigravity('spec-writer', {}, undefined, { CLAUDE_PROJECT_DIR: home });
		expect(JSON.parse(r.stdout).decision).toBe('continue');
		expect(existsSync(join(principal, 'tmp/gate-bloqueos-conv_7'))).toBe(true);
	});

	it('Antigravity: a name that is no role passes and writes nothing, whatever the payload says', () => {
		expect(antigravity('general', { agent_type: 'core' })).toEqual(NADA);
		for (const repo of [principal, worktree]) expect(existsSync(join(repo, 'tmp/ultimo-subagent-stop.json'))).toBe(false);
	});

	it.each([[['--agent', 'antigravity']], [['--agent', 'cursor', '--rol', 'core']], [['--agent', 'antigravity', '--rol']]])('%j is a usage error, which does not block', (args) => {
		expect(antigravity('', {}, args)).toEqual({ codigo: 1, stdout: '', stderr: 'uso: bdd-pipeline hook [--agent antigravity --rol <rol>]\n' });
	});
});
