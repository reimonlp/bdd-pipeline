// Steps that run the CLI in the chain features and check its output, files, branches and the install's `.mcp.json`.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { correr } from './comando.ts';
import { compartido, expandir, leerArbol, lineasDeLaSalida, ramas } from './contexto.ts';
import { git } from './proyecto.ts';
import { CLI, scenarioDir, type StepDefinition, type World } from './world.ts';

function conLaLinea(world: World, que: string, coincide: (linea: string) => boolean): void {
	const lineas = lineasDeLaSalida(world);
	if (!lineas.some(coincide)) throw new Error(`ninguna línea ${que}:\n${lineas.join('\n')}`);
}

function primeraLinea(texto: string): string {
	return texto.split('\n')[0];
}

function leerEn(raiz: string, ruta: string): string {
	const archivo = join(raiz, ruta);
	if (!existsSync(archivo)) throw new Error(`"${ruta}" no existe en ${raiz}`);
	return readFileSync(archivo, 'utf8');
}

interface ConfigMcp {
	mcpServers?: Record<string, { command?: string; args?: string[] }>;
	[clave: string]: unknown;
}

function leerMcp(world: World, ruta: string): ConfigMcp {
	return JSON.parse(leerEn(world.dir, ruta)) as ConfigMcp;
}

function servidor(world: World, ruta: string, nombre: string): { command?: string; args?: string[] } {
	const entrada = leerMcp(world, ruta).mcpServers?.[nombre];
	if (!entrada) throw new Error(`"${ruta}" no declara el servidor "${nombre}": ${leerEn(world.dir, ruta)}`);
	return entrada;
}

function argumentosIguales(entrada: { args?: string[] }, args: string): void {
	const esperados = args.split(',').map((a) => a.trim());
	if (JSON.stringify(entrada.args) !== JSON.stringify(esperados)) throw new Error(`los argumentos son ${JSON.stringify(entrada.args)}, esperaba ${JSON.stringify(esperados)}`);
}

/** The launcher a command names, with `${HOME}` expanded as the run saw it. */
function lanzadorDe(world: World, comando: string): string {
	return realpathSync(comando.replaceAll('${HOME}', world.home ?? process.env.HOME ?? ''));
}

function escribirMcp(world: World, cambio: (config: ConfigMcp) => void): void {
	const ruta = join(world.dir, '.mcp.json');
	const config: ConfigMcp = existsSync(ruta) ? (JSON.parse(readFileSync(ruta, 'utf8')) as ConfigMcp) : {};
	cambio(config);
	writeFileSync(ruta, `${JSON.stringify(config, null, 2)}\n`);
}

function instalar(world: World, home: string): void {
	world.home = home;
	correr(world, 'install', [], { env: { HOME: home } });
}

function salidaCompleta(world: World): string {
	return `${world.last?.stdout ?? ''}${world.last?.stderr ?? ''}`;
}

