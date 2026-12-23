import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configInicial, detectarPreset, main, slotsDelRol } from '../../src/init.ts';
import { CLI, directorioTemporal, git } from '../apoyo.ts';

let dir: string;

beforeEach(() => {
	dir = directorioTemporal();
});

afterEach(() => {
	vi.restoreAllMocks();
});

function init(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'init', ...args], { cwd: dir, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

const CHECKPOINTS = `# BDD Audit Checkpoints (Quality Matrix)

## C1 — Harness and Environment
- [ ] bdd-pipeline.config.json present and valid.
- [ ] docs/spec.md and docs/pipeline/pendientes.txt present.
- [ ] bdd-pipeline doctor exits 0.

## C2 — State Coherence
- [ ] A single active feature in tmp/paquete-actual.
- [ ] The package exists and holds no leftovers from earlier sessions.

## C3 — Specification and Gherkin Contract
- [ ] The user's original request verbatim in ## Log (L1).
- [ ] Domain rules quoted verbatim in ## Specs (S1..Sn).
- [ ] Gherkin scenarios (.feature) listed in ## Artifacts.

## C4 — Scenario Traceability (@s ↔ test)
- [ ] Each S# / @s# scenario mapped to its test file/function in ### Traceability.

## C5 — Surface Discipline (Allowed edits)
- [ ] Each implementation role stays within the limits of its Allowed edits section.

## C6 — Deterministic Verification
- [ ] Green gates verified by bdd-pipeline gate <role>.

## C7 — Mutation Testing
- [ ] Mutants measured and killed; the tests really bite.
`;

describe('hardening: init detection', () => {
	it('detects the preset from each marker file and defaults to ts', () => {
		expect(detectarPreset(dir)).toBe('ts');
		writeFileSync(join(dir, 'pubspec.yaml'), '');
		expect(detectarPreset(dir)).toBe('flutter');
	});

	it.each(['pyproject.toml', 'setup.py', 'requirements.txt'])('%s means python', (archivo) => {
		writeFileSync(join(dir, archivo), '');
		expect(detectarPreset(dir)).toBe('python');
	});

	it('the default worktree is a sibling named after the directory', () => {
		expect(configInicial(dir, { integration: 'main' }).paths.worktree).toBe(`../${basename(dir)}-pipeline`);
	});

	it('the hardening directory depends on the preset', () => {
		expect(configInicial(dir, { preset: 'flutter' }).agents.vars.hardeningDir).toBe('test/hardening');
		expect(configInicial(dir, { preset: 'ts' }).agents.vars.hardeningDir).toBe('tests/hardening');
	});

	it('a detached HEAD falls back to main as the integration branch', () => {
		git(dir, 'init', '-q');
		git(dir, 'config', 'user.email', 'a@b.c');
		git(dir, 'config', 'user.name', 'a');
		git(dir, 'commit', '-q', '--allow-empty', '-m', 'x');
		git(dir, 'checkout', '-q', '--detach');
		expect(configInicial(dir).branches.integration).toBe('main');
	});

	it('slots may have dashes in their names', () => {
		expect(slotsDelRol('{{mi-slot}} {{vars.otro-slot}}', {})).toEqual(['mi-slot', 'otro-slot']);
	});
});

describe('hardening: init arguments', () => {
	it.each(['--integration', '--worktree', '--preset'])('%s without a value is an unknown option', (opcion) => {
		const r = init(opcion);
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline init: opción desconocida ${opcion}`);
	});

	it('an unknown option followed by a value is an unknown option, not a preset error', () => {
		const r = init('--bogus', 'x');
		expect(r.stderr).toContain('bdd-pipeline init: opción desconocida --bogus');
		expect(r.stderr).not.toContain('preset');
	});

	it('an unknown preset names the valid ones', () => {
		const r = init('--preset', 'rust');
		expect(r.stderr).toContain("bdd-pipeline init: preset desconocido 'rust'. Opciones válidas: ts, flutter, python");
	});

	it('an existing config asks for --force', () => {
		writeFileSync(join(dir, 'bdd-pipeline.config.json'), '{}');
		const r = init();
		expect(r.stderr).toContain(`bdd-pipeline init: ${join(dir, 'bdd-pipeline.config.json')} ya existe. Usá --force para sobreescribirlo.`);
	});
});

describe('hardening: init scaffolding', () => {
	it('writes the exact checkpoints matrix', () => {
		expect(init().codigo).toBe(0);
		expect(readFileSync(join(dir, 'docs/pipeline/CHECKPOINTS.md'), 'utf8')).toBe(CHECKPOINTS);
	});

	const ARCHIVOS = ['docs/pipeline/paquete.plantilla.md', 'docs/pipeline/pendientes.txt', 'docs/pipeline/CHECKPOINTS.md'];

	it('--force rewrites the template, the pending list and the checkpoints', () => {
		init();
		const originales = ARCHIVOS.map((a) => readFileSync(join(dir, a), 'utf8'));
		for (const a of ARCHIVOS) writeFileSync(join(dir, a), 'editado');
		expect(init('--force').codigo).toBe(0);
		ARCHIVOS.forEach((a, i) => expect(readFileSync(join(dir, a), 'utf8')).toBe(originales[i]));
	});

	it('without --force they stay as edited', () => {
		init();
		for (const a of ARCHIVOS) writeFileSync(join(dir, a), 'editado');
		spawnSync('rm', [join(dir, 'bdd-pipeline.config.json')]); // so init does not stop on the existing config
		expect(init().codigo).toBe(0);
		for (const a of ARCHIVOS) expect(readFileSync(join(dir, a), 'utf8')).toBe('editado');
	});

	it('announces the preset that was given, or the detected one', () => {
		expect(init('--preset', 'python').stdout).toContain('escrito bdd-pipeline.config.json (preset: python)');
		spawnSync('rm', [join(dir, 'bdd-pipeline.config.json')]);
		writeFileSync(join(dir, 'pubspec.yaml'), '');
		expect(init().stdout).toContain('escrito bdd-pipeline.config.json (preset: flutter)');
	});

	it.each(['tmp/\n', 'tmp\n', 'a\ntmp/\nb\n'])('a .gitignore that already ignores tmp (%j) is left alone', (contenido) => {
		writeFileSync(join(dir, '.gitignore'), contenido);
		expect(init().codigo).toBe(0);
		expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe(contenido);
	});

	it('a .gitignore that only has a similar name gets tmp/ appended', () => {
		writeFileSync(join(dir, '.gitignore'), 'tmpx\n');
		init();
		expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('tmpx\ntmp/\n');
	});

	it('says what it writes, in order, and says nothing of what it leaves as it was', () => {
		const ajustes = `\najustes por proyecto que init no puede adivinar: ${resolve('docs/tuning.md')}\n`;
		writeFileSync(join(dir, '.gitignore'), 'dist');
		const primera = init();
		const escritos = primera.stdout.split('\n').filter((l) => l.startsWith('escrito bdd-pipeline/agents/')).map((l) => l.replace('escrito bdd-pipeline/agents/', '').replace('.md', ''));
		expect(escritos).toEqual(expect.arrayContaining(['cleaner', 'qa']));
		expect(primera.stdout).toBe(
			`${[
				'escrito bdd-pipeline.config.json (preset: ts)',
				'escrito docs/pipeline/paquete.plantilla.md',
				'escrito docs/pipeline/pendientes.txt',
				'escrito docs/spec.md',
				'escrito docs/pipeline/CHECKPOINTS.md',
				...escritos.map((rol) => `escrito bdd-pipeline/agents/${rol}.md`),
				'actualizado .gitignore (agregado tmp/)'
			].join('\n')}\n${ajustes}`
		);
		expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('dist\ntmp/\n');
		expect(readFileSync(join(dir, 'docs/pipeline/paquetes/.gitkeep'), 'utf8')).toBe('');
		expect(readFileSync(join(dir, 'features/.gitkeep'), 'utf8')).toBe('');

		writeFileSync(join(dir, 'docs/spec.md'), 'del proyecto');
		spawnSync('rm', [join(dir, 'features/.gitkeep')]);
		expect(init('-f').stdout).toBe(
			`${['escrito bdd-pipeline.config.json (preset: ts)', 'escrito docs/pipeline/paquete.plantilla.md', 'escrito docs/pipeline/pendientes.txt', 'escrito docs/pipeline/CHECKPOINTS.md'].join('\n')}\n${ajustes}`
		);
		expect(readFileSync(join(dir, 'docs/spec.md'), 'utf8')).toBe('del proyecto');
		expect(existsSync(join(dir, 'features/.gitkeep'))).toBe(false);
	});

	it('without a .gitignore it does not write one, and an argument that is not an option is ignored', () => {
		expect(init('algo', '-x').codigo).toBe(0);
		expect(existsSync(join(dir, '.gitignore'))).toBe(false);
	});

	it('main returns exactly 0', () => {
		const cwd = process.cwd();
		vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			process.chdir(dir);
			expect(main([])).toBe(0);
		} finally {
			process.chdir(cwd);
		}
	});
});
