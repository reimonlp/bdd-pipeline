// bdd-pipeline abort / reset — cleanly aborts the feature in progress or resets
// the shared worktree back to the integration base commit, wiping ephemeral gate stamps.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { git, leerPrimero } from './sistema.ts';
import { existeRamaParalela, ramaParalela, worktreeParalelo } from './paralelo.ts';

function limpiarTemporales(dir: string, hard: boolean): string[] {
	if (!existsSync(dir)) return [];
	const eliminados: string[] = [];
	const esEfimero = (nombre: string) =>
		nombre.startsWith('gate-verde-') ||
		nombre.startsWith('gate-bloqueos-') ||
		nombre.startsWith('bloqueos-') ||
		nombre.startsWith('seguimiento-') ||
		nombre === 'base-de-feature' ||
		nombre === 'reabierto' ||
		nombre === 'ultimo-subagent-stop.json' ||
		(hard && nombre === 'paquete-actual');

	for (const nombre of readdirSync(dir)) {
		if (esEfimero(nombre)) {
			rmSync(join(dir, nombre), { force: true, recursive: true });
			eliminados.push(nombre);
		}
	}
	return eliminados;
}

/** The commit the worktree goes back to: the one the feature recorded, else where its branch left the integration one, else the integration branch. */
function commitBase({ branches }: Config, worktree: string, tmps: string[]): string | undefined {
	const anotado = leerPrimero('base-de-feature', ...tmps)?.split('\n')[1]?.trim();
	if (anotado) return anotado;
	for (const pregunta of [['merge-base', branches.integration, 'HEAD'], ['rev-parse', branches.integration]]) {
		const { ok, salida } = git(worktree, ...pregunta);
		if (ok && salida) return salida;
	}
	return undefined;
}

/** Discards every commit and change of the worktree since `base`, and says how it went. */
function restaurar(worktree: string, base: string): void {
	const reset = git(worktree, 'reset', '--hard', base);
	const clean = git(worktree, 'clean', '-fd');
	if (reset.ok && clean.ok) console.log(`✓ Worktree restaurado a base: ${git(worktree, 'log', '-1', '--oneline', base).salida || base}`);
	else console.error(`✗ Error al restaurar worktree en ${worktree}: ${reset.salida} ${clean.salida}`);
}

/** Removes the worktrees and the branches of the parallel roles that were left. */
function quitarParalelos(config: Config, worktree: string): void {
	for (const rol of (config.roles.parallel ?? []).flat()) {
		const wtRol = worktreeParalelo(worktree, rol);
		if (existsSync(wtRol)) git(worktree, 'worktree', 'remove', '--force', wtRol);
		if (existeRamaParalela(worktree, config, rol)) git(worktree, 'branch', '-D', ramaParalela(config, rol));
	}
}

function abortar(config: Config, hard: boolean): void {
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmps = [worktree, rutaDeCheckout(config, config.paths.mainCheckout)].map((dir) => join(dir, config.paths.tmp));

	console.log('\n--- bdd-pipeline abort / reset ---');
	if (existsSync(worktree)) {
		const base = commitBase(config, worktree, tmps);
		if (base) restaurar(worktree, base);
		else console.log('! No se pudo determinar el commit base en worktree. Solo se limpiarán temporales.');
		quitarParalelos(config, worktree);
	} else {
		console.log(`! El worktree en ${worktree} no existe.`);
	}

	const borrados = tmps.flatMap((dir) => limpiarTemporales(dir, hard));
	console.log(`✓ Sellos de gate y temporales eliminados (${borrados.length} archivo(s))`);
	console.log(
		hard
			? '✓ paquete-actual eliminado (feature abortada por completo).'
			: "✓ paquete-actual preservado. Podés relanzar la implementación desde core con 'bdd-pipeline next'."
	);
	console.log('----------------------------------\n');
}

export function main(args: string[]): number {
	let config: Config;
	try {
		config = cargarConfig(encontrarConfig(process.cwd()));
	} catch (error) {
		console.error(`bdd-pipeline abort: ${(error as Error).message}`);
		return 1;
	}
	abortar(config, args.includes('--hard') || args.includes('-h'));
	return 0;
}
