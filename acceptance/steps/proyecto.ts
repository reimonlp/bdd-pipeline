// Given steps: the scenario's project directory, its files, its git history and its pipeline worktree.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configInicial, slotsDelRol } from '../../src/init.ts';
import { plantillaQueEscribeInit, RUTA_DE_LA_PLANTILLA } from './plantilla.ts';
import { raizDelCheckout, runCli, scenarioDir, type StepDefinition, type World } from './world.ts';

const PLANTILLAS_DE_ROL = join(raizDelCheckout(), 'templates', 'agents');

/** A value for each slot the role templates ask of the project, so `install` renders them (init leaves them as overlays to fill in). */
function conLosSlotsDeLosRoles<T extends { roles: { specification: string[]; implementation: string[] }; agents: { vars: Record<string, string> } }>(config: T): T {
	for (const rol of [...config.roles.specification, ...config.roles.implementation]) {
		const plantilla = join(PLANTILLAS_DE_ROL, `${rol}.md`);
		if (!existsSync(plantilla)) continue;
		for (const slot of slotsDelRol(readFileSync(plantilla, 'utf8'), config.agents.vars)) config.agents.vars[slot] = `valor de ${slot}`;
	}
	return config;
}

const IDENTIDAD = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

export function git(cwd: string, ...args: string[]): string {
	const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTIDAD } });
	if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
}

function escribir(ruta: string, texto: string): void {
	mkdirSync(dirname(ruta), { recursive: true });
	writeFileSync(ruta, texto);
}

/** The text of `ruta` with its `gate.trailer` value replaced by `regex`, the rest of the text untouched. */
function conTrailer(texto: string, regex: string): string {
	const actual = JSON.stringify((JSON.parse(texto) as { gate: { trailer: string } }).gate.trailer);
	if (!texto.includes(actual)) throw new Error('no encontré el valor de gate.trailer en el texto del archivo');
	return texto.replace(actual, () => JSON.stringify(regex));
}

/** Two-space indentation and every array on one line: a formatting `JSON.stringify(x, null, n)` does not produce. */
function aMano(valor: unknown, nivel = 0): string {
	if (Array.isArray(valor) || valor === null || typeof valor !== 'object') return JSON.stringify(valor);
	const claves = Object.entries(valor as Record<string, unknown>);
	if (claves.length === 0) return '{}';
	const sangria = '  '.repeat(nivel + 1);
	const cuerpo = claves.map(([clave, v]) => `${sangria}${JSON.stringify(clave)}: ${aMano(v, nivel + 1)}`);
	return `{\n${cuerpo.join(',\n')}\n${'  '.repeat(nivel)}}`;
}

function commit(world: World, mensaje: string, trailer?: string): void {
	git(world.dir, 'add', '-A');
	const args = ['commit', '-q', '-m', mensaje];
	if (trailer !== undefined) args.push('-m', trailer);
	git(world.dir, ...args);
}

export const pasosDeProyecto: StepDefinition[] = [
	{
		pattern: /^an empty git repository with an empty \.gitignore$/,
		run(world) {
			git(world.dir, 'init', '-q', '-b', 'main');
			writeFileSync(join(world.dir, '.gitignore'), '');
		}
	},
	{
		pattern: /^a project freshly initialized with bdd-pipeline init$/,
		run(world) {
			const r = runCli(world, ['init']);
			if (r.status !== 0) throw new Error(`init salió con ${r.status}: ${r.stdout}${r.stderr}`);
		}
	},
	{
		pattern: /^a pipeline project that doctor finds healthy$/,
		run(world) {
			const worktree = scenarioDir('bdd-pipeline-acceptance-wt-');
			world.worktree = worktree;
			git(world.dir, 'init', '-q', '-b', 'main');
			escribir(join(world.dir, '.gitignore'), 'tmp/\n');
			escribir(join(world.dir, 'features', '.gitkeep'), '');
			escribir(join(world.dir, 'docs', 'spec.md'), '# Spec\n');
			escribir(join(world.dir, 'docs', 'pipeline', 'pendientes.txt'), '');
			escribir(join(world.dir, RUTA_DE_LA_PLANTILLA), plantillaQueEscribeInit());
			const config = { ...conLosSlotsDeLosRoles(configInicial(world.dir, { integration: 'main', worktree })), tools: {} };
			escribir(join(world.dir, 'bdd-pipeline.config.json'), `${JSON.stringify(config, null, '\t')}\n`);
			commit(world, 'inicio');
			git(world.dir, 'worktree', 'add', '-q', '--force', worktree, '-b', 'wt/pipeline');
			const r = runCli(world, ['doctor']);
			if (r.status !== 0) throw new Error(`doctor no encuentra sano el proyecto (${r.status}): ${r.stdout}${r.stderr}`);
		}
	},
	{
		pattern: /^the file "([^"]+)" contains "([^"]*)"$/,
		run(world, ruta, texto) {
			escribir(join(world.dir, ruta), texto);
		}
	},
	{
		pattern: /^the gate\.trailer of "([^"]+)" is set to parse to "([^"]*)"$/,
		run(world, ruta, regex) {
			const archivo = join(world.dir, ruta);
			writeFileSync(archivo, conTrailer(readFileSync(archivo, 'utf8'), regex));
		}
	},
	{
		pattern: /^everything is committed with the message "([^"]+)"$/,
		run(world, mensaje) {
			commit(world, mensaje);
		}
	},
	{
		pattern: /^everything is committed with the message "([^"]+)" and the trailer line "([^"]+)"$/,
		run(world, mensaje, trailer) {
			commit(world, mensaje, trailer);
		}
	},
	{
		pattern: /^"([^"]+)" is written by hand with two-space indentation and every array on a single line$/,
		run(world, ruta) {
			const archivo = join(world.dir, ruta);
			writeFileSync(archivo, `${aMano(JSON.parse(readFileSync(archivo, 'utf8')))}\n`);
		}
	},
	{
		pattern: /^"([^"]+)" is a copy of "([^"]+)"$/,
		run(world, destino, origen) {
			mkdirSync(dirname(join(world.dir, destino)), { recursive: true });
			copyFileSync(join(world.dir, origen), join(world.dir, destino));
		}
	},
	{
		pattern: /^the pipeline worktree has its own copy of "([^"]+)"$/,
		run(world, ruta) {
			if (!world.worktree) throw new Error('el proyecto no tiene worktree del pipeline');
			mkdirSync(dirname(join(world.worktree, ruta)), { recursive: true });
			copyFileSync(join(world.dir, ruta), join(world.worktree, ruta));
		}
	},
	{
		pattern: /^"([^"]+)" has no "([^"]+)" section$/,
		run(world, ruta, seccion) {
			const archivo = join(world.dir, ruta);
			const texto = readFileSync(archivo, 'utf8');
			const objeto = JSON.parse(texto) as Record<string, unknown>;
			delete objeto[seccion];
			const sangria = /\n([ \t]+)"/.exec(texto)?.[1] ?? '\t';
			writeFileSync(archivo, `${JSON.stringify(objeto, null, sangria)}\n`);
		}
	},
	{
		pattern: /^"([^"]+)" is deleted$/,
		run(world, ruta) {
			rmSync(join(world.dir, ruta));
		}
	},
	{
		pattern: /^"([^"]+)" cannot be written$/,
		run(world, ruta) {
			chmodSync(join(world.dir, ruta), 0o444);
		}
	},
	{
		pattern: /^"bdd-pipeline ([^"]+)" has already run once$/,
		run(world, comando) {
			runCli(world, comando.split(' '));
		}
	}
];