export const pasosDeSalida: StepDefinition[] = [
	{
		pattern: /^I run "bdd-pipeline install" with HOME set to the directory of the launcher under test$/,
		run(world) {
			instalar(world, dirname(CLI));
		}
	},
	{
		pattern: /^I run "bdd-pipeline install" with HOME set to a directory that does not hold the launcher under test$/,
		run(world) {
			instalar(world, scenarioDir('bdd-pipeline-acceptance-home-'));
		}
	},
	{
		pattern: /^the command printed nothing$/,
		run(world) {
			if (salidaCompleta(world) !== '') throw new Error(`el comando imprimió:\n${salidaCompleta(world)}`);
		}
	},
	{
		pattern: /^the first output line is "([^"]*)"$/,
		run(world, linea) {
			const real = primeraLinea(salidaCompleta(world));
			if (real !== expandir(world, linea)) throw new Error(`la primera línea es ${JSON.stringify(real)}, esperaba ${JSON.stringify(expandir(world, linea))}`);
		}
	},
	{
		pattern: /^the last output line is "([^"]*)"$/,
		run(world, linea) {
			const real = lineasDeLaSalida(world).filter((l) => l.trim() !== '').at(-1);
			if (real !== expandir(world, linea)) throw new Error(`la última línea es ${JSON.stringify(real)}, esperaba ${JSON.stringify(expandir(world, linea))}`);
		}
	},
	{
		pattern: /^the output has a line starting with "([^"]*)"$/,
		run(world, prefijo) {
			const esperado = expandir(world, prefijo);
			conLaLinea(world, `empieza con ${JSON.stringify(esperado)}`, (l) => l.startsWith(esperado));
		}
	},
	{
		pattern: /^the output has a line containing "([^"]*)"$/,
		run(world, texto) {
			const esperado = expandir(world, texto);
			conLaLinea(world, `contiene ${JSON.stringify(esperado)}`, (l) => l.includes(esperado));
		}
	},
	{
		pattern: /^no file of the project or its worktree changed$/,
		run(world) {
			if (!world.antes) throw new Error('ningún comando corrió antes');
			// A call the server refused did nothing to write: that nothing changed says nothing about the tool.
			if (world.respuesta?.error) throw new Error(`la llamada MCP contestó con un error: ${JSON.stringify(world.respuesta.error)}`);
			const antes = world.antes;
			const ahora = new Map<string, string>();
			leerArbol(world.dir, ahora);
			if (world.worktree) leerArbol(world.worktree, ahora);
			const cambios = [
				...[...ahora].filter(([ruta, texto]) => antes.get(ruta) !== texto).map(([ruta]) => (antes.has(ruta) ? `cambió ${ruta}` : `apareció ${ruta}`)),
				...[...antes].filter(([ruta]) => !ahora.has(ruta)).map(([ruta]) => `desapareció ${ruta}`)
			];
			if (cambios.length > 0) throw new Error(`cambiaron archivos:\n${cambios.join('\n')}`);
		}
	},
	{
		pattern: /^the first line of "([^"]+)" is "([^"]*)"$/,
		run(world, ruta, texto) {
			const real = primeraLinea(leerEn(world.dir, ruta));
			if (real !== expandir(world, texto)) throw new Error(`la primera línea de "${ruta}" es ${JSON.stringify(real)}, esperaba ${JSON.stringify(texto)}`);
		}
	},
	{
		pattern: /^the first line of the worktree's "([^"]+)" is "([^"]*)"$/,
		run(world, ruta, texto) {
			const real = primeraLinea(leerEn(compartido(world), ruta));
			if (real !== expandir(world, texto)) throw new Error(`la primera línea de "${ruta}" en el worktree es ${JSON.stringify(real)}, esperaba ${JSON.stringify(texto)}`);
		}
	},
	{
		pattern: /^the worktree's "([^"]+)" has the line "([^"]*)"$/,
		run(world, ruta, linea) {
			const lineas = leerEn(compartido(world), ruta).split('\n');
			if (!lineas.includes(expandir(world, linea))) throw new Error(`"${ruta}" del worktree no tiene la línea ${JSON.stringify(linea)}:\n${lineas.join('\n')}`);
		}
	},
	{
		pattern: /^"([^"]+)" does not exist$/,
		run(world, ruta) {
			if (existsSync(join(world.dir, ruta))) throw new Error(`"${ruta}" existe`);
		}
	},
	{
		pattern: /^the worktree has no "([^"]+)"$/,
		run(world, ruta) {
			if (existsSync(join(compartido(world), ruta))) throw new Error(`el worktree tiene "${ruta}"`);
		}
	},
	{
		pattern: /^the text of "([^"]+)" does not contain "([^"]+)"$/,
		run(world, ruta, texto) {
			if (leerEn(world.dir, ruta).includes(expandir(world, texto))) throw new Error(`"${ruta}" contiene ${JSON.stringify(texto)}`);
		}
	},
	{
		pattern: /^the main checkout's timing record has an estimate for ([\w-]+)$/,
		run(world, rol) {
			const registro = leerEn(world.dir, 'tmp/tiempos.jsonl')
				.split('\n')
				.filter(Boolean)
				.map((l) => JSON.parse(l) as { tipo?: string; rol?: string });
			if (!registro.some((r) => r.tipo === 'estimado' && r.rol === rol)) throw new Error(`tiempos.jsonl no tiene un estimado de ${rol}`);
		}
	},
	{
		pattern: /^the worktree's last commit says "([^"]*)"$/,
		run(world, linea) {
			const mensaje = git(compartido(world), 'log', '-1', '--format=%B').split('\n');
			if (!mensaje.includes(expandir(world, linea))) throw new Error(`el último commit del worktree no dice ${JSON.stringify(linea)}:\n${mensaje.join('\n')}`);
		}
	},
	{
		pattern: /^the branches "([^"]+)" and "([^"]+)" are at the same commit$/,
		run(world, uno, otro) {
			const a = git(world.dir, 'rev-parse', uno);
			const b = git(world.dir, 'rev-parse', otro);
			if (a !== b) throw new Error(`${uno} está en ${a} y ${otro} en ${b}`);
		}
	},
	{
		pattern: /^the branches "([^"]+)" and "([^"]+)" did not move$/,
		run(world, uno, otro) {
			const ahora = ramas(world);
			for (const rama of [uno, otro]) {
				if (ahora.get(rama) !== world.ramasAntes?.get(rama)) throw new Error(`${rama} se movió de ${world.ramasAntes?.get(rama)} a ${ahora.get(rama)}`);
			}
		}
	},
	{
		pattern: /^the branch "([^"]+)" has the commit "([^"]*)"$/,
		run(world, rama, asunto) {
			const asuntos = git(world.dir, 'log', '--format=%s', rama).split('\n');
			if (!asuntos.includes(asunto)) throw new Error(`${rama} no tiene el commit ${JSON.stringify(asunto)}:\n${asuntos.join('\n')}`);
		}
	},
	{
		pattern: /^the main checkout has no merge in progress$/,
		run(world) {
			const ruta = git(world.dir, 'rev-parse', '--git-path', 'MERGE_HEAD');
			if (existsSync(join(world.dir, ruta))) throw new Error('el checkout principal tiene un merge en curso');
		}
	},
	{
		pattern: /^"([^"]+)" declares the server "([^"]+)" with the command "([^"]*)" and the arguments "([^"]*)"$/,
		run(world, ruta, nombre, comando, args) {
			const entrada = servidor(world, ruta, nombre);
			if (entrada.command !== comando) throw new Error(`el comando es ${JSON.stringify(entrada.command)}, esperaba ${JSON.stringify(comando)}`);
			argumentosIguales(entrada, args);
		}
	},
	{
		pattern: /^"([^"]+)" declares the server "([^"]+)" with the absolute path of the launcher under test and the arguments "([^"]*)"$/,
		run(world, ruta, nombre, args) {
			const entrada = servidor(world, ruta, nombre);
			if (!entrada.command?.startsWith('/') || realpathSync(entrada.command) !== realpathSync(CLI)) throw new Error(`el comando es ${JSON.stringify(entrada.command)}, esperaba la ruta absoluta de ${CLI}`);
			argumentosIguales(entrada, args);
		}
	},
	{
		pattern: /^"([^"]+)" declares the server "([^"]+)" running the launcher under test with the arguments "([^"]*)"$/,
		run(world, ruta, nombre, args) {
			const entrada = servidor(world, ruta, nombre);
			if (!entrada.command || lanzadorDe(world, entrada.command) !== realpathSync(CLI)) throw new Error(`el comando ${JSON.stringify(entrada.command)} no lanza ${CLI}`);
			argumentosIguales(entrada, args);
		}
	},
	{
		pattern: /^"([^"]+)" still declares the server "([^"]+)" with the command "([^"]*)"$/,
		run(world, ruta, nombre, comando) {
			const entrada = servidor(world, ruta, nombre);
			if (entrada.command !== comando) throw new Error(`el comando es ${JSON.stringify(entrada.command)}, esperaba ${JSON.stringify(comando)}`);
		}
	},
	{
		pattern: /^"([^"]+)" still has the top-level key "([^"]+)" with the text "([^"]*)"$/,
		run(world, ruta, clave, texto) {
			const real = leerMcp(world, ruta)[clave];
			if (real !== texto) throw new Error(`"${clave}" es ${JSON.stringify(real)}, esperaba ${JSON.stringify(texto)}`);
		}
	},
	{
		pattern: /^"([^"]+)" already declares the server "([^"]+)" with the command "([^"]*)"$/,
		run(world, ruta, nombre, comando) {
			if (ruta !== '.mcp.json') throw new Error(`solo conozco .mcp.json, no "${ruta}"`);
			escribirMcp(world, (config) => {
				config.mcpServers = { ...config.mcpServers, [nombre]: { command: comando } };
			});
		}
	},
	{
		pattern: /^"([^"]+)" already has the top-level key "([^"]+)" with the text "([^"]*)"$/,
		run(world, ruta, clave, texto) {
			if (ruta !== '.mcp.json') throw new Error(`solo conozco .mcp.json, no "${ruta}"`);
			escribirMcp(world, (config) => {
				config[clave] = texto;
			});
		}
	},
	{
		pattern: /^the tools line of "([^"]+)" lists exactly the bdd-pipeline tools "([^"]*)"$/,
		run(world, ruta, nombres) {
			const linea = leerEn(world.dir, ruta).split('\n').find((l) => l.startsWith('tools:'));
			if (!linea) throw new Error(`"${ruta}" no tiene una línea tools:`);
			const reales = linea.slice('tools:'.length).split(',').map((t) => t.trim()).filter((t) => t.startsWith('mcp__bdd-pipeline__')).sort();
			const esperadas = nombres.split(',').map((t) => t.trim()).sort();
			if (JSON.stringify(reales) !== JSON.stringify(esperadas)) throw new Error(`las tools de bdd-pipeline en "${ruta}" son ${reales.join(', ')}; esperaba ${esperadas.join(', ')}`);
		}
	}
];
