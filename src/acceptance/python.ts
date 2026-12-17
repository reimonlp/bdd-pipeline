// What `generate` and `acceptance-mutate` write for a Python project: pytest entrypoints,
// their runtime and the bridge from the Node mutation filter to the Python equivalence module.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Feature } from './ir.ts';

const RUNTIME = fileURLToPath(new URL('./runtime.py', import.meta.url));
const EQUIVALENCIA = fileURLToPath(new URL('./equivalence.py', import.meta.url));

export const esPython = (ruta: string): boolean => ruta.endsWith('.py');

/** `test_<n>_<scenario>`: the number keeps it unique, the words tell which scenario failed. */
function nombreDeTest(nombre: string, indice: number): string {
	const palabras = nombre.toLowerCase().replace(/[^\p{L}\p{Nd}]+/gu, '_').replace(/^_+|_+$/g, '');
	return ['test', indice + 1, palabras].filter(Boolean).join('_');
}

export function renderEntrypointPython(feature: Feature, irPathFromTest: string): string {
	return [
		'# Generado por bdd-pipeline generate. No editar.',
		'import importlib.util',
		'from pathlib import Path',
		'',
		'AQUI = Path(__file__).parent',
		'spec = importlib.util.spec_from_file_location("bdd_runtime", AQUI / "runtime.py")',
		'runtime = importlib.util.module_from_spec(spec)',
		'spec.loader.exec_module(runtime)',
		`feature = runtime.load_feature(AQUI / ${JSON.stringify(irPathFromTest)})`,
		'',
		...feature.scenarios.map(({ name }, i) => `${nombreDeTest(name, i)} = runtime.scenario(feature, ${i}, ${JSON.stringify(name)})`),
		''
	].join('\n');
}

/** A full copy, not an import by absolute path: the generated suite then runs on a machine without bdd-pipeline. */
export function renderRuntimePython(outputDir: string, stepsModule: string): string {
	return (
		'# Generado por bdd-pipeline generate. No editar.\n' +
		readFileSync(RUNTIME, 'utf8').replace(/^STEPS_MODULE = .*$/m, () => `STEPS_MODULE = ${JSON.stringify(relative(outputDir, stepsModule))}`)
	);
}

/** clj/mutation-filter.clj runs this file with Node, as it runs the bundle of a TypeScript module. */
export function renderPuenteDeEquivalencia(equivalenceModule: string): string {
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		"import { spawnSync } from 'node:child_process';",
		`const r = spawnSync('python3', ${JSON.stringify([EQUIVALENCIA, equivalenceModule])}, { stdio: 'inherit' });`,
		'if (r.error) console.error(String(r.error));',
		'process.exit(r.status ?? 1);',
		''
	].join('\n');
}
