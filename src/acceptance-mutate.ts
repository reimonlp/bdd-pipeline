// bdd-pipeline acceptance-mutate <feature> [--level hard|soft|full] [--workers n]
// bdd-pipeline acceptance-mutate <feature> --survivors [--workers n]
// Runs the APS gherkin-mutator on one feature with the persistent runner adapter
// (src/acceptance-runner-worker.ts) and the project's equivalence filter.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esBlood, puenteBlood, renderPuenteDeEquivalenciaBlood } from './acceptance/blood.ts';
import { main as generarEnProceso } from './acceptance/build.ts';
import { renderEntrada } from './acceptance/mutation-equivalence.ts';
import { BUNDLE_RUNTIME, ENTRADA_RUNTIME, renderEntradaRuntime } from './acceptance/mutation-runtime.ts';
import { esPython, renderPuenteDeEquivalencia } from './acceptance/python.ts';
import { cargarConfig, type Config, sinTilde } from './config.ts';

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

type CacheDeBundles = Record<string, EntradaCacheBundle | string>;

function leerCacheBundles(): CacheDeBundles {
	try {
		return JSON.parse(readFileSync(CACHE_BUNDLES, 'utf8')) as CacheDeBundles;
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
	cache: CacheDeBundles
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
function tieneValoresQueMutar(feature: string): boolean {
	let filas = -1;
	for (const linea of feature.split('\n').map((l) => l.trim())) {
		if (/^(Examples|Scenarios):/.test(linea)) filas = 0;
		else if (filas >= 0 && linea.startsWith('|')) {
			if (++filas > 1) return true;
		} else if (filas >= 0 && linea !== '' && !linea.startsWith('#')) filas = -1;
	}
	return false;
}

/** The feature's text without the stamp and manifest the mutator writes in it. */
function hashDeFeature(featurePath: string): string {
	const texto = readFileSync(featurePath, 'utf8')
		.replace(/^[ \t]*# mutation-stamp:.*\n/gm, '')
		.replace(/^[ \t]*# acceptance-mutation-manifest-begin[\s\S]*?^[ \t]*# acceptance-mutation-manifest-end.*\n/gm, '');
	return sha256Texto(texto.trim());
}

/** Why a run ends before it starts: what it says and its exit code. */
interface Corte {
	codigo: number;
	mensaje: string;
}

/** Why `--survivors` cannot run or has nothing to run; undefined when the last pass left survivors for this same feature. */
function sinSobrevivientesQueCorrer(lista: string, featurePath: string, comando: string): Corte | undefined {
	const pasada = `corré ${comando} ${featurePath} --level full`;
	if (!existsSync(lista)) return { codigo: 1, mensaje: `bdd-pipeline: no hay una pasada completa de ${featurePath} que haya guardado sus sobrevivientes: ${pasada}` };
	const { feature_hash, survivors } = JSON.parse(readFileSync(lista, 'utf8')) as { feature_hash: string; survivors: unknown[] };
	if (feature_hash !== hashDeFeature(featurePath)) return { codigo: 1, mensaje: `bdd-pipeline: ${featurePath} cambió desde la última pasada: ${pasada}` };
	if (survivors.length === 0) return { codigo: 0, mensaje: `bdd-pipeline: la última pasada de ${featurePath} no dejó sobrevivientes` };
	return undefined;
}

/** Runs the unmutated feature as one more job of the runner worker: on a red suite every mutant would look killed. */
function suiteEnVerde(featurePath: string, featureJson: string, generatedDir: string, env: NodeJS.ProcessEnv): boolean {
	const job = JSON.stringify({ id: 'base', feature_json: featureJson, generated_dir: generatedDir });
	const r = spawnSync(process.execPath, [WORKER], { input: `${job}\n`, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'inherit'] });
	let respuesta = { outcome: '', output: r.stdout ?? '', error: String(r.error ?? '') };
	try {
		respuesta = JSON.parse(r.stdout) as typeof respuesta;
	} catch {
		// A worker that did not answer is reported with whatever it printed.
	}
	if (respuesta.outcome === 'test_success') return true;
	console.error(`bdd-pipeline: la suite sin mutar de ${featurePath} no está en verde, así que todos los mutantes parecerían muertos:\n${[respuesta.error, respuesta.output].filter(Boolean).join('\n')}`);
	return false;
}

/** What the arguments ask for. */
interface Pedido {
	featurePath: string;
	/** The feature's name, without directory or extension. */
	stem: string;
	soloSobrevivientes: boolean;
	/** The arguments that go to the mutator as they came. */
	resto: string[];
}

const workDirDe = ({ acceptance }: Config, { stem }: Pedido): string => join(acceptance.mutationWorkDir, stem);
/** Where a complete pass leaves its survivors. */
const listaDe = (config: Config, pedido: Pedido): string => join(workDirDe(config, pedido), 'sobrevivientes.json');

/** The first argument that is neither an option nor the value of one. */
function featureDe(args: string[]): string | undefined {
	return args.find((arg) => !arg.startsWith('--') && !['--level', '--workers'].includes(args[args.indexOf(arg) - 1]));
}

function leerPedido(args: string[], { acceptance, commands }: Config): Pedido | Corte {
	const featureArg = featureDe(args);
	if (!featureArg) return { codigo: 2, mensaje: `uso: ${commands.acceptanceMutate} <feature> [--level hard|soft|full | --survivors] [--workers n]` };
	const soloSobrevivientes = args.includes('--survivors');
	if (soloSobrevivientes && args.includes('--level')) {
		return { codigo: 2, mensaje: 'bdd-pipeline: --survivors no se combina con --level: corre siempre los sobrevivientes de la última pasada' };
	}
	const featurePath = featureArg.includes('/') ? featureArg : join(acceptance.featuresDir, featureArg);
	const stem = basename(featurePath).replace(/\.feature$/, '');
	return { featurePath, stem, soloSobrevivientes, resto: args.filter((arg) => arg !== featureArg && arg !== '--survivors') };
}

/** Why there is nothing to mutate in what was asked; undefined when there is. */
function nadaQueMutar(config: Config, pedido: Pedido): Corte | undefined {
	const { featurePath, soloSobrevivientes } = pedido;
	if (existsSync(featurePath) && !tieneValoresQueMutar(readFileSync(featurePath, 'utf8'))) {
		return {
			codigo: 1,
			mensaje: `bdd-pipeline: ${featurePath} no tiene valores que mutar: la mutación del Gherkin solo cambia las celdas de las tablas Examples. Escribí los valores de sus escenarios en un Scenario Outline con Examples.`
		};
	}
	const lista = listaDe(config, pedido);
	return soloSobrevivientes ? sinSobrevivientesQueCorrer(lista, featurePath, config.commands.acceptanceMutate) : undefined;
}

/** Runs the project's generate command, without starting a process when it is bdd-pipeline's own; its exit code. */
function generarTests([comando, ...args]: string[]): number {
	if (comando === 'bdd-pipeline' && args.length === 1 && args[0] === 'generate') return generarEnProceso();
	return spawnSync(comando, args, { stdio: 'inherit' }).status ?? 1;
}

/**
 * The filter is bdd-pipeline's shim bound to the project's equivalence module (TypeScript that may import without
 * extensions): bundles both once. A Python or Blood module gets a bridge instead. The bundle path is the seam
 * mutation-filter.clj reads.
 */
function empaquetarFiltro({ equivalenceModule, generatedDir }: Config['acceptance'], cache: CacheDeBundles): number {
	const modulo = resolve(equivalenceModule);
	if (esPython(modulo)) writeFileSync(BUNDLE_EQ, renderPuenteDeEquivalencia(modulo));
	else if (!esBlood(modulo)) return empaquetarSiCambio(ENTRADA, renderEntrada(modulo), BUNDLE_EQ, modulo, SHIM_EQ, [], cache);
	else if (!existsSync(modulo)) return cortar({ codigo: 1, mensaje: `bdd-pipeline: no encontré el módulo de equivalencias ${equivalenceModule} (acceptance.equivalenceModule): definí is_equivalent(feature, candidate) -> bool en él` });
	else writeFileSync(BUNDLE_EQ, renderPuenteDeEquivalenciaBlood(generatedDir, equivalenceModule));
	return 0;
}

/** Bundled so the project's TypeScript (imports without extensions) loads in plain Node; its packages stay external. */
function empaquetarPasos(stepsModule: string, cache: CacheDeBundles): number {
	const modulo = resolve(stepsModule);
	return empaquetarSiCambio(ENTRADA_RUNTIME, renderEntradaRuntime(modulo), BUNDLE_RUNTIME, modulo, RUNTIME_SRC, ['--packages=external'], cache);
}

/** Bundles what the mutator loads: the filter, and the steps when the mutants run in-process. */
function empaquetar(acceptance: Config['acceptance']): number {
	const { stepsModule, mutationRunner } = acceptance;
	mkdirSync('tmp', { recursive: true });
	const cache = leerCacheBundles();
	const codigo = empaquetarFiltro(acceptance, cache);
	return codigo === 0 && mutationRunner === 'in-process' ? empaquetarPasos(stepsModule, cache) : codigo;
}

/** The environment of the mutator, which its runner workers inherit; undefined when `--survivors` finds the unmutated suite red. */
function entornoDelMutador(config: Config, pedido: Pedido): NodeJS.ProcessEnv | undefined {
	const { archivo, acceptance } = config;
	const { featurePath, stem, soloSobrevivientes, resto } = pedido;
	const lista = listaDe(config, pedido);
	// The worker reads the same config.
	const comun: NodeJS.ProcessEnv = { ...process.env, ACCEPTANCE_FEATURE: stem, BDD_PIPELINE_CONFIG: archivo };
	const env: NodeJS.ProcessEnv = { ...comun, BDD_PIPELINE_SURVIVORS: lista };
	const workers = resto.includes('--workers') ? Number(resto[resto.indexOf('--workers') + 1]) : workersPorDefecto(acceptance);
	// Side by side, each runner worker works in its own copy of the project.
	if (workers > 1) env.BDD_PIPELINE_AISLAR = '1';
	if (soloSobrevivientes) {
		// The last pass left the unmutated IR of this same feature in its work-dir.
		if (!suiteEnVerde(featurePath, join(workDirDe(config, pedido), 'base', 'feature.json'), acceptance.generatedDir, comun)) return undefined;
		return { ...env, BDD_PIPELINE_ONLY_SURVIVORS: '1' };
	}
	// A pass that does not finish leaves no list, instead of an older one.
	rmSync(lista, { force: true });
	return existsSync(featurePath) ? { ...env, BDD_PIPELINE_FEATURE_HASH: hashDeFeature(featurePath) } : env;
}

const workersPorDefecto = (acceptance: Config['acceptance']): number => acceptance.mutationWorkers ?? 4;

function argumentosDelMutador(config: Config, pedido: Pedido): string[] {
	const { tools, acceptance } = config;
	const { featurePath, soloSobrevivientes, resto } = pedido;
	const porDefecto = (opcion: string, valor: string) => (resto.includes(opcion) ? [] : [opcion, valor]);
	return [
		'--config', sinTilde(tools.apsBbEdn),
		'-f', FILTRO,
		'--feature', featurePath,
		'--work-dir', workDirDe(config, pedido),
		'--generated-dir', acceptance.generatedDir,
		'--runner-worker', `node ${WORKER}`,
		...porDefecto('--workers', String(workersPorDefecto(acceptance))),
		...porDefecto('--status-interval', '30s'),
		...porDefecto('--timeout', '30m'),
		// The manifest must not skip a survivor.
		...(soloSobrevivientes ? ['--level', 'full'] : []),
		...resto
	];
}

function cortar({ codigo, mensaje }: Corte): number {
	console.error(mensaje);
	return codigo;
}

export function main(args: string[]): number {
	const config = cargarConfig();
	const { acceptance, commands } = config;
	const pedido = leerPedido(args, config);
	if ('codigo' in pedido) return cortar(pedido);
	const corte = nadaQueMutar(config, pedido);
	if (corte) return cortar(corte);

	const codigo = generarTests(acceptance.generateCommand) || empaquetar(acceptance);
	if (codigo !== 0) return codigo;
	const env = entornoDelMutador(config, pedido);
	if (!env) return 1;
	const { status } = spawnSync('bb', argumentosDelMutador(config, pedido), { stdio: 'inherit', env });
	// The filter removes the Blood bridge it writes; a filter the mutator killed half-way could not.
	if (esBlood(acceptance.equivalenceModule)) rmSync(puenteBlood(acceptance.generatedDir), { force: true });
	if (pedido.soloSobrevivientes) {
		console.error(`bdd-pipeline: --survivors no registra nada como verificado; para cerrar, corré ${commands.acceptanceMutate} ${pedido.featurePath} --level full`);
	}
	return status ?? 1;
}
