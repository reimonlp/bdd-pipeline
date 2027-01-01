// Thread of the in-process runner worker: loads the runtime bundle once and runs each
// mutated IR it receives against the scenarios of the feature's generated entrypoint.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { Feature } from './ir.ts';

export interface Pedido {
	id: string;
	featureJson: string;
	/** The IR the feature's entrypoint was generated from: it fixes the scenarios by index and name. */
	entrypointIr: string;
}

export interface Respuesta {
	id: string;
	outcome: 'test_success' | 'test_failure';
	output: string;
}

const { bundle } = workerData as { bundle: string };
const { runFeature } = (await import(pathToFileURL(bundle).href)) as { runFeature: (entrypoint: Feature, feature: Feature) => void };

let output = '';
// What a handler prints belongs to its job's output: the worker's stdout carries only the protocol.
const capturar = (chunk: string | Uint8Array): boolean => {
	output += String(chunk);
	return true;
};
process.stdout.write = capturar as typeof process.stdout.write;
process.stderr.write = capturar as typeof process.stderr.write;

const entrypoints = new Map<string, Feature>();
const leer = (path: string): Feature => JSON.parse(readFileSync(path, 'utf8')) as Feature;

parentPort!.on('message', ({ id, featureJson, entrypointIr }: Pedido) => {
	output = '';
	let outcome: Respuesta['outcome'] = 'test_success';
	try {
		if (!entrypoints.has(entrypointIr)) entrypoints.set(entrypointIr, leer(entrypointIr));
		runFeature(entrypoints.get(entrypointIr)!, leer(featureJson));
	} catch (error) {
		outcome = 'test_failure';
		output += error instanceof Error ? (error.stack ?? error.message) : String(error);
	}
	// The worker may end the thread as soon as it has the answer: what the steps left for when the scenario ends
	// (a setImmediate that removes its directories) runs first.
	setImmediate(() => parentPort!.postMessage({ id, outcome, output } satisfies Respuesta));
});
