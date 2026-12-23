// bdd-pipeline status — live dashboard of the active feature and roles.
// Inspects current package, specification progress, worktree commits, and gates,
// with the ETA of each role and of the whole chain (see eta.ts) and the waits for
// the user apart.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { type Avance as AvanceDelRol, avanceDelRol, type Corrida, corridas, hora, leerRegistro, minutos, MOTIVOS, muestrasPorRol, pasosDelLog, percentil, plazoPorEtapas, restante, textoDeEsperas, textoDelAvance, ultimoCommit } from './eta.ts';
import { juicioDelGate } from './next.ts';
import { leer, leerPrimero, salidaDeGit as git } from './sistema.ts';
import { agruparEnEtapas, commitEnRamaParalela, existeRamaParalela, grupoParaleloDe, ramaParalela, tmpsParalelos, worktreeParalelo } from './paralelo.ts';

/** A role's usual time: its median, with its p90. */
function textoDelEstimado(muestras: number[]): string {
	const tipico = percentil(muestras, 0.5);
	return tipico === undefined ? 'sin historial' : `unos ${tipico} min (hasta ${percentil(muestras, 0.9)})`;
}

/** What the role's last run for the package took, against its estimate; undefined without a measured one. */
function loQueTomo(todas: Corrida[], rol: string, paquete: string): string | undefined {
	const hecha = todas.filter((c) => c.rol === rol && c.paquete === paquete && c.cerrada).at(-1)?.paradas.at(-1);
	if (typeof hecha?.minutos !== 'number') return undefined;
	const estimado = typeof hecha.estimado === 'number' ? ` (estimado ${hecha.estimado})` : '';
	return `tomó ${Math.round(hecha.minutos)} min${estimado}`;
}

/** What the role in progress does now, instead of its estimate; undefined while it has not worked for a minute. */
function textoEnCurso({ espera, trabajando }: AvanceDelRol, muestras: number[], activo: number): string | undefined {
	if (espera) return `esperando tu respuesta (${MOTIVOS[espera.estado]}) desde las ${hora(espera.desde)}; lleva ${Math.round(activo)} min de trabajo`;
	return trabajando && activo >= 1 ? `lleva ${textoDelAvance(muestras, activo)}` : undefined;
}

/** Whether the user still has to approve the specification: the first implementation role is pending and nothing shows it started. */
function faltaLaAprobacion(primero: string, pendientes: string[], paquete: string, todas: Corrida[], trabajando: boolean): boolean {
	if (!pendientes.includes(primero) || todas.some((c) => c.rol === primero && c.paquete === paquete)) return false;
	return !(pendientes[0] === primero && trabajando);
}

function lineasDeLaCadena(cadena: string | undefined, esperas: string[]): string[] {
	const lineas = [`ETA de la cadena: ${cadena ? `${cadena} (sin contar las esperas por vos)` : 'sin historial para estimarla'}.`];
	if (esperas.length > 0) lineas.push(`Esperas por vos (aparte de la ETA): ${esperas.join('; ')}.`);
	return lineas;
}

/** The ETA of each role (after « · » on its line) and the chain's and waits' lines, from the timing record and the history. */
function etas(config: Config, principal: string, worktree: string, paquete: string, pendientes: string[]): { porRol: Map<string, string>; lineas: string[] } {
	const ahora = Date.now();
	const eventos = leerRegistro(join(principal, config.paths.tmp), join(worktree, config.paths.tmp), ...tmpsParalelos(config, worktree));
	const todas = corridas(eventos);
	const porMuestras = muestrasPorRol(worktree, eventos, pendientes);
	const muestras = (rol: string) => porMuestras.get(rol) ?? [];
	const porRol = new Map<string, string>();
	const anotar = (rol: string, texto: string | undefined) => {
		if (texto !== undefined) porRol.set(rol, texto);
	};
	for (const rol of [...config.roles.specification, ...config.roles.implementation]) anotar(rol, pendientes.includes(rol) ? textoDelEstimado(muestras(rol)) : loQueTomo(todas, rol, paquete));

	const [actual] = pendientes;
	if (actual === undefined) return { porRol, lineas: [] };
	const checkout = config.roles.specification.includes(actual) ? principal : worktree;
	const avance = avanceDelRol(todas, pasosDelLog(join(checkout, config.paths.tmp, 'progreso.log')), actual, paquete, ultimoCommit(checkout), ahora);
	const activo = minutos(avance.activoMs);
	anotar(actual, textoEnCurso(avance, muestras(actual), activo));

	const etapas = agruparEnEtapas(config, pendientes).map((etapa) => etapa.map((r) => (r === actual ? restante(muestras(r), activo) : percentil(muestras(r), 0.5))));
	const cadena = plazoPorEtapas(etapas, ahora);
	const esperas = textoDeEsperas(todas, paquete, ahora, new Map(avance.reanudado === undefined ? [] : [[actual, avance.reanudado]]));
	const primero = config.roles.implementation[0];
	if (faltaLaAprobacion(primero, pendientes, paquete, todas, avance.trabajando)) esperas.push(`la aprobación de la especificación antes de ${primero} (no se mide)`);
	return { porRol, lineas: lineasDeLaCadena(cadena, esperas) };
}

