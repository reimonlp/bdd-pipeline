// The rule that decides whether a role can be skipped in the feature in
// progress (`roles.skippable` in the config). Deterministic: it only looks at
// the package and at the files the feature changed. `bdd-pipeline next` uses it
// to propose the skip, `bdd-pipeline skip` to do it and the gate to check it.
import type { Config } from './config.ts';
import { empiezaConTitulo, lineaDeSuperficie, MARCADORES } from './marcadores.ts';

/**
 * `emptySurface`: the role's package section lists no files.
 * `untouched`: the feature changed nothing under these paths.
 * `maxChangedLines`: total added + deleted lines since the feature base is at most this number.
 * `whenStepsPass`: these gate steps must pass (checked by `skip` and by `gate` on `Skipped-By` commits).
 */
export type ReglaDeSalto = {
	emptySurface?: boolean;
	untouched?: string[];
	maxChangedLines?: number;
	whenStepsPass?: string[];
};

export type Salto = { saltear: boolean; motivo: string; pasosRequeridos?: string[] };

/** Total added + deleted lines from `git diff --numstat` output (binary files count as 0). */
export function contarLineasDeNumstat(salida: string): number {
	let total = 0;
	for (const linea of salida.split('\n')) {
		const [agregadas, borradas] = linea.split('\t');
		if (!agregadas || !borradas) continue;
		const a = Number.parseInt(agregadas, 10);
		const b = Number.parseInt(borradas, 10);
		if (!Number.isNaN(a)) total += a;
		if (!Number.isNaN(b)) total += b;
	}
	return total;
}

/** The backticked paths of the role section's «Puede editar» line; undefined when the package has no such line. */
export function superficieDelPaquete(paquete: string, rol: string): string[] | undefined {
	const seccion = paquete.split(/^## /m).find((s) => s.startsWith(`${rol}\n`));
	const linea = seccion === undefined ? undefined : lineaDeSuperficie(seccion);
	return linea ? [...linea.matchAll(/`([^`]+)`/g)].map((m) => m[1]) : undefined;
}

/** Whether `rol` can be skipped, and why or why not. `paquete` is the package text, if there is one. */
export function evaluarSalto(config: Config, rol: string, paquete: string | undefined, cambiados: string[], lineasCambiadas = 0): Salto {
	const regla = config.roles.skippable?.[rol];
	if (!regla) return { saltear: false, motivo: `roles.skippable no tiene una regla para ${rol}` };
	const motivos: string[] = [];
	if (regla.emptySurface) {
		const superficie = paquete === undefined ? undefined : superficieDelPaquete(paquete, rol);
		if (!superficie) return { saltear: false, motivo: `el paquete no tiene la línea **${MARCADORES.puedeEditar.es}** de ${rol}` };
		if (superficie.length > 0) return { saltear: false, motivo: `su sección del paquete lista archivos (${superficie.join(', ')})` };
		motivos.push('su sección del paquete no lista archivos');
	}
	if (regla.untouched) {
		const tocados = cambiados.filter((f) => regla.untouched?.some((ruta) => f.startsWith(ruta)));
		if (tocados.length > 0) return { saltear: false, motivo: `la feature tocó ${tocados.join(', ')}` };
		motivos.push(`la feature no tocó ${regla.untouched.join(', ')}`);
	}
	if (regla.maxChangedLines !== undefined) {
		if (lineasCambiadas > regla.maxChangedLines) {
			return { saltear: false, motivo: `la feature cambió ${lineasCambiadas} líneas (máximo ${regla.maxChangedLines})` };
		}
		motivos.push(`la feature cambió ${lineasCambiadas} líneas (máximo ${regla.maxChangedLines})`);
	}
	if (regla.whenStepsPass && regla.whenStepsPass.length > 0) {
		motivos.push(`pasan ${regla.whenStepsPass.join(', ')}`);
	}
	if (motivos.length === 0) return { saltear: false, motivo: `la regla de ${rol} en roles.skippable está vacía` };
	return {
		saltear: true,
		motivo: motivos.join(' y '),
		...(regla.whenStepsPass && regla.whenStepsPass.length > 0 ? { pasosRequeridos: regla.whenStepsPass } : {})
	};
}

/** The line that marks a skip commit: `bdd-pipeline skip` writes it and the gate checks it. */
export const MARCA_DE_SALTO = 'Skipped-By: bdd-pipeline';

/** The command that skips a role: `commands.skip`; without it, the gate command with `skip` in place of `gate` when it is the launcher, or the bare launcher. */
export function comandoDeSalto(config: Config): string {
	const { skip, gate } = config.commands;
	return skip ?? (/(^|[\s/])bdd-pipeline gate$/.test(gate) ? gate.replace(/gate$/, 'skip') : 'bdd-pipeline skip');
}
