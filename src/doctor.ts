// bdd-pipeline doctor — healthcheck and environment diagnostics.
// Validates config, git branches, worktree link, paths, external tools, and hooks; with --smoke, also runs the
// gates on a toy feature in a throwaway copy.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout, rutaDelProyecto, TRAILER_INICIAL } from './config.ts';
import { avisoDeConservada, restaurarMutacionHuerfana } from './mutando.ts';
import { pasosConDocker, pasosConEscenariosPendientes, problemaDeDocker } from './doctor-comandos.ts';
import { probarConHumo } from './doctor-smoke.ts';
import { PROPIO } from './install.ts';

interface ItemDiagnostico {
	tipo: 'ok' | 'aviso' | 'error';
	mensaje: string;
	detalle?: string;
}

function correrGit(cwd: string, ...args: string[]): { ok: boolean; salida: string } {
	const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
	return { ok: r.status === 0, salida: (r.stdout ?? '').trim() };
}

function hayComando(cmd: string): boolean {
	for (const dir of (process.env.PATH ?? '').split(delimiter)) {
		if (!dir) continue;
		const ruta = join(dir, cmd);
		try {
			accessSync(ruta, constants.X_OK);
			if (statSync(ruta).isFile()) return true;
		} catch {
			// Continue searching PATH.
		}
	}
	return false;
}

/** The gate.trailer the buggy init wrote (the dot before `com` escaped twice): the only value doctor repairs. */
export const TRAILER_ROTO = '^Co-Authored-By: (Claude .+ <noreply@anthropic\\\\.com>|Google Gemini .+ <noreply@google\\\\.com>)$';

const VALOR_TRAILER = /("trailer"\s*:\s*)("(?:[^"\\]|\\.)*")/g;

/** The config text with the broken gate.trailer value replaced by the one init writes; every other byte stays as it was. */
function corregirTrailer(texto: string): string {
	return texto.replace(VALOR_TRAILER, (completo, clave: string, valor: string) =>
		JSON.parse(valor) === TRAILER_ROTO ? `${clave}${JSON.stringify(TRAILER_INICIAL)}` : completo
	);
}

/** Rewrites the loaded config's broken gate.trailer in place (no commit): a warning when fixed, an error when the file cannot be written, nothing otherwise. */
function repararTrailer(archivoConfig: string, trailer: string): ItemDiagnostico | undefined {
	if (trailer !== TRAILER_ROTO) return undefined;
	try {
		writeFileSync(archivoConfig, corregirTrailer(readFileSync(archivoConfig, 'utf8')));
		return { tipo: 'aviso', mensaje: `gate.trailer roto en ${archivoConfig}: lo corregí`, detalle: 'Commiteá el archivo para que el cambio quede en el repo.' };
	} catch {
		return { tipo: 'error', mensaje: `gate.trailer roto en ${archivoConfig}: no pude corregirlo` };
	}
}

