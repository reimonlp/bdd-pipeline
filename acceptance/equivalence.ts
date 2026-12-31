// Project filter for equivalent mutations (mutator-spec.md, "Equivalent Mutation Filters").
// A mutation is equivalent when the scenario's Then steps cannot tell it from the original because the CLI, the
// hook or the MCP server treats both values alike: every rule names the steps it relies on and the class of values it covers.
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { esObjeto } from '../src/config.ts';
import { configInicial } from '../src/init.ts';
import { generarMutantes } from '../src/mutate.ts';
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

/** The value a cell stands for in a config or a JSON file: JSON data, or undefined when it is not JSON. */
function comoJson(celda: string): unknown {
	try {
		return JSON.parse(celda);
	} catch {
		return undefined;
	}
}

/** `install`'s arguments are valid: none, or one `--agent` with a known agent (spec «install --agent»: Usage). */
const installAcepta = (opciones: string) => /^(--agent (claude|opencode|antigravity))?$/.test(opciones.split(' ').filter(Boolean).join(' '));

/** The files each agent's `install` writes or reads (spec «install --agent»: the table of files); any other is the user's. */
function esDeInstall(agente: string, ruta: string): boolean {
	const roles = CADENA.join('|');
	const propios: Record<string, RegExp> = {
		opencode: new RegExp(`^\\.opencode/(agents/(${roles})\\.md|plugins/bdd-pipeline\\.ts|opencode\\.jsonc?)$`),
		antigravity: new RegExp(`^\\.agents/(agents/(${roles})\\.md|hooks/(${roles})\\.json|mcp_config\\.json)$`)
	};
	return !propios[agente] || propios[agente].test(ruta);
}

/** Antigravity's tier of a model id, in the spec's order; undefined when only the letter case decides it, which the spec does not settle. */
function nivel(modelo: string): string | undefined {
	const de = (id: string) => (/opus|pro/.test(id) ? 'pro' : /sonnet|haiku|flash/.test(id) ? 'flash' : 'inherit');
	return de(modelo) === de(modelo.toLowerCase()) ? de(modelo) : undefined;
}

/** What `install --agent opencode` makes of `agents.opencodeModels`: the model of each role or its error (undefined: several errors, whose order the spec does not say). */
function modelosDeOpencode(celda: string): { error?: string; modelos?: Record<string, unknown> } | undefined {
	const valor = comoJson(celda);
	if (!esObjeto(valor)) return { error: 'no es un objeto' };
	const errores = Object.entries(valor).flatMap(([rol, modelo]) => {
		if (!CADENA.includes(rol)) return [`${rol} no es un rol`];
		return typeof modelo === 'string' && /^[^/\s]+\/\S+$/.test(modelo) ? [] : [`${rol} no tiene la forma`];
	});
	if (errores.length > 1) return undefined;
	return errores.length === 1 ? { error: errores[0] } : { modelos: valor };
}

/** The value at a dotted path, or undefined. */
const enRuta = (valor: unknown, camino: string): unknown => camino.split('.').reduce<unknown>((actual, clave) => (esObjeto(actual) ? actual[clave] : undefined), valor);

