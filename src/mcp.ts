// bdd-pipeline mcp — the MCP server an agent starts from its own config (see docs/commands.md, «mcp»).
//
// JSON-RPC 2.0 over stdio, one JSON message per line, written by hand (no dependencies). Only protocol
// messages reach stdout. It keeps no state: every call looks the config up again and computes its answer
// from the files and the git state the CLI reads. The reads (`estado`, `paquete`, `spec`, `gates`, `etas`,
// `progreso`) are tools and resources with the same data; the action tools run the CLI command of the
// same name, detached, so a gate outlives the session.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout, VARIABLE_DE_DATOS } from './config.ts';
import { argumentosDeEta, datosDeEta, textoDeEta } from './eta.ts';
import { commitDelSelloVerde, registroRojo } from './gate.ts';
import { rolesJuzgados } from './next.ts';
import { grupoParaleloDe, worktreeParalelo } from './paralelo.ts';
import { leer, salidaDeGit as git } from './sistema.ts';
import { NOMBRE_DE_FEATURE, USO_DE_START } from './start.ts';
import { datosDeStatus, sinFeatureActiva, textoDeStatus } from './status.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const VERSION = (JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as { version: string }).version;

/** The protocol versions the server speaks, newest first: the client's when it is one of them, else the newest. */
export const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** How long a tool that runs a gate waits for it (spec «mcp: action tools», «Waiting for a gate»). */
export const ESPERA_DEL_GATE_MS = 2 * 60_000;

const ERROR_DE_JSON = -32700;
const METODO_DESCONOCIDO = -32601;
const PARAMETROS_INVALIDOS = -32602;

export const INSTRUCCIONES = [
	'Servidor del pipeline BDD multi-rol (bdd-pipeline). Ciclo de una feature, como en docs/orchestration.md:',
	'1. start (feature, pedido) arranca la especificación de una feature nueva.',
	'2. next da el rol siguiente y su prompt: el orquestador lanza ese rol con ese prompt, y vuelve a pedir next cuando el rol termina. next no avanza mientras el commit del rol anterior no tenga gate verde: lo vuelve a dar.',
	'3. Con la especificación completa, mostrásela al usuario y pedile la aprobación antes de la implementación: las tools no la exigen ni la registran.',
	'4. gate (rol) corre el gate del rol donde trabaja; skip (rol) saltea un rol que no tiene nada que hacer. Los dos avanzan la cadena.',
	'5. sync hace la sincronización final y cierra la feature.',
	'abort (y reset) no está entre las tools: es del usuario, que lo corre en la CLI.',
	'Un rol solo usa las lecturas (estado, paquete, spec, gates, etas, progreso) y corre el gate de su propio rol.',
	'El servidor no puede obligar a un agente a llamar al gate: lo hace cumplir next, que no avanza sin gate verde, y el hook del agente que lo tiene.'
].join('\n');

/** A JSON-RPC error answered to the request (an invalid call, a missing config). */
export class ErrorDeProtocolo extends Error {
	codigo: number;
	constructor(codigo: number, mensaje: string) {
		super(mensaje);
		this.codigo = codigo;
	}
}

type Argumentos = Record<string, unknown>;
type Propiedad = { type: 'string' | 'boolean' | 'integer'; description: string };

interface Herramienta {
	nombre: string;
	descripcion: string;
	propiedades: Record<string, Propiedad>;
	requeridos?: string[];
	lectura: boolean;
	llamar: (args: Argumentos) => Promise<{ datos: Record<string, unknown>; texto: string }>;
}

/** The config, looked up on each call as every command does; its absence is a protocol error with the CLI's message. */
function configActual(): Config {
	try {
		return cargarConfig(encontrarConfig(process.cwd()));
	} catch (error) {
		throw new ErrorDeProtocolo(PARAMETROS_INVALIDOS, (error as Error).message);
	}
}

function invalido(mensaje: string): never {
	throw new ErrorDeProtocolo(PARAMETROS_INVALIDOS, mensaje);
}

