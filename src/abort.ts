// bdd-pipeline abort / reset — cleanly aborts the feature in progress or resets
// the shared worktree back to the integration base commit, wiping ephemeral gate stamps.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, encontrarConfig, rutaDeCheckout } from './config.ts';
import { existeRamaParalela, ramaParalela, worktreeParalelo } from './paralelo.ts';

function git(dir: string, ...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
	return { ok: r.status === 0, salida: (r.stdout || r.stderr || '').trim() };
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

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

export function main(args: string[]): number {
	const cwd = process.cwd();
	const hard = args.includes('--hard') || args.includes('-h');

	let config: ReturnType<typeof cargarConfig>;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline abort: ${(error as Error).message}`);
		return 1;
	}

	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmpPrincipal = join(principal, config.paths.tmp);
	const tmpWorktree = join(worktree, config.paths.tmp);

	console.log('\n--- bdd-pipeline abort / reset ---');

	// 1. Determinar commit base en worktree
	if (existsSync(worktree)) {
		let baseSha: string | undefined;
		const baseInfo = leer(join(tmpWorktree, 'base-de-feature')) || leer(join(tmpPrincipal, 'base-de-feature'));
		if (baseInfo) {
			baseSha = baseInfo.split('\n')[1]?.trim();
		}

		if (!baseSha) {
			const mergeBase = git(worktree, 'merge-base', config.branches.integration, 'HEAD');
			if (mergeBase.ok && mergeBase.salida) baseSha = mergeBase.salida;
			else {
				const revParse = git(worktree, 'rev-parse', config.branches.integration);
				if (revParse.ok && revParse.salida) baseSha = revParse.salida;
			}
		}

		if (baseSha) {
			const reset = git(worktree, 'reset', '--hard', baseSha);
			const clean = git(worktree, 'clean', '-fd');
			if (reset.ok && clean.ok) {
				const infoCommit = git(worktree, 'log', '-1', '--oneline', baseSha).salida || baseSha;
				console.log(`✓ Worktree restaurado a base: ${infoCommit}`);
			} else {
				console.error(`✗ Error al restaurar worktree en ${worktree}: ${reset.salida} ${clean.salida}`);
			}
		} else {
			console.log(`! No se pudo determinar el commit base en worktree. Solo se limpiarán temporales.`);
		}
		// Limpiar worktrees y ramas paralelas si quedaron activos
		for (const rol of (config.roles.parallel ?? []).flat()) {
			const wtRol = worktreeParalelo(worktree, rol);
			if (existsSync(wtRol)) git(worktree, 'worktree', 'remove', '--force', wtRol);
			if (existeRamaParalela(worktree, config, rol)) git(worktree, 'branch', '-D', ramaParalela(config, rol));
		}
	} else {
		console.log(`! El worktree en ${worktree} no existe.`);
	}

	// 2. Limpieza de archivos temporales
	const borradosWt = limpiarTemporales(tmpWorktree, hard);
	const borradosPrinc = limpiarTemporales(tmpPrincipal, hard);
	console.log(`✓ Sellos de gate y temporales eliminados (${borradosWt.length + borradosPrinc.length} archivo(s))`);

	if (hard) {
		console.log(`✓ paquete-actual eliminado (feature abortada por completo).`);
	} else {
		console.log(`✓ paquete-actual preservado. Podés relanzar la implementación desde core con 'bdd-pipeline next'.`);
	}

	console.log('----------------------------------\n');
	return 0;
}
