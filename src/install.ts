// bdd-pipeline install [--agent claude|opencode|antigravity] — installs the pipeline's
// access for one agent: its role agents, the gate at stop and the MCP server's entry
// (see docs/commands.md, «install»). What is particular to OpenCode and Antigravity
// lives in install-opencode.ts and install-antigravity.ts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, casa, esObjeto, expandir, relativaAlHome, type Config } from './config.ts';
import { camposDeAntigravity, hookDeAntigravity, mcpDeAntigravity } from './install-antigravity.ts';
import { camposDeOpencode, mcpDeOpencode, modelosDeOpencode, pluginDeOpencode } from './install-opencode.ts';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const LANZADOR = join(RAIZ, 'bdd-pipeline');
export const PLANTILLAS = join(RAIZ, 'templates/agents');
const PLUGIN_DE_OPENCODE = join(RAIZ, 'templates/opencode/bdd-pipeline.ts');
const USO = 'uso: bdd-pipeline install [--agent claude|opencode|antigravity]';

/**
 * The command the hook runs: this checkout's launcher. Under the user's home it
 * is written as `"$HOME/..."`, so a committed settings.json does not carry the
 * user name (the hook runs in a shell; quoted, since the home may have spaces).
 * Elsewhere, by absolute path.
 */
export function comandoDelHook(lanzador: string, home: string): string {
	const relativa = relativaAlHome(lanzador, home);
	return relativa === undefined ? `${lanzador} hook` : `"$HOME/${relativa}" hook`;
}

/** The MCP server's launcher in `.mcp.json` (spec «install: the MCP entry»): `${HOME}/<relative path>` under the user's home, else absolute. */
export function lanzadorDelMcp(lanzador: string, home: string): string {
	const relativa = relativaAlHome(lanzador, home);
	return relativa === undefined ? lanzador : `\${HOME}/${relativa}`;
}

