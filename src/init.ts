// bdd-pipeline init — scaffolds a new consumer project with bdd-pipeline.config.json,
// pipeline package templates, pending lists, and specs. Run it from the project root.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { quejaDe } from './argumentos.ts';
import { TRAILER_INICIAL } from './config.ts';
import { main as installMain, PLANTILLAS } from './install.ts';

export type Preset = 'ts' | 'flutter' | 'python' | 'blood';

/** What a preset sets: the acceptance paths and commands, the test commands and where the code and the hardening tests go. */
interface ValoresDePreset {
	acceptance: { generatedDir: string; generatedSuffix: string; stepsModule: string; runCommand: string[]; equivalenceModule: string };
	/** What `mutate` runs: it stops each run at the first failure only when it sees the runner, and `npm test` hides it. */
	testCommand: string;
	/** The whole suite, the gate's test step: the roles check it, not mutate's runner. */
	unitCommand: string;
	acceptanceCommand: string;
	/** The folder of `src/core`, `src/ui`… */
	raiz: string;
	hardeningDir: string;
}

const PRESETS: Record<Preset, ValoresDePreset> = {
	ts: {
		acceptance: {
			generatedDir: 'acceptance/generated',
			generatedSuffix: '.acceptance.test.ts',
			stepsModule: 'acceptance/steps/index.ts',
			// The local bin, not npx: npx adds about 0.2 s to every run, and mutate runs the tests once per mutant.
			runCommand: ['./node_modules/.bin/vitest', 'run', '--project', 'acceptance'],
			equivalenceModule: 'acceptance/equivalence.ts'
		},
		testCommand: './node_modules/.bin/vitest run',
		unitCommand: 'npm test',
		acceptanceCommand: './node_modules/.bin/vitest run --project acceptance',
		raiz: 'src',
		hardeningDir: 'tests/hardening'
	},
	flutter: {
		acceptance: {
			generatedDir: 'test/acceptance/generated',
			generatedSuffix: '_acceptance_test.dart',
			stepsModule: 'test/acceptance/steps/index.dart',
			runCommand: ['flutter', 'test', 'test/acceptance'],
			equivalenceModule: 'test/acceptance/equivalence.dart'
		},
		testCommand: 'flutter test',
		unitCommand: 'flutter test',
		acceptanceCommand: 'flutter test test/acceptance',
		raiz: 'lib',
		hardeningDir: 'test/hardening'
	},
	python: {
		acceptance: {
			generatedDir: 'tests/acceptance/generated',
			generatedSuffix: '_acceptance_test.py',
			stepsModule: 'tests/acceptance/steps/__init__.py',
			// The mutation runner adds the feature's test file; pytest would add it to a directory written here.
			runCommand: ['pytest'],
			equivalenceModule: 'tests/acceptance/equivalence.py'
		},
		testCommand: 'pytest',
		unitCommand: 'pytest',
		acceptanceCommand: 'pytest tests/acceptance',
		raiz: 'src',
		hardeningDir: 'tests/hardening'
	},
	blood: {
		acceptance: {
			generatedDir: 'tests/acceptance/generated',
			// Blood finds tests only in `*_tests.blood`, and a test file stays out of `blood build`.
			generatedSuffix: '_acceptance_tests.blood',
			stepsModule: 'tests/acceptance/steps_tests.blood',
			// As for pytest: the mutation runner adds the feature's file, and a directory here would run them all.
			runCommand: ['blood', 'test'],
			equivalenceModule: 'tests/acceptance/equivalence_tests.blood'
		},
		testCommand: 'blood test',
		unitCommand: 'blood test',
		acceptanceCommand: 'blood test tests/acceptance',
		raiz: 'src',
		hardeningDir: 'tests/hardening'
	}
};

const PLANTILLA_PAQUETE = `# <feature>

## Specs

## Decisions

## Artifacts

### Traceability (@s ↔ test)

## core
Allowed edits:

## acceptance
Allowed edits:

## ui
Allowed edits:

## Log

- L1 (<date>): the user's original request, verbatim.
`;

