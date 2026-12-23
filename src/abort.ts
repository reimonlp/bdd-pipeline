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

/** Discards every commit and change of the worktree since `base`, says how it went and gives whether it could. */
function restaurar(worktree: string, base: string): boolean {
	const reset = git(worktree, 'reset', '--hard', base);
	const clean = git(worktree, 'clean', '-fd');
	const ok = reset.ok && clean.ok;
	if (ok) console.log(`✓ Worktree restaurado a base: ${git(worktree, 'log', '-1', '--oneline', base).salida || base}`);
	else console.error(`✗ Error al restaurar worktree en ${worktree}: ${reset.salida} ${clean.salida}`);
	return ok;
}

/** Removes the worktrees and the branches of the parallel roles that were left. */
function quitarParalelos(config: Config, worktree: string): void {
	for (const rol of (config.roles.parallel ?? []).flat()) {
		const wtRol = worktreeParalelo(worktree, rol);
		if (existsSync(wtRol)) git(worktree, 'worktree', 'remove', '--force', wtRol);
		if (existeRamaParalela(worktree, config, rol)) git(worktree, 'branch', '-D', ramaParalela(config, rol));
	}
}

/** The exit code: 1 when the worktree could not be restored; the rest is cleaned all the same. */
function abortar(config: Config, hard: boolean): number {
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmps = [worktree, rutaDeCheckout(config, config.paths.mainCheckout)].map((dir) => join(dir, config.paths.tmp));

	let codigo = 0;
	console.log('\n--- bdd-pipeline abort / reset ---');
	if (existsSync(worktree)) {
		const base = commitBase(config, worktree, tmps);
		if (!base) console.log('! No se pudo determinar el commit base en worktree. Solo se limpiarán temporales.');
		else if (!restaurar(worktree, base)) codigo = 1;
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
	return codigo;
}

const USO = `uso: bdd-pipeline abort [--hard]
  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.
  --hard  además borra paquete-actual: abandona la feature`;

export function main(args: string[]): number {
	if (args.includes('-h') || args.includes('--help')) {
		console.log(USO);
		return 0;
	}
	// It deletes work: a mistyped option must not run the plain reset.
	const desconocida = args.find((arg) => arg !== '--hard');
	if (desconocida !== undefined) {
		console.error(`bdd-pipeline abort: opción desconocida ${desconocida}\n${USO}`);
		return 1;
	}
	let config: Config;
	try {
		config = cargarConfig(encontrarConfig(process.cwd()));
	} catch (error) {
		console.error(`bdd-pipeline abort: ${(error as Error).message}`);
		return 1;
	}
	return abortar(config, args.includes('--hard'));
}
