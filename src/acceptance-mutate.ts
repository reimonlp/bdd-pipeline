// bdd-pipeline acceptance-mutate <feature> [--level hard|soft|full] [--workers n]
// Runs the APS gherkin-mutator on one feature with the persistent runner adapter
// (src/acceptance-runner-worker.ts) and the project's equivalence filter.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as generarEnProceso } from './acceptance/build.ts';
import { renderEntrada } from './acceptance/mutation-equivalence.ts';
import { BUNDLE_RUNTIME, ENTRADA_RUNTIME, renderEntradaRuntime } from './acceptance/mutation-runtime.ts';
import { esPython, renderPuenteDeEquivalencia } from './acceptance/python.ts';
import { cargarConfig, sinTilde } from './config.ts';

const ENTRADA = 'tmp/mutation-equivalence-entry.ts';
const BUNDLE_EQ = 'tmp/mutation-equivalence.mjs';
const CACHE_BUNDLES = 'tmp/mutation-bundles.json';

const FILTRO = fileURLToPath(new URL('../clj/mutation-filter.clj', import.meta.url));
// APS splits --runner-worker on whitespace: the bdd-pipeline path must not contain spaces.
const WORKER = fileURLToPath(new URL('./acceptance-runner-worker.ts', import.meta.url));
const SHIM_EQ = fileURLToPath(new URL('./acceptance/mutation-equivalence.ts', import.meta.url));
const RUNTIME_SRC = fileURLToPath(new URL('./acceptance/runtime.ts', import.meta.url));

interface EntradaCacheBundle {
	huella: string;
	entradaHash?: string;
	archivos?: Record<string, { mtimeMs: number; size: number }>;
}

const sha256Texto = (texto: string) => createHash('sha256').update(texto).digest('hex');

function leerCacheBundles(): Record<string, EntradaCacheBundle | string> {
	try {
		return JSON.parse(readFileSync(CACHE_BUNDLES, 'utf8')) as Record<string, EntradaCacheBundle | string>;
	} catch {
		return {};
	}
}