const SPEC_INICIAL = `# Project Specification

## Summary

## Domain Rules
`;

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

function detectarRamaIntegracion(cwd: string): string {
	try {
		const r = spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' });
		if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
	} catch {
		// Ignorar si no hay git instalado o no es un repo git.
	}
	return 'main';
}

export function detectarPreset(cwd: string): Preset {
	if (existsSync(join(cwd, 'pubspec.yaml'))) return 'flutter';
	// A requirements.txt can sit in any project for its scripts; a Blood manifest only in a Blood one.
	if (existsSync(join(cwd, 'package.blood')) || existsSync(join(cwd, 'workspace.blood'))) return 'blood';
	if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'setup.py')) || existsSync(join(cwd, 'requirements.txt'))) return 'python';
	return 'ts';
}

export function configInicial(cwd: string, opciones: { integration?: string; worktree?: string; preset?: Preset } = {}) {
	const nombre = basename(cwd);
	const integration = opciones.integration || detectarRamaIntegracion(cwd);
	const worktree = opciones.worktree || `../${nombre}-pipeline`;
	const preset = opciones.preset || detectarPreset(cwd);

	const { acceptance, testCommand, unitCommand, acceptanceCommand, raiz, hardeningDir } = PRESETS[preset];
	const { generatedDir, generatedSuffix, stepsModule, runCommand, equivalenceModule } = acceptance;
	const generateCommand = ['bdd-pipeline', 'generate'];
	const acceptanceConfig = { featuresDir: 'features', generatedDir, generatedSuffix, stepsModule, generateCommand, runCommand, equivalenceModule, mutationWorkDir: 'tmp/acceptance-mutation' };
	const gateVars = { testCommand };
	const gateSteps = { test: { command: unitCommand } };
	const agentVars = { coreDir: `${raiz}/core`, uiDir: `${raiz}/ui`, routesDir: `${raiz}/routes`, adaptersDir: `${raiz}/adapters` };

	return {
		paths: {
			mainCheckout: '.',
			worktree,
			tmp: 'tmp',
			spec: 'docs/spec.md',
			pending: 'docs/pipeline/pendientes.txt',
			agents: '.claude/agents'
		},
		branches: {
			integration,
			worktree: 'wt/pipeline'
		},
		roles: {
			specification: ['analyst', 'spec-writer', 'gherkin-writer'],
			implementation: ['core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'],
			withSurface: ['core', 'acceptance', 'ui'],
			fixedSurfaces: {
				analyst: [],
				'spec-writer': ['docs/spec.md'],
				'gherkin-writer': ['features/', 'qa/', 'docs/pipeline/pendientes.txt']
			},
			mergesIntegration: 'core',
			handoff: {
				acceptance: ['core'],
				ui: ['core'],
				hardener: ['acceptance']
			}
		},
		tools: {
			mutator: '~/Work/vendor/mutator/mutator',
			crapper: '~/Work/vendor/crapper/crapper',
			dryer: '~/Work/vendor/dryer/dryer',
			apsBbEdn: '~/Work/vendor/Acceptance-Pipeline-Specification/bb.edn'
		},
		// in-process loads the TypeScript steps module once per worker instead of starting the runner for every mutant.
		acceptance: preset === 'ts' ? { ...acceptanceConfig, mutationRunner: 'in-process' as const } : acceptanceConfig,
		gate: {
			manifests: ['features'],
			toolOwned: [],
			trailer: TRAILER_INICIAL,
			failureLines: 60,
			vars: gateVars,
			steps: gateSteps,
			roles: {
				analyst: { checks: ['log'], steps: [] },
				'spec-writer': { checks: ['log', 'specsQuoted'], steps: [] },
				'gherkin-writer': { checks: ['log', 'specsQuoted', 'gherkinComplete', 'traceability'], steps: [] },
				core: { steps: ['test'] },
				acceptance: { steps: ['test'] },
				ui: { steps: ['test'] },
				cleaner: { steps: ['test'] },
				architect: { steps: ['test'] },
				hardener: { steps: ['test'] },
				qa: { steps: ['test'] }
			}
		},
		models: {
			default: 'claude-opus-5-6',
			escalated: 'opus',
			claudeNames: {
				opus: 'Opus 5.6',
				sonnet: 'Sonnet 5.6',
				haiku: 'Haiku 5.5',
				'opus-5-6': 'Opus 5.6',
				'sonnet-5-6': 'Sonnet 5.6',
				'haiku-5-5': 'Haiku 5.5'
			},
			geminiNames: {}
		},
		commands: {
			gate: 'bdd-pipeline gate',
			hookGate: 'bdd-pipeline gate',
			follow: 'bdd-pipeline follow',
			acceptanceMutate: 'bdd-pipeline acceptance-mutate'
		},
		prompts: {
			learnings: '(Aprendizajes del rol: agregá al final del prompt lo que corresponda.)',
			closing: 'cierre y sincronización'
		},
		follow: {
			suiteLogs: {}
		},
		hook: {
			maxBlocks: 3,
			timeout: 1800,
			statusMessage: 'Corriendo el gate del rol...',
			replaces: []
		},
		agents: {
			overlayDir: 'bdd-pipeline/agents',
			roles: {
				// Claude only, sized to the role: Opus where the role decides (questions, examples, rules, design), Sonnet where the work is already specified; the most effort on the questions, the least on the clean-up.
				analyst: { model: 'claude-opus-5-6', effort: 'xhigh' },
				'spec-writer': { model: 'claude-sonnet-5-6', effort: 'high' },
				'gherkin-writer': { model: 'claude-opus-5-6', effort: 'high' },
				core: { model: 'claude-opus-5-6', effort: 'high' },
				acceptance: { model: 'claude-sonnet-5-6', effort: 'high' },
				ui: { model: 'claude-opus-5-6', effort: 'high' },
				cleaner: { model: 'claude-sonnet-5-6', effort: 'medium' },
				architect: { model: 'claude-sonnet-5-6', effort: 'high' },
				hardener: { model: 'claude-sonnet-5-6', effort: 'high' },
				qa: { model: 'claude-sonnet-5-6', effort: 'high' }
			},
			vars: {
				...agentVars,
				// The roles check the whole suite, not mutate's runner.
				unitCommand: gateSteps.test.command,
				acceptanceCommand,
				acceptanceMutateCommand: 'bdd-pipeline acceptance-mutate',
				frameworks: 'los frameworks de UI y de persistencia',
				hardeningDir
			}
		}
	};
}