/** One role's line in `status`: its mark, what it did or waits for and its ETA. */
export interface LineaDeRol {
	rol: string;
	marca: '[✓]' | '[→]' | '[ ]';
	detalle: string;
	eta?: string;
}

/** What `status` reports (spec «MCP: one data base»): the text is a function of this alone. */
export interface DatosDeStatus {
	/** `paths.tmp`, as the messages name it. */
	tmp: string;
	/** Only with no active feature: says so, for the MCP clients that show the data and not the text. */
	mensaje?: string;
	feature?: string;
	paquete?: string;
	/** The package the pointer names is not on disk. */
	paqueteFaltante?: boolean;
	/** The feature base commit, `git log --oneline` style. */
	base?: string;
	ramas: { integracion: string; worktree: string };
	especificacion: LineaDeRol[];
	implementacion: LineaDeRol[];
	/** The chain's ETA line and the waits for the user. */
	etaDeLaCadena: string[];
	archivoDePendientes: string;
	pendientes: string[];
	/** The handoff commit messages `next` includes for the next implementation role. */
	traspaso: { rol: string; mensajes: string[] } | undefined;
}

/** The gate of a role's newest commit, as `next` judges it. */
function marcaDelGate(tmpDir: string, rol: string, commit: string): string {
	const { verde, rojo } = juicioDelGate(tmpDir, rol, commit);
	if (verde) return 'gate OK';
	return rojo ? `gate en rojo: ${rojo.paso}` : 'sin gate verde';
}

/** What `status` and the MCP reads say when there is no active feature. */
export const sinFeatureActiva = (tmp: string) => `No hay feature activa en ${tmp}/paquete-actual.`;

/** What the package already has, as `status` judges it: the analyst's request, the rules and the Gherkin. */
interface Especificado {
	pedido: boolean;
	specs: boolean;
	gherkin: boolean;
}

function especificadoEn(config: Config, textoPaquete: string): Especificado {
	const features = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return {
		pedido: /- L1 /m.test(textoPaquete),
		specs: /\*\*S\d+\*\*[^\u00ab]*\u00ab/.test(textoPaquete),
		gherkin: new RegExp(`\`${features}\\/[^\`]+\\.feature\``).test(textoPaquete)
	};
}

/** Whether a specification role is done; one that is not of the three known ones ends with the Gherkin. */
function especifico(rol: string, { pedido, specs, gherkin }: Especificado): boolean {
	const porRol: Record<string, boolean> = { analyst: pedido, 'spec-writer': specs, 'gherkin-writer': gherkin };
	return porRol[rol] ?? gherkin;
}

interface CommitDeRol {
	sha: string;
	hash: string;
	completo: string;
}

