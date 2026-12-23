import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comandoDeSalto, evaluarSalto, type ReglaDeSalto } from '../src/salto.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/una.md';
const SALTEABLES = { cleaner: { untouched: ['src/lib/core/'] }, core: { emptySurface: true } };

let raiz: string;
let repo: string;
let config: string;

/** The example config with the skip rules (`null`: without the key) and one fake step per role, so no real tool runs. */
function configurar(skippable: unknown = SALTEABLES): void {
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
	const propio = { steps: ['propio'] };
	config = escribirConfig(
		join(raiz, 'bdd-pipeline.config.json'),
		configEjemplo({
			roles: skippable === null ? ejemplo.roles : { ...ejemplo.roles, skippable },
			gate: { ...gate, steps: { ...gate.steps, propio: { command: 'npm run propio --silent' } }, roles: { ...gate.roles, cleaner: propio, core: propio, qa: propio } }
		})
	);
}

function correr(comando: string, ...args: string[]) {
	const r = spawnSync(process.execPath, [CLI, comando, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config } });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

const saltear = (...args: string[]) => correr('skip', ...args);
const mensaje = () => git(repo, 'log', '-1', '--format=%B');
const cabeza = () => git(repo, 'rev-parse', 'HEAD');

function commit(archivo: string, texto: string, rol = 'ui'): void {
	mkdirSync(join(repo, archivo, '..'), { recursive: true });
	writeFileSync(join(repo, archivo), texto);
	git(repo, 'add', '-A');
	git(repo, 'commit', '-q', '-m', `un cambio\n\nBy ${rol}.\n\n${FIRMA}`);
}

/** The package of the feature, with the `## core` section the test needs. */
function paquete(puedeEditar: string): void {
	commit(PAQUETE, `# una\n\n## core\n\n- **Puede editar**: ${puedeEditar}\n`, 'gherkin-writer');
	writeFileSync(join(repo, 'tmp/paquete-actual'), `${PAQUETE}\n`);
}

beforeEach(() => {
	raiz = directorioTemporal();
	repo = join(raiz, 'repo');
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(repo);
	repoNuevo(repo);
	git(repo, 'checkout', '-q', '-b', 'wt');
	writeFileSync(join(raiz, 'bin/npm'), `#!/bin/bash\necho "npm $*" >> "${raiz}/llamadas"\n[ ! -f "${raiz}/falla" ]\n`);
	chmodSync(join(raiz, 'bin/npm'), 0o755);
	configurar();
});

describe('skip: a role whose watched paths the feature did not touch', () => {
	it.each([['--help', 0], ['--dry-run', 1], ['qa', 1]])('with %s after the role it leaves no commit and runs no gate', (arg, codigo) => {
		commit('src/lib/ui/Fila.svelte', 'x');
		const antes = cabeza();
		for (const comando of ['skip', 'gate']) expect(correr(comando, 'cleaner', arg).codigo).toBe(codigo);
		expect(cabeza()).toBe(antes);
		expect(existsSync(join(raiz, 'llamadas'))).toBe(false);
	});

	it('leaves an empty commit signed by the role, with the reason, and its gate passes on it', () => {
		commit('src/lib/ui/Fila.svelte', 'x');
		const antes = cabeza();
		const r = saltear('cleaner');
		expect(r.salida).toContain('GATE cleaner: OK');
		expect(r.codigo).toBe(0);
		expect(mensaje()).toBe('Saltear cleaner: la feature no tocó src/lib/core/\n\nBy cleaner.\n\nSkipped-By: bdd-pipeline');
		expect(git(repo, 'rev-parse', 'HEAD~1')).toBe(antes);
		expect(git(repo, 'diff', '--name-only', 'HEAD~1', 'HEAD')).toBe('');
		expect(correr('gate', 'cleaner').codigo).toBe(0);
	});

	it('refuses, without a commit, when the feature touched one of them', () => {
		commit('src/lib/core/regla.ts', 'x');
		const antes = cabeza();
		const r = saltear('cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR cleaner: NO — la feature tocó src/lib/core/regla.ts');
		expect(cabeza()).toBe(antes);
	});

	it('refuses and undoes its commit when the gate of the role fails', () => {
		commit('src/lib/ui/Fila.svelte', 'x');
		const antes = cabeza();
		writeFileSync(join(raiz, 'falla'), '');
		const r = saltear('cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE cleaner: FALLA en propio');
		expect(r.salida).toContain('SALTEAR cleaner: NO — su gate no pasa: lanzar el rol');
		expect(cabeza()).toBe(antes);
	});
});

