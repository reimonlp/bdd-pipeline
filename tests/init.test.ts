import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig, TRAILER_INICIAL } from '../src/config.ts';
import { CLI, directorioTemporal, git } from './apoyo.ts';

let proyecto: string;

function runInit(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'init', ...args], { cwd: proyecto, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	proyecto = directorioTemporal();
});

describe('bdd-pipeline init', () => {
	it('fails if bdd-pipeline.config.json already exists unless --force is given', () => {
		writeFileSync(join(proyecto, 'bdd-pipeline.config.json'), '{}');
		const r = runInit();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('ya existe');

		const rForce = runInit('--force');
		expect(rForce.codigo).toBe(0);
		expect(rForce.stdout).toContain('escrito bdd-pipeline.config.json');
	});

	it('creates a valid config that satisfies cargarConfig()', () => {
		const r = runInit();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);

		const configRuta = join(proyecto, 'bdd-pipeline.config.json');
		expect(existsSync(configRuta)).toBe(true);
		const config = cargarConfig(configRuta);
		expect(config.branches.integration).toBe('main');
		expect(config.paths.spec).toBe('docs/spec.md');
		expect(config.roles.specification).toEqual(['analyst', 'spec-writer', 'gherkin-writer']);
		expect(config.roles.implementation).toEqual(['core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa']);
	});

	it('the ts preset runs the Gherkin mutants in-process and gives mutate a runner it can stop at the first failure, without npx', () => {
		expect(runInit('--preset', 'ts').codigo).toBe(0);
		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.acceptance.mutationRunner).toBe('in-process');
		expect(config.gate.vars?.testCommand).toBe('./node_modules/.bin/vitest run');
		expect(config.acceptance.runCommand).toEqual(['./node_modules/.bin/vitest', 'run', '--project', 'acceptance']);
		expect(config.agents?.vars?.acceptanceCommand).toBe('./node_modules/.bin/vitest run --project acceptance');
		expect(config.gate.steps.test).toEqual({ command: 'npm test' });
		expect(config.agents?.vars?.unitCommand).toBe('npm test');
	});

	it.each(['flutter', 'python'])('the %s preset keeps the process runner, since in-process needs a TypeScript steps module', (preset) => {
		expect(runInit('--preset', preset).codigo).toBe(0);
		expect(cargarConfig(join(proyecto, 'bdd-pipeline.config.json')).acceptance.mutationRunner).toBeUndefined();
	});

	it('ends by pointing at the per-project tuning init cannot guess', () => {
		const r = runInit();
		expect(r.codigo).toBe(0);
		const linea = /^ajustes por proyecto que init no puede adivinar: (.+\/docs\/tuning\.md)$/m.exec(r.stdout);
		expect(linea).not.toBeNull();
		expect(readFileSync(linea![1], 'utf8')).toMatch(/^# Per-project tuning\n/);
	});

	it('the gherkin-writer gate checks the traceability it writes', () => {
		expect(runInit().codigo).toBe(0);
		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.gate.roles['gherkin-writer'].checks).toEqual(['log', 'specsQuoted', 'gherkinComplete', 'traceability']);
	});

	it('gives every role a Claude model and effort sized to what the role demands', () => {
		expect(runInit().codigo).toBe(0);
		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		const roles = Object.fromEntries(Object.entries(config.agents?.roles ?? {}).map(([rol, { model, effort }]) => [rol, `${model} ${effort}`]));
		expect(roles).toEqual({
			analyst: 'claude-opus-5-6 xhigh',
			'spec-writer': 'claude-sonnet-5-6 high',
			'gherkin-writer': 'claude-opus-5-6 high',
			core: 'claude-opus-5-6 high',
			acceptance: 'claude-sonnet-5-6 high',
			ui: 'claude-opus-5-6 high',
			cleaner: 'claude-sonnet-5-6 medium',
			architect: 'claude-sonnet-5-6 high',
			hardener: 'claude-sonnet-5-6 high',
			qa: 'claude-sonnet-5-6 high'
		});
		expect(config.models.geminiNames).toEqual({});
	});

	it('writes a gate.trailer whose dot before com is escaped once, so the file text carries two backslashes', () => {
		expect(runInit().codigo).toBe(0);
		const ruta = join(proyecto, 'bdd-pipeline.config.json');
		expect(cargarConfig(ruta).gate.trailer).toBe('^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$');
		const texto = readFileSync(ruta, 'utf8');
		expect(texto).toContain('<noreply@anthropic\\\\.com>|Google Gemini .+ <noreply@google\\\\.com>');
		expect(texto).not.toContain('\\\\\\\\.');
	});

	it('writes the same gate.trailer with every preset and with --force', () => {
		for (const opciones of [['--preset', 'ts'], ['--preset', 'flutter'], ['--preset', 'python', '--force']]) {
			expect(runInit('--force', ...opciones).codigo).toBe(0);
			expect(cargarConfig(join(proyecto, 'bdd-pipeline.config.json')).gate.trailer).toBe(TRAILER_INICIAL);
		}
	});

	it('writes a gate.trailer that accepts the Firma line of every configured model and only a literal dot', () => {
		expect(runInit().codigo).toBe(0);
		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		const trailer = new RegExp(config.gate.trailer, 'm');
		const modelos = [config.models.default, config.models.escalated, ...Object.values(config.agents?.roles ?? {}).map((r) => r.model)];
		for (const modelo of modelos) {
			const corto = modelo.replace(/^claude-/, '');
			const linea = `Co-Authored-By: Claude ${config.models.claudeNames[corto] ?? corto} <noreply@anthropic.com>`;
			expect(trailer.test(`By core.\n\n${linea}`), linea).toBe(true);
		}
		expect(trailer.test('By core.\n\nCo-Authored-By: Google Gemini 2.5 Pro <noreply@google.com>')).toBe(true);
		expect(trailer.test('By core.\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic-com>')).toBe(false);
		expect(trailer.test('By core.\n\nCo-Authored-By: Google Gemini 2.5 Pro <noreply@google-com>')).toBe(false);
		expect(trailer.test('By core.')).toBe(false);
	});

	it('detects git integration branch when in a git repo', () => {
		git(proyecto, 'init', '-q', '-b', 'v2');
		const r = runInit();
		expect(r.codigo).toBe(0);

		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.branches.integration).toBe('v2');
	});

	it('respects --integration and --worktree flags', () => {
		const r = runInit('--integration', 'trunk', '--worktree', '~/custom-wt');
		expect(r.codigo).toBe(0);

		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.branches.integration).toBe('trunk');
		expect(config.paths.worktree).toBe('~/custom-wt');
	});

	it('scaffolds required pipeline directories, plantilla and files', () => {
		const r = runInit();
		expect(r.codigo).toBe(0);

		expect(existsSync(join(proyecto, 'docs/pipeline/paquete.plantilla.md'))).toBe(true);
		expect(existsSync(join(proyecto, 'docs/pipeline/pendientes.txt'))).toBe(true);
		expect(existsSync(join(proyecto, 'docs/pipeline/paquetes'))).toBe(true);
		expect(existsSync(join(proyecto, 'docs/spec.md'))).toBe(true);
		expect(existsSync(join(proyecto, 'features'))).toBe(true);

		const plantilla = readFileSync(join(proyecto, 'docs/pipeline/paquete.plantilla.md'), 'utf8');
		expect(plantilla).toContain('## Specs');
		expect(plantilla).toContain('## Decisions');
		expect(plantilla).toContain('## Artifacts');
		expect(plantilla).toContain('## core');
		expect(plantilla).toMatch(/## Log\n\n- L1 /); // the gate's log check asks every role's package for it
	});

	it('appends tmp/ to .gitignore if not already ignored', () => {
		writeFileSync(join(proyecto, '.gitignore'), 'node_modules/\n');
		const r = runInit();
		expect(r.codigo).toBe(0);

		const gitignore = readFileSync(join(proyecto, '.gitignore'), 'utf8');
		expect(gitignore).toContain('node_modules/\n');
		expect(gitignore).toContain('tmp/\n');
	});

	it('configures flutter preset when pubspec.yaml is detected or --preset flutter is passed', () => {
		writeFileSync(join(proyecto, 'pubspec.yaml'), 'name: mi_app\n');
		const r = runInit();
		expect(r.codigo).toBe(0);

		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.gate.vars.testCommand).toContain('flutter test');
		expect(config.agents?.vars.coreDir).toBe('lib/core');
		expect(config.acceptance.generatedSuffix).toBe('_acceptance_test.dart');
	});

	it('configures python preset when --preset python is given', () => {
		const r = runInit('--preset', 'python');
		expect(r.codigo).toBe(0);

		const config = cargarConfig(join(proyecto, 'bdd-pipeline.config.json'));
		expect(config.gate.vars.testCommand).toContain('pytest');
		// The mutation runner adds the feature's file: with a directory here, every feature would run against one feature's mutated IR.
		expect(config.acceptance.runCommand).toEqual(['pytest']);
		expect(config.acceptance.generatedSuffix).toBe('_acceptance_test.py');
	});

	it('configures the blood preset: blood test runs the suite and the feature file the runner appends, no mutationRunner', () => {
		const r = runInit('--preset', 'blood');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('escrito bdd-pipeline.config.json (preset: blood)');

		const config = JSON.parse(readFileSync(join(proyecto, 'bdd-pipeline.config.json'), 'utf8'));
		expect(config.acceptance).toEqual({
			featuresDir: 'features',
			generatedDir: 'tests/acceptance/generated',
			generatedSuffix: '_acceptance_tests.blood',
			stepsModule: 'tests/acceptance/steps_tests.blood',
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['blood', 'test'],
			equivalenceModule: 'tests/acceptance/equivalence_tests.blood',
			mutationWorkDir: 'tmp/acceptance-mutation'
		});
		expect(config.gate.vars).toEqual({ testCommand: 'blood test' });
		expect(config.gate.steps).toEqual({ test: { command: 'blood test' } });
		expect(config.agents.vars).toMatchObject({ coreDir: 'src/core', unitCommand: 'blood test', acceptanceCommand: 'blood test tests/acceptance', hardeningDir: 'tests/hardening' });
	});

	it.each([
		[['package.blood'], 'blood'],
		[['workspace.blood'], 'blood'],
		[['package.blood', 'requirements.txt'], 'blood'],
		[['package.blood', 'pubspec.yaml'], 'flutter'],
		[['lib/package.blood'], 'ts']
	])('detects the preset from %j at the root: %s', (archivos, preset) => {
		for (const archivo of archivos) {
			mkdirSync(dirname(join(proyecto, archivo)), { recursive: true });
			writeFileSync(join(proyecto, archivo), '');
		}
		expect(runInit().stdout).toContain(`escrito bdd-pipeline.config.json (preset: ${preset})`);
	});

	it('leaves package.blood as it was', () => {
		const paquete = 'Package {\n    name: "calc"\n}\n';
		writeFileSync(join(proyecto, 'package.blood'), paquete);
		expect(runInit().codigo).toBe(0);
		expect(readFileSync(join(proyecto, 'package.blood'), 'utf8')).toBe(paquete);
		expect(existsSync(join(proyecto, 'package.lock'))).toBe(false);
	});

	it('scaffolds an overlay per role with each project slot marked PENDIENTE, so --install renders every agent', () => {
		const r = runInit('--install', '--preset', 'python');
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		const overlay = (rol: string) => readFileSync(join(proyecto, 'bdd-pipeline/agents', `${rol}.md`), 'utf8');
		expect(overlay('qa')).toContain('<!-- slot: qaSpec -->\nPENDIENTE: qaSpec\n');
		expect(overlay('cleaner')).toContain('<!-- slot: crap -->\nPENDIENTE: crap\n');
		expect(overlay('cleaner')).not.toContain('unitCommand');
		expect(existsSync(join(proyecto, 'bdd-pipeline/agents/core.md'))).toBe(false);
		const cleaner = readFileSync(join(proyecto, '.claude/agents/cleaner.md'), 'utf8');
		expect(cleaner).toContain('3. PENDIENTE: crap');
		expect(cleaner).toContain('5. **Verde**: hacé refactors chicos y verificá cada uno con tests focalizados (`pytest` / `pytest tests/acceptance`).');
	});

	it('keeps an overlay the project already has', () => {
		runInit();
		writeFileSync(join(proyecto, 'bdd-pipeline/agents/qa.md'), '<!-- slot: qaSpec -->\ne2e/x.spec.ts\n');
		expect(runInit('--force').codigo).toBe(0);
		expect(readFileSync(join(proyecto, 'bdd-pipeline/agents/qa.md'), 'utf8')).toBe('<!-- slot: qaSpec -->\ne2e/x.spec.ts\n');
	});
});
