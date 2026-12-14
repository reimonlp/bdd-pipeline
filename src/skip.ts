// bdd-pipeline skip <rol> — skips a role that has nothing to do in the feature
// in progress, without launching a model.
//
// Runs in the role's worktree. If the role's rule in `roles.skippable` holds
// (see salto.ts), it leaves an empty commit signed «By <rol>.» with the reason
// and runs the role's gate on it, so the chain, the sync and the audit see the
// role as done. If the rule does not hold or the gate fails, it exits 1 and
// leaves the branch as it was: the orchestrator launches the role as usual.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cargarConfig } from './config.ts';
import { cambiados, lineasCambiadas, main as gate, paqueteActual, usar } from './gate.ts';
import { comandoDeSalto, evaluarSalto, MARCA_DE_SALTO } from './salto.ts';

function git(...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', args, { encoding: 'utf8' });
	return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

export async function main(args: string[]): Promise<number> {
	const config = cargarConfig();
	usar(config);
	const rol = args[0];
	if (!rol || !Object.hasOwn(config.gate.roles, rol)) {
		console.error(`uso: ${comandoDeSalto(config)} <${Object.keys(config.roles.skippable ?? {}).join('|')}>`);
		return 1;
	}
	const no = (motivo: string) => {
		console.error(`SALTEAR ${rol}: NO — ${motivo}`);
		return 1;
	};
	if (!config.roles.skippable?.[rol]) return no(`roles.skippable no tiene una regla para ${rol}`);
	if (git('status', '--porcelain').salida !== '') return no('hay cambios sin commitear');
	// The role that merges the integration branch does it first: the skip does it in its place.
	if (rol === config.roles.mergesIntegration) {
		const merge = git('merge', '--no-edit', config.branches.integration);
		if (!merge.ok) return no(`no se pudo mergear ${config.branches.integration}: ${merge.salida}`);
	}
	const paquete = paqueteActual();
	const salto = evaluarSalto(config, rol, paquete && existsSync(paquete) ? readFileSync(paquete, 'utf8') : undefined, cambiados(), lineasCambiadas());
	if (!salto.saltear) return no(salto.motivo);
	const commit = git('commit', '-q', '--allow-empty', '-m', `Saltear ${rol}: ${salto.motivo}\n\nBy ${rol}.\n\n${MARCA_DE_SALTO}`);
	if (!commit.ok) return no(`no se pudo crear el commit: ${commit.salida}`);
	if ((await gate([rol])) !== 0) {
		// Only the empty commit just created is undone; a merge made above stays (the role would make it anyway).
		git('reset', '-q', '--soft', 'HEAD~1');
		return no('su gate no pasa: lanzar el rol');
	}
	console.log(`SALTEAR ${rol}: OK — ${salto.motivo}`);
	return 0;
}
