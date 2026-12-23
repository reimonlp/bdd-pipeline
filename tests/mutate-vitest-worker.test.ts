import { type ChildProcess, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MensajeAlWorker, RespuestaDelWorker } from '../src/mutate-vitest-worker.ts';
import { directorioTemporal } from './apoyo.ts';

/** A test module as Vitest gives it after a run. The same `id` is the same object in every run. */
interface Modulo {
	id: string;
	estado?: string;
	errores?: string[];
	/** The state of each test by its name; without it the module has no children. */
	tests?: Record<string, string>;
}
interface CorridaFalsa {
	modulos?: Modulo[];
	sueltos?: string[];
	exitCode?: number;
	lanza?: string;
}
interface Plan {
	specs?: string[];
	/** What a glob with filters finds. */
	globConFiltros?: string[];
	corridas?: CorridaFalsa[];
	/** The methods this Vitest does not have. */
	sin?: string[];
}

/** A `vitest/node` that logs its calls in `llamadas` and answers what `plan.json` says. */
const VITEST_FALSO = `
import { appendFileSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const raiz = process.cwd();
const plan = JSON.parse(readFileSync('plan.json', 'utf8'));
const anotar = (...llamada) => appendFileSync('llamadas', JSON.stringify(llamada) + '\\n');
const spec = (ruta) => ({ moduleId: join(raiz, ruta) });
const vistos = new Map();
const modulo = (m) => {
	if (!vistos.has(m.id)) vistos.set(m.id, {
		moduleId: join(raiz, m.id),
		state: () => m.estado ?? 'passed',
		errors: () => m.errores ?? [],
		children: m.tests && { allTests: () => Object.entries(m.tests).map(([fullName, state]) => ({ fullName, result: () => (state === '' ? undefined : { state }) })) }
	});
	return vistos.get(m.id);
};
export async function createVitest() {
	const v = {
		config: {},
		async standalone() {},
		clearSpecificationsCache() {},
		async getRelevantTestSpecifications() { return []; },
		async globTestSpecifications(filtros) {
			if (!filtros) return (plan.specs ?? []).map(spec);
			anotar('glob', filtros);
			return (plan.globConFiltros ?? []).map(spec);
		},
		invalidateFile: (ruta) => anotar('invalidar', relative(raiz, ruta)),
		setGlobalTestNamePattern: (patron) => anotar('patron', String(patron)),
		resetGlobalTestNamePattern: () => anotar('sin patron'),
		async runTestSpecifications(specs) {
			anotar('correr', specs.map((s) => relative(raiz, s.moduleId)));
			const c = plan.corridas?.shift() ?? {};
			if (c.exitCode !== undefined) process.exitCode = c.exitCode;
			if (c.lanza) throw new Error(c.lanza);
			return { testModules: (c.modulos ?? []).map(modulo), unhandledErrors: c.sueltos ?? [] };
		},
		async close() {}
	};
	for (const metodo of plan.sin ?? []) delete v[metodo];
	return v;
}
`;

let dir: string;
let hijo: ChildProcess;

beforeEach(() => {
	dir = realpathSync(directorioTemporal());
	mkdirSync(join(dir, 'node_modules/vitest'), { recursive: true });
	writeFileSync(join(dir, 'package.json'), '{}');
	writeFileSync(join(dir, 'node_modules/vitest/package.json'), JSON.stringify({ name: 'vitest', type: 'module', exports: { './node': './node.js' } }));
	writeFileSync(join(dir, 'node_modules/vitest/node.js'), VITEST_FALSO);
});

afterEach(async () => {
	if (hijo.exitCode !== null || hijo.signalCode !== null) return;
	const fin = new Promise((resolver) => hijo.once('close', resolver));
	hijo.kill('SIGKILL');
	await fin;
});

/** The worker's answer to a message. */
function pedir(mensaje: MensajeAlWorker): Promise<RespuestaDelWorker> {
	return new Promise((resolver) => {
		hijo.once('message', resolver);
		hijo.send(mensaje);
	});
}

