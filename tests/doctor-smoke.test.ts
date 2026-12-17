import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from './apoyo.ts';
import { proyectoDeAceptacion } from './proyecto-de-aceptacion.ts';

const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');
const VITEST = './node_modules/.bin/vitest run';
const MUTAR = {
	kind: 'perChangedFile',
	match: '^src/[^/]+\\.ts$',
	exclude: '\\.test\\.ts$',
	name: 'mutate {{file}}',
	command: `bdd-pipeline mutate {{file}} --test-command '${VITEST} --project unit'`
};
const IMPLEMENTACION = ['core', 'acceptance', 'hardener'];

let raiz: string;
let proyecto: string;
let worktree: string;
let temporal: string;
let bin: string;

beforeEach(() => {
	raiz = directorioTemporal();
	proyecto = join(raiz, 'proyecto');
	worktree = join(raiz, 'wt');
	temporal = join(raiz, 'tmpdir');
	bin = join(raiz, 'bin');
	for (const dir of [proyecto, temporal, bin]) mkdirSync(dir);
	repoNuevo(proyecto, undefined, 'v2');
	proyectoDeAceptacion(proyecto);
	mkdirSync(join(proyecto, 'docs/pipeline'), { recursive: true });
	mkdirSync(join(proyecto, 'src'));
	writeFileSync(join(proyecto, 'src/uno.test.ts'), "import { expect, test } from 'vitest';\ntest('uno', () => expect(1).toBe(1));\n");
	writeFileSync(join(proyecto, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
	writeFileSync(join(proyecto, '.gitignore'), 'tmp/\nnode_modules\n');
	writeFileSync(
		join(proyecto, 'vitest.config.ts'),
		`import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { projects: [
	{ test: { name: 'unit', include: ['src/**/*.test.ts'] } },
	{ test: { name: 'acceptance', include: ['acceptance/generated/**/*.test.ts'] } }
] } });
`
	);
});

/** A project with three implementation roles; `pasos` replaces or adds gate steps. */
function configurar(pasos: Record<string, unknown> = {}, acceptance: Record<string, unknown> = {}, core: string[] = ['unit', 'acceptance']): void {
	const base = configEjemplo();
	const config = {
		...base,
		paths: { ...base.paths, mainCheckout: '.', worktree: '../wt' },
		branches: { integration: 'v2', worktree: 'wt/pipeline' },
		roles: { ...base.roles, implementation: IMPLEMENTACION, withSurface: ['core', 'acceptance'], mergesIntegration: 'core', handoff: {}, skippable: {} },
		tools: { apsBbEdn: (base.tools as Record<string, string>).apsBbEdn },
		acceptance: {
			...base.acceptance,
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['./node_modules/.bin/vitest', 'run', '--project', 'acceptance'],
			mutationRunner: 'in-process',
			...acceptance
		},
		gate: {
			...base.gate,
			manifests: ['features'],
			servers: undefined,
			steps: {
				unit: { command: `${VITEST} --project unit` },
				acceptance: { command: `bdd-pipeline generate && ${VITEST} --project acceptance {{packageTests}}` },
				mutate: { ...MUTAR, command: `${MUTAR.command} --fresh`, inputs: ['src/*.test.ts'] },
				...pasos
			},
			roles: { core: { steps: core }, acceptance: { steps: ['unit', 'acceptance'] }, hardener: { steps: ['unit', 'mutate'] } }
		},
		agents: { overlayDir: 'x', roles: {}, vars: { coreDir: 'src' } }
	};
	escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), config);
	git(proyecto, 'add', '-A');
	git(proyecto, 'commit', '-q', '-m', 'proyecto');
	git(proyecto, 'worktree', 'add', '-q', worktree, '-b', 'wt/pipeline');
}

function doctor(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: temporal, PATH: `${bin}:${process.env.PATH}` };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'doctor', ...args], { cwd: proyecto, encoding: 'utf8', env });
	return { codigo: r.status, salida: r.stdout, error: r.stderr };
}

