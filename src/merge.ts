// bdd-pipeline merge — integrates completed parallel role branches (`<branches.worktree>-<rol>`)
// into the shared worktree branch, consolidates `<tmp>/tiempos.jsonl` and green gate stamps,
// and removes the temporary parallel worktrees and branches.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, type Config, rutaDeCheckout } from './config.ts';
import { REGISTRO } from './eta.ts';
import { commitEnRamaParalela, existeRamaParalela, ramaParalela, worktreeParalelo } from './paralelo.ts';

function git(dir: string, ...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function consolidarTiempos(tmpOrigen: string, tmpDestino: string): void {
	const origen = join(tmpOrigen, REGISTRO);
	if (!existsSync(origen)) return;
	mkdirSync(tmpDestino, { recursive: true });
	const destino = join(tmpDestino, REGISTRO);
	const existentes = new Set(existsSync(destino) ? readFileSync(destino, 'utf8').split('\n').filter(Boolean) : []);
	const nuevas = readFileSync(origen, 'utf8').split('\n').filter((l) => l.trim() !== '' && !existentes.has(l));
	if (nuevas.length > 0) appendFileSync(destino, `${nuevas.join('\n')}\n`);
}

function consolidarJsonObjeto(tmpOrigen: string, tmpDestino: string, archivo: string): void {
	const origen = join(tmpOrigen, archivo);
	if (!existsSync(origen)) return;
	try {
		const entrantes = JSON.parse(readFileSync(origen, 'utf8')) as Record<string, unknown>;
		if (!entrantes || typeof entrantes !== 'object' || Array.isArray(entrantes)) return;
		mkdirSync(tmpDestino, { recursive: true });
		const destino = join(tmpDestino, archivo);
		let actuales: Record<string, unknown> = {};
		if (existsSync(destino)) {
			try {
				const parsed = JSON.parse(readFileSync(destino, 'utf8')) as Record<string, unknown>;
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) actuales = parsed;
			} catch {
				actuales = {};
			}
		}
		writeFileSync(destino, JSON.stringify({ ...actuales, ...entrantes }, null, '\t'));
	} catch {
		// Corrupted cache in parallel worktree: skip without blocking merge.
	}
}

function consolidarMutantesMuertos(tmpOrigen: string, tmpDestino: string): void {
	const origen = join(tmpOrigen, 'mutantes-muertos.json');
	if (!existsSync(origen)) return;
	try {
		const entrantes = JSON.parse(readFileSync(origen, 'utf8')) as unknown;
		if (!Array.isArray(entrantes)) return;
		mkdirSync(tmpDestino, { recursive: true });
		const destino = join(tmpDestino, 'mutantes-muertos.json');
		const conjunto = new Set<string>();
		if (existsSync(destino)) {
			try {
				const previos = JSON.parse(readFileSync(destino, 'utf8')) as unknown;
				if (Array.isArray(previos)) for (const x of previos) if (typeof x === 'string') conjunto.add(x);
			} catch {
				// Ignore corrupt destination cache.
			}
		}
		for (const x of entrantes) if (typeof x === 'string') conjunto.add(x);
		writeFileSync(destino, JSON.stringify([...conjunto]));
	} catch {
		// Ignore corrupt source cache.
	}
}

function baseDeFeature(worktree: string, tmpRel: string, integracion: string): string {
	const ruta = join(worktree, tmpRel, 'base-de-feature');
	if (existsSync(ruta)) {
		const sha = readFileSync(ruta, 'utf8').split('\n')[1]?.trim();
		if (sha) return sha;
	}
	return git(worktree, 'merge-base', integracion, 'HEAD').salida || integracion;
}

function exigirLimpio(dir: string, nombre = dir): void {
	if (git(dir, 'status', '--porcelain').salida !== '') throw new Error(`MERGE: hay cambios sin commitear en ${nombre}`);
}

/** The roles with a branch of the first group that has something to merge. */
function rolesAIntegrar(config: Config, worktree: string): string[] {
	const sinRamas = 'MERGE: no hay ramas paralelas para integrar';
	const grupos = config.roles.parallel ?? [];
	if (grupos.length === 0) throw new Error('MERGE: no hay grupos paralelos configurados en roles.parallel');
	const grupo = grupos.find((g) => g.some((r) => existeRamaParalela(worktree, config, r) || existsSync(worktreeParalelo(worktree, r))));
	if (!grupo) throw new Error(sinRamas);
	exigirLimpio(worktree);
	const roles = grupo.filter((r) => existeRamaParalela(worktree, config, r));
	if (roles.length === 0) throw new Error(sinRamas);
	return roles;
}

/** Each role has everything committed, and its commit since the feature's base. */
function exigirCommits(config: Config, worktree: string, roles: string[]): void {
	const base = baseDeFeature(worktree, config.paths.tmp, config.branches.integration);
	for (const rol of roles) {
		const wtRol = worktreeParalelo(worktree, rol);
		if (existsSync(wtRol)) exigirLimpio(wtRol, `${wtRol} (${rol})`);
		if (!commitEnRamaParalela(worktree, config, rol, base)) {
			throw new Error(`MERGE: la rama ${ramaParalela(config, rol)} no tiene ningún commit firmado "By ${rol}."`);
		}
	}
}

/** Merges each parallel branch into the shared worktree; on any conflict it goes back to where it was. */
function integrar(config: Config, worktree: string, roles: string[]): void {
	const headInicial = git(worktree, 'rev-parse', 'HEAD').salida;
	for (const rol of roles) {
		const rama = ramaParalela(config, rol);
		const m = git(worktree, 'merge', '--no-edit', rama);
		if (m.ok) continue;
		git(worktree, 'merge', '--abort');
		git(worktree, 'reset', '--hard', headInicial);
		throw new Error(`MERGE: CONFLICTO al integrar ${rol} (${rama}):\n${m.salida}`);
	}
}

/** The role's timing record, caches and green stamp, which would go with its worktree. */
function consolidar(tmpRol: string, tmpDestino: string, rol: string): void {
	consolidarTiempos(tmpRol, tmpDestino);
	consolidarJsonObjeto(tmpRol, tmpDestino, 'gate-pasos-comunes.json');
	consolidarJsonObjeto(tmpRol, tmpDestino, 'mutantes-asesinos.json');
	consolidarMutantesMuertos(tmpRol, tmpDestino);
	const sello = join(tmpRol, `gate-verde-${rol}`);
	if (!existsSync(sello)) return;
	mkdirSync(tmpDestino, { recursive: true });
	copyFileSync(sello, join(tmpDestino, `gate-verde-${rol}`));
}

/** What throws here goes to stderr as it is, with exit 1 (see cli.ts). */
export function main(): number {
	const config = cargarConfig();
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const roles = rolesAIntegrar(config, worktree);
	exigirCommits(config, worktree, roles);
	integrar(config, worktree, roles);
	for (const rol of roles) {
		const wtRol = worktreeParalelo(worktree, rol);
		consolidar(join(wtRol, config.paths.tmp), join(worktree, config.paths.tmp), rol);
		// Also without its folder: until git forgets that worktree, it does not delete the branch checked out there.
		git(worktree, 'worktree', 'remove', '--force', wtRol);
		git(worktree, 'branch', '-d', ramaParalela(config, rol));
	}
	console.log(`MERGE: OK — integrados ${roles.join(', ')} en ${config.branches.worktree}`);
	return 0;
}
