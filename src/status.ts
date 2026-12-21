// bdd-pipeline status — live dashboard of the active feature and roles.
// Inspects current package, specification progress, worktree commits, and gates,
// with the ETA of each role and of the whole chain (see eta.ts) and the waits for
// the user apart.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { avanceDelRol, corridas, hora, leerRegistro, minutos, MOTIVOS, muestrasPorRol, pasosDelLog, percentil, plazoPorEtapas, restante, textoDeEsperas, textoDelAvance, ultimoCommit } from './eta.ts';
import { juicioDelGate } from './next.ts';
import { leer, salidaDeGit as git } from './sistema.ts';
import { agruparEnEtapas, commitEnRamaParalela, existeRamaParalela, grupoParaleloDe, ramaParalela, tmpsParalelos, worktreeParalelo } from './paralelo.ts';

/** The ETA of each role (after « · » on its line) and the chain's and waits' lines, from the timing record and the history. */
function etas(config: Config, principal: string, worktree: string, paquete: string, pendientes: string[]): { porRol: Map<string, string>; lineas: string[] } {
	const ahora = Date.now();
	const eventos = leerRegistro(join(principal, config.paths.tmp), join(worktree, config.paths.tmp), ...tmpsParalelos(config, worktree));
	const todas = corridas(eventos);
	const porMuestras = muestrasPorRol(worktree, eventos, pendientes);
	const muestras = (rol: string) => porMuestras.get(rol) ?? [];
	const estimado = (rol: string) => {
		const tipico = percentil(muestras(rol), 0.5);
		return tipico === undefined ? 'sin historial' : `unos ${tipico} min (hasta ${percentil(muestras(rol), 0.9)})`;
	};
	const porRol = new Map<string, string>();
	for (const rol of [...config.roles.specification, ...config.roles.implementation]) {
		const hecha = todas.filter((c) => c.rol === rol && c.paquete === paquete && c.cerrada).at(-1)?.paradas.at(-1);
		if (!pendientes.includes(rol) && typeof hecha?.minutos === 'number') porRol.set(rol, `tomó ${Math.round(hecha.minutos)} min${typeof hecha.estimado === 'number' ? ` (estimado ${hecha.estimado})` : ''}`);
		else if (pendientes.includes(rol)) porRol.set(rol, estimado(rol));
	}
	const [actual, ...siguen] = pendientes;
	if (actual === undefined) return { porRol, lineas: [] };
	const checkout = config.roles.specification.includes(actual) ? principal : worktree;
	const avance = avanceDelRol(todas, pasosDelLog(join(checkout, config.paths.tmp, 'progreso.log')), actual, paquete, ultimoCommit(checkout), ahora);
	const activo = minutos(avance.activoMs);
	if (avance.espera) porRol.set(actual, `esperando tu respuesta (${MOTIVOS[avance.espera.estado]}) desde las ${hora(avance.espera.desde)}; lleva ${Math.round(activo)} min de trabajo`);
	else if (avance.trabajando && activo >= 1) porRol.set(actual, `lleva ${textoDelAvance(muestras(actual), activo)}`);
	const etapas = agruparEnEtapas(config, pendientes).map((etapa) =>
		etapa.map((r) => (r === actual ? restante(muestras(r), activo) : percentil(muestras(r), 0.5)))
	);
	const cadena = plazoPorEtapas(etapas, ahora);
	const primero = config.roles.implementation[0];
	const aprobacion = pendientes.includes(primero) && !todas.some((c) => c.rol === primero && c.paquete === paquete) && !(actual === primero && avance.trabajando);
	const esperas = [
		...textoDeEsperas(todas, paquete, ahora, new Map(avance.reanudado === undefined ? [] : [[actual, avance.reanudado]])),
		...(aprobacion ? [`la aprobación de la especificación antes de ${primero} (no se mide)`] : [])
	];
	return {
		porRol,
		lineas: [
			`ETA de la cadena: ${cadena ? `${cadena} (sin contar las esperas por vos)` : 'sin historial para estimarla'}.`,
			...(esperas.length > 0 ? [`Esperas por vos (aparte de la ETA): ${esperas.join('; ')}.`] : [])
		]
	};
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

/** `status`'s data for the project of `config`, seen from `cwd` (whose tmp pointer comes first). It writes nothing. */
export function datosDeStatus(config: Config, cwd: string): DatosDeStatus {
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmpPrincipal = join(principal, config.paths.tmp);
	const tmpWorktree = join(worktree, config.paths.tmp);
	const datos: DatosDeStatus = {
		tmp: config.paths.tmp,
		ramas: { integracion: config.branches.integration, worktree: config.branches.worktree },
		especificacion: [],
		implementacion: [],
		etaDeLaCadena: [],
		archivoDePendientes: config.paths.pending,
		pendientes: [],
		traspaso: undefined
	};

	// The current package: in the current directory, in the main checkout or in the worktree.
	const paqueteRel = leer(join(cwd, config.paths.tmp, 'paquete-actual')) || leer(join(tmpPrincipal, 'paquete-actual')) || leer(join(tmpWorktree, 'paquete-actual'));
	if (!paqueteRel) return { ...datos, mensaje: sinFeatureActiva(datos.tmp) };
	datos.paquete = paqueteRel;
	const rutaPaqueteAbs = existsSync(join(principal, paqueteRel)) ? join(principal, paqueteRel) : join(cwd, paqueteRel);
	if (!existsSync(rutaPaqueteAbs)) return { ...datos, paqueteFaltante: true };
	datos.feature = basename(paqueteRel, '.md');

	const baseInfo = leer(join(tmpWorktree, 'base-de-feature')) || leer(join(tmpPrincipal, 'base-de-feature'));
	const baseSha = baseInfo?.split('\n')[1];
	if (baseSha) datos.base = git(worktree, 'log', '-1', '--oneline', baseSha) || baseSha;

	const textoPaquete = readFileSync(rutaPaqueteAbs, 'utf8');
	const tieneL1 = /- L1 /m.test(textoPaquete);
	const tieneSpecs = /\*\*S\d+\*\*[^\u00ab]*\u00ab/.test(textoPaquete);
	const featuresDirEscaped = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tieneGherkin = new RegExp(`\`${featuresDirEscaped}\\/[^\`]+\\.feature\``).test(textoPaquete);

	// Implementation commits are needed for the ETA of the spec lines: gather them in one git log call.
	const commitsPorRol = new Map<string, { sha: string; hash: string; completo: string }>();
	const desde = baseSha?.trim() || config.branches.integration;
	if (existsSync(worktree)) {
		const registro = git(worktree, 'log', '--reverse', '--format=%h %H%x09%s%n%b%x00', `${desde}..HEAD`);
		for (const crudo of registro.split('\0')) {
			const entrada = crudo.trim();
			if (!entrada) continue;
			const tab = entrada.indexOf('\t');
			if (tab < 0) continue;
			const [sha, hash] = entrada.slice(0, tab).split(' ');
			const msg = entrada.slice(tab + 1);
			const matchRol = /^By ([\w-]+)\.$/m.exec(msg);
			if (matchRol) commitsPorRol.set(matchRol[1], { sha, hash, completo: msg.trim() });
		}
	}
	const especificado: Record<string, boolean> = { analyst: tieneL1, 'spec-writer': tieneSpecs, 'gherkin-writer': tieneGherkin };
	const pendientes = [
		...config.roles.specification.filter((r) => !(especificado[r] ?? tieneGherkin)),
		...config.roles.implementation.filter((r) => !commitsPorRol.has(r))
	];
	const eta = etas(config, principal, worktree, paqueteRel, pendientes);
	datos.etaDeLaCadena = eta.lineas;
	const linea = (rol: string, marca: LineaDeRol['marca'], detalle: string): LineaDeRol => ({ rol, marca, detalle, ...(eta.porRol.has(rol) ? { eta: eta.porRol.get(rol) } : {}) });

	datos.especificacion = [
		linea('analyst', tieneL1 ? '[✓]' : '[→]', tieneL1 ? 'paquete inicializado con pedido L1' : 'pendiente de análisis inicial'),
		linea('spec-writer', tieneSpecs ? '[✓]' : tieneL1 ? '[→]' : '[ ]', tieneSpecs ? 'reglas de dominio especificadas (S1..)' : 'esperando especificación'),
		linea('gherkin-writer', tieneGherkin ? '[✓]' : tieneSpecs ? '[→]' : '[ ]', tieneGherkin ? 'escenarios Gherkin y procedimientos QA listos' : 'esperando Gherkin')
	];

	let primerPendiente = true;
	for (const rol of config.roles.implementation) {
		const commit = commitsPorRol.get(rol);
		if (commit) {
			datos.implementacion.push(linea(rol, '[✓]', `commit ${commit.sha} (${marcaDelGate(tmpWorktree, rol, commit.hash)})`));
		} else if (grupoParaleloDe(config, rol) && (existsSync(worktreeParalelo(worktree, rol)) || existeRamaParalela(worktree, config, rol))) {
			const wtRol = worktreeParalelo(worktree, rol);
			const commitParalelo = commitEnRamaParalela(worktree, config, rol, desde);
			const detalle = commitParalelo
				? `commit ${commitParalelo.sha} en paralelo (${ramaParalela(config, rol)}, ${marcaDelGate(join(wtRol, config.paths.tmp), rol, commitParalelo.completo)}, pendiente de merge)`
				: `en progreso en worktree paralelo (${ramaParalela(config, rol)})`;
			primerPendiente = false;
			datos.implementacion.push(linea(rol, '[→]', detalle));
		} else if (tieneGherkin && primerPendiente) {
			primerPendiente = false;
			datos.implementacion.push(linea(rol, '[→]', 'en progreso / siguiente rol'));
		} else {
			datos.implementacion.push(linea(rol, '[ ]', 'pendiente'));
		}
	}
	const siguiente = config.roles.implementation.find((r) => !commitsPorRol.has(r));
	if (siguiente) {
		const mensajes = (config.roles.handoff[siguiente] ?? []).flatMap((r) => {
			const commit = commitsPorRol.get(r);
			return commit ? [`--- ${r} ---\n${commit.completo}`] : [];
		});
		datos.traspaso = { rol: siguiente, mensajes };
	}

	const pendingRuta = join(principal, config.paths.pending);
	if (existsSync(pendingRuta)) {
		datos.pendientes = readFileSync(pendingRuta, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l && !l.startsWith('#'));
	}
	return datos;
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
