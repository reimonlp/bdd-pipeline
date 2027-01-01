// bdd-pipeline merge — integrates completed parallel role branches (`<branches.worktree>-<rol>`)
// into the shared worktree branch, consolidates `<tmp>/tiempos.jsonl` and green gate stamps,
// and removes the temporary parallel worktrees and branches.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CODIGO_OCUPADO, tomarBloqueo } from './bloqueo.ts';
import { cargarConfig, type Config, rutaDeCheckout } from './config.ts';
import { REGISTRO } from './eta.ts';
import { commitEnRamaParalela, existeRamaParalela, quitarParalelo, ramaParalela, worktreeParalelo } from './paralelo.ts';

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

/** The gate lock that merge holds there does not count, where git does not ignore the tmp dir. */
function estaLimpio(config: Config, dir: string): boolean {
	return git(dir, 'status', '--porcelain', '--untracked-files=all', '--', '.', `:(exclude)${join(config.paths.tmp, 'gate.lock')}*`).salida === '';
}

function exigirLimpio(config: Config, dir: string, nombre = dir): void {
	if (!estaLimpio(config, dir)) throw new Error(`MERGE: hay cambios sin commitear en ${nombre}`);
}

/** The roles with a branch of the first group that has something to merge. */
function rolesAIntegrar(config: Config, worktree: string): string[] {
	const sinRamas = 'MERGE: no hay ramas paralelas para integrar';
	const grupos = config.roles.parallel ?? [];
	if (grupos.length === 0) throw new Error('MERGE: no hay grupos paralelos configurados en roles.parallel');
	const grupo = grupos.find((g) => g.some((r) => existeRamaParalela(worktree, config, r) || existsSync(worktreeParalelo(worktree, r))));
	if (!grupo) throw new Error(sinRamas);
	exigirLimpio(config, worktree);
	const roles = grupo.filter((r) => existeRamaParalela(worktree, config, r));
	if (roles.length === 0) throw new Error(sinRamas);
	return roles;
}

/** Each role has everything committed, and its commit since the feature's base. */
function exigirCommits(config: Config, worktree: string, roles: string[]): void {
	const base = baseDeFeature(worktree, config.paths.tmp, config.branches.integration);
	for (const rol of roles) {
		const wtRol = worktreeParalelo(worktree, rol);
		if (existsSync(wtRol)) exigirLimpio(config, wtRol, `${wtRol} (${rol})`);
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

/** A gate or another merge works in one of the worktrees. */
class Ocupado extends Error {}

/** Removes the empty folders from `dir` up to `primera`, the first one that mkdir made. */
function quitarVacias(dir: string, primera: string): void {
	try {
		rmdirSync(dir);
		if (dir !== primera) quitarVacias(dirname(dir), primera);
	} catch {
		// Something was left in it, or it went with its worktree.
	}
}

/**
 * Takes the gate lock of a worktree, so that no gate runs there and no other merge moves its branch meanwhile. Adds to
 * `tomados` what gives it back, and leaves no tmp dir that was not there.
 */
function ocupar(worktree: string, config: Config, tomados: (() => void)[]): void {
	if (!existsSync(worktree)) return;
	const tmp = join(worktree, config.paths.tmp);
	const creada = mkdirSync(tmp, { recursive: true });
	if (creada) tomados.push(() => quitarVacias(tmp, creada));
	const toma = tomarBloqueo(tmp, 'merge');
	if (!toma.tomado) throw new Ocupado(`MERGE: ${toma.mensaje}`);
	tomados.push(toma.liberar);
}

/** Removes the worktree and the branch of an integrated role, unless it went on working there: gives the notice of what stays. */
function despedir(config: Config, worktree: string, rol: string): string | undefined {
	const wtRol = worktreeParalelo(worktree, rol);
	if (existsSync(wtRol) && !estaLimpio(config, wtRol)) return `Quedó ${wtRol}, con la rama ${ramaParalela(config, rol)}: tiene cambios sin commitear`;
	return quitarParalelo(worktree, config, rol, '-d');
}

function integrarEtapa(config: Config, worktree: string, tomados: (() => void)[]): void {
	// The shared one first: what there is to merge is known only once no other merge is changing it.
	ocupar(worktree, config, tomados);
	const roles = rolesAIntegrar(config, worktree);
	for (const rol of roles) ocupar(worktreeParalelo(worktree, rol), config, tomados);
	exigirCommits(config, worktree, roles);
	integrar(config, worktree, roles);
	for (const rol of roles) {
		consolidar(join(worktreeParalelo(worktree, rol), config.paths.tmp), join(worktree, config.paths.tmp), rol);
		const aviso = despedir(config, worktree, rol);
		if (aviso) console.log(`⚠ ${aviso}`);
	}
	console.log(`MERGE: OK — integrados ${roles.join(', ')} en ${config.branches.worktree}`);
}

/** What throws here goes to stderr as it is, with exit 1 (see cli.ts). */
export function main(): number {
	const config = cargarConfig();
	const tomados: (() => void)[] = [];
	try {
		integrarEtapa(config, rutaDeCheckout(config, config.paths.worktree), tomados);
		return 0;
	} catch (error) {
		if (!(error instanceof Ocupado)) throw error;
		console.error(error.message);
		return CODIGO_OCUPADO;
	} finally {
		for (const soltar of tomados.reverse()) soltar();
	}
}