/** A parameter of the given type, or undefined when it is absent; another type is an invalid call. */
function parametro<T extends 'string' | 'boolean' | 'integer'>(args: Argumentos, nombre: string, tipo: T): (T extends 'string' ? string : T extends 'boolean' ? boolean : number) | undefined {
	const valor = args[nombre];
	if (valor === undefined || valor === null) return undefined;
	const valido = tipo === 'integer' ? Number.isInteger(valor) : typeof valor === tipo;
	if (!valido) invalido(`el parámetro ${nombre} tiene que ser ${tipo === 'string' ? 'un texto' : tipo === 'boolean' ? 'true o false' : 'un entero'}`);
	return valor as never;
}

function requerido(args: Argumentos, nombre: string, uso: string): string {
	return parametro(args, nombre, 'string') ?? invalido(uso);
}

/** The checkout where a role works, as `follow` finds it: the main checkout for a specification role, `<worktree>-<rol>` for a role of a parallel group whose worktree exists, else the shared worktree. */
export function dondeTrabaja(config: Config, rol: string): string {
	if (config.roles.specification.includes(rol)) return rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const paralelo = grupoParaleloDe(config, rol) ? worktreeParalelo(worktree, rol) : undefined;
	return paralelo && existsSync(paralelo) ? paralelo : worktree;
}

const cadenaDe = (config: Config) => [...config.roles.specification, ...config.roles.implementation];

// --- Reads -------------------------------------------------------------------------------------------------

function leerEstado(): { datos: Record<string, unknown>; texto: string } {
	const datos = datosDeStatus(configActual(), process.cwd());
	return { datos: { ...datos }, texto: textoDeStatus(datos) };
}

function leerPaquete(args: Argumentos): { datos: Record<string, unknown>; texto: string } {
	const especificacion = parametro(args, 'especificacion', 'boolean') ?? false;
	const config = configActual();
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const enPrincipal = leer(join(principal, anotado)) || undefined;
	const paquete = especificacion ? enPrincipal : (leer(join(rutaDeCheckout(config, config.paths.worktree), anotado)) || enPrincipal);
	if (!paquete) invalido(`no hay feature activa en ${anotado}`);
	const ruta = join(principal, paquete);
	if (!existsSync(ruta)) invalido(`el paquete ${paquete} no existe en el checkout principal`);
	const texto = readFileSync(ruta, 'utf8');
	return { datos: { paquete, texto }, texto };
}

