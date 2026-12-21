import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from './apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function runAudit(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'audit', ...args], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');

	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	mkdirSync(join(principal, 'features'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '# Spec\n\n- **S1** (§1): «regla 1»\n');
	writeFileSync(join(principal, 'docs/pipeline/pendientes.txt'), 'features/login.feature\n');
	writeFileSync(join(principal, 'features/login.feature'), 'Feature: login\n');

	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: {
				mainCheckout: principal,
				worktree: worktree,
				spec: 'docs/spec.md',
				pending: 'docs/pipeline/pendientes.txt',
				tmp: 'tmp',
				agents: '.claude/agents'
			},
			branches: {
				integration: 'v2',
				worktree: 'wt/pipeline'
			},
			tools: {}
		})
	);
});

describe('bdd-pipeline audit', () => {
	it('fails C2 when there is no active feature in tmp/paquete-actual', () => {
		const r = runAudit();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('C2 [FAIL]');
		expect(r.stdout).toContain('No hay feature activa');
	});

	it('passes all checkpoints when feature is complete with traceability and gates', () => {
		// Activar paquete
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(
			join(principal, PAQUETE),
			`# login

## Log
- L1 pedido del usuario

## Specs
- **S1** (§1): «regla 1»

## Artefactos
Gherkin: \`features/login.feature\` (S1)

### Trazabilidad (@s ↔ test)
- S1: \`tests/login.test.ts\`

## core
**Puede editar**:
- \`src/core/login.ts\`

## acceptance
**Puede editar**:
- \`test/acceptance/login.dart\`

## ui
**Puede editar**:
- \`lib/ui/login.dart\`
`
		);

		// Commit en worktree y gates verdes
		gitConFecha(worktree, 1_700_000_100, 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), 'huella\n');

		const r = runAudit();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('C1 [OK]');
		expect(r.stdout).toContain('C2 [OK]');
		expect(r.stdout).toContain('C3 [OK]');
		expect(r.stdout).toContain('C4 [OK]');
		expect(r.stdout).toContain('AUDIT: OK');
	});

	it('flags C4 failure when scenarios are not mapped in traceability', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(
			join(principal, PAQUETE),
			`# login

## Log
- L1 pedido

## Specs
- **S1** (§1): «regla 1»

## Artefactos
Gherkin: \`features/login.feature\` (S1)

## core
**Puede editar**:
- \`src/core/login.ts\`
`
		);

		const r = runAudit();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('C4 [FAIL]');
		expect(r.stdout).toContain('Trazabilidad');
	});
	it('reads the package from the worktree when it is there, since the implementation roles edit it before the sync', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const sinTrazabilidad = `# login

## Log
- L1 pedido

## Specs
- **S1** (§1): «regla 1»

## Artefactos
Gherkin: \`features/login.feature\` (S1)

## core
**Puede editar**:
- \`src/core/login.ts\`

## acceptance
**Puede editar**:
- \`test/acceptance/login.dart\`

## ui
**Puede editar**:
- \`lib/ui/login.dart\`
`;
		writeFileSync(join(principal, PAQUETE), sinTrazabilidad);
		mkdirSync(join(worktree, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(worktree, PAQUETE), sinTrazabilidad.replace('## core', '### Trazabilidad (@s ↔ test)\n- S1: `tests/login.test.ts`\n\n## core'));

		const r = runAudit();

		expect(r.stdout).toContain('C4 [OK]');
		expect(r.stdout).toContain('Todos los escenarios (S1) tienen test asignado');
	});
});

describe('bdd-pipeline audit: the gates of the feature in the worktree (C6 and C7)', () => {
	const PAQUETE_COMPLETO = `# login

## Log
- L1 pedido

## Specs
- **S1** (§1): «regla 1»

## Artefactos
Gherkin: \`features/login.feature\` (S1)

### Trazabilidad (@s ↔ test)
- S1: \`tests/login.test.ts\`

${['core', 'acceptance', 'ui'].map((r) => `## ${r}\n**Puede editar**:\n- \`src/${r}/\`\n`).join('\n')}`;

	const commit = (rol: string) => {
		git(worktree, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
		return git(worktree, 'rev-parse', 'HEAD');
	};
	const verde = (rol: string, sha: string) => writeFileSync(join(worktree, `tmp/gate-verde-${rol}`), `huella\n${sha}\n`);
	const rojo = (rol: string, sha: string, paso: string) => writeFileSync(join(worktree, `tmp/gate-rojo-${rol}`), JSON.stringify({ huella: 'h', falla: 'x', commit: sha, paso }));
	const detalle = (stdout: string, id: string) => new RegExp(`^${id} (\\[\\w+\\]) .*\\n +(.*)$`, 'm').exec(stdout)?.slice(1);

	beforeEach(() => {
		for (const checkout of [principal, worktree]) writeFileSync(join(checkout, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		writeFileSync(join(principal, PAQUETE), PAQUETE_COMPLETO);
	});

	it('passes when the green stamp of each role with work names its newest commit', () => {
		verde('core', commit('core'));
		verde('hardener', commit('hardener'));
		const r = runAudit();
		expect(detalle(r.stdout, 'C6')).toEqual(['[OK]', 'Roles con gate verde: core, hardener']);
		expect(detalle(r.stdout, 'C7')).toEqual(['[OK]', 'Verificado por gate de hardener y mutation testing']);
		expect(r.stdout).toContain('AUDIT: OK (7/7');
		expect(r.codigo).toBe(0);
	});

	it('fails C6 and C7 when the hardener\'s newest commit has the gate red, though an older one left a green stamp', () => {
		verde('core', commit('core'));
		verde('hardener', commit('hardener'));
		rojo('hardener', commit('hardener'), 'test:unit');
		const r = runAudit();
		expect(detalle(r.stdout, 'C6')).toEqual(['[FAIL]', 'Sin gate verde en su último commit: hardener (en rojo, paso test:unit)']);
		expect(detalle(r.stdout, 'C7')).toEqual(['[FAIL]', 'El último commit de hardener no tiene gate verde']);
		expect(r.stdout).toContain('AUDIT FALLA (2 checkpoint(s) sin cumplir)');
		expect(r.codigo).toBe(1);
	});

	it('fails only C6 for a role other than the hardener whose newest commit has no gate result', () => {
		verde('core', commit('core'));
		commit('core');
		const r = runAudit();
		expect(detalle(r.stdout, 'C6')).toEqual(['[FAIL]', 'Sin gate verde en su último commit: core']);
		expect(detalle(r.stdout, 'C7')).toEqual(['[OK]', 'Sin commit de hardener para verificar']);
		expect(r.codigo).toBe(1);
	});

	it('judges the same feature when its path is written another way', () => {
		rojo('hardener', commit('hardener'), 'test:unit');
		expect(detalle(runAudit(`./${PAQUETE}`).stdout, 'C6')).toEqual(['[FAIL]', 'Sin gate verde en su último commit: hardener (en rojo, paso test:unit)']);
	});

	it('claims no green gate for a package that is not the feature in the worktree, whatever stamps are left there', () => {
		verde('hardener', commit('hardener'));
		rmSync(join(worktree, 'tmp/paquete-actual'));
		const r = runAudit(PAQUETE);
		expect(detalle(r.stdout, 'C6')).toEqual(['[OK]', 'El worktree no tiene commits de esta feature: no hay gates para verificar']);
		expect(detalle(r.stdout, 'C7')).toEqual(['[OK]', 'Sin commit de hardener para verificar']);
		expect(r.codigo).toBe(0);
	});
});
