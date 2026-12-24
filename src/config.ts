// The project config: every fact of the consumer project (paths, branches,
// roles, gate steps, tools, models) lives in `bdd-pipeline.config.json` at the
// project root. See docs/config.md for the schema.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ReglaDeSalto } from './salto.ts';

export const NOMBRE = 'bdd-pipeline.config.json';

/** The gate.trailer init writes: accepts exactly the Claude and Gemini `Firma:` lines `next` prints (the dot before `com` escaped once). */
export const TRAILER_INICIAL = '^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$';

export interface PasoDeComando {
	kind?: 'command';
	command: string;
	/** The command starts a server (a preview, an emulator): the gate frees an orphan of the project's own preview on its ports first. */
	startsServer?: boolean;
	/** `crap`: the command is crapper; when it fails the gate names the worst functions and puts `.metrics/crap.edn` back as it found it. */
	diagnose?: 'crap';
	/** Optional repo paths (files or dirs) whose git tree/blob hashes decide whether this step can be reused across commits/roles. */
	inputs?: string[];
}

export interface PasoPorArchivo {
	kind: 'perChangedFile';
	/** Regex over the repository-relative path of each file changed since the feature started. */
	match: string;
	exclude?: string;
	/** Skip features listed in the pending file. */
	skipPending?: boolean;
	/** When true, runs one command with all uncached matched files in `{{files}}` instead of one process per file. */
	batch?: boolean;
	/** When true, runs uncached matched files concurrently (bounded batches) instead of sequentially. */
	parallel?: boolean;
	name: string;
	command: string;
	check?: 'mutantsMeasured' | 'nothingLeftToMutate';
	/** Optional. Git pathspecs (`src/*.test.ts`) whose content also decides a file's reuse: a change in any of them runs every file again. */
	inputs?: string[];
}

export interface PasoPorFeatureDelPaquete {
	kind: 'perPackageFeature';
	/** When true, runs uncached features concurrently (bounded batches) instead of sequentially. */
	parallel?: boolean;
	name: string;
	command: string;
	/** `nothingLeftToMutate`: the run's summary says `total=0`, so the feature's committed manifest covers it. */
	check?: 'mutantsMeasured' | 'nothingLeftToMutate';
	/** Optional. Git pathspecs (`src/*.test.ts`) whose content also decides a feature's reuse: a change in any of them runs every feature again. */
	inputs?: string[];
}

export interface PasoPlaywright {
	kind: 'playwright';
	match: string;
	/** Runs the joined project commands as its last argument (e.g. an emulator exec); optional. */
	wrapper?: string;
	projects: string[];
}

export type DefinicionDePaso = (PasoDeComando | PasoPorArchivo | PasoPorFeatureDelPaquete | PasoPlaywright) & {
	/** The step runs only if the commit under gate touches one of these paths (a path ending in / is a directory prefix). */
	when?: { paths: string[] };
};

export type Chequeo = 'log' | 'specsQuoted' | 'gherkinComplete' | 'traceability';