/** Resolves a relative TS/JS specifier to an existing file on disk, or undefined. */
function resolverRelativo(desde: string, especificador: string): string | undefined {
	if (!especificador.startsWith('.')) return undefined;
	const base = resolve(dirname(desde), especificador);
	for (const candidato of [base, `${base}.ts`, `${base}.mts`, `${base}.js`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.js')]) {
		if (existsSync(candidato)) return candidato;
	}
	return undefined;
}

/** Fast check: every previously hashed file still has the exact same mtimeMs and size. */
function statsSinCambios(entrada: EntradaCacheBundle | string | undefined, entradaHash: string): boolean {
	if (!entrada || typeof entrada === 'string' || entrada.entradaHash !== entradaHash || !entrada.archivos) return false;
	const rutas = Object.keys(entrada.archivos);
	if (rutas.length === 0) return false;
	for (const ruta of rutas) {
		try {
			const info = statSync(ruta);
			const prev = entrada.archivos[ruta];
			if (info.mtimeMs !== prev.mtimeMs || info.size !== prev.size) return false;
		} catch {
			return false;
		}
	}
	return true;
}

/** Hashes the entry text, the internal bdd-pipeline module and every transitive local import of the project module. */
function huellaDeBundle(
	entradaTexto: string,
	moduloProyecto: string,
	moduloInterno: string
): { huella: string; archivos: Record<string, { mtimeMs: number; size: number }> } {
	const entradaReal = existsSync(moduloProyecto)
		? moduloProyecto
		: ['.ts', '.mts', '.js', '.mjs'].map((ext) => `${moduloProyecto}${ext}`).find((p) => existsSync(p));
	if (!entradaReal) return { huella: '', archivos: {} };
	const visitados = new Set<string>();
	const cola = [entradaReal, moduloInterno];
	while (cola.length > 0) {
		const actual = cola.pop()!;
		if (visitados.has(actual) || !existsSync(actual)) continue;
		visitados.add(actual);
		const texto = readFileSync(actual, 'utf8');
		for (const m of texto.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) {
			const siguiente = resolverRelativo(actual, m[1]);
			if (siguiente && !visitados.has(siguiente)) cola.push(siguiente);
		}
	}
	const hash = createHash('sha256').update(entradaTexto);
	const archivos: Record<string, { mtimeMs: number; size: number }> = {};
	for (const ruta of [...visitados].sort()) {
		const info = statSync(ruta);
		archivos[ruta] = { mtimeMs: info.mtimeMs, size: info.size };
		hash.update(ruta).update('\0').update(readFileSync(ruta));
	}
	return { huella: hash.digest('hex'), archivos };
}

function comandoEsbuild(): { cmd: string; prefix: string[] } {
	const local = resolve('node_modules/.bin/esbuild');
	return existsSync(local) ? { cmd: local, prefix: [] } : { cmd: 'npx', prefix: ['esbuild'] };
}

function empaquetarSiCambio(
	entradaRuta: string,
	entradaTexto: string,
	salidaRuta: string,
	moduloProyecto: string,
	moduloInterno: string,
	extraArgs: string[],
	cache: Record<string, EntradaCacheBundle | string>
): number {
	const entradaHash = sha256Texto(entradaTexto);
	const previo = cache[salidaRuta];
	if (existsSync(salidaRuta) && statsSinCambios(previo, entradaHash)) return 0;

	if (!existsSync(entradaRuta) || readFileSync(entradaRuta, 'utf8') !== entradaTexto) {
		writeFileSync(`${entradaRuta}.${process.pid}.tmp`, entradaTexto);
		renameSync(`${entradaRuta}.${process.pid}.tmp`, entradaRuta);
	}
	const { huella, archivos } = huellaDeBundle(entradaTexto, moduloProyecto, moduloInterno);
	const huellaPrevia = typeof previo === 'string' ? previo : previo?.huella;
	if (huella !== '' && existsSync(salidaRuta) && huellaPrevia === huella) {
		// Refresh stat metadata so subsequent invocations hit the fast stat path.
		const actualizado = { ...leerCacheBundles(), [salidaRuta]: { huella, entradaHash, archivos } };
		cache[salidaRuta] = actualizado[salidaRuta];
		const tmpCache = `${CACHE_BUNDLES}.${process.pid}.tmp`;
		writeFileSync(tmpCache, JSON.stringify(actualizado, null, '\t'));
		renameSync(tmpCache, CACHE_BUNDLES);
		return 0;
	}
	const { cmd, prefix } = comandoEsbuild();
	const tmpSalida = `${salidaRuta}.${process.pid}.mjs`;
	const r = spawnSync(
		cmd,
		[...prefix, entradaRuta, '--bundle', '--platform=node', '--format=esm', ...extraArgs, '--log-level=warning', `--outfile=${tmpSalida}`],
		{ stdio: 'inherit' }
	);
	if (r.status !== 0) return r.status ?? 1;
	if (existsSync(tmpSalida)) renameSync(tmpSalida, salidaRuta);
	if (huella !== '' && existsSync(salidaRuta)) {
		const actualizado = { ...leerCacheBundles(), [salidaRuta]: { huella, entradaHash, archivos } };
		cache[salidaRuta] = actualizado[salidaRuta];
		const tmpCache = `${CACHE_BUNDLES}.${process.pid}.tmp`;
		writeFileSync(tmpCache, JSON.stringify(actualizado, null, '\t'));
		renameSync(tmpCache, CACHE_BUNDLES);
	}
	return 0;
}

/** The mutator only changes Examples cells: true when some Examples table has a row under its header. */
export function tieneValoresQueMutar(feature: string): boolean {
	let filas = -1;
	for (const linea of feature.split('\n').map((l) => l.trim())) {
		if (/^(Examples|Scenarios):/.test(linea)) filas = 0;
		else if (filas >= 0 && linea.startsWith('|')) {
			if (++filas > 1) return true;
		} else if (filas >= 0 && linea !== '' && !linea.startsWith('#')) filas = -1;
	}
	return false;
}

export function main(args: string[]): number {
	const config = cargarConfig();
	const { acceptance } = config;
	const featureArg = args.find((arg) => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--level' && args[args.indexOf(arg) - 1] !== '--workers');
	if (!featureArg) {
		console.error(`uso: ${config.commands.acceptanceMutate} <feature> [--level hard|soft|full] [--workers n]`);
		return 2;
	}
	const featurePath = featureArg.includes('/') ? featureArg : join(acceptance.featuresDir, featureArg);
	const stem = basename(featurePath).replace(/\.feature$/, '');
	const rest = args.filter((arg) => arg !== featureArg);
	const withDefault = (flag: string, value: string) => (rest.includes(flag) ? [] : [flag, value]);
	if (existsSync(featurePath) && !tieneValoresQueMutar(readFileSync(featurePath, 'utf8'))) {
		console.error(
			`bdd-pipeline: ${featurePath} no tiene valores que mutar: la mutación del Gherkin solo cambia las celdas de las tablas Examples. Escribí los valores de sus escenarios en un Scenario Outline con Examples.`
		);
		return 1;
	}

	const [generar, ...generarArgs] = acceptance.generateCommand;
	if (generar === 'bdd-pipeline' && generarArgs.length === 1 && generarArgs[0] === 'generate') {
		const code = generarEnProceso();
		if (code !== 0) return code;
	} else {
		const build = spawnSync(generar, generarArgs, { stdio: 'inherit' });
		if (build.status !== 0) return build.status ?? 1;
	}

	// The filter is bdd-pipeline's shim bound to the project's equivalence module (TypeScript
	// that may import without extensions): bundle both once. The bundle path is the seam
	// mutation-filter.clj reads.
	mkdirSync('tmp', { recursive: true });
	const cache = leerCacheBundles();
	const eqModulo = resolve(acceptance.equivalenceModule);
	if (esPython(eqModulo)) {
		writeFileSync(BUNDLE_EQ, renderPuenteDeEquivalencia(eqModulo));
	} else {
		const eqStatus = empaquetarSiCambio(ENTRADA, renderEntrada(eqModulo), BUNDLE_EQ, eqModulo, SHIM_EQ, [], cache);
		if (eqStatus !== 0) return eqStatus;
	}

	if (acceptance.mutationRunner === 'in-process') {
		// Bundled so the project's TypeScript (imports without extensions) loads in plain Node; its packages stay external.
		const stepsModulo = resolve(acceptance.stepsModule);
		const rtStatus = empaquetarSiCambio(ENTRADA_RUNTIME, renderEntradaRuntime(stepsModulo), BUNDLE_RUNTIME, stepsModulo, RUNTIME_SRC, ['--packages=external'], cache);
		if (rtStatus !== 0) return rtStatus;
	}

	const result = spawnSync(
		'bb',
		[
			'--config', sinTilde(config.tools.apsBbEdn),
			'-f', FILTRO,
			'--feature', featurePath,
			'--work-dir', join(acceptance.mutationWorkDir, stem),
			'--generated-dir', acceptance.generatedDir,
			'--runner-worker', `node ${WORKER}`,
			...withDefault('--workers', String(acceptance.mutationWorkers ?? 4)),
			...withDefault('--status-interval', '30s'),
			...withDefault('--timeout', '30m'),
			...rest
		],
		// The worker reads the same config.
		{ stdio: 'inherit', env: { ...process.env, ACCEPTANCE_FEATURE: stem, BDD_PIPELINE_CONFIG: config.archivo } }
	);
	return result.status ?? 1;
}