describe('skip: a role whose package section lists no files', () => {
	it('merges the integration branch, as the role would, and leaves the empty commit', () => {
		paquete('nada.');
		git(repo, 'checkout', '-q', 'v2');
		commit('docs/otra.md', 'x', 'spec-writer');
		const integracion = cabeza();
		git(repo, 'checkout', '-q', 'wt');
		const r = saltear('core');
		expect(r.salida).toContain('GATE core: OK');
		expect(r.codigo).toBe(0);
		expect(mensaje()).toBe('Saltear core: su sección del paquete no lista archivos\n\nBy core.\n\nSkipped-By: bdd-pipeline');
		expect(git(repo, 'merge-base', '--is-ancestor', integracion, 'HEAD')).toBe('');
	});

	it('refuses when the section lists a file', () => {
		paquete('`src/lib/core/regla.ts`.');
		const antes = cabeza();
		const r = saltear('core');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR core: NO — su sección del paquete lista archivos');
		expect(cabeza()).toBe(antes);
	});

	it('refuses when the package has no section for the role', () => {
		commit(PAQUETE, '# una\n', 'gherkin-writer');
		writeFileSync(join(repo, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const r = saltear('core');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR core: NO — el paquete no tiene la línea **Puede editar** de core');
	});
});

describe('skip: what it never does', () => {
	it('refuses a role without a rule in the config', () => {
		const antes = cabeza();
		const r = saltear('qa');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR qa: NO — roles.skippable no tiene una regla para qa');
		expect(cabeza()).toBe(antes);
	});

	it('refuses every role when the config has no skip rules', () => {
		configurar(null);
		commit('src/lib/ui/Fila.svelte', 'x');
		expect(saltear('cleaner').codigo).toBe(1);
	});

	it('refuses with uncommitted changes', () => {
		writeFileSync(join(repo, 'suelto.txt'), 'x');
		const antes = cabeza();
		const r = saltear('cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR cleaner: NO — hay cambios sin commitear');
		expect(cabeza()).toBe(antes);
	});
});

describe('gate: a commit that says it was skipped', () => {
	const salteado = 'Saltear cleaner: a mano\n\nBy cleaner.\n\nSkipped-By: bdd-pipeline';

	it('fails when it carries changes', () => {
		writeFileSync(join(repo, 'cambio.txt'), 'x');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', salteado);
		const r = correr('gate', 'cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE cleaner: FALLA — el commit dice Skipped-By pero trae cambios');
	});

	it('fails when the skip rule of the role does not hold', () => {
		commit('src/lib/core/regla.ts', 'x');
		git(repo, 'commit', '-q', '--allow-empty', '-m', salteado);
		const r = correr('gate', 'cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE cleaner: FALLA — el commit dice Skipped-By pero el rol no se puede saltear: la feature tocó src/lib/core/regla.ts');
	});

	it('still asks an ordinary commit for its trailer', () => {
		writeFileSync(join(repo, 'cambio.txt'), 'x');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', 'un cambio\n\nBy cleaner.');
		const r = correr('gate', 'cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('no tiene el trailer Co-Authored-By');
	});
});

describe('evaluarSalto: whether a role can be skipped, and why', () => {
	const evaluar = (regla: ReglaDeSalto | undefined, { paquete, cambiados = [], lineas }: { paquete?: string; cambiados?: string[]; lineas?: number } = {}) =>
		evaluarSalto({ roles: { skippable: { cleaner: regla } } } as unknown as Parameters<typeof evaluarSalto>[0], 'cleaner', paquete, cambiados, lineas);
	const conSuperficie = (texto: string) => `# una\n\n## core\n\n**Puede editar**: \`src/\`\n\n## cleaner\n\n**Puede editar**: ${texto}\n`;
	const no = (motivo: string) => ({ saltear: false, motivo });

	it('without a rule, or with one that says nothing, no', () => {
		expect(evaluar(undefined)).toEqual(no('roles.skippable no tiene una regla para cleaner'));
		expect(evaluarSalto({ roles: {} } as unknown as Parameters<typeof evaluarSalto>[0], 'qa', undefined, [])).toEqual(no('roles.skippable no tiene una regla para qa'));
		for (const vacia of [{}, { emptySurface: false }, { whenStepsPass: [] }]) expect(evaluar(vacia)).toEqual(no('la regla de cleaner en roles.skippable está vacía'));
	});

	it('emptySurface: only when its section says that it edits nothing', () => {
		const regla = { emptySurface: true };
		const sinLinea = no('el paquete no tiene la línea **Puede editar** de cleaner');
		expect(evaluar(regla)).toEqual(sinLinea);
		expect(evaluar(regla, { paquete: '# una\n' })).toEqual(sinLinea);
		expect(evaluar(regla, { paquete: conSuperficie('`src/a.ts` y `src/b.ts`') })).toEqual(no('su sección del paquete lista archivos (src/a.ts, src/b.ts)'));
		expect(evaluar(regla, { paquete: conSuperficie('nada') })).toEqual({ saltear: true, motivo: 'su sección del paquete no lista archivos' });
	});

	it('untouched: names the files that start with one of the paths', () => {
		const regla = { untouched: ['src/core/', 'package.json'] };
		expect(evaluar(regla, { cambiados: ['src/ui/a.ts', 'src/core/b.ts', 'package.json', 'otro/src/core/c.ts'] })).toEqual(no('la feature tocó src/core/b.ts, package.json'));
		expect(evaluar(regla, { cambiados: ['src/ui/a.ts', 'otro/src/core/c.ts'] })).toEqual({ saltear: true, motivo: 'la feature no tocó src/core/, package.json' });
		expect(evaluar({ untouched: [] }, { cambiados: ['src/ui/a.ts'] })).toEqual({ saltear: true, motivo: 'la feature no tocó ' });
	});

	it('maxChangedLines: up to that number, 0 included', () => {
		expect(evaluar({ maxChangedLines: 5 }, { lineas: 6 })).toEqual(no('la feature cambió 6 líneas (máximo 5)'));
		expect(evaluar({ maxChangedLines: 5 }, { lineas: 5 })).toEqual({ saltear: true, motivo: 'la feature cambió 5 líneas (máximo 5)' });
		expect(evaluar({ maxChangedLines: 0 })).toEqual({ saltear: true, motivo: 'la feature cambió 0 líneas (máximo 0)' });
		expect(evaluar({ maxChangedLines: 0 }, { lineas: 1 })).toEqual(no('la feature cambió 1 líneas (máximo 0)'));
	});

	it('whenStepsPass: yes, with the steps that have to pass', () => {
		expect(evaluar({ whenStepsPass: ['dryer', 'check'] })).toEqual({ saltear: true, motivo: 'pasan dryer, check', pasosRequeridos: ['dryer', 'check'] });
	});

	it('with several conditions they all have to hold: the reason joins them, or is the first that fails', () => {
		const regla = { whenStepsPass: ['dryer'], maxChangedLines: 5, untouched: ['src/core/'], emptySurface: true };
		const bien = { paquete: conSuperficie('nada'), cambiados: ['src/ui/a.ts'], lineas: 2 };
		expect(evaluar(regla, bien)).toEqual({
			saltear: true,
			motivo: 'su sección del paquete no lista archivos y la feature no tocó src/core/ y la feature cambió 2 líneas (máximo 5) y pasan dryer',
			pasosRequeridos: ['dryer']
		});
		const mal = { paquete: conSuperficie('`x`'), cambiados: ['src/core/a.ts'], lineas: 9 };
		expect(evaluar(regla, mal)).toEqual(no('su sección del paquete lista archivos (x)'));
		expect(evaluar(regla, { ...mal, paquete: bien.paquete })).toEqual(no('la feature tocó src/core/a.ts'));
		expect(evaluar(regla, { ...bien, lineas: 9 })).toEqual(no('la feature cambió 9 líneas (máximo 5)'));
	});
});

describe('the command that skips a role', () => {
	const con = (commands: Record<string, string>) => ({ commands }) as unknown as Parameters<typeof comandoDeSalto>[0];

	it('is the one the config names', () => {
		expect(comandoDeSalto(con({ gate: 'x gate', skip: 'mi-skip' }))).toBe('mi-skip');
	});

	it('without one, is the launcher of the gate command with skip', () => {
		expect(comandoDeSalto(con({ gate: '~/Work/bdd-pipeline/bdd-pipeline gate' }))).toBe('~/Work/bdd-pipeline/bdd-pipeline skip');
	});

	it('without one and with a gate that is not the launcher, is the bare launcher', () => {
		expect(comandoDeSalto(con({ gate: 'node scripts/gate.ts' }))).toBe('bdd-pipeline skip');
	});
});

describe('skip: maxChangedLines and whenStepsPass', () => {
	it('skips when changed lines are within maxChangedLines', () => {
		configurar({ cleaner: { maxChangedLines: 5 } });
		commit('src/lib/core/regla.ts', 'a\nb\nc\n');
		const r = saltear('cleaner');
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('GATE cleaner: OK');
		expect(mensaje()).toContain('la feature cambió 3 líneas (máximo 5)');
	});

	it('refuses when changed lines exceed maxChangedLines', () => {
		configurar({ cleaner: { maxChangedLines: 2 } });
		commit('src/lib/core/regla.ts', 'a\nb\nc\n');
		const antes = cabeza();
		const r = saltear('cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('SALTEAR cleaner: NO — la feature cambió 3 líneas (máximo 2)');
		expect(cabeza()).toBe(antes);
	});

	it('gate rejects a manual Skipped-By commit when changed lines exceed maxChangedLines', () => {
		configurar({ cleaner: { maxChangedLines: 2 } });
		commit('src/lib/core/regla.ts', 'a\nb\nc\n');
		git(repo, 'commit', '-q', '--allow-empty', '-m', 'Saltear cleaner: a mano\n\nBy cleaner.\n\nSkipped-By: bdd-pipeline');
		const r = correr('gate', 'cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('la feature cambió 3 líneas (máximo 2)');
	});

	it('skips when whenStepsPass steps pass, running steps not already in the role gate', () => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		config = escribirConfig(
			join(raiz, 'bdd-pipeline.config.json'),
			configEjemplo({
				roles: { ...ejemplo.roles, skippable: { cleaner: { whenStepsPass: ['extra'] } } },
				gate: {
					...gate,
					steps: { ...gate.steps, propio: { command: 'npm run propio --silent' }, extra: { command: 'npm run extra --silent' } },
					roles: { ...gate.roles, cleaner: { steps: ['propio'] } }
				}
			})
		);
		commit('src/lib/core/regla.ts', 'x\n');
		const r = saltear('cleaner');
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('GATE cleaner: OK');
		expect(mensaje()).toContain('pasan extra');
	});

	it('refuses and undoes its commit when a whenStepsPass step fails', () => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		config = escribirConfig(
			join(raiz, 'bdd-pipeline.config.json'),
			configEjemplo({
				roles: { ...ejemplo.roles, skippable: { cleaner: { whenStepsPass: ['extra'] } } },
				gate: {
					...gate,
					steps: { ...gate.steps, propio: { command: 'npm run propio --silent' }, extra: { command: 'false' } },
					roles: { ...gate.roles, cleaner: { steps: ['propio'] } }
				}
			})
		);
		commit('src/lib/core/regla.ts', 'x\n');
		const antes = cabeza();
		const r = saltear('cleaner');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE cleaner: FALLA en extra');
		expect(cabeza()).toBe(antes);
	});

	it('rejects invalid maxChangedLines or unknown whenStepsPass step in config', () => {
		configurar({ cleaner: { maxChangedLines: -1 } });
		expect(saltear('cleaner').salida).toContain('maxChangedLines');
		configurar({ cleaner: { whenStepsPass: ['inexistente'] } });
		expect(saltear('cleaner').salida).toContain('whenStepsPass');
	});
});

