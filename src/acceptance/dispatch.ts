// Dispatches one IR step to the project's step handler whose pattern matches it.
import type { Example, Step } from './ir.ts';

/** A supported step: the runtime dispatches it with the captures already resolved. */
export interface StepDefinition<World> {
	pattern: RegExp;
	run: (world: World, ...values: string[]) => void;
}

/** The Examples column names the runtime replaces in a step as `<name>`. */
export const NOMBRE_DE_PLACEHOLDER = '[A-Za-z0-9_]+';

const PLACEHOLDER = new RegExp(`^<(${NOMBRE_DE_PLACEHOLDER})>$`);

export function ejecutarPaso<World>(steps: readonly StepDefinition<World>[], world: World, step: Step, example: Example): void {
	const { definition, captures } = matchStep(steps, step.text);
	const values = captures.map((capture) => resolveValue(capture, example));
	// An optional group that did not take part arrives as undefined (for example, a second time window).
	definition.run(world, ...(values as string[]));
}

interface Coincidencia<World> {
	definition: StepDefinition<World>;
	captures: (string | undefined)[];
}

const cacheDePasos = new WeakMap<readonly StepDefinition<never>[], Map<string, Coincidencia<unknown>>>();

function matchStep<World>(steps: readonly StepDefinition<World>[], text: string): Coincidencia<World> {
	const clave = steps as unknown as readonly StepDefinition<never>[];
	let porTexto = cacheDePasos.get(clave);
	if (porTexto) {
		const guardado = porTexto.get(text);
		if (guardado) return guardado as Coincidencia<World>;
	}
	const matches = steps.flatMap((definition) => {
		const match = definition.pattern.exec(text);
		return match ? [{ definition, captures: match.slice(1) }] : [];
	});
	if (matches.length === 0) throw new Error(`Paso no soportado: "${text}"`);
	if (matches.length > 1) throw new Error(`Paso ambiguo (${matches.length} handlers): "${text}"`);
	if (!porTexto) {
		porTexto = new Map();
		cacheDePasos.set(clave, porTexto);
	}
	porTexto.set(text, matches[0] as Coincidencia<unknown>);
	return matches[0];
}

function resolveValue(capture: string | undefined, example: Example): string | undefined {
	if (capture === undefined) return undefined;
	const placeholder = PLACEHOLDER.exec(capture);
	if (!placeholder) return capture;
	const value = example[placeholder[1]];
	if (value === undefined) throw new Error(`Falta el valor de ${capture} en el ejemplo`);
	return value;
}
