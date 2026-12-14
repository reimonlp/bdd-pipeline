// bdd-pipeline next [--opus] [--auto-skip] — which role comes next in the feature in progress, and with which prompt.
//
// The orchestrator runs it after verifying a role: it looks at the current
// package (<tmp>/paquete-actual) and the commits signed "By <rol>." in the
// shared worktree since the feature started, and prints the next role and its
// launch prompt, which includes the commit messages of the previous roles (the
// handoff), and how long it usually takes: the active time the SubagentStop hook
// recorded for each run (<tmp>/tiempos.jsonl), else the commit dates of each role.
// For the specification roles it looks at the package sections.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, type Config, expandir, rutaDeCheckout } from './config.ts';
import { type Marcador, MARCADORES, seccionDe } from './marcadores.ts';
import { comandoDeSalto, evaluarSalto } from './salto.ts';
import { anotarEvento, avanceDelRol, corridas, leerRegistro, minutos as minutosDe, muestrasPorRol, pasosDelLog, percentil, plazoPorEtapas, restante, textoDeEsperas, textoDelAvance, ultimoCommit } from './eta.ts';
import { agruparEnEtapas, commitEnRamaParalela, existeRamaParalela, grupoParaleloDe, ramaParalela, tmpsParalelos, worktreeParalelo } from './paralelo.ts';
import { REABIERTO } from './reopen.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));

let config: Config;
let PRINCIPAL: string;
let WORKTREE: string;
let escalado = false;

/** The tracking trailer with the role's model (frontmatter of <agents>/<rol>.md, or the escalated model on an escalated retry); empty when the project's trailer asks for no Co-Authored-By line (`gate.trailer` empty, or e.g. `^By [\w-]+\.$`). */
function firma(rol: string): string {
	const { models } = config;
	if (!/Co-Authored-By/i.test(config.gate.trailer)) return '';
	const claude = (modelo: string) => `Firma: Co-Authored-By: Claude ${models.claudeNames[modelo] ?? modelo} <noreply@anthropic.com>`;
	if (escalado) return claude(models.escalated);
	const definicion = leer(join(PRINCIPAL, config.paths.agents, `${rol}.md`)) ?? '';
	const matchModel = /^model:\s*([^\s]+)/m.exec(definicion)?.[1] ?? models.default;
	if (matchModel.startsWith('gemini')) {
		const etiqueta = models.geminiNames[matchModel] ?? matchModel.replace(/^gemini-/, '');
		return `Firma: Co-Authored-By: Google Gemini ${etiqueta} <noreply@google.com>`;
	}
	return claude(matchModel.replace(/^claude-/, ''));
}

