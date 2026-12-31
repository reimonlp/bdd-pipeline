// bdd-pipeline generate — for each feature in `acceptance.featuresDir`: parse it
// to IR with the APS gherkin-parser and write its entrypoint in
// `acceptance.generatedDir`, plus the runtime module the entrypoints import.
// Incremental: features whose content and outputs are unchanged (both compared by
// hash, so outputs written by another checkout or by hand are redone) skip parsing;
// multiple changed features are parsed in a single Babashka process.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, sinTilde } from '../config.ts';
import { type EspaciosBlood, esBlood, espaciosBlood, RUNTIME_BLOOD, renderRuntimeBlood } from './blood.ts';
import { generate, metadataNameOf, renderRuntime } from './generator.ts';
import { esPython, renderRuntimePython } from './python.ts';

interface HuellasDeFeature {
	feature: string;
	salidas: string;
}

interface CacheGeneracion {
	clave: string;
	features: Record<string, HuellasDeFeature>;
}

const sha256 = (contenido: string | Buffer) => createHash('sha256').update(contenido).digest('hex');

/** The hash of a feature's generated files, or undefined when one is missing. */
function huellaDeSalidas(rutas: string[]): string | undefined {
	if (!rutas.every((ruta) => existsSync(ruta))) return undefined;
	return sha256(rutas.map((ruta) => sha256(readFileSync(ruta))).join('\n'));
}

/** `extra`: what else the entrypoints are written from, such as the namespaces of a Blood suite. */
function claveDeConfig(featuresDir: string, generatedDir: string, generatedSuffix: string, stepsModule: string, extra: unknown): string {
	const hash = createHash('sha256');
	for (const modulo of ['./build.ts', './generator.ts', './python.ts', './blood.ts']) hash.update(readFileSync(fileURLToPath(new URL(modulo, import.meta.url))));
	return hash.update(JSON.stringify([featuresDir, generatedDir, generatedSuffix, stepsModule, extra])).digest('hex');
}

/** The runtime module the entrypoints of the suffix's language call: its file name and its text. `espacios`: a Blood suite's. */
function runtimeDe(generatedDir: string, generatedSuffix: string, stepsModule: string, espacios?: EspaciosBlood): { nombre: string; texto: () => string } {
	if (esPython(generatedSuffix)) return { nombre: 'runtime.py', texto: () => renderRuntimePython(generatedDir, stepsModule) };
	if (espacios) return { nombre: RUNTIME_BLOOD, texto: () => renderRuntimeBlood(espacios) };
	return { nombre: 'runtime.ts', texto: () => renderRuntime(generatedDir, stepsModule) };
}

function leerCache(ruta: string, clave: string): Record<string, HuellasDeFeature> {
	try {
		const datos = JSON.parse(readFileSync(ruta, 'utf8')) as CacheGeneracion;
		return datos.clave === clave && datos.features && typeof datos.features === 'object' ? datos.features : {};
	} catch {
		return {};
	}
}

function limpiarSobras(dir: string, permitidos: Set<string>): void {
	if (!existsSync(dir)) return;
	for (const nombre of readdirSync(dir)) {
		if (!permitidos.has(nombre)) rmSync(join(dir, nombre), { recursive: true, force: true });
	}
}

export function main(): number {
	const config = cargarConfig();
	const { featuresDir, generatedDir, generatedSuffix, stepsModule } = config.acceptance;
	const irDir = join(generatedDir, 'ir');
	const metaDir = join(generatedDir, 'metadata');
	const espacios = esBlood(generatedSuffix) ? espaciosBlood(generatedDir, stepsModule) : undefined;
	const { nombre: runtime, texto: textoDelRuntime } = runtimeDe(generatedDir, generatedSuffix, stepsModule, espacios);

	mkdirSync(irDir, { recursive: true });
	mkdirSync(metaDir, { recursive: true });

	const features = readdirSync(featuresDir).filter((name) => name.endsWith('.feature')).sort();
	const stems = new Set(features.map((name) => name.replace(/\.feature$/, '')));

	// Remove generated files that no longer correspond to any feature in featuresDir.
	limpiarSobras(generatedDir, new Set(['ir', 'metadata', runtime, ...[...stems].map((s) => `${s}${generatedSuffix}`)]));
	limpiarSobras(irDir, new Set([...stems].map((s) => `${s}.json`)));
	limpiarSobras(metaDir, new Set([...stems].map((s) => metadataNameOf(`${featuresDir}/${s}.feature`))));

	const clave = claveDeConfig(featuresDir, generatedDir, generatedSuffix, stepsModule, espacios);
	const rutaCache = join(config.paths.tmp, 'generate-cache.json');
	const cacheAnterior = leerCache(rutaCache, clave);
	const cacheNuevo: Record<string, HuellasDeFeature> = {};

	const pendientes: { name: string; featurePath: string; irPath: string; huella: string; salidas: string[] }[] = [];
	for (const name of features) {
		const featurePath = join(featuresDir, name);
		const stem = name.replace(/\.feature$/, '');
		const irPath = join(irDir, `${stem}.json`);
		const testPath = join(generatedDir, `${stem}${generatedSuffix}`);
		const metaPath = join(metaDir, metadataNameOf(`${featuresDir}/${stem}.feature`));
		const huella = sha256(readFileSync(featurePath));
		const salidas = [irPath, testPath, metaPath];
		const anterior = cacheAnterior[name];
		if (anterior?.feature === huella && anterior.salidas === huellaDeSalidas(salidas)) {
			cacheNuevo[name] = anterior;
			continue;
		}
		pendientes.push({ name, featurePath, irPath, huella, salidas });
	}

	if (pendientes.length === 1) {
		const [{ featurePath, irPath }] = pendientes;
		execFileSync('bb', ['--config', sinTilde(config.tools.apsBbEdn), 'gherkin-parser', featurePath, irPath], { stdio: 'inherit' });
	} else if (pendientes.length > 1) {
		const pares = pendientes.flatMap(({ featurePath, irPath }) => [featurePath, irPath]);
		const expr = "(require '[aps.cli.gherkin-parser :as p]) (doseq [[in out] (partition 2 *command-line-args*)] (p/-main in out))";
		execFileSync('bb', ['--config', sinTilde(config.tools.apsBbEdn), '-e', expr, ...pares], { stdio: 'inherit' });
	}

	for (const { name, irPath, huella, salidas } of pendientes) {
		generate(irPath, generatedDir, { featuresDir, generatedSuffix, espacios });
		cacheNuevo[name] = { feature: huella, salidas: huellaDeSalidas(salidas) ?? '' };
	}

	const runtimePath = join(generatedDir, runtime);
	const runtimeTexto = textoDelRuntime();
	if (!existsSync(runtimePath) || readFileSync(runtimePath, 'utf8') !== runtimeTexto) {
		writeFileSync(runtimePath, runtimeTexto);
	}

	mkdirSync(config.paths.tmp, { recursive: true });
	writeFileSync(rutaCache, JSON.stringify({ clave, features: cacheNuevo } satisfies CacheGeneracion));

	console.log(`acceptance: ${features.length} features generados en ${generatedDir}`);
	return 0;
}
