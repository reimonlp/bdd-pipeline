// APS acceptance runtime: expands each scenario into executions, prepends the
// Background and dispatches every step to a project step handler.
//
// It imports neither Vitest nor the project: the generated `runtime.ts` of the
// project passes its own `describe`/`it` (the Vitest instance that runs the
// tests) and its steps module (`acceptance.stepsModule`).
import { readFileSync } from 'node:fs';
import { ejecutarPaso, type StepDefinition } from './dispatch.ts';
import type { Example, Feature, Step } from './ir.ts';

export interface Proyecto<World> {
	describe: (name: string, body: () => void) => void;
	it: (name: string, body: () => void) => void;
	createWorld: () => World;
	steps: readonly StepDefinition<World>[];
}

export function crearRuntime<World>({ describe, it, createWorld, steps }: Proyecto<World>) {
	/** The mutation runner adapter points ACCEPTANCE_IR at the mutated IR. */
	function loadFeature(defaultIr: URL): Feature {
		const path = process.env.ACCEPTANCE_IR ?? defaultIr;
		return JSON.parse(readFileSync(path, 'utf8')) as Feature;
	}

	function scenario(feature: Feature, index: number, name: string): void {
		const current = feature.scenarios[index];
		if (current?.name !== name) {
			it(name, () => {
				throw new Error(`El IR no tiene el escenario ${index} "${name}"; regenerar los entrypoints.`);
			});
			return;
		}
		const examples: Example[] = current.examples.length > 0 ? current.examples : [{}];
		const allSteps = [...(feature.background ?? []), ...current.steps];
		describe(name, () => {
			examples.forEach((example, i) => {
				it(`example_${i + 1}`, () => runExecution(allSteps, example));
			});
		});
	}

	function runExecution(executionSteps: Step[], example: Example): void {
		const world = createWorld();
		for (const step of executionSteps) {
			ejecutarPaso(steps, world, step, example);
		}
	}

	return { loadFeature, scenario, runExecution };
}
