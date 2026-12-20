// The package template `init` writes, taken from a real `init` run in a scratch repository.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCli, scenarioDir } from './world.ts';

export const RUTA_DE_LA_PLANTILLA = 'docs/pipeline/paquete.plantilla.md';

let plantillaDeInit: string | undefined;

/** The package template exactly as `init` writes it (init runs once, in a scratch repository). */
export function plantillaQueEscribeInit(): string {
	if (plantillaDeInit === undefined) {
		const dir = scenarioDir('bdd-pipeline-acceptance-init-');
		spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
		const r = runCli({ dir }, ['init']);
		if (r.status !== 0) throw new Error(`init salió con ${r.status}: ${r.stdout}${r.stderr}`);
		plantillaDeInit = readFileSync(join(dir, RUTA_DE_LA_PLANTILLA), 'utf8');
	}
	return plantillaDeInit;
}
