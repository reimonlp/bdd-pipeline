// What `generate` and `acceptance-mutate` write for a Blood project: one test per scenario and Examples row, the
// runtime they call (a full copy, runtime_tests.blood) and the bridge from the Node mutation filter to the Blood
// equivalence module. Blood has no imports: every file names the others by their namespace, derived here from the
// project's package and the `namespace` the steps and equivalence modules declare.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Feature } from './ir.ts';

const RUNTIME = fileURLToPath(new URL('./runtime.blood', import.meta.url));

/** The runtime's file in `generatedDir`: Blood compiles test files only into `blood test`, never into a build. */
export const RUNTIME_BLOOD = 'runtime_tests.blood';

/** A generated suffix, an equivalence module or a mutation target that is Blood. */
export const esBlood = (ruta: string): boolean => ruta.endsWith('.blood');

/** The namespaces the generated files declare and call, and how they call the steps module. */
export interface EspaciosBlood {
	runtime: string;
	/** Where each feature's tests go: `<features>.<stem>`. */
	features: string;
	pasos: string;
	/** Whether the steps module's `run` declares `fails`: Blood refuses a `?` on a call that cannot fail, and needs it on one that can. */
	runFalla: boolean;
}

/** A name as one segment of a namespace: letters, digits and `_`, not starting with a digit. */
function segmento(nombre: string): string {
	const limpio = nombre.replace(/[^A-Za-z0-9_]/g, '_');
	return /^[A-Za-z_]/.test(limpio) ? limpio : `_${limpio}`;
}

/** The name of the package that holds `dir`: the nearest `package.blood` at or above it. */
function nombreDelPaquete(dir: string): string | undefined {
	for (let actual = resolve(dir); ; actual = dirname(actual)) {
		const manifiesto = join(actual, 'package.blood');
		if (existsSync(manifiesto)) return /\bname:\s*"([^"]+)"/.exec(readFileSync(manifiesto, 'utf8'))?.[1];
		if (dirname(actual) === actual) return undefined;
	}
}

/** What a Blood module declares: its first `namespace`, and whether its function `funcion` declares `fails`. */
export function declaracionesBlood(archivo: string, funcion: string): { espacio?: string; falla?: boolean } {
	if (!existsSync(archivo)) return {};
	const fuente = readFileSync(archivo, 'utf8');
	const parametros = new RegExp(`\\bfn\\s+${funcion}\\s*\\([^)]*\\)`).exec(fuente);
	// What follows the parameters up to the body's brace, once the braces of `needs { … }` are out of the way.
	const firma = parametros && fuente.slice(parametros.index + parametros[0].length).replace(/\bneeds\s*\{[^}]*\}/, '').split('{')[0];
	return { espacio: /^[ \t]*namespace[ \t]+([A-Za-z_][\w.]*)/m.exec(fuente)?.[1], falla: firma === null ? undefined : /\bfails\b/.test(firma) };
}

/** The root of the generated namespaces: the name of the package that holds `generatedDir`, as a namespace. */
function raizBlood(generatedDir: string): string {
	const paquete = nombreDelPaquete(generatedDir);
	return paquete ? paquete.split('.').map(segmento).join('.') : 'acceptance';
}

/** The namespace that holds the generated files, under the package's root `raiz`. */
const espacioGenerado = (raiz: string): string => `${raiz}.acceptance_generated`;

/**
 * The generated namespaces under the package's, and the steps module's own: until the module exists, `<package>.steps`
 * with a `run` that may fail.
 */
export function espaciosBlood(generatedDir: string, stepsModule: string): EspaciosBlood {
	const raiz = raizBlood(generatedDir);
	const { espacio, falla } = declaracionesBlood(stepsModule, 'run');
	return {
		runtime: `${espacioGenerado(raiz)}.runtime`,
		features: `${espacioGenerado(raiz)}.features`,
		pasos: espacio ?? `${raiz}.steps`,
		runFalla: falla ?? true
	};
}

