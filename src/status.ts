// bdd-pipeline status — live dashboard of the active feature and roles.
// Inspects current package, specification progress, worktree commits, and gates,
// with the ETA of each role and of the whole chain (see eta.ts) and the waits for
// the user apart.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { avanceDelRol, corridas, hora, leerRegistro, minutos, MOTIVOS, muestrasPorRol, pasosDelLog, percentil, plazoPorEtapas, restante, textoDeEsperas, textoDelAvance, ultimoCommit } from './eta.ts';
import { agruparEnEtapas, commitEnRamaParalela, existeRamaParalela, grupoParaleloDe, ramaParalela, tmpsParalelos, worktreeParalelo } from './paralelo.ts';

function git(dir: string, ...args: string[]): string {
	const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
	return (r.stdout || '').trim();
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}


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

export function main(): number {
	const cwd = process.cwd();
	let config: ReturnType<typeof cargarConfig>;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline status: ${(error as Error).message}`);
		return 1;
	}

	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmpPrincipal = join(principal, config.paths.tmp);
	const tmpWorktree = join(worktree, config.paths.tmp);

	// Buscar paquete actual en el directorio actual, en principal o en worktree
	const paqueteRel =
		leer(join(cwd, config.paths.tmp, 'paquete-actual')) ||
		leer(join(tmpPrincipal, 'paquete-actual')) ||
		leer(join(tmpWorktree, 'paquete-actual'));

	console.log('\n=== BDD Pipeline Status ===');

	if (!paqueteRel) {
		console.log(`No hay feature activa en ${config.paths.tmp}/paquete-actual.`);
		console.log(`Para iniciar una feature, anotá la ruta del paquete en ${config.paths.tmp}/paquete-actual.\n`);
		return 0;
	}

	const rutaPaqueteAbs = existsSync(join(principal, paqueteRel)) ? join(principal, paqueteRel) : join(cwd, paqueteRel);
	if (!existsSync(rutaPaqueteAbs)) {
		console.log(`El paquete actual '${paqueteRel}' no existe en disco.`);
		return 0;
	}

	const nombreFeature = basename(paqueteRel, '.md');
	console.log(`Feature: ${paqueteRel} (${nombreFeature})`);

	// Base de feature si existe
	const baseInfo = leer(join(tmpWorktree, 'base-de-feature')) || leer(join(tmpPrincipal, 'base-de-feature'));
	if (baseInfo) {
		const [paq, sha] = baseInfo.split('\n');
		if (sha) {
			const infoCommit = git(worktree, 'log', '-1', '--oneline', sha) || sha;
			console.log(`Base de feature: ${infoCommit}`);
		}
	}
	console.log(`Ramas: ${config.branches.integration} (integración) | ${config.branches.worktree} (worktree)\n`);

	// 1. Fase de especificación
	console.log('Fase de Especificación (checkout principal):');
	const textoPaquete = readFileSync(rutaPaqueteAbs, 'utf8');
	const tieneL1 = /- L1 /m.test(textoPaquete);
	const tieneSpecs = /\*\*S\d+\*\*[^\u00ab]*\u00ab/.test(textoPaquete);
	const featuresDirEscaped = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tieneGherkin = new RegExp(`\`${featuresDirEscaped}\\/[^\`]+\\.feature\``).test(textoPaquete);

	// Implementation commits are needed for the ETA of the spec lines: gather them in one git log call.
	const commitsPorRol = new Map<string, { sha: string; mensaje: string }>();
	const baseSha = baseInfo?.split('\n')[1]?.trim();
	const desde = baseSha || config.branches.integration;
	if (existsSync(worktree)) {
		const registro = git(worktree, 'log', '--reverse', '--format=%h%x09%s%n%b%x00', `${desde}..HEAD`);
		for (const crudo of registro.split('\0')) {
			const entrada = crudo.trim();
			if (!entrada) continue;
			const tab = entrada.indexOf('\t');
			if (tab < 0) continue;
			const sha = entrada.slice(0, tab);
			const msg = entrada.slice(tab + 1);
			const matchRol = /^By ([\w-]+)\.$/m.exec(msg);
			if (matchRol) {
				commitsPorRol.set(matchRol[1], { sha, mensaje: msg.split('\n')[0] });
			}
		}
	}
	const especificado: Record<string, boolean> = { analyst: tieneL1, 'spec-writer': tieneSpecs, 'gherkin-writer': tieneGherkin };
	const pendientes = [
		...config.roles.specification.filter((r) => !(especificado[r] ?? tieneGherkin)),
		...config.roles.implementation.filter((r) => !commitsPorRol.has(r))
	];
	const eta = etas(config, principal, worktree, paqueteRel, pendientes);
	const conEta = (rol: string) => (eta.porRol.has(rol) ? ` · ${eta.porRol.get(rol)}` : '');

	const iconAnalyst = tieneL1 ? '[✓]' : '[→]';
	const iconSpec = tieneSpecs ? '[✓]' : tieneL1 ? '[→]' : '[ ]';
	const iconGherkin = tieneGherkin ? '[✓]' : tieneSpecs ? '[→]' : '[ ]';

	console.log(`  ${iconAnalyst} analyst        - ${tieneL1 ? 'paquete inicializado con pedido L1' : 'pendiente de análisis inicial'}${conEta('analyst')}`);
	console.log(`  ${iconSpec} spec-writer    - ${tieneSpecs ? 'reglas de dominio especificadas (S1..)' : 'esperando especificación'}${conEta('spec-writer')}`);
	console.log(`  ${iconGherkin} gherkin-writer - ${tieneGherkin ? 'escenarios Gherkin y procedimientos QA listos' : 'esperando Gherkin'}${conEta('gherkin-writer')}\n`);

	// 2. Fase de implementación
	console.log('Fase de Implementación (worktree compartido):');
	let primerPendiente = true;
	for (const rol of config.roles.implementation) {
		const commit = commitsPorRol.get(rol);
		const verdeRuta = join(tmpWorktree, `gate-verde-${rol}`);
		const gateOk = existsSync(verdeRuta);

		if (commit) {
			const detalleGate = gateOk ? '(gate OK)' : '(sin gate verde)';
			console.log(`  [✓] ${rol.padEnd(14)} - commit ${commit.sha} ${detalleGate}${conEta(rol)}`);
		} else if (grupoParaleloDe(config, rol) && (existsSync(worktreeParalelo(worktree, rol)) || existeRamaParalela(worktree, config, rol))) {
			const wtRol = worktreeParalelo(worktree, rol);
			const commitParalelo = commitEnRamaParalela(worktree, config, rol, desde);
			const gateParalelo = existsSync(join(wtRol, config.paths.tmp, `gate-verde-${rol}`));
			const detalle = commitParalelo
				? `commit ${commitParalelo.sha} en paralelo (${ramaParalela(config, rol)}, ${gateParalelo ? 'gate OK' : 'sin gate verde'}, pendiente de merge)`
				: `en progreso en worktree paralelo (${ramaParalela(config, rol)})`;
			primerPendiente = false;
			console.log(`  [→] ${rol.padEnd(14)} - ${detalle}${conEta(rol)}`);
		} else if (tieneGherkin && primerPendiente) {
			primerPendiente = false;
			console.log(`  [→] ${rol.padEnd(14)} - en progreso / siguiente rol${conEta(rol)}`);
		} else {
			console.log(`  [ ] ${rol.padEnd(14)} - pendiente${conEta(rol)}`);
		}
	}
	if (eta.lineas.length > 0) console.log(`\n${eta.lineas.join('\n')}`);

	// 3. Pendientes
	const pendingRuta = join(principal, config.paths.pending);
	if (existsSync(pendingRuta)) {
		const lista = readFileSync(pendingRuta, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l && !l.startsWith('#'));
		if (lista.length > 0) {
			console.log('\nEscenarios pendientes en ' + config.paths.pending + ':');
			for (const p of lista) {
				console.log(`  - ${p}`);
			}
		}
	}

	console.log('');
	return 0;
}
