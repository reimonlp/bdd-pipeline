// bdd-pipeline doctor --smoke: runs the implementation roles' gates on a toy feature, in a throwaway clone of the
// last commit, and checks that they also fail when they have to.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Config, rutaDelProyecto } from './config.ts';

const MOTOR = fileURLToPath(new URL('..', import.meta.url));
const PAQUETE = 'docs/pipeline/paquetes/humo.md';

export interface ResultadoDeHumo {
	tipo: 'ok' | 'aviso' | 'error';
	mensaje: string;
	detalle?: string;
}

/** Two scenarios: the toy one and one of a feature that stays pending, whose steps do not exist. */
const FEATURE = `Feature: humo

  # humo 1
  Scenario Outline: humo 1
    Given el nombre "<escrito>"
    Then queda "<guardado>"

    Examples:
      | escrito | guardado |
      | Casa    | Casa     |
      | Oficina | Oficina  |
`;
const FEATURE_PENDIENTE = `Feature: humo-pendiente

  # humo-pendiente 1
  Scenario: humo-pendiente 1
    Given un paso que todavía no existe
`;

const CODIGO = `export function nombreValido(texto: string): boolean {
	const limpio = texto.trim();
	return limpio.length > 0 && limpio.length <= 40;
}
`;

const LIMITES = `	expect(nombreValido('a'.repeat(40))).toBe(true);
	expect(nombreValido('a'.repeat(41))).toBe(false);
`;

const prueba = (modulo: string, limites: string) => `import { expect, test } from 'vitest';
import { nombreValido } from '${modulo}';

test('humo: límites del nombre', () => {
${limites}	expect(nombreValido('  ')).toBe(false);
	expect(nombreValido('a')).toBe(true);
});
`;

const pasos = (modulo: string) => `import { nombreValido } from '${modulo}';

interface World { guardado: string | null }

export function createWorld(): World {
	return { guardado: null };
}

export const steps: { pattern: RegExp; run: (world: World, ...args: string[]) => void }[] = [
	{ pattern: /^el nombre "(.*)"$/, run: (world, nombre) => { world.guardado = nombreValido(nombre) ? nombre.trim() : null; } },
	{ pattern: /^queda "(.*)"$/, run: (world, nombre) => { if (world.guardado !== nombre) throw new Error(\`quedó \${world.guardado}\`); } }
];
`;

const paquete = (core: string[], acceptance: string[]) => `# humo

## Specs

## Decisions

## Artifacts

- Gherkin: \`features/humo.feature\` (S1)

## core

**Allowed edits**: ${core.map((r) => `\`${r}\``).join(', ')}

## acceptance

**Allowed edits**: ${acceptance.map((r) => `\`${r}\``).join(', ')}

## ui

**Allowed edits**:

