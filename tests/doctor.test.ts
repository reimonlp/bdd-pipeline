import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { TRAILER_ROTO } from '../src/doctor.ts';
import { TRAILER_INICIAL } from '../src/config.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from './apoyo.ts';

let proyecto: string;
let worktree: string;

function runDoctor(...args: string[]) {
	return runDoctorCon({}, ...args);
}

function runDoctorCon(extra: NodeJS.ProcessEnv, ...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'doctor', ...args], { cwd: proyecto, encoding: 'utf8', env: { ...env, ...extra } });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	proyecto = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(proyecto, undefined, 'v2');
	mkdirSync(join(proyecto, 'docs'), { recursive: true });
	mkdirSync(join(proyecto, 'docs/pipeline'), { recursive: true });
	writeFileSync(join(proyecto, 'docs/spec.md'), '# Spec\n');
	writeFileSync(join(proyecto, 'docs/pipeline/pendientes.txt'), '');
});

describe('bdd-pipeline doctor', () => {
	it('fails if bdd-pipeline.config.json is missing', () => {
		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline.config.json');
	});

	it('passes when config, git, paths, worktree and tools are healthy', () => {
		// Crear worktree real
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');

		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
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

		const r = runDoctor();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Configuración: OK');
		expect(r.stdout).toContain('Worktree vinculado');
		expect(r.stdout).toContain('TODO OK');
	});

	it('recognizes the quoted hook command that install writes', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
				branches: { integration: 'v2', worktree: 'wt/pipeline' },
				tools: {}
			})
		);
		mkdirSync(join(proyecto, '.claude'), { recursive: true });
		const hook = { type: 'command', command: '"$HOME/Work/bdd-pipeline/bdd-pipeline" hook' };
		writeFileSync(join(proyecto, '.claude/settings.json'), JSON.stringify({ hooks: { SubagentStop: [{ hooks: [hook] }] } }));

		const r = runDoctor();
		expect(r.stdout).toContain('hook SubagentStop conectado');
		expect(r.stdout).not.toContain('no configurado');
	});

	it('detects and flags missing worktree', () => {
		const wtInexistente = join(proyecto, 'wt-inexistente');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: wtInexistente,
					spec: 'docs/spec.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {}
			})
		);

		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('Worktree no vinculado');
		expect(r.stdout).toContain('git worktree add');
	});

	it('detects missing spec or pending file', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: worktree,
					spec: 'docs/spec-inexistente.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {}
			})
		);

		const r = runDoctor();
		expect(r.codigo).toBe(1);
		expect(r.stdout).toContain('Falta archivo de especificación');
	});

	it('checks tools and marks missing paths', () => {
		git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
		escribirConfig(
			join(proyecto, 'bdd-pipeline.config.json'),
			configEjemplo({
				paths: {
					mainCheckout: proyecto,
					worktree: worktree,
					spec: 'docs/spec.md',
					pending: 'docs/pipeline/pendientes.txt',
					tmp: 'tmp',
					agents: '.claude/agents'
				},
				tools: {
					mutatorInexistente: '/ruta/falsa/al/mutator'
				}
			})
		);

		const r = runDoctor();
		// Alertas en herramientas inexistentes
		expect(r.stdout).toContain('mutatorInexistente');
		expect(r.stdout).toContain('no existe');
	});

	describe('the whole report', () => {
		let bin: string;
		let ruta: string;

		/** A PATH with only git and the `extras`, which do nothing. */
		function soloCon(...extras: string[]): NodeJS.ProcessEnv {
			bin = directorioTemporal();
			symlinkSync(spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim(), join(bin, 'git'));
			for (const extra of extras) {
				writeFileSync(join(bin, extra), '#!/bin/sh\n');
				chmodSync(join(bin, extra), 0o755);
			}
			return { PATH: bin };
		}

		function configurar(tools: Record<string, string> = {}, steps: Record<string, unknown> = {}): void {
			const { gate } = configEjemplo() as { gate: { roles: Record<string, unknown> } };
			ruta = escribirConfig(
				join(proyecto, 'bdd-pipeline.config.json'),
				configEjemplo({
					paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
					branches: { integration: 'v2', worktree: 'wt/pipeline' },
					gate: { vars: {}, steps: { nada: { command: 'true' }, ...steps }, roles: Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: ['nada'] }])) }
				})
			);
			const config = JSON.parse(readFileSync(ruta, 'utf8'));
			config.tools = tools;
			escribirConfig(ruta, config);
		}

		const informe = (lineas: string[], resultado: string) =>
			`\n--- Diagnóstico bdd-pipeline doctor ---\n${lineas.join('\n')}\n---------------------------------------\nResultado: ${resultado}\n\n`;

		it('of a project with nothing wrong', () => {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
			writeFileSync(join(proyecto, 'aps.edn'), '');
			const herramienta = join(proyecto, 'herramienta');
			writeFileSync(herramienta, '');
			chmodSync(herramienta, 0o755);
			configurar({ apsBbEdn: join(proyecto, 'aps.edn'), datos: join(proyecto, 'bdd-pipeline.config.json'), herramienta });

			const r = runDoctorCon(soloCon('bb'));

			expect(r).toEqual({
				codigo: 0,
				stderr: '',
				stdout: informe(
					[
						`✓ Configuración: OK (${ruta})`,
						"✓ Git: rama de integración 'v2' presente",
						`✓ Worktree vinculado en ${worktree} (rama 'wt/pipeline')`,
						'✓ Archivo de especificación: docs/spec.md',
						'✓ Archivo de pendientes: docs/pipeline/pendientes.txt',
						'✓ Directorio de features: features',
						`✓ Herramienta 'apsBbEdn': archivo presente (${join(proyecto, 'aps.edn')})`,
						`✓ Herramienta 'datos': archivo presente (${ruta})`,
						`✓ Herramienta 'herramienta': ejecutable (${herramienta})`,
						'✓ Sistema: babashka (bb) disponible'
					],
					'TODO OK. El entorno está listo para el pipeline.'
				)
			});
		});

		it('of a project with everything wrong, in order and with what to do', () => {
			git(proyecto, 'branch', '-m', 'v2', 'otra');
			rmSync(join(proyecto, 'docs'), { recursive: true });
			rmSync(join(proyecto, 'features'), { recursive: true });
			writeFileSync(join(proyecto, 'sin-permiso'), '');
			mkdirSync(join(proyecto, '.claude'));
			writeFileSync(join(proyecto, '.claude/settings.json'), '{');
			configurar({ falta: '/no/existe', sinPermiso: join(proyecto, 'sin-permiso') }, { conBb: { command: 'bb algo' } });

			const r = runDoctorCon(soloCon());

			expect(r).toEqual({
				codigo: 1,
				stderr: '',
				stdout: informe(
					[
						`✓ Configuración: OK (${ruta})`,
						"✗ Git: rama de integración 'v2' no encontrada en el repositorio",
						`✗ Worktree no vinculado en ${worktree}`,
						'    Inicializalo con:',
						`        git worktree add ${worktree} -b wt/pipeline v2`,
						'✗ Falta archivo de especificación en docs/spec.md',
						'! Archivo de pendientes no encontrado en docs/pipeline/pendientes.txt',
						'! Directorio de features no existe: features',
						"! Herramienta 'falta' (/no/existe) no existe en /no/existe",
						"! Herramienta 'sinPermiso' existe pero no tiene permisos de ejecución (+x)",
						'✗ Sistema: falta Babashka (bb) en $PATH (requerido por gherkin-parser y mutación)',
						'! Claude Code: .claude/settings.json no es JSON válido'
					],
					'4 error(es) bloqueante(s), 5 advertencia(s).'
				)
			});
		});

		it('of a worktree on another branch and settings without the hook, which are only warnings', () => {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'otra');
			mkdirSync(join(proyecto, '.claude'));
			writeFileSync(join(proyecto, '.claude/settings.json'), JSON.stringify({ hooks: { SubagentStop: [{}, { hooks: [{}, { command: 'echo hook' }] }] } }));
			configurar();

			const r = runDoctorCon(soloCon());

			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain(`! Worktree en ${worktree} está en la rama 'otra' (configuración espera 'wt/pipeline')\n`);
			expect(r.stdout).toContain("! Claude Code: hook SubagentStop no configurado en .claude/settings.json\n    Corré 'bdd-pipeline install' para conectarlo.\n");
			expect(r.stdout).toContain('\nResultado: TODO OK (2 advertencia(s) no bloqueante(s)).\n\n');
		});

		it('of a folder that is not a git repository', () => {
			configurar();
			rmSync(join(proyecto, '.git'), { recursive: true });

			const r = runDoctorCon(soloCon());

			expect(r.codigo).toBe(1);
			expect(r.stdout).toContain('✗ Git: el directorio actual no es un repositorio Git\n✓ Archivo de especificación');
		});

		it('of a config that does not load: only the reason, on stderr', () => {
			ruta = join(proyecto, 'bdd-pipeline.config.json');
			writeFileSync(ruta, '{');
			const r = runDoctor();
			expect([r.codigo, r.stdout]).toEqual([1, '']);
			expect(r.stderr).toMatch(new RegExp(`^✗ Configuración inválida en ${ruta}: .+`));
			rmSync(ruta);
			expect(runDoctor().stderr).toMatch(/^✗ Configuración: .+/);
		});
	});

	describe('repair of the broken gate.trailer', () => {
		/** A healthy project whose config text is `JSON.stringify(config, null, indentacion)` with the given trailer. */
		function proyectoSano(trailer: string, indentacion: string | number = '\t'): { ruta: string; texto: string } {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
			const config = configEjemplo({
				paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
				branches: { integration: 'v2', worktree: 'wt/pipeline' },
				tools: {}
			});
			config.gate.trailer = trailer;
			const ruta = join(proyecto, 'bdd-pipeline.config.json');
			const texto = `${JSON.stringify(config, null, indentacion)}\n`;
			writeFileSync(ruta, texto);
			return { ruta, texto };
		}

		it('the broken value is the one with the doubled escape', () => {
			expect(TRAILER_ROTO).toBe('^Co-Authored-By: (Claude .+ <noreply@anthropic\\\\.com>|Google Gemini .+ <noreply@google\\\\.com>)$');
		});

		it('rewrites only the broken trailer value with the one init writes and warns to commit the file', () => {
			const { ruta, texto } = proyectoSano(TRAILER_ROTO, 2);
			const r = runDoctor();
			expect(r.stderr).toBe('');
			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain(`! gate.trailer roto en ${ruta}: lo corregí\n    Commiteá el archivo para que el cambio quede en el repo.\n`);
			expect(readFileSync(ruta, 'utf8')).toBe(texto.replace(JSON.stringify(TRAILER_ROTO), JSON.stringify(TRAILER_INICIAL)));
		});

		it('repairs the config named by BDD_PIPELINE_CONFIG and does not touch the one in the current directory', () => {
			const { ruta, texto } = proyectoSano(TRAILER_ROTO);
			const otro = join(proyecto, 'otro.config.json');
			writeFileSync(otro, texto);
			const r = runDoctorCon({ BDD_PIPELINE_CONFIG: otro });
			expect(r.stdout).toContain(`! gate.trailer roto en ${otro}: lo corregí`);
			expect(JSON.parse(readFileSync(otro, 'utf8')).gate.trailer).toBe(TRAILER_INICIAL);
			expect(readFileSync(ruta, 'utf8')).toBe(texto);
		});

		it('finds nothing broken on a second run', () => {
			const { ruta } = proyectoSano(TRAILER_ROTO);
			runDoctor();
			const reparado = readFileSync(ruta, 'utf8');
			const r = runDoctor();
			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain('gate.trailer');
			expect(readFileSync(ruta, 'utf8')).toBe(reparado);
		});

		it.each([
			['the fixed value', TRAILER_INICIAL],
			['an empty trailer', ''],
			['a custom regex', '^By [\\w-]+\\.$'],
			['an edited copy of the broken value', TRAILER_ROTO.replace('anthropic\\\\.com', 'anthropic\\.com')]
		])('leaves %s untouched and prints nothing about it', (_caso, trailer) => {
			const { ruta, texto } = proyectoSano(trailer);
			const r = runDoctor();
			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain('gate.trailer');
			expect(readFileSync(ruta, 'utf8')).toBe(texto);
		});

		it('fails with an error and leaves the file as it was when it cannot write it', () => {
			const { ruta, texto } = proyectoSano(TRAILER_ROTO);
			chmodSync(ruta, 0o444);
			const r = runDoctor();
			expect(r.codigo).toBe(1);
			expect(r.stdout).toContain(`✗ gate.trailer roto en ${ruta}: no pude corregirlo`);
			expect(r.stdout).not.toContain('lo corregí');
			expect(readFileSync(ruta, 'utf8')).toBe(texto);
		});

		it('does not repair a config that does not load', () => {
			const { ruta } = proyectoSano(TRAILER_ROTO);
			const config = JSON.parse(readFileSync(ruta, 'utf8'));
			delete config.models;
			const texto = JSON.stringify(config, null, '\t');
			writeFileSync(ruta, texto);
			const r = runDoctor();
			expect(r.codigo).toBe(1);
			expect(`${r.stdout}${r.stderr}`).not.toContain('gate.trailer');
			expect(readFileSync(ruta, 'utf8')).toBe(texto);
		});
	});
	describe('repair of a mutant left behind by a killed mutate', () => {
		it('restores the file from the copy, removes the record and warns', () => {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
			escribirConfig(
				join(proyecto, 'bdd-pipeline.config.json'),
				configEjemplo({
					paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
					branches: { integration: 'v2', worktree: 'wt/pipeline' },
					tools: {}
				})
			);
			const archivo = join(worktree, 'src/math.js');
			mkdirSync(join(worktree, 'src'), { recursive: true });
			mkdirSync(join(worktree, 'tmp'), { recursive: true });
			writeFileSync(archivo, 'return a - b;\n');
			writeFileSync(join(worktree, 'tmp/mutando.original'), 'return a + b;\n');
			const muerto = spawnSync('true').pid;
			writeFileSync(join(worktree, 'tmp/mutando.json'), JSON.stringify({ pid: muerto, archivo, copia: join(worktree, 'tmp/mutando.original') }));

			const r = runDoctor();

			expect(r.stdout).toContain(`! restauré ${archivo}, que quedó mutado por una corrida de mutate que murió (pid ${muerto})\n`);
			expect(readFileSync(archivo, 'utf8')).toBe('return a + b;\n');
			expect(existsSync(join(worktree, 'tmp/mutando.json'))).toBe(false);
			expect(existsSync(join(worktree, 'tmp/mutando.original'))).toBe(false);
		});
	});

	describe('a file that changed after the mutate run that mutated it died', () => {
		it('is left as it is, with a warning that says where the original is', () => {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
			escribirConfig(
				join(proyecto, 'bdd-pipeline.config.json'),
				configEjemplo({
					paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
					branches: { integration: 'v2', worktree: 'wt/pipeline' },
					tools: {}
				})
			);
			const archivo = join(worktree, 'src/math.js');
			const copia = join(worktree, 'tmp/mutando.original');
			mkdirSync(join(worktree, 'src'), { recursive: true });
			mkdirSync(join(worktree, 'tmp'), { recursive: true });
			writeFileSync(archivo, 'return a + b + c;\n');
			writeFileSync(copia, 'return a + b;\n');
			const muerto = spawnSync('true').pid;
			writeFileSync(join(worktree, 'tmp/mutando.json'), JSON.stringify({ pid: muerto, archivo, copia, cambios: [{ linea: 1, texto: 'return a - b;' }] }));

			const r = runDoctor();

			const conservado = join(worktree, 'tmp/mutando.conservado');
			expect(r.stdout).toContain(`! no restauré ${archivo}: cambió después de que murió la corrida que lo mutaba (pid ${muerto}); el original quedó en ${conservado}\n`);
			expect(readFileSync(archivo, 'utf8')).toBe('return a + b + c;\n');
			expect(readFileSync(conservado, 'utf8')).toBe('return a + b;\n');
			expect(existsSync(join(worktree, 'tmp/mutando.json'))).toBe(false);
		});
	});

	describe('pasos síncronos con la mutación del Gherkin en process', () => {
		const AVISO = '! Los steps parecen síncronos y la mutación del Gherkin usa "process"';
		const SINCRONO = "export const steps = [{ pattern: /^algo$/, run: () => {} }];\n";

		/** A healthy project whose steps module is `archivo` with `pasos`, plus the `otros` files. */
		function conPasos(pasos: string | undefined, acceptance: Record<string, unknown> = {}, otros: Record<string, string> = {}) {
			git(proyecto, 'worktree', 'add', worktree, '-b', 'wt/pipeline');
			const { mutationRunner: _, ...base } = configEjemplo().acceptance as Record<string, unknown>;
			const config = configEjemplo({
				paths: { mainCheckout: proyecto, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' },
				branches: { integration: 'v2', worktree: 'wt/pipeline' }
			});
			const modulo = (acceptance.stepsModule as string | undefined) ?? 'acceptance/steps/index.ts';
			config.acceptance = { ...base, stepsModule: modulo, ...acceptance };
			config.tools = {};
			escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), config);
			const archivos = { ...(pasos === undefined ? {} : { [modulo]: pasos }), ...otros };
			for (const [ruta, texto] of Object.entries(archivos)) {
				mkdirSync(join(proyecto, ruta, '..'), { recursive: true });
				writeFileSync(join(proyecto, ruta), texto);
			}
			return runDoctor();
		}

		it.each([
			['por defecto', {}],
			['explícito', { mutationRunner: 'process' }]
		])('avisa sin fallar con process %s, con la línea para el config y el punto 5 de la guía', (_nombre, acceptance) => {
			const r = conPasos(SINCRONO, acceptance);
			expect(r.codigo).toBe(0);
			expect(r.stdout).toContain(`${AVISO}\n    Agregá en "acceptance": "mutationRunner": "in-process"\n    Ver ${resolve('docs/tuning.md')}, punto 5\n`);
			expect(r.stdout).toMatch(/TODO OK \(\d+ advertencia/);
		});

		it('una palabra asíncrona en un comentario no cuenta', () => {
			expect(conPasos(`// no async here\n/**\n * await nothing\n */\n${SINCRONO}`).stdout).toContain(AVISO);
		});

		it.each([
			['async', 'export const a = async () => {};\n'],
			['Promise', 'export const a = (): Promise<void> => hacer();\n'],
			['.then(', 'export const a = () => hacer().then(seguir);\n']
		])('no avisa si un archivo de la carpeta de los pasos usa %s', (_nombre, texto) => {
			expect(conPasos(SINCRONO, {}, { 'acceptance/steps/sub/otro.ts': texto }).stdout).not.toContain(AVISO);
		});

		it('no avisa con in-process', () => {
			expect(conPasos(SINCRONO, { mutationRunner: 'in-process' }).stdout).not.toContain(AVISO);
		});

		it('no avisa con pasos en Python', () => {
			expect(conPasos('steps = []\n', { stepsModule: 'tests/acceptance/steps/__init__.py' }).stdout).not.toContain(AVISO);
		});

		it('no avisa si el módulo de pasos todavía no existe', () => {
			const r = conPasos(undefined);
			expect(r.codigo).toBe(0);
			expect(r.stdout).not.toContain(AVISO);
		});
	});
});
