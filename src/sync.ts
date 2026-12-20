// bdd-pipeline sync — the final sync of a feature whose implementation chain finished green (see
// docs/commands.md, «sync»): merges the worktree branch into the integration branch in the main
// checkout, fast-forwards the worktree to it and closes the feature (the pointers next and reopen
// leave in <tmp>). The mid-chain sync of a spec rework stays a manual step.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, publicarDatos, rutaDeCheckout } from './config.ts';
import { faltanteDeLaImplementacion } from './next.ts';
import { REABIERTO } from './reopen.ts';

/** What `sync` integrated: the feature, the commit both branches ended on and the commits step 1 brought into the integration branch. */
export interface DatosDeSync {
	feature: string;
	sha: string;
	commits: { sha: string; asunto: string }[];
}

function git(dir: string, ...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

function fallar(mensaje: string): number {
	console.error(`bdd-pipeline sync: ${mensaje}`);
	return 1;
}

/** Step 1: the worktree branch into the integration branch, fast-forward when it can; on a conflict the merge is aborted. */
function integrar(principal: string, rama: string, integracion: string): string | undefined {
	const avanzaSolo = git(principal, 'merge-base', '--is-ancestor', 'HEAD', rama).ok;
	const merge = avanzaSolo ? git(principal, 'merge', '--ff-only', rama) : git(principal, 'merge', '--no-edit', rama);
	if (merge.ok) return undefined;
	const enConflicto = git(principal, 'diff', '--name-only', '--diff-filter=U').salida.split('\n').filter(Boolean);
	if (git(principal, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD').ok) git(principal, 'merge', '--abort');
	return enConflicto.length > 0 ? `conflicto al integrar ${rama} en ${integracion}: ${enConflicto.join(', ')}` : merge.salida;
}

/** The first unmet precondition of the sync (spec «sync: preconditions»), as its refusal message. */
function precondicionFallida(config: Config, paquete: string, feature: string): string | undefined {
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const faltante = faltanteDeLaImplementacion(config, paquete);
	if (faltante && !faltante.hecho) return `la cadena de ${feature} no terminó (falta ${faltante.rol}).`;
	if (faltante) return `el commit de ${faltante.rol} no tiene gate verde.`;
	const esperadas = [
		[principal, config.branches.integration],
		[worktree, config.branches.worktree]
	];
	for (const [checkout, esperada] of esperadas) {
		const rama = git(checkout, 'rev-parse', '--abbrev-ref', 'HEAD').salida;
		if (rama !== esperada) return `${checkout} está en ${rama}, no en ${esperada}.`;
	}
	const sucio = [principal, worktree].find((checkout) => git(checkout, 'status', '--porcelain', '--untracked-files=no').salida !== '');
	return sucio ? `${sucio} tiene cambios sin commitear en archivos versionados.` : undefined;
}

/** The commits `desde..HEAD` of the checkout, oldest first. */
function commitsDesde(dir: string, desde: string): DatosDeSync['commits'] {
	return git(dir, 'log', '--reverse', '--format=%h%x1f%s', `${desde}..HEAD`)
		.salida.split('\n')
		.filter(Boolean)
		.map((linea) => {
			const [sha, asunto] = linea.split('\x1f');
			return { sha, asunto };
		});
}

export function main(): number {
	const config = cargarConfig();
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const { integration, worktree: ramaWorktree } = config.branches;
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const paquete = leer(join(worktree, anotado));
	if (!paquete) return fallar(`no hay feature en implementación (el worktree no tiene ${anotado}).`);
	const feature = basename(paquete, '.md');
	const incumplida = precondicionFallida(config, paquete, feature);
	if (incumplida) return fallar(incumplida);
	const antes = git(principal, 'rev-parse', 'HEAD').salida;
	const conflicto = integrar(principal, ramaWorktree, integration);
	if (conflicto) return fallar(conflicto);
	const adelanto = git(worktree, 'merge', '--ff-only', integration);
	if (!adelanto.ok) return fallar(`integré ${ramaWorktree} en ${integration}, pero no pude adelantar ${ramaWorktree}: ${adelanto.salida}`);
	for (const archivo of ['paquete-actual', 'base-de-feature', REABIERTO]) rmSync(join(worktree, config.paths.tmp, archivo), { force: true });
	if (leer(join(principal, anotado)) === paquete) rmSync(join(principal, anotado), { force: true });
	const sha = git(principal, 'rev-parse', '--short', 'HEAD').salida;
	const commits = commitsDesde(principal, antes);
	console.log([`SYNC ${feature}: ${integration} y ${ramaWorktree} en ${sha}`, `Commits integrados (${commits.length}):`, ...commits.map((c) => `${c.sha} ${c.asunto}`)].join('\n'));
	publicarDatos({ feature, sha, commits } satisfies DatosDeSync);
	return 0;
}