const NOMBRE = /\{\{\s*([\w.:-]+)\s*\}\}/g;

/**
 * What a role's template asks of its overlay: each {{x}} or {{vars.x}} that is not a
 * config value (no dot left) nor an agents.vars entry, once, in order of appearance.
 */
export function slotsDelRol(plantilla: string, vars: Record<string, string>): string[] {
	const nombres = [...plantilla.matchAll(NOMBRE)].map((m) => m[1].replace(/^vars\./, ''));
	return [...new Set(nombres.filter((n) => !n.includes('.') && !Object.hasOwn(vars, n)))];
}

/** An overlay per role whose template has project slots, each value PENDIENTE; an existing overlay stays. */
function escribirOverlays(cwd: string, config: ReturnType<typeof configInicial>): void {
	const dir = join(cwd, config.agents.overlayDir);
	for (const rol of [...config.roles.specification, ...config.roles.implementation]) {
		const ruta = join(dir, `${rol}.md`);
		const plantilla = join(PLANTILLAS, `${rol}.md`);
		if (existsSync(ruta) || !existsSync(plantilla)) continue;
		const slots = slotsDelRol(readFileSync(plantilla, 'utf8'), config.agents.vars);
		if (slots.length === 0) continue;
		mkdirSync(dir, { recursive: true });
		writeFileSync(ruta, slots.map((s) => `<!-- slot: ${s} -->\nPENDIENTE: ${s}\n`).join(''));
		console.log(`escrito ${relative(cwd, ruta)}`);
	}
}

interface OpcionesDeInit {
	force: boolean;
	install: boolean;
	integration?: string;
	worktree?: string;
	preset?: Preset;
}

