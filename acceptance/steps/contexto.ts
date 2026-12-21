// What the steps of several features share: where each role works, the expected-value expansions, the snapshot of a When and the config commit.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './proyecto.ts';
import { CLI, type Registro, type World } from './world.ts';

export const FIRMA = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';

export function registroDe(world: World): Registro {
	return (world.registro ??= { superficies: new Map(), fallan: new Set(), lentos: new Set(), extras: [], transcripts: new Map(), cambios: 0 });
}

export const compartido = (world: World): string => {
	if (!world.worktree) throw new Error('el proyecto no tiene worktree del pipeline');
	return world.worktree;
};

export const rutaDeConfig = (world: World): string => join(world.dir, 'bdd-pipeline.config.json');

export interface ConfigDeRoles {
	roles: { specification: string[]; implementation: string[]; mergesIntegration: string };
	branches: { integration: string; worktree: string };
}

/** The scenario's config as it is in the main checkout now. */
export function configDe(world: World): ConfigDeRoles {
	return JSON.parse(readFileSync(rutaDeConfig(world), 'utf8')) as ConfigDeRoles;
}

/** Where the role works: the main checkout for a specification role, its parallel worktree when it has one, else the shared worktree. */
export function checkoutDe(world: World, rol: string): string {
	if (configDe(world).roles.specification.includes(rol)) return world.dir;
	const paralelo = `${compartido(world)}-${rol}`;
	return registroDe(world).paralelo?.some((grupo) => grupo.includes(rol)) && existsSync(paralelo) ? paralelo : compartido(world);
}

/** The abbreviated hash of the role's newest `By <rol>.` commit, where the role works. */
export function commitDe(world: World, rol: string): string {
	const sha = git(checkoutDe(world, rol), 'log', '-1', '--format=%h', '--grep', `^By ${rol}\\.$`);
	if (!sha) throw new Error(`${rol} no tiene ningún commit "By ${rol}." donde trabaja`);
	return sha;
}

const dosDigitos = (n: number) => String(n).padStart(2, '0');

/** Today's local date, YYYY-MM-DD. */
export function hoy(): string {
	const ahora = new Date();
	return `${ahora.getFullYear()}-${dosDigitos(ahora.getMonth() + 1)}-${dosDigitos(ahora.getDate())}`;
}

/** `{dir}`, `{launcher}`, `{today}`, `{head}` and `{sha:<rol>}` in an expected value (`{env:HOME}` and `$HOME` are literal text). */
export function expandir(world: World, texto: string): string {
	return texto
		.replaceAll('{dir}', () => world.dir)
		.replaceAll('{launcher}', () => CLI)
		.replaceAll('{today}', () => hoy())
		.replace(/\{head\}/g, () => git(world.dir, 'rev-parse', '--short', 'HEAD'))
		.replace(/\{sha:([\w-]+)\}/g, (_, rol: string) => commitDe(world, rol));
}

/** The scenario is about a feature that goes through the chain: the config the steps rewrite is committed in the main checkout. */
export function prepararCadena(world: World): void {
	world.cadena = true;
	confirmarConfig(world);
}

/** Commits the config in the main checkout when a step rewrote it, so the specification roles' gates and `sync` find the tree clean. */
export function confirmarConfig(world: World): void {
	if (!world.cadena) return;
	const estado = spawnSync('git', ['status', '--porcelain', '--', 'bdd-pipeline.config.json'], { cwd: world.dir, encoding: 'utf8' });
	if (estado.status !== 0 || estado.stdout.trim() === '') return;
	git(world.dir, 'add', '--', 'bdd-pipeline.config.json');
	git(world.dir, 'commit', '-q', '-m', 'Config del escenario');
}

/** Every regular file under `raiz` (skipping git's own data), by absolute path. */
export function leerArbol(raiz: string, destino: Map<string, string>): void {
	for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
		if (entrada.name === '.git' || entrada.name === 'node_modules') continue;
		const ruta = join(raiz, entrada.name);
		if (entrada.isDirectory()) leerArbol(ruta, destino);
		else if (entrada.isFile()) destino.set(ruta, readFileSync(ruta, 'utf8'));
	}
}

/** The text of a file the scenario expects to exist. */
export function leerEn(raiz: string, ruta: string): string {
	const archivo = join(raiz, ruta);
	if (!existsSync(archivo)) throw new Error(`"${ruta}" no existe en ${raiz}`);
	return readFileSync(archivo, 'utf8');
}

/** Every file of the project and its worktree written, created or deleted since the last When started, by absolute path. */
export function cambiosDeArchivos(world: World): { que: 'cambió' | 'apareció' | 'desapareció'; ruta: string }[] {
	const antes = world.antes;
	if (!antes) throw new Error('ningún comando corrió antes');
	const ahora = new Map<string, string>();
	leerArbol(world.dir, ahora);
	if (world.worktree) leerArbol(world.worktree, ahora);
	return [
		...[...ahora].filter(([ruta, texto]) => antes.get(ruta) !== texto).map(([ruta]) => ({ que: antes.has(ruta) ? ('cambió' as const) : ('apareció' as const), ruta })),
		...[...antes].filter(([ruta]) => !ahora.has(ruta)).map(([ruta]) => ({ que: 'desapareció' as const, ruta }))
	];
}

export function head(world: World): string {
	const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: world.dir, encoding: 'utf8' });
	return r.status === 0 ? r.stdout.trim() : '';
}

/** The local branches and the commit each points to. */
function ramas(world: World): Map<string, string> {
	const r = spawnSync('git', ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'], { cwd: world.dir, encoding: 'utf8' });
	return new Map((r.stdout ?? '').split('\n').filter(Boolean).map((l) => [l.split(' ')[0], l.split(' ')[1]]));
}

/** What the Then steps compare with: every file of the project and its worktree, HEAD and the branches, just before a When. */
export function instantanea(world: World): void {
	world.antes = new Map();
	leerArbol(world.dir, world.antes);
	if (world.worktree) leerArbol(world.worktree, world.antes);
	world.headAntes = head(world);
	world.ramasAntes = ramas(world);
	world.cursor = undefined;
	// The MCP answer the Then steps read is the one to what comes after this snapshot.
	world.respuesta = undefined;
}

export { ramas };

/** The lines of the last run's output, stdout then stderr. */
export function lineasDeLaSalida(world: World): string[] {
	if (!world.last) throw new Error('no corrió ningún comando');
	return `${world.last.stdout}${world.last.stderr}`.split('\n');
}
