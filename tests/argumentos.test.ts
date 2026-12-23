import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, directorioTemporal } from './apoyo.ts';

/** The usage each command that takes only options shows. */
const USOS: [string, string, string][] = [
	['abort', 'abort', 'uso: bdd-pipeline abort [--hard]\n  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.\n  --hard  además borra paquete-actual: abandona la feature\n'],
	['reset', 'abort', 'uso: bdd-pipeline abort [--hard]\n  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.\n  --hard  además borra paquete-actual: abandona la feature\n'],
	['sync', 'sync', 'uso: bdd-pipeline sync\n  Integra la rama del worktree en la de integración, pone el worktree al día y cierra la feature.\n'],
	['merge', 'merge', 'uso: bdd-pipeline merge\n  Integra en el worktree compartido las ramas de los roles paralelos y borra sus worktrees.\n'],
	[
		'next',
		'next',
		'uso: bdd-pipeline next [--opus] [--especificacion] [--auto-skip]\n  Dice qué rol sigue en la feature en curso, con su estimado y su prompt.\n  --opus            escala el modelo del rol\n  --especificacion  mira solo la feature del checkout principal y sus roles de especificación\n  --auto-skip       saltea los roles seguidos que no tienen nada que hacer\n'
	],
	['status', 'status', 'uso: bdd-pipeline status\n  Muestra la feature activa y, de cada rol, el avance, el gate y la ETA.\n'],
	['generate', 'generate', 'uso: bdd-pipeline generate [--silent]\n  Genera los tests de aceptación de los features que cambiaron.\n  --silent  no cambia nada: se acepta porque hay configs que lo pasan\n']
];

let dir: string;

beforeEach(() => {
	dir = directorioTemporal();
});

/** Runs the CLI in an empty folder: a command that gets to read its config fails for not finding it. */
function correr(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe.each(USOS)('%s: its arguments', (comando, nombre, uso) => {
	it('-h and --help show the usage, whatever comes with them, without a config', () => {
		for (const args of [['-h'], ['--help'], ['--nada', '--help']]) expect(correr(comando, ...args)).toEqual({ codigo: 0, stdout: uso, stderr: '' });
	});

	it('refuses an argument it does not have, naming the first one, before it reads the config', () => {
		for (const [args, cual] of [[['--nada', '--otra'], '--nada'], [['core'], 'core'], [[''], '']] as const) {
			expect(correr(comando, ...args)).toEqual({ codigo: 1, stdout: '', stderr: `bdd-pipeline ${nombre}: opción desconocida ${cual}\n${uso}` });
		}
		expect(readdirSync(dir)).toEqual([]);
	});

	it('its options, together and repeated, let it run', () => {
		const opciones = [...uso.split('\n')[0].matchAll(/\[(--[\w-]+)\]/g)].map((m) => m[1]);
		const r = correr(comando, ...opciones, ...opciones);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('no encontré bdd-pipeline.config.json');
	});
});

it('the commands with arguments of their own get theirs untouched', () => {
	expect(correr('doctor', '--help')).toEqual({ codigo: 1, stdout: '', stderr: 'uso: bdd-pipeline doctor [--smoke]\n' });
	expect(correr('gate', '--help').stderr).toContain('no encontré bdd-pipeline.config.json');
});
