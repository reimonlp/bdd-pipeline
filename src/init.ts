// bdd-pipeline init — scaffolds a new consumer project with bdd-pipeline.config.json,
// pipeline package templates, pending lists, and specs. Run it from the project root.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { main as installMain } from './install.ts';

const PLANTILLA_PAQUETE = `# <feature>

## Specs

## Decisiones

## Artefactos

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

export function configInicial(cwd: string, opciones: { integration?: string; worktree?: string } = {}) {
	const nombre = basename(cwd);
	const integration = opciones.integration || detectarRamaIntegracion(cwd);
	const worktree = opciones.worktree || `../${nombre}-pipeline`;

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
			mutator: '~/Work/mutator/mutator',
			crapper: '~/Work/crapper/crapper',
			dryer: '~/Work/dryer/dryer',
			apsBbEdn: '~/Work/Acceptance-Pipeline-Specification/bb.edn'
		},
		acceptance: {
			featuresDir: 'features',
			generatedDir: 'acceptance/generated',
			generatedSuffix: '.acceptance.test.ts',
			stepsModule: 'acceptance/steps/index.ts',
			generateCommand: ['bdd-pipeline', 'generate'],
			runCommand: ['npx', 'vitest', 'run', '--project', 'acceptance'],
			equivalenceModule: 'acceptance/equivalence.ts',
			mutationWorkDir: 'tmp/acceptance-mutation'
		},
		gate: {
			manifests: ['features'],
			toolOwned: [],
			trailer: '^Co-Authored-By: (Claude .+ <noreply@anthropic\\\\.com>|Google Gemini .+ <noreply@google\\\\.com>)$',
			failureLines: 60,
			vars: {
				testCommand: 'npm test'
			},
			steps: {
				test: {
					command: 'npm test'
				}
			},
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
			vars: {
				coreDir: 'src/core',
				uiDir: 'src/ui',
				routesDir: 'src/routes',
				adaptersDir: 'src/adapters'
			}
		}
	};
}

export function main(args: string[]): number {
	const cwd = process.cwd();
	let force = false;
	let install = false;
	let integration: string | undefined;
	let worktree: string | undefined;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--force' || arg === '-f') force = true;
		else if (arg === '--install') install = true;
		else if (arg === '--integration' && i + 1 < args.length) integration = args[++i];
		else if (arg === '--worktree' && i + 1 < args.length) worktree = args[++i];
		else if (arg.startsWith('--')) throw new Error(`bdd-pipeline init: opción desconocida ${arg}`);
	}

	const configPath = join(cwd, 'bdd-pipeline.config.json');
	if (existsSync(configPath) && !force) {
		throw new Error(`bdd-pipeline init: ${configPath} ya existe. Usá --force para sobreescribirlo.`);
	}

	const config = configInicial(cwd, { integration, worktree });
	writeFileSync(configPath, `${JSON.stringify(config, null, '\t')}\n`);
	console.log('escrito bdd-pipeline.config.json');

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
