// bdd-pipeline audit — comprehensive checkpoint auditing (C1-C7).
// Validates harness health, feature coherence, spec contracts, traceability, and gates.
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { cargarConfig, type Config, encontrarConfig, rutaDeCheckout } from './config.ts';
import { tieneLineaDeSuperficie } from './marcadores.ts';
import { juicioDelGate, rolesJuzgados } from './next.ts';
import { leerPrimero } from './sistema.ts';

interface CheckpointResult {
	id: string;
	nombre: string;
	ok: boolean;
	detalle: string;
}

/** A checkpoint that fails with the first of `problemas` that is one, or passes and says `sano`. */
function checkpoint(id: string, nombre: string, problemas: (string | false)[], sano: string): CheckpointResult {
	const problema = problemas.find((p) => p !== false);
	return { id, nombre, ok: problema === undefined, detalle: problema ?? sano };
}

/** C1 — Arnés y entorno */
function arnes({ paths }: Config, principal: string): CheckpointResult {
	const faltan = [paths.spec, paths.pending].map((ruta) => !existsSync(join(principal, ruta)) && `Falta ${ruta}`);
	return checkpoint('C1', 'El arnés y entorno están completos', faltan, 'Archivos base de pipeline y spec presentes');
}

/** C2 — Estado de feature coherente */
function featureActiva(paquete: string | undefined, ruta: string | undefined): CheckpointResult {
	return checkpoint('C2', 'Estado de feature coherente y paquete activo', [ruta === undefined && 'No hay feature activa en tmp/paquete-actual o el paquete no existe'], `Feature activa: ${paquete}`);
}

/** C3 — Especificación y contrato Gherkin */
function contrato({ acceptance }: Config, textoPaquete: string, specs: string[]): CheckpointResult {
	const featuresDir = acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tieneGherkin = new RegExp(`\`${featuresDir}\\/[^\`]+\\.feature\``).test(textoPaquete);
	const problemas = [
		!/- L1 /m.test(textoPaquete) && 'Falta pedido L1 del usuario en ## Log',
		specs.length === 0 && 'No hay reglas de dominio especificadas (**S1**...)',
		!tieneGherkin && 'No hay archivos .feature listados en ## Artefactos'
	];
	return checkpoint('C3', 'Especificación conversada y contrato Gherkin firmado', problemas, `L1 presente, ${specs.length} reglas especificadas y Gherkin referenciado`);
}

/** C4 — Trazabilidad de escenarios a tests */
function trazabilidad(textoPaquete: string, specs: string[]): CheckpointResult {
	const mapeados = new Set([...textoPaquete.matchAll(/-\s*@?(S\d+)\s*:\s*`?([^\n`]+)`?/gi)].map((m) => m[1].toUpperCase()));
	const faltan = specs.filter((s) => !mapeados.has(s.toUpperCase()));
	const incompleta = specs.length === 0 || faltan.length > 0;
	return checkpoint(
		'C4',
		'Trazabilidad explícita de escenarios (@s ↔ test)',
		[incompleta && `Faltan escenarios por mapear en Trazabilidad: ${faltan.join(', ')}`],
		`Todos los escenarios (${specs.join(', ')}) tienen test asignado`
	);
}

/** C5 — Disciplina de superficies (Puede editar) */
function superficies({ roles }: Config, textoPaquete: string): CheckpointResult {
	const faltan = roles.withSurface.filter((r) => {
		const seccion = textoPaquete.split(/^## /m).find((s) => s.startsWith(`${r}\n`));
		return !seccion || !tieneLineaDeSuperficie(seccion);
	});
	return checkpoint(
		'C5',
		'Disciplina de superficies acotadas (Puede editar)',
		[faltan.length > 0 && `Faltan secciones con **Puede editar** de: ${faltan.join(', ')}`],
		'Todos los roles de implementación tienen superficie declarada'
	);
}

/** C6 — Verificación determinista: the newest commit of each implementation role has a green gate, as `next` and `sync` judge it */
function compuertas({ conVerde, sinVerde }: GatesDeLaFeature): CheckpointResult {
	const rojos = sinVerde.map(({ rol, paso }) => (paso ? `${rol} (en rojo, paso ${paso})` : rol));
	return checkpoint(
		'C6',
		'Compuertas deterministas verificadas',
		[rojos.length > 0 && `Sin gate verde en su último commit: ${rojos.join(', ')}`],
		conVerde.length > 0 ? `Roles con gate verde: ${conVerde.join(', ')}` : 'El worktree no tiene commits de esta feature: no hay gates para verificar'
	);
}

/** C7 — Calidad y mutación: the hardener's gate runs the mutation */
function mutacion({ conVerde, sinVerde }: GatesDeLaFeature): CheckpointResult {
	return checkpoint(
		'C7',
		'Prueba de mutación y ausencia de código espurio',
		[sinVerde.some(({ rol }) => rol === 'hardener') && 'El último commit de hardener no tiene gate verde'],
		conVerde.includes('hardener') ? 'Verificado por gate de hardener y mutation testing' : 'Sin commit de hardener para verificar'
	);
}

/** The checkpoints of the package `pedido`, or of the active one; only the first two when there is none. */
function revisar(config: Config, cwd: string, pedido: string | undefined): CheckpointResult[] {
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const worktree = rutaDeCheckout(config, config.paths.worktree);
	const paquete = pedido || leerPrimero('paquete-actual', ...[cwd, principal, worktree].map((dir) => join(dir, config.paths.tmp)));
	// The implementation roles edit the package in the worktree, and the main checkout sees it only after the sync.
	const ruta = paquete ? [worktree, principal, cwd].map((dir) => join(dir, paquete)).find((r) => existsSync(r)) : undefined;
	const previos = [arnes(config, principal), featureActiva(paquete, ruta)];
	if (!paquete || ruta === undefined) return previos;

	const textoPaquete = readFileSync(ruta, 'utf8');
	const specs = [...textoPaquete.matchAll(/\*\*(S\d+)\*\*/g)].map((m) => m[1]);
	const gates = gatesDeLaFeature(config, paquete);
	return [...previos, contrato(config, textoPaquete, specs), trazabilidad(textoPaquete, specs), superficies(config, textoPaquete), compuertas(gates), mutacion(gates)];
}

export function main(args: string[]): number {
	const cwd = process.cwd();
	let config: Config;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline audit: ${(error as Error).message}`);
		return 1;
	}
	return imprimirCheckpoints(revisar(config, cwd, args[0]));
}

interface GatesDeLaFeature {
	conVerde: string[];
	sinVerde: { rol: string; paso?: string }[];
}

/** The implementation roles with a commit in the package's feature, by whether that commit is green; none when the package is not the feature in the worktree. */
function gatesDeLaFeature(config: Config, paquete: string): GatesDeLaFeature {
	const { paquete: activo, roles } = rolesJuzgados(config);
	const conVerde: GatesDeLaFeature['conVerde'] = [];
	const sinVerde: GatesDeLaFeature['sinVerde'] = [];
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
		console.log(`        ${c.detalle}`);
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
