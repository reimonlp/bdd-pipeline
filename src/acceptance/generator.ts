// Writes one test entrypoint per feature (Vitest, pytest when the suffix is `.py`: see python.ts, or Blood when
// it is `.blood`: see blood.ts), plus the project's runtime module.
// The entrypoint depends only on the structure (scenarios by index and name)
// and runs the IR it receives at run time, so a value mutation runs without
// regenerating.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type EspaciosBlood, esBlood, renderEntrypointBlood } from './blood.ts';
import type { Feature } from './ir.ts';
import { esPython, renderEntrypointPython } from './python.ts';

const RUNTIME = fileURLToPath(new URL('./runtime.ts', import.meta.url));

function stemOf(irPath: string): string {
	return basename(irPath).replace(/\.json$/, '');
}

export function metadataNameOf(featurePath: string): string {
	const slug = featurePath
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return `${slug}.json`;
}

function renderEntrypoint(feature: Feature, irPathFromTest: string): string {
	const scenarios = feature.scenarios
		.map((scenario, index) => `\tscenario(feature, ${index}, ${JSON.stringify(scenario.name)});`)
		.join('\n');
	return [
		// The tareas-hogar entrypoints said this before the split; kept so they only differ in the runtime import.
		'// Generado por acceptance/generator.ts. No editar.',
		"import { describe } from 'vitest';",
		"import { loadFeature, scenario } from './runtime';",
		'',
		`const feature = loadFeature(new URL(${JSON.stringify(irPathFromTest)}, import.meta.url));`,
		'',
		`describe(${JSON.stringify(feature.name)}, () => {`,
		scenarios,
		'});',
		''
	].join('\n');
}

/**
 * The generated `runtime.ts`: bdd-pipeline's runtime (by absolute path) bound to
 * the project's Vitest and steps module (relative to the generated dir), so the
 * tests run under the project's Vitest with a single Vitest instance.
 */
export function renderRuntime(outputDir: string, stepsModule: string): string {
	const pasos = relative(outputDir, stepsModule);
	return [
		'// Generado por bdd-pipeline generate. No editar.',
		"import { describe, it } from 'vitest';",
		`import { createWorld, steps } from ${JSON.stringify(pasos.startsWith('.') ? pasos : `./${pasos}`)};`,
		`import { crearRuntime } from ${JSON.stringify(RUNTIME)};`,
		'',
		'export const { loadFeature, scenario, runExecution } = crearRuntime({ describe, it, createWorld, steps });',
		''
	].join('\n');
}

export interface Destino {
	featuresDir: string;
	generatedSuffix: string;
	/** The namespaces of a Blood suite. */
	espacios?: EspaciosBlood;
}

/** The entrypoint of the feature whose IR is `irPath`, in the language of the suffix. */
function renderEntrada(feature: Feature, irPath: string, outputDir: string, { generatedSuffix, espacios }: Destino): string {
	const irDesdeElTest = relative(outputDir, irPath);
	if (esPython(generatedSuffix)) return renderEntrypointPython(feature, irDesdeElTest);
	if (esBlood(generatedSuffix) && espacios) return renderEntrypointBlood(feature, stemOf(irPath), irPath, espacios);
	return renderEntrypoint(feature, `./${irDesdeElTest}`);
}

export function generate(irPath: string, outputDir: string, destino: Destino): string[] {
	const { featuresDir, generatedSuffix } = destino;
	const feature = JSON.parse(readFileSync(irPath, 'utf8')) as Feature;
	const stem = stemOf(irPath);
	const testFile = join(outputDir, `${stem}${generatedSuffix}`);
	const contenidoTest = renderEntrada(feature, irPath, outputDir, destino);
	mkdirSync(outputDir, { recursive: true });
	if (!existsSync(testFile) || readFileSync(testFile, 'utf8') !== contenidoTest) {
		writeFileSync(testFile, contenidoTest);
	}

	const featurePath = `${featuresDir}/${stem}.feature`;
	const generatedFiles = [testFile];
	const hash = createHash('sha256').update(contenidoTest).digest('hex');
	const metadata = {
		schema_version: 1,
		feature_path: featurePath,
		ir_path: irPath,
		implementation_hash: `sha256:${hash}`,
		hash_scope: 'generated_files',
		generated_files: generatedFiles
	};
	const metadataDir = join(outputDir, 'metadata');
	const metadataFile = join(metadataDir, metadataNameOf(featurePath));
	const contenidoMetadata = JSON.stringify(metadata, null, 2) + '\n';
	mkdirSync(metadataDir, { recursive: true });
	if (!existsSync(metadataFile) || readFileSync(metadataFile, 'utf8') !== contenidoMetadata) {
		writeFileSync(metadataFile, contenidoMetadata);
	}
	return generatedFiles;
}
