import { describe, expect, it } from 'vitest';
import { isEquivalent } from '../../acceptance/equivalence.ts';
import type { Example, Feature } from '../../src/acceptance/ir.ts';

/** A feature with one Scenario Outline of these steps and rows. */
const feature = (pasos: string[], filas: Example[]): Feature => ({ name: 'f', scenarios: [{ name: 'f 1', steps: pasos.map((text) => ({ keyword: 'Given', text })), examples: filas }] });
const equivale = (f: Feature, key: string, mutated: string, example = 0) => isEquivalent(f, { scenario: 0, example, key, mutated });

describe('oráculo de mutantes equivalentes del Gherkin', () => {
	it('una notificación nunca tiene respuesta, cualquiera sea su método', () => {
		const f = feature(['the agent sends a notification with the method "<metodo>"', 'the server sends no answer'], [{ metodo: 'notifications/initialized' }]);
		expect(equivale(f, 'metodo', 'notificatioNs/initialized')).toBe(true);
		expect(equivale(feature(['the agent sends a notification with the method "<metodo>"'], [{ metodo: 'a' }]), 'metodo', 'b')).toBe(false);
	});

	it('un método o una tool desconocidos siguen siendo -32601 solo si el mutado tampoco existe', () => {
		const metodo = feature(['the agent sends a request with the method "<metodo>"', 'the server answers with the JSON-RPC error -32601'], [{ metodo: 'prompts/list' }]);
		expect(equivale(metodo, 'metodo', 'promPts/list')).toBe(true);
		expect(equivale(metodo, 'metodo', 'tools/list')).toBe(false);
		const tool = feature(['the agent calls the tool "<tool>"', 'the server answers with the JSON-RPC error -32601'], [{ tool: 'abort' }, { tool: 'sync' }]);
		expect(equivale(tool, 'tool', 'abOrt')).toBe(true);
		expect(equivale(tool, 'tool', 'sync')).toBe(false);
		expect(equivale(tool, 'tool', 'synC', 1)).toBe(false);
	});

	it('una versión no soportada recibe la más nueva: equivale solo en la fila que espera la más nueva', () => {
		const f = feature(['the agent opens an MCP session asking for the protocol version "<pedida>"', 'the server answers initialize with the protocol version "<respondida>"'], [
			{ pedida: '2025-06-18', respondida: '2025-06-18' },
			{ pedida: '2025-03-26', respondida: '2025-03-26' }
		]);
		expect(equivale(f, 'pedida', '2025-06-19')).toBe(true);
		expect(equivale(f, 'pedida', '2025-03-26')).toBe(false);
		expect(equivale(f, 'pedida', '2025-03-27', 1)).toBe(false);
	});

	it('un rol fuera de la cadena se rechaza igual que otro fuera de la cadena', () => {
		const f = feature(['the agent calls the tool "progreso" with the arguments "<argumentos>"', 'the server answers with a JSON-RPC error'], [{ argumentos: 'rol: nadie' }]);
		expect(equivale(f, 'argumentos', 'rol: nadIe')).toBe(true);
		expect(equivale(f, 'argumentos', 'rol: core')).toBe(false);
		expect(equivale(f, 'argumentos', 'rel: nadie')).toBe(false);
		expect(equivale(feature(['the agent calls the tool "progreso" with the arguments "<argumentos>"'], [{ argumentos: 'rol: nadie' }]), 'argumentos', 'rol: nadIe')).toBe(false);
	});

	it('un nombre de feature que no es kebab-case se rechaza igual que otro', () => {
		const f = feature(['the agent calls the tool "start" with the arguments "<argumentos>"', 'the server answers with the JSON-RPC error -32602'], [{ argumentos: 'feature: Mi_Feature, pedido: exportar' }]);
		expect(equivale(f, 'argumentos', 'feature: Mi_FeAture, pedido: exportar')).toBe(true);
		expect(equivale(f, 'argumentos', 'feature: mi-feature, pedido: exportar')).toBe(false);
		expect(equivale(f, 'argumentos', 'feature: Mi_Feature, pedido: exportaR')).toBe(false);
	});

	it('mcp no toma argumentos y start rechaza los inválidos con su uso, digan lo que digan', () => {
		const mcp = feature(['I run "bdd-pipeline mcp" with the options "<opciones>"', 'the output has the line "uso: bdd-pipeline mcp"'], [{ opciones: 'estado' }]);
		expect(equivale(mcp, 'opciones', 'eStado')).toBe(true);
		expect(equivale(mcp, 'opciones', ' ')).toBe(false);
		const start = feature(['I run "bdd-pipeline start" with the options "<argumentos>"', 'the output has the line "<uso>"'], [{ argumentos: 'Mi-Feature pedido', uso: 'uso' }, { argumentos: 'mi- pedido', uso: 'uso' }]);
		expect(equivale(start, 'argumentos', 'Mi-FeatUre pedido')).toBe(true);
		expect(equivale(start, 'argumentos', 'mi-x pedido', 1)).toBe(false);
	});

	it('next ignora lo que no lee: equivale a una fila con las mismas expectativas', () => {
		const iguales = feature(['I run "bdd-pipeline next" with the options "<opciones>"'], [{ opciones: '' }, { opciones: '--especificacion' }]);
		expect(equivale(iguales, 'opciones', 'x')).toBe(true);
		expect(equivale(iguales, 'opciones', '--especIficacion', 1)).toBe(true);
		const distintas = feature(['I run "bdd-pipeline <comando>" with the options "<opciones>"'], [
			{ comando: 'next', opciones: '', linea: 'a' },
			{ comando: 'next', opciones: '--especificacion', linea: 'b' }
		]);
		expect(equivale(distintas, 'opciones', 'x')).toBe(true);
		expect(equivale(distintas, 'opciones', '--especIficacion', 1)).toBe(false);
		expect(equivale(distintas, 'opciones', '--opus')).toBe(false);
	});

	it('un valor que ninguna regla cubre no es equivalente', () => {
		expect(equivale(feature(['the result\'s "texto" does not contain "<fuera>"'], [{ fuera: 'Texto' }]), 'fuera', 'TExto')).toBe(false);
		expect(isEquivalent(feature([], [{ a: 'b' }]), { scenario: 3, example: 0, key: 'a', mutated: 'c' })).toBe(false);
	});
});
