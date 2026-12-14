// When and Then steps: run the CLI under test and check its output, exit code, files and commits.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runCli, type Opciones, type StepDefinition, type World } from './world.ts';

/** Every regular file under `raiz` (skipping git's own data), by absolute path. */
function leerArbol(raiz: string, destino: Map<string, string>): void {
	for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
		if (entrada.name === '.git' || entrada.name === 'node_modules') continue;
		const ruta = join(raiz, entrada.name);
		if (entrada.isDirectory()) leerArbol(ruta, destino);
		else if (entrada.isFile()) destino.set(ruta, readFileSync(ruta, 'utf8'));
	}
}

function head(world: World): string {
	const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: world.dir, encoding: 'utf8' });
	return r.status === 0 ? r.stdout.trim() : '';
}

/** Runs `bdd-pipeline <comando>` after snapshotting what the Then steps compare. */
function correr(world: World, comando: string, extra: string[] = [], opciones: Opciones = {}): void {
	world.antes = new Map();
	leerArbol(world.dir, world.antes);
	if (world.worktree) leerArbol(world.worktree, world.antes);
	world.headAntes = head(world);
	world.cursor = undefined;
	runCli(world, [...comando.split(' '), ...extra], opciones);
}

function lineas(world: World): string[] {
	if (!world.last) throw new Error('no corrió ningún comando');
	return `${world.last.stdout}${world.last.stderr}`.split('\n');
}

function expandir(world: World, texto: string): string {
	return texto.replaceAll('{dir}', world.dir);
}

function leer(world: World, ruta: string, raiz = world.dir): string {
	return readFileSync(join(raiz, ruta), 'utf8');
}

function trailerDe(world: World, ruta: string): string {
	return (JSON.parse(leer(world, ruta)) as { gate: { trailer: string } }).gate.trailer;
}

function sinCambios(world: World, ruta: string, raiz: string): void {
	const antes = world.antes?.get(join(raiz, ruta));
	if (antes === undefined) throw new Error(`"${ruta}" no estaba antes del comando`);
	if (leer(world, ruta, raiz) !== antes) throw new Error(`el comando cambió "${ruta}"`);
}

function tieneLaLinea(world: World, linea: string): void {
	const esperada = expandir(world, linea);
	const todas = lineas(world);
	const indice = todas.indexOf(esperada);
	if (indice < 0) throw new Error(`falta la línea "${esperada}" en:\n${todas.join('\n')}`);
	world.cursor = indice;
}