export interface Config {
	paths: { mainCheckout: string; worktree: string; tmp: string; spec: string; pending: string; agents: string };
	branches: { integration: string; worktree: string };
	roles: {
		specification: string[];
		implementation: string[];
		withSurface: string[];
		fixedSurfaces: Record<string, string[]>;
		mergesIntegration: string;
		/** Optional. For each role, the roles whose commit messages go into its prompt; a role that is not here gets none. */
		handoff?: Record<string, string[]>;
		/** Roles `bdd-pipeline skip` may skip, each with its rule (see salto.ts). Without it, no role is skipped. */
		skippable?: Record<string, ReglaDeSalto>;
		/** Optional. Disjoint groups of consecutive implementation roles that can run in parallel worktrees and merge via `bdd-pipeline merge`. */
		parallel?: string[][];
	};
	tools: Record<string, string>;
	acceptance: {
		featuresDir: string;
		generatedDir: string;
		generatedSuffix: string;
		/** The project's steps module (exports `createWorld` and `steps`), imported by the generated runtime. */
		stepsModule: string;
		generateCommand: string[];
		runCommand: string[];
		/** The project's module exporting `isEquivalent(feature, candidate)` (legacy name `esEquivalente` still accepted). */
		equivalenceModule: string;
		mutationWorkDir: string;
		/**
		 * How the runner worker runs each mutant: `process` (default) starts `runCommand` on the
		 * generated test; `in-process` runs the mutated IR in a long-lived thread that loaded the
		 * steps module once (synchronous handlers only, as the runtime runs them).
		 */
		mutationRunner?: 'process' | 'in-process';
		/** Optional. The mutator's parallel workers when `acceptance-mutate` gets no `--workers` (default 4); fewer use less memory. */
		mutationWorkers?: number;
	};
	gate: {
		manifests: string[];
		toolOwned: string[];
		trailer: string;
		failureLines: number;
		vars: Record<string, string>;
		steps: Record<string, DefinicionDePaso>;
		/** Optional. Ports the steps that start servers need, each with the preview command that may be killed there if it is an orphan. */
		servers?: { port: number; command: string }[];
		roles: Record<string, { checks?: Chequeo[]; steps: (string | string[])[] }>;
	};
	models: { default: string; escalated: string; claudeNames: Record<string, string>; geminiNames: Record<string, string> };
	commands: { gate: string; hookGate: string; follow: string; acceptanceMutate: string; skip?: string };
	prompts: { learnings: string; closing: string };
	follow: { suiteLogs: Record<string, string> };
	hook: {
		maxBlocks: number;
		/** Minutes the hook waits for another gate's lock before giving up (default 45). */
		waitMinutes?: number;
		/** Minutes the hook gives its gate (default 8): past them the role stops and the orchestrator runs the gate. */
		gateMinutes?: number;
		/** For `install`: the SubagentStop hook's timeout (seconds) and status message. */
		timeout?: number;
		statusMessage?: string;
		/** For `install`: exact commands of earlier hooks it replaces as its own. */
		replaces?: string[];
	};
	/** For `install`: model and effort per role, shared template values, the per-role overlay directory, and OpenCode's model per role (optional; only `install --agent opencode` reads and checks it). */
	agents?: { overlayDir: string; roles: Record<string, { model: string; effort: string }>; vars: Record<string, string>; opencodeModels?: Record<string, string> };
	/** Not in the file: where it was loaded from and its exact text (part of the gate fingerprint). */
	archivo: string;
	texto: string;
}

const SECCIONES = ['paths', 'branches', 'roles', 'tools', 'acceptance', 'gate', 'models', 'commands', 'prompts', 'follow', 'hook'] as const;

/** BDD_PIPELINE_CONFIG, then `preferida` (the hook's CLAUDE_PROJECT_DIR), then `desde` and its parents. */
export function encontrarConfig(desde: string = process.cwd(), preferida?: string): string {
	const explicita = process.env.BDD_PIPELINE_CONFIG;
	if (explicita) return resolve(explicita);
	if (preferida && existsSync(join(preferida, NOMBRE))) return join(preferida, NOMBRE);
	for (let dir = resolve(desde); ; dir = dirname(dir)) {
		if (existsSync(join(dir, NOMBRE))) return join(dir, NOMBRE);
		if (dirname(dir) === dir) break;
	}
	throw new Error(`bdd-pipeline: no encontré ${NOMBRE} (BDD_PIPELINE_CONFIG, ${preferida ? `${preferida}, ` : ''}${resolve(desde)} y sus padres)`);
}

type Seccion = Record<string, unknown>;

/** The sections of the config file, every one of them there. */
function leerSecciones(archivo: string, texto: string): Record<string, Seccion> {
	let datos: Record<string, Seccion>;
	try {
		datos = JSON.parse(texto);
	} catch (error) {
		throw new Error(`bdd-pipeline: ${archivo} no es JSON válido: ${(error as Error).message}`);
	}
	const faltan = SECCIONES.filter((s) => typeof datos[s] !== 'object' || datos[s] === null);
	if (faltan.length > 0) throw new Error(`bdd-pipeline: a ${archivo} le faltan las secciones: ${faltan.join(', ')}`);
	return datos;
}

