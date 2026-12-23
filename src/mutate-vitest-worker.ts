// Long-lived Vitest worker for `bdd-pipeline mutate --runner vitest`.
//
// Keeps one Vitest instance alive inside a worker copy so mutants run without
// paying Node + Vitest startup on every candidate. Communicates with mutate.ts
// over Node IPC; if a mutant hangs past --timeout, the parent SIGKILLs this
// child and spawns a fresh one.
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface OpcionesVitestWorker {
	project?: string[];
	config?: string;
	/** When parent spawns multiple mutate workers, cap each Vitest pool to 1 worker to avoid N×M CPU oversubscription. */
	singleWorker?: boolean;
}

interface PedidoDeCorrida {
	tipo: 'correr';
	id: number;
	archivoAbs: string;
	filtros?: string[];
	excluir?: string[];
	nombreTest?: string;
}

interface Resultado {
	tipo: 'resultado';
	id: number;
	ok: boolean;
	/** No test was left to run. */
	vacio?: boolean;
	fallidoArchivo?: string;
	fallidoTest?: string;
	duracionMs: number;
}

export type MensajeAlWorker =
	| { tipo: 'init'; opciones: OpcionesVitestWorker; objetivos: string[] }
	| PedidoDeCorrida
	| { tipo: 'cerrar' };

export type RespuestaDelWorker =
	| { tipo: 'listo'; relacionados: Record<string, string[]> }
	| Resultado
	| { tipo: 'error'; id?: number; mensaje: string };

interface TestCaseLike {
	fullName: string;
	result(): { state?: string } | undefined;
}

interface TestModuleLike {
	moduleId: string;
	state(): string;
	errors(): unknown[];
	children?: { allTests(): Iterable<TestCaseLike> };
}

interface TestSpecificationLike {
	moduleId: string;
}

interface CorridaDeVitest {
	testModules: TestModuleLike[];
	unhandledErrors: unknown[];
}

interface VitestLike {
	config: { related?: string[] };
	standalone(): Promise<void>;
	clearSpecificationsCache(): void;
	getRelevantTestSpecifications(): Promise<TestSpecificationLike[]>;
	globTestSpecifications(filters?: string[]): Promise<TestSpecificationLike[]>;
	invalidateFile(filepath: string): void;
	setGlobalTestNamePattern?(pattern: RegExp): void;
	resetGlobalTestNamePattern?(): void;
	runTestSpecifications(specs: TestSpecificationLike[]): Promise<CorridaDeVitest>;
	close(): Promise<void>;
}

const escaparRegex = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const enviar = (msg: RespuestaDelWorker) => {
	process.send?.(msg);
};

async function cargarCreateVitest(cwd: string): Promise<(mode: string, cliOptions: Record<string, unknown>) => Promise<VitestLike>> {
	try {
		const req = createRequire(join(cwd, 'package.json'));
		const resolved = req.resolve('vitest/node');
		const mod = (await import(pathToFileURL(resolved).href)) as { createVitest: (mode: string, cliOptions: Record<string, unknown>) => Promise<VitestLike> };
		return mod.createVitest;
	} catch {
		const mod = (await import('vitest/node')) as { createVitest: (mode: string, cliOptions: Record<string, unknown>) => Promise<VitestLike> };
		return mod.createVitest;
	}
}

let vitest: VitestLike | undefined;
let todosSpecs: TestSpecificationLike[] = [];
const specsPorRuta = new Map<string, TestSpecificationLike[]>();
let ultimoArchivo: string | undefined;
/** The modules of earlier runs: Vitest returns them again, the same objects, with the ones it has just run. */
const deAntes = new WeakSet<TestModuleLike>();

async function iniciar(opciones: OpcionesVitestWorker, objetivos: string[]): Promise<void> {
	const cwd = process.cwd();
	const createVitest = await cargarCreateVitest(cwd);
	const cliOptions: Record<string, unknown> = {
		root: cwd,
		watch: false,
		bail: 1,
		silent: true,
		reporters: [{ onInit() {} }],
		related: objetivos.length > 0 ? [resolve(cwd, objetivos[0])] : []
	};
	if (opciones.project && opciones.project.length > 0) cliOptions.project = opciones.project;
	if (opciones.config) cliOptions.config = opciones.config;
	if (opciones.singleWorker) {
		cliOptions.maxWorkers = 1;
		cliOptions.fileParallelism = false;
	}

	vitest = await createVitest('test', cliOptions);
	await vitest.standalone();

	const relacionados: Record<string, string[]> = {};
	for (const objetivo of objetivos) {
		try {
			vitest.config.related = [resolve(cwd, objetivo)];
			vitest.clearSpecificationsCache();
			const rel = await vitest.getRelevantTestSpecifications();
			relacionados[objetivo] = [...new Set(rel.map((s) => relative(cwd, s.moduleId)))].sort();
		} catch {
			relacionados[objetivo] = [];
		}
	}

	vitest.config.related = undefined;
	vitest.clearSpecificationsCache();
	todosSpecs = await vitest.globTestSpecifications();
	specsPorRuta.clear();
	for (const spec of todosSpecs) {
		const rel = relative(cwd, spec.moduleId);
		const lista = specsPorRuta.get(rel) ?? [];
		lista.push(spec);
		specsPorRuta.set(rel, lista);
	}
	process.exitCode = 0;
	enviar({ tipo: 'listo', relacionados });
}