/** The text of a heading without its `#` marks and the spaces around. */
const textoDeTitulo = (linea: string) => linea.replace(/^\s*#+/, '').replace(/\s+#+\s*$/, '').trim();

/** What two headings are compared by: whoever asks for one often leaves its backticks out. */
const claveDeTitulo = (linea: string) => textoDeTitulo(linea.replaceAll('`', ''));

/** The section of a markdown text under the heading whose text is `seccion` (backticks aside), up to the next heading of the same or a higher level; undefined when there is no such heading. */
export function seccionDelSpec(texto: string, seccion: string): string | undefined {
	const buscado = claveDeTitulo(seccion);
	const lineas = texto.split('\n');
	let enCodigo = false;
	let desde: number | undefined;
	let nivel = 0;
	for (const [i, linea] of lineas.entries()) {
		if (/^\s*(```|~~~)/.test(linea)) enCodigo = !enCodigo;
		const titulo = enCodigo ? null : /^(#{1,6})\s+\S/.exec(linea);
		if (!titulo) continue;
		if (desde !== undefined && titulo[1].length <= nivel) return `${lineas.slice(desde, i).join('\n').replace(/\n+$/, '')}\n`;
		if (desde === undefined && claveDeTitulo(linea) === buscado) {
			desde = i;
			nivel = titulo[1].length;
		}
	}
	return desde === undefined ? undefined : lineas.slice(desde).join('\n');
}

function leerSpec(args: Argumentos): { datos: Record<string, unknown>; texto: string } {
	const seccion = parametro(args, 'seccion', 'string');
	const config = configActual();
	const archivo = config.paths.spec;
	const ruta = join(rutaDeCheckout(config, config.paths.mainCheckout), archivo);
	if (!existsSync(ruta)) invalido(`no encontré ${archivo}`);
	const completo = readFileSync(ruta, 'utf8');
	if (seccion === undefined) return { datos: { archivo, seccion: null, texto: completo }, texto: completo };
	const texto = seccionDelSpec(completo, seccion);
	if (texto === undefined) invalido(`no encontré la sección «${seccion}» en ${archivo}`);
	return { datos: { archivo, seccion: textoDeTitulo(seccion), texto }, texto };
}

/** A gates entry (spec «mcp: reads», the gates read): what the gate recorded on the checkout's current commit, and `verdeParaNext`. */
export interface EntradaDeGates {
	rol: string;
	estado: 'verde' | 'rojo' | 'sin resultado';
	commit?: string;
	paso?: string;
	mensaje?: string;
	verdeParaNext: boolean;
}

/** The message of a red record without its first line when that line only repeats the step. */
function mensajeDelRojo(rol: string, paso: string, falla: string): string {
	const lineas = falla.split('\n');
	return (lineas[0].startsWith(`GATE ${rol}: FALLA en ${paso}`) ? lineas.slice(1) : lineas).join('\n').trim();
}

/** The line's description of a role's gate result; `corto` abbreviates the commit in the role's checkout. */
function resultadoDelGate(e: EntradaDeGates, corto: (rol: string, commit: string) => string): string {
	if (e.estado === 'verde') return `verde en ${corto(e.rol, e.commit as string)}`;
	if (e.estado === 'rojo') return `rojo en ${corto(e.rol, e.commit as string)} (${e.paso}): ${(e.mensaje ?? '').replace(/\s*\n\s*/g, ' / ')}`;
	return 'sin resultado';
}

function leerGates(): { datos: Record<string, unknown>; texto: string } {
	const config = configActual();
	const { paquete, roles } = rolesJuzgados(config);
	const entradas = roles.map(({ rol, checkout, verdeParaNext }): EntradaDeGates => {
		const tmp = join(checkout, config.paths.tmp);
		const head = git(checkout, 'rev-parse', 'HEAD');
		const rojo = registroRojo(tmp, rol);
		if (head && commitDelSelloVerde(tmp, rol) === head) return { rol, estado: 'verde', commit: head, verdeParaNext };
		if (head && rojo?.commit === head) return { rol, estado: 'rojo', commit: head, paso: rojo.paso, mensaje: mensajeDelRojo(rol, rojo.paso, rojo.mensaje), verdeParaNext };
		return { rol, estado: 'sin resultado', verdeParaNext };
	});
	const corto = (rol: string, commit: string) => git(dondeTrabaja(config, rol), 'rev-parse', '--short', commit) || commit.slice(0, 7);
	const lineas = entradas.map((e) => `${e.rol}: ${resultadoDelGate(e, corto)} · ${e.verdeParaNext ? 'verde para next' : 'no verde para next'}`);
	const datos = { paquete: paquete ?? null, roles: entradas };
	if (lineas.length > 0) return { datos, texto: `${lineas.join('\n')}\n` };
	const mensaje = sinFeatureActiva(config.paths.tmp);
	return { datos: { ...datos, mensaje }, texto: `${mensaje}\n` };
}

function leerEtas(args: Argumentos): { datos: Record<string, unknown>; texto: string } {
	const rol = parametro(args, 'rol', 'string');
	const ultimas = parametro(args, 'ultimas', 'integer');
	const config = configActual();
	const argumentos = argumentosDeEta(config, [...(rol === undefined ? [] : [rol]), ...(ultimas === undefined ? [] : ['--ultimas', String(ultimas)])]);
	if (!argumentos) invalido('uso: bdd-pipeline eta [rol] [--ultimas N]');
	const eta = datosDeEta(config, argumentos.rol, argumentos.ultimas);
	const status = datosDeStatus(config, process.cwd());
	const etaPorRol = Object.fromEntries([...status.especificacion, ...status.implementacion].flatMap((l) => (l.eta === undefined ? [] : [[l.rol, l.eta]])));
	const texto = `${textoDeEta(eta)}\n${status.etaDeLaCadena.map((l) => `${l}\n`).join('')}`;
	return { datos: { ...eta, etaPorRol, etaDeLaCadena: status.etaDeLaCadena }, texto };
}

/** The complete lines of a log from the byte offset `desde`, and the offset after the last one (spec «mcp: reads», the progress cursor). */
export function lineasDesde(contenido: Buffer, desde: number): { lineas: string[]; cursor: number; reiniciado?: boolean } {
	const reiniciado = desde > contenido.length;
	const inicio = reiniciado ? 0 : desde;
	const resto = contenido.subarray(inicio);
	const fin = resto.lastIndexOf(0x0a);
	const lineas = fin < 0 ? [] : resto.subarray(0, fin).toString('utf8').split('\n');
	return { lineas, cursor: fin < 0 ? inicio : inicio + fin + 1, ...(reiniciado ? { reiniciado: true } : {}) };
}

/** The role a progreso.log line names (`HH:MM <rol>: …`); undefined for one that names none, as `mutate`'s. */
const rolDeLaLinea = (linea: string) => /^\d\d:\d\d ([^\s:]+): /.exec(linea)?.[1];

/** `lineasDesde` with only the lines of `rol`: the roles of a checkout share its log. A line that names no role goes with the last one named before it, and of `mutate`'s only the last count of each run is kept. */
function lineasDelRol(contenido: Buffer, rol: string, desde: number): ReturnType<typeof lineasDesde> {
	const leido = lineasDesde(contenido, desde);
	const anteriores = leido.reiniciado ? [] : contenido.subarray(0, desde).toString('utf8').split('\n');
	let actual = anteriores.map(rolDeLaLinea).findLast((r) => r !== undefined);
	const lineas = leido.lineas.filter((linea) => {
		actual = rolDeLaLinea(linea) ?? actual;
		return actual === rol;
	});
	return { ...leido, lineas: sinCuentasSuperadas(lineas) };
}

/** The lines without the `mutate` counts that a later one of the same run and file overtakes: it writes one per mutant, hundreds in a run. */
function sinCuentasSuperadas(lineas: string[]): string[] {
	/** From the end, the count seen last of each file and total in the current stretch of `mutate` lines. */
	const siguientes = new Map<string, number>();
	return lineas
		.toReversed()
		.filter((linea) => {
			const cuenta = /^\d\d:\d\d mutate (.+): (\d+)\/(\d+) mutantes\b/.exec(linea);
			if (!cuenta) {
				siguientes.clear();
				return true;
			}
			const clave = `${cuenta[1]}/${cuenta[3]}`;
			const hechos = Number(cuenta[2]);
			const superada = hechos < (siguientes.get(clave) ?? 0);
			siguientes.set(clave, hechos);
			return !superada;
		})
		.reverse();
}

function leerProgreso(args: Argumentos): { datos: Record<string, unknown>; texto: string } {
	const config = configActual();
	const uso = `uso: ${config.commands.follow} <${cadenaDe(config).join('|')}>`;
	const rol = requerido(args, 'rol', uso);
	if (!cadenaDe(config).includes(rol)) invalido(uso);
	const desde = parametro(args, 'desde', 'integer') ?? 0;
	if (desde < 0) invalido('el parámetro desde tiene que ser un entero desde 0');
	const log = join(dondeTrabaja(config, rol), config.paths.tmp, 'progreso.log');
	const leido = lineasDelRol(existsSync(log) ? readFileSync(log) : Buffer.alloc(0), rol, desde);
	return { datos: { rol, ...leido }, texto: leido.lineas.map((l) => `${l}\n`).join('') };
}

// --- Actions -----------------------------------------------------------------------------------------------

/** How a detached command ended: its exit code, everything it printed and the data it published; `enCurso` when it outlived the wait. */
export interface Ejecucion {
	codigo?: number;
	texto: string;
	datos?: Record<string, unknown>;
	enCurso?: boolean;
}

/**
 * Runs `comando` in `cwd`, detached and with its output in a file, so it runs to its end even if the server or the
 * session ends (a pipe would break with them). Waits for it up to `esperaMs` (forever when undefined).
 */
export function ejecutarDesacoplado(comando: string[], cwd: string, env: NodeJS.ProcessEnv, esperaMs?: number): Promise<Ejecucion> {
	const carpeta = mkdtempSync(join(tmpdir(), 'bdd-pipeline-mcp-'));
	const salida = join(carpeta, 'salida');
	const datos = join(carpeta, 'datos.json');
	const fd = openSync(salida, 'a');
	const hijo = spawn(comando[0], comando.slice(1), { cwd, detached: true, stdio: ['ignore', fd, fd], env: { ...env, [VARIABLE_DE_DATOS]: datos } });
	closeSync(fd);
	return new Promise((resolver) => {
		let plazo: NodeJS.Timeout | undefined;
		const terminar = (codigo: number) => {
			if (plazo) clearTimeout(plazo);
			const texto = readFileSync(salida, 'utf8');
			const publicados = existsSync(datos) ? (JSON.parse(readFileSync(datos, 'utf8')) as Record<string, unknown>) : undefined;
			rmSync(carpeta, { recursive: true });
			resolver({ codigo, texto, ...(publicados ? { datos: publicados } : {}) });
		};
		hijo.on('error', () => terminar(127));
		hijo.on('exit', (codigo, senal) => terminar(codigo ?? (senal ? 1 : 0)));
		if (esperaMs !== undefined) {
			plazo = setTimeout(() => {
				hijo.removeAllListeners('exit');
				// The command still writes there: its folder goes when it ends.
				hijo.on('exit', () => rmSync(carpeta, { recursive: true, force: true }));
				hijo.unref();
				resolver({ texto: '', enCurso: true });
			}, esperaMs);
		}
	});
}

/** Runs a CLI command for an action tool and shapes its result: the command's data plus `ok`, `codigo` and `texto`; `esperaMs` replaces the gate's 2 min wait. */
export async function accion(config: Config, args: string[], cwd: string, gate?: { rol: string }, esperaMs?: number): Promise<{ datos: Record<string, unknown>; texto: string }> {
	const env = { ...process.env, BDD_PIPELINE_CONFIG: config.archivo };
	const ejecucion = await ejecutarDesacoplado([process.execPath, CLI, ...args], cwd, env, gate ? (esperaMs ?? ESPERA_DEL_GATE_MS) : undefined);
	if (ejecucion.enCurso) {
		const texto = `El gate de ${gate?.rol} sigue corriendo (más de 2 min): su resultado queda en la lectura gates cuando termine.`;
		return { datos: { ok: false, enCurso: true, ...(gate ? { rol: gate.rol } : {}), texto }, texto };
	}
	const codigo = ejecucion.codigo as number;
	const datos: Record<string, unknown> = { ...(ejecucion.datos ?? {}), ok: codigo === 0, codigo, texto: ejecucion.texto };
	if (gate) datos.rol = gate.rol;
	if (codigo === 3) datos.bloqueado = true;
	if (codigo === 0) delete datos.paso;
	return { datos, texto: ejecucion.texto };
}

function rolDeGate(config: Config, args: Argumentos): string {
	const uso = `uso: ${config.commands.gate} <${Object.keys(config.gate.roles).join('|')}>`;
	const rol = requerido(args, 'rol', uso);
	if (!Object.hasOwn(config.gate.roles, rol)) invalido(uso);
	return rol;
}

const LECTURA = { lectura: true };

/** The server's tools, in the order `tools/list` gives them. */
export const HERRAMIENTAS: Herramienta[] = [
	{ nombre: 'estado', descripcion: 'El estado de la cadena: lo que imprime bdd-pipeline status.', propiedades: {}, ...LECTURA, llamar: async () => leerEstado() },
	{
		nombre: 'paquete',
		descripcion: 'El paquete de la feature que sigue next (el del worktree, si no el del checkout principal); con especificacion, el del checkout principal.',
		propiedades: { especificacion: { type: 'boolean', description: 'El paquete del checkout principal, como next --especificacion.' } },
		...LECTURA,
		llamar: async (args) => leerPaquete(args)
	},
	{
		nombre: 'spec',
		descripcion: 'El spec del proyecto (paths.spec), entero o la sección bajo un título.',
		propiedades: { seccion: { type: 'string', description: 'El texto de un título del spec, con o sin sus backticks.' } },
		...LECTURA,
		llamar: async (args) => leerSpec(args)
	},
	{ nombre: 'gates', descripcion: 'El último resultado del gate de cada rol de la cadena activa, y si su commit está verde para next.', propiedades: {}, ...LECTURA, llamar: async () => leerGates() },
	{
		nombre: 'etas',
		descripcion: 'Estimado contra real de cada rol (bdd-pipeline eta) y la ETA de la cadena con las esperas por vos.',
		propiedades: { rol: { type: 'string', description: 'Un rol de la cadena.' }, ultimas: { type: 'integer', description: 'Cuántas corridas por rol (5 por defecto).' } },
		...LECTURA,
		llamar: async (args) => leerEtas(args)
	},
	{
		nombre: 'progreso',
		descripcion: 'Las líneas del rol en el progreso.log, sin las de otros roles, desde el cursor desde (bytes); devuelve el cursor siguiente.',
		propiedades: { rol: { type: 'string', description: 'El rol.' }, desde: { type: 'integer', description: 'El cursor de la llamada anterior (0 por defecto).' } },
		requeridos: ['rol'],
		...LECTURA,
		llamar: async (args) => leerProgreso(args)
	},
	{
		nombre: 'next',
		descripcion: 'El rol siguiente y su prompt (bdd-pipeline next).',
		propiedades: {
			opus: { type: 'boolean', description: 'Escalar el modelo (--opus).' },
			especificacion: { type: 'boolean', description: 'La feature del checkout principal (--especificacion).' },
			autoSkip: { type: 'boolean', description: 'Saltear los roles que se pueden saltear (--auto-skip).' }
		},
		lectura: false,
		llamar: async (args) => {
			const opus = parametro(args, 'opus', 'boolean');
			const especificacion = parametro(args, 'especificacion', 'boolean');
			const autoSkip = parametro(args, 'autoSkip', 'boolean');
			const config = configActual();
			const opciones = [...(opus ? ['--opus'] : []), ...(especificacion ? ['--especificacion'] : []), ...(autoSkip ? ['--auto-skip'] : [])];
			return accion(config, ['next', ...opciones], process.cwd(), autoSkip ? { rol: 'los roles salteados' } : undefined);
		}
	},
	{
		nombre: 'gate',
		descripcion: 'Corre el gate del rol donde trabaja el rol (bdd-pipeline gate <rol>).',
		propiedades: { rol: { type: 'string', description: 'El rol.' } },
		requeridos: ['rol'],
		lectura: false,
		llamar: async (args) => {
			const config = configActual();
			const rol = rolDeGate(config, args);
			return accion(config, ['gate', rol], dondeTrabaja(config, rol), { rol });
		}
	},
	{
		nombre: 'skip',
		descripcion: 'Saltea un rol que no tiene nada que hacer, en el worktree compartido (bdd-pipeline skip <rol>).',
		propiedades: { rol: { type: 'string', description: 'El rol.' } },
		requeridos: ['rol'],
		lectura: false,
		llamar: async (args) => {
			const config = configActual();
			const rol = rolDeGate(config, args);
			return accion(config, ['skip', rol], rutaDeCheckout(config, config.paths.worktree), { rol });
		}
	},
	{
		nombre: 'reopen',
		descripcion: 'Reabre la cadena de implementación en un rol (bdd-pipeline reopen <rol>).',
		propiedades: { rol: { type: 'string', description: 'Un rol de implementación.' } },
		requeridos: ['rol'],
		lectura: false,
		llamar: async (args) => {
			const config = configActual();
			const uso = `uso: bdd-pipeline reopen <${config.roles.implementation.join('|')}>`;
			const rol = requerido(args, 'rol', uso);
			if (!config.roles.implementation.includes(rol)) invalido(uso);
			return accion(config, ['reopen', rol], process.cwd());
		}
	},
	{ nombre: 'merge', descripcion: 'Integra los roles paralelos en el worktree compartido (bdd-pipeline merge).', propiedades: {}, lectura: false, llamar: async () => accion(configActual(), ['merge'], process.cwd()) },
	{
		nombre: 'audit',
		descripcion: 'Audita la feature (bdd-pipeline audit [paquete]).',
		propiedades: { paquete: { type: 'string', description: 'La ruta de un paquete.' } },
		lectura: false,
		llamar: async (args) => {
			const paquete = parametro(args, 'paquete', 'string');
			return accion(configActual(), ['audit', ...(paquete === undefined ? [] : [paquete])], process.cwd());
		}
	},
	{ nombre: 'doctor', descripcion: 'Revisa la instalación del pipeline (bdd-pipeline doctor, sin --smoke).', propiedades: {}, lectura: false, llamar: async () => accion(configActual(), ['doctor'], process.cwd()) },
	{
		nombre: 'start',
		descripcion: 'Arranca la especificación de una feature (bdd-pipeline start <feature> [pedido]).',
		propiedades: { feature: { type: 'string', description: 'El nombre de la feature, en kebab-case.' }, pedido: { type: 'string', description: 'El pedido del usuario, textual.' } },
		requeridos: ['feature'],
		lectura: false,
		llamar: async (args) => {
			const feature = requerido(args, 'feature', USO_DE_START);
			const pedido = parametro(args, 'pedido', 'string');
			if (!NOMBRE_DE_FEATURE.test(feature)) invalido(USO_DE_START);
			return accion(configActual(), ['start', feature, ...(pedido === undefined ? [] : [pedido])], process.cwd());
		}
	},
	{ nombre: 'sync', descripcion: 'La sincronización final de la feature (bdd-pipeline sync).', propiedades: {}, lectura: false, llamar: async () => accion(configActual(), ['sync'], process.cwd()) }
];

/** The reads offered as resources, by URI; `progreso` is the template `bdd-pipeline://progreso/{rol}`. */
const RECURSOS = ['estado', 'paquete', 'spec', 'gates', 'etas'];
const PLANTILLA_DE_PROGRESO = 'bdd-pipeline://progreso/{rol}';

function herramienta(nombre: string): Herramienta {
	return HERRAMIENTAS.find((h) => h.nombre === nombre) ?? (() => {
		throw new ErrorDeProtocolo(METODO_DESCONOCIDO, `no hay una tool ${nombre}`);
	})();
}

async function leerRecurso(uri: string): Promise<unknown> {
	const progreso = /^bdd-pipeline:\/\/progreso\/([^/]+)$/.exec(uri);
	const nombre = /^bdd-pipeline:\/\/([a-z]+)$/.exec(uri)?.[1];
	const args = progreso ? { rol: decodeURIComponent(progreso[1]) } : {};
	if (!progreso && !(nombre && RECURSOS.includes(nombre))) invalido(`no hay un recurso ${uri}`);
	const { datos } = await herramienta(progreso ? 'progreso' : (nombre as string)).llamar(args);
	return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(datos) }] };
}

const definicionDeTool = (h: Herramienta) => ({
	name: h.nombre,
	description: h.descripcion,
	inputSchema: { type: 'object', properties: h.propiedades, ...(h.requeridos ? { required: h.requeridos } : {}) },
	annotations: { readOnlyHint: h.lectura }
});

/** The answer to one request (its `result`), or a protocol error thrown as ErrorDeProtocolo. */
export async function responder(metodo: string, params: Record<string, unknown>): Promise<unknown> {
	switch (metodo) {
		case 'initialize': {
			const pedida = params.protocolVersion;
			return {
				protocolVersion: typeof pedida === 'string' && VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
				capabilities: { tools: {}, resources: {} },
				serverInfo: { name: 'bdd-pipeline', version: VERSION },
				instructions: INSTRUCCIONES
			};
		}
		case 'ping':
			return {};
		case 'tools/list':
			return { tools: HERRAMIENTAS.map(definicionDeTool) };
		case 'tools/call': {
			const h = herramienta(String(params.name));
			const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as Argumentos) : {};
			const { datos, texto } = await h.llamar(args);
			return { content: [{ type: 'text', text: texto }], structuredContent: datos };
		}
		case 'resources/list':
			return { resources: RECURSOS.map((nombre) => ({ uri: `bdd-pipeline://${nombre}`, name: nombre, mimeType: 'application/json', description: herramienta(nombre).descripcion })) };
		case 'resources/templates/list':
			return { resourceTemplates: [{ uriTemplate: PLANTILLA_DE_PROGRESO, name: 'progreso', mimeType: 'application/json', description: herramienta('progreso').descripcion }] };
		case 'resources/read':
			return leerRecurso(String(params.uri));
		default:
			throw new ErrorDeProtocolo(METODO_DESCONOCIDO, `método desconocido: ${metodo}`);
	}
}

/** The answer to one line of input, or undefined for a notification (spec «mcp: the server», Methods). */
export async function atenderLinea(linea: string): Promise<object | undefined> {
	let mensaje: { id?: unknown; method?: unknown; params?: unknown };
	try {
		mensaje = JSON.parse(linea);
	} catch (error) {
		return { jsonrpc: '2.0', id: null, error: { code: ERROR_DE_JSON, message: `no es JSON válido: ${(error as Error).message}` } };
	}
	const esNotificacion = typeof mensaje !== 'object' || mensaje === null || !Object.hasOwn(mensaje, 'id');
	if (esNotificacion) return undefined;
	const id = mensaje.id;
	try {
		const params = typeof mensaje.params === 'object' && mensaje.params !== null ? (mensaje.params as Record<string, unknown>) : {};
		return { jsonrpc: '2.0', id, result: await responder(String(mensaje.method), params) };
	} catch (error) {
		const codigo = error instanceof ErrorDeProtocolo ? error.codigo : -32603;
		return { jsonrpc: '2.0', id, error: { code: codigo, message: (error as Error).message } };
	}
}

export function main(args: string[]): Promise<number> | number {
	if (args.length > 0) {
		console.error('uso: bdd-pipeline mcp');
		return 1;
	}
	// Anything a module prints by mistake goes to stderr: stdout carries only protocol messages.
	console.log = (...partes: unknown[]) => console.error(...partes);
	const entrada = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
	let cola: Promise<void> = Promise.resolve();
	entrada.on('line', (linea) => {
		if (linea.trim() === '') return;
		// One request at a time, in order: a read after a gate sees the gate's result.
		cola = cola.then(async () => {
			const respuesta = await atenderLinea(linea);
			if (respuesta) process.stdout.write(`${JSON.stringify(respuesta)}\n`);
		});
	});
	return new Promise((resolver) => entrada.on('close', () => cola.then(() => resolver(0))));
}
