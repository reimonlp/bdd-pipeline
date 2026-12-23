// bdd-pipeline next [--opus] [--especificacion] [--auto-skip] — which role comes next in the feature in progress, and with which prompt.
//
// The orchestrator runs it after verifying a role: it looks at the current
// package (<tmp>/paquete-actual) and the commits signed "By <rol>." in the
// shared worktree since the feature started, and prints the next role and its
// launch prompt, which includes the commit messages of the previous roles (the
// handoff), and how long it usually takes: the active time the SubagentStop hook
// recorded for each run (<tmp>/tiempos.jsonl), else the commit dates of each role.
// For the specification roles it looks at the package sections and their commits.
// A role whose commit has no green gate is given again before the chain goes on
// (spec «next: the green gate of the previous role»). The decision is data first
// (`calcularNext`), and the text is built from it (`textoDeNext`), so the MCP
// server and the CLI cannot disagree.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, type Config, expandir, publicarDatos, rutaDeCheckout, VARIABLE_DE_DATOS } from './config.ts';
import { type Marcador, MARCADORES, seccionDe } from './marcadores.ts';
import { comandoDeSalto, evaluarSalto } from './salto.ts';
import { anotarEvento, avanceDelRol, corridas, leerRegistro, minutos as minutosDe, muestrasPorRol, pasosDelLog, percentil, plazoPorEtapas, restante, textoDeEsperas, textoDelAvance, ultimoCommit } from './eta.ts';
import { commitDelSelloVerde, registroRojo } from './gate.ts';
import { agruparEnEtapas, commitEnRamaParalela, existeRamaParalela, grupoParaleloDe, ramaParalela, tmpsParalelos, worktreeParalelo } from './paralelo.ts';
import { REABIERTO } from './reopen.ts';
import { leer, salidaDeGit as git } from './sistema.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));

/** What `next` decided (spec «MCP: one data base»). */
export type AccionDeNext = 'rol' | 'paralelo' | 'merge' | 'sync' | 'sin-feature' | 'especificacion-completa';

/** A role `next` offers: its launch prompt, the handoff messages it carries and its `SALTEAR:` line when it has one. */
export interface RolDeNext {
	rol: string;
	prompt: string;
	traspaso: string[];
	saltear?: string;
}

/** The estimate of the role `next` announces and the command to follow it. */
export interface EstimadoDeNext {
	rol: string;
	estimado: string;
	esperas?: string;
	seguir: string;
	aprendizajes: string;
}

export interface DatosDeNext {
	accion: AccionDeNext;
	feature?: string;
	paquete?: string;
	/** The line of the green-gate rule, when a done role is given again. */
	preambulo?: string;
	/** The line saying `next` wrote the package in the worktree's `<tmp>/paquete-actual`. */
	anotado?: string;
	/** The roles `--auto-skip` skipped, with their reason. */
	salteados: { rol: string; motivo: string }[];
	/** The role `--auto-skip` could not skip, with the first line of why. */
	sinSaltear?: { rol: string; motivo: string };
	/** The reminder to show the specification to the user before the first implementation role. */
	aprobacion?: string;
	/** The line of an action without a role (`sync`, `merge`, `sin-feature`, `especificacion-completa`), or the closing line of `paralelo`. */
	mensaje?: string;
	estimado?: EstimadoDeNext;
	roles: RolDeNext[];
}

export interface OpcionesDeNext {
	opus?: boolean;
	especificacion?: boolean;
	autoSkip?: boolean;
}

let config: Config;
let PRINCIPAL: string;
let WORKTREE: string;
let escalado = false;

function iniciar(c: Config): void {
	config = c;
	PRINCIPAL = rutaDeCheckout(config, config.paths.mainCheckout);
	WORKTREE = rutaDeCheckout(config, config.paths.worktree);
}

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