export function cargarConfig(archivo: string = encontrarConfig()): Config {
	const texto = readFileSync(archivo, 'utf8');
	const datos = leerSecciones(archivo, texto);
	validarMutacion(datos.acceptance);
	validarReuso(datos.gate, datos.paths);
	validarMinutos(datos.hook);
	validarWhen(datos.gate);
	validarGruposDePasos(datos.gate);
	validarSkippable(datos.roles, datos.gate);
	validarParalelos(datos.roles);
	validarTraspaso(datos.roles);
	return { ...(datos as unknown as Config), archivo, texto };
}

/** acceptance.mutationRunner is one of the two there are, and mutationWorkers a positive integer. */
function validarMutacion({ mutationRunner: runner, mutationWorkers: workers }: Seccion): void {
	if (runner !== undefined && runner !== 'process' && runner !== 'in-process') {
		throw new Error(`bdd-pipeline: acceptance.mutationRunner ${JSON.stringify(runner)} no es process ni in-process`);
	}
	if (workers !== undefined && !(Number.isInteger(workers) && (workers as number) > 0)) {
		throw new Error(`bdd-pipeline: acceptance.mutationWorkers ${JSON.stringify(workers)} no es un entero mayor que 0`);
	}
}

/** Per-file and per-feature steps always skip what already passed: `reuse: true` from older configs is accepted, `false` would only pretend. */
function validarReuso(gate: Seccion, paths: Seccion): void {
	for (const [nombre, paso] of Object.entries((gate.steps ?? {}) as Record<string, Seccion | null>)) {
		if (paso?.reuse === false) throw new Error(`bdd-pipeline: gate.steps.${nombre}.reuse false no existe: el gate siempre reusa los archivos que ya pasaron; para repetirlos todos, borrá ${paths.tmp ?? 'tmp'}/gate-pasos-<rol>.json`);
	}
}

/** hook.waitMinutes and hook.gateMinutes are numbers above 0. */
function validarMinutos(hook: Seccion): void {
	for (const clave of ['waitMinutes', 'gateMinutes']) {
		const minutos = hook[clave];
		if (minutos !== undefined && (typeof minutos !== 'number' || !(minutos > 0))) {
			throw new Error(`bdd-pipeline: hook.${clave} ${JSON.stringify(minutos)} no es un número de minutos mayor que 0`);
		}
	}
}

/** Validates roles.handoff: for each implementation role in it, a list of role names; other keys (a comment) are not read. */
function validarTraspaso({ handoff, implementation }: Record<string, unknown>): void {
	if (handoff === undefined) return;
	const forma = 'bdd-pipeline: roles.handoff tiene que dar, por rol, la lista de roles que le pasan su traspaso: {"qa": ["core"]}';
	if (!esObjeto(handoff)) throw new Error(forma);
	const esLista = (valor: unknown) => Array.isArray(valor) && valor.every((rol) => typeof rol === 'string');
	const mal = ((implementation ?? []) as string[]).filter((rol) => !esLista(handoff[rol] ?? []));
	if (mal.length > 0) throw new Error(`${forma}. No es una lista de roles: ${mal.join(', ')}`);
}

/** Validates roles.parallel: groups of >=2 distinct, disjoint, consecutive implementation roles. */
function validarParalelos(roles: Record<string, unknown>): void {
	const paralelos = roles.parallel;
	if (paralelos === undefined) return;
	const implementacion = (roles.implementation ?? []) as string[];
	if (!Array.isArray(paralelos)) throw new Error('bdd-pipeline: roles.parallel tiene que ser una lista de grupos');
	const vistos = new Set<string>();
	for (const grupo of paralelos) {
		if (!Array.isArray(grupo) || grupo.length < 2 || grupo.some((r) => typeof r !== 'string' || !implementacion.includes(r))) {
			throw new Error(`bdd-pipeline: cada grupo en roles.parallel debe tener al menos 2 roles de roles.implementation`);
		}
		for (const rol of grupo) {
			if (vistos.has(rol)) throw new Error(`bdd-pipeline: el rol ${rol} aparece repetido en roles.parallel`);
			vistos.add(rol);
		}
		const indices = grupo.map((r) => implementacion.indexOf(r)).sort((a, b) => a - b);
		for (let i = 1; i < indices.length; i++) {
			if (indices[i] !== indices[i - 1] + 1) {
				throw new Error(`bdd-pipeline: los roles de un grupo en roles.parallel deben ser consecutivos en roles.implementation (${grupo.join(', ')})`);
			}
		}
	}
}

