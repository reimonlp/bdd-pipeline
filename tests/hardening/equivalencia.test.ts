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

	it('los segundos del gate y de la espera que redondean a los mismos minutos, y dejan el mismo modelo, dan la misma línea de eta', () => {
		const pasos = [
			'core finished a run of the package "a" at "2026-12-14 10:00" with real <real> min, estimated 30 min',
			'in the run of "a" the gate ran 3 times, 2 of them failed, for <segundos> s in all',
			'in the run of "a" the hook waited <espera> s for another role\'s gate',
			'the output has the line "    gate <gate> min (3 corridas, 2 fallidas), modelo <modelo> min, esperando otro gate <esperando> min"'
		];
		const f = feature(pasos, [{ real: '32', segundos: '720', espera: '40', gate: '12', modelo: '19', esperando: '1' }, { real: '2.4', segundos: '100', espera: '40', gate: '2', modelo: '0', esperando: '1' }]);
		expect(equivale(f, 'segundos', '715')).toBe(true);
		expect(equivale(f, 'espera', '44')).toBe(true);
		expect(equivale(f, 'espera', '85')).toBe(true);
		// Within a hundredth of a minute of a half the rule does not decide.
		expect(equivale(f, 'espera', '89.5')).toBe(false);
		expect(equivale(f, 'segundos', '750')).toBe(false);
		expect(equivale(f, 'espera', '29')).toBe(false);
		expect(equivale(f, 'espera', '0')).toBe(false);
		expect(equivale(f, 'espera', '90')).toBe(false);
		expect(equivale(f, 'segundos', '-715')).toBe(false);
		expect(equivale(f, 'segundos', 'x')).toBe(false);
		expect(equivale(f, 'real', '32.2')).toBe(false);
		// The model part stays at 0 when the gate and the wait already pass the shown real, but the gate's minutes show.
		expect(equivale(f, 'segundos', '110', 1)).toBe(true);
		expect(equivale(f, 'segundos', '80', 1)).toBe(false);
		expect(equivale(f, 'segundos', '170', 1)).toBe(false);
		const sinEspera = feature(pasos.filter((p) => !p.includes('waited')), [{ real: '30', segundos: '89', gate: '1', modelo: '29' }]);
		expect(equivale(sinEspera, 'segundos', '80')).toBe(true);
		expect(equivale(sinEspera, 'segundos', '91')).toBe(false);
		expect(equivale(feature(pasos.slice(1), [{ segundos: '720', espera: '40' }]), 'segundos', '715')).toBe(false);
	});

	it('un valor que ninguna regla cubre no es equivalente', () => {
		expect(equivale(feature(['the result\'s "texto" does not contain "<fuera>"'], [{ fuera: 'Texto' }]), 'fuera', 'TExto')).toBe(false);
		expect(isEquivalent(feature([], [{ a: 'b' }]), { scenario: 3, example: 0, key: 'a', mutated: 'c' })).toBe(false);
	});

	describe('Blood', () => {
		const PRESET = 'the output has the line "escrito bdd-pipeline.config.json (preset: <preset>)"';
		const init = (...mas: string[]) => feature(['the project has the empty files "<archivos>"', 'I run "bdd-pipeline init" with the options "<opciones>"', ...mas], [{ archivos: 'package.blood, requirements.txt', opciones: '' }]);

		it('init: otra lista de archivos que elige el mismo preset equivale, y una que elige otro no', () => {
			for (const f of [init(PRESET), init('the JSON of "bdd-pipeline.config.json" has "<acceptance>" at "acceptance"')]) {
				expect(equivale(f, 'archivos', 'package.blood, requirements.txt')).toBe(true);
				expect(equivale(f, 'archivos', 'workspace.blood')).toBe(true);
				expect(equivale(f, 'archivos', 'package.blood, pubspec.yaml')).toBe(false);
				expect(equivale(f, 'archivos', 'requirements.txt')).toBe(false);
				expect(equivale(f, 'archivos', 'package.blood, ../requirements.txt')).toBe(false);
			}
			expect(equivale(init('the command exits with code 0'), 'archivos', 'workspace.blood')).toBe(false);
		});

		it('init: con --preset en la fila los archivos no eligen nada', () => {
			const f = feature(['the project has the empty files "<archivos>"', 'I run "bdd-pipeline init" with the options "<opciones>"', PRESET], [{ archivos: 'requirements.txt', opciones: '--preset blood' }, { archivos: 'requirements.txt', opciones: '' }]);
			expect(equivale(f, 'archivos', 'rEquirements.txt')).toBe(true);
			expect(equivale(f, 'archivos', 'rEquirements.txt', 1)).toBe(false);
			expect(equivale(f, 'archivos', 'a b')).toBe(false);
		});

		it('acceptance-mutate: solo la salida 1 mata un IR mutado, 0 lo deja vivo y cualquier otra es un error', () => {
			const f = feature(['the fake blood exits with <salida> when it runs a mutated IR'], [{ salida: '1' }]);
			expect(equivale(f, 'salida', '257')).toBe(true);
			expect(equivale(f, 'salida', '0')).toBe(false);
			expect(equivale(f, 'salida', '2')).toBe(false);
			expect(equivale(feature(['the fake blood exits with <salida> when it runs a mutated IR'], [{ salida: '3' }]), 'salida', '4')).toBe(true);
			expect(equivale(feature(['the fake blood exits with <salida> when it runs a mutated IR'], [{ salida: '0' }]), 'salida', '256')).toBe(true);
			expect(equivale(f, 'salida', 'x')).toBe(false);
		});

		it('mutate: 0 sobrevive, 2 lo rechaza el compilador de un .blood y cualquier otra salida mata', () => {
			const regla = (archivo: string) => feature(['the fake blood exits with <salida> when "<archivo>" contains "a - b"'], [{ salida: '1', archivo }]);
			expect(equivale(regla('src/calc.blood'), 'salida', '3')).toBe(true);
			expect(equivale(regla('src/calc.blood'), 'salida', '2')).toBe(false);
			expect(equivale(regla('src/calc.blood'), 'salida', '0')).toBe(false);
			expect(equivale(regla('src/calc.py'), 'salida', '2')).toBe(true);
			expect(equivale(regla('src/calc.py'), 'salida', '0')).toBe(false);
			expect(equivale(feature(['the fake blood exits with <salida> when "<archivo>" contains "a - b"'], [{ salida: '2', archivo: 'src/calc.blood' }]), 'salida', '258')).toBe(true);
		});

		it('mutate: un código mutado que deja los mismos sitios se lee igual, y otro no', () => {
			const f = feature(['the file "src/calc.blood" contains "<codigo>"', 'the output has a line containing "src/calc.blood:1  <mutante>"'], [{ codigo: 'fn f(x: Vec<int>) -> bool { x.len() > 0 }', mutante: "x" }]);
			expect(equivale(f, 'codigo', 'fN f(x: Vec<int>) -> bool { x.len() > 0 }')).toBe(true);
			expect(equivale(f, 'codigo', 'fn f(x: Vec<int>) -> bool { x.len() >= 0 }')).toBe(false);
			expect(equivale(f, 'codigo', 'fn f(x: Vec<int>) -> bool { x.len() > 0 } + 1')).toBe(false);
			expect(equivale(feature(['the file "src/calc.py" contains "<codigo>"'], [{ codigo: 'a > b' }]), 'codigo', 'a >= b')).toBe(false);
		});

		it('mutate: una ruta que ninguna salida imprime solo importa por el stem de sus pruebas y, según el lenguaje, por ser .blood', () => {
			const pruebas = feature(['the file "<archivo>" contains "let c = a + b"', 'I run "bdd-pipeline mutate" with the options "<archivo>"', 'blood was run with the arguments "test --fail-fast <prueba>"'], [{ archivo: 'src/pago.blood', prueba: 'src/pago_tests.blood' }]);
			expect(equivale(pruebas, 'archivo', 'src/pago.blooD')).toBe(true);
			expect(equivale(pruebas, 'archivo', 'src/pagO.blood')).toBe(false);
			expect(equivale(pruebas, 'archivo', 'srC/pago.blood')).toBe(false);
			const lenguaje = feature(['the file "<archivo>" contains "x"', 'the fake blood exits with <codigo> when "<archivo>" contains "a - b"', 'I run "bdd-pipeline mutate" with the options "<archivo>"', 'the output does not contain "Rechazados"'], [{ archivo: 'src/calc.blood', codigo: '2' }]);
			expect(equivale(lenguaje, 'archivo', 'src/calC.blood')).toBe(true);
			expect(equivale(lenguaje, 'archivo', 'src/calc.bLood')).toBe(false);
			expect(equivale(lenguaje, 'archivo', 'src/calc.ts')).toBe(false);
			expect(equivale(lenguaje, 'archivo', 'src calc.blood')).toBe(false);
			const sinSalida = feature(['the file "<archivo>" contains "x"', 'I run "bdd-pipeline mutate" with the options "<archivo>"', 'the output has the line "falla"'], [{ archivo: 'src/calc.blood' }]);
			expect(equivale(sinSalida, 'archivo', 'src/calc.bLood')).toBe(true);
			expect(equivale(sinSalida, 'archivo', 'src/calcxts')).toBe(true);
			const impresa = feature(['the file "<archivo>" contains "x"', 'I run "bdd-pipeline mutate" with the options "<archivo>"', 'the output has the line "<archivo>:1"'], [{ archivo: 'src/calc.blood' }]);
			expect(equivale(impresa, 'archivo', 'src/calC.blood')).toBe(false);
		});

		it('mutate --timeout: de 1 a 59 segundos mata a un blood que se cuelga 60', () => {
			const f = feature(['I run "bdd-pipeline mutate" with the options "src/calc.blood --timeout <timeout>"', 'the fake blood hangs when "src/calc.blood" contains "a - b"'], [{ timeout: '2s' }]);
			for (const ok of ['1s', '59s', '30s']) expect(equivale(f, 'timeout', ok)).toBe(true);
			for (const no of ['0s', '60s', '2m', '500ms', 'x']) expect(equivale(f, 'timeout', no)).toBe(false);
		});
	});
});