const TYPESCRIPT = /\.[mc]?ts$/;
const COMENTARIO = /^\s*(\/\/|\/\*|\*)/;
const ASINCRONO = /\b(async|await|Promise)\b|\.then\(/;

/**
 * Whether no TypeScript file in the steps module's directory mentions asynchronous code. Only whole-line
 * comments are skipped, so any doubt counts as asynchronous: the warning is a suggestion and must not mislead.
 */
function pasosParecenSincronos(stepsModule: string): boolean {
	if (!TYPESCRIPT.test(stepsModule) || !existsSync(stepsModule)) return false;
	const carpeta = dirname(stepsModule);
	return readdirSync(carpeta, { recursive: true, encoding: 'utf8' })
		.filter((archivo) => TYPESCRIPT.test(archivo))
		.every((archivo) => !readFileSync(join(carpeta, archivo), 'utf8').split('\n').some((linea) => !COMENTARIO.test(linea) && ASINCRONO.test(linea)));
}

const ok = (mensaje: string): ItemDiagnostico => ({ tipo: 'ok', mensaje });
const aviso = (mensaje: string, detalle?: string): ItemDiagnostico => ({ tipo: 'aviso', mensaje, detalle });
const error = (mensaje: string, detalle?: string): ItemDiagnostico => ({ tipo: 'error', mensaje, detalle });

/** mutate runs in either checkout; a SIGKILL leaves its mutant in the source and its record in tmp. */
function mutantesHuerfanos(config: Config): ItemDiagnostico[] {
	const checkouts = new Set([config.paths.mainCheckout, config.paths.worktree].map((ruta) => rutaDeCheckout(config, ruta)));
	return [...checkouts].flatMap((checkout) => {
		const huerfana = restaurarMutacionHuerfana(join(checkout, config.paths.tmp));
		if (!huerfana) return [];
		const { pid, archivo, conservado } = huerfana;
		return [aviso(conservado ? avisoDeConservada({ ...huerfana, conservado }) : `restauré ${archivo}, que quedó mutado por una corrida de mutate que murió (pid ${pid})`)];
	});
}

/** The worktrees in the output of `git worktree list --porcelain`. */
function leerWorktrees(porcelana: string): { ruta: string; rama?: string }[] {
	const worktrees: { ruta: string; rama?: string }[] = [];
	for (const linea of porcelana.split('\n')) {
		const actual = worktrees.at(-1);
		if (linea.startsWith('worktree ')) worktrees.push({ ruta: linea.slice('worktree '.length).trim() });
		else if (linea.startsWith('branch ') && actual) actual.rama = linea.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
	}
	return worktrees;
}

function revisarWorktree(config: Config, porcelana: string): ItemDiagnostico {
	const { integration, worktree: esperada } = config.branches;
	const ruta = rutaDeCheckout(config, config.paths.worktree);
	const encontrado = leerWorktrees(porcelana).find((w) => w.ruta === ruta);
	if (!encontrado) return error(`Worktree no vinculado en ${ruta}`, `Inicializalo con:\n    git worktree add ${config.paths.worktree} -b ${esperada} ${integration}`);
	if (encontrado.rama && encontrado.rama !== esperada) return aviso(`Worktree en ${ruta} está en la rama '${encontrado.rama}' (configuración espera '${esperada}')`);
	return ok(`Worktree vinculado en ${ruta} (rama '${esperada}')`);
}

function revisarGit(config: Config, cwd: string): ItemDiagnostico[] {
	const lista = correrGit(cwd, 'worktree', 'list', '--porcelain');
	if (!lista.ok) return [error('Git: el directorio actual no es un repositorio Git')];
	const rama = config.branches.integration;
	return [
		correrGit(cwd, 'rev-parse', '--verify', rama).ok
			? ok(`Git: rama de integración '${rama}' presente`)
			: error(`Git: rama de integración '${rama}' no encontrada en el repositorio`),
		revisarWorktree(config, lista.salida)
	];
}

function revisarRutas(config: Config, cwd: string): ItemDiagnostico[] {
	const { spec, pending } = config.paths;
	const features = config.acceptance?.featuresDir;
	const hay = (ruta: string) => existsSync(join(cwd, ruta));
	return [
		hay(spec) ? ok(`Archivo de especificación: ${spec}`) : error(`Falta archivo de especificación en ${spec}`),
		hay(pending) ? ok(`Archivo de pendientes: ${pending}`) : aviso(`Archivo de pendientes no encontrado en ${pending}`),
		...(features ? [hay(features) ? ok(`Directorio de features: ${features}`) : aviso(`Directorio de features no existe: ${features}`)] : [])
	];
}

const guia = (archivo: string): string => fileURLToPath(new URL(`../docs/${archivo}`, import.meta.url));

function revisarAceptacion(config: Config, cwd: string): ItemDiagnostico[] {
	const { acceptance } = config;
	if (!acceptance) return [];
	const items: ItemDiagnostico[] = [];
	if (acceptance.mutationRunner !== 'in-process' && pasosParecenSincronos(join(cwd, acceptance.stepsModule ?? ''))) {
		items.push(aviso('Los steps parecen síncronos y la mutación del Gherkin usa "process"', `Agregá en "acceptance": "mutationRunner": "in-process"\nVer ${guia('tuning.md')}, punto 5`));
	}
	// Before the first steps exist there is nothing to mutate, so a fresh project is not warned.
	if (acceptance.equivalenceModule && existsSync(join(cwd, acceptance.stepsModule)) && !existsSync(join(cwd, acceptance.equivalenceModule))) {
		items.push(aviso(`Falta el módulo de equivalencias en ${acceptance.equivalenceModule}: la mutación del Gherkin no va a correr`, `Tiene que exportar isEquivalent. Ver ${guia('acceptance.md')}`));
	}
	const sinFiltro = pasosConEscenariosPendientes(config, cwd);
	if (sinFiltro.length > 0) {
		items.push(
			aviso(
				`Corren también los escenarios de las features pendientes, que todavía no tienen pasos: ${sinFiltro.join(', ')}`,
				'Agregá {{implementedTests}} o {{packageTests}} a la corrida de aceptación de esos pasos.'
			)
		);
	}
	return items;
}

function revisarHerramienta(nombre: string, declarada: string, ruta: string): ItemDiagnostico {
	if (!existsSync(ruta)) return aviso(`Herramienta '${nombre}' (${declarada}) no existe en ${ruta}`);
	// A data file is read, not run.
	if (/\.(edn|json)$/.test(ruta)) return ok(`Herramienta '${nombre}': archivo presente (${ruta})`);
	try {
		accessSync(ruta, constants.X_OK);
		return ok(`Herramienta '${nombre}': ejecutable (${ruta})`);
	} catch {
		return aviso(`Herramienta '${nombre}' existe pero no tiene permisos de ejecución (+x)`);
	}
}

function revisarBabashka(config: Config): ItemDiagnostico[] {
	if (!config.tools.apsBbEdn && !Object.values(config.gate.steps).some((s) => 'command' in s && s.command?.includes('bb '))) return [];
	return [
		hayComando('bb')
			? ok('Sistema: babashka (bb) disponible')
			: error('Sistema: falta Babashka (bb) en $PATH (requerido por gherkin-parser y mutación)')
	];
}

function revisarDocker(config: Config, cwd: string): ItemDiagnostico[] {
	const pasos = pasosConDocker(config, cwd);
	if (pasos.length === 0) return [];
	const problema = problemaDeDocker();
	return [problema ? aviso(`Sistema: Docker no está disponible: ${problema}`, `Lo usan los pasos: ${pasos.join(', ')}`) : ok('Sistema: Docker disponible')];
}

function revisarHook(cwd: string): ItemDiagnostico[] {
	const ruta = join(cwd, '.claude/settings.json');
	if (!existsSync(ruta)) return [];
	try {
		const grupos: { hooks?: { command?: string }[] }[] = JSON.parse(readFileSync(ruta, 'utf8'))?.hooks?.SubagentStop ?? [];
		const conectado = grupos.some((g) => Array.isArray(g.hooks) && g.hooks.some((h) => typeof h.command === 'string' && PROPIO.test(h.command)));
		return [
			conectado
				? ok('Claude Code: hook SubagentStop conectado')
				: aviso('Claude Code: hook SubagentStop no configurado en .claude/settings.json', "Corré 'bdd-pipeline install' para conectarlo.")
		];
	} catch {
		return [aviso('Claude Code: .claude/settings.json no es JSON válido')];
	}
}

const ICONOS = { ok: '✓', aviso: '!', error: '✗' };

/** Prints the diagnosis and returns the exit code: only an error fails. */
function informar(items: ItemDiagnostico[]): number {
	console.log('\n--- Diagnóstico bdd-pipeline doctor ---');
	for (const { tipo, mensaje, detalle } of items) {
		console.log(`${ICONOS[tipo]} ${mensaje}`);
		if (detalle) console.log(`    ${detalle.replace(/\n/g, '\n    ')}`);
	}
	console.log('---------------------------------------');
	const cuantos = (tipo: ItemDiagnostico['tipo']) => items.filter((i) => i.tipo === tipo).length;
	const [errores, avisos] = [cuantos('error'), cuantos('aviso')];
	if (errores > 0) {
		console.log(`Resultado: ${errores} error(es) bloqueante(s), ${avisos} advertencia(s).\n`);
		return 1;
	}
	console.log(avisos > 0 ? `Resultado: TODO OK (${avisos} advertencia(s) no bloqueante(s)).\n` : 'Resultado: TODO OK. El entorno está listo para el pipeline.\n');
	return 0;
}

/** The config of the project and its file; undefined, with the reason on stderr, when there is none to diagnose. */
function abrirConfig(cwd: string): { archivo: string; config: Config } | undefined {
	let archivo: string | undefined;
	try {
		archivo = encontrarConfig(cwd);
		return { archivo, config: cargarConfig(archivo) };
	} catch (causa) {
		console.error(`✗ Configuración${archivo === undefined ? '' : ` inválida en ${archivo}`}: ${(causa as Error).message}`);
		return undefined;
	}
}

export function main(args: string[] = []): number {
	if (args.some((a) => a !== '--smoke')) {
		console.error('uso: bdd-pipeline doctor [--smoke]');
		return 1;
	}
	const cwd = process.cwd();
	const abierta = abrirConfig(cwd);
	if (!abierta) return 1;
	const { archivo, config } = abierta;
	const items = [
		ok(`Configuración: OK (${archivo})`),
		...[repararTrailer(archivo, config.gate.trailer)].filter((item) => item !== undefined),
		...mutantesHuerfanos(config),
		...revisarGit(config, cwd),
		...revisarRutas(config, cwd),
		...revisarAceptacion(config, cwd),
		...Object.entries(config.tools).map(([nombre, declarada]) => revisarHerramienta(nombre, declarada, rutaDelProyecto(config, declarada))),
		...revisarBabashka(config),
		...revisarDocker(config, cwd),
		...revisarHook(cwd)
	];
	if (args.includes('--smoke')) {
		console.error('Probando los gates con una feature de prueba, en una copia del último commit…');
		probarConHumo(config, (resultado) => items.push(resultado));
	}
	return informar(items);
}
