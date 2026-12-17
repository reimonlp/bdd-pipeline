// bdd-pipeline doctor — healthcheck and environment diagnostics.
// Validates config, git branches, worktree link, paths, external tools, and hooks; with --smoke, also runs the
// gates on a toy feature in a throwaway copy.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, encontrarConfig, rutaDeCheckout, rutaDelProyecto, TRAILER_INICIAL } from './config.ts';
import { restaurarMutacionHuerfana } from './bloqueo.ts';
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

export function main(args: string[] = []): number {
	const desconocida = args.find((a) => a !== '--smoke');
	if (desconocida !== undefined) {
		console.error('uso: bdd-pipeline doctor [--smoke]');
		return 1;
	}
	const cwd = process.cwd();
	const items: ItemDiagnostico[] = [];

	let archivoConfig: string;
	try {
		archivoConfig = encontrarConfig(cwd);
	} catch (error) {
		console.error(`✗ Configuración: ${(error as Error).message}`);
		return 1;
	}

	let config: ReturnType<typeof cargarConfig>;
	try {
		config = cargarConfig(archivoConfig);
		items.push({ tipo: 'ok', mensaje: `Configuración: OK (${archivoConfig})` });
	} catch (error) {
		console.error(`✗ Configuración inválida en ${archivoConfig}: ${(error as Error).message}`);
		return 1;
	}

	const trailer = repararTrailer(archivoConfig, config.gate.trailer);
	if (trailer) items.push(trailer);

	// mutate runs in either checkout; a SIGKILL leaves its mutant in the source and its record in tmp.
	for (const checkout of new Set([config.paths.mainCheckout, config.paths.worktree].map((ruta) => rutaDeCheckout(config, ruta)))) {
		const restaurada = restaurarMutacionHuerfana(join(checkout, config.paths.tmp));
		if (restaurada) items.push({ tipo: 'aviso', mensaje: `restauré ${restaurada.archivo}, que quedó mutado por una corrida de mutate que murió (pid ${restaurada.pid})` });
	}

	// 1. Git y ramas
	const wtList = correrGit(cwd, 'worktree', 'list', '--porcelain');
	if (!wtList.ok) {
		items.push({ tipo: 'error', mensaje: 'Git: el directorio actual no es un repositorio Git' });
	} else {
		// Rama de integración
		const ramaInt = config.branches.integration;
		const ramaCheck = correrGit(cwd, 'rev-parse', '--verify', ramaInt);
		if (ramaCheck.ok) {
			items.push({ tipo: 'ok', mensaje: `Git: rama de integración '${ramaInt}' presente` });
		} else {
			items.push({ tipo: 'error', mensaje: `Git: rama de integración '${ramaInt}' no encontrada en el repositorio` });
		}

		// Worktree
		const rutaWorktree = rutaDeCheckout(config, config.paths.worktree);
		const lineasWt = wtList.salida.split('\n');
		const worktrees: { ruta: string; rama?: string }[] = [];
		let actual: { ruta: string; rama?: string } | undefined;

		for (const linea of lineasWt) {
			if (linea.startsWith('worktree ')) {
				actual = { ruta: linea.slice('worktree '.length).trim() };
				worktrees.push(actual);
			} else if (linea.startsWith('branch ') && actual) {
				actual.rama = linea.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
			}
		}

		const encontrado = worktrees.find((w) => w.ruta === rutaWorktree);
		if (!encontrado) {
			items.push({
				tipo: 'error',
				mensaje: `Worktree no vinculado en ${rutaWorktree}`,
				detalle: `Inicializalo con:\n    git worktree add ${config.paths.worktree} -b ${config.branches.worktree} ${config.branches.integration}`
			});
		} else if (encontrado.rama && encontrado.rama !== config.branches.worktree) {
			items.push({
				tipo: 'aviso',
				mensaje: `Worktree en ${rutaWorktree} está en la rama '${encontrado.rama}' (configuración espera '${config.branches.worktree}')`
			});
		} else {
			items.push({ tipo: 'ok', mensaje: `Worktree vinculado en ${rutaWorktree} (rama '${config.branches.worktree}')` });
		}
	}

	// 2. Archivos y rutas requeridas
	const specRuta = join(cwd, config.paths.spec);
	if (existsSync(specRuta)) {
		items.push({ tipo: 'ok', mensaje: `Archivo de especificación: ${config.paths.spec}` });
	} else {
		items.push({ tipo: 'error', mensaje: `Falta archivo de especificación en ${config.paths.spec}` });
	}

	const pendingRuta = join(cwd, config.paths.pending);
	if (existsSync(pendingRuta)) {
		items.push({ tipo: 'ok', mensaje: `Archivo de pendientes: ${config.paths.pending}` });
	} else {
		items.push({ tipo: 'aviso', mensaje: `Archivo de pendientes no encontrado en ${config.paths.pending}` });
	}

	if (config.acceptance?.featuresDir) {
		const featDir = join(cwd, config.acceptance.featuresDir);
		if (existsSync(featDir)) {
			items.push({ tipo: 'ok', mensaje: `Directorio de features: ${config.acceptance.featuresDir}` });
		} else {
			items.push({ tipo: 'aviso', mensaje: `Directorio de features no existe: ${config.acceptance.featuresDir}` });
		}
	}

	if (config.acceptance && config.acceptance.mutationRunner !== 'in-process' && pasosParecenSincronos(join(cwd, config.acceptance.stepsModule ?? ''))) {
		items.push({
			tipo: 'aviso',
			mensaje: 'Los steps parecen síncronos y la mutación del Gherkin usa "process"',
			detalle: `Agregá en "acceptance": "mutationRunner": "in-process"\nVer ${fileURLToPath(new URL('../docs/tuning.md', import.meta.url))}, punto 5`
		});
	}

	// Before the first steps exist there is nothing to mutate, so a fresh project is not warned.
	if (config.acceptance?.equivalenceModule && existsSync(join(cwd, config.acceptance.stepsModule)) && !existsSync(join(cwd, config.acceptance.equivalenceModule))) {
		items.push({
			tipo: 'aviso',
			mensaje: `Falta el módulo de equivalencias en ${config.acceptance.equivalenceModule}: la mutación del Gherkin no va a correr`,
			detalle: `Tiene que exportar isEquivalent. Ver ${fileURLToPath(new URL('../docs/acceptance.md', import.meta.url))}`
		});
	}

	const sinFiltro = config.acceptance ? pasosConEscenariosPendientes(config, cwd) : [];
	if (sinFiltro.length > 0) {
		items.push({
			tipo: 'aviso',
			mensaje: `Corren también los escenarios de las features pendientes, que todavía no tienen pasos: ${sinFiltro.join(', ')}`,
			detalle: 'Agregá {{implementedTests}} o {{packageTests}} a la corrida de aceptación de esos pasos.'
		});
	}

	// 3. Herramientas externas (tools.*)
	for (const [nombre, rutaDeclarada] of Object.entries(config.tools)) {
		const ruta = rutaDelProyecto(config, rutaDeclarada);
		if (!existsSync(ruta)) {
			items.push({ tipo: 'aviso', mensaje: `Herramienta '${nombre}' (${rutaDeclarada}) no existe en ${ruta}` });
		} else {
			// Si no es archivo de datos (ej .edn, .json), chequear si es ejecutable
			if (!ruta.endsWith('.edn') && !ruta.endsWith('.json')) {
				try {
					accessSync(ruta, constants.X_OK);
					items.push({ tipo: 'ok', mensaje: `Herramienta '${nombre}': ejecutable (${ruta})` });
				} catch {
					items.push({ tipo: 'aviso', mensaje: `Herramienta '${nombre}' existe pero no tiene permisos de ejecución (+x)` });
				}
			} else {
				items.push({ tipo: 'ok', mensaje: `Herramienta '${nombre}': archivo presente (${ruta})` });
			}
		}
	}

	// 4. Dependencias del sistema
	if (config.tools.apsBbEdn || Object.values(config.gate.steps).some((s) => 'command' in s && s.command?.includes('bb '))) {
		if (hayComando('bb')) {
			items.push({ tipo: 'ok', mensaje: 'Sistema: babashka (bb) disponible' });
		} else {
			items.push({ tipo: 'error', mensaje: 'Sistema: falta Babashka (bb) en $PATH (requerido por gherkin-parser y mutación)' });
		}
	}

	const conDocker = pasosConDocker(config, cwd);
	const docker = conDocker.length > 0 ? problemaDeDocker() : undefined;
	if (docker) {
		items.push({ tipo: 'aviso', mensaje: `Sistema: Docker no está disponible: ${docker}`, detalle: `Lo usan los pasos: ${conDocker.join(', ')}` });
	} else if (conDocker.length > 0) {
		items.push({ tipo: 'ok', mensaje: 'Sistema: Docker disponible' });
	}

	// 5. Hook SubagentStop
	const settingsPath = join(cwd, '.claude/settings.json');
	if (existsSync(settingsPath)) {
		try {
			const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
			const stopHooks = settings?.hooks?.SubagentStop ?? [];
			const tieneHook = stopHooks.some(
				(g: { hooks?: { command?: string }[] }) => Array.isArray(g.hooks) && g.hooks.some((h) => typeof h.command === 'string' && PROPIO.test(h.command))
			);
			if (tieneHook) {
				items.push({ tipo: 'ok', mensaje: 'Claude Code: hook SubagentStop conectado' });
			} else {
				items.push({
					tipo: 'aviso',
					mensaje: 'Claude Code: hook SubagentStop no configurado en .claude/settings.json',
					detalle: "Corré 'bdd-pipeline install' para conectarlo."
				});
			}
		} catch {
			items.push({ tipo: 'aviso', mensaje: 'Claude Code: .claude/settings.json no es JSON válido' });
		}
	}

	if (args.includes('--smoke')) {
		console.error('Probando los gates con una feature de prueba, en una copia del último commit…');
		probarConHumo(config, (resultado) => items.push(resultado));
	}

	// Imprimir diagnóstico
	console.log('\n--- Diagnóstico bdd-pipeline doctor ---');
	let errores = 0;
	let avisos = 0;

	for (const item of items) {
		const icono = item.tipo === 'ok' ? '✓' : item.tipo === 'aviso' ? '!' : '✗';
		console.log(`${icono} ${item.mensaje}`);
		if (item.detalle) {
			console.log(`    ${item.detalle.replace(/\n/g, '\n    ')}`);
		}
		if (item.tipo === 'error') errores++;
		if (item.tipo === 'aviso') avisos++;
	}

	console.log('---------------------------------------');
	if (errores > 0) {
		console.log(`Resultado: ${errores} error(es) bloqueante(s), ${avisos} advertencia(s).\n`);
		return 1;
	}

	if (avisos > 0) {
		console.log(`Resultado: TODO OK (${avisos} advertencia(s) no bloqueante(s)).\n`);
		return 0;
	}

	console.log('Resultado: TODO OK. El entorno está listo para el pipeline.\n');
	return 0;
}
