// bdd-pipeline merge — integrates completed parallel role branches (`<branches.worktree>-<rol>`)
// into the shared worktree branch, consolidates `<tmp>/tiempos.jsonl` and green gate stamps,
// and removes the temporary parallel worktrees and branches.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, rutaDeCheckout } from './config.ts';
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

export function main(): number {
	const config = cargarConfig();
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const grupos = config.roles.parallel ?? [];
	if (grupos.length === 0) {
		console.error('MERGE: no hay grupos paralelos configurados en roles.parallel');
		return 1;
	}
	const grupo = grupos.find((g) => g.some((r) => existeRamaParalela(worktree, config, r) || existsSync(worktreeParalelo(worktree, r))));
	if (!grupo) {
		console.error('MERGE: no hay ramas paralelas para integrar');
		return 1;
	}
	if (git(worktree, 'status', '--porcelain').salida !== '') {
		console.error(`MERGE: hay cambios sin commitear en ${worktree}`);
		return 1;
	}
	const activos = grupo.filter((r) => existeRamaParalela(worktree, config, r));
	if (activos.length === 0) {
		console.error('MERGE: no hay ramas paralelas para integrar');
		return 1;
	}
	const base = baseDeFeature(worktree, config.paths.tmp, config.branches.integration);
	for (const rol of activos) {
		const wtRol = worktreeParalelo(worktree, rol);
		if (existsSync(wtRol) && git(wtRol, 'status', '--porcelain').salida !== '') {
			console.error(`MERGE: hay cambios sin commitear en ${wtRol} (${rol})`);
			return 1;
		}
		if (!commitEnRamaParalela(worktree, config, rol, base)) {
			console.error(`MERGE: la rama ${ramaParalela(config, rol)} no tiene ningún commit firmado "By ${rol}."`);
			return 1;
		}
	}

	// Merge each parallel branch into the shared worktree; abort cleanly on any conflict.
	const headInicial = git(worktree, 'rev-parse', 'HEAD').salida;
	for (const rol of activos) {
		const rama = ramaParalela(config, rol);
		const m = git(worktree, 'merge', '--no-edit', rama);
		if (!m.ok) {
			git(worktree, 'merge', '--abort');
			git(worktree, 'reset', '--hard', headInicial);
			console.error(`MERGE: CONFLICTO al integrar ${rol} (${rama}):\n${m.salida}`);
			return 1;
		}
	}

	// Consolidate timing records, caches and green stamps before removing the temporary worktrees.
	const tmpDestino = join(worktree, config.paths.tmp);
	for (const rol of activos) {
		const wtRol = worktreeParalelo(worktree, rol);
		const tmpRol = join(wtRol, config.paths.tmp);
		consolidarTiempos(tmpRol, tmpDestino);
		consolidarJsonObjeto(tmpRol, tmpDestino, 'gate-pasos-comunes.json');
		consolidarJsonObjeto(tmpRol, tmpDestino, 'mutantes-asesinos.json');
		consolidarMutantesMuertos(tmpRol, tmpDestino);
		const sello = join(tmpRol, `gate-verde-${rol}`);
		if (existsSync(sello)) {
			mkdirSync(tmpDestino, { recursive: true });
			copyFileSync(sello, join(tmpDestino, `gate-verde-${rol}`));
		}
		if (existsSync(wtRol)) git(worktree, 'worktree', 'remove', '--force', wtRol);
		git(worktree, 'branch', '-d', ramaParalela(config, rol));
	}

	console.log(`MERGE: OK — integrados ${activos.join(', ')} en ${config.branches.worktree}`);
	return 0;
}
