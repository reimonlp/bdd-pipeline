// Persistent APS runner adapter (mutator-spec.md): one JSON line per job on
// stdin, one JSON line per answer on stdout, diagnostics on stderr. By default it
// runs the generated acceptance test of the feature against the mutated IR
// (ACCEPTANCE_IR) with the project's acceptance.runCommand; with
// acceptance.mutationRunner "in-process" it runs the mutated IR in a long-lived
// thread (acceptance/mutation-thread.ts) that loaded the steps once.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { cpSync, existsSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BUNDLE_RUNTIME } from './acceptance/mutation-runtime.ts';
import type { Respuesta } from './acceptance/mutation-thread.ts';
import { esBlood } from './acceptance/blood.ts';
import { esPython } from './acceptance/python.ts';
import { cargarConfig } from './config.ts';
import { copiasDelProyecto } from './copias.ts';

const HILO = fileURLToPath(new URL('./acceptance/mutation-thread.ts', import.meta.url));

/** The project root the mutator started the worker in: job paths are relative to it, also once the worker works in its copy. */
const RAIZ = process.cwd();

const SIN_MEMORIA = 'ERR_WORKER_OUT_OF_MEMORY';

/** Without `feature_json`, the feature as it is: the IR `generate` left next to the generated test. */
type Job = { id: string; feature_json?: string; generated_dir: string; timeout?: string };

/** The unmutated feature runs whole, and a mutant that dies stops at its first failure: the limit of one does not fit the other. */
const LIMITE_SIN_MUTAR = '30m';

function parseTimeoutMs(timeout: string | undefined): number {
	const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(timeout ?? '');
	if (!match) return 60_000;
	const factor = { ms: 1, s: 1000, m: 60_000 }[match[2] ?? 's']!;
	return Number(match[1]) * factor;
}

type Resultado = { outcome: string; output: string; error: string };

interface Runner {
	run: (job: Job) => Promise<Resultado>;
	/** Lets go of what the answered jobs left; a later job starts anew. */
	close: () => Promise<unknown>;
}

function runJob(feature: string, comando: string[], sufijo: string, job: Job): Promise<Resultado> {
	return new Promise((done) => {
		const testFile = `${job.generated_dir}/${feature}${sufijo}`;
		const [programa, ...args] = comando;
		const env = { ...process.env };
		delete env.ACCEPTANCE_IR;
		if (job.feature_json) env.ACCEPTANCE_IR = resolve(RAIZ, job.feature_json);
		const child = spawn(programa, [...args, testFile], {
			env,
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		child.stdout.on('data', (chunk) => (output += chunk));
		child.stderr.on('data', (chunk) => (output += chunk));
		const timer = setTimeout(() => child.kill('SIGKILL'), parseTimeoutMs(job.timeout));
		child.on('error', (error) => {
			clearTimeout(timer);
			done({ outcome: 'infrastructure_error', output, error: String(error) });
		});
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			if (signal) return done({ outcome: 'infrastructure_error', output, error: `señal ${signal}` });
			const runner = runnerQueSoloFallaConUno(sufijo);
			if (runner && code !== 0 && code !== 1) return done({ outcome: 'infrastructure_error', output, error: `${runner} terminó con ${code}` });
			done({ outcome: code === 0 ? 'test_success' : 'test_failure', output, error: '' });
		});
	});
}

/**
 * The runner of a suite that exits 1 only for failed tests: what pytest's 2 to 5 (a module that does not load, no tests)
 * and `blood test`'s 2 (does not compile, no test matches) say nothing about the mutant.
 */
function runnerQueSoloFallaConUno(sufijo: string): string | undefined {
	if (esPython(sufijo)) return 'pytest';
	return esBlood(sufijo) ? 'blood test' : undefined;
}

/** The IR a job runs and the one its generated test was written from. */
function irsDe(feature: string, job: Job): { featureJson: string; entrypointIr: string } {
	const entrypointIr = resolve(RAIZ, job.generated_dir, 'ir', `${feature}.json`);
	return { featureJson: job.feature_json ? resolve(RAIZ, job.feature_json) : entrypointIr, entrypointIr };
}

