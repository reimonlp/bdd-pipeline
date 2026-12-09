import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lineaDeGherkin, MARCADORES, seccionDe, tieneLineaDeSuperficie, variantes } from '../src/marcadores.ts';
import { superficieDelPaquete } from '../src/salto.ts';
import { CLI, configEjemplo, directorioTemporal, EJEMPLO, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/una.md';

/** The same package written with the Spanish markers and with the English ones. */
const IDIOMAS = {
	es: { artefactos: 'Artefactos', decisiones: 'Decisiones', trazabilidad: 'Trazabilidad', puede: 'Puede editar' },
	en: { artefactos: 'Artifacts', decisiones: 'Decisions', trazabilidad: 'Traceability', puede: 'Allowed edits' }
} as const;
type Idioma = keyof typeof IDIOMAS;

function paquete(idioma: Idioma, partes: { specs?: boolean; gherkin?: boolean; superficies?: boolean } = {}): string {
	const t = IDIOMAS[idioma];
	const { specs = true, gherkin = true, superficies = true } = partes;
	const lineas = ['# una', '', '## Log', '- L1 pedido del usuario', '', `## ${t.decisiones}`, '- D1: algo', '', '## Specs'];
	if (specs) lineas.push('- **S1** (§1): «regla 1»', '');
	lineas.push(`## ${t.artefactos}`);
	if (gherkin) lineas.push('Gherkin: `features/una.feature` (S1)', '', `### ${t.trazabilidad} (@s ↔ test)`, '- S1: `tests/una.test.ts`');
	if (superficies) for (const rol of ['core', 'acceptance', 'ui']) lineas.push('', `## ${rol}`, `**${t.puede}**: \`src/${rol}/una.ts\``);
	return `${lineas.join('\n')}\n`;
}

describe('marcadores: both spellings', () => {
	it('every marker has a Spanish and an English variant, and the English ones are English', () => {
		expect(MARCADORES.artefactos).toEqual({ es: 'Artefactos', en: 'Artifacts' });
		expect(MARCADORES.puedeEditar).toEqual({ es: 'Puede editar', en: 'Allowed edits' });
		expect(MARCADORES.decisiones.en).toBe('Decisions');
		expect(variantes(MARCADORES.specs)).toEqual(['Specs']);
		expect(variantes(MARCADORES.reusa)).toEqual(['Reusa', 'Reuses']);
	});

	it('the helpers accept either variant and stay case-sensitive', () => {
		const secciones = new Map([['Artifacts', 'x']]);
		expect(seccionDe(secciones, MARCADORES.artefactos)).toBe('x');
		expect(seccionDe(new Map([['artifacts', 'x']]), MARCADORES.artefactos)).toBeUndefined();
		expect(tieneLineaDeSuperficie('- **Puede editar**: `a`')).toBe(true);
		expect(tieneLineaDeSuperficie('- **Allowed edits**: `a`')).toBe(true);
		expect(tieneLineaDeSuperficie('- **allowed edits**: `a`')).toBe(false);
		expect(lineaDeGherkin('Gherkin: `a`')).toBe('Gherkin: `a`');
	});

	it.each(['es', 'en'] as const)('superficieDelPaquete reads the %s surface line', (idioma) => {
		expect(superficieDelPaquete(paquete(idioma), 'core')).toEqual(['src/core/una.ts']);
		expect(superficieDelPaquete(paquete(idioma, { superficies: false }), 'core')).toBeUndefined();
	});
});

describe.each(['es', 'en'] as const)('bdd-pipeline con un paquete en %s', (idioma) => {
	describe('next', () => {
		let home: string;
		let principal: string;
		let worktree: string;

		function siguiente(texto: string): string {
			writeFileSync(join(principal, PAQUETE), texto);
			const r = spawnSync(process.execPath, [CLI, 'next'], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: EJEMPLO } });
			expect(r.status).toBe(0);
			return /^SIGUIENTE: (\S+)/m.exec(r.stdout)![1];
		}

		beforeEach(() => {
			home = directorioTemporal();
			principal = join(home, 'Work/tareas-hogar');
			worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
			mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
			mkdirSync(worktree, { recursive: true });
			repoNuevo(worktree, 1_700_000_000);
			writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		});

		it('pide spec-writer, gherkin-writer o core según lo que tenga el paquete', () => {
			expect(siguiente(paquete(idioma, { specs: false, gherkin: false }))).toBe('spec-writer');
			expect(siguiente(paquete(idioma, { gherkin: false }))).toBe('gherkin-writer');
			expect(siguiente(paquete(idioma))).toBe('core');
		});
	});

	describe('audit', () => {
		let principal: string;
		let worktree: string;

		beforeEach(() => {
			principal = directorioTemporal();
			worktree = directorioTemporal();
			repoNuevo(principal, 1_700_000_000, 'v2');
			repoNuevo(worktree, 1_700_000_000, 'v2');
			mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
			writeFileSync(join(principal, 'features/una.feature'), 'Feature: una\n');
			writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
			writeFileSync(join(principal, 'docs/spec.md'), '# Spec\n\n- **S1** (§1): «regla 1»\n');
			writeFileSync(join(principal, 'docs/pipeline/pendientes.txt'), 'features/una.feature\n');
			writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
			escribirConfig(
				join(principal, 'bdd-pipeline.config.json'),
				configEjemplo({ paths: { mainCheckout: principal, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' }, branches: { integration: 'v2', worktree: 'wt/pipeline' }, tools: {} })
			);
		});

		const auditar = (texto: string) => {
			writeFileSync(join(principal, PAQUETE), texto);
			const env: NodeJS.ProcessEnv = { ...process.env };
			delete env.BDD_PIPELINE_CONFIG;
			const r = spawnSync(process.execPath, [CLI, 'audit'], { cwd: principal, encoding: 'utf8', env });
			return { codigo: r.status, stdout: r.stdout };
		};

		it('da C3, C4 y C5 en verde con el paquete completo', () => {
			const r = auditar(paquete(idioma));
			expect(r.stdout).toContain('C3 [OK]');
			expect(r.stdout).toContain('C4 [OK]');
			expect(r.stdout).toContain('C5 [OK]');
			expect(r.codigo).toBe(0);
		});

		it('falla C3 sin feature en Artefactos/Artifacts y C5 sin superficies', () => {
			expect(auditar(paquete(idioma, { gherkin: false })).stdout).toContain('C3 [FAIL]');
			expect(auditar(paquete(idioma, { superficies: false })).stdout).toContain('C5 [FAIL]');
		});
	});

	describe('gate de los roles de especificación', () => {
		let raiz: string;
		let repo: string;
		let config: string;

		function gate(texto: string) {
			writeFileSync(join(repo, PAQUETE), texto);
			git(repo, 'add', '-A');
			git(repo, 'commit', '-q', '-m', `paquete\n\nBy qa.\n\n${FIRMA}`);
			const bin = join(raiz, 'bin');
			const r = spawnSync(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config } });
			return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
		}

		beforeEach(() => {
			raiz = directorioTemporal();
			repo = join(raiz, 'repo');
			mkdirSync(join(raiz, 'bin'));
			mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
			repoNuevo(repo);
			git(repo, 'checkout', '-q', '-b', 'wt');
			const gateConfig = configEjemplo().gate as { roles: Record<string, unknown> };
			config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gateConfig, roles: { ...gateConfig.roles, qa: { checks: ['log', 'specsQuoted', 'gherkinComplete', 'traceability'], steps: [] } } } }));
			mkdirSync(join(repo, 'docs'), { recursive: true });
			writeFileSync(join(repo, 'docs/spec.md'), '# Spec\n\n- **S1** (§1): «regla 1»\n');
			writeFileSync(join(repo, 'docs/pipeline/pendientes.txt'), 'una\n');
			writeFileSync(join(repo, 'features/una.feature'), 'Feature: una\n');
			writeFileSync(join(repo, 'tmp/paquete-actual'), `${PAQUETE}\n`);
			chmodSync(join(raiz, 'bin'), 0o755);
		});

		it('acepta el paquete completo', () => {
			const r = gate(paquete(idioma));
			expect(r.salida).not.toMatch(/falla|faltan|no lista|no tiene/i);
			expect(r.codigo).toBe(0);
		});

		it('rechaza una columna de Examples que el runtime no reemplaza como <placeholder>, y acepta las que sí', () => {
			const outline = (columna: string) =>
				`Feature: una\n\n  Scenario Outline: dos archivos\n    Given the file <${columna}>\n\n    Examples:\n      | ${columna} | second_file |\n      | a.webp | b.webp |\n`;
			writeFileSync(join(repo, 'features/una.feature'), outline('first file'));
			const r = gate(paquete(idioma));
			expect(r.codigo).toBe(1);
			expect(r.salida).toContain('features/una.feature: la columna «first file» de Examples no se reemplaza en los pasos: el runtime solo reemplaza <[A-Za-z0-9_]+> (usá «first_file»)');
			writeFileSync(join(repo, 'features/una.feature'), outline('first file').replace('Examples:\n', 'Examples:\n      Two screenshots, one after the other.\n'));
			expect(gate(paquete(idioma)).salida).toContain('la columna «first file» de Examples');
			writeFileSync(join(repo, 'features/una.feature'), outline('first_file'));
			expect(gate(paquete(idioma)).codigo).toBe(0);
		});

		it('pide el feature en Artefactos/Artifacts y las superficies de cada rol', () => {
			expect(gate(paquete(idioma, { gherkin: false })).salida).toContain('no lista features con sus S#');
			expect(gate(paquete(idioma, { superficies: false })).salida).toContain('faltan las secciones con **Puede editar** de: core, acceptance, ui');
		});
	});
});
