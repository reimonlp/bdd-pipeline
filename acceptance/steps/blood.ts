// Steps of the Blood features (init-blood, generate-blood, acceptance-mutate-blood, mutate-blood, mutate-blood-rechazados):
// Blood projects on disk, a fake `blood` first in the PATH that records its calls and exits as the scenario says, and
// the checks over the files the CLI writes. The scenarios never run the real compiler.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { raizDelCheckout, scenarioDir, type StepDefinition, type World } from './world.ts';
import { lineasDeLaSalida } from './contexto.ts';

/** A number in a step: written out, or a whole `<placeholder>` the runtime resolves. */
const NUMERO = '(\\d+|<[A-Za-z0-9_]+>)';

/** The items of a comma-separated list in a step. */
export function lista(texto: string): string[] {
	return texto.split(',').map((x) => x.trim()).filter(Boolean);
}

function escribir(ruta: string, texto: string): void {
	mkdirSync(dirname(ruta), { recursive: true });
	writeFileSync(ruta, texto);
}

/** Every regular file under `raiz`, relative to it, sorted; `.git` is not part of a project's files. */
function archivosBajo(raiz: string): string[] {
	if (!existsSync(raiz)) return [];
	const todos: string[] = [];
	const recorrer = (dir: string) => {
		for (const entrada of readdirSync(dir, { withFileTypes: true })) {
			if (entrada.name === '.git') continue;
			const ruta = join(dir, entrada.name);
			if (entrada.isDirectory()) recorrer(ruta);
			else if (entrada.isFile()) todos.push(relative(raiz, ruta));
		}
	};
	recorrer(raiz);
	return todos.sort();
}

