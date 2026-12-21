// A placeholder inside a longer quoted value ("--agent <agente>"): the runtime only resolves a capture that is a whole placeholder.
import { NOMBRE_DE_PLACEHOLDER } from '../../src/acceptance/dispatch.ts';
import type { StepDefinition } from './world.ts';

const PLACEHOLDERS = new RegExp(`(<${NOMBRE_DE_PLACEHOLDER}>)`);

/** Gives each capture as its number of pieces (0: the group took no part) and the pieces, every placeholder a piece of its own. */
class PatronPorPartes extends RegExp {
	override exec(texto: string): RegExpExecArray | null {
		const coincidencia = super.exec(texto);
		if (!coincidencia) return null;
		const partes = coincidencia.slice(1).flatMap((captura: string | undefined) => {
			const trozos = captura === undefined ? [] : captura.split(PLACEHOLDERS);
			return [String(trozos.length), ...trozos];
		});
		return [coincidencia[0], ...partes] as unknown as RegExpExecArray;
	}
}

function unir(partes: string[]): (string | undefined)[] {
	const valores: (string | undefined)[] = [];
	for (let i = 0; i < partes.length; ) {
		const cuantas = Number(partes[i]);
		valores.push(cuantas === 0 ? undefined : partes.slice(i + 1, i + 1 + cuantas).join(''));
		i += 1 + cuantas;
	}
	return valores;
}

/** The same step, with the placeholders inside its captures resolved too. */
export function conIncrustados({ pattern, run }: StepDefinition): StepDefinition {
	return { pattern: new PatronPorPartes(pattern), run: (world, ...partes) => run(world, ...(unir(partes) as string[])) };
}