/** A package section has its own content (not only the template text). */
function llena(paquete: string, marcador: Marcador, marca: RegExp): boolean {
	if (!existsSync(paquete)) throw new Error(`bdd-pipeline: el paquete ${paquete}, que nombra ${config.paths.tmp}/paquete-actual, no existe en disco`);
	const secciones = new Map(
		readFileSync(paquete, 'utf8')
			.split(/^## /m)
			.slice(1)
			.map((s) => [s.slice(0, s.indexOf('\n')), s] as [string, string])
	);
	return marca.test(seccionDe(secciones, marcador) ?? '');
}

/** The package section a specification role fills, as `next` has always judged it; undefined for a role judged by its commit (the analyst). */
function seccionDelRol(rol: string, paquete: string): boolean | undefined {
	if (rol === 'spec-writer') return llena(paquete, MARCADORES.specs, /\*\*S\d+\*\*[^«]*«/);
	if (rol === 'gherkin-writer') {
		const features = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return llena(paquete, MARCADORES.artefactos, new RegExp(`\`${features}\\/[^\`]+\\.feature\``));
	}
	return undefined;
}

/** A specification role's commit: its newest `By <rol>.` commit in the main checkout that changes the package. */
function commitDeEspecificacion(rol: string, paquete: string): string | undefined {
	const salida = spawnSync('git', ['-C', PRINCIPAL, 'log', '--format=%H%x1f%B%x00', '--', paquete], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '';
	const firmaDelRol = new RegExp(`^By ${rol}\\.$`, 'm');
	for (const registro of salida.split('\0')) {
		const [sha, cuerpo] = registro.split('\x1f');
		if (cuerpo !== undefined && firmaDelRol.test(cuerpo)) return sha.trim();
	}
	return undefined;
}

/** The gate of a role's commit as `next` judges it: green when the green stamp names the commit, red when the red record does. */
export function juicioDelGate(tmpDir: string, rol: string, commit: string | undefined): { verde: boolean; rojo?: { paso: string; mensaje: string } } {
	if (!commit) return { verde: false };
	if (commitDelSelloVerde(tmpDir, rol) === commit) return { verde: true };
	const rojo = registroRojo(tmpDir, rol);
	return { verde: false, rojo: rojo?.commit === commit ? { paso: rojo.paso, mensaje: rojo.mensaje } : undefined };
}

/** The line before a role given again because its commit has no green gate (spec «next: the green gate of the previous role»); undefined when it is green. */
function preambuloDelGate(rol: string, commit: string | undefined, checkout: string): string | undefined {
	if (!commit) return `${rol} no tiene commit propio: lanzalo antes de seguir.`;
	const juicio = juicioDelGate(join(checkout, config.paths.tmp), rol, commit);
	if (juicio.verde) return undefined;
	const sha = git(checkout, 'rev-parse', '--short', commit) || commit.slice(0, 7);
	if (juicio.rojo) return `El commit ${sha} de ${rol} tiene el gate en rojo (paso ${juicio.rojo.paso}): relanzá a ${rol} para que lo corrija antes de seguir.`;
	return `El commit ${sha} de ${rol} no tiene gate verde: corré ${config.commands.gate} ${rol} donde trabaja el rol antes de seguir; si falla, relanzá a ${rol}.`;
}

/**
 * The first specification role that is not passed, with the preamble line when it is done but not green; undefined when the
 * specification is complete. Its gates are judged only while the feature is in specification (D51): once in the worktree,
 * only the package sections count, as before.
 */
function pendienteDeEspecificacion(paquete: string, juzgarGates: boolean): { rol: string; preambulo?: string } | undefined {
	const ruta = join(PRINCIPAL, paquete);
	for (const rol of config.roles.specification) {
		const seccion = seccionDelRol(rol, ruta);
		if (!juzgarGates) {
			if (seccion === false) return { rol };
			continue;
		}
		const commit = commitDeEspecificacion(rol, paquete);
		if (seccion === false || (seccion === undefined && !commit)) return { rol };
		const preambulo = preambuloDelGate(rol, commit, PRINCIPAL);
		if (preambulo) return { rol, preambulo };
	}
	return undefined;
}

/** The integration branch when the feature reached implementation, recorded next to the package: a rework moves it mid-chain and the merge-base would move. */
function baseDeLaFeature(paquete: string, anotar = true): string {
	const ruta = join(WORKTREE, config.paths.tmp, 'base-de-feature');
	const [anotado, sha] = (leer(ruta) ?? '').split('\n');
	if (sha && anotado === paquete) return sha;
	const base = git(WORKTREE, 'rev-parse', config.branches.integration);
	if (anotar) writeFileSync(ruta, `${paquete}\n${base}\n`);
	return base;
}

/** The feature's commits in the worktree since `base`: the messages by role, in order, and each role's newest commit. */
function commitsPorRol(base: string): { mensajes: Map<string, string[]>; ultimos: Map<string, string> } {
	const salida = spawnSync('git', ['-C', WORKTREE, 'log', '--reverse', '--format=%H%x1f%B%x00', `${base}..HEAD`], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}).stdout ?? '';
	const mensajes = new Map<string, string[]>();
	const ultimos = new Map<string, string>();
	for (const crudo of salida.split('\0')) {
		const [sha, cuerpo] = crudo.split('\x1f');
		if (cuerpo === undefined) continue;
		const mensaje = cuerpo.trim();
		const rol = /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		if (!rol) continue;
		mensajes.set(rol, [...(mensajes.get(rol) ?? []), mensaje.replace(/^(By [\w-]+\.|Co-Authored-By:.*)$/gm, '').replace(/\n{3,}/g, '\n\n').trim()]);
		ultimos.set(rol, sha.trim());
	}
	return { mensajes, ultimos };
}

/**
 * After `bdd-pipeline reopen <rol>` for this package: whether a role still counts as done. The roles before
 * <rol> keep their commits; <rol> and the ones after it need a commit after the reopen. Undefined without a reopen.
 */
function reabiertos(paquete: string, implementacion: string[]): ((rol: string) => boolean) | undefined {
	const [anotado, rol, sha] = (leer(join(WORKTREE, config.paths.tmp, REABIERTO)) ?? '').split('\n');
	if (anotado !== paquete || !rol || !sha || !implementacion.includes(rol)) return undefined;
	const despues = commitsPorRol(sha).mensajes;
	const desde = implementacion.indexOf(rol);
	return (r) => implementacion.indexOf(r) < desde || despues.has(r);
}

/** The implementation chain of a package as `next` judges it: which roles are done, each one's commit and whether it is green. */
interface Cadena {
	base: string;
	mensajes: Map<string, string[]>;
	commitDe: (rol: string) => string | undefined;
	pendiente: (rol: string) => boolean;
	verde: (rol: string) => boolean;
	/** The first role that is not passed (pending, or done without a green gate). */
	siguiente: string | undefined;
}

function cadenaDe(paquete: string, base: string): Cadena {
	const IMPLEMENTACION = config.roles.implementation;
	const { mensajes, ultimos } = commitsPorRol(base);
	const rehechos = reabiertos(paquete, IMPLEMENTACION);
	const pendiente = (r: string) => !mensajes.has(r) || (rehechos !== undefined && !rehechos(r));
	const commitDe = (r: string) => ultimos.get(r);
	const verde = (r: string) => juicioDelGate(join(WORKTREE, config.paths.tmp), r, commitDe(r)).verde;
	return { base, mensajes, commitDe, pendiente, verde, siguiente: IMPLEMENTACION.find((r) => pendiente(r) || !verde(r)) };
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
function estimacion(rol: string, siguen: string[], paquete: string): EstimadoDeNext {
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
	return {
		rol,
		estimado: `ESTIMADO: ${rol} ${delRol}${lleva ? ` Lleva ${lleva}.` : ''}${cadena ? ` Lo que falta de la cadena: ${cadena}.` : ''}`,
		...(esperas.length > 0 ? { esperas: `ESPERAS: aparte de la ETA, ${esperas.join('; ')}.` } : {}),
		seguir: `SEGUIR: ${config.commands.follow} ${rol}${tipico === undefined ? '' : ` ${tipico}`}`,
		aprendizajes: expandir(config.prompts.learnings, { role: rol })
	};
}

function deEspecificacion(rol: string, paquete: string, preambulo: string | undefined): DatosDeNext {
	const { specification: ESPECIFICACION, implementation: IMPLEMENTACION } = config.roles;
	const feature = basename(paquete, '.md');
	const estimado = estimacion(rol, [...ESPECIFICACION.slice(ESPECIFICACION.indexOf(rol) + 1), ...IMPLEMENTACION], paquete);
	const texto = `Rol: ${rol}. Feature: ${feature}.\nWorktree: ${PRINCIPAL} (rama ${config.branches.integration}).\nPaquete: ${paquete}\n${[firma(rol), lineaDeProgreso(rol, PRINCIPAL)].filter((linea) => linea !== '').join('\n')}`;
	return { accion: 'rol', feature, paquete, ...(preambulo ? { preambulo } : {}), salteados: [], estimado, roles: [{ rol, prompt: texto, traspaso: [] }] };
}

const COMO_EMPEZAR = 'bdd-pipeline start <feature> "<pedido>"';

const sinFeature = (que: string): DatosDeNext => ({ accion: 'sin-feature', salteados: [], roles: [], mensaje: `No hay feature en ${que}: el ${config.roles.specification[0]} arranca una nueva con ${COMO_EMPEZAR}.` });

/** The next specification role of the main checkout's package; once specified, its chain waits for the worktree's feature. */
function siguienteDelPrincipal(anotado: string, enImplementacion: string | undefined): DatosDeNext {
	const paquete = leer(join(PRINCIPAL, anotado));
	if (!paquete) return sinFeature('especificación');
	const pendiente = pendienteDeEspecificacion(paquete, paquete !== enImplementacion);
	if (pendiente) return deEspecificacion(pendiente.rol, paquete, pendiente.preambulo);
	const feature = basename(paquete, '.md');
	const otra = enImplementacion && enImplementacion !== paquete ? basename(enImplementacion, '.md') : undefined;
	return {
		accion: 'especificacion-completa',
		feature,
		paquete,
		salteados: [],
		roles: [],
		mensaje: otra
			? `Especificación de ${feature} completa: mostrala al usuario para que la apruebe. Su ${config.roles.implementation[0]} arranca después del sync de ${otra}: entonces pedí next.`
			: `Especificación de ${feature} completa: mostrala al usuario para que la apruebe; después pedí next.`
	};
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

/** Runs `skip <rol>` in the worktree for `--auto-skip`; the first line of why it failed, or undefined when it skipped. */
function saltear(rol: string): string | undefined {
	const env: NodeJS.ProcessEnv = { ...process.env, BDD_PIPELINE_CONFIG: config.archivo };
	delete env[VARIABLE_DE_DATOS];
	const r = spawnSync(process.execPath, [CLI, 'skip', rol], { cwd: WORKTREE, encoding: 'utf8', env });
	return r.status === 0 ? undefined : (r.stderr || r.stdout).trim().split('\n')[0];
}

/** The specified feature reaches the worktree when its first implementation role is given (spec «next: it starts the implementation»). */
function anotarEnElWorktree(paquete: string): string {
	const anotado = join(config.paths.tmp, 'paquete-actual');
	mkdirSync(join(WORKTREE, config.paths.tmp), { recursive: true });
	writeFileSync(join(WORKTREE, anotado), `${paquete}\n`);
	return `Anoté ${paquete} en ${anotado} del worktree.`;
}

/** The feature in implementation: its chain, and what it changed since its base, which the prompts and the skip rules look at. */
interface Marcha {
	feature: string;
	paquete: string;
	textoPaquete: string | undefined;
	cadena: Cadena;
	lineasCambiadas: number;
	archivosCambiados: string[];
	diffStat: string;
}

function marchaDe(paquete: string): Marcha {
	const base = baseDeLaFeature(paquete);
	const numstat = spawnSync('git', ['-C', WORKTREE, 'diff', '--numstat', '-z', base, 'HEAD'], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}).stdout ?? '';
	const { lineas, archivos } = analizarNumstatZ(numstat);
	return {
		feature: basename(paquete, '.md'),
		paquete,
		textoPaquete: leer(join(PRINCIPAL, paquete)),
		cadena: cadenaDe(paquete, base),
		lineasCambiadas: lineas,
		archivosCambiados: archivos,
		diffStat: git(WORKTREE, 'diff', '--stat', base, 'HEAD')
	};
}

const saltoDe = (marcha: Marcha, rol: string) => evaluarSalto(config, rol, marcha.textoPaquete, marcha.archivosCambiados, marcha.lineasCambiadas);

/** The next role when `--auto-skip` can try to skip it: pending, with a rule that lets it, and no branch open in its parallel group. */
function salteable(marcha: Marcha): { rol: string; motivo: string } | undefined {
	const { cadena } = marcha;
	const rol = cadena.siguiente;
	if (!rol || !cadena.pendiente(rol)) return undefined;
	const grupo = grupoParaleloDe(config, rol) ?? [];
	if (grupo.filter(cadena.pendiente).some((r) => existeRamaParalela(WORKTREE, config, r))) return undefined;
	const salto = saltoDe(marcha, rol);
	return salto.saltear ? { rol, motivo: salto.motivo } : undefined;
}

/** `--auto-skip`: skips the next role while it can, leaving in `datos` the skipped ones and the one whose skip failed. */
function saltearSeguidos(marcha: Marcha, datos: DatosDeNext): void {
	for (let salto = salteable(marcha); salto; salto = salteable(marcha)) {
		const { rol } = salto;
		// A role still pending after its skip did not get skipped: stop rather than skip it again forever.
		if (datos.salteados.some((s) => s.rol === rol)) return;
		const motivo = saltear(rol);
		if (motivo !== undefined) {
			datos.sinSaltear = { rol, motivo };
			return;
		}
		datos.salteados.push(salto);
		// Skip leaves an empty commit, so diff stats and changed files are unchanged.
		marcha.cadena = cadenaDe(marcha.paquete, marcha.cadena.base);
	}
}

/** The commit messages of the roles that hand theirs to `rol`. */
function traspasoDe({ mensajes }: Cadena, rol: string): string[] {
	return (config.roles.handoff?.[rol] ?? []).flatMap((r) => (mensajes.get(r) ?? []).map((m) => `--- ${r} ---\n${m}`));
}

/** The `SALTEAR:` line of a role whose rule lets it be skipped, unless `--auto-skip` just failed to. */
function lineaDeSalto(marcha: Marcha, datos: DatosDeNext, rol: string): { saltear?: string } {
	const salto = saltoDe(marcha, rol);
	if (!salto.saltear || datos.sinSaltear?.rol === rol) return {};
	return { saltear: `SALTEAR: ${rol} — ${salto.motivo}. Correr \`cd ${WORKTREE} && ${comandoDeSalto(config)} ${rol}\`: si da 0, volver a pedir el siguiente; si no, lanzar el rol.` };
}

/** The pending roles of a parallel group, each judged by the commit of its own branch before `merge`. */
interface EnParalelo {
	pendientes: string[];
	/** The ones without a green gate there, done or not. */
	faltan: string[];
	commitDe: (rol: string) => string | undefined;
}

function enParaleloDe({ base, pendiente }: Cadena, grupo: string[]): EnParalelo {
	const pendientes = grupo.filter(pendiente);
	const commits = new Map(pendientes.map((r) => [r, commitEnRamaParalela(WORKTREE, config, r, base)?.completo]));
	const commitDe = (r: string) => commits.get(r);
	const verde = (r: string) => juicioDelGate(join(worktreeParalelo(WORKTREE, r), config.paths.tmp), r, commitDe(r)).verde;
	return { pendientes, faltan: pendientes.filter((r) => !verde(r)), commitDe };
}

/** A role of the group with the prompt that sends it to its own worktree and branch. */
function rolEnParalelo(marcha: Marcha, datos: DatosDeNext, { commitDe }: EnParalelo, rol: string): RolDeNext {
	const traspaso = traspasoDe(marcha.cadena, rol);
	const texto = prompt(rol, marcha.feature, marcha.paquete, traspaso, marcha.diffStat, worktreeParalelo(WORKTREE, rol), ramaParalela(config, rol));
	return { rol, prompt: texto, traspaso, ...(commitDe(rol) ? {} : lineaDeSalto(marcha, datos, rol)) };
}

/** What `next` gives of a parallel group: its merge, its roles that are left, or undefined when only one is left and it has no branch, so it goes as any other. */
function delGrupo(marcha: Marcha, datos: DatosDeNext, grupo: string[]): DatosDeNext | undefined {
	const paralelo = enParaleloDe(marcha.cadena, grupo);
	const { pendientes, faltan } = paralelo;
	if (faltan.length === 0) {
		return { ...datos, accion: 'merge', mensaje: `SIGUIENTE: merge — terminaron ${pendientes.join(', ')} en paralelo. Correr \`bdd-pipeline merge\` para integrarlos en ${WORKTREE} (${config.branches.worktree}).` };
	}
	const { implementation: IMPLEMENTACION } = config.roles;
	const despues = IMPLEMENTACION.slice(Math.max(...grupo.map((r) => IMPLEMENTACION.indexOf(r))) + 1);
	const hechos = faltan.filter((r) => paralelo.commitDe(r) !== undefined);
	// A done role without a green gate goes again, in its own worktree; alone when nobody else is left to start.
	const [noVerde] = hechos;
	const preambulo = noVerde && preambuloDelGate(noVerde, paralelo.commitDe(noVerde), worktreeParalelo(WORKTREE, noVerde));
	if (hechos.length === faltan.length) {
		return { ...datos, preambulo, estimado: estimacion(noVerde, [...faltan, ...despues], marcha.paquete), roles: [rolEnParalelo(marcha, datos, paralelo, noVerde)] };
	}
	if (pendientes.length === 1 && !existeRamaParalela(WORKTREE, config, pendientes[0])) return undefined;
	return {
		...datos,
		accion: 'paralelo',
		...(preambulo ? { preambulo } : {}),
		estimado: estimacion(faltan[0], [...faltan.slice(1), ...despues], marcha.paquete),
		roles: faltan.map((r) => rolEnParalelo(marcha, datos, paralelo, r)),
		mensaje: `Cuando terminen, correr \`bdd-pipeline merge\` para integrarlos en ${WORKTREE}.`
	};
}

/** The next role in the shared worktree, pending or given again because its commit has no green gate. */
function unRol(marcha: Marcha, datos: DatosDeNext, rol: string): DatosDeNext {
	const { cadena, feature, paquete, diffStat } = marcha;
	const { implementation: IMPLEMENTACION } = config.roles;
	const pendiente = cadena.pendiente(rol);
	const preambulo = pendiente ? undefined : preambuloDelGate(rol, cadena.commitDe(rol), WORKTREE);
	const estimado = estimacion(rol, IMPLEMENTACION.slice(IMPLEMENTACION.indexOf(rol) + 1), paquete);
	const traspaso = traspasoDe(cadena, rol);
	return {
		...datos,
		...(preambulo ? { preambulo } : {}),
		estimado,
		roles: [{ rol, prompt: prompt(rol, feature, paquete, traspaso, diffStat), traspaso, ...(pendiente ? lineaDeSalto(marcha, datos, rol) : {}) }]
	};
}

/** The next role of the implementation chain, or the sync when it ended. */
function deImplementacion(marcha: Marcha, datos: DatosDeNext): DatosDeNext {
	const { cadena, feature } = marcha;
	const { implementation: IMPLEMENTACION } = config.roles;
	const { siguiente } = cadena;
	if (!siguiente) {
		const { integration, worktree } = config.branches;
		return { ...datos, accion: 'sync', mensaje: `SIGUIENTE: sync — ${IMPLEMENTACION.at(-1)} terminó ${feature}: merge de ${worktree} en ${integration}, merge de ${integration} en el worktree, ${config.prompts.closing}.` };
	}
	if (siguiente === IMPLEMENTACION[0] && !cadena.mensajes.size) datos.aprobacion = `(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al ${siguiente}.)`;
	const grupo = cadena.pendiente(siguiente) ? grupoParaleloDe(config, siguiente) : undefined;
	return (grupo && delGrupo(marcha, datos, grupo)) ?? unRol(marcha, datos, siguiente);
}

/** `next`'s decision for the project of `c` (spec «next»): what it would print, as data. It writes what `next` writes (the estimate, the feature base, the worktree's pointer) and, with `autoSkip`, runs `skip`. */
export function calcularNext(c: Config, opciones: OpcionesDeNext = {}): DatosDeNext {
	iniciar(c);
	escalado = opciones.opus === true;
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const enImplementacion = leer(join(WORKTREE, anotado));
	// --especificacion: the main checkout's feature, specified while the worktree implements another one.
	if (opciones.especificacion) return siguienteDelPrincipal(anotado, enImplementacion);
	const paquete = enImplementacion ?? leer(join(PRINCIPAL, anotado));
	if (!paquete) return sinFeature('curso');
	const deEspec = pendienteDeEspecificacion(paquete, enImplementacion === undefined);
	if (deEspec) return deEspecificacion(deEspec.rol, paquete, deEspec.preambulo);
	const datos: DatosDeNext = { accion: 'rol', feature: basename(paquete, '.md'), paquete, salteados: [], roles: [] };
	if (enImplementacion === undefined) datos.anotado = anotarEnElWorktree(paquete);
	const marcha = marchaDe(paquete);
	if (opciones.autoSkip) saltearSeguidos(marcha, datos);
	return deImplementacion(marcha, datos);
}

function textoDelEstimado(estimado: EstimadoDeNext): string {
	return [estimado.estimado, ...(estimado.esperas ? [estimado.esperas] : []), estimado.seguir, estimado.aprendizajes, ''].join('\n');
}

/** What `next` prints: a function of its data alone. */
export function textoDeNext(datos: DatosDeNext): string {
	const bloques: string[] = [];
	if (datos.preambulo) bloques.push(datos.preambulo);
	if (datos.anotado) bloques.push(datos.anotado);
	for (const { rol, motivo } of datos.salteados) bloques.push(`SALTEADO: ${rol} — ${motivo}\n`);
	if (datos.sinSaltear) bloques.push(`AUTO-SKIP ${datos.sinSaltear.rol}: no se pudo saltear${datos.sinSaltear.motivo ? ` (${datos.sinSaltear.motivo})` : ''} (lanzar el rol).\n`);
	if (datos.aprobacion) bloques.push(`${datos.aprobacion}\n`);
	if (datos.accion === 'paralelo') bloques.push(`PARALELO: ${datos.roles.map((r) => r.rol).join(', ')}\n`);
	if (datos.estimado) bloques.push(textoDelEstimado(datos.estimado));
	const separador = datos.accion === 'paralelo' ? '\n' : '';
	for (const rol of datos.roles) {
		if (rol.saltear) bloques.push(`${rol.saltear}\n`);
		bloques.push(`SIGUIENTE: ${rol.rol}\n\n${rol.prompt}${separador}`);
	}
	if (datos.mensaje) bloques.push(datos.mensaje);
	return bloques.map((bloque) => `${bloque}\n`).join('');
}

/** A role of the chain `next` follows, with the commit it judges and whether that commit is green as `next` judges it. */
export interface RolJuzgado {
	rol: string;
	/** The checkout where the role works. */
	checkout: string;
	commit?: string;
	verdeParaNext: boolean;
}

/**
 * The roles of the active chain as `next` judges them, without writing anything: the implementation chain when the worktree
 * has a feature, else the specification chain of the main checkout's feature; no roles without a feature.
 */
export function rolesJuzgados(c: Config): { paquete?: string; roles: RolJuzgado[] } {
	iniciar(c);
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const enImplementacion = leer(join(WORKTREE, anotado));
	if (enImplementacion) {
		const cadena = cadenaDe(enImplementacion, baseDeLaFeature(enImplementacion, false));
		const roles = config.roles.implementation.map((rol): RolJuzgado => {
			if (grupoParaleloDe(config, rol) && cadena.pendiente(rol)) {
				const commit = commitEnRamaParalela(WORKTREE, config, rol, cadena.base)?.completo;
				const wtParalelo = worktreeParalelo(WORKTREE, rol);
				if (commit || existsSync(wtParalelo)) return { rol, checkout: wtParalelo, commit, verdeParaNext: juicioDelGate(join(wtParalelo, config.paths.tmp), rol, commit).verde };
			}
			return { rol, checkout: WORKTREE, commit: cadena.commitDe(rol), verdeParaNext: !cadena.pendiente(rol) && cadena.verde(rol) };
		});
		return { paquete: enImplementacion, roles };
	}
	const paquete = leer(join(PRINCIPAL, anotado));
	if (!paquete) return { roles: [] };
	const roles = config.roles.specification.map((rol): RolJuzgado => {
		const commit = commitDeEspecificacion(rol, paquete);
		return { rol, checkout: PRINCIPAL, commit, verdeParaNext: juicioDelGate(join(PRINCIPAL, config.paths.tmp), rol, commit).verde };
	});
	return { paquete, roles };
}

/** Where the implementation chain of the worktree's feature stands, without writing anything: undefined when every role is done and green. */
export function faltanteDeLaImplementacion(c: Config, paquete: string): { rol: string; hecho: boolean } | undefined {
	iniciar(c);
	const cadena = cadenaDe(paquete, baseDeLaFeature(paquete, false));
	return cadena.siguiente === undefined ? undefined : { rol: cadena.siguiente, hecho: !cadena.pendiente(cadena.siguiente) };
}

export function main(args: string[]): number {
	const datos = calcularNext(cargarConfig(), { opus: args.includes('--opus'), especificacion: args.includes('--especificacion'), autoSkip: args.includes('--auto-skip') });
	process.stdout.write(textoDeNext(datos));
	publicarDatos(datos);
	return 0;
}