function exigirLista(que: string, reales: string[], esperados: string[], enOrden: boolean): void {
	const [a, b] = enOrden ? [reales, esperados] : [[...reales].sort(), [...esperados].sort()];
	if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${que}: son ${JSON.stringify(reales)}, esperaba ${JSON.stringify(esperados)}`);
}

// The fake blood: a program in a directory outside the project. Each call appends a record to llamadas.jsonl and exits
// with the first rule of reglas.json that applies, or with the default code. The rules are read when the call starts.
const FALSO_BLOOD = `
const fs = require('node:fs');
const path = require('node:path');
const aqui = __dirname;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(aqui, 'llamadas.jsonl'), JSON.stringify({ args, cwd: process.cwd(), ir: process.env.ACCEPTANCE_IR ?? null, cache: process.env.BLOOD_NO_VERDICT_CACHE ?? null }) + '\\n');
const { defecto, reglas } = JSON.parse(fs.readFileSync(path.join(aqui, 'reglas.json'), 'utf8'));
const canonico = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const nombra = (arg, archivo) => arg === archivo || arg.endsWith('/' + archivo);
function irMutado() {
	if (!process.env.ACCEPTANCE_IR || args.length === 0) return false;
	const entrada = path.resolve(process.cwd(), args[args.length - 1]);
	const dir = path.dirname(entrada);
	const base = path.basename(entrada);
	if (!fs.existsSync(path.join(dir, 'ir'))) return false;
	const stems = fs.readdirSync(path.join(dir, 'ir')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((s) => base.startsWith(s)).sort((a, b) => b.length - a.length);
	if (stems.length === 0) return false;
	const original = JSON.parse(fs.readFileSync(path.join(dir, 'ir', stems[0] + '.json'), 'utf8'));
	const mutado = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), process.env.ACCEPTANCE_IR), 'utf8'));
	return canonico(original) !== canonico(mutado);
}
const contiene = (regla) => {
	const ruta = path.resolve(process.cwd(), regla.archivo);
	return fs.existsSync(ruta) && fs.readFileSync(ruta, 'utf8').includes(regla.texto);
};
const aplica = (regla) => {
	if (regla.tipo === 'contiene' || regla.tipo === 'cuelga') return contiene(regla);
	if (regla.tipo === 'ir-mutado') return irMutado();
	if (regla.tipo === 'salvo') return !args.some((a) => nombra(a, regla.archivo));
	return false;
};
const regla = reglas.find(aplica);
if (regla && regla.tipo === 'cuelga') setTimeout(() => process.exit(0), 60000);
else process.exit(regla ? regla.codigo : defecto);
`;

interface Llamada {
	args: string[];
	cwd: string;
	ir: string | null;
	cache: string | null;
}

type Regla = { codigo: number } & ({ tipo: 'contiene' | 'cuelga'; archivo: string; texto: string } | { tipo: 'ir-mutado' } | { tipo: 'salvo'; archivo: string });

function falsoBlood(world: World): string {
	if (!world.falsoBlood) throw new Error('el escenario no puso un blood falso en el PATH');
	return world.falsoBlood;
}

function ponerRegla(world: World, regla: Regla): void {
	const ruta = join(falsoBlood(world), 'reglas.json');
	const actual = JSON.parse(readFileSync(ruta, 'utf8')) as { defecto: number; reglas: Regla[] };
	actual.reglas.push(regla);
	writeFileSync(ruta, JSON.stringify(actual));
}

function llamadas(world: World): Llamada[] {
	const ruta = join(falsoBlood(world), 'llamadas.jsonl');
	return readFileSync(ruta, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Llamada);
}

const nombra = (arg: string, archivo: string) => arg === archivo || arg.endsWith(`/${archivo}`);

/** The `test "…"` declarations of a Blood file, in order, with the string read as Blood reads it. */
function pruebasDeclaradas(texto: string): string[] {
	const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
	return [...texto.matchAll(/^[ \t]*test[ \t]+"((?:[^"\\]|\\.)*)"/gm)].map((m) => m[1].replace(/\\(.)|\$\$/g, (todo, c: string | undefined) => (c === undefined ? '$' : (escapes[c] ?? c))));
}

/** A feature of the generate and acceptance-mutate scenarios: a Background, a Scenario and a Scenario Outline with `filas` rows. */
function textoDeFeature(nombre: string, uno: string, dos: string, filas: number): string {
	const ejemplos = Array.from({ length: filas }, (_, i) => `      | ${i + 1} | ${i + 2} | ${2 * i + 3} |`);
	return [
		`Feature: ${nombre}`,
		'  Sums two numbers.',
		'',
		'  Background:',
		'    Given a calculator',
		'',
		`  Scenario: ${uno}`,
		'    Given the number 1',
		'    Then the total is 1',
		'',
		`  Scenario Outline: ${dos}`,
		'    Given the numbers <a> and <b>',
		'    Then the total is <total>',
		'',
		'    Examples:',
		'      | a | b | total |',
		...ejemplos,
		''
	].join('\n');
}

/** The `bb.edn` the checkout under test names in its own config, `~` expanded with the real HOME. */
function apsBbEdnDelCheckout(): string {
	const config = JSON.parse(readFileSync(join(raizDelCheckout(), 'bdd-pipeline.config.json'), 'utf8')) as { tools?: { apsBbEdn?: string } };
	const ruta = config.tools?.apsBbEdn;
	if (!ruta) throw new Error('el config del checkout bajo prueba no dice tools.apsBbEdn');
	return ruta.replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
}

export const pasosDeBlood: StepDefinition[] = [
	{
		pattern: /^the project has the empty files "([^"]+)"$/,
		run(world, archivos) {
			for (const archivo of lista(archivos)) escribir(join(world.dir, archivo), '');
		}
	},
	{
		pattern: /^a Blood package "([^"]+)" without dependencies$/,
		run(world, nombre) {
			escribir(join(world.dir, 'package.blood'), `Package {\n    name: "${nombre}"\n    version: "0.1.0"\n}\n`);
		}
	},
	{
		pattern: /^the project's tools\.apsBbEdn is the one of the bdd-pipeline under test$/,
		run(world) {
			const archivo = join(world.dir, 'bdd-pipeline.config.json');
			const texto = readFileSync(archivo, 'utf8');
			const config = JSON.parse(texto) as { tools?: Record<string, unknown> };
			(config.tools ??= {}).apsBbEdn = apsBbEdnDelCheckout();
			writeFileSync(archivo, `${JSON.stringify(config, null, /\n([ \t]+)"/.exec(texto)?.[1] ?? '\t')}\n`);
		}
	},
	{
		pattern: /^the feature "([^"]+)" with a Background, the scenario "([^"]+)" and the Scenario Outline "([^"]+)" with ([\d]+|<[A-Za-z0-9_]+>) Examples rows$/,
		run(world, ruta, uno, dos, filas) {
			const nombre = ruta.replace(/^.*\//, '').replace(/\.feature$/, '');
			escribir(join(world.dir, ruta), textoDeFeature(nombre, uno, dos, Number(filas)));
		}
	},
	{
		pattern: new RegExp(`^a fake blood on the PATH that exits with ${NUMERO}$`),
		run(world, codigo) {
			const dir = scenarioDir('bdd-pipeline-acceptance-blood-');
			escribir(join(dir, 'blood'), `#!${process.execPath}\n${FALSO_BLOOD}`);
			chmodSync(join(dir, 'blood'), 0o755);
			writeFileSync(join(dir, 'reglas.json'), JSON.stringify({ defecto: Number(codigo), reglas: [] }));
			writeFileSync(join(dir, 'llamadas.jsonl'), '');
			world.falsoBlood = dir;
			world.entorno = { ...world.entorno, PATH: `${dir}${delimiter}${process.env.PATH ?? ''}` };
		}
	},
	{
		pattern: new RegExp(`^the fake blood exits with ${NUMERO} when "([^"]+)" contains "([^"]*)"$`),
		run(world, codigo, archivo, texto) {
			ponerRegla(world, { tipo: 'contiene', codigo: Number(codigo), archivo, texto });
		}
	},
	{
		pattern: new RegExp(`^the fake blood exits with ${NUMERO} when it runs a mutated IR$`),
		run(world, codigo) {
			ponerRegla(world, { tipo: 'ir-mutado', codigo: Number(codigo) });
		}
	},
	{
		pattern: new RegExp(`^the fake blood exits with ${NUMERO} when it runs anything but "([^"]+)"$`),
		run(world, codigo, archivo) {
			ponerRegla(world, { tipo: 'salvo', codigo: Number(codigo), archivo });
		}
	},
	{
		pattern: /^the fake blood hangs when "([^"]+)" contains "([^"]*)"$/,
		run(world, archivo, texto) {
			ponerRegla(world, { tipo: 'cuelga', codigo: 0, archivo, texto });
		}
	},
	{
		pattern: /^blood was not run$/,
		run(world) {
			const hechas = llamadas(world);
			if (hechas.length > 0) throw new Error(`blood corrió ${hechas.length} veces: ${hechas.map((l) => l.args.join(' ')).join(' | ')}`);
		}
	},
	{
		pattern: /^blood was run with the arguments "([^"]*)"$/,
		run(world, argumentos) {
			const hechas = llamadas(world).map((l) => l.args.join(' '));
			if (!hechas.includes(argumentos)) throw new Error(`blood no corrió con "${argumentos}"; corrió con: ${JSON.stringify(hechas)}`);
		}
	},
	{
		pattern: /^blood never ran "([^"]+)"$/,
		run(world, archivo) {
			const llamada = llamadas(world).find((l) => l.args.some((a) => nombra(a, archivo)));
			if (llamada) throw new Error(`blood corrió "${archivo}": ${llamada.args.join(' ')}`);
		}
	},
	{
		pattern: /^blood ran a test file other than "([^"]+)" with BLOOD_NO_VERDICT_CACHE set to "([^"]*)"$/,
		run(world, archivo, valor) {
			const hechas = llamadas(world);
			const buena = hechas.some((l) => l.args[0] === 'test' && l.args.slice(1).some((a) => a.endsWith('.blood') && !nombra(a, archivo)) && l.cache === valor);
			if (!buena) throw new Error(`ninguna llamada corrió un test que no sea "${archivo}" con BLOOD_NO_VERDICT_CACHE=${valor}: ${JSON.stringify(hechas)}`);
		}
	},
	{
		pattern: /^the files under "([^"]+)" are exactly "([^"]+)"$/,
		run(world, dir, archivos) {
			exigirLista(`los archivos bajo "${dir}"`, archivosBajo(join(world.dir, dir)), lista(archivos), false);
		}
	},
	{
		pattern: /^the Blood files of the project are exactly "([^"]+)"$/,
		run(world, archivos) {
			exigirLista('los archivos .blood del proyecto', archivosBajo(world.dir).filter((a) => a.endsWith('.blood')), lista(archivos), false);
		}
	},
	{
		pattern: /^the Blood tests declared in "([^"]+)" are, in order, "([^"]+)"$/,
		run(world, archivo, pruebas) {
			const ruta = join(world.dir, archivo);
			if (!existsSync(ruta)) throw new Error(`"${archivo}" no existe`);
			exigirLista(`las pruebas de "${archivo}"`, pruebasDeclaradas(readFileSync(ruta, 'utf8')), lista(pruebas), true);
		}
	},
	{
		pattern: /^no file under "([^"]+)" contains the path of the bdd-pipeline checkout under test$/,
		run(world, dir) {
			const raiz = raizDelCheckout();
			const rutas = [...new Set([raiz, realpathSync(raiz)])];
			for (const archivo of archivosBajo(join(world.dir, dir))) {
				const texto = readFileSync(join(world.dir, dir, archivo), 'utf8');
				const ruta = rutas.find((r) => texto.includes(r));
				if (ruta) throw new Error(`"${join(dir, archivo)}" contiene la ruta del checkout (${ruta})`);
			}
		}
	},
	{
		pattern: /^every mutation in the report is "(killed|survived|error|<[A-Za-z0-9_]+>)"$/,
		run(world, estado) {
			const resumen = lineasDeLaSalida(world).map((l) => /^total=(\d+) killed=(\d+) survived=(\d+) errors=(\d+)/.exec(l)).find(Boolean);
			if (!resumen) throw new Error(`falta la línea total=… del reporte en:\n${lineasDeLaSalida(world).join('\n')}`);
			const [total, muertos, vivos, errores] = resumen.slice(1).map(Number);
			const cuantos = { killed: muertos, survived: vivos, error: errores }[estado];
			if (total === 0 || cuantos !== total) throw new Error(`no todas las mutaciones son "${estado}": ${resumen[0]}`);
		}
	}
];
