// Equivalence filter for gherkin-mutator: reads {feature, candidates} on stdin
// and writes on stdout the indexes of the equivalent candidates. The criterion
// is the project's `esEquivalente` (acceptance.equivalenceModule); the entry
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

export function filtrarEquivalentes(esEquivalente: EsEquivalente, entrada: string = readFileSync(0, 'utf8')): void {
	const { feature, candidates } = JSON.parse(entrada) as { feature: Feature; candidates: Candidata[] };
	const equivalentes = candidates.flatMap((candidata, i) => (esEquivalente(feature, candidata) ? [i] : []));
	process.stdout.write(JSON.stringify(equivalentes));
}

/** The bundle entry: the project's module by absolute path, so esbuild resolves it from anywhere. */
export function renderEntrada(equivalenceModule: string): string {
	const shim = fileURLToPath(import.meta.url);
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		`import { esEquivalente } from ${JSON.stringify(equivalenceModule)};`,
		`import { filtrarEquivalentes } from ${JSON.stringify(shim)};`,
		'',
		'filtrarEquivalentes(esEquivalente);',
		''
	].join('\n');
}
