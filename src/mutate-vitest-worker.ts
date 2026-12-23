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

export type MensajeAlWorker =
	| { tipo: 'init'; opciones: OpcionesVitestWorker; objetivos: string[] }
	| { tipo: 'correr'; id: number; archivoAbs: string; filtros?: string[]; excluir?: string[]; nombreTest?: string }
	| { tipo: 'cerrar' };

export type RespuestaDelWorker =
	| { tipo: 'listo'; relacionados: Record<string, string[]> }
	| { tipo: 'resultado'; id: number; ok: boolean; vacio?: boolean; fallidoArchivo?: string; fallidoTest?: string; duracionMs: number }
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

interface VitestLike {
	config: { related?: string[] };
	standalone(): Promise<void>;
	clearSpecificationsCache(): void;
	getRelevantTestSpecifications(): Promise<TestSpecificationLike[]>;
	globTestSpecifications(filters?: string[]): Promise<TestSpecificationLike[]>;
	invalidateFile(filepath: string): void;
	setGlobalTestNamePattern?(pattern: RegExp): void;
	resetGlobalTestNamePattern?(): void;
	runTestSpecifications(specs: TestSpecificationLike[]): Promise<{ testModules: TestModuleLike[]; unhandledErrors: unknown[] }>;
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

async function correr(id: number, archivoAbs: string, filtros?: string[], excluir?: string[], nombreTest?: string): Promise<void> {
	if (!vitest) {
		enviar({ tipo: 'error', id, mensaje: 'worker de vitest no inicializado' });
		return;
	}
	const inicio = Date.now();
	const cwd = process.cwd();
	// The file mutated before this one is back to its original on disk, but Vite still has the last mutant.
	if (ultimoArchivo) vitest.invalidateFile(ultimoArchivo);
	ultimoArchivo = archivoAbs;
	vitest.invalidateFile(archivoAbs);

	let specs: TestSpecificationLike[];
	if (filtros && filtros.length > 0) {
		specs = filtros.flatMap((f) => specsPorRuta.get(f) ?? []);
		if (specs.length === 0) specs = await vitest.globTestSpecifications(filtros);
	} else {
		specs = todosSpecs;
	}
	if (excluir && excluir.length > 0) {
		const excluidos = new Set(excluir);
		specs = specs.filter((s) => !excluidos.has(relative(cwd, s.moduleId)));
	}
	if (specs.length === 0) {
		enviar({ tipo: 'resultado', id, ok: true, vacio: true, duracionMs: Date.now() - inicio });
		return;
	}

	// Phase-0 test-case filter: Vitest matches testNamePattern against space-joined task names (without ' > ').
	if (nombreTest && vitest.setGlobalTestNamePattern) {
		vitest.setGlobalTestNamePattern(new RegExp(`${escaparRegex(nombreTest.replace(/ > /g, ' '))}$`));
	} else {
		vitest.resetGlobalTestNamePattern?.();
	}

	let res: { testModules: TestModuleLike[]; unhandledErrors: unknown[] };
	try {
		res = await vitest.runTestSpecifications(specs);
	} finally {
		if (nombreTest) vitest.resetGlobalTestNamePattern?.();
	}
	const corridos = res.testModules.filter((m) => !deAntes.has(m));
	for (const m of corridos) deAntes.add(m);
	const fallido = corridos.find((m) => m.state() === 'failed' || m.errors().length > 0);
	const fallo = fallido !== undefined || res.unhandledErrors.length > 0 || (process.exitCode !== undefined && process.exitCode !== 0);
	process.exitCode = 0;
	enviar({
		tipo: 'resultado',
		id,
		ok: !fallo,
		fallidoArchivo: fallido ? relative(cwd, fallido.moduleId) : undefined,
		fallidoTest: primerTestFallido(fallido),
		duracionMs: Date.now() - inicio
	});
}

// `mutate` died without closing this worker (a SIGKILL): it ends with every process it started, also one that loops on a mutant.
process.on('disconnect', () => process.kill(-process.pid, 'SIGKILL'));

process.on('message', async (msg: MensajeAlWorker) => {
	try {
		if (msg.tipo === 'init') await iniciar(msg.opciones, msg.objetivos);
		else if (msg.tipo === 'correr') await correr(msg.id, msg.archivoAbs, msg.filtros, msg.excluir, msg.nombreTest);
		else if (msg.tipo === 'cerrar') {
			await vitest?.close();
			process.exit(0);
		}
	} catch (error) {
		enviar({ tipo: 'error', id: msg.tipo === 'correr' ? msg.id : undefined, mensaje: (error as Error).message });
	}
});
