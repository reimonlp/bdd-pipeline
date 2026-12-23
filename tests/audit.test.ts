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

	it('C7 says there is no commit of the hardener though another role is green', () => {
		verde('core', commit('core'));
		expect(detalle(runAudit().stdout, 'C7')).toEqual(['[OK]', 'Sin commit de hardener para verificar']);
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

describe('bdd-pipeline audit: the whole report', () => {
	const PAQUETE_SANO = `# login

## Log
- L1 pedido

## Specs
- **S1** (§1): «regla 1»
- **S2** (§1): «regla 2»

## Artefactos
Gherkin: \`features/login.feature\` (S1, S2)

### Trazabilidad (@s ↔ test)
- S1: \`tests/login.test.ts\`
- @s2: tests/login.test.ts

${['core', 'acceptance', 'ui'].map((r) => `## ${r}\n**Puede editar**:\n- \`src/${r}/\`\n`).join('\n')}`;
	const TITULOS: Record<string, string> = {
		C1: 'El arnés y entorno están completos',
		C2: 'Estado de feature coherente y paquete activo',
		C3: 'Especificación conversada y contrato Gherkin firmado',
		C4: 'Trazabilidad explícita de escenarios (@s ↔ test)',
		C5: 'Disciplina de superficies acotadas (Puede editar)',
		C6: 'Compuertas deterministas verificadas',
		C7: 'Prueba de mutación y ausencia de código espurio'
	};
	const SANO: Record<string, string> = {
		C1: 'Archivos base de pipeline y spec presentes',
		C2: `Feature activa: ${PAQUETE}`,
		C3: 'L1 presente, 2 reglas especificadas y Gherkin referenciado',
		C4: 'Todos los escenarios (S1, S2) tienen test asignado',
		C5: 'Todos los roles de implementación tienen superficie declarada',
		C6: 'El worktree no tiene commits de esta feature: no hay gates para verificar',
		C7: 'Sin commit de hardener para verificar'
	};
	/** The report where the checkpoints in `fallas` fail with that detail, and the others say what a healthy feature does. */
	function informe(fallas: Record<string, string> = {}, ids = Object.keys(SANO)): string {
		const lineas = ids.map((id) => `${id} ${fallas[id] ? '[FAIL]' : '[OK]  '} ${TITULOS[id]}\n        ${fallas[id] ?? SANO[id]}\n`);
		const n = Object.keys(fallas).length;
		const resultado = n > 0 ? `AUDIT FALLA (${n} checkpoint(s) sin cumplir).` : `AUDIT: OK (${ids.length}/${ids.length} checkpoints cumplidos).`;
		return `\n=== Auditoría de Checkpoints BDD (Uncle Bob Matrix) ===\n${lineas.join('')}========================================================\nResultado: ${resultado}\n\n`;
	}
	const paquete = (texto: string) => writeFileSync(join(principal, PAQUETE), texto);

	beforeEach(() => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		paquete(PAQUETE_SANO);
	});

	it('of a healthy feature', () => {
		expect(runAudit()).toEqual({ codigo: 0, stdout: informe(), stderr: '' });
	});

	it.each([
		['the spec', ['docs/spec.md'], 'Falta docs/spec.md'],
		['the pending file', ['docs/pipeline/pendientes.txt'], 'Falta docs/pipeline/pendientes.txt'],
		['both: it names the spec', ['docs/spec.md', 'docs/pipeline/pendientes.txt'], 'Falta docs/spec.md']
	])('C1 without %s', (_, faltan, detalle) => {
		for (const ruta of faltan) rmSync(join(principal, ruta));
		expect(runAudit()).toEqual({ codigo: 1, stdout: informe({ C1: detalle }), stderr: '' });
	});

	it.each([
		['no pointer to a package', () => rmSync(join(principal, 'tmp/paquete-actual'))],
		['a pointer to a package that is not on disk', () => rmSync(join(principal, PAQUETE))]
	])('stops at C2 with %s', (_, romper) => {
		romper();
		expect(runAudit()).toEqual({ codigo: 1, stdout: informe({ C2: 'No hay feature activa en tmp/paquete-actual o el paquete no existe' }, ['C1', 'C2']), stderr: '' });
	});

	it.each([
		['no L1, which it says before the rest', (t: string) => t.replace('- L1 pedido', '').replaceAll('**', '').replace('features/login.feature', 'x'), {
			C3: 'Falta pedido L1 del usuario en ## Log',
			C4: 'Faltan escenarios por mapear en Trazabilidad: ',
			C5: 'Faltan secciones con **Puede editar** de: core, acceptance, ui'
		}],
		['no rules', (t: string) => t.replace(/\*\*(S\d)\*\*/g, '$1').replace('features/login.feature', 'x'), {
			C3: 'No hay reglas de dominio especificadas (**S1**...)',
			C4: 'Faltan escenarios por mapear en Trazabilidad: '
		}],
		['no Gherkin', (t: string) => t.replace('features/login.feature', 'otra/login.feature'), { C3: 'No hay archivos .feature listados en ## Artefactos' }],
		['rules without a test', (t: string) => t.replace('- S1: ', '- ').replace('- @s2: ', '- ').replace('**S2** (§1)', '**S2** (§1)\n- **S3**: «r»\n- S3: x\n'), {
			C4: 'Faltan escenarios por mapear en Trazabilidad: S1, S2'
		}],
		['a role without its section and another without its surface', (t: string) => t.replace('## core\n', '## core bis\n').replace('## ui\n**Puede editar**', '## ui\nNada'), {
			C5: 'Faltan secciones con **Puede editar** de: core, ui'
		}]
	] as [string, (t: string) => string, Record<string, string>][])('of a package with %s', (_, cambiar, fallas) => {
		paquete(cambiar(PAQUETE_SANO));
		const reglas = cambiar(PAQUETE_SANO).includes('**S3**') ? informe(fallas).replace('2 reglas', '3 reglas') : informe(fallas);
		expect(runAudit()).toEqual({ codigo: 1, stdout: reglas, stderr: '' });
	});

	it('takes the features folder as text, not as a pattern', () => {
		escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths: { mainCheckout: principal, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: 'a' }, acceptance: { featuresDir: 'feat.res' }, tools: {} }));
		expect(runAudit().stdout).toBe(informe({ C3: 'No hay archivos .feature listados en ## Artefactos' }));
		paquete(PAQUETE_SANO.replace('features/login', 'feat.res/login'));
		expect(runAudit().stdout).toBe(informe());
	});

	it('the package is the one of the argument, else the one of the current directory, of the main checkout or of the worktree', () => {
		const aparte = directorioTemporal();
		mkdirSync(join(aparte, 'tmp'));
		const lugares = [aparte, principal, worktree];
		for (const [i, lugar] of lugares.entries()) {
			writeFileSync(join(principal, `docs/${i}.md`), PAQUETE_SANO);
			writeFileSync(join(lugar, 'tmp/paquete-actual'), `docs/${i}.md\n`);
		}
		const activa = (...args: string[]) => {
			const env = { ...process.env, BDD_PIPELINE_CONFIG: join(principal, 'bdd-pipeline.config.json') };
			return /Feature activa: (.*)/.exec(spawnSync(process.execPath, [CLI, 'audit', ...args], { cwd: aparte, encoding: 'utf8', env }).stdout)?.[1];
		};
		expect(activa(PAQUETE)).toBe(PAQUETE);
		for (const [i, lugar] of lugares.entries()) {
			expect(activa()).toBe(`docs/${i}.md`);
			// An empty pointer names no package, the same as none.
			writeFileSync(join(lugar, 'tmp/paquete-actual'), '\n');
		}
		expect(activa()).toBeUndefined();
		writeFileSync(join(aparte, 'tmp/paquete-actual'), 'docs/propio.md\n');
		mkdirSync(join(aparte, 'docs'));
		writeFileSync(join(aparte, 'docs/propio.md'), PAQUETE_SANO);
		expect(activa()).toBe('docs/propio.md');
	});

	it('without a config it says so and exits 1', () => {
		rmSync(join(principal, 'bdd-pipeline.config.json'));
		const r = runAudit();
		expect(r).toEqual({ codigo: 1, stdout: '', stderr: expect.stringMatching(/^bdd-pipeline audit: .*bdd-pipeline\.config\.json/) });
	});
});