/** The runs of the install and hook features whose Then steps cannot tell `mutada` from `original`. */
function equivaleEnInstalacion(escenario: Scenario, fila: Example, key: string, mutada: string): boolean {
	const original = fila[key];
	const celda = `"<${key}>"`;
	const pasos = textos(escenario);
	const corre = (opciones: string) => pasos.some((t) => t.startsWith(`I run "bdd-pipeline install" with the options "${opciones}"`));

	// JSON cells compare as data.
	if (/^[[{"]/.test(original) && comoJson(original) !== undefined && isDeepStrictEqual(comoJson(original), comoJson(mutada))) return true;
	// Any wrong arguments give the usage and write nothing.
	if (corre(`<${key}>`) && tiene(escenario, 'the output has the line "uso: bdd-pipeline install [--agent claude|opencode|antigravity]"')) return !installAcepta(original) && !installAcepta(mutada);
	// A run for one agent does not look at the other agents' files, and leaves the user's own in its directories.
	if (pasos.some((t) => t.startsWith(`the files ${celda} each contain `)) && tiene(escenario, 'the command changed only files under "<propios>"')) {
		return mutada.split(',').every((ruta) => !fila.propios.split(',').some((p) => ruta.trim().startsWith(p.trim())));
	}
	if (pasos.some((t) => t.startsWith(`the file ${celda} contains `)) && tiene(escenario, `the command left ${celda} unchanged`)) return !esDeInstall(fila.agente, original) && !esDeInstall(fila.agente, mutada);

	// agents.opencodeModels is read only by install --agent opencode; there, equal errors or an equal model for the role read.
	if (tiene(escenario, `the config's "agents.opencodeModels" is ${celda}`)) {
		if (!corre('--agent opencode')) return fila.comando !== undefined && !fila.comando.includes('opencode');
		const [a, b] = [modelosDeOpencode(original), modelosDeOpencode(mutada)];
		if (!a || !b || a.error !== b.error) return false;
		const rol = fila.rol ?? 'core';
		return a.error !== undefined || a.modelos?.[rol] === b.modelos?.[rol];
	}
	// agents.roles.<rol>.model does not reach OpenCode's files; in Antigravity's only its tier does.
	if (tiene(escenario, `the config's "agents.roles.core.model" is ${celda}`) && mutada.trim() !== '' && comoJson(mutada) === undefined) {
		if (corre('--agent opencode')) return true;
		if (corre('--agent antigravity')) return nivel(original) !== undefined && nivel(original) === nivel(mutada);
	}
	// hook.timeout is written as it is, and the Then expects the same cell.
	if (tiene(escenario, `the config's "hook.timeout" is ${celda}`) && pasos.some((t) => t.startsWith('the JSON of ') && t.includes(` has ${celda} at `))) return /^[1-9]\d*$/.test(mutada);

	const archivo = pasos.map((t) => /^the file "([^"]+)" contains "<([^>]+)>"$/.exec(t)).find((p) => p?.[2] === key);
	if (archivo) {
		// With opencode.json present, opencode.jsonc is not read.
		if (archivo[1] === '.opencode/opencode.jsonc' && pasos.some((t) => t.startsWith('the file ".opencode/opencode.json" contains '))) return true;
		// Any text that is not valid JSON is refused with the same message, up to its reason.
		if (pasos.some((t) => t.includes('no es JSON válido, no lo toco: '))) return comoJson(original) === undefined && comoJson(mutada) === undefined;
		// Our entry is replaced whatever it held: only the paths the Then steps read have to be the same.
		const [a, b] = [comoJson(original), comoJson(mutada)];
		const leidas = pasos.flatMap((t) => /^the JSON of "[^"]+" has "[^"]+" at "([^"]+)"$/.exec(t)?.[1] ?? []);
		const deMapas = (valor: unknown) => esObjeto(valor) && ['mcp', 'mcp.servers', 'mcpServers'].every((r) => enRuta(valor, r) === undefined || esObjeto(enRuta(valor, r)));
		return deMapas(a) && deMapas(b) && leidas.every((r) => isDeepStrictEqual(enRuta(a, r), enRuta(b, r)));
	}

	// A stop whose agent is not a role of the chain runs nothing, whatever its name.
	const parada = pasos.some((t) => t.startsWith(`the OpenCode plugin runs the hook for the agent ${celda} `) || t.startsWith(`Antigravity's Stop hook of the role ${celda} `));
	if (parada && tiene(escenario, 'no file of the project or its worktree changed')) return !CADENA.includes(original) && !CADENA.includes(mutada);
	// The hook waits what the config says for another gate's lock, which the scenario holds for 20 s, and says how long.
	if (tiene(escenario, `the config's "hook.waitMinutes" is ${celda}`) && pasos.some((t) => t.includes(`otro gate sigue corriendo tras <${key}> min`))) return Number(mutada) > 0 && Number(mutada) < 0.3 && String(Number(mutada)) === mutada;
	// hook.maxBlocks is how many blocks the role gets at most: with one or none, its second stop is let through.
	if (tiene(escenario, `the config's "hook.maxBlocks" is ${celda}`) && tiene(escenario, 'the command printed nothing')) {
		const paradas = pasos.filter((t) => t.startsWith("Antigravity's Stop hook ") || t.startsWith('the OpenCode plugin runs the hook ')).length;
		return paradas === 2 && /^-?\d+$/.test(mutada) && Number(mutada) <= 1;
	}
	return false;
}

/**
 * `eta`'s split line rounds the gate and the wait to whole minutes, and the model part is what is left of the shown real
 * (spec «eta: the gate and model split», eta-desglose 2 and 3): a number of seconds that rounds to the same minutes, and
 * leaves the same model part, prints the same line. The rule holds only far from a half minute, where the steps' split
 * of the seconds into runs could round either way.
 */
function equivaleEnElDesglose(escenario: Scenario, fila: Example, key: string, mutada: string): boolean {
	const pasos = textos(escenario);
	const real = pasos.map((t) => /with real <([^>]+)> min/.exec(t)?.[1]).find(Boolean);
	const segundos = pasos.map((t) => /^in the run of "[^"]+" the gate ran \S+ times, \S+ of them failed, for <([^>]+)> s in all$/.exec(t)?.[1]).find(Boolean);
	const espera = pasos.map((t) => /^in the run of "[^"]+" the hook waited <([^>]+)> s for another role's gate$/.exec(t)?.[1]).find(Boolean);
	if (real === undefined || segundos === undefined || (key !== segundos && key !== espera)) return false;
	if (!/^\d+(\.\d+)?$/.test(mutada)) return false;
	const lejosDeMedio = (s: number) => Math.abs((s / 60) % 1 - 0.5) > 0.01;
	const linea = (celdas: Example) => {
		const gate = Number(celdas[segundos]);
		const esperando = espera === undefined ? 0 : Number(celdas[espera]);
		if (![gate, esperando].every(lejosDeMedio)) return undefined;
		const [g, e] = [Math.round(gate / 60), Math.round(esperando / 60)];
		return [g, e, Math.max(0, Math.round(Number(celdas[real])) - g - e)].join(' ');
	};
	const original = linea(fila);
	return original !== undefined && original === linea({ ...fila, [key]: mutada });
}

/** The preset `init` picks for a project whose root has `archivos` (spec «init: the blood preset»: flutter, then blood, then the Python markers, else ts). */
function presetDeArchivos(archivos: string[]): string {
	if (archivos.includes('pubspec.yaml')) return 'flutter';
	if (archivos.includes('package.blood') || archivos.includes('workspace.blood')) return 'blood';
	return ['pyproject.toml', 'setup.py', 'requirements.txt'].some((m) => archivos.includes(m)) ? 'python' : 'ts';
}

/** A comma-separated list of relative paths a step can create, or undefined when some item is not one. */
function listaDeRutas(celda: string): string[] | undefined {
	const rutas = celda.split(',').map((r) => r.trim());
	return rutas.every((r) => /^\w[\w.-]*(\/\w[\w.-]*)*$/.test(r)) ? rutas : undefined;
}

/** The exit status a process leaves for `codigo` (an exit status is the code modulo 256), or undefined when it is not a number. */
function estadoDeSalida(codigo: string): number | undefined {
	return /^-?\d+$/.test(codigo) ? ((Number(codigo) % 256) + 256) % 256 : undefined;
}

/** What a mutant's run is when `blood test` exits with `codigo` in `mutate`: 0 survives, anything else kills, and for a .blood target 2 is the compiler rejecting it. */
function veredictoDeMutate(codigo: string, deBlood: boolean): string | undefined {
	const estado = estadoDeSalida(codigo);
	if (estado === undefined) return undefined;
	return estado === 0 ? 'vivo' : deBlood && estado === 2 ? 'rechazado' : 'muerto';
}

/** `acceptance-mutate` classifies an exit of blood test as killed (1), survived (0) or an error (any other). */
function claseDeAcceptanceMutate(codigo: string): string | undefined {
	const estado = estadoDeSalida(codigo);
	if (estado === undefined) return undefined;
	return estado === 1 ? 'muerto' : estado === 0 ? 'vivo' : 'error';
}

/**
 * The path that `mutate` is run on and the file is written to: where nothing prints it, the program tells a path from
 * another only by its test files (named by the stem, in the same directory) and, when the fake blood answers by the
 * language, by whether it is a .blood file.
 */
function equivaleUnaRutaDeMutate(escenario: Scenario, fila: Example, key: string, mutada: string): boolean {
	const original = fila[key];
	if (!tiene(escenario, `I run "bdd-pipeline mutate" with the options "<${key}>"`) || !textos(escenario).some((t) => t.startsWith(`the file "<${key}>" contains`))) return false;
	if (textos(escenario).some((t) => t.includes(`<${key}>`) && t.startsWith('the output'))) return false;
	if (listaDeRutas(mutada)?.length !== 1) return false;
	const eligePruebas = textos(escenario).some((t) => t.startsWith('blood was run with the arguments'));
	const segunElLenguaje = textos(escenario).some((t) => new RegExp(`^the fake blood exits with <[^>]+> when "<${key}>" contains`).test(t));
	if (eligePruebas && (posix.dirname(original) !== posix.dirname(mutada) || posix.parse(original).name !== posix.parse(mutada).name)) return false;
	return !segunElLenguaje || original.endsWith('.blood') === mutada.endsWith('.blood');
}

/** The runs of the Blood features whose Then steps cannot tell `mutada` from `original`. */
function equivaleEnBlood(escenario: Scenario, fila: Example, key: string, mutada: string): boolean {
	const original = fila[key];
	// init picks the preset by the root's manifests: another list of files that picks the same preset prints the same line.
	// What the Then steps see of the preset: the line init prints, or the paths of the acceptance it writes.
	const veElPreset = textos(escenario).some((t) => t.startsWith('the output has the line "escrito bdd-pipeline.config.json (preset: ') || /^the JSON of "bdd-pipeline.config.json" has "<[^>]+>" at "acceptance"$/.test(t));
	if (tiene(escenario, `the project has the empty files "<${key}>"`) && veElPreset) {
		const [a, b] = [listaDeRutas(original), listaDeRutas(mutada)];
		if (a === undefined || b === undefined) return false;
		// A --preset in the same row names the preset: the files do not pick it.
		const elige = textos(escenario).some((t) => /^I run "bdd-pipeline init" with the options "<([^>]+)>"$/.exec(t)?.[1] !== undefined && /--preset\b/.test(fila[/<([^>]+)>/.exec(t)![1]] ?? ''));
		return elige || presetDeArchivos(a) === presetDeArchivos(b);
	}
	// mutate prints the sites it finds (their line, kind and operator): a mutated source that has the same sites reads the same.
	const sitios = (codigo: string) => generarMutantes(codigo, 'blood').map((m) => `${m.linea} ${m.etiqueta} ${m.original} ${m.reemplazo}`);
	if (textos(escenario).some((t) => new RegExp(`^the file "[^"]+\\.blood" contains "<${key}>"$`).test(t))) return isDeepStrictEqual(sitios(original), sitios(mutada));
	if (equivaleUnaRutaDeMutate(escenario, fila, key, mutada)) return true;
	// Only exit 1 of blood test kills a mutated IR and only 0 lets it survive: any other exit is an error of the run.
	if (tiene(escenario, `the fake blood exits with <${key}> when it runs a mutated IR`)) {
		const [a, b] = [claseDeAcceptanceMutate(original), claseDeAcceptanceMutate(mutada)];
		return a !== undefined && a === b;
	}
	// mutate: a mutant whose run exits 0 survives, 2 is rejected by the compiler of a .blood target, any other exit kills.
	const regla = textos(escenario).map((t) => /^the fake blood exits with <([^>]+)> when "<([^>]+)>" contains "a - b"$/.exec(t)).find((p) => p?.[1] === key);
	if (regla) {
		const deBlood = fila[regla[2]]?.endsWith('.blood') ?? false;
		const [a, b] = [veredictoDeMutate(original, deBlood), veredictoDeMutate(mutada, deBlood)];
		return a !== undefined && a === b;
	}
	// A run that hangs for 60 s is killed by any timeout shorter than that (and long enough for the runs that do not hang).
	if (tiene(escenario, `I run "bdd-pipeline mutate" with the options "src/calc.blood --timeout <${key}>"`) && tiene(escenario, 'the fake blood hangs when "src/calc.blood" contains "a - b"')) {
		const segundos = /^(\d+)s$/.exec(mutada);
		return segundos !== null && Number(segundos[1]) >= 1 && Number(segundos[1]) <= 59;
	}
	return false;
}

export function isEquivalent(feature: Feature, candidata: { scenario: number; example: number; key: string; mutated: string }): boolean {
	const escenario = feature.scenarios[candidata.scenario];
	const fila = escenario?.examples[candidata.example];
	if (!fila) return false;
	const { key, mutated } = candidata;
	const original = fila[key];
	const celda = `"<${key}>"`;
	if (equivaleEnInstalacion(escenario, fila, key, mutated)) return true;
	if (equivaleEnBlood(escenario, fila, key, mutated)) return true;
	if (equivaleEnElDesglose(escenario, fila, key, mutated)) return true;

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