function lanzar(plan: Plan): void {
	writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
	// Its own process group, as `mutate` starts it: when it loses its parent it kills the group.
	hijo = fork(resolve('src/mutate-vitest-worker.ts'), { cwd: dir, detached: true, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
}

async function iniciar(plan: Plan): Promise<void> {
	lanzar({ specs: ['a.test.ts', 'b.test.ts', 'c.test.ts'], ...plan });
	expect(await pedir({ tipo: 'init', opciones: {}, objetivos: [] })).toEqual({ tipo: 'listo', relacionados: {} });
}

let id = 0;
/** Runs a mutant of `archivo`: the answer, without its time. */
async function correr(opciones: { archivo?: string; filtros?: string[]; excluir?: string[]; nombreTest?: string } = {}): Promise<object> {
	const { archivo = 'src/x.ts', ...resto } = opciones;
	const r = await pedir({ tipo: 'correr', id: ++id, archivoAbs: join(dir, archivo), ...resto });
	expect(r).toMatchObject({ id });
	if (r.tipo === 'resultado') {
		expect(r.duracionMs).toBeGreaterThanOrEqual(0);
		expect(r.duracionMs).toBeLessThan(60_000);
	}
	const { id: _, duracionMs: __, ...respuesta } = r as unknown as Record<string, unknown>;
	return respuesta;
}

/** The calls Vitest got since the last time. */
function llamadas(): unknown[][] {
	const ruta = join(dir, 'llamadas');
	if (!existsSync(ruta)) return [];
	const lineas = readFileSync(ruta, 'utf8').trim().split('\n').filter(Boolean);
	writeFileSync(ruta, '');
	return lineas.map((l) => JSON.parse(l) as unknown[]);
}

const PASO = { tipo: 'resultado', ok: true };
const TODOS = ['a.test.ts', 'b.test.ts', 'c.test.ts'];

describe('mutate-vitest-worker: a run of a mutant', () => {
	it('before the init it is an error with its id', async () => {
		lanzar({});
		expect(await correr()).toEqual({ tipo: 'error', mensaje: 'worker de vitest no inicializado' });
	});

	it('forgets the file and the one mutated before, and runs every test without a name pattern', async () => {
		await iniciar({});
		expect(await correr({ archivo: 'src/x.ts' })).toEqual(PASO);
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts'], ['sin patron'], ['correr', TODOS]]);
		expect(await correr({ archivo: 'src/y.ts', filtros: [], excluir: [], nombreTest: '' })).toEqual(PASO);
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts'], ['invalidar', 'src/y.ts'], ['sin patron'], ['correr', TODOS]]);
		expect(await correr({ archivo: 'src/z.ts' })).toEqual(PASO);
		expect(llamadas().slice(0, 2)).toEqual([['invalidar', 'src/y.ts'], ['invalidar', 'src/z.ts']]);
	});

	it.each([
		['the filters it knows, in their order', { filtros: ['c.test.ts', 'a.test.ts'] }, [], ['c.test.ts', 'a.test.ts']],
		['the ones it knows when it knows some', { filtros: ['b.test.ts', 'otro'] }, [], ['b.test.ts']],
		['what Vitest finds with filters it does not know', { filtros: ['z'] }, [['glob', ['z']]], ['z.test.ts', 'a.test.ts']],
		['what Vitest finds but the excluded', { filtros: ['z'], excluir: ['a.test.ts'] }, [['glob', ['z']]], ['z.test.ts']],
		['all but the excluded', { excluir: ['a.test.ts', 'c.test.ts'] }, [], ['b.test.ts']],
		['the filters but the excluded', { filtros: ['a.test.ts', 'b.test.ts'], excluir: ['a.test.ts'] }, [], ['b.test.ts']]
	])('runs %s', async (_, opciones, antes, corridos) => {
		await iniciar({ globConFiltros: ['z.test.ts', 'a.test.ts'] });
		expect(await correr(opciones)).toEqual(PASO);
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts'], ...antes, ['sin patron'], ['correr', corridos]]);
	});

	it.each([
		['every test excluded', { excluir: TODOS }],
		['filters that find nothing', { filtros: ['nada'] }]
	])('with %s it passes as empty, and runs nothing', async (_, opciones) => {
		await iniciar({});
		expect(await correr(opciones)).toEqual({ ...PASO, vacio: true });
		expect(llamadas().filter(([que]) => que !== 'invalidar' && que !== 'glob')).toEqual([]);
	});

	it('in a project without tests it passes as empty, and asks Vitest for nothing', async () => {
		await iniciar({ specs: [] });
		expect(await correr()).toEqual({ ...PASO, vacio: true });
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts']]);
	});

	it('runs only the named test, matched as text at the end of its name, and takes the pattern away after', async () => {
		await iniciar({});
		expect(await correr({ nombreTest: 'suma > con (dos) > da 1.5' })).toEqual(PASO);
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts'], ['patron', '/suma con \\(dos\\) da 1\\.5$/'], ['correr', TODOS], ['sin patron']]);
	});

	it('a run that throws is an error with its id, and leaves no pattern nor stops the next one', async () => {
		await iniciar({ corridas: [{ lanza: 'se rompió' }] });
		expect(await correr({ nombreTest: 'uno' })).toEqual({ tipo: 'error', mensaje: 'se rompió' });
		expect(llamadas()).toEqual([['invalidar', 'src/x.ts'], ['patron', '/uno$/'], ['correr', TODOS], ['sin patron']]);
		expect(await correr()).toEqual(PASO);
	});

	it.each([
		[['setGlobalTestNamePattern'], [['sin patron'], ['correr', TODOS], ['sin patron']]],
		[['setGlobalTestNamePattern', 'resetGlobalTestNamePattern'], [['correr', TODOS]]]
	])('a Vitest without %j runs all the tests', async (sin, esperadas) => {
		await iniciar({ sin });
		expect(await correr({ nombreTest: 'uno' })).toEqual(PASO);
		expect(llamadas().slice(1)).toEqual(esperadas);
	});

	it.each<[string, CorridaFalsa, object]>([
		['a module that failed, with its first failed test', { modulos: [{ id: 'a.test.ts', tests: { uno: 'passed' } }, { id: 'b.test.ts', estado: 'failed', tests: { 'g > dos': 'passed', 'g > tres': '', 'g > cuatro': 'failed', 'g > cinco': 'failed' } }] }, { fallidoArchivo: 'b.test.ts', fallidoTest: 'g > cuatro' }],
		['a module that failed without a failed test', { modulos: [{ id: 'sub/a.test.ts', estado: 'failed', tests: { uno: 'passed' } }] }, { fallidoArchivo: 'sub/a.test.ts' }],
		['a module that did not load', { modulos: [{ id: 'a.test.ts', errores: ['no carga'] }] }, { fallidoArchivo: 'a.test.ts' }],
		['an error outside the tests', { modulos: [{ id: 'a.test.ts' }], sueltos: ['suelto'] }, {}],
		['an exit code that is not 0, as a coverage threshold leaves', { modulos: [{ id: 'a.test.ts' }], exitCode: 1 }, {}]
	])('fails with %s, and the next run starts clean', async (_, corrida, falla) => {
		await iniciar({ corridas: [corrida] });
		expect(await correr()).toEqual({ tipo: 'resultado', ok: false, ...falla });
		expect(await correr()).toEqual(PASO);
	});

	it('does not count again the modules of earlier runs, which Vitest returns with the new ones', async () => {
		const roto: Modulo = { id: 'a.test.ts', estado: 'failed', tests: { uno: 'failed' } };
		await iniciar({ corridas: [{ modulos: [roto] }, { modulos: [roto, { id: 'b.test.ts' }] }, { modulos: [roto, { id: 'c.test.ts', estado: 'failed' }] }] });
		expect(await correr()).toMatchObject({ ok: false, fallidoArchivo: 'a.test.ts' });
		expect(await correr()).toEqual(PASO);
		expect(await correr()).toEqual({ tipo: 'resultado', ok: false, fallidoArchivo: 'c.test.ts' });
	});

	it('nor the ones that did not load', async () => {
		const sinCargar: Modulo = { id: 'a.test.ts', errores: ['no carga'] };
		await iniciar({ corridas: [{ modulos: [sinCargar] }, { modulos: [sinCargar, { id: 'b.test.ts' }] }] });
		expect(await correr()).toEqual({ tipo: 'resultado', ok: false, fallidoArchivo: 'a.test.ts' });
		expect(await correr()).toEqual(PASO);
	});
});
