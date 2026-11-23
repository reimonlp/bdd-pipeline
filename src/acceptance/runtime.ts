// APS acceptance runtime: expands each scenario into executions, prepends the
// Background and dispatches every step to a project step handler.
//
// It imports neither Vitest nor the project: the generated `runtime.ts` of the
// project passes its own `describe`/`it` (the Vitest instance that runs the
// tests) and its steps module (`acceptance.stepsModule`).
import { readFileSync } from 'node:fs';
import { ejecutarPaso, type StepDefinition } from './dispatch.ts';
import type { Example, Feature, Scenario, Step } from './ir.ts';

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
				throw faltaEscenario(index, name);
			});
			return;
		}
		const allSteps = stepsOf(feature, current);
		describe(name, () => {
			examplesOf(current).forEach((example, i) => {
				it(`example_${i + 1}`, () => runExecution(allSteps, example));
			});
		});
	}

	/**
	 * Runs `feature` the way the entrypoint generated from `entrypoint` runs it, without a
	 * test runner: the entrypoint's scenarios by index and name. Throws the first failure.
	 */
	function runFeature(entrypoint: Feature, feature: Feature): void {
		entrypoint.scenarios.forEach(({ name }, index) => {
			const current = feature.scenarios[index];
			if (current?.name !== name) throw faltaEscenario(index, name);
			const allSteps = stepsOf(feature, current);
			for (const example of examplesOf(current)) runExecution(allSteps, example);
		});
	}

	function runExecution(executionSteps: Step[], example: Example): void {
		const world = createWorld();
		for (const step of executionSteps) {
			ejecutarPaso(steps, world, step, example);
		}
	}

	return { loadFeature, scenario, runExecution, runFeature };
}

function faltaEscenario(index: number, name: string): Error {
	return new Error(`El IR no tiene el escenario ${index} "${name}"; regenerar los entrypoints.`);
}

function examplesOf(scenario: Scenario): Example[] {
	return scenario.examples.length > 0 ? scenario.examples : [{}];
}

function stepsOf(feature: Feature, scenario: Scenario): Step[] {
	return [...(feature.background ?? []), ...scenario.steps];
}
