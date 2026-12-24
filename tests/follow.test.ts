import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, EJEMPLO, escribirConfig } from './apoyo.ts';

const MINUTO_MS = 60_000;

let home: string;
let tmp: string;
let log: string;
let config: string;

/** Runs the follower until its output satisfies `listo` (or the deadline passes), and ends it as a Monitor does. */
function seguir(args: string[], listo: (salida: string) => boolean): Promise<string> {
	return new Promise((resolver) => {
		const proceso = spawn(process.execPath, [CLI, 'follow', ...args], { env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		let salida = '';
		const terminar = () => proceso.kill();
		const plazo = setTimeout(terminar, 4000);
		proceso.stdout.on('data', (trozo) => {
			salida += String(trozo);
			if (listo(salida)) terminar();
		});
		proceso.on('close', () => {
			clearTimeout(plazo);
			resolver(salida);
		});
	});
}

/** Starts a new follower, until it recorded where it continues from. */
function arrancar(): Promise<void> {
	const estado = join(tmp, 'seguimiento-qa.json');
	rmSync(estado, { force: true });
	return new Promise((resolver) => {
		const proceso = spawn(process.execPath, [CLI, 'follow', 'qa', '27'], { env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		const espera = setInterval(() => {
			if (!existsSync(estado)) return;
			clearInterval(espera);
			proceso.kill();
		}, 20);
		proceso.on('close', () => resolver());
	});
}

/** Sets a file's modification time `minutos` ago. */
function hace(ruta: string, minutos: number): void {
	const momento = (Date.now() - minutos * MINUTO_MS) / 1000;
	utimesSync(ruta, momento, momento);
}

const anotado = () => JSON.parse(readFileSync(join(tmp, 'seguimiento-qa.json'), 'utf8'));

beforeEach(() => {
	home = directorioTemporal();
	config = EJEMPLO;
	tmp = join(home, 'Work/tareas-hogar-worktrees/pipeline/tmp');
	mkdirSync(tmp, { recursive: true });
	log = join(tmp, 'progreso.log');
	writeFileSync(log, '10:00 qa: viejo\n');
});

describe('rearmar el seguimiento con --continuar', () => {
	it('muestra lo que se anotó mientras no había seguimiento, y no lo anterior', async () => {
		await arrancar();
		appendFileSync(log, '10:30 qa: en el medio\n');
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('en el medio'));
		expect(salida).toContain('10:30 qa: en el medio');
		expect(salida).not.toContain('viejo');
	});

	it('conserva cuánto lleva el rol y cuándo hubo la última novedad', async () => {
		await arrancar();
		const estado = anotado();
		const ahora = Date.now();
		hace(log, 20);
		writeFileSync(join(tmp, 'seguimiento-qa.json'), JSON.stringify({ ...estado, start: ahora - 50 * MINUTO_MS, lastUpdate: ahora - 20 * MINUTO_MS }));
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 50 min (estimado 27); última novedad hace 20 min');
	});

	it('lee también el seguimiento anotado con las claves legadas inicio y ultimaNovedad', async () => {
		await arrancar();
		const ahora = Date.now();
		hace(log, 20);
		writeFileSync(join(tmp, 'seguimiento-qa.json'), JSON.stringify({ leido: anotado().leido, inicio: ahora - 50 * MINUTO_MS, ultimaNovedad: ahora - 20 * MINUTO_MS }));
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 50 min (estimado 27); última novedad hace 20 min');
		expect(anotado()).toMatchObject({ start: expect.any(Number), lastUpdate: expect.any(Number) });
		expect(anotado()).not.toHaveProperty('inicio');
	});

	it('si el log se truncó lo lee desde el principio, sin fragmentos', async () => {
		appendFileSync(log, `10:01 qa: ${'relleno '.repeat(20)}\n`);
		await arrancar();
		writeFileSync(log, '11:00 qa: log nuevo\n');
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('log nuevo'));
		expect(salida).toContain('11:00 qa: log nuevo\n');
		expect(salida.split('\n')[0]).toBe('11:00 qa: log nuevo');
	});

	it('con lo anotado dañado arranca de cero en vez de cortarse', async () => {
		await arrancar();
		writeFileSync(join(tmp, 'seguimiento-qa.json'), '{"inicio":17');
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 0 min (estimado 27)');
	});

	it('sin un seguimiento anterior arranca de cero', async () => {
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 0 min (estimado 27); última novedad hace 0 min');
		expect(salida).not.toContain('viejo');
	});
});

describe('un seguimiento nuevo', () => {
	it('no hereda el tiempo del rol anterior', async () => {
		await arrancar();
		writeFileSync(join(tmp, 'seguimiento-qa.json'), JSON.stringify({ ...anotado(), start: Date.now() - 50 * MINUTO_MS }));
		await arrancar();
		const salida = await seguir(['qa', '27', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 0 min');
	});

	it.each([[[]], [['--continuar']]])('borra el temporal de un seguimiento muerto y respeta el de uno vivo %j', async (opciones) => {
		const muerto = join(tmp, `seguimiento-qa.json.${spawnSync('true').pid}`);
		const vivo = join(tmp, `seguimiento-qa.json.${process.pid}`);
		const deOtroRol = join(tmp, `seguimiento-hardener.json.${spawnSync('true').pid}`);
		for (const temporal of [muerto, vivo, deOtroRol]) writeFileSync(temporal, '{}');
		const proceso = spawn(process.execPath, [CLI, 'follow', 'qa', '27', ...opciones], { env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		const cierre = new Promise((resolver) => proceso.on('close', resolver));
		// It cleans after it writes its state: that the state is there does not say that it cleaned.
		await vi.waitFor(() => expect(existsSync(muerto)).toBe(false), { timeout: 15_000, interval: 20 }).finally(() => proceso.kill());
		await cierre;
		expect(existsSync(vivo)).toBe(true);
		expect(existsSync(deOtroRol)).toBe(true);
	});

	it('funciona sin que el log exista todavía', async () => {
		rmSync(log);
		await arrancar();
		const salida = await seguir(['qa', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('qa: lleva 0 min; última novedad hace 0 min');
	});
});

describe('la config decide', () => {
	it('el directorio de cada rol: los de especificación siguen el checkout principal', async () => {
		const principal = join(home, 'Work/tareas-hogar/tmp');
		mkdirSync(principal, { recursive: true });
		writeFileSync(join(principal, 'progreso.log'), '10:00 spec-writer: en el principal\n');
		writeFileSync(join(principal, 'seguimiento-spec-writer.json'), JSON.stringify({ start: Date.now(), lastUpdate: Date.now(), leido: 0 }));
		expect(await seguir(['spec-writer', '--continuar'], (s) => s.includes('lleva'))).toContain('10:00 spec-writer: en el principal');
	});

	it('la ruta del worktree', async () => {
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), worktree: '~/otro/wt' } }));
		tmp = join(home, 'otro/wt/tmp');
		mkdirSync(tmp, { recursive: true });
		writeFileSync(join(tmp, 'progreso.log'), '');
		await arrancar();
		expect(existsSync(join(tmp, 'seguimiento-qa.json'))).toBe(true);
	});

	it('el log de la suite que cuenta tests pasados', async () => {
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ follow: { suiteLogs: { qa: 'tmp/suite.log' } } }));
		writeFileSync(join(tmp, 'seguimiento-qa.json'), JSON.stringify({ start: Date.now() - MINUTO_MS, lastUpdate: Date.now(), leido: 0 }));
		writeFileSync(join(tmp, 'suite.log'), '✓ uno\n✓ dos\n');
		writeFileSync(join(tmp, 'qa.log'), '✓ uno\n');
		const salida = await seguir(['qa', '--continuar'], (s) => s.includes('lleva'));
		expect(salida).toContain('; la suite lleva 2 tests pasados');
	});

	it('sin rol es un error de uso con el comando de la config', () => {
		const r = spawnSync(process.execPath, [CLI, 'follow'], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.status).toBe(1);
		expect(r.stderr).toBe('uso: node scripts/progreso.ts <rol> [minutos estimados] [--continuar]\n');
	});
});