/**
 * One long-lived thread runs the jobs one after another, so the steps load once. A job past
 * its timeout, or a thread that fails, discards the thread: the next job starts a new one.
 * So does a surviving mutant: it ran the whole suite, and what the project's modules retain
 * from it (jsdom windows, module caches) would add up until the thread runs out of memory.
 */
function runnerEnProceso(feature: string): Runner {
	let hilo: Worker | undefined;
	let cola: Promise<unknown> = Promise.resolve();

	function nuevoHilo(): Worker {
		const nuevo = new Worker(HILO, { workerData: { bundle: resolve(RAIZ, BUNDLE_RUNTIME) }, stdout: true, stderr: true });
		// The thread captures what handlers print; anything else is a diagnostic.
		nuevo.stdout.pipe(process.stderr);
		nuevo.stderr.pipe(process.stderr);
		nuevo.on('error', () => {});
		nuevo.on('exit', () => {
			if (hilo === nuevo) hilo = undefined;
		});
		return nuevo;
	}

	function enHilo(job: Job): Promise<Resultado> {
		const actual = (hilo ??= nuevoHilo());
		return new Promise((done) => {
			const terminar = (resultado: Resultado) => {
				clearTimeout(timer);
				actual.off('message', alResponder);
				actual.off('error', alFallar);
				actual.off('exit', alSalir);
				done(resultado);
			};
			const descartar = (error: string) => {
				if (hilo === actual) hilo = undefined;
				void actual.terminate();
				terminar({ outcome: 'infrastructure_error', output: '', error });
			};
			const alResponder = (r: Respuesta) => {
				if (r.id !== job.id) return;
				terminar({ outcome: r.outcome, output: r.output, error: '' });
				if (r.outcome === 'test_success') {
					if (hilo === actual) hilo = undefined;
					void actual.terminate();
				}
			};
			const alFallar = (error: Error) => descartar(String(error));
			const alSalir = (code: number) => descartar(`el hilo salió con ${code}`);
			const timer = setTimeout(() => descartar(`timeout ${job.timeout ?? '60s'}`), parseTimeoutMs(job.timeout));
			actual.on('message', alResponder);
			actual.on('error', alFallar);
			actual.on('exit', alSalir);
			actual.postMessage({ id: job.id, ...irsDe(feature, job) });
		});
	}

	/** A used thread that runs out of memory says nothing about this mutant: it gets one run on a new one. */
	async function enHiloConMemoria(job: Job): Promise<Resultado> {
		const usado = hilo !== undefined;
		const resultado = await enHilo(job);
		return usado && resultado.error.includes(SIN_MEMORIA) ? enHilo(job) : resultado;
	}

	return {
		run: (job) => {
			// Even a thread that cannot start answers its job, so the queue never rejects.
			const turno = cola.then(() => enHiloConMemoria(job)).catch((error: unknown): Resultado => ({ outcome: 'infrastructure_error', output: '', error: String(error) }));
			cola = turno;
			return turno;
		},
		close: async () => hilo?.terminate()
	};
}

/**
 * A failure kills a mutant only when the same suite passes without it, here, where the worker runs: the first one runs
 * the feature as it is. If that is not green, no mutant was measured: this one and the ones that come are errors.
 * The mutant's thread ends first: what it left half-way, or holds, must not fail it. So the jobs go one by one.
 */