## Log
`;

/** The relative import of `hasta` from `desde`; `extension` when the project imports with `.ts`. */
const ruteador = (extension: boolean) => (desde: string, hasta: string) => {
	const ruta = posix.relative(posix.dirname(desde), extension ? hasta : hasta.replace(/\.ts$/, ''));
	return ruta.startsWith('.') ? ruta : `./${ruta}`;
};

/** Runs the toy feature through the gates; `avisar` gets each result as soon as it is known. Nothing of the project is written. */
export function probarConHumo(config: Config, avisar: (r: ResultadoDeHumo) => void): void {
	const raiz = dirname(config.archivo);
	if (!/\.[mc]?ts$/.test(config.acceptance.stepsModule)) {
		avisar({ tipo: 'error', mensaje: 'Humo: --smoke solo sabe probar proyectos con pasos en TypeScript' });
		return;
	}
	const base = mkdtempSync(join(tmpdir(), 'bdd-pipeline-smoke-'));
	try {
		correrHumo(config, raiz, base, avisar);
	} catch (error) {
		avisar({ tipo: 'error', mensaje: 'Humo: no pude armar la copia de prueba', detalle: (error as Error).message });
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
}

/** The environment of what runs in the copy: bdd-pipeline first in the PATH, an author for git, and nothing that points at the project. */
function entornoDeHumo(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: `${MOTOR}${delimiter}${process.env.PATH ?? ''}`,
		GIT_AUTHOR_NAME: 'humo',
		GIT_AUTHOR_EMAIL: 'humo@example.invalid',
		GIT_COMMITTER_NAME: 'humo',
		GIT_COMMITTER_EMAIL: 'humo@example.invalid'
	};
	for (const clave of Object.keys(env)) if (/^(GIT_(DIR|WORK_TREE|INDEX_FILE)|BDD_PIPELINE_(CONFIG|DEADLINE))$/.test(clave)) delete env[clave];
	return env;
}

function escribir(dir: string, ruta: string, texto: string): void {
	mkdirSync(dirname(join(dir, ruta)), { recursive: true });
	writeFileSync(join(dir, ruta), texto);
}

/** The throwaway clone of the project and its worktree, and what is run in them. */
class Copia {
	readonly principal: string;
	readonly worktree: string;
	private readonly env = entornoDeHumo();

	constructor(base: string) {
		this.principal = join(base, 'proyecto');
		this.worktree = join(base, 'worktree');
	}

	git(cwd: string, ...args: string[]): string {
		const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, env: this.env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
		return r.stdout;
	}

	/** Commits what the worktree has as the work of `rol`. */
	commit(rol: string): void {
		this.git(this.worktree, 'add', '-A');
		this.git(this.worktree, 'commit', '-q', '--allow-empty', '-m', `humo\n\nBy ${rol}.`);
	}

	/** Runs bdd-pipeline in the worktree. */
	correr(...args: string[]): { ok: boolean; salida: string } {
		const r = spawnSync(process.execPath, [join(MOTOR, 'src/cli.ts'), ...args], { cwd: this.worktree, env: this.env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		return { ok: r.status === 0, salida: `${r.stdout}${r.stderr}`.trim() };
	}
}

/** Where the files of the toy feature go in the project. */
interface Rutas {
	codigo: string;
	prueba: string;
	modulo: string;
	feature: string;
}

function rutasDe({ acceptance, agents }: Config, rastreados: string[]): Rutas {
	const core = agents?.vars.coreDir ?? 'src';
	// The unit test goes where the project keeps its own: beside the code or under tests/.
	const juntos = rastreados.some((f) => f.startsWith(`${core}/`) && f.endsWith('.test.ts'));
	const aparte = !juntos && rastreados.some((f) => /^tests\/[^/]+\.test\.ts$/.test(f));
	return {
		codigo: `${core}/humo.ts`,
		prueba: aparte ? 'tests/humo.test.ts' : `${core}/humo.test.ts`,
		modulo: `${posix.dirname(acceptance.stepsModule)}/humo.ts`,
		feature: `${acceptance.featuresDir}/humo.feature`
	};
}

/** Whether some tracked source of the project imports its own files with `.ts`. */
function importaConExtension(dir: string, rastreados: string[]): boolean {
	return rastreados.some((f) => f.endsWith('.ts') && existsSync(join(dir, f)) && /^import .* from '\.[^']*\.ts'/m.test(readFileSync(join(dir, f), 'utf8')));
}

/** The toy feature in its copy of the project. */
interface Humo {
	config: Config;
	copia: Copia;
	rutas: Rutas;
	importar: (desde: string, hasta: string) => string;
	avisar: (r: ResultadoDeHumo) => void;
}

const textoDePrueba = ({ importar, rutas }: Humo, limites: string) => prueba(importar(rutas.prueba, rutas.codigo), limites);

/** The project's config, for the copy: its paths, its tools from anywhere, the toy steps and commits without the author trailer. */
function configDeLaCopia(config: Config, modulo: string): string {
	const { archivo: _, texto: __, ...resto } = config;
	const ajustada = {
		...resto,
		paths: { ...config.paths, mainCheckout: '.', worktree: '../worktree' },
		tools: Object.fromEntries(Object.entries(config.tools).map(([n, ruta]) => [n, rutaDelProyecto(config, ruta)])),
		acceptance: { ...config.acceptance, stepsModule: modulo },
		gate: { ...config.gate, trailer: '' }
	};
	return JSON.stringify(ajustada, null, '\t');
}

/** Clones the last commit, puts the toy feature in the place of the project's own and starts its worktree. */
function armarCopia(config: Config, raiz: string, base: string, avisar: Humo['avisar']): Humo {
	const copia = new Copia(base);
	const { principal, worktree } = copia;
	copia.git(raiz, 'clone', '-q', '--no-hardlinks', raiz, principal);
	copia.git(principal, 'checkout', '-q', '-B', config.branches.integration);
	const rastreados = copia.git(principal, 'ls-files').split('\n');
	const importar = ruteador(importaConExtension(principal, rastreados));
	const rutas = rutasDe(config, rastreados);
	const { featuresDir, generatedDir } = config.acceptance;

	// The project's own features go away: their steps are not the toy ones. The equivalence module stays, it is under test.
	copia.git(principal, 'rm', '-r', '-q', '--ignore-unmatch', '--', featuresDir, generatedDir);
	escribir(principal, 'bdd-pipeline.config.json', configDeLaCopia(config, rutas.modulo));
	escribir(principal, rutas.feature, FEATURE);
	escribir(principal, `${featuresDir}/humo-pendiente.feature`, FEATURE_PENDIENTE);
	escribir(principal, config.paths.pending, 'humo\nhumo-pendiente\n');
	escribir(principal, PAQUETE, paquete([rutas.codigo, rutas.prueba], [rutas.modulo, rutas.feature]));
	// A link is not a directory for a `node_modules/` ignore rule.
	writeFileSync(join(principal, '.git/info/exclude'), `node_modules\n${config.paths.tmp}/\n`);
	copia.git(principal, 'add', '-A');
	copia.git(principal, 'commit', '-q', '-m', 'humo');
	copia.git(principal, 'worktree', 'add', '-q', worktree, '-B', config.branches.worktree);
	for (const dir of [principal, worktree]) {
		if (existsSync(join(raiz, 'node_modules'))) symlinkSync(join(raiz, 'node_modules'), join(dir, 'node_modules'));
		escribir(dir, join(config.paths.tmp, 'paquete-actual'), `${PAQUETE}\n`);
	}
	return { config, copia, rutas, importar, avisar };
}

const final = (salida: string) => salida.split('\n').slice(-15).join('\n');

/** The Gherkin mutation of the toy feature has to kill every mutant. */
function mutarElGherkin({ copia, rutas, avisar }: Humo): void {
	const r = copia.correr('acceptance-mutate', rutas.feature, '--level', 'full');
	const total = /^total=(\d+) killed=(\d+)/m.exec(r.salida);
	const muertos = r.ok && total !== null && Number(total[1]) > 0 && total[1] === total[2];
	avisar(muertos ? { tipo: 'ok', mensaje: `Humo: la mutación del Gherkin mató ${total[2]}/${total[1]} mutantes` } : { tipo: 'error', mensaje: 'Humo: falla la mutación del Gherkin', detalle: final(r.salida) });
}

/** What each role that `--smoke` needs does with the toy feature, before its gate. */
const TRABAJO: Record<string, (humo: Humo) => void> = {
	core: (humo) => {
		escribir(humo.copia.worktree, humo.rutas.codigo, CODIGO);
		escribir(humo.copia.worktree, humo.rutas.prueba, textoDePrueba(humo, LIMITES));
	},
	acceptance: ({ config, copia, rutas, importar }) => {
		escribir(copia.worktree, rutas.modulo, pasos(importar(rutas.modulo, rutas.codigo)));
		escribir(copia.worktree, config.paths.pending, 'humo-pendiente\n');
	},
	hardener: mutarElGherkin
};

const pasosDe = ({ gate }: Config, rol: string) => (gate.roles[rol]?.steps ?? []).flat().map((nombre) => ({ nombre, paso: gate.steps[nombre] }));

/** Runs the gate of `rol` on its toy work: whether it is green. One that starts a server is not run. */
function probarGate({ config, copia, avisar }: Humo, rol: string): boolean {
	const conServidor = pasosDe(config, rol).filter(({ paso }) => 'startsServer' in paso && paso.startsServer && !paso.when);
	if (conServidor.length > 0) {
		avisar({ tipo: 'aviso', mensaje: `Humo: no probé el gate de ${rol}, que levanta un servidor (${conServidor.map((p) => p.nombre).join(', ')})` });
		return false;
	}
	const r = copia.correr('gate', rol);
	avisar(r.ok ? { tipo: 'ok', mensaje: `Humo: el gate de ${rol} pasa con la feature de prueba` } : { tipo: 'error', mensaje: `Humo: el gate de ${rol} falla con la feature de prueba`, detalle: final(r.salida) });
	return r.ok;
}

/** Does the work of each role in order and runs its gate; the roles whose gate is green. */
function probarGates(humo: Humo): Set<string> {
	const { config, copia, avisar } = humo;
	const roles = config.roles.implementation;
	const verdes = new Set<string>();
	for (const rol of roles) {
		TRABAJO[rol]?.(humo);
		copia.commit(rol);
		if (probarGate(humo, rol)) verdes.add(rol);
	}
	const sinProbar = new Set(roles.flatMap((rol) => pasosDe(config, rol)).filter(({ paso }) => paso.when || paso.kind === 'playwright').map(({ nombre }) => nombre));
	if (sinProbar.size > 0) avisar({ tipo: 'aviso', mensaje: `Humo: pasos que la feature de prueba no ejercita: ${[...sinProbar].join(', ')}` });
	return verdes;
}

/** A gate that was green has to turn red once `romper` spoils the work; the commit is undone afterwards. */
function debeFallar({ copia, avisar }: Humo, rol: string, romper: () => void, queRompe: string, arreglo: string): void {
	const antes = copia.git(copia.worktree, 'rev-parse', 'HEAD').trim();
	romper();
	copia.commit(rol);
	const r = copia.correr('gate', rol);
	avisar(r.ok ? { tipo: 'error', mensaje: `Humo: el gate de ${rol} da OK ${queRompe}`, detalle: arreglo } : { tipo: 'ok', mensaje: `Humo: el gate de ${rol} falla ${queRompe}, como debe` });
	copia.git(copia.worktree, 'reset', '-q', '--hard', antes);
}

/** Spoils a scenario and weakens a test: the gates that look at them have to notice. */
function probarQueFallan(humo: Humo, verdes: Set<string>): void {
	const { config, copia, rutas } = humo;
	if (verdes.has('acceptance')) {
		debeFallar(
			humo,
			'acceptance',
			() => escribir(copia.worktree, rutas.feature, readFileSync(join(copia.worktree, rutas.feature), 'utf8').replace(/\| Oficina \| Oficina +\|/, '| Oficina | Ofi      |')),
			'con un escenario roto',
			'Su paso de aceptación no corre los escenarios del paquete: usá {{packageTests}} o {{implementedTests}}.'
		);
	}
	const mutaCodigo = pasosDe(config, 'hardener').some(({ paso }) => paso.kind === 'perChangedFile' && new RegExp(paso.match).test(rutas.codigo));
	if (mutaCodigo && verdes.has('hardener')) {
		debeFallar(
			humo,
			'hardener',
			() => escribir(copia.worktree, rutas.prueba, textoDePrueba(humo, '')),
			'con un test debilitado',
			`Reusa la mutación de un archivo aunque cambien sus tests: agregá "inputs" con los tests y --fresh al paso que muta.\nVer ${join(MOTOR, 'docs/tuning.md')}, punto 4`
		);
	}
}

function correrHumo(config: Config, raiz: string, base: string, avisar: Humo['avisar']): void {
	const humo = armarCopia(config, raiz, base, avisar);
	const falta = Object.keys(TRABAJO).find((rol) => !config.roles.implementation.includes(rol));
	if (falta) {
		avisar({ tipo: 'error', mensaje: `Humo: roles.implementation no tiene ${falta}, --smoke lo necesita` });
		return;
	}
	probarQueFallan(humo, probarGates(humo));
}