/** `texto` as the contents of a Blood string: `$` interpolates, `"` and `\` are escaped. */
export function textoBlood(texto: string): string {
	const escapes: Record<string, string> = { '\\': '\\\\', '"': '\\"', $: '$$', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
	return texto.replace(/[\\"$\n\r\t]/g, (c) => escapes[c]);
}

/** One test: the run of scenario `indice` with its row `fila`, each step dispatched to the steps module. */
function renderTest(espacios: EspaciosBlood, irPath: string, nombreDeTest: string, nombre: string, indice: number, fila: number): string[] {
	const { runtime, pasos, runFalla } = espacios;
	return [
		`test "${textoBlood(nombreDeTest)}" {`,
		'    provide { std.sys.Host } {',
		`        let execution = ${runtime}.execution(${runtime}.load_feature("${textoBlood(irPath)}")?, ${indice}, "${textoBlood(nombre)}", ${fila})`,
		`        let world = ${pasos}.create_world()`,
		'        for step in execution.steps {',
		`            let call = ${runtime}.dispatch(${pasos}.patterns(), step.text, execution.example)`,
		`            if !${pasos}.run(call.pattern, mut world, call.values)${runFalla ? '?' : ''} { ${runtime}.unsupported(step.text) }`,
		'        }',
		'    }',
		'}',
		''
	];
}

/**
 * The Blood entrypoint of a feature: `test "<n> <name>"` for a scenario without Examples and `test "<n> <name>
 * [example_<r>]"` for each row, `n` and `r` from 1. `irPath` is relative to the project root, where the suite runs.
 */
export function renderEntrypointBlood(feature: Feature, stem: string, irPath: string, espacios: EspaciosBlood): string {
	const tests = feature.scenarios.flatMap(({ name, examples }, i) => {
		const titulo = `${i + 1} ${name}`;
		if (examples.length === 0) return renderTest(espacios, irPath, titulo, name, i, 0);
		return examples.flatMap((_, r) => renderTest(espacios, irPath, `${titulo} [example_${r + 1}]`, name, i, r));
	});
	return ['// Generado por bdd-pipeline generate. No editar.', `namespace ${espacios.features}.${segmento(stem)}`, '', ...tests].join('\n');
}

/** A full copy, not a reference to bdd-pipeline's: the generated suite then runs on a machine without bdd-pipeline. */
export function renderRuntimeBlood(espacios: EspaciosBlood): string {
	return '// Generado por bdd-pipeline generate. No editar.\n' + readFileSync(RUNTIME, 'utf8').replace(/^namespace .*$/m, () => `namespace ${espacios.runtime}`);
}

/** Where `acceptance-mutate` writes the Blood bridge while the filter runs: beside the runtime it compiles with. */
export const puenteBlood = (generatedDir: string): string => join(generatedDir, 'equivalence_bridge_tests.blood');

/** The variables that tell the bridge where to read the filter's input and write its answer. */
const ENTRADA = 'BDD_PIPELINE_EQUIVALENCE_IN';
const SALIDA = 'BDD_PIPELINE_EQUIVALENCE_OUT';

/** A Blood test that writes the indexes of the candidates the project's `is_equivalent` keeps: a test file cannot be run as a program. */
function renderPruebaDeEquivalencia(generatedDir: string, equivalenceModule: string): string {
	const raiz = raizBlood(generatedDir);
	const runtime = `${espacioGenerado(raiz)}.runtime`;
	const { espacio = `${raiz}.equivalence`, falla = false } = declaracionesBlood(equivalenceModule, 'is_equivalent');
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		`namespace ${espacioGenerado(raiz)}.equivalence_bridge`,
		'',
		`@derive(std.Json) struct Input { feature: ${runtime}.Feature, candidates: Vec<${runtime}.Candidate> }`,
		'',
		'test "equivalentes" {',
		'    provide { std.sys.Host } {',
		`        let input = std.json.decode<Input>(std.sys.Fs.read_text(std.sys.Env.var("${ENTRADA}") ?? "")?)?`,
		'        let found: Vec<u64> = []',
		'        for i in 0..input.candidates.len() {',
		`            if ${espacio}.is_equivalent(input.feature, input.candidates[i])${falla ? '?' : ''} { found.push(i) }`,
		'        }',
		`        std.sys.write_text(std.sys.Env.var("${SALIDA}") ?? "", std.json.encode(found))?`,
		'    }',
		'}',
		''
	].join('\n');
}

/**
 * clj/mutation-filter.clj runs this file with Node, as it runs the bundle of a TypeScript module: it writes the Blood
 * bridge, runs it with `blood test` without the verdict cache (a cached verdict would skip writing the answer) and
 * removes it, whatever the result, so the project's own `blood test` never compiles it.
 */
export function renderPuenteDeEquivalenciaBlood(generatedDir: string, equivalenceModule: string): string {
	const puente = puenteBlood(generatedDir);
	return [
		'// Generado por bdd-pipeline acceptance-mutate. No editar.',
		"import { spawnSync } from 'node:child_process';",
		"import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';",
		"import { tmpdir } from 'node:os';",
		"import { join } from 'node:path';",
		`const puente = ${JSON.stringify(puente)};`,
		"const dir = mkdtempSync(join(tmpdir(), 'bdd-pipeline-equivalencia-'));",
		"const entrada = join(dir, 'entrada.json');",
		"const salida = join(dir, 'salida.json');",
		'try {',
		'\twriteFileSync(entrada, readFileSync(0));',
		`\twriteFileSync(puente, ${JSON.stringify(renderPruebaDeEquivalencia(generatedDir, equivalenceModule))});`,
		`\tconst env = { ...process.env, BLOOD_NO_VERDICT_CACHE: '1', ${ENTRADA}: entrada, ${SALIDA}: salida };`,
		"\tconst r = spawnSync('blood', ['test', puente], { encoding: 'utf8', env });",
		'\tif (r.status === 0 && existsSync(salida)) process.stdout.write(readFileSync(salida, \'utf8\'));',
		'\telse {',
		"\t\tconsole.error([r.stdout, r.stderr, r.error ? String(r.error) : '', `blood test ${puente} terminó con ${r.status}`].filter(Boolean).join('\\n'));",
		'\t\tprocess.exitCode = 1;',
		'\t}',
		'} finally {',
		'\trmSync(puente, { force: true });',
		'\trmSync(dir, { recursive: true, force: true });',
		'}',
		''
	].join('\n');
}
