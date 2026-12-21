// Steps of the install features: the runs of `install` for each agent and the exact shape of the files they write.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { correr } from './comando.ts';
import { cambiosDeArchivos, expandir, leerEn, lineasDeLaSalida } from './contexto.ts';
import { esMapa, exigirIgual, partirAgente, type Dato } from './frontmatter.ts';
import { CLI, scenarioDir, type StepDefinition, type World } from './world.ts';

const lista = (texto: string): string[] => texto.split(',').map((e) => e.trim());
const ordenada = (textos: unknown[]): string[] => textos.map(String).sort();

function agente(world: World, ruta: string): ReturnType<typeof partirAgente> {
	try {
		return partirAgente(leerEn(world.dir, ruta));
	} catch (error) {
		throw new Error(`"${ruta}": ${(error as Error).message}`);
	}
}

function campo(world: World, ruta: string, clave: string): Dato {
	const { campos } = agente(world, ruta);
	if (!Object.hasOwn(campos, clave)) throw new Error(`el frontmatter de "${ruta}" no tiene "${clave}": ${Object.keys(campos).join(', ')}`);
	return campos[clave];
}

const leerJson = (world: World, ruta: string): unknown => JSON.parse(leerEn(world.dir, ruta));
const jsonEsperado = (world: World, texto: string): unknown => JSON.parse(expandir(world, texto));

/** The value at a dotted path of keys and list positions. */
function enRuta(world: World, archivo: string, camino: string): unknown {
	return camino.split('.').reduce<unknown>((actual, parte) => {
		if (typeof actual !== 'object' || actual === null || !Object.hasOwn(actual, parte)) throw new Error(`"${archivo}" no tiene "${camino}" (falta "${parte}"): ${leerEn(world.dir, archivo)}`);
		return (actual as Record<string, unknown>)[parte];
	}, leerJson(world, archivo));
}

function homeDe(world: World): string {
	if (!world.home) throw new Error('ningún comando corrió con un HOME del escenario');
	return world.home;
}

function instalarConHome(world: World, opciones: string, home: string): void {
	world.home = home;
	correr(world, 'install', opciones.split(' ').filter(Boolean));
}

/** The actions the `permissions` of an OpenCode agent name. */
function permisos(world: World, ruta: string): { [clave: string]: Dato }[] {
	const entradas = campo(world, ruta, 'permissions');
	if (!Array.isArray(entradas) || !entradas.every(esMapa)) throw new Error(`permissions de "${ruta}" no es una lista de reglas: ${JSON.stringify(entradas)}`);
	return entradas;
}

function toolsNegadas(world: World): string[] {
	if (!world.toolsNegadas) throw new Error('ningún paso leyó antes el servidor MCP de un agente');
	return world.toolsNegadas;
}

/** Runs `comando` in a shell whose HOME has a stub at the launcher's place, and returns the arguments of each run of the stub. */
function ejecucionesDelLanzador(world: World, comando: string): string[][] {
	const base = scenarioDir('bdd-pipeline-acceptance-otro-home-');
	const home = join(base, 'casa de ana');
	const registro = join(base, 'ejecuciones');
	const lanzador = join(home, relative(homeDe(world), CLI));
	mkdirSync(dirname(lanzador), { recursive: true });
	writeFileSync(lanzador, `#!/bin/sh\n{ printf '%s\\n' "$@"; echo; } >> '${registro}'\n`);
	chmodSync(lanzador, 0o755);
	const r = spawnSync('sh', ['-c', comando], { cwd: world.dir, encoding: 'utf8', input: '{}', env: { ...process.env, HOME: home }, timeout: 30_000 });
	if (r.status !== 0) throw new Error(`el comando ${JSON.stringify(comando)} salió con ${r.status}: ${r.stderr}`);
	if (!existsSync(registro)) return [];
	return readFileSync(registro, 'utf8').split('\n\n').filter(Boolean).map((corrida) => corrida.split('\n'));
}