/** Any `bdd-pipeline hook` command, wherever that checkout lives: it is this command's own entry. */
export const PROPIO = /(^|[/"'\s])bdd-pipeline["']?\s+hook\s*$/;
const MARCA = /^<!-- slot: ([\w-]+) -->$/;

/**
 * An overlay is a list of slots: a line `<!-- slot: name -->`, then its value up
 * to the next slot line or the end of the file, without its last newline.
 */
export function leerOverlay(texto: string, archivo: string): Record<string, string> {
	const slots: Record<string, string> = {};
	let actual: string | undefined;
	let lineas: string[] = [];
	const cerrar = () => {
		if (actual !== undefined) slots[actual] = lineas.join('\n');
	};
	for (const linea of texto.replace(/\n$/, '').split('\n')) {
		const marca = MARCA.exec(linea);
		if (marca) {
			cerrar();
			if (Object.hasOwn(slots, marca[1])) throw new Error(`bdd-pipeline: ${archivo} define dos veces el slot ${marca[1]}`);
			[actual, lineas] = [marca[1], []];
		} else if (actual === undefined) {
			if (linea.trim() !== '') throw new Error(`bdd-pipeline: ${archivo} tiene texto fuera de un slot («${linea}»); cada valor va después de una línea <!-- slot: nombre -->`);
		} else lineas.push(linea);
	}
	cerrar();
	return slots;
}

/** One role's agent: its template with the config, `agents.vars` and the role's overlay slots. */
export function renderizarAgente(config: Config, rol: string, plantilla: string, slots: Record<string, string>): string {
	const agents = agentsDe(config);
	const agente = agents.roles[rol];
	if (!agente) throw new Error(`bdd-pipeline: agents.roles no tiene ${rol} (model y effort)`);
	const repetidos = Object.keys(slots).filter((s) => Object.hasOwn(agents.vars, s));
	if (repetidos.length > 0) throw new Error(`bdd-pipeline: el overlay de ${rol} redefine agents.vars: ${repetidos.join(', ')}`);
	try {
		return expandir(plantilla, { ...config, role: rol, agent: agente, vars: { ...agents.vars, ...slots } });
	} catch (error) {
		throw new Error(`${(error as Error).message} (agente ${rol}: definilo en agents.vars o en su overlay)`);
	}
}

function agentsDe(config: Config): NonNullable<Config['agents']> {
	if (!config.agents) throw new Error(`bdd-pipeline: a ${config.archivo} le falta la sección agents (requerida por install)`);
	return config.agents;
}

type Hook = { type?: string; command?: string; [clave: string]: unknown };
type Grupo = { matcher?: string; hooks?: Hook[]; [clave: string]: unknown };
type Settings = { hooks?: Record<string, Grupo[] | undefined>; [clave: string]: unknown };

/**
 * The settings with exactly one SubagentStop entry of ours: the first own or
 * replaced entry is swapped in place, any other is dropped (and a group left
 * empty with it), and with none it is appended as a new group.
 */
export function conectarHook(settings: Settings, nuestro: Hook, reemplaza: string[]): Settings {
	const esNuestro = (h: Hook) => typeof h.command === 'string' && (PROPIO.test(h.command) || reemplaza.includes(h.command));
	let puesto = false;
	const grupos: Grupo[] = [];
	for (const grupo of settings.hooks?.SubagentStop ?? []) {
		if (!Array.isArray(grupo.hooks) || !grupo.hooks.some(esNuestro)) {
			grupos.push(grupo);
			continue;
		}
		const hooks = grupo.hooks.flatMap((h) => {
			if (!esNuestro(h)) return [h];
			if (puesto) return [];
			puesto = true;
			return [nuestro];
		});
		if (hooks.length > 0) grupos.push({ ...grupo, hooks });
	}
	if (!puesto) grupos.push({ hooks: [nuestro] });
	return { ...settings, hooks: { ...settings.hooks, SubagentStop: grupos } };
}

function hookDe(config: Config): Hook {
	const { timeout, statusMessage } = config.hook;
	return { type: 'command', command: comandoDelHook(LANZADOR, casa()), ...(timeout === undefined ? {} : { timeout }), ...(statusMessage === undefined ? {} : { statusMessage }) };
}

type Escritura = { ruta: string; texto: string };

/** A JSON file the user shares with us: `{}` when it does not exist; one that is not valid JSON is never touched. */
function leerJsonCompartido(ruta: string): Record<string, unknown> {
	if (!existsSync(ruta)) return {};
	try {
		return JSON.parse(readFileSync(ruta, 'utf8'));
	} catch (error) {
		throw new Error(`bdd-pipeline: ${ruta} no es JSON válido, no lo toco: ${(error as Error).message}`);
	}
}

const enJson = (datos: object) => `${JSON.stringify(datos, null, 2)}\n`;

/** The shared file to write: unchanged text when it already holds the same data. */
function escrituraDe(ruta: string, actuales: Record<string, unknown>, nuevos: Record<string, unknown>): Escritura {
	const igual = existsSync(ruta) && JSON.stringify(nuevos) === JSON.stringify(actuales);
	return { ruta, texto: igual ? readFileSync(ruta, 'utf8') : enJson(nuevos) };
}

function settingsNuevos(ruta: string, config: Config): Escritura {
	const actuales = leerJsonCompartido(ruta) as Settings;
	return escrituraDe(ruta, actuales, conectarHook(actuales, hookDe(config), config.hook.replaces ?? []));
}

/** `datos` with only `bdd-pipeline` added or replaced in the object under `claves` (created when missing): every other key stays. */
function conServidor(datos: Record<string, unknown>, claves: string[], servidor: object): Record<string, unknown> {
	const [clave, ...resto] = claves;
	if (clave === undefined) return { ...datos, 'bdd-pipeline': servidor };
	const interior = datos[clave];
	return { ...datos, [clave]: conServidor(esObjeto(interior) ? interior : {}, resto, servidor) };
}

/** The agent's MCP config file with our server's entry under `claves`. */
function mcpNuevo(ruta: string, claves: string[], servidor: object): Escritura {
	const actuales = leerJsonCompartido(ruta);
	return escrituraDe(ruta, actuales, conServidor(actuales, claves, servidor));
}

/** A role's agent as Claude's: the template already rendered. */
interface AgenteDeRol {
	rol: string;
	texto: string;
}

function agentesDeRol(config: Config, proyecto: string): AgenteDeRol[] {
	const { overlayDir } = agentsDe(config);
	return [...config.roles.specification, ...config.roles.implementation].map((rol) => {
		const plantilla = join(PLANTILLAS, `${rol}.md`);
		if (!existsSync(plantilla)) throw new Error(`bdd-pipeline: no hay plantilla para el rol ${rol} (${plantilla})`);
		const overlay = join(proyecto, overlayDir, `${rol}.md`);
		const slots = existsSync(overlay) ? leerOverlay(readFileSync(overlay, 'utf8'), relative(proyecto, overlay)) : {};
		return { rol, texto: renderizarAgente(config, rol, readFileSync(plantilla, 'utf8'), slots) };
	});
}

/**
 * Claude's rendered agent for another agent (spec «install --agent», «Role agents»): the same name, description and body, with
 * `campos` as the rest of the frontmatter. The description is quoted: unquoted, a `: ` in it would break the YAML, and the
 * agent would not load.
 */
export function traducirAgente(texto: string, campos: string[]): string {
	const [, frontmatter, cuerpo] = /^---\n(.*?)\n---\n(.*)$/s.exec(texto)!;
	const campo = (clave: string) => new RegExp(`^${clave}: (.*)$`, 'm').exec(frontmatter)![1];
	return ['---', `name: ${campo('name')}`, `description: ${JSON.stringify(campo('description'))}`, ...campos, '---', cuerpo].join('\n');
}

/** The role agents translated for another agent, in its `agents` directory; `camposDe` gives the rest of each role's frontmatter. */
function agentesTraducidos(directorio: string, agentes: AgenteDeRol[], camposDe: (rol: string) => string[]): Escritura[] {
	return agentes.map(({ rol, texto }) => ({ ruta: join(directorio, 'agents', `${rol}.md`), texto: traducirAgente(texto, camposDe(rol)) }));
}

/** The files of one agent's install, in output order: the role agents, the stop wiring, the MCP config. */
type Instalador = (config: Config, proyecto: string, agentes: AgenteDeRol[]) => Escritura[];

const INSTALADORES: Record<string, Instalador> = {
	claude: (config, proyecto, agentes) => [
		...agentes.map(({ rol, texto }) => ({ ruta: join(proyecto, config.paths.agents, `${rol}.md`), texto })),
		settingsNuevos(join(proyecto, '.claude/settings.json'), config),
		mcpNuevo(join(proyecto, '.mcp.json'), ['mcpServers'], { command: lanzadorDelMcp(LANZADOR, casa()), args: ['mcp'] })
	],
	opencode: (config, proyecto, agentes) => {
		const directorio = join(proyecto, '.opencode');
		const modelos = modelosDeOpencode(agentsDe(config).opencodeModels, agentes.map(({ rol }) => rol));
		const soloJsonc = !existsSync(join(directorio, 'opencode.json')) && existsSync(join(directorio, 'opencode.jsonc'));
		return [
			...agentesTraducidos(directorio, agentes, (rol) => camposDeOpencode(modelos[rol])),
			{ ruta: join(directorio, 'plugins/bdd-pipeline.ts'), texto: pluginDeOpencode(readFileSync(PLUGIN_DE_OPENCODE, 'utf8'), LANZADOR, casa()) },
			mcpNuevo(join(directorio, soloJsonc ? 'opencode.jsonc' : 'opencode.json'), ['mcp', 'servers'], mcpDeOpencode(LANZADOR, casa()))
		];
	},
	antigravity: (config, proyecto, agentes) => {
		const directorio = join(proyecto, '.agents');
		const { roles } = agentsDe(config);
		const mcp = mcpDeAntigravity(LANZADOR, casa());
		const comando = comandoDelHook(LANZADOR, casa());
		return [
			...agentesTraducidos(directorio, agentes, (rol) => camposDeAntigravity(rol, roles[rol].model, mcp)),
			...agentes.map(({ rol }) => ({ ruta: join(directorio, 'hooks', `${rol}.json`), texto: enJson(hookDeAntigravity(comando, rol, config.hook.timeout)) })),
			mcpNuevo(join(directorio, 'mcp_config.json'), ['mcpServers'], mcp)
		];
	}
};

/** The agent `install` was asked for (`claude` without arguments), or undefined when the arguments are not valid. */
function agentePedido(args: string[]): string | undefined {
	if (args.length === 0) return 'claude';
	const [opcion, agente] = args;
	return args.length === 2 && opcion === '--agent' && Object.hasOwn(INSTALADORES, agente) ? agente : undefined;
}

function escribir(proyecto: string, { ruta, texto }: Escritura): void {
	const nombre = relative(proyecto, ruta);
	if (existsSync(ruta) && readFileSync(ruta, 'utf8') === texto) {
		console.log(`sin cambios ${nombre}`);
		return;
	}
	mkdirSync(dirname(ruta), { recursive: true });
	writeFileSync(ruta, texto);
	console.log(`escrito ${nombre}`);
}

export function main(args: string[] = []): number {
	const agente = agentePedido(args);
	if (!agente) {
		console.error(USO);
		return 1;
	}
	const config = cargarConfig();
	const proyecto = dirname(config.archivo);
	// Everything is rendered and checked before the first write: a bad file leaves the project as it was.
	const escrituras = INSTALADORES[agente](config, proyecto, agentesDeRol(config, proyecto));
	for (const escritura of escrituras) escribir(proyecto, escritura);
	return 0;
}
