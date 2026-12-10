import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, gitConFecha, repoNuevo } from './apoyo.ts';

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