/** Each role's newest commit in the worktree since `desde`, from one git log call; none without the worktree. */
function commitsDeRoles(worktree: string, desde: string): Map<string, CommitDeRol> {
	const commits = new Map<string, CommitDeRol>();
	if (!existsSync(worktree)) return commits;
	const registro = git(worktree, 'log', '--reverse', '--format=%h %H%x09%s%n%b%x00', `${desde}..HEAD`);
	for (const crudo of registro.split('\0')) {
		const entrada = crudo.trim();
		const tab = entrada.indexOf('\t');
		if (tab < 0) continue;
		const [sha, hash] = entrada.slice(0, tab).split(' ');
		const mensaje = entrada.slice(tab + 1);
		const rol = /^By ([\w-]+)\.$/m.exec(mensaje)?.[1];
		if (rol) commits.set(rol, { sha, hash, completo: mensaje.trim() });
	}
	return commits;
}

type Avance = Pick<LineaDeRol, 'marca' | 'detalle'>;

/** The mark of a specification role: done, next because the one before it is done, or waiting. */
function marcaDe(hecho: boolean, anterior: boolean): LineaDeRol['marca'] {
	if (hecho) return '[✓]';
	return anterior ? '[→]' : '[ ]';
}

function avanceDeEspecificacion({ pedido, specs, gherkin }: Especificado): (Avance & { rol: string })[] {
	return [
		{ rol: 'analyst', marca: marcaDe(pedido, true), detalle: pedido ? 'paquete inicializado con pedido L1' : 'pendiente de análisis inicial' },
		{ rol: 'spec-writer', marca: marcaDe(specs, pedido), detalle: specs ? 'reglas de dominio especificadas (S1..)' : 'esperando especificación' },
		{ rol: 'gherkin-writer', marca: marcaDe(gherkin, specs), detalle: gherkin ? 'escenarios Gherkin y procedimientos QA listos' : 'esperando Gherkin' }
	];
}

/** A role of a parallel group that has its own branch or worktree: its commit there, or that it is in progress; undefined for any other. */
function avanceEnParalelo(config: Config, worktree: string, rol: string, desde: string): Avance | undefined {
	if (!grupoParaleloDe(config, rol)) return undefined;
	const propio = worktreeParalelo(worktree, rol);
	if (!existsSync(propio) && !existeRamaParalela(worktree, config, rol)) return undefined;
	const rama = ramaParalela(config, rol);
	const commit = commitEnRamaParalela(worktree, config, rol, desde);
	if (!commit) return { marca: '[→]', detalle: `en progreso en worktree paralelo (${rama})` };
	return { marca: '[→]', detalle: `commit ${commit.sha} en paralelo (${rama}, ${marcaDelGate(join(propio, config.paths.tmp), rol, commit.completo)}, pendiente de merge)` };
}

/** Where each implementation role stands: the first one pending is in progress once the Gherkin is ready, unless a parallel one already is. */
function avanceDeImplementacion(config: Config, worktree: string, commits: Map<string, CommitDeRol>, desde: string, conGherkin: boolean): (Avance & { rol: string })[] {
	let sigue = conGherkin;
	return config.roles.implementation.map((rol) => {
		const commit = commits.get(rol);
		if (commit) return { rol, marca: '[✓]', detalle: `commit ${commit.sha} (${marcaDelGate(join(worktree, config.paths.tmp), rol, commit.hash)})` };
		const pendiente: Avance = sigue ? { marca: '[→]', detalle: 'en progreso / siguiente rol' } : { marca: '[ ]', detalle: 'pendiente' };
		sigue = false;
		return { rol, ...(avanceEnParalelo(config, worktree, rol, desde) ?? pendiente) };
	});
}

/** The next implementation role and the commit messages that `next` hands to it; undefined when all have their commit. */
function traspasoDelSiguiente(config: Config, commits: Map<string, CommitDeRol>): DatosDeStatus['traspaso'] {
	const rol = config.roles.implementation.find((r) => !commits.has(r));
	if (!rol) return undefined;
	const mensajes = (config.roles.handoff?.[rol] ?? []).flatMap((r) => {
		const commit = commits.get(r);
		return commit ? [`--- ${r} ---\n${commit.completo}`] : [];
	});
	return { rol, mensajes };
}

/** The lines of the pending scenarios' file, without the empty ones and the comments. */
function escenariosPendientes(ruta: string): string[] {
	return (leer(ruta) ?? '')
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('#'));
}