function validarUntouched(rol: string, rutas: unknown): void {
	if (rutas !== undefined && (!Array.isArray(rutas) || rutas.some((r) => typeof r !== 'string'))) {
		throw new Error(`bdd-pipeline: roles.skippable.${rol}.untouched tiene que ser una lista de rutas`);
	}
}

/** Validates untouched, maxChangedLines and whenStepsPass on roles.skippable entries. */
function validarSkippable(roles: Record<string, unknown>, gate: Record<string, unknown>): void {
	const skippable = roles.skippable as Record<string, Record<string, unknown>> | undefined;
	if (!skippable) return;
	const pasos = (gate.steps ?? {}) as Record<string, unknown>;
	for (const [rol, regla] of Object.entries(skippable)) {
		if (!regla || typeof regla !== 'object') continue;
		if (regla.maxChangedLines !== undefined && (!Number.isInteger(regla.maxChangedLines) || (regla.maxChangedLines as number) < 0)) {
			throw new Error(`bdd-pipeline: roles.skippable.${rol}.maxChangedLines ${JSON.stringify(regla.maxChangedLines)} no es un entero mayor o igual a 0`);
		}
		if (regla.whenStepsPass !== undefined) {
			const lista = regla.whenStepsPass;
			if (!Array.isArray(lista) || lista.length === 0 || lista.some((p) => typeof p !== 'string' || p === '' || !Object.hasOwn(pasos, p))) {
				throw new Error(`bdd-pipeline: roles.skippable.${rol}.whenStepsPass debe listar pasos definidos en gate.steps`);
			}
		}
		validarUntouched(rol, regla.untouched);
	}
}

/** Each parallel group inside gate.roles.<rol>.steps must be a non-empty list of non-empty step names. */
function validarGruposDePasos(gate: Record<string, unknown>): void {
	const roles = (gate.roles ?? {}) as Record<string, { steps?: unknown[] }>;
	for (const [rol, def] of Object.entries(roles)) {
		for (const entrada of def?.steps ?? []) {
			if (!Array.isArray(entrada)) continue;
			if (entrada.length === 0 || entrada.some((p) => typeof p !== 'string' || p === '')) {
				throw new Error(`bdd-pipeline: el rol ${rol} tiene un grupo paralelo vacío o inválido en gate.roles.${rol}.steps`);
			}
		}
	}
}

/** A list of paths of a step, `when.paths` or `inputs`, has at least one and none empty. */
function validarRutas(paso: string, clave: string, rutas: unknown): void {
	if (!Array.isArray(rutas) || rutas.length === 0 || rutas.some((r) => typeof r !== 'string' || r === '')) {
		throw new Error(`bdd-pipeline: el paso ${paso}: ${clave} tiene que ser una lista no vacía de rutas no vacías`);
	}
}

/** No step is null. Each one's `when.paths` and `inputs` are non-empty lists of non-empty strings; `batch` and `parallel` are booleans. */
function validarWhen(gate: Record<string, unknown>): void {
	const pasos = (gate.steps ?? {}) as Record<string, { when?: { paths?: unknown } | null; inputs?: unknown; batch?: unknown; parallel?: unknown } | null>;
	for (const [nombre, paso] of Object.entries(pasos)) {
		if (paso === null) throw new Error(`bdd-pipeline: el paso ${nombre} tiene que ser un objeto, no null`);
		if (paso.when !== undefined) validarRutas(nombre, 'when.paths', paso.when?.paths);
		if (paso.inputs !== undefined) validarRutas(nombre, 'inputs', paso.inputs);
		for (const clave of ['batch', 'parallel'] as const) {
			if (paso[clave] !== undefined && typeof paso[clave] !== 'boolean') throw new Error(`bdd-pipeline: el paso ${nombre}: ${clave} tiene que ser booleano`);
		}
	}
}

/** `~/x` is under the current HOME; a relative path is relative to the config file. */
export function rutaDelProyecto(config: Config, ruta: string): string {
	return rutaDesde(dirname(config.archivo), ruta);
}

