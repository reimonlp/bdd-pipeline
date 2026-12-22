// `doctor --smoke` runs whole gates, about 8 s a test: the `smoke` project of vitest.config.ts, apart from `unit`.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { git } from '../apoyo.ts';
import { IMPLEMENTACION, MUTAR, proyectoConGates, VITEST, type ProyectoConGates } from '../proyecto-con-gates.ts';

const APS = join(homedir(), 'Work/vendor/Acceptance-Pipeline-Specification/bb.edn');

let proyecto: string;
let temporal: string;
let configurar: ProyectoConGates['configurar'];
let doctor: ProyectoConGates['doctor'];

beforeEach(() => {
	({ proyecto, temporal, configurar, doctor } = proyectoConGates());
});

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
});
