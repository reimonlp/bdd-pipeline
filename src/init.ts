// bdd-pipeline init — scaffolds a new consumer project with bdd-pipeline.config.json,
// pipeline package templates, pending lists, and specs. Run it from the project root.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { main as installMain } from './install.ts';

export type Preset = 'ts' | 'flutter' | 'python';

const PLANTILLA_PAQUETE = `# <feature>

## Specs

## Decisiones

## Artefactos

### Trazabilidad (@s ↔ test)

## core
Puede editar:

## acceptance
Puede editar:

## ui
Puede editar:
`;

const SPEC_INICIAL = `# Especificación del Proyecto

## Resumen

## Reglas de Dominio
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
	if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'setup.py')) || existsSync(join(cwd, 'requirements.txt'))) return 'python';
	return 'ts';
}

export function configInicial(cwd: string, opciones: { integration?: string; worktree?: string; preset?: Preset } = {}) {
	const nombre = basename(cwd);
	const integration = opciones.integration || detectarRamaIntegracion(cwd);
	const worktree = opciones.worktree || `../${nombre}-pipeline`;
	const preset = opciones.preset || detectarPreset(cwd);

	// Configuración de comandos y rutas según preset
	let acceptanceConfig = {
		featuresDir: 'features',
		generatedDir: 'acceptance/generated',
		generatedSuffix: '.acceptance.test.ts',
		stepsModule: 'acceptance/steps/index.ts',
		generateCommand: ['bdd-pipeline', 'generate'],
		runCommand: ['npx', 'vitest', 'run', '--project', 'acceptance'],
		equivalenceModule: 'acceptance/equivalence.ts',
		mutationWorkDir: 'tmp/acceptance-mutation'
	};

	let gateVars = {
		testCommand: 'npm test'
	};

	let gateSteps = {
		test: {
			command: 'npm test'
		}
	};

	let agentVars = {
		coreDir: 'src/core',
		uiDir: 'src/ui',
		routesDir: 'src/routes',
		adaptersDir: 'src/adapters'
	};

	if (preset === 'flutter') {
		acceptanceConfig = {
			featuresDir: 'features',
			generatedDir: 'test/acceptance/generated',
			generatedSuffix: '_acceptance_test.dart',
			stepsModule: 'test/acceptance/steps/index.dart',
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['flutter', 'test', 'test/acceptance'],
			equivalenceModule: 'test/acceptance/equivalence.dart',
			mutationWorkDir: 'tmp/acceptance-mutation'
		};
		gateVars = {
			testCommand: 'flutter test'
		};
		gateSteps = {
			test: {
				command: 'flutter test'
			}
		};
		agentVars = {
			coreDir: 'lib/core',
			uiDir: 'lib/ui',
			routesDir: 'lib/routes',
			adaptersDir: 'lib/adapters'
		};
	} else if (preset === 'python') {
		acceptanceConfig = {
			featuresDir: 'features',
			generatedDir: 'tests/acceptance/generated',
			generatedSuffix: '_acceptance_test.py',
			stepsModule: 'tests/acceptance/steps/__init__.py',
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['pytest', 'tests/acceptance'],
			equivalenceModule: 'tests/acceptance/equivalence.py',
			mutationWorkDir: 'tmp/acceptance-mutation'
		};
		gateVars = {
			testCommand: 'pytest'
		};
		gateSteps = {
			test: {
				command: 'pytest'
			}
		};
		agentVars = {
			coreDir: 'src/core',
			uiDir: 'src/ui',
			routesDir: 'src/routes',
			adaptersDir: 'src/adapters'
		};
	}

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
		acceptance: acceptanceConfig,
		gate: {
			manifests: ['features'],
			toolOwned: [],
			trailer: '^Co-Authored-By: (Claude .+ <noreply@anthropic\\\\.com>|Google Gemini .+ <noreply@google\\\\.com>)$',
			failureLines: 60,
			vars: gateVars,
			steps: gateSteps,
			roles: {
				analyst: { checks: ['log'], steps: [] },
				'spec-writer': { checks: ['log', 'specsQuoted'], steps: [] },
				'gherkin-writer': { checks: ['log', 'specsQuoted', 'gherkinComplete'], steps: [] },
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
			default: 'claude-opus-5-5',
			escalated: 'opus',
			claudeNames: {
				opus: 'Opus 5.5',
				sonnet: 'Sonnet 5.5',
				haiku: 'Haiku 5.5',
				'opus-5-5': 'Opus 5.5',
				'sonnet-5-5': 'Sonnet 5.5',
				'haiku-5-5': 'Haiku 5.5'
			},
			geminiNames: {
				'gemini-3.8-flash': '3.8 Flash'
			}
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
				analyst: { model: 'claude-opus-5-5', effort: 'medium' },
				'spec-writer': { model: 'claude-sonnet-5-5', effort: 'medium' },
				'gherkin-writer': { model: 'claude-opus-5-5', effort: 'medium' },
				core: { model: 'claude-opus-5-5', effort: 'medium' },
				acceptance: { model: 'gemini-3.8-flash', effort: 'medium' },
				ui: { model: 'claude-opus-5-5', effort: 'medium' },
				cleaner: { model: 'gemini-3.8-flash', effort: 'low' },
				architect: { model: 'gemini-3.8-flash', effort: 'medium' },
				hardener: { model: 'gemini-3.8-flash', effort: 'low' },
				qa: { model: 'claude-sonnet-5-5', effort: 'medium' }
			},
			vars: agentVars
		}
	};
}

export function main(args: string[]): number {
	const cwd = process.cwd();
	let force = false;
	let install = false;
	let integration: string | undefined;
	let worktree: string | undefined;
	let preset: Preset | undefined;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--force' || arg === '-f') force = true;
		else if (arg === '--install') install = true;
		else if (arg === '--integration' && i + 1 < args.length) integration = args[++i];
		else if (arg === '--worktree' && i + 1 < args.length) worktree = args[++i];
		else if (arg === '--preset' && i + 1 < args.length) {
			const valor = args[++i];
			if (valor !== 'ts' && valor !== 'flutter' && valor !== 'python') {
				throw new Error(`bdd-pipeline init: preset desconocido '${valor}'. Opciones válidas: ts, flutter, python`);
			}
			preset = valor as Preset;
		} else if (arg.startsWith('--')) throw new Error(`bdd-pipeline init: opción desconocida ${arg}`);
	}

	const configPath = join(cwd, 'bdd-pipeline.config.json');
	if (existsSync(configPath) && !force) {
		throw new Error(`bdd-pipeline init: ${configPath} ya existe. Usá --force para sobreescribirlo.`);
	}

	const config = configInicial(cwd, { integration, worktree, preset });
	writeFileSync(configPath, `${JSON.stringify(config, null, '\t')}\n`);
	console.log(`escrito bdd-pipeline.config.json (preset: ${preset || detectarPreset(cwd)})`);

	// Scaffolding de estructura de directorios y archivos de pipeline
	const directorios = ['docs/pipeline/paquetes', 'features'];
	for (const dir of directorios) {
		const ruta = join(cwd, dir);
		if (!existsSync(ruta)) {
			mkdirSync(ruta, { recursive: true });
			writeFileSync(join(ruta, '.gitkeep'), '');
		}
	}

	const plantillaPath = join(cwd, 'docs/pipeline/paquete.plantilla.md');
	if (!existsSync(plantillaPath) || force) {
		mkdirSync(join(cwd, 'docs/pipeline'), { recursive: true });
		writeFileSync(plantillaPath, PLANTILLA_PAQUETE);
		console.log('escrito docs/pipeline/paquete.plantilla.md');
	}

	const pendientesPath = join(cwd, 'docs/pipeline/pendientes.txt');
	if (!existsSync(pendientesPath) || force) {
		mkdirSync(join(cwd, 'docs/pipeline'), { recursive: true });
		writeFileSync(pendientesPath, '');
		console.log('escrito docs/pipeline/pendientes.txt');
	}

	const specPath = join(cwd, 'docs/spec.md');
	if (!existsSync(specPath)) {
		mkdirSync(join(cwd, 'docs'), { recursive: true });
		writeFileSync(specPath, SPEC_INICIAL);
		console.log('escrito docs/spec.md');
	}

	const checkpointsPath = join(cwd, 'docs/pipeline/CHECKPOINTS.md');
	if (!existsSync(checkpointsPath) || force) {
		mkdirSync(join(cwd, 'docs/pipeline'), { recursive: true });
		writeFileSync(
			checkpointsPath,
			`# Checkpoints de Auditoría BDD (Matriz de Calidad)