/** `status`'s data for the project of `config`, seen from `cwd` (whose tmp pointer comes first). It writes nothing. */
export function datosDeStatus(config: Config, cwd: string): DatosDeStatus {
	const { tmp } = config.paths;
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const datos: DatosDeStatus = {
		tmp,
		ramas: { integracion: config.branches.integration, worktree: config.branches.worktree },
		especificacion: [],
		implementacion: [],
		etaDeLaCadena: [],
		archivoDePendientes: config.paths.pending,
		pendientes: [],
		traspaso: undefined
	};

	const paquete = leerPrimero('paquete-actual', join(cwd, tmp), join(principal, tmp), join(worktree, tmp));
	if (!paquete) return { ...datos, mensaje: sinFeatureActiva(tmp) };
	const rutaPaquete = [principal, cwd].map((checkout) => join(checkout, paquete)).find((ruta) => existsSync(ruta));
	if (!rutaPaquete) return { ...datos, paquete, paqueteFaltante: true };

	const base = leerPrimero('base-de-feature', join(worktree, tmp), join(principal, tmp))?.split('\n')[1];
	const desde = base?.trim() || config.branches.integration;
	const especificado = especificadoEn(config, readFileSync(rutaPaquete, 'utf8'));
	const commits = commitsDeRoles(worktree, desde);
	const faltan = [...config.roles.specification.filter((r) => !especifico(r, especificado)), ...config.roles.implementation.filter((r) => !commits.has(r))];
	const { porRol, lineas } = etas(config, principal, worktree, paquete, faltan);
	const conEta = (avance: Avance & { rol: string }): LineaDeRol => ({ ...avance, ...(porRol.has(avance.rol) ? { eta: porRol.get(avance.rol) } : {}) });
	return {
		...datos,
		especificacion: avanceDeEspecificacion(especificado).map(conEta),
		implementacion: avanceDeImplementacion(config, worktree, commits, desde, especificado.gherkin).map(conEta),
		etaDeLaCadena: lineas,
		pendientes: escenariosPendientes(join(principal, config.paths.pending)),
		traspaso: traspasoDelSiguiente(config, commits),
		paquete,
		feature: basename(paquete, '.md'),
		...(base ? { base: git(worktree, 'log', '-1', '--oneline', base) || base } : {})
	};
}

const textoDeLinea = (l: LineaDeRol) => `  ${l.marca} ${l.rol.padEnd(14)} - ${l.detalle}${l.eta === undefined ? '' : ` · ${l.eta}`}`;

/** What `status` prints: a function of its data alone. */
export function textoDeStatus(datos: DatosDeStatus): string {
	const lineas = ['', '=== BDD Pipeline Status ==='];
	if (datos.mensaje) {
		lineas.push(datos.mensaje, 'Para iniciar una feature: bdd-pipeline start <feature> "<pedido>".', '');
		return `${lineas.join('\n')}\n`;
	}
	if (datos.paqueteFaltante) {
		lineas.push(`El paquete actual '${datos.paquete}' no existe en disco.`);
		return `${lineas.join('\n')}\n`;
	}
	lineas.push(`Feature: ${datos.paquete} (${datos.feature})`);
	if (datos.base) lineas.push(`Base de feature: ${datos.base}`);
	lineas.push(`Ramas: ${datos.ramas.integracion} (integración) | ${datos.ramas.worktree} (worktree)`, '');
	lineas.push('Fase de Especificación (checkout principal):', ...datos.especificacion.map(textoDeLinea), '');
	lineas.push('Fase de Implementación (worktree compartido):', ...datos.implementacion.map(textoDeLinea));
	if (datos.etaDeLaCadena.length > 0) lineas.push('', ...datos.etaDeLaCadena);
	if (datos.pendientes.length > 0) lineas.push('', `Escenarios pendientes en ${datos.archivoDePendientes}:`, ...datos.pendientes.map((p) => `  - ${p}`));
	lineas.push('');
	return `${lineas.join('\n')}\n`;
}

export function main(): number {
	const cwd = process.cwd();
	let config: Config;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline status: ${(error as Error).message}`);
		return 1;
	}
	process.stdout.write(textoDeStatus(datosDeStatus(config, cwd)));
	return 0;
}