function presetPedido(valor: string): Preset {
	if (!Object.hasOwn(PRESETS, valor)) {
		throw new Error(`bdd-pipeline init: preset desconocido '${valor}'. Opciones válidas: ${Object.keys(PRESETS).join(', ')}`);
	}
	return valor as Preset;
}

/** The options followed by a value; given last, without it, they are unknown. */
const CON_VALOR = new Map<string, (opciones: OpcionesDeInit, valor: string) => void>([
	['--integration', (opciones, valor) => void (opciones.integration = valor)],
	['--worktree', (opciones, valor) => void (opciones.worktree = valor)],
	['--preset', (opciones, valor) => void (opciones.preset = presetPedido(valor))]
]);

function leerOpciones(args: string[]): OpcionesDeInit {
	const opciones: OpcionesDeInit = { force: false, install: false };
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		const tomar = CON_VALOR.get(arg);
		if (tomar && i + 1 < args.length) tomar(opciones, args[++i]);
		else if (arg === '--force' || arg === '-f') opciones.force = true;
		else if (arg === '--install') opciones.install = true;
		else throw new Error(`bdd-pipeline init: ${quejaDe(arg)}`);
	}
	return opciones;
}

/** Writes a file of the scaffold and says so; one that is already there stays, unless `force`. */
function escribirInicial(cwd: string, ruta: string, texto: string, force: boolean): void {
	const destino = join(cwd, ruta);
	if (existsSync(destino) && !force) return;
	mkdirSync(dirname(destino), { recursive: true });
	writeFileSync(destino, texto);
	console.log(`escrito ${ruta}`);
}

/** A directory git keeps although it is empty. */
function crearDirectorio(ruta: string): void {
	if (existsSync(ruta)) return;
	mkdirSync(ruta, { recursive: true });
	writeFileSync(join(ruta, '.gitkeep'), '');
}

/** Adds tmp/ to the project's .gitignore, when it has one that does not ignore it yet. */
function ignorarTmp(cwd: string): void {
	const ruta = join(cwd, '.gitignore');
	if (!existsSync(ruta)) return;
	const contenido = readFileSync(ruta, 'utf8');
	if (/(^|\n)tmp\/?(\n|$)/.test(contenido)) return;
	writeFileSync(ruta, `${contenido.endsWith('\n') ? contenido : `${contenido}\n`}tmp/\n`);
	console.log('actualizado .gitignore (agregado tmp/)');
}

export function main(args: string[]): number {
	const cwd = process.cwd();
	const { force, install, ...elegidas } = leerOpciones(args);
	const configPath = join(cwd, 'bdd-pipeline.config.json');
	if (existsSync(configPath) && !force) {
		throw new Error(`bdd-pipeline init: ${configPath} ya existe. Usá --force para sobreescribirlo.`);
	}

	const config = configInicial(cwd, elegidas);
	writeFileSync(configPath, `${JSON.stringify(config, null, '\t')}\n`);
	console.log(`escrito bdd-pipeline.config.json (preset: ${elegidas.preset || detectarPreset(cwd)})`);

	for (const dir of ['docs/pipeline/paquetes', 'features']) crearDirectorio(join(cwd, dir));
	escribirInicial(cwd, 'docs/pipeline/paquete.plantilla.md', PLANTILLA_PAQUETE, force);
	escribirInicial(cwd, 'docs/pipeline/pendientes.txt', '', force);
	// The project's own spec is never overwritten.
	escribirInicial(cwd, 'docs/spec.md', SPEC_INICIAL, false);
	escribirInicial(cwd, 'docs/pipeline/CHECKPOINTS.md', CHECKPOINTS, force);
	escribirOverlays(cwd, config);
	ignorarTmp(cwd);

	if (install) {
		console.log('\ninstalando agentes y configurando hook...');
		installMain();
	}

	// The settings that depend on the project's paths and tools: named here so they are not forgotten.
	console.log(`\najustes por proyecto que init no puede adivinar: ${fileURLToPath(new URL('../docs/tuning.md', import.meta.url))}`);
	return 0;
}