function rutaDesde(base: string, ruta: string): string {
	if (ruta === '~' || ruta.startsWith('~/')) return join(casa(), ruta.slice(1));
	return isAbsolute(ruta) ? ruta : join(base, ruta);
}

/**
 * `paths.mainCheckout` or `paths.worktree`. Like `rutaDelProyecto`, except from the pipeline worktree: that worktree
 * carries its own copy of the config, and a relative path there still names the same place as from the main
 * checkout (so `"."` is the main checkout from both).
 */
export function rutaDeCheckout(config: Config, ruta: string): string {
	return rutaDesde(baseDeLosCheckouts(config), ruta);
}

/**
 * The config's directory, moved to the same place in the main checkout when the config is the copy inside the
 * configured worktree. Any other linked worktree, a bare or separate git dir, or no git: the directory itself.
 */
function baseDeLosCheckouts(config: Config): string {
	const propia = dirname(config.archivo);
	const r = spawnSync('git', ['-C', propia, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { encoding: 'utf8' });
	if (r.status !== 0) return propia;
	const [raiz, comun] = r.stdout.trim().split('\n');
	if (basename(comun) !== '.git') return propia;
	const enElPrincipal = join(dirname(comun), relative(raiz, propia));
	return real(rutaDesde(enElPrincipal, config.paths.worktree)) === real(raiz) ? enElPrincipal : propia;
}

function real(ruta: string): string {
	return existsSync(ruta) ? realpathSync(ruta) : ruta;
}

/** Only `~/` expansion, for tool paths passed as argv (no shell to expand them). */
export function sinTilde(ruta: string): string {
	return ruta === '~' || ruta.startsWith('~/') ? join(casa(), ruta.slice(1)) : ruta;
}

/** A JSON object: neither null nor a list. */
export const esObjeto = (valor: unknown): valor is Record<string, unknown> => typeof valor === 'object' && valor !== null && !Array.isArray(valor);

type Valores = { [clave: string]: unknown };

function buscar(valores: Valores, nombre: string): unknown {
	return nombre.split('.').reduce<unknown>((v, parte) => (v !== null && typeof v === 'object' ? (v as Valores)[parte] : undefined), valores);
}

/**
 * Replaces `{{name}}` and `{{a.b}}`. A name not found directly is looked up in
 * `valores.vars` and expanded too. Single braces are left alone.
 */
export function expandir(plantilla: string, valores: Valores, pila: string[] = []): string {
	return plantilla.replace(/\{\{\s*([\w.:-]+)\s*\}\}/g, (_, nombre: string) => {
		const directo = buscar(valores, nombre);
		// A function is a lazily computed value (e.g. the implemented tests, which read the features dir).
		if (typeof directo === 'function') return String(directo());
		// A var's value is itself a template ({{name}} or {{vars.name}}), so it may name other vars.
		const clave = nombre.startsWith('vars.') ? nombre : `vars.${nombre}`;
		if (directo !== undefined && typeof directo !== 'object' && clave !== nombre) return String(directo);
		const variable = buscar(valores, clave);
		if (typeof variable !== 'string') throw new Error(`bdd-pipeline: la plantilla usa {{${nombre}}}, que no está definido`);
		if (pila.includes(clave)) throw new Error(`bdd-pipeline: {{${nombre}}} se usa a sí mismo`);
		return expandir(variable, valores, [...pila, clave]);
	});
}

/** HOME as it is now (os.homedir() does not see changes to process.env inside a worker thread). */
export function casa(): string {
	return process.env.HOME || homedir();
}

/** The MCP server's actions no role agent has, in any agent (spec «mcp: action tools»): they are the orchestrator's. */
export const ACCIONES_DEL_ORQUESTADOR = ['next', 'skip', 'reopen', 'merge', 'audit', 'doctor', 'start', 'sync'];

/** Where a command run by the MCP server leaves its data (spec «MCP: one data base»): the file BDD_PIPELINE_DATOS names. */
export const VARIABLE_DE_DATOS = 'BDD_PIPELINE_DATOS';

/** Leaves a command's data as JSON where the MCP server asked for it; nothing when run from the CLI. */
export function publicarDatos(datos: object): void {
	const ruta = process.env[VARIABLE_DE_DATOS];
	if (ruta) writeFileSync(ruta, JSON.stringify(datos));
}