## C1 — Arnés y Entorno
- [ ] bdd-pipeline.config.json presente y válido.
- [ ] docs/spec.md y docs/pipeline/pendientes.txt presentes.
- [ ] bdd-pipeline doctor termina exit 0.

## C2 — Coherencia de Estado
- [ ] Una sola feature activa en tmp/paquete-actual.
- [ ] Paquete existe y no contiene basura de sesiones previas.

## C3 — Especificación y Contrato Gherkin
- [ ] Pedido original del usuario textual en ## Log (L1).
- [ ] Reglas de dominio citadas textualmente en ## Specs (S1..Sn).
- [ ] Escenarios Gherkin (.feature) listados en ## Artefactos.

## C4 — Trazabilidad de Escenarios (@s ↔ test)
- [ ] Cada escenario S# / @s# mapeado a su archivo/función de test en ### Trazabilidad.

## C5 — Disciplina de Superficies (Puede editar)
- [ ] Cada rol de implementación respeta los límites de su sección Puede editar.

## C6 — Verificación Determinista
- [ ] Gates verdes verificados por bdd-pipeline gate <rol>.

## C7 — Prueba de Mutación
- [ ] Mutantes medidos y eliminados; los tests realmente muerden.
`
		);
		console.log('escrito docs/pipeline/CHECKPOINTS.md');
	}

	// Manejo de .gitignore
	const gitignorePath = join(cwd, '.gitignore');
	if (existsSync(gitignorePath)) {
		const contenido = readFileSync(gitignorePath, 'utf8');
		if (!/(^|\n)tmp\/?(\n|$)/.test(contenido)) {
			writeFileSync(gitignorePath, `${contenido.endsWith('\n') ? contenido : `${contenido}\n`}tmp/\n`);
			console.log('actualizado .gitignore (agregado tmp/)');
		}
	}

	if (install) {
		console.log('\ninstalando agentes y configurando hook...');
		installMain();
	}

	return 0;
}
