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

function correrHumo(config: Config, raiz: string, base: string, avisar: (r: ResultadoDeHumo) => void): void {
	const principal = join(base, 'proyecto');
	const worktree = join(base, 'worktree');
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: `${MOTOR}${delimiter}${process.env.PATH ?? ''}`,
		GIT_AUTHOR_NAME: 'humo',
		GIT_AUTHOR_EMAIL: 'humo@example.invalid',
		GIT_COMMITTER_NAME: 'humo',
		GIT_COMMITTER_EMAIL: 'humo@example.invalid'
	};
	for (const clave of Object.keys(env)) if (/^(GIT_(DIR|WORK_TREE|INDEX_FILE)|BDD_PIPELINE_(CONFIG|DEADLINE))$/.test(clave)) delete env[clave];
	const git = (cwd: string, ...args: string[]): string => {
		const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
		return r.stdout;
	};
	const escribir = (dir: string, ruta: string, texto: string) => {
		mkdirSync(dirname(join(dir, ruta)), { recursive: true });
		writeFileSync(join(dir, ruta), texto);
	};

	git(raiz, 'clone', '-q', '--no-hardlinks', raiz, principal);
	git(principal, 'checkout', '-q', '-B', config.branches.integration);
	const rastreados = git(principal, 'ls-files').split('\n');
	const importar = ruteador(
		rastreados.some((f) => f.endsWith('.ts') && existsSync(join(principal, f)) && /^import .* from '\.[^']*\.ts'/m.test(readFileSync(join(principal, f), 'utf8')))
	);

	const { featuresDir, generatedDir } = config.acceptance;
	const core = config.agents?.vars.coreDir ?? 'src';
	const codigo = `${core}/humo.ts`;
	// The unit test goes where the project keeps its own: beside the code or under tests/.
	const juntos = rastreados.some((f) => f.startsWith(`${core}/`) && f.endsWith('.test.ts'));
	const pruebaUnitaria = !juntos && rastreados.some((f) => /^tests\/[^/]+\.test\.ts$/.test(f)) ? 'tests/humo.test.ts' : `${core}/humo.test.ts`;
	const modulo = `${posix.dirname(config.acceptance.stepsModule)}/humo.ts`;
	const feature = `${featuresDir}/humo.feature`;
	const textoPrueba = (limites: string) => prueba(importar(pruebaUnitaria, codigo), limites);

	// The project's own features go away: their steps are not the toy ones. The equivalence module stays, it is under test.
	git(principal, 'rm', '-r', '-q', '--ignore-unmatch', '--', featuresDir, generatedDir);
	const { archivo: _, texto: __, ...copia } = config;
	const ajustada = {
		...copia,
		paths: { ...config.paths, mainCheckout: '.', worktree: '../worktree' },
		tools: Object.fromEntries(Object.entries(config.tools).map(([n, ruta]) => [n, rutaDelProyecto(config, ruta)])),
		acceptance: { ...config.acceptance, stepsModule: modulo },
		gate: { ...config.gate, trailer: '' }
	};
	escribir(principal, 'bdd-pipeline.config.json', JSON.stringify(ajustada, null, '\t'));
	escribir(principal, feature, FEATURE);
	escribir(principal, `${featuresDir}/humo-pendiente.feature`, FEATURE_PENDIENTE);
	escribir(principal, config.paths.pending, 'humo\nhumo-pendiente\n');
	escribir(principal, PAQUETE, paquete([codigo, pruebaUnitaria], [modulo, feature]));
	// A link is not a directory for a `node_modules/` ignore rule.
	writeFileSync(join(principal, '.git/info/exclude'), `node_modules\n${config.paths.tmp}/\n`);
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'humo');
	git(principal, 'worktree', 'add', '-q', worktree, '-B', config.branches.worktree);
	for (const dir of [principal, worktree]) {
		if (existsSync(join(raiz, 'node_modules'))) symlinkSync(join(raiz, 'node_modules'), join(dir, 'node_modules'));
		escribir(dir, join(config.paths.tmp, 'paquete-actual'), `${PAQUETE}\n`);
	}

	const commit = (rol: string) => {
		git(worktree, 'add', '-A');
		git(worktree, 'commit', '-q', '--allow-empty', '-m', `humo\n\nBy ${rol}.`);
	};
	const correr = (...args: string[]) => {
		const r = spawnSync(process.execPath, [join(MOTOR, 'src/cli.ts'), ...args], { cwd: worktree, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		return { ok: r.status === 0, salida: `${r.stdout}${r.stderr}`.trim() };
	};
	const final = (salida: string) => salida.split('\n').slice(-15).join('\n');

	const trabajo: Record<string, () => void> = {
		core: () => {
			escribir(worktree, codigo, CODIGO);
			escribir(worktree, pruebaUnitaria, textoPrueba(LIMITES));
		},
		acceptance: () => {
			escribir(worktree, modulo, pasos(importar(modulo, codigo)));
			escribir(worktree, config.paths.pending, 'humo-pendiente\n');
		},
		hardener: () => {
			const r = correr('acceptance-mutate', feature, '--level', 'full');
			const total = /^total=(\d+) killed=(\d+)/m.exec(r.salida);
			const muertos = r.ok && total !== null && Number(total[1]) > 0 && total[1] === total[2];
			avisar(muertos ? { tipo: 'ok', mensaje: `Humo: la mutación del Gherkin mató ${total[2]}/${total[1]} mutantes` } : { tipo: 'error', mensaje: 'Humo: falla la mutación del Gherkin', detalle: final(r.salida) });
		}
	};
	const roles = config.roles.implementation;
	for (const rol of Object.keys(trabajo)) {
		if (!roles.includes(rol)) {
			avisar({ tipo: 'error', mensaje: `Humo: roles.implementation no tiene ${rol}, --smoke lo necesita` });
			return;
		}
	}

	const pasosDe = (rol: string) => (config.gate.roles[rol]?.steps ?? []).flat().map((nombre) => ({ nombre, paso: config.gate.steps[nombre] }));
	const sinProbar = new Set<string>();
	const verdes = new Set<string>();
	for (const rol of roles) {
		trabajo[rol]?.();
		commit(rol);
		const conServidor = pasosDe(rol).filter(({ paso }) => 'startsServer' in paso && paso.startsServer && !paso.when);
		for (const { nombre, paso } of pasosDe(rol)) if (paso.when || paso.kind === 'playwright') sinProbar.add(nombre);
		if (conServidor.length > 0) {
			avisar({ tipo: 'aviso', mensaje: `Humo: no probé el gate de ${rol}, que levanta un servidor (${conServidor.map((p) => p.nombre).join(', ')})` });
			continue;
		}
		const r = correr('gate', rol);
		if (r.ok) verdes.add(rol);
		avisar(r.ok ? { tipo: 'ok', mensaje: `Humo: el gate de ${rol} pasa con la feature de prueba` } : { tipo: 'error', mensaje: `Humo: el gate de ${rol} falla con la feature de prueba`, detalle: final(r.salida) });
	}
	if (sinProbar.size > 0) avisar({ tipo: 'aviso', mensaje: `Humo: pasos que la feature de prueba no ejercita: ${[...sinProbar].join(', ')}` });

	/** A gate that was green has to turn red once `romper` spoils the work; the commit is undone afterwards. */
	const debeFallar = (rol: string, romper: () => void, queRompe: string, arreglo: string) => {
		if (!verdes.has(rol)) return;
		const antes = git(worktree, 'rev-parse', 'HEAD').trim();
		romper();
		commit(rol);
		const r = correr('gate', rol);
		avisar(r.ok ? { tipo: 'error', mensaje: `Humo: el gate de ${rol} da OK ${queRompe}`, detalle: arreglo } : { tipo: 'ok', mensaje: `Humo: el gate de ${rol} falla ${queRompe}, como debe` });
		git(worktree, 'reset', '-q', '--hard', antes);
	};
	debeFallar(
		'acceptance',
		() => escribir(worktree, feature, readFileSync(join(worktree, feature), 'utf8').replace(/\| Oficina \| Oficina +\|/, '| Oficina | Ofi      |')),
		'con un escenario roto',
		'Su paso de aceptación no corre los escenarios del paquete: usá {{packageTests}} o {{implementedTests}}.'
	);
	const mutaCodigo = pasosDe('hardener').some(({ paso }) => paso.kind === 'perChangedFile' && new RegExp(paso.match).test(codigo));
	if (mutaCodigo) {
		debeFallar(
			'hardener',
			() => escribir(worktree, pruebaUnitaria, textoPrueba('')),
			'con un test debilitado',
			`Reusa la mutación de un archivo aunque cambien sus tests: agregá "inputs" con los tests y --fresh al paso que muta.\nVer ${join(MOTOR, 'docs/tuning.md')}, punto 4`
		);
	}
}
