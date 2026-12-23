// bdd-pipeline gate <rol> — the deterministic gate of each pipeline role.
//
// Runs, in the current directory (the role's worktree), exactly what the role
// has to leave green, and exits 0 if everything passes or 1 with the first
// failing step and the tail of its output. The SubagentStop hook
// (bdd-pipeline hook) and the orchestrator call it; roles may run it before
// reporting. Features listed in the pending file (specified, not implemented
// yet) do not count for acceptance. If the gate already passed on this commit
// with this engine and this config, it does not repeat the steps
// (<tmp>/gate-verde-<rol>; deleting that file forces a run). It logs its steps
// in <tmp>/progreso.log, and each execution that took the lock (start, end,
// outcome, time of each step) in <tmp>/tiempos.jsonl for `eta`'s split. Every
// project fact comes from bdd-pipeline.config.json.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, type Chequeo, type Config, type DefinicionDePaso, expandir, type PasoDeComando, type PasoPorArchivo, type PasoPorFeatureDelPaquete, publicarDatos } from './config.ts';
import { CODIGO_OCUPADO, CODIGO_SIN_TIEMPO, plazo, sinTiempo, tomarBloqueo } from './bloqueo.ts';
import { guardarSnapshot, ofensoresDeCrap } from './crap.ts';
import { liberarPuertos, type Servidor, servidoresDeComando } from './puertos.ts';
import { lineaDeGherkin, MARCADORES, seccionDe, tieneLineaDeSuperficie } from './marcadores.ts';
import { contarLineasDeNumstat, evaluarSalto, MARCA_DE_SALTO, superficieDelPaquete } from './salto.ts';
import { NOMBRE_DE_PLACEHOLDER } from './acceptance/dispatch.ts';
import { anotarEvento, avisoDeLentitud, type EjecucionDeGate, leerMediciones } from './eta.ts';

interface Paso {
	nombre: string;
	/** The step's name in `gate.steps`, under which its time is recorded. */
	clave?: string;
	comando: string;
	/** What an exit 0 does not guarantee: returns the problem, if any. */
	verificar?: (salida: string) => string | undefined;
	/** Per-file and per-feature steps: the fingerprint under which a pass of this step is recorded and reused. */
	reuso?: string;
	/** Batched perChangedFile steps: per-file fingerprints recorded individually once the batch passes. */
	reusosPorArchivo?: { nombre: string; huella: string }[];
	/** Command steps with `inputs`: fingerprint of the step's inputs, shared across roles in this worktree. */
	reusoComun?: string;
	/** The step starts servers: their ports are checked before it runs. */
	servidores?: Servidor[];
	/** A crapper step: on failure, the worst functions come from a second run on the existing coverage. */
	crap?: boolean;
	/** Why the step does not run: a test list it uses came out empty, and an empty list would make the runner run everything. */
	omitido?: string;
}

let config: Config;

interface CacheDeCorrida {
	headSha?: string;
	baseSha?: string | null;
	ultimoMensaje?: string;
	cambiados?: string[];
	cambiadosSinCubrir?: string[];
	cambiadosDelCommit?: string[];
	huellaDelMotor?: string;
	secciones: Map<string, Map<string, string>>;
	pasados: Map<string, Record<string, string>>;
	pasadosComunes?: Record<string, string>;
	lsTreeTop?: Map<string, string>;
	lsTreeExtra: Map<string, string>;
}

function nuevaCache(): CacheDeCorrida {
	return { secciones: new Map(), pasados: new Map(), lsTreeExtra: new Map() };
}

let cache: CacheDeCorrida = nuevaCache();

/** For the commands that reuse the gate's view of the feature (`bdd-pipeline skip`). */
export function usar(c: Config): void {
	config = c;
	cache = nuevaCache();
}

const tmp = (archivo: string) => join(config.paths.tmp, archivo);
/** The package of the feature in progress: the orchestrator writes its path here when the feature starts. */
const paqueteActualRuta = () => tmp('paquete-actual');
/** The package and the commit where its implementation started: written by `bdd-pipeline next`. */
const baseDeFeatureRuta = () => tmp('base-de-feature');

interface Resultado {
	ok: boolean;
	salida: string;
	codigo: number | null;
}

function correr(comando: string): Resultado {
	const r = spawnSync('bash', ['-c', comando], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
	return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`, codigo: r.status };
}

function git(...args: string[]): Resultado {
	const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
	return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`, codigo: r.status };
}

function gitLineas(...args: string[]): string[] {
	return git(...args).salida.split('\n').filter((l) => l.trim() !== '');
}

function headSha(): string {
	return (cache.headSha ??= git('rev-parse', 'HEAD').salida.trim());
}

function ultimoMensajeCommit(): string {
	return (cache.ultimoMensaje ??= git('log', '-1', '--format=%B').salida);
}

/** A rework moves the integration branch mid-chain: the merge-base only applies when there is no base recorded for the current package. */
function resolverBaseSha(): string | undefined {
	if (cache.baseSha !== undefined) return cache.baseSha ?? undefined;
	if (existsSync(baseDeFeatureRuta()) && existsSync(paqueteActualRuta())) {
		const [paquete, sha] = readFileSync(baseDeFeatureRuta(), 'utf8').split('\n');
		if (sha && paquete === readFileSync(paqueteActualRuta(), 'utf8').trim()) {
			const ver = git('rev-parse', '--verify', '--quiet', `${sha}^{commit}`);
			const resuelto = ver.ok && ver.salida.trim() !== '' ? ver.salida.trim() : sha;
			cache.baseSha = resuelto;
			return resuelto;
		}
	}
	const mb = git('merge-base', config.branches.integration, 'HEAD');
	cache.baseSha = mb.ok && mb.salida.trim() !== '' ? mb.salida.trim() : null;
	return cache.baseSha ?? undefined;
}

function baseDeLaFeature(): string {
	return resolverBaseSha() ?? `$(git merge-base ${config.branches.integration} HEAD)`;
}

/** The feature base as a commit id, for commands that run outside the gate (`mutate`); undefined when git cannot tell it. */
export function commitBaseDeLaFeature(): string | undefined {
	const sha = resolverBaseSha();
	if (!sha) return undefined;
	const r = git('rev-parse', '--verify', '--quiet', `${sha}^{commit}`);
	return r.ok && r.salida.trim() !== '' ? r.salida.trim() : undefined;
}

/** Files changed since the feature started. */
export function cambiados(): string[] {
	if (cache.cambiados) return cache.cambiados;
	const base = resolverBaseSha();
	return (cache.cambiados = base ? gitLineas('diff', '--name-only', base, 'HEAD') : []);
}

/** Total added + deleted lines since the feature started. */
export function lineasCambiadas(): number {
	const base = resolverBaseSha();
	return base ? contarLineasDeNumstat(git('diff', '--numstat', base, 'HEAD').salida) : 0;
}

