// Shared conventions for parallel implementation stages (`roles.parallel`).
// Each role in a parallel group runs in its own temporary worktree (`<worktree>-<rol>`)
// on its own branch (`<branches.worktree>-<rol>`), then `bdd-pipeline merge` integrates
// them back into the shared worktree and cleans up.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';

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

/** The last commit signed `By <rol>.` on the role's parallel branch since `base`, if any. */
export function commitEnRamaParalela(worktree: string, config: Config, rol: string, base: string): { sha: string; mensaje: string } | undefined {
	if (!existeRamaParalela(worktree, config, rol)) return undefined;
	const rama = ramaParalela(config, rol);
	const lista = spawnSync('git', ['rev-list', '--reverse', `${base}..${rama}`], { cwd: worktree, encoding: 'utf8' });
	if (lista.status !== 0) return undefined;
	let ultimo: { sha: string; mensaje: string } | undefined;
	for (const sha of (lista.stdout ?? '').split('\n').filter(Boolean)) {
		const log = spawnSync('git', ['log', '-1', '--format=%B', sha], { cwd: worktree, encoding: 'utf8' });
		const msg = (log.stdout ?? '').trim();
		if (new RegExp(`^By ${rol}\\.$`, 'm').test(msg)) ultimo = { sha: sha.slice(0, 7), mensaje: msg.split('\n')[0] };
	}
	return ultimo;
}
