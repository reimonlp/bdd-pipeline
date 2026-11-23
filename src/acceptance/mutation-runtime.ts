// In-process mutation runner (`acceptance.mutationRunner: "in-process"`): acceptance-mutate
// bundles the project's steps module with the runtime once, and the runner worker
// loads that bundle once and runs each mutated IR without starting a test runner.
import { fileURLToPath } from 'node:url';

export const ENTRADA_RUNTIME = 'tmp/mutation-runtime-entry.ts';
/** Relative to the project root, where the worker runs; bare imports (vitest) resolve from the project's node_modules. */
export const BUNDLE_RUNTIME = 'tmp/mutation-runtime.mjs';

const RUNTIME = fileURLToPath(new URL('./runtime.ts', import.meta.url));

/** The bundle entry: bdd-pipeline's runtime bound to the project's steps module (absolute path), exporting `runFeature`. */
export function renderEntradaRuntime(stepsModule: string): string {
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		`import { createWorld, steps } from ${JSON.stringify(stepsModule)};`,
		`import { crearRuntime } from ${JSON.stringify(RUNTIME)};`,
		'',
		'export const { runFeature } = crearRuntime({ describe: () => {}, it: () => {}, createWorld, steps });',
		''
	].join('\n');
}
