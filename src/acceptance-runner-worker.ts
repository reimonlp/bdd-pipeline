// Persistent APS runner adapter (mutator-spec.md): one JSON line per job on
// stdin, one JSON line per answer on stdout, diagnostics on stderr. By default it
// runs the generated acceptance test of the feature against the mutated IR
// (ACCEPTANCE_IR) with the project's acceptance.runCommand; with
// acceptance.mutationRunner "in-process" it runs the mutated IR in a long-lived
// thread (acceptance/mutation-thread.ts) that loaded the steps once.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BUNDLE_RUNTIME } from './acceptance/mutation-runtime.ts';
import type { Respuesta } from './acceptance/mutation-thread.ts';
import { esPython } from './acceptance/python.ts';
import { cargarConfig } from './config.ts';
import { copiasDelProyecto } from './copias.ts';

const HILO = fileURLToPath(new URL('./acceptance/mutation-thread.ts', import.meta.url));

/** The project root the mutator started the worker in: job paths are relative to it, also once the worker works in its copy. */
const RAIZ = process.cwd();

const SIN_MEMORIA = 'ERR_WORKER_OUT_OF_MEMORY';

type Job = { id: string; feature_json: string; generated_dir: string; timeout?: string };

export function parseTimeoutMs(timeout: string | undefined): number {
	const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(timeout ?? '');
	if (!match) return 60_000;
	const factor = { ms: 1, s: 1000, m: 60_000 }[match[2] ?? 's']!;
	return Number(match[1]) * factor;
}

type Resultado = { outcome: string; output: string; error: string };

interface Runner {
	run: (job: Job) => Promise<Resultado>;
	/** Called once every job was answered. */
	close: () => void;
}

function runJob(feature: string, comando: string[], sufijo: string, job: Job): Promise<Resultado> {
	return new Promise((done) => {
		const testFile = `${job.generated_dir}/${feature}${sufijo}`;
		const [programa, ...args] = comando;
		const child = spawn(programa, [...args, testFile], {
			env: { ...process.env, ACCEPTANCE_IR: resolve(RAIZ, job.feature_json) },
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
			// pytest exits 1 only for failed tests: 2 to 5 (a module that does not load, no tests) say nothing about the mutant.
			if (esPython(sufijo) && code !== 0 && code !== 1) return done({ outcome: 'infrastructure_error', output, error: `pytest terminó con ${code}` });
			done({ outcome: code === 0 ? 'test_success' : 'test_failure', output, error: '' });
		});
	});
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
			actual.postMessage({ id: job.id, featureJson: resolve(RAIZ, job.feature_json), entrypointIr: resolve(RAIZ, job.generated_dir, 'ir', `${feature}.json`) });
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
		close: () => void hilo?.terminate()
	};
}

/**
 * With more than one worker, each one runs its mutants in its own copy of the project: steps that write the same
 * files (a site build) would otherwise fail each other's mutants and fake kills. The copy links the ignored
 * directories, as `mutate --workers` does; it is deleted when the worker ends, also when the mutator stops it.
 */
function trabajarEnUnaCopia(tmp: string): void {
	if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).stdout.trim() !== 'true') return;
	const { dirs, borrar } = copiasDelProyecto(RAIZ, 1, resolve(RAIZ, tmp), new Set(), 'bdd-pipeline-mutacion-gherkin-');
	process.on('exit', borrar);
	for (const senal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(senal, () => process.exit(128));
	process.chdir(dirs[0]);
}

function main(): void {
	const feature = process.env.ACCEPTANCE_FEATURE;
	if (!feature) {
		console.error('acceptance-runner-worker: falta ACCEPTANCE_FEATURE (stem del feature)');
		process.exit(2);
	}
	const { acceptance, paths } = cargarConfig();
	if (process.env.BDD_PIPELINE_AISLAR) trabajarEnUnaCopia(paths.tmp);
	const runner: Runner =
		acceptance.mutationRunner === 'in-process'
			? runnerEnProceso(feature)
			: { run: (job) => runJob(feature, acceptance.runCommand, acceptance.generatedSuffix, job), close: () => {} };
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
