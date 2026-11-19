// Equivalence filter for gherkin-mutator: reads {feature, candidates} on stdin
// and writes on stdout the indexes of the equivalent candidates. The criterion
// is the project's `isEquivalent` (legacy name `esEquivalente`; acceptance.equivalenceModule); the entry
// that binds both is written and bundled by `bdd-pipeline acceptance-mutate`,
// and clj/mutation-filter.clj runs the bundle.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Feature } from './ir.ts';

/** One mutated example cell, as clj/mutation-filter.clj sends it. */
export interface Candidata {
	scenario: number;
	example: number;
	key: string;
	mutated: string;
}

export type EsEquivalente = (feature: Feature, candidata: Candidata) => boolean;

/** The project's module namespace: `isEquivalent` is preferred, the legacy `esEquivalente` is the fallback. */
export interface ModuloDeEquivalencia {
	isEquivalent?: EsEquivalente;
	esEquivalente?: EsEquivalente;
}

export function resolverEquivalencia(modulo: EsEquivalente | ModuloDeEquivalencia): EsEquivalente {
	if (typeof modulo === 'function') return modulo;
	const criterio = modulo.isEquivalent ?? modulo.esEquivalente;
	if (!criterio) throw new Error('bdd-pipeline: the equivalence module exports neither isEquivalent nor esEquivalente');
	return criterio;
}

export function filtrarEquivalentes(modulo: EsEquivalente | ModuloDeEquivalencia, entrada: string = readFileSync(0, 'utf8')): void {
	const esEquivalente = resolverEquivalencia(modulo);
	const { feature, candidates } = JSON.parse(entrada) as { feature: Feature; candidates: Candidata[] };
	const equivalentes = candidates.flatMap((candidata, i) => (esEquivalente(feature, candidata) ? [i] : []));
	process.stdout.write(JSON.stringify(equivalentes));
}

/** The bundle entry: the project's module by absolute path, so esbuild resolves it from anywhere. */
export function renderEntrada(equivalenceModule: string): string {
	const shim = fileURLToPath(import.meta.url);
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		`import * as equivalence from ${JSON.stringify(equivalenceModule)};`,
		`import { filtrarEquivalentes } from ${JSON.stringify(shim)};`,
		'',
		'filtrarEquivalentes(equivalence);',
		''
	].join('\n');
}
