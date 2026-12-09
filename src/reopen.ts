// bdd-pipeline reopen <rol> — rework after a later role (usually qa) found something: the feature's
// implementation chain starts again at <rol>. `next` counts <rol> and the roles after it as done only
// with a commit after the worktree's HEAD at reopen time; the earlier commits stay as the handoff.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, rutaDelProyecto } from './config.ts';

/** Where reopen leaves the package, the role and the commit it reopened from. */
export const REABIERTO = 'reabierto';

export function main(args: string[]): number {
	const config = cargarConfig();
	const { implementation } = config.roles;
	const rol = args[0];
	if (!rol || !implementation.includes(rol)) {
		console.error(`uso: bdd-pipeline reopen <${implementation.join('|')}>`);
		return 1;
	}
	const worktree = rutaDelProyecto(config, config.paths.worktree);
	const anotado = join(worktree, config.paths.tmp, 'paquete-actual');
	const paquete = existsSync(anotado) ? readFileSync(anotado, 'utf8').trim() : '';
	if (!paquete) {
		console.error(`bdd-pipeline reopen: no hay feature en implementación (${anotado})`);
		return 1;
	}
	const head = spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
	writeFileSync(join(worktree, config.paths.tmp, REABIERTO), `${paquete}\n${rol}\n${head}\n`);
	console.log(`REABIERTO: ${rol} desde ${head.slice(0, 7)}: bdd-pipeline next lanza ${rol} y los roles que le siguen; cada uno con su commit, vacío (--allow-empty) si no tiene nada que cambiar.`);
	return 0;
}