function conSuiteEnVerde(runner: Runner, donde: string): Runner {
	let cola: Promise<unknown> = Promise.resolve();
	let verde = false;
	let roja: string | undefined;
	const sinMedir = (motivo: string, output = ''): Resultado => ({ outcome: 'infrastructure_error', output, error: motivo });
	const medir = async (job: Job): Promise<Resultado> => {
		if (roja) return sinMedir(roja);
		const resultado = await runner.run(job);
		if (verde || resultado.outcome !== 'test_failure') return resultado;
		await runner.close();
		const { outcome, output, error } = await runner.run({ id: `${job.id}-sin-mutar`, generated_dir: job.generated_dir, timeout: LIMITE_SIN_MUTAR });
		verde = outcome === 'test_success';
		if (verde) return resultado;
		roja = `la suite sin mutar falla ${donde}: no hay nada que medir${error && ` (${error})`}`;
		return sinMedir(roja, output);
	};
	return {
		run: (job) => {
			const turno = cola.then(() => medir(job));
			cola = turno;
			return turno;
		},
		close: runner.close
	};
}

/**
 * The generated tests are usually ignored: git does not list them, and a link would load the project's steps, not the
 * copy's. Each copy has its own.
 */
function copiarGenerados(dir: string, generatedDir: string): void {
	const origen = resolve(RAIZ, generatedDir);
	const ruta = relative(RAIZ, origen);
	// Outside the project it would be written outside the copy too.
	if (ruta.startsWith('..') || !existsSync(origen)) return;
	const destino = join(dir, ruta);
	if (lstatSync(destino, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(destino);
	// Inside a linked ignored folder it is the project's own.
	if (existsSync(destino) && realpathSync(destino) === realpathSync(origen)) return;
	cpSync(origen, destino, { recursive: true });
}

/**
 * With more than one worker, each one runs its mutants in its own copy of the project: steps that write the same
 * files (a site build) would otherwise fail each other's mutants and fake kills. The copy links the ignored
 * directories, as `mutate --workers` does; it is deleted when the worker ends, also when the mutator stops it.
 * False when there is no copy: outside a git project.
 */
function trabajarEnUnaCopia(tmp: string, generatedDir: string): boolean {
	if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).stdout.trim() !== 'true') return false;
	// Before the copy: the mutator ends a worker it has no mutant for while it still copies. The signal waits for the copy.
	for (const senal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(senal, () => process.exit(128));
	const { dirs, borrar } = copiasDelProyecto(RAIZ, 1, resolve(RAIZ, tmp), new Set(), 'bdd-pipeline-mutacion-gherkin-');
	process.on('exit', borrar);
	copiarGenerados(dirs[0], generatedDir);
	process.chdir(dirs[0]);
	return true;
}

function main(): void {
	const feature = process.env.ACCEPTANCE_FEATURE;
	if (!feature) {
		console.error('acceptance-runner-worker: falta ACCEPTANCE_FEATURE (stem del feature)');
		process.exit(2);
	}
	const { acceptance, paths } = cargarConfig();
	const enCopia = Boolean(process.env.BDD_PIPELINE_AISLAR) && trabajarEnUnaCopia(paths.tmp, acceptance.generatedDir);
	const directo: Runner =
		acceptance.mutationRunner === 'in-process'
			? runnerEnProceso(feature)
			: { run: (job) => runJob(feature, acceptance.runCommand, acceptance.generatedSuffix, job), close: async () => {} };
	const runner = conSuiteEnVerde(directo, enCopia ? 'en la copia del proyecto donde trabaja el worker, que no tiene las carpetas ignoradas que no están en el primer nivel' : 'en el proyecto');
	const lines = createInterface({ input: process.stdin });
	const pending: Promise<void>[] = [];
	lines.on('line', (line) => {
		if (!line.trim()) return;
		const job = JSON.parse(line) as Job;
		const started = process.hrtime.bigint();
		console.error(`worker: ${job.id}`);
		pending.push(
			runner.run(job).then((result) => {
				const duration = Number(process.hrtime.bigint() - started);
				process.stdout.write(JSON.stringify({ id: job.id, ...result, duration }) + '\n');
			})
		);
	});
	lines.on('close', () => void Promise.all(pending).then(runner.close));
}

// Run as a program (APS spawns it); importing it only exposes parseTimeoutMs.
if (realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1] ?? ''))) main();
