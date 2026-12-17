// What doctor reads in the gate's step commands: the scenarios they run and whether they need Docker.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Config } from './config.ts';

const LISTA = /\{\{\s*(implementedTests|packageTests)\s*\}\}/;
const NPM = /\bnpm (?:-\S+ )*(?:run (?:-\S+ )*([\w:.-]+)|(test)\b)/;
const DOCKER = /^(?:npx )?(?:docker|supabase)\s/;

/** The names of the steps some role's gate runs. */
function pasosEnUso(config: Config): Set<string> {
	return new Set(Object.values(config.gate.roles).flatMap((rol) => rol.steps.flat()));
}

function scriptsDeNpm(raiz: string): Record<string, string> {
	const ruta = join(raiz, 'package.json');
	if (!existsSync(ruta)) return {};
	try {
		return (JSON.parse(readFileSync(ruta, 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
	} catch {
		return {};
	}
}

function conVars(texto: string, vars: Record<string, string>, nivel = 0): string {
	if (nivel > 5) return texto;
	return texto.replace(/\{\{\s*(?:vars\.)?([\w-]+)\s*\}\}/g, (completo, nombre: string) => (Object.hasOwn(vars, nombre) ? conVars(vars[nombre], vars, nivel + 1) : completo));
}

/** The simple commands of a shell line, with each npm script replaced by its own ones unless the line passes it a test list. */
function comandosSimples(linea: string, scripts: Record<string, string>, nivel = 0): string[] {
	return linea
		// The braces of a {{template}} are not shell groups.
		.split(/&&|\|\||[;|&()"']|(?<!\{)\{(?!\{)|(?<!\})\}(?!\})/)
		.map((c) => c.trim().replace(/\s+/g, ' '))
		.filter(Boolean)
		.flatMap((comando) => {
			const npm = NPM.exec(comando);
			const script = npm ? scripts[npm[1] ?? npm[2]] : undefined;
			return script === undefined || nivel > 5 || LISTA.test(comando) ? [comando] : comandosSimples(script, scripts, nivel + 1);
		});
}

/** Each step in use with the simple commands it ends up running. The `{{x}}` left are the ones the gate fills in. */
function comandosPorPaso(config: Config, raiz: string): [string, string[]][] {
	const scripts = scriptsDeNpm(raiz);
	const enUso = pasosEnUso(config);
	return Object.entries(config.gate.steps)
		.filter(([nombre]) => enUso.has(nombre))
		.map(([nombre, paso]) => {
			const linea = paso.kind === 'playwright' ? (paso.wrapper ?? '') : paso.command;
			return [nombre, comandosSimples(conVars(linea, config.gate.vars), scripts)];
		});
}

/**
 * The steps that run the acceptance tests without a test list: they run the scenarios of pending features too, whose
 * steps do not exist yet, and the gate of the first role fails.
 */
export function pasosConEscenariosPendientes(config: Config, raiz: string): string[] {
	const [programa, ...argumentos] = config.acceptance.runCommand.filter((p) => p !== 'npx').map((p, i) => (i === 0 ? basename(p) : p));
	// With no argument that tells the acceptance tests apart, any run of the suite would match.
	if (!programa || argumentos.filter((a) => a !== 'run' && a !== 'test').length === 0) return [];
	const correAceptacion = (comando: string) => {
		const palabras = comando.split(' ').map((p, i) => (i < 2 ? basename(p) : p));
		return [programa, ...argumentos].every((p) => palabras.includes(p));
	};
	return comandosPorPaso(config, raiz)
		.filter(([, comandos]) => comandos.some((c) => correAceptacion(c) && !LISTA.test(c)))
		.map(([nombre]) => nombre);
}

/** The steps that start something in Docker, directly or through the Supabase CLI. */
export function pasosConDocker(config: Config, raiz: string): string[] {
	return comandosPorPaso(config, raiz)
		.filter(([, comandos]) => comandos.some((c) => DOCKER.test(c)))
		.map(([nombre]) => nombre);
}

/** Why this session cannot use Docker; undefined when it can. */
export function problemaDeDocker(): string | undefined {
	const r = spawnSync('docker', ['info'], { encoding: 'utf8', timeout: 10_000 });
	if (r.status === 0) return undefined;
	if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return 'falta instalarlo';
	if (/permission denied/i.test(`${r.stdout}${r.stderr}`)) return 'esta sesión no tiene permiso: si ya estás en el grupo docker, cerrá la sesión del sistema y volvé a entrar';
	return '`docker info` falla, revisá que el servicio esté corriendo';
}
