// bdd-pipeline next [--opus] — which role comes next in the feature in progress, and with which prompt.
//
// The orchestrator runs it after verifying a role: it looks at the current
// package (<tmp>/paquete-actual) and the commits signed "By <rol>." in the
// shared worktree since the feature started, and prints the next role and its
// launch prompt, which includes the commit messages of the previous roles (the
// handoff), and how long it usually takes, from the commit dates of each role.
// For the specification roles it looks at the package sections.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, expandir, rutaDelProyecto } from './config.ts';
import { type Marcador, MARCADORES, seccionDe } from './marcadores.ts';
import { comandoDeSalto, evaluarSalto, MARCA_DE_SALTO } from './salto.ts';
import { REABIERTO } from './reopen.ts';

const PAUSA_S = 4 * 3600;
const MUESTRAS = 20;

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

function git(dir: string, args: string): string {
	return spawnSync('bash', ['-c', `git -C ${dir} ${args}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.trim();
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
	const base = git(WORKTREE, `rev-parse ${config.branches.integration}`);
	writeFileSync(ruta, `${paquete}\n${base}\n`);
	return base;
}

/** The feature's commit messages in the worktree, by role, in order. */
function commitsPorRol(base: string): Map<string, string[]> {
	const shas = git(WORKTREE, `rev-list --reverse ${base}..HEAD`).split('\n').filter(Boolean);
	const porRol = new Map<string, string[]>();
	for (const sha of shas) {
		const mensaje = git(WORKTREE, `log -1 --format=%B ${sha}`);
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

function prompt(rol: string, feature: string, paquete: string, traspaso: string[]): string {
	const merge = rol === config.roles.mergesIntegration ? ` y \`git merge --no-edit ${config.branches.integration}\`` : '';
	const lineas = [
		`Rol: ${rol}. Feature: ${feature}.`,
		`Worktree: ${WORKTREE}. Antes de empezar: cd a esa ruta${merge}.`,
		`Paquete: ${paquete}`,
		firma(rol),
		lineaDeProgreso(rol, WORKTREE)
	].filter((linea) => linea !== '');
	if (traspaso.length > 0) lineas.push('', 'Traspaso de los roles anteriores (sus mensajes de commit):', ...traspaso);
	return lineas.join('\n');
}

/** The minutes each commit of each role took, since the previous commit; long gaps are pauses, not work. */
function minutosPorRol(): Map<string, number[]> {
	const historia = git(WORKTREE, 'log --reverse -n 500 --format=%ct%x09%B%x00 HEAD').split('\0');
	const porRol = new Map<string, number[]>();
	let anterior: number | undefined;
	for (const commit of historia) {
		const tab = commit.indexOf('\t');
		if (tab < 0) continue;
		const momento = Number(commit.slice(0, tab));
		const mensaje = commit.slice(tab + 1);
		// A skipped role took no time: counting it would pull the role's usual duration towards zero.
		const rol = mensaje.split('\n').includes(MARCA_DE_SALTO) ? undefined : /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		if (rol && anterior !== undefined && momento - anterior < PAUSA_S) porRol.set(rol, [...(porRol.get(rol) ?? []), (momento - anterior) / 60]);
		anterior = momento;
	}
	return porRol;
}

function percentil(valores: number[], p: number): number | undefined {
	if (valores.length === 0) return undefined;
	const orden = [...valores].slice(-MUESTRAS).sort((x, y) => x - y);
	return Math.ceil(orden[Math.min(orden.length - 1, Math.floor(orden.length * p))]);
}

/** What is left of the chain; if a role has no history, the total is a floor and does not give an end time. */
function loQueFalta(medianas: (number | undefined)[]): string {
	const conocidas = medianas.filter((m) => m !== undefined);
	const total = conocidas.reduce((suma, m) => suma + m, 0);
	if (conocidas.length === 0) return '';
	if (conocidas.length < medianas.length) return ` Lo que falta de la cadena: al menos ${total} min.`;
	const fin = new Date(Date.now() + total * 60_000).toTimeString().slice(0, 5);
	return ` Lo que falta de la cadena: unos ${total} min, cerca de las ${fin}.`;
}

/** To announce and follow the role: how long it usually takes and when what is left would end. */
function estimacion(rol: string, siguen: string[]): string {
	const minutos = minutosPorRol();
	const mediana = (r: string) => percentil(minutos.get(r) ?? [], 0.5);
	const tipico = mediana(rol);
	const delRol = tipico === undefined ? 'sin historial.' : `unos ${tipico} min (hasta ${percentil(minutos.get(rol) ?? [], 0.9)}).`;
	return [
		`ESTIMADO: ${rol} ${delRol}${loQueFalta([rol, ...siguen].map(mediana))}`,
		`SEGUIR: ${config.commands.follow} ${rol}${tipico === undefined ? '' : ` ${tipico}`}`,
		expandir(config.prompts.learnings, { role: rol }),
		''
	].join('\n');
}

function imprimirDeEspecificacion(rol: string, paquete: string): void {
	const { specification: ESPECIFICACION, implementation: IMPLEMENTACION } = config.roles;
	console.log(estimacion(rol, [...ESPECIFICACION.slice(ESPECIFICACION.indexOf(rol) + 1), ...IMPLEMENTACION]));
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

export function main(args: string[]): number {
	config = cargarConfig();
	PRINCIPAL = rutaDelProyecto(config, config.paths.mainCheckout);
	WORKTREE = rutaDelProyecto(config, config.paths.worktree);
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
	const base = baseDeLaFeature(paquete);
	const hechos = commitsPorRol(base);
	const rehechos = reabiertos(paquete, IMPLEMENTACION);
	const siguiente = IMPLEMENTACION.find((r) => !hechos.has(r) || (rehechos !== undefined && !rehechos(r)));
	if (!siguiente) {
		const { integration, worktree } = config.branches;
		console.log(`SIGUIENTE: sync — ${IMPLEMENTACION.at(-1)} terminó ${feature}: merge de ${worktree} en ${integration}, merge de ${integration} en el worktree, ${config.prompts.closing}.`);
		return 0;
	}
	if (siguiente === IMPLEMENTACION[0] && !hechos.size) console.log(`(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al ${siguiente}.)\n`);
	const rolesInteres = config.roles.handoff[siguiente] ?? [];
	const traspaso = rolesInteres
		.filter((r) => hechos.has(r))
		.flatMap((r) => (hechos.get(r) ?? []).map((m) => `--- ${r} ---\n${m}`));
	console.log(estimacion(siguiente, IMPLEMENTACION.slice(IMPLEMENTACION.indexOf(siguiente) + 1)));
	const salto = evaluarSalto(config, siguiente, leer(join(PRINCIPAL, paquete)), git(WORKTREE, `diff --name-only ${base} HEAD`).split('\n').filter(Boolean));
	if (salto.saltear) console.log(`SALTEAR: ${siguiente} — ${salto.motivo}. Correr \`cd ${WORKTREE} && ${comandoDeSalto(config)} ${siguiente}\`: si da 0, volver a pedir el siguiente; si no, lanzar el rol.\n`);
	console.log(`SIGUIENTE: ${siguiente}\n\n${prompt(siguiente, feature, paquete, traspaso)}`);
	return 0;
}
