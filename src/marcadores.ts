// The texts the tool PARSES from a package (docs/pipeline/paquetes/<feature>.md), in Spanish and in English.
// A package may use either variant; this is the only place that knows them. The tool's own
// output messages are not here.

export type Marcador = { es: string; en: string };

export const MARCADORES = {
	specs: { es: 'Specs', en: 'Specs' },
	decisiones: { es: 'Decisiones', en: 'Decisions' },
	artefactos: { es: 'Artefactos', en: 'Artifacts' },
	puedeEditar: { es: 'Puede editar', en: 'Allowed edits' },
	featuresAConectar: { es: 'Features a conectar', en: 'Features to connect' },
	pasosNuevos: { es: 'Pasos nuevos', en: 'New steps' },
	comportamientoVisible: { es: 'Comportamiento visible', en: 'Visible behavior' },
	reglas: { es: 'Reglas', en: 'Rules' },
	reusa: { es: 'Reusa', en: 'Reuses' },
	notas: { es: 'Notas', en: 'Notes' },
	gate: { es: 'Gate', en: 'Gate' },
	cierre: { es: 'cleaner · architect · hardener · qa', en: 'cleaner · architect · hardener · qa' },
	log: { es: 'Log', en: 'Log' },
	trazabilidad: { es: 'Trazabilidad', en: 'Traceability' },
	gherkin: { es: 'Gherkin', en: 'Gherkin' },
	qa: { es: 'QA', en: 'QA' }
} satisfies Record<string, Marcador>;

/** Both spellings of a marker, Spanish first, without repeats. */
export function variantes(m: Marcador): string[] {
	return m.es === m.en ? [m.es] : [m.es, m.en];
}

/** The title of the first `## ` section of the package that matches any variant of the marker (exact, case-sensitive). */
export function seccionDe(secciones: Map<string, string>, m: Marcador): string | undefined {
	for (const v of variantes(m)) {
		const s = secciones.get(v);
		if (s !== undefined) return s;
	}
	return undefined;
}

/** Whether the section text (from `## ` on) starts with the title of any variant. */
export function empiezaConTitulo(seccion: string, m: Marcador): boolean {
	return variantes(m).some((v) => seccion.startsWith(`${v}\n`));
}

/** The bold bullet that opens a role's editable-surface line: `**Puede editar**` / `**Allowed edits**`. */
export function tieneLineaDeSuperficie(texto: string): boolean {
	return variantes(MARCADORES.puedeEditar).some((v) => texto.includes(`**${v}**`));
}

/** The line of `texto` that declares the surface, if any. */
export function lineaDeSuperficie(texto: string): string | undefined {
	return texto.split('\n').find((l) => tieneLineaDeSuperficie(l));
}

/** The line of an Artifacts section that starts with the Gherkin label (`Gherkin:`). */
export function lineaDeGherkin(seccion: string): string | undefined {
	return seccion.split('\n').find((l) => variantes(MARCADORES.gherkin).some((v) => l.includes(`${v}:`)));
}