export const pasosDeComando: StepDefinition[] = [
	{
		pattern: /^I run "bdd-pipeline ([^"]+)"$/,
		run(world, comando) {
			correr(world, comando);
		}
	},
	{
		pattern: /^I run "bdd-pipeline ([^"]+)" with the options "([^"]*)"$/,
		run(world, comando, opciones) {
			correr(world, comando, opciones.split(' ').filter(Boolean));
		}
	},
	{
		pattern: /^I run "bdd-pipeline ([^"]+)" from the subdirectory "([^"]+)"$/,
		run(world, comando, subdirectorio) {
			const cwd = join(world.dir, subdirectorio);
			mkdirSync(cwd, { recursive: true });
			correr(world, comando, [], { cwd });
		}
	},
	{
		pattern: /^I run "bdd-pipeline ([^"]+)" with BDD_PIPELINE_CONFIG set to "([^"]+)"$/,
		run(world, comando, ruta) {
			correr(world, comando, [], { env: { BDD_PIPELINE_CONFIG: resolve(world.dir, ruta) } });
		}
	},
	{
		pattern: /^the command exits with code (\d+)$/,
		run(world, codigo) {
			if (world.last?.status !== Number(codigo)) {
				throw new Error(`salió con ${world.last?.status}, esperaba ${codigo}:\n${lineas(world).join('\n')}`);
			}
		}
	},
	{
		pattern: /^the output has the line "([^"<]*)"$/,
		run(world, linea) {
			tieneLaLinea(world, linea);
		}
	},
	// The same step with 1 to 3 `<name>` placeholders inside the line: the runtime only resolves a capture that is a whole placeholder, so each one is its own group.
	...[1, 2, 3].map((cuantos): StepDefinition => ({
		pattern: new RegExp(`^the output has the line "([^"<]*)${'(<[A-Za-z0-9_]+>)([^"<]*)'.repeat(cuantos)}"$`),
		run(world, ...partes) {
			tieneLaLinea(world, partes.join(''));
		}
	})),
	{
		pattern: /^the next output line is "([^"]*)"$/,
		run(world, linea) {
			if (world.cursor === undefined) throw new Error('ninguna línea de la salida coincidió antes');
			const esperada = expandir(world, linea);
			const siguiente = lineas(world)[world.cursor + 1];
			if (siguiente !== esperada) throw new Error(`la línea siguiente es ${JSON.stringify(siguiente)}, esperaba ${JSON.stringify(esperada)}`);
			world.cursor += 1;
		}
	},
	{
		pattern: /^the output does not contain "([^"]+)"$/,
		run(world, texto) {
			const salida = lineas(world).join('\n');
			if (salida.includes(expandir(world, texto))) throw new Error(`la salida contiene "${texto}":\n${salida}`);
		}
	},
	{
		pattern: /^the gate\.trailer of "([^"]+)" parses to "([^"]*)"$/,
		run(world, ruta, regex) {
			const real = trailerDe(world, ruta);
			if (real !== regex) throw new Error(`gate.trailer es ${JSON.stringify(real)}, esperaba ${JSON.stringify(regex)}`);
		}
	},
	{
		pattern: /^the text of "([^"]+)" contains "([^"]+)"$/,
		run(world, ruta, texto) {
			if (!leer(world, ruta).includes(texto)) throw new Error(`"${ruta}" no contiene ${JSON.stringify(texto)}`);
		}
	},
	{
		pattern: /^the gate does not reject the commit for its trailer$/,
		run(world) {
			const todas = lineas(world);
			// The gate must have run: a crash before the checks would print no FALLA line either.
			if (!todas.some((l) => l.startsWith('GATE core: '))) throw new Error(`el gate no llegó a correr:\n${todas.join('\n')}`);
			if (todas.some((l) => l.startsWith('GATE core: FALLA — '))) throw new Error(`el gate rechazó el commit:\n${todas.join('\n')}`);
		}
	},
	{
		pattern: /^the command left "([^"]+)" unchanged$/,
		run(world, ruta) {
			sinCambios(world, ruta, world.dir);
		}
	},
	{
		pattern: /^the command left the pipeline worktree's "([^"]+)" unchanged$/,
		run(world, ruta) {
			if (!world.worktree) throw new Error('el proyecto no tiene worktree del pipeline');
			sinCambios(world, ruta, world.worktree);
		}
	},
	{
		pattern: /^the command changed only the gate\.trailer value in "([^"]+)"$/,
		run(world, ruta) {
			const antes = world.antes?.get(join(world.dir, ruta));
			if (antes === undefined) throw new Error(`"${ruta}" no estaba antes del comando`);
			const viejo = (JSON.parse(antes) as { gate: { trailer: string } }).gate.trailer;
			const esperado = antes.replace(JSON.stringify(viejo), () => JSON.stringify(trailerDe(world, ruta)));
			if (leer(world, ruta) !== esperado) throw new Error(`el comando cambió algo más que gate.trailer en "${ruta}"`);
		}
	},
	{
		pattern: /^the command made no commit$/,
		run(world) {
			if (head(world) !== world.headAntes) throw new Error('el comando hizo un commit');
		}
	},
	{
		pattern: /^git shows "([^"]+)" as modified$/,
		run(world, ruta) {
			const r = spawnSync('git', ['status', '--porcelain'], { cwd: world.dir, encoding: 'utf8' });
			if (!r.stdout.split('\n').some((l) => /^( M|M |MM)/.test(l) && l.slice(3) === ruta)) throw new Error(`git no muestra "${ruta}" como modificado:\n${r.stdout}`);
		}
	}
];
