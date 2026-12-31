import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, directorioTemporal } from './apoyo.ts';

/** The command, the name it gives itself, its usage and the most positional arguments it takes. */
const USOS: [string, string, string, number][] = [
	['abort', 'abort', 'uso: bdd-pipeline abort [--hard]\n  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.\n  --hard  además borra paquete-actual: abandona la feature\n', 0],
	['reset', 'abort', 'uso: bdd-pipeline abort [--hard]\n  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.\n  --hard  además borra paquete-actual: abandona la feature\n', 0],
	['sync', 'sync', 'uso: bdd-pipeline sync\n  Integra la rama del worktree en la de integración, pone el worktree al día y cierra la feature.\n', 0],
	['merge', 'merge', 'uso: bdd-pipeline merge\n  Integra en el worktree compartido las ramas de los roles paralelos y borra sus worktrees.\n', 0],
	[
		'next',
		'next',
		'uso: bdd-pipeline next [--opus] [--especificacion] [--auto-skip]\n  Dice qué rol sigue en la feature en curso, con su estimado y su prompt.\n  --opus            escala el modelo del rol\n  --especificacion  mira solo la feature del checkout principal y sus roles de especificación\n  --auto-skip       saltea los roles seguidos que no tienen nada que hacer\n',
		0
	],
	['status', 'status', 'uso: bdd-pipeline status\n  Muestra la feature activa y, de cada rol, el avance, el gate y la ETA.\n', 0],
	['generate', 'generate', 'uso: bdd-pipeline generate [--silent]\n  Genera los tests de aceptación de los features que cambiaron.\n  --silent  no cambia nada: se acepta porque hay configs que lo pasan\n', 0],
	['gate', 'gate', 'uso: bdd-pipeline gate <rol>\n  Corre el gate del rol en la carpeta actual.\n', 1],
	['skip', 'skip', 'uso: bdd-pipeline skip <rol>\n  Saltea un rol que no tiene nada que hacer: deja un commit vacío y corre su gate.\n', 1],
	['reopen', 'reopen', 'uso: bdd-pipeline reopen <rol>\n  Reabre la cadena en ese rol: next lo vuelve a lanzar, y después a los que le siguen.\n', 1],
	[
		'follow',
		'follow',
		'uso: bdd-pipeline follow <rol> [minutos estimados] [--continuar]\n  Muestra el avance del rol mientras trabaja, y termina cuando su gate lo deja cerrar.\n  --continuar  sigue desde donde quedó el seguimiento anterior\n',
		2
	],
	['audit', 'audit', 'uso: bdd-pipeline audit [paquete]\n  Revisa los 7 checkpoints de calidad de la feature activa, o de la del paquete.\n', 1]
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

describe.each(USOS)('%s: its arguments', (comando, nombre, uso, posicionales) => {
	const propios = ['core', '12'].slice(0, posicionales);

	it('-h and --help show the usage, whatever comes with them, without a config', () => {
		for (const args of [['-h'], ['--help'], ['--nada', '--help']]) expect(correr(comando, ...args)).toEqual({ codigo: 0, stdout: uso, stderr: '' });
	});

	it('refuses an argument it does not have, naming the first one, before it reads the config', () => {
		for (const [args, queja] of [
			[['--nada', '--otra'], 'opción desconocida --nada'],
			[['-n'], 'opción desconocida -n'],
			[['demás', '--nada'], 'argumento de más demás'],
			[[''], 'argumento de más ']
		] as const) {
			expect(correr(comando, ...propios, ...args)).toEqual({ codigo: 1, stdout: '', stderr: `bdd-pipeline ${nombre}: ${queja}\n${uso}` });
		}
		expect(readdirSync(dir)).toEqual([]);
	});

	it('its arguments and its options, together and repeated, let it run', () => {
		const opciones = [...uso.split('\n')[0].matchAll(/\[(--[\w-]+)\]/g)].map((m) => m[1]);
		const r = correr(comando, ...opciones, ...propios, ...opciones);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('no encontré bdd-pipeline.config.json');
	});
});

describe('init: its arguments', () => {
	const USO =
		'uso: bdd-pipeline init [--force] [--preset ts|flutter|python|blood] [--integration <rama>] [--worktree <ruta>] [--install]\n  Crea bdd-pipeline.config.json, las plantillas y las carpetas del pipeline en la carpeta actual.\n  --force, -f  escribe de nuevo lo que ya existe, menos el spec\n  --install    instala también los agentes y el hook\n';

	it('-h and --help show the usage and create nothing', () => {
		for (const args of [['-h'], ['--force', '--help']]) expect(correr('init', ...args)).toEqual({ codigo: 0, stdout: USO, stderr: '' });
		expect(readdirSync(dir)).toEqual([]);
	});

	it.each([
		[['mi-proyecto'], 'argumento de más mi-proyecto'],
		[['--preset', 'ts', 'flutter'], 'argumento de más flutter'],
		[['-x'], 'opción desconocida -x'],
		[['--bogus'], 'opción desconocida --bogus']
	])('%j is refused and creates nothing', (args, queja) => {
		expect(correr('init', ...args)).toEqual({ codigo: 1, stdout: '', stderr: `bdd-pipeline init: ${queja}\n` });
		expect(readdirSync(dir)).toEqual([]);
	});
});

it('the other commands check their own arguments', () => {
	expect(correr('doctor', '--help')).toEqual({ codigo: 1, stdout: '', stderr: 'uso: bdd-pipeline doctor [--smoke]\n' });
});
