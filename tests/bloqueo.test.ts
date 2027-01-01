import { type ChildProcess, execFile, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';
import { tomarBloqueo } from '../src/bloqueo.ts';
import { liberarPuertos, SISTEMA, type Sistema, servidoresDeComando } from '../src/puertos.ts';

let raiz: string;
let repo: string;
let config: string;
let ajenos: ChildProcess[] = [];

/** Fake npm: logs each call to `llamadas`, fails if `falla` exists; with `lento` it takes 2 s and leaves `empezo`. */
function npmFalso(): void {
	const ruta = join(raiz, 'bin/npm');
	writeFileSync(ruta, `#!/bin/bash\necho "npm $*" >> "${raiz}/llamadas"\n[ -f "${raiz}/lento" ] && { touch "${raiz}/empezo"; sleep 1; }\n[ ! -f "${raiz}/falla" ]\n`);
	chmodSync(ruta, 0o755);
}

const tmp = () => join(repo, 'tmp');
const llamadas = () => (existsSync(join(raiz, 'llamadas')) ? readFileSync(join(raiz, 'llamadas'), 'utf8').trim().split('\n') : []);

function conPasos(pasos: Record<string, unknown>, servers?: unknown): void {
	const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
	const cambios = { ...gate, steps: pasos, roles: { ...gate.roles, qa: { steps: Object.keys(pasos) } }, ...(servers ? { servers } : {}) };
	config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ gate: cambios }));
}

function env() {
	return { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config };
}

function correrGate() {
	const r = spawnSync(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: env() });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

/** A process that stays alive until the test ends. */
function vivo(...args: string[]): ChildProcess {
	const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...args], { stdio: 'ignore' });
	ajenos.push(hijo);
	return hijo;
}

function puertoLibre(): Promise<number> {
	return new Promise((resolver) => {
		const servidor = createServer().listen(0, () => {
			const { port } = servidor.address() as { port: number };
			servidor.close(() => resolver(port));
		});
	});
}

/** A harmless TCP listener on `puerto`, recognisable by `marca` in its command line; resolves once it listens. */
function escucha(puerto: number, ...marca: string[]): Promise<ChildProcess> {
	return new Promise((resolver) => {
		const hijo = spawn(process.execPath, ['-e', `require('net').createServer().listen(${puerto}, () => console.log('listo'))`, ...marca], { stdio: ['ignore', 'pipe', 'ignore'] });
		ajenos.push(hijo);
		hijo.stdout?.once('data', () => resolver(hijo));
	});
}

const escribirBloqueo = (pid: number, role = 'hardener', since = Date.parse('2026-01-01T09:05:00')) => {
	mkdirSync(tmp(), { recursive: true });
	writeFileSync(join(tmp(), 'gate.lock'), JSON.stringify({ pid, role, since }));
};

const archivosDeGate = () => (existsSync(tmp()) ? readdirSync(tmp()).filter((f) => f !== 'gate.lock') : []);

beforeEach(() => {
	raiz = directorioTemporal();
	repo = join(raiz, 'repo');
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(repo);
	repoNuevo(repo);
	git(repo, 'checkout', '-q', '-b', 'wt');
	npmFalso();
	conPasos({ unico: { command: 'npm run unico --silent' } });
	writeFileSync(join(repo, 'cambio.txt'), 'x\n');
	git(repo, 'add', '-A');
	git(repo, 'commit', '-q', '-m', `un cambio\n\nBy qa.\n\n${FIRMA}`);
});

afterEach(() => {
	for (const hijo of ajenos) hijo.kill('SIGKILL');
	ajenos = [];
});