export const pasosDeInstalacion: StepDefinition[] = [
	{
		pattern: /^I run "bdd-pipeline install" with the options "([^"]*)" and HOME set to the directory of the launcher under test$/,
		run(world, opciones) {
			instalarConHome(world, opciones, dirname(CLI));
		}
	},
	{
		pattern: /^I run "bdd-pipeline install" with the options "([^"]*)" and HOME set to the parent of the launcher's directory$/,
		run(world, opciones) {
			instalarConHome(world, opciones, dirname(dirname(CLI)));
		}
	},
	{
		pattern: /^I run "bdd-pipeline install" with the options "([^"]*)" and HOME set to a directory that does not hold the launcher under test$/,
		run(world, opciones) {
			instalarConHome(world, opciones, scenarioDir('bdd-pipeline-acceptance-home-'));
		}
	},
	{
		pattern: /^the files "([^"]+)" each contain "([^"]*)"$/,
		run(world, rutas, texto) {
			for (const ruta of lista(rutas)) {
				mkdirSync(dirname(join(world.dir, ruta)), { recursive: true });
				writeFileSync(join(world.dir, ruta), texto);
			}
		}
	},
	{
		pattern: /^the output lists, in this order, with "([^"]+)", exactly the files "([^"]+)"$/,
		run(world, estado, rutas) {
			exigirIgual('la salida', lineasDeLaSalida(world).filter((l) => l !== ''), lista(rutas).map((ruta) => `${estado} ${ruta}`));
		}
	},
	{
		pattern: /^the command changed only files under "([^"]+)"$/,
		run(world, prefijos) {
			// A prefix that names a directory ends in "/"; the others name one file.
			const permitido = (ruta: string) => lista(prefijos).some((p) => (p.endsWith('/') ? ruta.startsWith(p) : ruta === p));
			const ajenos = cambiosDeArchivos(world).filter(({ ruta }) => !permitido(relative(world.dir, ruta)));
			if (ajenos.length > 0) throw new Error(`el comando cambió archivos fuera de ${prefijos}:\n${ajenos.map((c) => `${c.que} ${c.ruta}`).join('\n')}`);
		}
	},
	{
		pattern: /^the frontmatter of "([^"]+)" has exactly the keys "([^"]+)"$/,
		run(world, ruta, claves) {
			exigirIgual(`las claves de "${ruta}"`, ordenada(Object.keys(agente(world, ruta).campos)), ordenada(lista(claves)));
		}
	},
	{
		pattern: /^the frontmatter of "([^"]+)" has "([^"]+)" set to "([^"]*)"$/,
		run(world, ruta, clave, valor) {
			exigirIgual(`"${clave}" de "${ruta}"`, campo(world, ruta, clave), valor);
		}
	},
	{
		pattern: /^the frontmatter of "([^"]+)" has "([^"]+)" set to the list "([^"]*)"$/,
		run(world, ruta, clave, valores) {
			exigirIgual(`"${clave}" de "${ruta}"`, campo(world, ruta, clave), lista(valores));
		}
	},
	{
		pattern: /^the frontmatter of "([^"]+)" has the same "([^"]+)" as "([^"]+)"$/,
		run(world, ruta, clave, otra) {
			exigirIgual(`"${clave}" de "${ruta}"`, campo(world, ruta, clave), campo(world, otra, clave));
		}
	},
	{
		pattern: /^the body of "([^"]+)" is the body of "([^"]+)"$/,
		run(world, ruta, otra) {
			exigirIgual(`el cuerpo de "${ruta}"`, agente(world, ruta).cuerpo, agente(world, otra).cuerpo);
		}
	},
	{
		pattern: /^the permissions of "([^"]+)" are exactly one entry with the resource "([^"]+)" and the effect "([^"]+)" for each action of "([^"]+)"$/,
		run(world, ruta, recurso, efecto, acciones) {
			const porAccion = (entradas: { [clave: string]: Dato }[]) => entradas.sort((a, b) => (String(a.action) < String(b.action) ? -1 : 1));
			exigirIgual(`permissions de "${ruta}"`, porAccion(permisos(world, ruta)), porAccion(lista(acciones).map((action) => ({ action, resource: recurso, effect: efecto }))));
		}
	},
	{
		pattern: /^the permissions of "([^"]+)" name none of the actions "([^"]+)"$/,
		run(world, ruta, acciones) {
			const nombradas = permisos(world, ruta).map((p) => p.action);
			exigirIgual(`permissions de "${ruta}" para esas acciones`, lista(acciones).filter((a) => nombradas.includes(a)), []);
		}
	},
	{
		pattern: /^the only MCP server in the frontmatter of "([^"]+)" is "([^"]+)", with the command and the arguments it has in "([^"]+)"$/,
		run(world, ruta, nombre, config) {
			const servidores = campo(world, ruta, 'mcpServers');
			if (!Array.isArray(servidores) || servidores.length !== 1 || !esMapa(servidores[0])) throw new Error(`mcpServers de "${ruta}" no es una lista con un servidor: ${JSON.stringify(servidores)}`);
			const { disabledTools, ...resto } = servidores[0];
			if (!Array.isArray(disabledTools)) throw new Error(`disabledTools de "${ruta}" no es una lista: ${JSON.stringify(disabledTools)}`);
			const { command, args } = enRuta(world, config, `mcpServers.${nombre}`) as { command: unknown; args: unknown };
			exigirIgual(`el servidor de "${ruta}"`, resto, { name: nombre, command, args });
			world.toolsNegadas = disabledTools.map(String);
		}
	},
	{
		pattern: /^that server's disabled tools are exactly "([^"]+)"$/,
		run(world, tools) {
			exigirIgual('disabledTools', ordenada(toolsNegadas(world)), ordenada(lista(tools)));
		}
	},
	{
		pattern: /^that server's disabled tools include none of "([^"]+)"$/,
		run(world, tools) {
			exigirIgual('disabledTools entre esas tools', lista(tools).filter((t) => toolsNegadas(world).includes(t)), []);
		}
	},
	{
		pattern: /^"([^"]+)" loads in Node with no package installed, and its default export has the id "([^"]+)" and a setup function$/,
		run(world, ruta, id) {
			const programa = 'const { default: p } = await import(process.argv[1]); process.stdout.write(JSON.stringify({ id: p?.id, setup: typeof p?.setup }));';
			const r = spawnSync(process.execPath, ['--input-type=module', '-e', programa, pathToFileURL(join(world.dir, ruta)).href], { cwd: world.dir, encoding: 'utf8', timeout: 30_000 });
			if (r.status !== 0) throw new Error(`Node no carga "${ruta}" (${r.status}):\n${r.stderr}`);
			exigirIgual(`el export default de "${ruta}"`, JSON.parse(r.stdout), { id, setup: 'function' });
		}
	},
	{
		pattern: /^the command at "([^"]+)" of "([^"]+)", run in a shell, runs the launcher under the user's HOME with the arguments "([^"]*)"$/,
		run(world, camino, ruta, argumentos) {
			const comando = enRuta(world, ruta, camino);
			if (typeof comando !== 'string') throw new Error(`"${camino}" de "${ruta}" no es un comando: ${JSON.stringify(comando)}`);
			exigirIgual('lo que corrió del lanzador', ejecucionesDelLanzador(world, comando), [argumentos.split(' ')]);
		}
	},
	{
		pattern: /^"([^"]+)" declares the local OpenCode server "([^"]+)" with the command "(.+)"$/,
		run(world, ruta, nombre, comando) {
			exigirIgual(`el servidor "${nombre}" de "${ruta}"`, enRuta(world, ruta, `mcp.servers.${nombre}`), { type: 'local', command: jsonEsperado(world, comando) });
		}
	},
	{
		pattern: /^"([^"]+)" declares the local OpenCode server "([^"]+)" with the absolute path of the launcher under test and the arguments "([^"]*)"$/,
		run(world, ruta, nombre, argumentos) {
			exigirIgual(`el servidor "${nombre}" de "${ruta}"`, enRuta(world, ruta, `mcp.servers.${nombre}`), { type: 'local', command: [CLI, ...lista(argumentos)] });
		}
	},
	{
		pattern: /^the JSON of "([^"]+)" has "([^"]+)" at "([^"]+)"$/,
		run(world, ruta, valor, camino) {
			exigirIgual(`"${camino}" de "${ruta}"`, enRuta(world, ruta, camino), jsonEsperado(world, valor));
		}
	},
	{
		pattern: /^the JSON of "([^"]+)" is exactly "([^"]+)"$/,
		run(world, ruta, valor) {
			exigirIgual(`"${ruta}"`, leerJson(world, ruta), jsonEsperado(world, valor));
		}
	},
	{
		pattern: /^the text of "([^"]+)" does not contain the HOME of the run$/,
		run(world, ruta) {
			if (leerEn(world.dir, ruta).includes(homeDe(world))) throw new Error(`"${ruta}" contiene ${homeDe(world)}`);
		}
	},
	{
		pattern: /^the text of "([^"]+)" contains the launcher's path relative to the HOME of the run$/,
		run(world, ruta) {
			const relativa = relative(homeDe(world), CLI);
			if (!leerEn(world.dir, ruta).includes(relativa)) throw new Error(`"${ruta}" no contiene ${relativa}`);
		}
	},
	{
		pattern: /^the text of "([^"]+)" contains the absolute path of the launcher under test$/,
		run(world, ruta) {
			if (!leerEn(world.dir, ruta).includes(CLI)) throw new Error(`"${ruta}" no contiene ${CLI}`);
		}
	},
	{
		// Only for a run whose HOME the scenario made, which starts empty.
		pattern: /^nothing was written under the HOME of the run$/,
		run(world) {
			exigirIgual('lo que hay en el HOME', readdirSync(homeDe(world)), []);
		}
	}
];