/** A fake `docker` that prints `texto` on stderr and exits with `codigo`. */
function dockerFalso(codigo: number, texto = ''): void {
	writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho '${texto}' >&2\nexit ${codigo}\n`);
	chmodSync(join(bin, 'docker'), 0o755);
}

// The gates parse Gherkin with the real APS, as generate's tests do.
describe.skipIf(!existsSync(APS))('doctor --smoke', { timeout: 120_000 }, () => {
	it('passes every gate on the toy feature, sees them fail when they must and leaves the project untouched', () => {
		configurar();
		const antes = git(proyecto, 'rev-parse', 'HEAD');
		const r = doctor('--smoke');
		expect(r.salida).toContain('✓ Humo: la mutación del Gherkin mató 4/4 mutantes');
		for (const rol of IMPLEMENTACION) expect(r.salida).toContain(`✓ Humo: el gate de ${rol} pasa con la feature de prueba`);
		expect(r.salida).toContain('✓ Humo: el gate de acceptance falla con un escenario roto, como debe');
		expect(r.salida).toContain('✓ Humo: el gate de hardener falla con un test debilitado, como debe');
		expect(r.codigo).toBe(0);
		expect(git(proyecto, 'rev-parse', 'HEAD')).toBe(antes);
		expect(git(proyecto, 'status', '--porcelain')).toBe('');
		expect(git(proyecto, 'branch', '--format=%(refname:short)').split('\n').sort()).toEqual(['v2', 'wt/pipeline']);
		expect(readdirSync(temporal).filter((d) => d.startsWith('bdd-pipeline-smoke-'))).toEqual([]);
	});

	it.each([
		['the gate, without inputs', { ...MUTAR, command: `${MUTAR.command} --fresh` }],
		['mutate, without --fresh', { ...MUTAR, inputs: ['src/*.test.ts'] }]
	])('fails when a weakened test goes unseen because of the results kept by %s', (_nombre, mutate) => {
		configurar({ mutate });
		const r = doctor('--smoke');
		expect(r.salida).toContain('✗ Humo: el gate de hardener da OK con un test debilitado');
		expect(r.codigo).toBe(1);
	});

	it("fails on core's gate when its step runs the pending scenarios too", () => {
		configurar({ acceptance: { command: `bdd-pipeline generate && ${VITEST} --project acceptance` } });
		const r = doctor('--smoke');
		expect(r.salida).toContain('✗ Humo: el gate de core falla con la feature de prueba');
		expect(r.codigo).toBe(1);
	});

	it('fails when the acceptance gate never runs the scenarios', () => {
		configurar({ acceptance: { command: 'true' } });
		const r = doctor('--smoke');
		expect(r.salida).toContain('✗ Humo: el gate de acceptance da OK con un escenario roto');
		expect(r.codigo).toBe(1);
	});

	it('fails when the equivalence module is missing', () => {
		rmSync(join(proyecto, 'acceptance/equivalence.ts'));
		configurar();
		const r = doctor('--smoke');
		expect(r.salida).toContain('✗ Humo: falla la mutación del Gherkin');
		expect(r.codigo).toBe(1);
	});

	it('does not start servers: it says which gate it left out', () => {
		configurar({ servidor: { command: 'touch SERVIDOR', startsServer: true } }, {}, ['unit', 'servidor']);
		const r = doctor('--smoke');
		expect(r.salida).toContain('! Humo: no probé el gate de core, que levanta un servidor (servidor)');
		expect(existsSync(join(proyecto, 'SERVIDOR'))).toBe(false);
	});

	it('only knows TypeScript steps', () => {
		configurar({}, { stepsModule: 'tests/steps/__init__.py' });
		const r = doctor('--smoke');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('✗ Humo: --smoke solo sabe probar proyectos con pasos en TypeScript');
	});
});

describe('doctor: what would break a gate', () => {
	const EQUIVALENCIAS = '! Falta el módulo de equivalencias en acceptance/equivalence.ts';
	const PENDIENTES = '! Corren también los escenarios de las features pendientes';

	it('without --smoke runs no gate, and a healthy project gets none of the warnings', () => {
		configurar();
		const r = doctor();
		expect(r.codigo).toBe(0);
		for (const texto of ['Humo', EQUIVALENCIAS, PENDIENTES, 'Docker']) expect(r.salida).not.toContain(texto);
	});

	it('rejects an unknown option', () => {
		configurar();
		const r = doctor('--humo');
		expect(r).toEqual({ codigo: 1, salida: '', error: 'uso: bdd-pipeline doctor [--smoke]\n' });
	});

	it('warns that the equivalence module is missing once there are steps', () => {
		rmSync(join(proyecto, 'acceptance/equivalence.ts'));
		configurar();
		const r = doctor();
		expect(r.salida).toContain(EQUIVALENCIAS);
		expect(r.codigo).toBe(0);
		rmSync(join(proyecto, 'acceptance/steps/index.ts'));
		expect(doctor().salida).not.toContain(EQUIVALENCIAS);
	});

	it.each([
		['in the step', `${VITEST} --project unit --project acceptance`, undefined],
		['through an npm script', 'npm run aceptacion --silent', { aceptacion: `bdd-pipeline generate && vitest run --project acceptance` }],
		['through npm test', 'npm test', { test: 'npm run todo', todo: 'vitest run --project acceptance' }]
	])('warns about a step that runs the pending scenarios %s', (_nombre, command, scripts) => {
		if (scripts) writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ scripts }));
		configurar({ acceptance: { command } });
		const r = doctor();
		expect(r.salida).toContain(`${PENDIENTES}, que todavía no tienen pasos: acceptance\n`);
		expect(r.codigo).toBe(0);
	});

	it('does not warn when the test list goes to the npm script, nor about a step no role uses', () => {
		writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ scripts: { aceptacion: 'vitest run --project acceptance' } }));
		configurar({ acceptance: { command: 'npm run aceptacion -- {{implementedTests}}' }, suelto: { command: 'npm run aceptacion' } });
		expect(doctor().salida).not.toContain(PENDIENTES);
	});

	it.each([
		['permission', 1, 'permission denied while trying to connect', '! Sistema: Docker no está disponible: esta sesión no tiene permiso'],
		['daemon down', 1, 'Cannot connect to the Docker daemon', '! Sistema: Docker no está disponible: `docker info` falla'],
		['available', 0, '', '✓ Sistema: Docker disponible']
	])('checks Docker when a step needs it: %s', (_nombre, codigo, texto, esperado) => {
		dockerFalso(codigo, texto);
		writeFileSync(join(proyecto, 'package.json'), JSON.stringify({ scripts: { base: 'supabase start >/dev/null && supabase test db' } }));
		configurar({ unit: { command: 'npm run base' } });
		const r = doctor();
		expect(r.salida).toContain(esperado);
		if (codigo !== 0) expect(r.salida).toContain('    Lo usan los pasos: unit\n');
		expect(r.codigo).toBe(0);
	});
});
