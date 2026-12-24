// Shared conventions for parallel implementation stages (`roles.parallel`).
// Each role in a parallel group runs in its own temporary worktree (`<worktree>-<rol>`)
// on its own branch (`<branches.worktree>-<rol>`), then `bdd-pipeline merge` integrates
// them back into the shared worktree and cleans up.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Config } from './config.ts';
import { git } from './sistema.ts';

/** The parallel group containing `rol`, if any. */
export function grupoParaleloDe(config: Config, rol: string): string[] | undefined {
	return config.roles.parallel?.find((grupo) => grupo.includes(rol));
}

/** Temporary worktree path for a parallel role. */
export function worktreeParalelo(worktree: string, rol: string): string {
	return `${worktree}-${rol}`;
}

/** Temporary branch name for a parallel role. */
export function ramaParalela(config: Config, rol: string): string {
	return `${config.branches.worktree}-${rol}`;
}

/** Groups a list of remaining roles into sequential stages according to `roles.parallel`. */
export function agruparEnEtapas(config: Config, roles: string[]): string[][] {
	const etapas: string[][] = [];
	const vistos = new Set<string>();
	for (const rol of roles) {
		if (vistos.has(rol)) continue;
		const grupo = grupoParaleloDe(config, rol);
		if (grupo) {
			const presentes = grupo.filter((r) => roles.includes(r));
			for (const r of presentes) vistos.add(r);
			etapas.push(presentes);
		} else {
			vistos.add(rol);
			etapas.push([rol]);
		}
	}
	return etapas;
}

/** All existing tmp directories of parallel worktrees (for reading tiempos.jsonl). */
export function tmpsParalelos(config: Config, worktree: string): string[] {
	const roles = (config.roles.parallel ?? []).flat();
	return roles
		.map((r) => join(worktreeParalelo(worktree, r), config.paths.tmp))
		.filter((dir) => existsSync(dir));
}

/** Whether the temporary branch for `rol` exists in the repository. */
export function existeRamaParalela(worktree: string, config: Config, rol: string): boolean {
	const r = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${ramaParalela(config, rol)}`], { cwd: worktree });
	return r.status === 0;
}

/**
 * Removes the role's temporary worktree and its branch (`-d` only a merged one, `-D` with the commits it did not merge).
 * When git refuses to delete the branch, gives the notice that names it and says why; undefined when no branch is left.
 */
export function quitarParalelo(worktree: string, config: Config, rol: string, borrado: '-d' | '-D'): string | undefined {
	const wtRol = worktreeParalelo(worktree, rol);
	const rama = ramaParalela(config, rol);
	// Also without its folder: until git forgets that worktree, it does not delete the branch checked out there.
	const delWorktree = git(worktree, 'worktree', 'remove', '--force', wtRol);
	if (!existeRamaParalela(worktree, config, rol)) return undefined;
	const deLaRama = git(worktree, 'branch', borrado, rama);
	if (deLaRama.ok) return undefined;
	// What git said of the role's worktree is a reason only when the branch is checked out there (a locked one).
	const abiertaEn = git(worktree, 'for-each-ref', '--format=%(worktreepath)', `refs/heads/${rama}`).salida;
	const motivos = !delWorktree.ok && basename(abiertaEn) === basename(wtRol) ? [delWorktree, deLaRama] : [deLaRama];
	return `Quedó la rama ${rama}, que git no borró:\n${motivos.map((m) => m.salida).join('\n')}`;
}

/** The last commit signed `By <rol>.` on the role's parallel branch since `base`, if any: abbreviated (`sha`) and whole (`completo`). */
export function commitEnRamaParalela(worktree: string, config: Config, rol: string, base: string): { sha: string; completo: string; mensaje: string } | undefined {
	if (!existeRamaParalela(worktree, config, rol)) return undefined;
	const rama = ramaParalela(config, rol);
	const r = spawnSync('git', ['log', '--reverse', '--format=%H%x1f%B%x00', `${base}..${rama}`], {
		cwd: worktree,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	if (r.status !== 0) return undefined;
	const firma = new RegExp(`^By ${rol}\\.$`, 'm');
	let ultimo: { sha: string; completo: string; mensaje: string } | undefined;
	for (const registro of (r.stdout ?? '').split('\0')) {
		const sep = registro.indexOf('\x1f');
		if (sep < 0) continue;
		const sha = registro.slice(0, sep).trim();
		const msg = registro.slice(sep + 1).trim();
		if (firma.test(msg)) ultimo = { sha: sha.slice(0, 7), completo: sha, mensaje: msg.split('\n')[0] };
	}
	return ultimo;
}