describe('follow exits by itself when its role is released', () => {
	const LIBERADO = (rol: string) => `10:31 ${rol}: hook SubagentStop: gate OK, permitiendo cierre del rol\n`;

	/**
	 * Runs the follower with `extra` env until it exits on its own or `plazo` ms pass (then it is killed: codigo null);
	 * `hasta` kills it as soon as its output holds what the test waits for.
	 */
	function correr(args: string[], plazo = 4000, extra: Record<string, string> = {}, hasta?: (salida: string) => boolean): Promise<{ codigo: number | null; salida: string }> {
		return new Promise((resolver) => {
			const proceso = spawn(process.execPath, [CLI, 'follow', ...args], { env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config, ...extra } });
			let salida = '';
			proceso.stdout.on('data', (trozo) => {
				salida += String(trozo);
				if (hasta?.(salida)) proceso.kill();
			});
			const matar = setTimeout(() => proceso.kill(), plazo);
			proceso.on('close', (codigo) => {
				clearTimeout(matar);
				resolver({ codigo, salida });
			});
		});
	}

	it('prints the release line written while nobody followed and exits 0', async () => {
		await arrancar();
		appendFileSync(log, LIBERADO('qa'));
		const r = await correr(['qa', '27', '--continuar']);
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain(LIBERADO('qa'));
	});

	it('an identical line from before the follow started does not end it', async () => {
		appendFileSync(log, LIBERADO('qa'));
		await arrancar();
		const r = await correr(['qa', '27', '--continuar'], 1500);
		expect(r.codigo).toBeNull();
		expect(r.salida).not.toContain('permitiendo cierre');
	});

	it('a new follow without --continuar ignores the existing log and ends on a release appended later', async () => {
		appendFileSync(log, LIBERADO('qa'));
		const estado = join(tmp, 'seguimiento-qa.json');
		rmSync(estado, { force: true });
		const pendiente = correr(['qa', '27'], 6000, { BDD_PIPELINE_FOLLOW_POLL_MS: '100' });
		// The follower writes its state once it has taken the log's current end as its start.
		while (!existsSync(estado)) await new Promise((r) => setTimeout(r, 20));
		appendFileSync(log, '10:40 qa: otra cosa\n');
		await new Promise((r) => setTimeout(r, 200));
		appendFileSync(log, LIBERADO('qa').replace('10:31', '10:41'));
		const r = await pendiente;
		expect(r.codigo).toBe(0);
		expect(r.salida).toBe('10:40 qa: otra cosa\n10:41 qa: hook SubagentStop: gate OK, permitiendo cierre del rol\n');
	});

	it('other roles, a failed gate, a waiting gate and the skipped-gate line do not end it, and they are still streamed', async () => {
		await arrancar();
		const lineas = [
			LIBERADO('core'),
			'10:32 qa: hook SubagentStop: gate falló (intento 1 de 3), devolviendo errores al subagente\n',
			'10:33 qa: hook SubagentStop: esperando a otro gate (core, pid 1)\n',
			'10:34 qa: hook SubagentStop: el rol reportó STATUS: QUESTION; no corro el gate\n'
		];
		appendFileSync(log, lineas.join(''));
		const r = await correr(['qa', '27', '--continuar'], 1500);
		expect(r.codigo).toBeNull();
		expect(r.salida).toContain(lineas.join(''));
	});

	it('wakes immediately via fs.watch without waiting for the poll interval', async () => {
		const estado = join(tmp, 'seguimiento-qa.json');
		rmSync(estado, { force: true });
		const pendiente = correr(['qa', '27'], 15_000, { BDD_PIPELINE_FOLLOW_POLL_MS: '60000' });
		// The follower writes its state once it has taken the log's current end as its start.
		while (!existsSync(estado)) await new Promise((r) => setTimeout(r, 20));
		// The watch starts right after that write.
		await new Promise((r) => setTimeout(r, 200));
		const t0 = Date.now();
		appendFileSync(log, LIBERADO('qa'));
		const r = await pendiente;
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain(LIBERADO('qa'));
		expect(Date.now() - t0).toBeLessThan(2000);
	});

	it('follows a parallel role in its isolated worktree when it exists', async () => {
		const ejemplo = configEjemplo();
		const roles = ejemplo.roles as Record<string, unknown>;
		config = escribirConfig(join(home, 'config-par.json'), configEjemplo({ roles: { ...roles, parallel: [['core', 'acceptance']] } }));
		const tmpParalelo = join(home, 'Work/tareas-hogar-worktrees/pipeline-acceptance/tmp');
		mkdirSync(tmpParalelo, { recursive: true });
		const logParalelo = join(tmpParalelo, 'progreso.log');
		writeFileSync(logParalelo, '10:00 acceptance: arrancando en paralelo\n');
		writeFileSync(join(tmpParalelo, 'seguimiento-acceptance.json'), JSON.stringify({ start: Date.now(), lastUpdate: Date.now(), leido: 0 }));

		const r = await correr(['acceptance', '--continuar'], 4000, {}, (salida) => salida.includes('10:00 acceptance: arrancando en paralelo'));
		expect(r.salida).toContain('10:00 acceptance: arrancando en paralelo');
	});
});

