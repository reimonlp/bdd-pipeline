// A tiny consumer project for the acceptance seams: one feature, a steps module,
// an equivalence module, and a Vitest `acceptance` project.
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { configEjemplo, escribirConfig } from './apoyo.ts';

export const FEATURE = `Feature: Saludo

  Background:
    Given un saludador

  Scenario Outline: Saludar
    Given el nombre <nombre>
    Then el saludo es <saludo>

    Examples:
      | nombre | saludo    |
      | Ana    | Hola Ana  |
      | Luis   | Hola Luis |

  Scenario: Sin nombre
    Then el saludo es Hola
`;

const PASOS = `interface World { listo: boolean; nombre: string }

export function createWorld(): World {
	return { listo: false, nombre: '' };
}

export const steps = [
	{ pattern: /^un saludador$/, run: (world: World) => void (world.listo = true) },
	{ pattern: /^el nombre (.+)$/, run: (world: World, nombre: string) => void (world.nombre = nombre) },
	{
		pattern: /^el saludo es (.+)$/,
		run: (world: World, saludo: string) => {
			const esperado = world.listo ? ['Hola', world.nombre].filter(Boolean).join(' ') : '';
			if (saludo !== esperado) throw new Error(\`saludo \${saludo}, esperaba \${esperado}\`);
		}
	}
];
`;

// A mutated cell is equivalent when it keeps the greeting's first word.
const EQUIVALENCIAS = `import { primeraPalabra } from './oraculo.ts';

export function esEquivalente(feature: { scenarios: { examples: Record<string, string>[] }[] }, c: { scenario: number; example: number; key: string; mutated: string }): boolean {
	const original = feature.scenarios[c.scenario].examples[c.example][c.key];
	return c.key === 'saludo' && primeraPalabra(original) === primeraPalabra(c.mutated);
}
`;

const ORACULO = `export const primeraPalabra = (texto: string): string => texto.split(' ')[0];
`;

const VITEST = `import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { projects: [{ test: { name: 'acceptance', include: ['acceptance/generated/**/*.test.ts'] } }] } });
`;

/** Writes the project under `raiz` and its config (tareas-hogar example plus `acceptance` overrides); returns the config path. */
export function proyectoDeAceptacion(raiz: string, acceptance: Record<string, unknown> = {}): string {
	mkdirSync(join(raiz, 'features'), { recursive: true });
	mkdirSync(join(raiz, 'acceptance', 'steps'), { recursive: true });
	writeFileSync(join(raiz, 'features', 'saludo.feature'), FEATURE);
	writeFileSync(join(raiz, 'acceptance', 'steps', 'index.ts'), PASOS);
	writeFileSync(join(raiz, 'acceptance', 'equivalence.ts'), EQUIVALENCIAS);
	writeFileSync(join(raiz, 'acceptance', 'oraculo.ts'), ORACULO);
	writeFileSync(join(raiz, 'vitest.config.ts'), VITEST);
	// Vitest comes from bdd-pipeline's own install.
	symlinkSync(resolve('node_modules'), join(raiz, 'node_modules'));
	const base = configEjemplo().acceptance as Record<string, unknown>;
	return escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ acceptance: { ...base, ...acceptance } }));
}
