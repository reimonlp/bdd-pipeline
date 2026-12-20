// bdd-pipeline start <feature> [pedido] — begins the specification of a feature in the main checkout
// (see docs/commands.md, «start»): creates its package from docs/pipeline/paquete.plantilla.md with the
// request as L1 when it does not exist yet, and makes it the main checkout's active feature
// (<tmp>/paquete-actual). It does not commit: the analyst's commit carries the package.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, type Config, publicarDatos, rutaDeCheckout } from './config.ts';

export const USO_DE_START = 'uso: bdd-pipeline start <feature> [pedido]';

/** A feature's name is lowercase kebab-case: letters, digits and single hyphens (spec «start: Name»). */
export const NOMBRE_DE_FEATURE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const PAQUETES = 'docs/pipeline/paquetes';
const PLANTILLA = 'docs/pipeline/paquete.plantilla.md';

/** What `start` did: the feature, its package and whether it created it. */
export interface DatosDeStart {
	feature: string;
	paquete: string;
	creado: boolean;
}

/** Today's local date, YYYY-MM-DD. */
function hoy(): string {
	const d = new Date();
	const dos = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

/** The package of a new feature: the template with `# <feature>` as its title and `- L1 (<today>): <pedido>`, the request verbatim. */
export function paqueteNuevo(plantilla: string, feature: string, pedido: string, fecha: string): string {
	const l1 = `- L1 (${fecha}): ${pedido}`;
	const conTitulo = plantilla.replace(/^# .*$/m, () => `# ${feature}`);
	return /^- L1 .*$/m.test(conTitulo) ? conTitulo.replace(/^- L1 .*$/m, () => l1) : `${conTitulo.replace(/\n*$/, '\n')}\n${l1}\n`;
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

const nombreDe = (paquete: string) => paquete.replace(/^.*\//, '').replace(/\.md$/, '');

/** The refusal of `start` for `feature`, in the spec's order; undefined when it may start. */
function rechazo(config: Config, principal: string, feature: string, paquete: string): string | undefined {
	const anotado = join(config.paths.tmp, 'paquete-actual');
	const enImplementacion = leer(join(rutaDeCheckout(config, config.paths.worktree), anotado));
	const enPrincipal = leer(join(principal, anotado));
	if (enImplementacion === paquete) return `bdd-pipeline start: ${feature} ya está en implementación (worktree); pedí next después de su sync para la siguiente.`;
	if (enPrincipal && enPrincipal !== paquete && enPrincipal !== enImplementacion) {
		return `bdd-pipeline start: ya hay otra feature en especificación (${nombreDe(enPrincipal)}); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar ${feature}.`;
	}
	return undefined;
}

/** Writes the package of a new feature from the template; the refusal message when the template is missing. */
function crearPaquete(principal: string, ruta: string, feature: string, pedido: string): string | undefined {
	const plantilla = join(principal, PLANTILLA);
	if (!existsSync(plantilla)) return `bdd-pipeline start: no encontré ${PLANTILLA} (la escribe bdd-pipeline init)`;
	mkdirSync(join(principal, PAQUETES), { recursive: true });
	writeFileSync(ruta, paqueteNuevo(readFileSync(plantilla, 'utf8'), feature, pedido, hoy()));
	return undefined;
}

/** Makes `paquete` the main checkout's active feature; true when it already was. */
function activar(config: Config, principal: string, paquete: string): boolean {
	const tmp = join(principal, config.paths.tmp);
	const yaActiva = leer(join(tmp, 'paquete-actual')) === paquete;
	mkdirSync(tmp, { recursive: true });
	writeFileSync(join(tmp, 'paquete-actual'), `${paquete}\n`);
	return yaActiva;
}

export function main(args: string[]): number {
	const [feature, pedidoCrudo] = args;
	if (args.length > 2 || !feature || !NOMBRE_DE_FEATURE.test(feature)) {
		console.error(USO_DE_START);
		return 1;
	}
	const pedido = pedidoCrudo === '' ? undefined : pedidoCrudo;
	const config = cargarConfig();
	const principal = rutaDeCheckout(config, config.paths.mainCheckout);
	const paquete = `${PAQUETES}/${feature}.md`;
	const ruta = join(principal, paquete);
	const existe = existsSync(ruta);
	const motivo =
		rechazo(config, principal, feature, paquete) ??
		(!existe && pedido === undefined ? `bdd-pipeline start: ${feature} no tiene paquete; pasá el pedido: start ${feature} "<pedido>"` : undefined) ??
		(!existe ? crearPaquete(principal, ruta, feature, pedido as string) : undefined);
	if (motivo) {
		console.error(motivo);
		return 1;
	}
	const lineas: string[] = [];
	if (!existe) lineas.push(`Creé ${paquete} con el pedido como L1.`);
	else if (pedido !== undefined) lineas.push(`El paquete ${paquete} ya existe: lo activé tal cual, sin escribir el pedido.`);
	const yaActiva = activar(config, principal, paquete);
	lineas.push(yaActiva ? `${feature} ya está activa.` : `Feature activa: ${feature}`, `Pedí next (con especificacion si el worktree tiene otra feature en curso): el ${config.roles.specification[0]} arranca.`);
	console.log(lineas.join('\n'));
	publicarDatos({ feature, paquete, creado: !existe } satisfies DatosDeStart);
	return 0;
}
