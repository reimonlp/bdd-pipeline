// bdd-pipeline install — renders the role agents into the project's agents
// directory, wires the SubagentStop hook in `.claude/settings.json` and the MCP
// server in `.mcp.json` (see docs/commands.md, «install»). Run it from the project root.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, casa, expandir, type Config } from './config.ts';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
export const PLANTILLAS = join(RAIZ, 'templates/agents');
/**
 * The command the hook runs: this checkout's launcher. Under the user's home it
 * is written as `"$HOME/..."`, so a committed settings.json does not carry the
 * user name (the hook runs in a shell; quoted, since the home may have spaces).
 * Elsewhere, by absolute path.
 */
export function comandoDelHook(lanzador: string, home: string): string {
	if (!bajoElHome(lanzador, home)) return `${lanzador} hook`;
	return `"$HOME/${relative(home, lanzador)}" hook`;
}

function bajoElHome(lanzador: string, home: string): boolean {
	return home !== '' && home !== sep && lanzador.startsWith(home.endsWith(sep) ? home : `${home}${sep}`);
}

/** The MCP server's launcher in `.mcp.json` (spec «install: the MCP entry»): `${HOME}/<relative path>` under the user's home, else absolute. */
export function lanzadorDelMcp(lanzador: string, home: string): string {
	return bajoElHome(lanzador, home) ? `\${HOME}/${relative(home, lanzador)}` : lanzador;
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
	return { type: 'command', command: comandoDelHook(join(RAIZ, 'bdd-pipeline'), casa()), ...(timeout === undefined ? {} : { timeout }), ...(statusMessage === undefined ? {} : { statusMessage }) };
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

/** The shared file to write: unchanged text when it already holds the same data. */
function escrituraDe(ruta: string, actuales: Record<string, unknown>, nuevos: Record<string, unknown>): Escritura {
	const igual = existsSync(ruta) && JSON.stringify(nuevos) === JSON.stringify(actuales);
	return { ruta, texto: igual ? readFileSync(ruta, 'utf8') : `${JSON.stringify(nuevos, null, 2)}\n` };
}

function settingsNuevos(ruta: string, config: Config): Escritura {
	const actuales = leerJsonCompartido(ruta) as Settings;
	return escrituraDe(ruta, actuales, conectarHook(actuales, hookDe(config), config.hook.replaces ?? []));
}

/** `.mcp.json` with only `mcpServers.bdd-pipeline` added or replaced: every other server and key stays. */
function mcpNuevo(ruta: string): Escritura {
	const actuales = leerJsonCompartido(ruta);
	const servidores = typeof actuales.mcpServers === 'object' && actuales.mcpServers !== null ? (actuales.mcpServers as Record<string, unknown>) : {};
	const nuestro = { command: lanzadorDelMcp(join(RAIZ, 'bdd-pipeline'), casa()), args: ['mcp'] };
	return escrituraDe(ruta, actuales, { ...actuales, mcpServers: { ...servidores, 'bdd-pipeline': nuestro } });
}

export function main(): number {
	const config = cargarConfig();
	const proyecto = dirname(config.archivo);
	const agents = agentsDe(config);
	const roles = [...config.roles.specification, ...config.roles.implementation];
	// Everything is rendered and checked before the first write: a bad overlay leaves the project as it was.
	const agentes: Escritura[] = roles.map((rol) => {
		const plantilla = join(PLANTILLAS, `${rol}.md`);
		if (!existsSync(plantilla)) throw new Error(`bdd-pipeline: no hay plantilla para el rol ${rol} (${plantilla})`);
		const overlay = join(proyecto, agents.overlayDir, `${rol}.md`);
		const slots = existsSync(overlay) ? leerOverlay(readFileSync(overlay, 'utf8'), relative(proyecto, overlay)) : {};
		return { ruta: join(proyecto, config.paths.agents, `${rol}.md`), texto: renderizarAgente(config, rol, readFileSync(plantilla, 'utf8'), slots) };
	});
	const settings = join(proyecto, '.claude/settings.json');
	const escrituras = [...agentes, settingsNuevos(settings, config), mcpNuevo(join(proyecto, '.mcp.json'))];
	for (const { ruta, texto } of escrituras) {
		const nombre = relative(proyecto, ruta);
		if (existsSync(ruta) && readFileSync(ruta, 'utf8') === texto) {
			console.log(`sin cambios ${nombre}`);
			continue;
		}
		mkdirSync(dirname(ruta), { recursive: true });
		writeFileSync(ruta, texto);
		console.log(`escrito ${nombre}`);
	}
	return 0;
}
