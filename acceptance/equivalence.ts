// Project filter for equivalent mutations (mutator-spec.md, "Equivalent Mutation Filters").
// A mutation is equivalent when the scenario's Then steps cannot tell it from the original because the CLI or the
// MCP server treats both values alike: every rule names the steps it relies on and the class of values it covers.
import { configInicial } from '../src/init.ts';
import type { Example, Feature, Scenario } from '../src/acceptance/ir.ts';

/** The tools the server lists (spec «mcp: the server», mcp-acciones 1 asserts the list). */
const TOOLS = ['estado', 'paquete', 'spec', 'gates', 'etas', 'progreso', 'next', 'gate', 'skip', 'reopen', 'merge', 'audit', 'doctor', 'start', 'sync'];
/** The methods the server answers; any other request is -32601. */
const METODOS = ['initialize', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/templates/list', 'resources/read'];
/** The protocol versions the server speaks, newest first: any other gets the newest. */
const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** The options each command reads; it ignores any other argument. */
const OPCIONES: Record<string, string[]> = { next: ['--opus', '--especificacion', '--auto-skip'], status: [] };
/** The chain of the healthy project the scenarios start from. */
const CADENA = (() => {
	const { roles } = configInicial('/proyecto', { integration: 'main', worktree: '../proyecto-pipeline' });
	return [...roles.specification, ...roles.implementation];
})();
const NOMBRE_DE_FEATURE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const textos = (escenario: Scenario) => escenario.steps.map((s) => s.text);
const tiene = (escenario: Scenario, texto: string) => textos(escenario).includes(texto);
const esperaError = (escenario: Scenario, codigo?: number) => textos(escenario).some((t) => (codigo === undefined ? /^the server answers with (a JSON-RPC error|the JSON-RPC error -?\d+)$/ : new RegExp(`^the server answers with the JSON-RPC error ${codigo}$`)).test(t));

/** `start`'s arguments are refused whatever they say: no feature, more than two, or a name that is not kebab-case. */
const startRechaza = (argumentos: string) => {
	const partes = argumentos.split(' ').filter(Boolean);
	return partes.length > 2 || !partes[0] || !NOMBRE_DE_FEATURE.test(partes[0]);
};

/** Both values of the argument `clave` of a call, when it is the only thing that differs between both cells. */
function valoresQueDifieren(clave: string, original: string, mutado: string): [string, string] | undefined {
	const argumento = new RegExp(`(^|, )${clave}: ([^,]*)`);
	const a = argumento.exec(original);
	const b = argumento.exec(mutado);
	if (!a || !b || original.replace(argumento, `$1${clave}: `) !== mutado.replace(argumento, `$1${clave}: `)) return undefined;
	return [a[2], b[2]];
}

/** The command of a `I run "bdd-pipeline <comando>" with the options "<clave>"` step, from the row when it is a column. */
function comandoConOpciones(escenario: Scenario, fila: Example, clave: string): string | undefined {
	for (const texto of textos(escenario)) {
		const paso = /^I run "bdd-pipeline ([^"]+)" with the options "<([^>]+)>"$/.exec(texto);
		if (!paso || paso[2] !== clave) continue;
		const columna = /^<([^>]+)>$/.exec(paso[1]);
		return columna ? fila[columna[1]] : paso[1];
	}
	return undefined;
}

export function isEquivalent(feature: Feature, candidata: { scenario: number; example: number; key: string; mutated: string }): boolean {
	const escenario = feature.scenarios[candidata.scenario];
	const fila = escenario?.examples[candidata.example];
	if (!fila) return false;
	const { key, mutated } = candidata;
	const original = fila[key];
	const celda = `"<${key}>"`;

	// A notification never gets an answer, whatever its method.
	if (tiene(escenario, `the agent sends a notification with the method ${celda}`) && tiene(escenario, 'the server sends no answer')) return true;
	// An unknown method or tool is -32601 whatever its name.
	if (tiene(escenario, `the agent sends a request with the method ${celda}`) && esperaError(escenario, -32601)) return !METODOS.includes(original) && !METODOS.includes(mutated);
	if (tiene(escenario, `the agent calls the tool ${celda}`) && esperaError(escenario, -32601)) return !TOOLS.includes(original) && !TOOLS.includes(mutated);
	// A version the server does not speak gets the newest, which a row asking for the newest also gets.
	if (tiene(escenario, `the agent opens an MCP session asking for the protocol version ${celda}`)) {
		const respondida = textos(escenario)
			.map((t) => /^the server answers initialize with the protocol version "<([^>]+)>"$/.exec(t)?.[1])
			.find(Boolean);
		return respondida !== undefined && fila[respondida] === VERSIONES[0] && !VERSIONES.includes(mutated);
	}
	// A role outside the chain is refused like any other role outside it, and a feature name that is not kebab-case
	// like any other.
	const roles = valoresQueDifieren('rol', original, mutated);
	if (roles && esperaError(escenario) && roles.every((r) => !CADENA.includes(r))) return true;
	const features = valoresQueDifieren('feature', original, mutated);
	if (features && esperaError(escenario) && features.every((f) => !NOMBRE_DE_FEATURE.test(f))) return true;

	const comando = comandoConOpciones(escenario, fila, key);
	// `mcp` takes no arguments: any is its usage; `start` refuses invalid arguments with its usage whatever they say.
	if (comando === 'mcp' && tiene(escenario, 'the output has the line "uso: bdd-pipeline mcp"')) return mutated.trim() !== '';
	if (comando === 'start' && textos(escenario).some((t) => /^the output has the line "(uso: bdd-pipeline start|<[^>]+>)/.test(t))) return startRechaza(original) && startRechaza(mutated);
	// A command that ignores arguments it does not read: the mutated options read the same as a row with the same
	// expectations (the row itself, or another the scenario says ends the same way).
	if (comando !== undefined && Object.hasOwn(OPCIONES, comando)) {
		const leidas = (opciones: string) => opciones.split(' ').filter((o) => OPCIONES[comando].includes(o)).sort().join(' ');
		const resto = (f: Example) => JSON.stringify(Object.entries(f).filter(([k]) => k !== key));
		return escenario.examples.some((otra) => resto(otra) === resto(fila) && leidas(otra[key]) === leidas(mutated));
	}
	return false;
}