describe('gate: exclusive lock', () => {
	it('a gate that runs while another lives is refused, and leaves no trace', () => {
		const otro = vivo();
		escribirBloqueo(otro.pid as number);
		const antes = readFileSync(join(tmp(), 'gate.lock'), 'utf8');
		const r = correrGate();
		expect(r.codigo).toBe(3);
		expect(r.salida).toBe(`GATE qa: otro gate corre: hardener (pid ${otro.pid}, desde 09:05); esperá a que termine\n`);
		expect(llamadas()).toEqual([]);
		expect(archivosDeGate()).toEqual([]);
		expect(readFileSync(join(tmp(), 'gate.lock'), 'utf8')).toBe(antes);
	});

	it('a lock of a dead pid is taken over, the gate runs and the lock goes away', () => {
		escribirBloqueo(spawnSync('true').pid as number);
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('GATE qa: OK');
		expect(llamadas()).toEqual(['npm run unico --silent']);
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('an unreadable lock counts as stale', () => {
		mkdirSync(tmp(), { recursive: true });
		writeFileSync(join(tmp(), 'gate.lock'), '{"pid"');
		expect(correrGate().codigo).toBe(0);
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('while the gate runs, the lock names its pid, role and start', async () => {
		writeFileSync(join(raiz, 'lento'), '');
		const gate = spawn(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, env: env(), stdio: 'ignore' });
		ajenos.push(gate);
		for (let i = 0; i < 200 && !existsSync(join(raiz, 'empezo')); i++) await new Promise((r) => setTimeout(r, 25));
		const bloqueo = JSON.parse(readFileSync(join(tmp(), 'gate.lock'), 'utf8'));
		expect(bloqueo).toEqual({ pid: gate.pid, role: 'qa', since: expect.any(Number) });
		expect(correrGate().codigo).toBe(3);
		await new Promise((r) => gate.once('close', r));
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('the lock is released when a step fails', () => {
		writeFileSync(join(raiz, 'falla'), '');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE qa: FALLA en unico');
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('the lock is released when the gate throws', () => {
		conPasos({ roto: { command: 'npm run {{noExiste}}' } });
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('{{noExiste}}');
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('a gate killed by a signal leaves a lock that the next gate takes over', async () => {
		writeFileSync(join(raiz, 'lento'), '');
		const gate = spawn(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, env: env(), stdio: 'ignore' });
		for (let i = 0; i < 200 && !existsSync(join(raiz, 'empezo')); i++) await new Promise((r) => setTimeout(r, 25));
		gate.kill('SIGTERM');
		await new Promise((r) => gate.once('close', r));
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(true);
		spawnSync('rm', ['-f', join(raiz, 'lento')]);
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('a wrong role is still a usage error and takes no lock', () => {
		const r = spawnSync(process.execPath, [CLI, 'gate', 'nadie'], { cwd: repo, encoding: 'utf8', env: env() });
		expect(r.status).toBe(1);
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});
});

describe('tomarBloqueo: two processes at once', () => {
	const ejecutar = promisify(execFile);
	const estados: [string, string | undefined][] = [
		['there is no lock', undefined],
		['the lock is of a dead pid', JSON.stringify({ pid: spawnSync('true').pid, role: 'qa', since: 0 })],
		['the lock is unreadable', '']
	];

	/** A takes the lock and B asks for it right before A's file operation number `momento`. */
	async function carrera(contenido: string | undefined, momento: number) {
		const carpeta = join(directorioTemporal(), 'tmp');
		mkdirSync(carpeta);
		if (contenido !== undefined) writeFileSync(join(carpeta, 'gate.lock'), contenido);
		const { stdout } = await ejecutar(process.execPath, [resolve('tests/apoyo-bloqueo.ts'), carpeta, String(momento)]);
		return JSON.parse(stdout);
	}

	it.each(estados)('only one takes it, whenever the other asks: %s', async (_, contenido) => {
		let momento = 0;
		for (; ; momento++) {
			const r = await carrera(contenido, momento);
			if (!r.interrumpido) break;
			const [gana, pierde, pid, role] = r.a.tomado ? [r.a, r.b, r.pidA, 'A'] : [r.b, r.a, r.pidB, 'B'];
			expect({ momento, gana: gana?.tomado, pierde: pierde?.tomado }).toEqual({ momento, gana: true, pierde: false });
			expect(r.dueno).toEqual({ pid, role, since: expect.any(Number) });
			expect(pierde.mensaje).toContain(`otro gate corre: ${role} (pid ${pid}, desde `);
			expect(r.archivos).toEqual(['gate.lock']);
		}
		expect(momento).toBeGreaterThan(2);
	}, 60_000);

	it('the turn of a gate that died while taking the lock is ignored and removed', () => {
		mkdirSync(tmp(), { recursive: true });
		writeFileSync(join(tmp(), `gate.lock.${spawnSync('true').pid}-x`), '');
		const toma = tomarBloqueo(tmp(), 'qa');
		expect(toma.tomado).toBe(true);
		expect(readdirSync(tmp())).toEqual(['gate.lock']);
		if (toma.tomado) toma.liberar();
		expect(readdirSync(tmp())).toEqual([]);
	});

	it('a gate that stays alive in its turn makes the other give up, without taking the lock', () => {
		const otro = vivo();
		mkdirSync(tmp(), { recursive: true });
		const turno = `gate.lock.${otro.pid}-x`;
		writeFileSync(join(tmp(), turno), '');
		expect(tomarBloqueo(tmp(), 'qa', process.pid, 100)).toEqual({ tomado: false, mensaje: 'otro gate corre: no pude tomar el bloqueo gate.lock; esperá a que termine' });
		expect(readdirSync(tmp())).toEqual([turno]);
	});
});

describe('gate: ports of the steps that start servers', () => {
	it('an unrelated listener aborts the gate naming its pid and command, and is not killed', async () => {
		const puerto = await puertoLibre();
		const ajeno = await escucha(puerto, 'otra-cosa');
		conPasos({ servidor: { command: 'npm run servidor --silent', startsServer: true } }, [{ port: puerto, command: 'qa-preview-marca' }]);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(`GATE qa: FALLA en servidor — el puerto ${puerto} está ocupado por el pid ${ajeno.pid} (`);
		expect(r.salida).toContain('otra-cosa');
		expect(llamadas()).toEqual([]);
		expect(() => process.kill(ajeno.pid as number, 0)).not.toThrow();
		expect(existsSync(join(tmp(), 'gate-verde-qa'))).toBe(false);
		expect(existsSync(join(tmp(), 'gate.lock'))).toBe(false);
	});

	it('the project preview command that is not an orphan (its parent is not pid 1) is left alone', async () => {
		const puerto = await puertoLibre();
		const propio = await escucha(puerto, 'qa-preview-marca');
		conPasos({ servidor: { command: 'npm run servidor --silent', startsServer: true } }, [{ port: puerto, command: 'qa-preview-marca' }]);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(`el pid ${propio.pid}`);
		expect(() => process.kill(propio.pid as number, 0)).not.toThrow();
		expect(llamadas()).toEqual([]);
	});

	it('a free port does not stop the step', async () => {
		const puerto = await puertoLibre();
		conPasos({ servidor: { command: 'npm run servidor --silent', startsServer: true } }, [{ port: puerto, command: 'qa-preview-marca' }]);
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run servidor --silent']);
	});

	it('a step that does not start servers ignores a busy port', async () => {
		const puerto = await puertoLibre();
		await escucha(puerto, 'otra-cosa');
		conPasos({ comun: { command: 'npm run comun --silent' } }, [{ port: puerto, command: 'qa-preview-marca' }]);
		expect(correrGate().codigo).toBe(0);
	});

	it('without a declaration, the port comes from the step command (preview … --port N)', async () => {
		const puerto = await puertoLibre();
		const ajeno = await escucha(puerto, 'otra-cosa');
		conPasos({ servidor: { command: `npm run x && echo preview --mode qa --port ${puerto}`, startsServer: true } });
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(`el puerto ${puerto} está ocupado por el pid ${ajeno.pid}`);
		expect(llamadas()).toEqual([]);
	});
});

describe('liberarPuertos', () => {
	const sistema = (sobre: Partial<Sistema> = {}): Sistema & { matados: number[] } => {
		const matados: number[] = [];
		return { escuchando: () => [4242], comando: () => 'node vite.js preview --mode qa --port 4173', padre: () => 1, matar: (pid) => void matados.push(pid), matados, ...sobre };
	};
	const servidor = { port: 4173, command: 'preview --mode qa --port 4173' };

	it('kills the project preview whose parent is pid 1', () => {
		const s = sistema();
		expect(liberarPuertos([servidor], s)).toEqual({ ok: true, matados: [4242] });
		expect(s.matados).toEqual([4242]);
	});

	it('does not kill a matching command whose parent is alive', () => {
		const s = sistema({ padre: () => 777 });
		const r = liberarPuertos([servidor], s);
		expect(r).toEqual({ ok: false, mensaje: expect.stringContaining('pid 4242 (node vite.js preview --mode qa --port 4173)') });
		expect(s.matados).toEqual([]);
	});

	it('does not kill an orphan that is not the project preview', () => {
		const s = sistema({ comando: () => 'python -m http.server 4173' });
		expect(liberarPuertos([servidor], s).ok).toBe(false);
		expect(s.matados).toEqual([]);
	});

	it('kills nothing when a later port is blocked by a foreign process', () => {
		const s = sistema({ escuchando: (p) => (p === 4173 ? [] : [9]), comando: () => 'ajeno' });
		expect(liberarPuertos([servidor, { port: 5000, command: 'x' }], s).ok).toBe(false);
		expect(s.matados).toEqual([]);
	});

	it('really kills a listener of the project command once its parent is reported as pid 1', async () => {
		const puerto = await puertoLibre();
		const oyente = await escucha(puerto, 'qa-preview-marca');
		expect(SISTEMA.escuchando(puerto)).toEqual([oyente.pid]);
		const r = liberarPuertos([{ port: puerto, command: 'qa-preview-marca' }], { ...SISTEMA, padre: () => 1 });
		expect(r).toEqual({ ok: true, matados: [oyente.pid] });
		await new Promise((resolver) => oyente.once('close', resolver));
		expect(SISTEMA.escuchando(puerto)).toEqual([]);
	});

	it('reads the real parent of a process', async () => {
		const hijo = vivo();
		expect(SISTEMA.padre(hijo.pid as number)).toBe(process.pid);
		// Under load the command line can still be empty right after the spawn.
		await expect.poll(() => SISTEMA.comando(hijo.pid as number), { timeout: 5_000 }).toContain('setInterval');
	});
});

describe('servidoresDeComando', () => {
	it('finds the preview port and the command that starts it', () => {
		expect(servidoresDeComando('npx vite preview --mode qa --port 4173 && echo listo')).toEqual([{ port: 4173, command: 'preview --mode qa --port 4173' }]);
		expect(servidoresDeComando('npm run build')).toEqual([]);
	});
});
