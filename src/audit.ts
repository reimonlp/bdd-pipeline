// bdd-pipeline audit — comprehensive checkpoint auditing (C1-C7).
// Validates harness health, feature coherence, spec contracts, traceability, and gates.
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { tieneLineaDeSuperficie } from './marcadores.ts';
import { juicioDelGate, rolesJuzgados } from './next.ts';
import { leer } from './sistema.ts';

interface CheckpointResult {
	id: string;
	nombre: string;
	ok: boolean;
	detalle?: string;
}

export function main(args: string[]): number {
	const cwd = process.cwd();
	let config: ReturnType<typeof cargarConfig>;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline audit: ${(error as Error).message}`);
		return 1;
	}

	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const tmpPrincipal = join(principal, config.paths.tmp);
	const tmpWorktree = join(worktree, config.paths.tmp);

	const checkpoints: CheckpointResult[] = [];

	// C1 — Arnés y entorno
	const specExiste = existsSync(join(principal, config.paths.spec));
	const pendingExiste = existsSync(join(principal, config.paths.pending));
	checkpoints.push({
		id: 'C1',
		nombre: 'El arnés y entorno están completos',
		ok: specExiste && pendingExiste,
		detalle: !specExiste
			? `Falta ${config.paths.spec}`
			: !pendingExiste
				? `Falta ${config.paths.pending}`
				: 'Archivos base de pipeline y spec presentes'
	});

	// C2 — Estado de feature coherente
	const paqueteRel =
		args[0] ||
		leer(join(cwd, config.paths.tmp, 'paquete-actual')) ||
		leer(join(tmpPrincipal, 'paquete-actual')) ||
		leer(join(tmpWorktree, 'paquete-actual'));

	// The implementation roles edit the package in the worktree, and the main checkout sees it only after the sync.
	const rutaPaqueteAbs = paqueteRel ? [worktree, principal, cwd].map((dir) => join(dir, paqueteRel)).find((ruta) => existsSync(ruta)) : undefined;

	const paqueteExiste = Boolean(rutaPaqueteAbs && existsSync(rutaPaqueteAbs));
	checkpoints.push({
		id: 'C2',
		nombre: 'Estado de feature coherente y paquete activo',
		ok: paqueteExiste,
		detalle: paqueteExiste ? `Feature activa: ${paqueteRel}` : 'No hay feature activa en tmp/paquete-actual o el paquete no existe'
	});

	if (!paqueteExiste || !rutaPaqueteAbs) {
		imprimirCheckpoints(checkpoints);
		return 1;
	}

	const textoPaquete = readFileSync(rutaPaqueteAbs, 'utf8');

	// C3 — Especificación y contrato Gherkin
	const tieneL1 = /- L1 /m.test(textoPaquete);
	const specs = [...textoPaquete.matchAll(/\*\*(S\d+)\*\*/g)].map((m) => m[1]);
	const featuresDir = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tieneGherkin = new RegExp(`\`${featuresDir}\\/[^\`]+\\.feature\``).test(textoPaquete);

	const c3Ok = tieneL1 && specs.length > 0 && tieneGherkin;
	checkpoints.push({
		id: 'C3',
		nombre: 'Especificación conversada y contrato Gherkin firmado',
		ok: c3Ok,
		detalle: !tieneL1
			? 'Falta pedido L1 del usuario en ## Log'
			: specs.length === 0
				? 'No hay reglas de dominio especificadas (**S1**...)'
				: !tieneGherkin
					? 'No hay archivos .feature listados en ## Artefactos'
					: `L1 presente, ${specs.length} reglas especificadas y Gherkin referenciado`
	});

	// C4 — Trazabilidad de escenarios a tests
	const mapeados = new Set([...textoPaquete.matchAll(/-\s*@?(S\d+)\s*:\s*`?([^\n`]+)`?/gi)].map((m) => m[1].toUpperCase()));
	const faltantesTrazabilidad = specs.filter((s) => !mapeados.has(s.toUpperCase()));
	const c4Ok = specs.length > 0 && faltantesTrazabilidad.length === 0;

	checkpoints.push({
		id: 'C4',
		nombre: 'Trazabilidad explícita de escenarios (@s ↔ test)',
		ok: c4Ok,
		detalle: c4Ok
			? `Todos los escenarios (${specs.join(', ')}) tienen test asignado`
			: `Faltan escenarios por mapear en Trazabilidad: ${faltantesTrazabilidad.join(', ')}`
	});

	// C5 — Disciplina de superficies (Puede editar)
	const rolesFaltantes = config.roles.withSurface.filter((r) => {
		const seccion = textoPaquete.split(/^## /m).find((s) => s.startsWith(`${r}\n`));
		return !seccion || !tieneLineaDeSuperficie(seccion);
	});
	const c5Ok = rolesFaltantes.length === 0;

	checkpoints.push({
		id: 'C5',
		nombre: 'Disciplina de superficies acotadas (Puede editar)',
		ok: c5Ok,
		detalle: c5Ok
			? 'Todos los roles de implementación tienen superficie declarada'
			: `Faltan secciones con **Puede editar** de: ${rolesFaltantes.join(', ')}`
	});

	// C6 — Verificación determinista: the newest commit of each implementation role has a green gate, as `next` and `sync` judge it
	const { conVerde, sinVerde } = gatesDeLaFeature(config, paqueteRel as string);
	checkpoints.push({
		id: 'C6',
		nombre: 'Compuertas deterministas verificadas',
		ok: sinVerde.length === 0,
		detalle:
			sinVerde.length > 0
				? `Sin gate verde en su último commit: ${sinVerde.map(({ rol, paso }) => (paso ? `${rol} (en rojo, paso ${paso})` : rol)).join(', ')}`
				: conVerde.length > 0
					? `Roles con gate verde: ${conVerde.join(', ')}`
					: 'El worktree no tiene commits de esta feature: no hay gates para verificar'
	});

	// C7 — Calidad y mutación: the hardener's gate runs the mutation
	const hardenerSinVerde = sinVerde.some(({ rol }) => rol === 'hardener');
	checkpoints.push({
		id: 'C7',
		nombre: 'Prueba de mutación y ausencia de código espurio',
		ok: !hardenerSinVerde,
		detalle: hardenerSinVerde
			? 'El último commit de hardener no tiene gate verde'
			: conVerde.includes('hardener')
				? 'Verificado por gate de hardener y mutation testing'
				: 'Sin commit de hardener para verificar'
	});

	return imprimirCheckpoints(checkpoints);
}

/** The implementation roles with a commit in the package's feature, by whether that commit is green; none when the package is not the feature in the worktree. */
function gatesDeLaFeature(config: Config, paquete: string): { conVerde: string[]; sinVerde: { rol: string; paso?: string }[] } {
	const { paquete: activo, roles } = rolesJuzgados(config);
	const conVerde: string[] = [];
	const sinVerde: { rol: string; paso?: string }[] = [];
	if (!activo || normalize(activo) !== normalize(paquete)) return { conVerde, sinVerde };
	for (const { rol, checkout, commit } of roles) {
		if (!commit || !config.roles.implementation.includes(rol)) continue;
		const juicio = juicioDelGate(join(checkout, config.paths.tmp), rol, commit);
		if (juicio.verde) conVerde.push(rol);
		else sinVerde.push({ rol, paso: juicio.rojo?.paso });
	}
	return { conVerde, sinVerde };
}

function imprimirCheckpoints(checkpoints: CheckpointResult[]): number {
	console.log('\n=== Auditoría de Checkpoints BDD (Uncle Bob Matrix) ===');
	let fallidos = 0;
	for (const c of checkpoints) {
		const estado = c.ok ? '[OK]  ' : '[FAIL]';
		console.log(`${c.id} ${estado} ${c.nombre}`);
		if (c.detalle) console.log(`        ${c.detalle}`);
		if (!c.ok) fallidos++;
	}
	console.log('========================================================');

	if (fallidos > 0) {
		console.log(`Resultado: AUDIT FALLA (${fallidos} checkpoint(s) sin cumplir).\n`);
		return 1;
	}

	console.log(`Resultado: AUDIT: OK (${checkpoints.length}/${checkpoints.length} checkpoints cumplidos).\n`);
	return 0;
}