/** Files the commit under gate changed. */
function cambiadosDelCommit(): string[] {
	return (cache.cambiadosDelCommit ??= gitLineas('diff', '--name-only', 'HEAD~1', 'HEAD'));
}

function pendientes(): Set<string> {
	if (!existsSync(config.paths.pending)) return new Set();
	return new Set(readFileSync(config.paths.pending, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#')));
}

const stemDeFeature = (archivo: string) => archivo.replace(/\.feature$/, '');

/** The generated tests of these feature files (names inside featuresDir), without the pending ones. */
function generadosDe(features: string[]): string[] {
	const fuera = pendientes();
	const { generatedDir, generatedSuffix } = config.acceptance;
	return features.filter((f) => !fuera.has(stemDeFeature(f))).map((f) => join(generatedDir, `${stemDeFeature(f)}${generatedSuffix}`));
}

/** The generated tests of the implemented features (without the pending ones). */
function generadosImplementados(): string[] {
	return generadosDe(readdirSync(config.acceptance.featuresDir).filter((f) => f.endsWith('.feature')));
}

/**
 * The generated tests of the current package's features plus any feature changed since the feature base (without the
 * pending ones): what a role's gate has to run; the features of earlier packages wait for the full run.
 */
function generadosDelPaquete(): string[] {
	const featuresDir = `${config.acceptance.featuresDir}/`;
	const paquete = paqueteActual();
	const delPaquete = paquete ? artefactos(paquete).map(({ feature }) => feature) : [];
	const cambiadas = cambiados().filter((f) => f.startsWith(featuresDir) && f.endsWith('.feature') && existsSync(f));
	return generadosDe([...new Set([...delPaquete, ...cambiadas])].map((f) => f.slice(featuresDir.length)));
}

/** The values a step template can use: tools.*, the config vars, the implemented tests, package tests and changed files (computed only when used). */
function valores(extra: Record<string, string> = {}) {
	let implementados: string | undefined;
	let delPaquete: string | undefined;
	let archivosCambiados: string | undefined;
	return {
		...extra,
		tools: config.tools,
		vars: config.gate.vars,
		featureBase: baseDeLaFeature,
		implementedTests: () => (implementados ??= generadosImplementados().join(' ')),
		packageTests: () => (delPaquete ??= generadosDelPaquete().join(' ')),
		changedFiles: () => (archivosCambiados ??= cambiados().filter((f) => existsSync(f)).join(' '))
	};
}

const LISTAS_DE_TESTS = ['implementedTests', 'packageTests'] as const;

/**
 * The step's command, or why it is skipped: a test list written in the step's own command is its only filter, and a
 * runner given an empty list runs every test, pending ones included. A var that uses a list keeps its other filters.
 */
function comandoDelPaso(plantilla: string, extra: Record<string, string> = {}): { comando: string; omitido?: string } {
	const valoresDelPaso = valores(extra);
	const vacias = LISTAS_DE_TESTS.filter((lista) => new RegExp(`\\{\\{\\s*${lista}\\s*\\}\\}`).test(plantilla) && valoresDelPaso[lista]() === '');
	let omitido = vacias.length > 0 ? `${vacias.map((v) => `{{${v}}}`).join(', ')} no tiene tests` : undefined;
	if (!omitido && /\{\{\s*changedFiles\s*\}\}/.test(plantilla) && valoresDelPaso.changedFiles() === '') {
		omitido = '{{changedFiles}} no tiene archivos';
	}
	return { comando: expandir(plantilla, valoresDelPaso), omitido };
}

/** Without coverage the mutator marks everything as uncovered and exits 0: a file with sites and no mutant run was not measured. */
function sinMutantesMedidos(salida: string): string | undefined {
	// A file with no mutation sites (types and constants only) has nothing to measure; the command prints the scan line instead of a table.
	if (/^Scan: 0 mutation sites/m.test(salida)) return undefined;
	const total = /^Total\s+(\d+)\s+(\d+)\s+\d+\s+(\d+)/m.exec(salida);
	if (!total) return 'el mutator no escribió su tabla de resultados';
	const [killed, survived, sitios] = total.slice(1).map(Number);
	return sitios > 0 && killed + survived === 0 ? `ningún mutante medido de ${sitios} sitios: revisá la cobertura` : undefined;
}

/**
 * A feature whose mutation manifest is committed and current has nothing left to mutate. If the run still executed
 * mutations, the role never ran it or did not commit the feature: the gate would redo the whole mutation on every run.
 */
function quedabaPorMutar(salida: string): string | undefined {
	const total = /^total=(\d+)\b/m.exec(salida);
	if (!total) return 'la mutación no escribió su resumen (total=…)';
	return Number(total[1]) > 0 ? `quedaban ${total[1]} mutaciones sin registrar: el manifest del feature no está commiteado o quedó viejo. Corré la mutación y commiteá el .feature` : undefined;
}

const VERIFICACIONES = { mutantsMeasured: sinMutantesMedidos, nothingLeftToMutate: quedabaPorMutar };

/** Each spec belongs to one project and a project without specs is skipped: a spec without tests would make none fail. */
function specsSinCorrer(specs: string[]): (salida: string) => string | undefined {
	return (salida) => {
		const corridos = salida.split('\n').filter((l) => l.includes('✓'));
		const faltan = specs.filter((s) => !corridos.some((l) => l.includes(s)));
		return faltan.length > 0 ? `no corrió ningún test: ${faltan.join(', ')}` : undefined;
	};
}

function suitePlaywright(definicion: { match: string; wrapper?: string; projects: string[] }): Paso[] {
	const patron = new RegExp(definicion.match);
	const specs = cambiados().filter((f) => patron.test(f) && existsSync(f));
	if (specs.length === 0) return [];
	// Filtering a project with dependencies without --no-deps also runs its dependency. The && order keeps the projects in config order.
	const lista = specs.join(' ');
	// A project without any of these specs does not start its webServer nor its build. A spec that does not load also says «No tests found»,
	// together with its error: it is skipped only if that is the only error; otherwise it runs anyway so the error shows.
	const soloSinSpecs = `awk '/Error/ && !/^Error: No tests found/ { otro = 1 } /^Error: No tests found/ { vacio = 1 } END { exit !(vacio && !otro) }'`;
	const enProyecto = (proyecto: string) => `{ npx playwright test --list ${proyecto} ${lista} 2>&1 | ${soloSinSpecs} || npx playwright test ${proyecto} ${lista}; }`;
	const proyectos = definicion.projects.map(enProyecto).join(' && ');
	const comando = definicion.wrapper ? `${definicion.wrapper} "${proyectos}"` : proyectos;
	return [{ nombre: `playwright ${lista}`, comando, verificar: specsSinCorrer(specs), servidores: servidoresDelPaso(comando) }];
}

/** The servers a step needs: the ones the config declares and the ones its own command names (`preview … --port N`). */
function servidoresDelPaso(comando: string): Servidor[] {
	const declarados = config.gate.servers ?? [];
	return [...declarados, ...servidoresDeComando(comando).filter((s) => !declarados.some((d) => d.port === s.port))];
}

/** One run of a per-file step, fingerprinted so an unchanged file that already passed is not repeated. */
function pasoDeArchivo(definicion: PasoPorArchivo | PasoPorFeatureDelPaquete, file: string): Paso {
	const { comando, omitido } = comandoDelPaso(definicion.command, { file });
	return {
		nombre: expandir(definicion.name, valores({ file })),
		comando,
		omitido,
		verificar: definicion.check ? VERIFICACIONES[definicion.check] : undefined,
		reuso: existsSync(file) ? huellaDeArchivo(comando, file, definicion.inputs) : undefined
	};
}

function pasoDeComando(nombre: string, definicion: PasoDeComando): Paso {
	const { comando, omitido } = comandoDelPaso(definicion.command);
	return {
		nombre,
		comando,
		omitido,
		reusoComun: !omitido && definicion.inputs ? huellaDeInputs(comando, definicion.inputs) : undefined,
		servidores: definicion.startsServer ? servidoresDelPaso(comando) : undefined,
		crap: definicion.diagnose === 'crap'
	};
}

/** The changed files a perChangedFile step runs on. */
function archivosDelPaso({ match, exclude, skipPending }: PasoPorArchivo): string[] {
	const patron = new RegExp(match);
	const excluido = exclude ? new RegExp(exclude) : undefined;
	const fuera = skipPending ? pendientes() : new Set<string>();
	const featuresDir = `${config.acceptance.featuresDir}/`;
	const pendiente = (f: string) => f.startsWith(featuresDir) && fuera.has(stemDeFeature(f.slice(featuresDir.length)));
	return cambiados().filter((f) => patron.test(f) && !excluido?.test(f) && !pendiente(f) && existsSync(f));
}

/** The files that already passed, each as a step of its own to say so, and one step that runs all the others. */
function pasosEnTanda(rol: string, definicion: PasoPorArchivo, archivos: string[]): Paso[] {
	const registrados = pasados(rol);
	const items = archivos.map((file) => ({
		file,
		nombre: expandir(definicion.name, valores({ file, files: file })),
		huella: huellaDeArchivo(definicion.command, file, definicion.inputs)
	}));
	const yaPaso = ({ nombre, huella }: { nombre: string; huella: string }) => registrados[nombre] === huella;
	const reutilizados = items.filter(yaPaso).map(({ nombre, huella }): Paso => ({ nombre, comando: '', reuso: huella }));
	const porCorrer = items.filter((item) => !yaPaso(item));
	if (porCorrer.length === 0) return reutilizados;
	const lista = porCorrer.map((p) => p.file).join(' ');
	const { comando, omitido } = comandoDelPaso(definicion.command, { files: lista, file: lista });
	const tanda: Paso = {
		nombre: expandir(definicion.name, valores({ files: lista, file: lista })),
		comando,
		omitido,
		verificar: definicion.check ? VERIFICACIONES[definicion.check] : undefined,
		reusosPorArchivo: porCorrer.map(({ nombre, huella }) => ({ nombre, huella }))
	};
	return [...reutilizados, tanda];
}

function pasosDe(rol: string, nombre: string, definicion: DefinicionDePaso, paquete: string | undefined): Paso[] {
	switch (definicion.kind) {
		case undefined:
		case 'command':
			return [pasoDeComando(nombre, definicion)];
		case 'perChangedFile': {
			const archivos = archivosDelPaso(definicion);
			return definicion.batch ? pasosEnTanda(rol, definicion, archivos) : archivos.map((file) => pasoDeArchivo(definicion, file));
		}
		case 'perPackageFeature':
			return paquete ? artefactos(paquete).map(({ feature: file }) => pasoDeArchivo(definicion, file)) : [];
		case 'playwright':
			return suitePlaywright(definicion);
	}
}

const cubiertoRuta = () => tmp('gate-cubierto');

/** The feature recorded with the last covered HEAD: the current package path, or empty without one. */
const featureAnotada = () => (existsSync(paqueteActualRuta()) ? readFileSync(paqueteActualRuta(), 'utf8').trim() : '');

/**
 * Files no green gate of this feature has covered yet: changed since the HEAD the last green gate passed on (when it
 * is still an ancestor), else since the feature base. With roles committing in parallel, the last commit alone could
 * leave another role's commit without its `when` step.
 */
function cambiadosSinCubrir(): string[] {
	if (cache.cambiadosSinCubrir) return cache.cambiadosSinCubrir;
	if (existsSync(cubiertoRuta())) {
		const [feature, sha] = readFileSync(cubiertoRuta(), 'utf8').split('\n');
		if (sha && feature === featureAnotada() && git('merge-base', '--is-ancestor', sha, 'HEAD').ok) {
			return (cache.cambiadosSinCubrir = gitLineas('diff', '--name-only', sha, 'HEAD'));
		}
	}
	return (cache.cambiadosSinCubrir = cambiados());
}

/** A green gate covers every commit up to HEAD. */
function anotarCubierto(): void {
	if (existsSync(config.paths.tmp)) writeFileSync(cubiertoRuta(), `${featureAnotada()}\n${headSha()}\n`);
}

/** A path ending in / matches by directory prefix; any other matches the exact file. */
function tocaAlgunaRuta(rutas: string[]): boolean {
	return cambiadosSinCubrir().some((f) => rutas.some((r) => (r.endsWith('/') ? f.startsWith(r) : f === r)));
}

function expandirPaso(rol: string, nombre: string, paquete: string | undefined): Paso[] {
	const definicion = config.gate.steps[nombre];
	if (!definicion) throw new Error(`bdd-pipeline: el rol ${rol} usa el paso ${nombre}, que no está en gate.steps`);
	if (definicion.when && !tocaAlgunaRuta(definicion.when.paths)) {
		anotar(rol, `paso ${nombre} omitido: el commit no toca ${definicion.when.paths.join(', ')}`);
		return [];
	}
	return pasosDe(rol, nombre, definicion, paquete).map((paso) => ({ ...paso, clave: nombre }));
}

const MAX_PARALELOS_POR_ARCHIVO = 3;

/** The groups of a step named on its own: each of its runs alone or, when the step declares `parallel: true`, a few at a time. */
function gruposDelPaso(rol: string, nombre: string, paquete: string | undefined): Paso[][] {
	const pasos = expandirPaso(rol, nombre, paquete);
	const definicion = config.gate.steps[nombre];
	const juntos = (definicion.kind === 'perChangedFile' || definicion.kind === 'perPackageFeature') && definicion.parallel ? MAX_PARALELOS_POR_ARCHIVO : 1;
	const grupos: Paso[][] = [];
	for (let i = 0; i < pasos.length; i += juntos) grupos.push(pasos.slice(i, i + juntos));
	return grupos;
}

/** The steps that have to pass for the role to be skipped, when the commit under gate skips it. */
function extrasDelSalto(rol: string): string[] {
	const extras = config.roles.skippable?.[rol]?.whenStepsPass ?? [];
	return extras.length > 0 && ultimoMensajeCommit().split('\n').includes(MARCA_DE_SALTO) ? extras : [];
}

/** Step groups in order: a string entry runs sequentially unless the step declares `parallel: true`; an array entry runs concurrently. */
function gruposDePasos(rol: string): Paso[][] {
	const paquete = paqueteActual();
	const configurados = config.gate.roles[rol].steps;
	const yaEnGate = new Set(configurados.flatMap((entrada) => entrada));
	const extras = extrasDelSalto(rol).filter((nombre) => !yaEnGate.has(nombre));
	return [...extras, ...configurados].flatMap((entrada) => {
		if (!Array.isArray(entrada)) return gruposDelPaso(rol, entrada, paquete);
		const juntos = entrada.flatMap((nombre) => expandirPaso(rol, nombre, paquete));
		return juntos.length > 0 ? [juntos] : [];
	});
}

export function paqueteActual(): string | undefined {
	if (!existsSync(paqueteActualRuta())) return undefined;
	const ruta = readFileSync(paqueteActualRuta(), 'utf8').trim();
	return existsSync(ruta) ? ruta : undefined;
}

/** The `## …` sections of the package, by title. */
function secciones(paquete: string): Map<string, string> {
	let mapa = cache.secciones.get(paquete);
	if (!mapa) {
		const partes = readFileSync(paquete, 'utf8').split(/^## /m).slice(1);
		mapa = new Map(partes.map((p) => [p.slice(0, p.indexOf('\n')).trim(), p]));
		cache.secciones.set(paquete, mapa);
	}
	return mapa;
}

/** The features listed in `## Artefactos` (Gherkin line), with the S# each one covers. */
function artefactos(paquete: string): { feature: string; specs: string[] }[] {
	const seccion = seccionDe(secciones(paquete), MARCADORES.artefactos);
	const linea = (seccion === undefined ? undefined : lineaDeGherkin(seccion)) ?? '';
	const dir = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return [...linea.matchAll(new RegExp(`\`(${dir}\\/[^\`]+\\.feature)\`\\s*\\(([^)]*)\\)`, 'g'))].map((m) => ({ feature: m[1], specs: m[2].match(/S\d+/g) ?? [] }));
}

type Verificacion = (paquete: string) => string | undefined;

const normalizar = (texto: string) => texto.replace(/\s+/g, ' ');

/** Each `S#` in `## Specs` quotes a rule of the spec verbatim. */
const specsTextuales: Verificacion = (paquete) => {
	const specs = seccionDe(secciones(paquete), MARCADORES.specs) ?? '';
	const citas = [...specs.matchAll(/\*\*(S\d+)\*\*[^«]*«([\s\S]*?)»/g)];
	if (citas.length === 0) return '## Specs no tiene ningún S# con su cita «…»';
	const vacias = citas.filter(([, , cita]) => normalizar(cita).trim() === '').map(([, s]) => s);
	if (vacias.length > 0) return `la cita «» de ${vacias.join(', ')} está vacía en ${paquete}: citá la regla textual de ${config.paths.spec}`;
	const spec = normalizar(readFileSync(config.paths.spec, 'utf8'));
	const fuera = citas.filter(([, , cita]) => !spec.includes(normalizar(cita))).map(([, s]) => s);
	return fuera.length > 0 ? `estas citas no están textuales en ${config.paths.spec}: ${fuera.join(', ')}` : undefined;
};

const conLog: Verificacion = (paquete) => (/^- L1 /m.test(seccionDe(secciones(paquete), MARCADORES.log) ?? '') ? undefined : '## Log no tiene L1 con el pedido del usuario');

/** The first Examples column of the feature that the runtime cannot replace as `<column>` in a step. */
function columnaSinPlaceholder(feature: string): string | undefined {
	const lineas = readFileSync(feature, 'utf8').split('\n').map((l) => l.trim());
	const nombre = new RegExp(`^${NOMBRE_DE_PLACEHOLDER}$`);
	for (const [i, linea] of lineas.entries()) {
		if (!/^(Examples|Scenarios|Ejemplos|Escenarios):/.test(linea)) continue;
		// The table's first row, after any description lines, unless another block starts first.
		const cabecera = lineas.slice(i + 1).find((l) => l.startsWith('|') || /^(@|[\p{L} ]+:)/u.test(l));
		if (!cabecera?.startsWith('|')) continue;
		const mala = cabecera.split('|').slice(1, -1).map((c) => c.trim()).find((c) => !nombre.test(c));
		if (mala !== undefined) {
			const sugerida = mala.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
			return `${feature}: la columna «${mala}» de Examples no se reemplaza en los pasos: el runtime solo reemplaza <${NOMBRE_DE_PLACEHOLDER}> (usá «${sugerida}»)`;
		}
	}
	return undefined;
}

/** Each S# is covered by some feature, each feature exists, has replaceable Examples columns and is pending, and each implementation role with a surface has it. */
const gherkinCompleto: Verificacion = (paquete) => {
	const specs = [...(seccionDe(secciones(paquete), MARCADORES.specs) ?? '').matchAll(/\*\*(S\d+)\*\*/g)].map((m) => m[1]);
	const lista = artefactos(paquete);
	if (lista.length === 0) return `## Artefactos no lista features con sus S# («\`${config.acceptance.featuresDir}/x.feature\` (S1, S2)»)`;
	const cubiertos = new Set(lista.flatMap((a) => a.specs));
	const sinCubrir = specs.filter((s) => !cubiertos.has(s));
	if (sinCubrir.length > 0) return `estos S# no los cubre ningún feature en ## Artefactos: ${sinCubrir.join(', ')}`;
	const faltan = lista.filter((a) => !existsSync(a.feature)).map((a) => a.feature);
	if (faltan.length > 0) return `estos features no existen: ${faltan.join(', ')}`;
	const columna = lista.map((a) => columnaSinPlaceholder(a.feature)).find((e) => e !== undefined);
	if (columna) return columna;
	const fuera = pendientes();
	const sinPendiente = lista.map((a) => stemDeFeature(a.feature.slice(`${config.acceptance.featuresDir}/`.length))).filter((f) => !fuera.has(f));
	if (sinPendiente.length > 0) return `agregá a ${config.paths.pending}: ${sinPendiente.join(', ')}`;
	const sinSuperficie = config.roles.withSurface.filter((r) => !tieneLineaDeSuperficie(secciones(paquete).get(r) ?? ''));
	return sinSuperficie.length > 0 ? `faltan las secciones con **${MARCADORES.puedeEditar.es}** de: ${sinSuperficie.join(', ')}` : undefined;
};

/** Each S# must be mapped to at least one test in the package (e.g. `- S1: ...` or `- @s1: ...`). */
const trazabilidadCompleta: Verificacion = (paquete) => {
	const specs = [...(seccionDe(secciones(paquete), MARCADORES.specs) ?? '').matchAll(/\*\*(S\d+)\*\*/g)].map((m) => m[1]);
	if (specs.length === 0) return undefined;
	const texto = readFileSync(paquete, 'utf8');
	const mapeados = new Set([...texto.matchAll(/-\s*@?(S\d+)\s*:\s*`?([^\n`]+)`?/gi)].map((m) => m[1].toUpperCase()));
	const faltantes = specs.filter((s) => !mapeados.has(s.toUpperCase()));
	return faltantes.length > 0 ? `faltan escenarios por mapear a tests en trazabilidad: ${faltantes.join(', ')}` : undefined;
};

const VERIFICACIONES_DEL_PAQUETE: Record<Chequeo, Verificacion> = {
	log: conLog,
	specsQuoted: specsTextuales,
	gherkinComplete: gherkinCompleto,
	traceability: trazabilidadCompleta
};

/** A skip commit carries no changes and the role's skip rule holds: nobody worked, so there is no author trailer to ask for. */
function saltoInvalido(rol: string): string | undefined {
	if (cambiadosDelCommit().length > 0) return 'el commit dice Skipped-By pero trae cambios';
	const paquete = paqueteActual();
	const salto = evaluarSalto(config, rol, paquete ? readFileSync(paquete, 'utf8') : undefined, cambiados(), lineasCambiadas());
	return salto.saltear ? undefined : `el commit dice Skipped-By pero el rol no se puede saltear: ${salto.motivo}`;
}

/** The commit a role's green stamp (`<tmp>/gate-verde-<rol>`) was written for; undefined without a stamp or for a stamp that names none. */
export function commitDelSelloVerde(tmpDir: string, rol: string): string | undefined {
	const ruta = join(tmpDir, `gate-verde-${rol}`);
	if (!existsSync(ruta)) return undefined;
	return readFileSync(ruta, 'utf8').split('\n')[1]?.trim() || undefined;
}

/** A role's red record (`<tmp>/gate-rojo-<rol>`): the commit it failed on, the failing step and its message; undefined when there is none or it names no commit. */
export function registroRojo(tmpDir: string, rol: string): { commit: string; paso: string; mensaje: string } | undefined {
	const ruta = join(tmpDir, `gate-rojo-${rol}`);
	if (!existsSync(ruta)) return undefined;
	try {
		const anotado = JSON.parse(readFileSync(ruta, 'utf8')) as { commit?: unknown; paso?: unknown; falla?: unknown };
		if (typeof anotado.commit !== 'string' || typeof anotado.paso !== 'string') return undefined;
		return { commit: anotado.commit, paso: anotado.paso, mensaje: typeof anotado.falla === 'string' ? anotado.falla : '' };
	} catch {
		return undefined;
	}
}

/** The failure a step gave on this same fingerprint (commit, engine, config, package, base), if one did. */
function fallaDelCommit(ruta: string, actual: string): string | undefined {
	if (!existsSync(ruta)) return undefined;
	try {
		const anotada = JSON.parse(readFileSync(ruta, 'utf8')) as { huella?: unknown; falla?: unknown };
		return anotada.huella === actual && typeof anotada.falla === 'string' ? anotada.falla : undefined;
	} catch {
		return undefined;
	}
}

/** The role left its work committed: clean tree and the last commit signed by the role. */
function commitDelRol(rol: string): string | undefined {
	if (git('status', '--porcelain').salida.trim() !== '') return 'hay cambios sin commitear';
	const mensaje = ultimoMensajeCommit();
	if (!mensaje.includes(`By ${rol}.`)) return `el último commit no dice "By ${rol}."`;
	if (mensaje.split('\n').includes(MARCA_DE_SALTO)) return saltoInvalido(rol);
	if (!new RegExp(config.gate.trailer, 'm').test(mensaje)) return 'el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)';
	return undefined;
}

/** The backticked paths of the role section's «Puede editar» line; a path ending in / is a directory. */
function superficie(rol: string): string[] | undefined {
	const paquete = paqueteActual();
	if (!paquete) return undefined;
	const fija = config.roles.fixedSurfaces[rol];
	if (fija) return [...fija, paquete];
	return superficieDelPaquete(readFileSync(paquete, 'utf8'), rol);
}

function permitido(archivo: string, rutas: string[]): boolean {
	return rutas.some((r) => (r.endsWith('/') ? archivo.startsWith(r) : new RegExp(`^${r.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`).test(archivo)));
}

/**
 * The role's commit touches only what its package section allows, plus the manifests the tools write and
 * the pending file: whichever role makes a feature pass takes it out (the gate only measures, it never commits).
 */
function fueraDeSuperficie(rol: string): string | undefined {
	if (!config.roles.withSurface.includes(rol) && !config.roles.fixedSurfaces[rol]) return undefined;
	const propias = superficie(rol);
	if (!propias) return undefined;
	const rutas = [...propias, relative(process.cwd(), resolve(config.paths.pending))];
	const fuera = cambiadosDelCommit().filter((f) => !config.gate.toolOwned.some((t) => f.startsWith(t)) && !permitido(f, rutas));
	return fuera.length > 0 ? `el commit toca archivos fuera de tu sección del paquete: ${fuera.join(', ')}` : undefined;
}

/** Engine + config digest computed once per gate run instead of re-reading 3 source files per step. */
function huellaDelMotor(): string {
	if (cache.huellaDelMotor) return cache.huellaDelMotor;
	const hash = createHash('sha256');
	for (const modulo of ['./gate.ts', './config.ts', './marcadores.ts']) hash.update(readFileSync(fileURLToPath(new URL(modulo, import.meta.url))));
	hash.update(config.texto);
	return (cache.huellaDelMotor = hash.digest('hex'));
}

/** Everything that decides the result of the steps: with a clean tree, if it did not change, repeating them gives no new information. */
function huella(): string {
	const hash = createHash('sha256').update(huellaDelMotor());
	hash.update(headSha()).update('\n').update(resolverBaseSha() ?? '').update('\n');
	for (const anotado of [paqueteActualRuta(), baseDeFeatureRuta()]) if (existsSync(anotado)) hash.update(readFileSync(anotado));
	return hash.digest('hex');
}

/**
 * What decides one file's result for a per-file step: the engine, the config, the feature base, the command, the file
 * itself and the step's `inputs` (git pathspecs; the index is HEAD because the tree under gate is clean).
 */
function huellaDeArchivo(comando: string, archivo: string, inputs?: string[]): string {
	const hash = createHash('sha256').update(huellaDelMotor());
	hash.update(resolverBaseSha() ?? '').update('\n');
	if (existsSync(baseDeFeatureRuta())) hash.update(readFileSync(baseDeFeatureRuta()));
	if (inputs) {
		const clave = `ls-files\0${inputs.join('\0')}`;
		let salida = cache.lsTreeExtra.get(clave);
		if (salida === undefined) {
			salida = git('ls-files', '-s', '--', ...inputs).salida;
			cache.lsTreeExtra.set(clave, salida);
		}
		hash.update(salida).update('\n');
	}
	return hash.update(comando).update(readFileSync(archivo)).digest('hex');
}

function lsTreeTop(): Map<string, string> {
	if (cache.lsTreeTop) return cache.lsTreeTop;
	const mapa = new Map<string, string>();
	for (const linea of git('ls-tree', 'HEAD').salida.split('\n')) {
		const tab = linea.indexOf('\t');
		if (tab >= 0) mapa.set(linea.slice(tab + 1), linea);
	}
	return (cache.lsTreeTop = mapa);
}

/**
 * What decides a command step's result across commits and roles when `inputs` is declared: the engine, the config, the
 * expanded command and the git tree/blob hashes of every input path at HEAD (clean tree is already verified).
 */
function huellaDeInputs(comando: string, inputs: string[]): string {
	const hash = createHash('sha256').update(huellaDelMotor());
	hash.update(comando).update(JSON.stringify(inputs));
	const limpias = [...new Set(inputs.map((r) => r.replace(/\/+$/, '') || '.'))].sort();
	if (limpias.includes('.')) {
		let arbol = cache.lsTreeExtra.get('.');
		if (arbol === undefined) {
			arbol = git('rev-parse', 'HEAD^{tree}').salida;
			cache.lsTreeExtra.set('.', arbol);
		}
		hash.update(arbol);
	} else {
		const anidadas = limpias.filter((r) => r.includes('/'));
		const top = limpias.filter((r) => !r.includes('/'));
		if (top.length > 0) {
			const mapa = lsTreeTop();
			for (const r of top) {
				const entrada = mapa.get(r);
				if (entrada) hash.update(entrada).update('\n');
			}
		}
		if (anidadas.length > 0) {
			const clave = anidadas.join('\0');
			let salida = cache.lsTreeExtra.get(clave);
			if (salida === undefined) {
				salida = git('ls-tree', 'HEAD', '--', ...anidadas).salida;
				cache.lsTreeExtra.set(clave, salida);
			}
			hash.update(salida);
		}
	}
	return hash.digest('hex');
}

const pasadosRuta = (rol: string) => tmp(`gate-pasos-${rol}.json`);
const pasadosComunesRuta = () => tmp('gate-pasos-comunes.json');

/** The fingerprints of the per-file steps that passed, by step name. */
function pasados(rol: string): Record<string, string> {
	let registro = cache.pasados.get(rol);
	if (!registro) {
		try {
			registro = JSON.parse(readFileSync(pasadosRuta(rol), 'utf8')) as Record<string, string>;
		} catch {
			registro = {};
		}
		cache.pasados.set(rol, registro);
	}
	return registro;
}

/** The fingerprints of input-cached command steps that passed across roles in this worktree. */
function pasadosComunes(): Record<string, string> {
	if (!cache.pasadosComunes) {
		try {
			cache.pasadosComunes = JSON.parse(readFileSync(pasadosComunesRuta(), 'utf8')) as Record<string, string>;
		} catch {
			cache.pasadosComunes = {};
		}
	}
	return cache.pasadosComunes;
}

function anotarPasado(rol: string, paso: Paso): void {
	if (!existsSync(config.paths.tmp)) return;
	if (paso.reuso) {
		const actual = pasados(rol);
		actual[paso.nombre] = paso.reuso;
		writeFileSync(pasadosRuta(rol), JSON.stringify(actual, null, '\t'));
	}
	if (paso.reusosPorArchivo && paso.reusosPorArchivo.length > 0) {
		const actual = pasados(rol);
		for (const item of paso.reusosPorArchivo) actual[item.nombre] = item.huella;
		writeFileSync(pasadosRuta(rol), JSON.stringify(actual, null, '\t'));
	}
	if (paso.reusoComun) {
		const actual = pasadosComunes();
		actual[paso.nombre] = paso.reusoComun;
		writeFileSync(pasadosComunesRuta(), JSON.stringify(actual, null, '\t'));
	}
}

/** One line for the orchestrator's Monitor (bdd-pipeline follow). */
function anotar(rol: string, mensaje: string): void {
	if (existsSync(config.paths.tmp)) appendFileSync(tmp('progreso.log'), `${new Date().toTimeString().slice(0, 5)} ${rol}: gate: ${mensaje}\n`);
}

export async function main(args: string[]): Promise<number> {
	usar(cargarConfig());
	const rol = args[0];
	if (!rol || !Object.hasOwn(config.gate.roles, rol)) {
		console.error(`uso: ${config.commands.gate} <${Object.keys(config.gate.roles).join('|')}>`);
		return 1;
	}
	// A refused gate leaves no trace: nothing is written before the lock is taken.
	const bloqueo = tomarBloqueo(config.paths.tmp, rol);
	if (!bloqueo.tomado) {
		console.error(`GATE ${rol}: ${bloqueo.mensaje}`);
		return CODIGO_OCUPADO;
	}
	const ejecucion: EjecucionDeGate = { inicio: Date.now(), fin: 0, resultado: 'fallo', pasos: {} };
	pasoFallido = undefined;
	try {
		const codigo = await correrGate(rol, ejecucion);
		// pasoFallido is only set on a failure.
		publicarDatos({ rol, ...(pasoFallido ? { paso: pasoFallido } : {}) });
		if (ejecucion.resultado !== 'reuso') ejecucion.resultado = codigo === 0 ? 'paso' : 'fallo';
		return codigo;
	} finally {
		if (existsSync(config.paths.tmp)) anotarEvento(config.paths.tmp, { tipo: 'gate', rol, ...ejecucion, fin: Date.now() });
		bloqueo.liberar();
	}
}

/** The step the current run failed on, for the data the MCP server reads (`paso`). */
let pasoFallido: string | undefined;

/** Adds a step's run time to its `gate.steps` name. */
function medirPaso(ejecucion: EjecucionDeGate, paso: Paso, desde: number): void {
	const clave = paso.clave ?? paso.nombre;
	ejecucion.pasos[clave] = (ejecucion.pasos[clave] ?? 0) + (Date.now() - desde);
}

/** The notice that a step got slow. A step whose work follows the size of the change has no usual time. */
function lentitud(paso: Paso, ejecucion: EjecucionDeGate): string | undefined {
	const definicion = paso.clave === undefined ? undefined : config.gate.steps[paso.clave];
	if (paso.clave === undefined || !definicion || (definicion.kind ?? 'command') !== 'command') return undefined;
	if (/\{\{\s*(changedFiles|packageTests)\s*\}\}/.test((definicion as PasoDeComando).command)) return undefined;
	return avisoDeLentitud(paso.clave, ejecucion.pasos[paso.clave], leerMediciones(config.paths.tmp));
}

/** A run of the gate: the role, what it decides on (`huella`) and until when it can go on. */
interface Corrida {
	rol: string;
	ejecucion: EjecucionDeGate;
	huella: string;
	limite: ReturnType<typeof plazo>;
}

const verdeRuta = (rol: string) => tmp(`gate-verde-${rol}`);
const rojoRuta = (rol: string) => tmp(`gate-rojo-${rol}`);

/** A step's name in progreso.log. */
const corto = (paso: Paso) => paso.nombre.slice(0, 80);

/** Why the role's work cannot be judged yet: its commit, the files it touched or the package. */
function problemaPrevio(rol: string): string | undefined {
	const paquete = paqueteActual();
	const chequeos = (config.gate.roles[rol].checks ?? []).map((c) => VERIFICACIONES_DEL_PAQUETE[c]);
	if (chequeos.length > 0 && !paquete) return `no hay paquete actual (${paqueteActualRuta()})`;
	return commitDelRol(rol) ?? fueraDeSuperficie(rol) ?? chequeos.map((c) => c(paquete as string)).find((e) => e !== undefined);
}

/**
 * The exit code already recorded for this fingerprint, which makes `ejecucion` a `reuso`. The same commit fails the same way: the hook's gate right after
 * the role's own one, or a role that stops again without a new commit, gets the failure back at once instead of running
 * the steps (mutate's survivors) again.
 */
function resultadoAnotado(rol: string, ejecucion: EjecucionDeGate, actual: string): number | undefined {
	const verde = verdeRuta(rol);
	if (existsSync(verde) && readFileSync(verde, 'utf8').split('\n')[0] === actual) {
		ejecucion.resultado = 'reuso';
		anotar(rol, 'ya pasó en este commit, no se repite');
		console.log(`GATE ${rol}: OK (ya pasó en este commit)`);
		return 0;
	}
	const rojo = rojoRuta(rol);
	const falla = fallaDelCommit(rojo, actual);
	if (falla === undefined) return undefined;
	ejecucion.resultado = 'reuso';
	anotar(rol, 'ya falló en este commit, no se repite');
	pasoFallido = registroRojo(config.paths.tmp, rol)?.paso;
	console.error(`GATE ${rol}: FALLA (ya falló en este commit, no se repite; borrá ${rojo} para correrlo de nuevo)\n${falla}`);
	return 1;
}

/** Whether the step has nothing to run: it is left out, or it already passed on what decides its result. */
function noHaceFalta(rol: string, paso: Paso): boolean {
	if (paso.omitido) {
		anotar(rol, `paso ${corto(paso)} omitido: ${paso.omitido}`);
		console.log(`- ${paso.nombre}: omitido, ${paso.omitido}`);
		return true;
	}
	if (paso.reuso && pasados(rol)[paso.nombre] === paso.reuso) {
		anotar(rol, `ya pasó ${corto(paso)} con este archivo`);
		console.log(`✓ ${paso.nombre} (already passed with this file)`);
		return true;
	}
	if (paso.reusoComun && pasadosComunes()[paso.nombre] === paso.reusoComun) {
		anotar(rol, `ya pasó ${corto(paso)} sin cambios en sus inputs`);
		console.log(`✓ ${paso.nombre} (cached: inputs unchanged)`);
		return true;
	}
	return false;
}

/** Frees the ports of the step's servers; false when something that is not ours holds one. */
function puertosListos(rol: string, paso: Paso): boolean {
	if (!paso.servidores) return true;
	const puertos = liberarPuertos(paso.servidores);
	if (!puertos.ok) {
		anotar(rol, `falla en ${corto(paso)}`);
		console.error(`GATE ${rol}: FALLA en ${paso.nombre} — ${puertos.mensaje}`);
		return false;
	}
	if (puertos.matados.length > 0) anotar(rol, `maté el preview huérfano (pid ${puertos.matados.join(', ')})`);
	return true;
}

/** The steps of a group that have to run, or the exit code that ends the gate before them. */
function porCorrerDe({ rol, limite }: Corrida, grupo: Paso[]): Paso[] | number {
	const activos: Paso[] = [];
	for (const paso of grupo) {
		if (sinTiempo(limite)) {
			anotar(rol, `sin tiempo antes de ${corto(paso)}`);
			console.error(`GATE ${rol}: sin tiempo (BDD_PIPELINE_DEADLINE) antes de ${paso.nombre}`);
			return CODIGO_SIN_TIEMPO;
		}
		if (noHaceFalta(rol, paso)) continue;
		if (!puertosListos(rol, paso)) return 1;
		activos.push(paso);
	}
	return activos;
}

/** A step that ran, and how to put back the CRAP snapshot it may have rewritten. */
interface Corrido {
	paso: Paso;
	res: Resultado;
	restaurar?: () => void;
}

const ultimasLineas = (salida: string, n: number) => salida.split('\n').slice(-n).join('\n');

/** Says what a step's run means for the gate, and records it; 0 when it goes on. */
function juzgar(c: Corrida, { paso, res, restaurar }: Corrido): number {
	const { ok, salida, codigo } = res;
	// A step that stopped on the deadline (mutate does) is out of time, not failed.
	if (!ok && codigo === CODIGO_SIN_TIEMPO && sinTiempo(c.limite)) {
		restaurar?.();
		anotar(c.rol, `sin tiempo en ${corto(paso)}`);
		console.error(`GATE ${c.rol}: sin tiempo (BDD_PIPELINE_DEADLINE) en ${paso.nombre}\n${ultimasLineas(salida, 5)}`);
		return CODIGO_SIN_TIEMPO;
	}
	const problema = ok ? paso.verificar?.(salida) : undefined;
	if (!ok || problema) return fallar(c, { paso, res, restaurar }, problema);
	restaurar?.();
	anotarPasado(c.rol, paso);
	console.log(`✓ ${paso.nombre}`);
	avisarSiFueLento(c, paso);
	return 0;
}

function avisarSiFueLento({ rol, ejecucion }: Corrida, paso: Paso): void {
	const lento = lentitud(paso, ejecucion);
	if (!lento) return;
	anotar(rol, lento);
	console.log(`⚠ ${lento}`);
}

/** Says and records the failure of a step: its output's tail, and why when its exit code was 0. */
function fallar({ rol, huella }: Corrida, { paso, res, restaurar }: Corrido, problema: string | undefined): number {
	anotar(rol, `falla en ${corto(paso)}`);
	// The offenders come from a second run of crapper, which rewrites the snapshot too.
	const ofensores = paso.crap && !res.ok ? ofensoresDeCrap(paso.comando, correr) : '';
	restaurar?.();
	const falla = `GATE ${rol}: FALLA en ${paso.nombre}${problema ? ` — ${problema}` : ''}\n${ultimasLineas(res.salida, config.gate.failureLines)}${ofensores}`;
	console.error(falla);
	pasoFallido = paso.nombre;
	if (existsSync(config.paths.tmp)) writeFileSync(rojoRuta(rol), JSON.stringify({ huella, falla, commit: headSha(), paso: paso.nombre }));
	return 1;
}

function correrSolo(c: Corrida, paso: Paso): number {
	anotar(c.rol, `corriendo ${corto(paso)}`);
	const restaurar = paso.crap ? guardarSnapshot() : undefined;
	const desde = Date.now();
	const res = correr(paso.comando);
	medirPaso(c.ejecucion, paso, desde);
	return juzgar(c, { paso, res, restaurar });
}

/** Starts a command in a process group of its own; `alTerminar` runs once, as soon as it ends. */
function lanzar(comando: string, vivos: Set<number>, alTerminar: (res: Resultado) => void): void {
	const hijo = spawn('bash', ['-c', comando], { detached: true });
	const { pid } = hijo;
	if (pid !== undefined) vivos.add(pid);
	let salida = '';
	hijo.stdout.on('data', (d) => (salida += String(d)));
	hijo.stderr.on('data', (d) => (salida += String(d)));
	let terminado = false;
	// 'error' can be followed by 'close': the step ends once.
	const terminar = (codigo: number | null) => {
		if (terminado) return;
		terminado = true;
		if (pid !== undefined) vivos.delete(pid);
		alTerminar({ ok: codigo === 0, salida, codigo });
	};
	hijo.on('error', (err) => {
		salida += `${err.message}\n`;
		terminar(127);
	});
	hijo.on('close', terminar);
}

function terminarGrupos(pids: Iterable<number>): void {
	for (const pid of pids) {
		try {
			process.kill(-pid, 'SIGTERM');
		} catch {
			// Already exited.
		}
	}
}

/**
 * Runs the steps at the same time, each in its own process group so that the first failure cancels its siblings
 * immediately. `primero` is that failure: the ones it cancels fail too, after it.
 */
async function correrJuntos(c: Corrida, pasos: Paso[]): Promise<{ corridos: Corrido[]; primero?: Corrido }> {
	const vivos = new Set<number>();
	let primero: Corrido | undefined;
	const alTerminar = (corrido: Corrido) => {
		const { paso, res } = corrido;
		if (primero || (res.ok && paso.verificar?.(res.salida) === undefined)) return;
		primero = corrido;
		terminarGrupos(vivos);
	};
	const corridos = await Promise.all(
		pasos.map((paso) => {
			anotar(c.rol, `corriendo ${corto(paso)}`);
			const restaurar = paso.crap ? guardarSnapshot() : undefined;
			const desde = Date.now();
			return new Promise<Corrido>((resolver) => {
				lanzar(paso.comando, vivos, (res) => {
					medirPaso(c.ejecucion, paso, desde);
					const corrido = { paso, res, restaurar };
					alTerminar(corrido);
					resolver(corrido);
				});
			});
		})
	);
	return { corridos, primero };
}

async function correrEnParalelo(c: Corrida, pasos: Paso[]): Promise<number> {
	const { corridos, primero } = await correrJuntos(c, pasos);
	if (primero) {
		for (const corrido of corridos) if (corrido !== primero) corrido.restaurar?.();
		return juzgar(c, primero);
	}
	for (const corrido of corridos) {
		const codigo = juzgar(c, corrido);
		if (codigo !== 0) return codigo;
	}
	return 0;
}

/**
 * The tools rewrite their manifests when they run, and generate rewrites the acceptance files of a .feature that changed
 * without them; the gate only measures, so whoever owns them regenerates and commits them.
 */
function restaurarGenerados(): void {
	const { manifests } = config.gate;
	const { generatedDir } = config.acceptance;
	const rutas = [...manifests, generatedDir].filter(Boolean);
	if (rutas.length === 0 || git('status', '--porcelain', '--', ...rutas).salida.trim() === '') return;
	if (manifests.length > 0) git('checkout', '--', ...manifests);
	if (generatedDir) {
		git('checkout', '--', generatedDir);
		git('clean', '-fdq', '--', generatedDir);
	}
}

/** Runs the groups in order until one ends the gate. */
async function correrGrupos(c: Corrida): Promise<number> {
	let corrioAlgunPaso = false;
	try {
		for (const grupo of gruposDePasos(c.rol)) {
			const activos = porCorrerDe(c, grupo);
			if (typeof activos === 'number') return activos;
			if (activos.length === 0) continue;
			corrioAlgunPaso = true;
			const codigo = activos.length === 1 ? correrSolo(c, activos[0]) : await correrEnParalelo(c, activos);
			if (codigo !== 0) return codigo;
		}
		return 0;
	} finally {
		if (corrioAlgunPaso) restaurarGenerados();
	}
}

function anotarVerde({ rol, huella }: Corrida): void {
	if (existsSync(config.paths.tmp)) writeFileSync(verdeRuta(rol), `${huella}\n${headSha()}\n`);
	rmSync(rojoRuta(rol), { force: true });
	anotarCubierto();
	anotar(rol, 'OK');
	console.log(`GATE ${rol}: OK`);
}

/** Runs the gate; marks `ejecucion` as `reuso` when it returns a whole recorded result and adds each step's time to it. */
async function correrGate(rol: string, ejecucion: EjecucionDeGate): Promise<number> {
	cache = nuevaCache();
	const problema = problemaPrevio(rol);
	if (problema) {
		console.error(`GATE ${rol}: FALLA — ${problema}`);
		return 1;
	}
	const actual = huella();
	const anotado = resultadoAnotado(rol, ejecucion, actual);
	if (anotado !== undefined) return anotado;
	const c: Corrida = { rol, ejecucion, huella: actual, limite: plazo() };
	const codigo = await correrGrupos(c);
	if (codigo === 0) anotarVerde(c);
	return codigo;
}
