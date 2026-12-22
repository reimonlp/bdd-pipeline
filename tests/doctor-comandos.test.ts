import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { proyectoConGates, VITEST, type ProyectoConGates } from './proyecto-con-gates.ts';

let proyecto: string;
let bin: string;
let configurar: ProyectoConGates['configurar'];
let doctor: ProyectoConGates['doctor'];

beforeEach(() => {
	({ proyecto, bin, configurar, doctor } = proyectoConGates());
});

/** A fake `docker` that prints `texto` on stderr and exits with `codigo`. */
function dockerFalso(codigo: number, texto = ''): void {
	writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho '${texto}' >&2\nexit ${codigo}\n`);
	chmodSync(join(bin, 'docker'), 0o755);
}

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

	it('--smoke only knows TypeScript steps', () => {
		configurar({}, { stepsModule: 'tests/steps/__init__.py' });
		const r = doctor('--smoke');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('✗ Humo: --smoke solo sabe probar proyectos con pasos en TypeScript');
	});
});