function git(dir: string, ...args: string[]): string {
	return (spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '').trim();
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

/** A package section has its own content (not only the template text). */
function llena(paquete: string, marcador: Marcador, marca: RegExp): boolean {
	const secciones = new Map(
		readFileSync(paquete, 'utf8')
			.split(/^## /m)
			.slice(1)
			.map((s) => [s.slice(0, s.indexOf('\n')), s] as [string, string])
	);
	return marca.test(seccionDe(secciones, marcador) ?? '');
}

function siguienteDeEspecificacion(paquete: string): string | undefined {
	if (!llena(paquete, MARCADORES.specs, /\*\*S\d+\*\*[^«]*«/)) return 'spec-writer';
	const features = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	if (!llena(paquete, MARCADORES.artefactos, new RegExp(`\`${features}\\/[^\`]+\\.feature\``))) return 'gherkin-writer';
	return undefined;
}

/** The integration branch when the feature reached implementation, recorded next to the package: a rework moves it mid-chain and the merge-base would move. */
function baseDeLaFeature(paquete: string): string {
	const ruta = join(WORKTREE, config.paths.tmp, 'base-de-feature');
	const [anotado, sha] = (leer(ruta) ?? '').split('\n');
	if (sha && anotado === paquete) return sha;
	const base = git(WORKTREE, 'rev-parse', config.branches.integration);
	writeFileSync(ruta, `${paquete}\n${base}\n`);
	return base;
}

/** The feature's commit messages in the worktree, by role, in order. */
function commitsPorRol(base: string): Map<string, string[]> {
	const salida = spawnSync('git', ['-C', WORKTREE, 'log', '--reverse', '--format=%B%x00', `${base}..HEAD`], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}).stdout ?? '';
	const porRol = new Map<string, string[]>();
	for (const crudo of salida.split('\0')) {
		const mensaje = crudo.trim();
		if (!mensaje) continue;
		const rol = /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		if (rol) porRol.set(rol, [...(porRol.get(rol) ?? []), mensaje.replace(/^(By [\w-]+\.|Co-Authored-By:.*)$/gm, '').replace(/\n{3,}/g, '\n\n').trim()]);
	}
	return porRol;
}

/**
 * After `bdd-pipeline reopen <rol>` for this package: whether a role still counts as done. The roles before
 * <rol> keep their commits; <rol> and the ones after it need a commit after the reopen. Undefined without a reopen.
 */
function reabiertos(paquete: string, implementacion: string[]): ((rol: string) => boolean) | undefined {
	const [anotado, rol, sha] = (leer(join(WORKTREE, config.paths.tmp, REABIERTO)) ?? '').split('\n');
	if (anotado !== paquete || !rol || !sha || !implementacion.includes(rol)) return undefined;
	const despues = commitsPorRol(sha);
	const desde = implementacion.indexOf(rol);
	return (r) => implementacion.indexOf(r) < desde || despues.has(r);
}

/** With an absolute path: in a subagent cd does not persist between calls and a relative path would write in the main checkout. */
function lineaDeProgreso(rol: string, directorio: string): string {
	return `Progreso: antes de cada paso de tu rol, anotalo con \`echo "$(date +%H:%M) ${rol}: <paso>" >> ${directorio}/${config.paths.tmp}/progreso.log\`.`;
}

/** Caps huge diff --stat outputs in launch prompts to keep subagent context lean. */
function recortarDiffStat(diffStat: string, limite = 40): string {
	const lineas = diffStat.split('\n');
	if (lineas.length <= limite + 1) return diffStat;
	const resumen = lineas.at(-1) ?? '';
	const archivos = lineas.slice(0, -1);
	const visibles = archivos.slice(0, limite - 5);
	const omitidos = archivos.length - visibles.length;
	return [...visibles, `... (+${omitidos} archivos más)`, resumen].join('\n');
}

function prompt(rol: string, feature: string, paquete: string, traspaso: string[], diffStat: string, directorio = WORKTREE, rama?: string): string {
	const merge = rol === config.roles.mergesIntegration ? ` y \`git merge --no-edit ${config.branches.integration}\`` : '';
	const tmp = config.paths.tmp;
	const lineaWorktree = rama
		? `Worktree: ${directorio} (rama ${rama}). Antes de empezar: si no existe, crear con \`git -C ${WORKTREE} worktree add -b ${rama} ${directorio} HEAD && mkdir -p ${directorio}/${tmp} && cp ${WORKTREE}/${tmp}/paquete-actual ${WORKTREE}/${tmp}/base-de-feature ${directorio}/${tmp}/\`; luego cd a esa ruta${merge}.`
		: `Worktree: ${directorio}. Antes de empezar: cd a esa ruta${merge}.`;
	const lineas = [
		`Rol: ${rol}. Feature: ${feature}.`,
		lineaWorktree,
		`Paquete: ${paquete}`,
		firma(rol),
		lineaDeProgreso(rol, directorio)
	].filter((linea) => linea !== '');
	if (traspaso.length > 0) lineas.push('', 'Traspaso de los roles anteriores (sus mensajes de commit):', ...traspaso);
	if (diffStat) lineas.push('', 'Archivos cambiados en esta feature:', recortarDiffStat(diffStat));
	return lineas.join('\n');
}

/** The checkout where the role works; its tmp holds its timing record and progress log. */
const checkoutDelRol = (rol: string) => (config.roles.specification.includes(rol) ? PRINCIPAL : WORKTREE);

/** To announce and follow the role: how long it usually takes, what it already worked if it is resuming, and when what is left would end. The estimate is recorded to compare it with the actual time. */
function estimacion(rol: string, siguen: string[], paquete: string): string {
	const tmp = join(checkoutDelRol(rol), config.paths.tmp);
	const eventos = leerRegistro(join(PRINCIPAL, config.paths.tmp), join(WORKTREE, config.paths.tmp), ...tmpsParalelos(config, WORKTREE));
	const minutos = muestrasPorRol(WORKTREE, eventos, [rol, ...siguen]);
	const muestras = (r: string) => minutos.get(r) ?? [];
	const mediana = (r: string) => percentil(muestras(r), 0.5);
	const tipico = mediana(rol);
	const hasta = percentil(muestras(rol), 0.9);
	const ahora = Date.now();
	const todas = corridas(eventos);
	const avance = avanceDelRol(todas, pasosDelLog(join(tmp, 'progreso.log')), rol, paquete, ultimoCommit(checkoutDelRol(rol)), ahora);
	const activo = minutosDe(avance.activoMs);
	anotarEvento(tmp, { tipo: 'estimado', rol, paquete, momento: ahora, minutos: tipico ?? null, hasta: hasta ?? null });
	const delRol = tipico === undefined ? 'sin historial.' : `unos ${tipico} min (hasta ${hasta}).`;
	const lleva = textoDelAvance(muestras(rol), activo);
	const etapas = agruparEnEtapas(config, [rol, ...siguen]).map((etapa) =>
		etapa.map((r) => (r === rol ? restante(muestras(r), activo) : mediana(r)))
	);
	const cadena = plazoPorEtapas(etapas, ahora);
	const medidas = textoDeEsperas(todas, paquete, ahora, new Map(avance.reanudado === undefined ? [] : [[rol, avance.reanudado]]));
	const esperas = [
		...(medidas.length > 0 ? [`esperas por vos: ${medidas.join('; ')}`] : []),
		...(siguen.includes(config.roles.implementation[0]) ? [`la aprobación de la especificación antes de ${config.roles.implementation[0]} (no se mide)`] : [])
	];
	return [
		`ESTIMADO: ${rol} ${delRol}${lleva ? ` Lleva ${lleva}.` : ''}${cadena ? ` Lo que falta de la cadena: ${cadena}.` : ''}`,
		...(esperas.length > 0 ? [`ESPERAS: aparte de la ETA, ${esperas.join('; ')}.`] : []),
		`SEGUIR: ${config.commands.follow} ${rol}${tipico === undefined ? '' : ` ${tipico}`}`,
		expandir(config.prompts.learnings, { role: rol }),
		''
	].join('\n');
}

function imprimirDeEspecificacion(rol: string, paquete: string): void {
	const { specification: ESPECIFICACION, implementation: IMPLEMENTACION } = config.roles;
	console.log(estimacion(rol, [...ESPECIFICACION.slice(ESPECIFICACION.indexOf(rol) + 1), ...IMPLEMENTACION], paquete));
	console.log(`SIGUIENTE: ${rol}\n\nRol: ${rol}. Feature: ${basename(paquete, '.md')}.\nWorktree: ${PRINCIPAL} (rama ${config.branches.integration}).\nPaquete: ${paquete}\n${[firma(rol), lineaDeProgreso(rol, PRINCIPAL)].filter((linea) => linea !== '').join('\n')}`);
}

/** The next specification role of the main checkout's package; once specified, its chain waits for the worktree's feature. */
function siguienteDelPrincipal(anotado: string, enImplementacion: string | undefined): number {
	const paquete = leer(join(PRINCIPAL, anotado));
	if (!paquete) {
		console.log(`No hay feature en especificación: el ${config.roles.specification[0]} arranca una nueva (escribí ${anotado} del checkout principal).`);
		return 0;
	}
	const rol = siguienteDeEspecificacion(join(PRINCIPAL, paquete));
	if (rol) {
		imprimirDeEspecificacion(rol, paquete);
		return 0;
	}
	const feature = basename(paquete, '.md');
	const otra = enImplementacion && enImplementacion !== paquete ? basename(enImplementacion, '.md') : undefined;
	console.log(
		otra
			? `Especificación de ${feature} completa: mostrala al usuario para que la apruebe. Su ${config.roles.implementation[0]} arranca después del sync de ${otra}: entonces escribí ${paquete} en ${anotado} del worktree y pedí next.`
			: `Especificación de ${feature} completa: mostrala al usuario para que la apruebe; después pedí next.`
	);
	return 0;
}

/** Parses `git diff --numstat -z` into total changed lines and exact destination paths (handles renames & spaces). */
function analizarNumstatZ(salida: string): { lineas: number; archivos: string[] } {
	let lineas = 0;
	const archivos: string[] = [];
	const partes = salida.split('\0');
	for (let i = 0; i < partes.length; i++) {
		const parte = partes[i];
		if (!parte) continue;
		const [agregadas, borradas, ruta] = parte.split('\t');
		const a = Number.parseInt(agregadas ?? '', 10);
		const b = Number.parseInt(borradas ?? '', 10);
		if (!Number.isNaN(a)) lineas += a;
		if (!Number.isNaN(b)) lineas += b;
		if (ruta === '') {
			// Rename/copy entry in -z mode: next two NUL-separated tokens are old path and new path.
			const destino = partes[i + 2];
			if (destino) archivos.push(destino);
			i += 2;
		} else if (ruta) {
			archivos.push(ruta);
		}
	}
	return { lineas, archivos };
}

export function main(args: string[]): number {
	config = cargarConfig();
	PRINCIPAL = rutaDeCheckout(config, config.paths.mainCheckout);
	WORKTREE = rutaDeCheckout(config, config.paths.worktree);
	escalado = args.includes('--opus');
	const { specification: ESPECIFICACION, implementation: IMPLEMENTACION } = config.roles;
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const enImplementacion = leer(join(WORKTREE, anotado));
	// --especificacion: the main checkout's feature, specified while the worktree implements another one.
	if (args.includes('--especificacion')) return siguienteDelPrincipal(anotado, enImplementacion);
	const paquete = enImplementacion ?? leer(join(PRINCIPAL, anotado));
	if (!paquete) {
		console.log(`No hay feature en curso: el ${ESPECIFICACION[0]} arranca una nueva (escribí ${anotado}).`);
		return 0;
	}
	const feature = basename(paquete, '.md');
	const deEspecificacion = siguienteDeEspecificacion(join(PRINCIPAL, paquete));
	if (deEspecificacion) {
		imprimirDeEspecificacion(deEspecificacion, paquete);
		return 0;
	}
	const autoSkip = args.includes('--auto-skip');
	const base = baseDeLaFeature(paquete);
	const textoPaquete = leer(join(PRINCIPAL, paquete));
	let hechos = commitsPorRol(base);
	let rehechos = reabiertos(paquete, IMPLEMENTACION);
	let pendiente = (r: string) => !hechos.has(r) || (rehechos !== undefined && !rehechos(r));
	let siguiente = IMPLEMENTACION.find(pendiente);
	const numstatCrudo = spawnSync('git', ['-C', WORKTREE, 'diff', '--numstat', '-z', base, 'HEAD'], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}).stdout ?? '';
	const { lineas: numstat, archivos: archivosCambiados } = analizarNumstatZ(numstatCrudo);
	const diffStat = git(WORKTREE, 'diff', '--stat', base, 'HEAD');
	const saltosFallidos = new Set<string>();

	if (autoSkip) {
		while (siguiente) {
			const grupoActual = grupoParaleloDe(config, siguiente);
			const hayRamaParalela = grupoActual ? grupoActual.filter(pendiente).some((r) => existeRamaParalela(WORKTREE, config, r)) : false;
			if (hayRamaParalela) break;
			const salto = evaluarSalto(config, siguiente, textoPaquete, archivosCambiados, numstat);
			if (!salto.saltear) break;
			const r = spawnSync(process.execPath, [CLI, 'skip', siguiente], {
				cwd: WORKTREE,
				encoding: 'utf8',
				env: { ...process.env, BDD_PIPELINE_CONFIG: config.archivo }
			});
			if (r.status !== 0) {
				saltosFallidos.add(siguiente);
				const motivo = (r.stderr || r.stdout).trim().split('\n')[0];
				console.log(`AUTO-SKIP ${siguiente}: no se pudo saltear${motivo ? ` (${motivo})` : ''} (lanzar el rol).\n`);
				break;
			}
			console.log(`SALTEADO: ${siguiente} — ${salto.motivo}\n`);
			// Skip leaves an empty commit, so diff stats and changed files are unchanged.
			hechos = commitsPorRol(base);
			rehechos = reabiertos(paquete, IMPLEMENTACION);
			pendiente = (r2: string) => !hechos.has(r2) || (rehechos !== undefined && !rehechos(r2));
			siguiente = IMPLEMENTACION.find(pendiente);
		}
	}

	if (!siguiente) {
		const { integration, worktree } = config.branches;
		console.log(`SIGUIENTE: sync — ${IMPLEMENTACION.at(-1)} terminó ${feature}: merge de ${worktree} en ${integration}, merge de ${integration} en el worktree, ${config.prompts.closing}.`);
		return 0;
	}
	if (siguiente === IMPLEMENTACION[0] && !hechos.size) console.log(`(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al ${siguiente}.)\n`);
	const traspasoDe = (rol: string) =>
		(config.roles.handoff[rol] ?? [])
			.filter((r) => hechos.has(r))
			.flatMap((r) => (hechos.get(r) ?? []).map((m) => `--- ${r} ---\n${m}`));

	const grupo = grupoParaleloDe(config, siguiente);
	if (grupo) {
		const pendientesDelGrupo = grupo.filter(pendiente);
		const listosEnParalelo = pendientesDelGrupo.filter((r) => commitEnRamaParalela(WORKTREE, config, r, base) !== undefined);
		const faltanEnParalelo = pendientesDelGrupo.filter((r) => !listosEnParalelo.includes(r));
		const hayRama = pendientesDelGrupo.some((r) => existeRamaParalela(WORKTREE, config, r));
		if (pendientesDelGrupo.length > 0 && faltanEnParalelo.length === 0) {
			console.log(`SIGUIENTE: merge — terminaron ${pendientesDelGrupo.join(', ')} en paralelo. Correr \`bdd-pipeline merge\` para integrarlos en ${WORKTREE} (${config.branches.worktree}).`);
			return 0;
		}
		if (pendientesDelGrupo.length > 1 || hayRama) {
			const indiceUltimo = Math.max(...grupo.map((r) => IMPLEMENTACION.indexOf(r)));
			const siguen = [...faltanEnParalelo.slice(1), ...IMPLEMENTACION.slice(indiceUltimo + 1)];
			console.log(`PARALELO: ${faltanEnParalelo.join(', ')}\n`);
			console.log(estimacion(faltanEnParalelo[0], siguen, paquete));
			for (const rol of faltanEnParalelo) {
				const salto = evaluarSalto(config, rol, textoPaquete, archivosCambiados, numstat);
				if (salto.saltear && !saltosFallidos.has(rol)) console.log(`SALTEAR: ${rol} — ${salto.motivo}. Correr \`cd ${WORKTREE} && ${comandoDeSalto(config)} ${rol}\`: si da 0, volver a pedir el siguiente; si no, lanzar el rol.\n`);
				console.log(`SIGUIENTE: ${rol}\n\n${prompt(rol, feature, paquete, traspasoDe(rol), diffStat, worktreeParalelo(WORKTREE, rol), ramaParalela(config, rol))}\n`);
			}
			console.log(`Cuando terminen, correr \`bdd-pipeline merge\` para integrarlos en ${WORKTREE}.`);
			return 0;
		}
	}

	console.log(estimacion(siguiente, IMPLEMENTACION.slice(IMPLEMENTACION.indexOf(siguiente) + 1), paquete));
	const salto = evaluarSalto(config, siguiente, textoPaquete, archivosCambiados, numstat);
	if (salto.saltear && !saltosFallidos.has(siguiente)) console.log(`SALTEAR: ${siguiente} — ${salto.motivo}. Correr \`cd ${WORKTREE} && ${comandoDeSalto(config)} ${siguiente}\`: si da 0, volver a pedir el siguiente; si no, lanzar el rol.\n`);
	console.log(`SIGUIENTE: ${siguiente}\n\n${prompt(siguiente, feature, paquete, traspasoDe(siguiente), diffStat)}`);
	return 0;
}