function primerTestFallido(modulo: TestModuleLike | undefined): string | undefined {
	if (!modulo?.children) return undefined;
	for (const t of modulo.children.allTests()) {
		if (t.result()?.state === 'failed') return t.fullName;
	}
	return undefined;
}

/** The file mutated before this one is back to its original on disk, but Vite still has the last mutant. */
function olvidarMutantes(v: VitestLike, archivoAbs: string): void {
	if (ultimoArchivo) v.invalidateFile(ultimoArchivo);
	ultimoArchivo = archivoAbs;
	v.invalidateFile(archivoAbs);
}

/** The specs of the files in `filtros`, or of all without them, but the ones in `excluir`. */
async function elegirSpecs(v: VitestLike, filtros: string[] = [], excluir: string[] = []): Promise<TestSpecificationLike[]> {
	let specs = filtros.length > 0 ? filtros.flatMap((f) => specsPorRuta.get(f) ?? []) : todosSpecs;
	if (specs.length === 0 && filtros.length > 0) specs = await v.globTestSpecifications(filtros);
	const excluidos = new Set(excluir);
	return specs.filter((s) => !excluidos.has(relative(process.cwd(), s.moduleId)));
}

/** Runs the specs; with `nombreTest`, only the tests with that name. */
async function correrSpecs(v: VitestLike, specs: TestSpecificationLike[], nombreTest: string | undefined): Promise<CorridaDeVitest> {
	// Phase-0 test-case filter: Vitest matches testNamePattern against space-joined task names (without ' > ').
	if (nombreTest && v.setGlobalTestNamePattern) v.setGlobalTestNamePattern(new RegExp(`${escaparRegex(nombreTest.replace(/ > /g, ' '))}$`));
	else v.resetGlobalTestNamePattern?.();
	try {
		return await v.runTestSpecifications(specs);
	} finally {
		if (nombreTest) v.resetGlobalTestNamePattern?.();
	}
}

/** Whether the run passed and, if a module failed, which one and its first failed test. It leaves the exit code clean for the next run. */
function juzgar({ testModules, unhandledErrors }: CorridaDeVitest): Pick<Resultado, 'ok' | 'fallidoArchivo' | 'fallidoTest'> {
	const corridos = testModules.filter((m) => !deAntes.has(m));
	for (const m of corridos) deAntes.add(m);
	const fallido = corridos.find((m) => m.state() === 'failed' || m.errors().length > 0);
	const ok = fallido === undefined && unhandledErrors.length === 0 && !process.exitCode;
	process.exitCode = 0;
	return { ok, fallidoArchivo: fallido && relative(process.cwd(), fallido.moduleId), fallidoTest: primerTestFallido(fallido) };
}

async function correr({ id, archivoAbs, filtros, excluir, nombreTest }: PedidoDeCorrida): Promise<void> {
	if (!vitest) {
		enviar({ tipo: 'error', id, mensaje: 'worker de vitest no inicializado' });
		return;
	}
	const inicio = Date.now();
	olvidarMutantes(vitest, archivoAbs);
	const specs = await elegirSpecs(vitest, filtros, excluir);
	const resultado = specs.length === 0 ? { ok: true, vacio: true } : juzgar(await correrSpecs(vitest, specs, nombreTest));
	enviar({ tipo: 'resultado', id, ...resultado, duracionMs: Date.now() - inicio });
}

// `mutate` died without closing this worker (a SIGKILL): it ends with every process it started, also one that loops on a mutant.
process.on('disconnect', () => process.kill(-process.pid, 'SIGKILL'));

process.on('message', async (msg: MensajeAlWorker) => {
	try {
		if (msg.tipo === 'init') await iniciar(msg.opciones, msg.objetivos);
		else if (msg.tipo === 'correr') await correr(msg);
		else if (msg.tipo === 'cerrar') {
			await vitest?.close();
			process.exit(0);
		}
	} catch (error) {
		enviar({ tipo: 'error', id: msg.tipo === 'correr' ? msg.id : undefined, mensaje: (error as Error).message });
	}
});
