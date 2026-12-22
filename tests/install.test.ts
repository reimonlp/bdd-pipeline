import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACCIONES_DEL_ORQUESTADOR } from '../src/config.ts';
import { comandoDelHook, lanzadorDelMcp, traducirAgente } from '../src/install.ts';
import { HERRAMIENTAS } from '../src/mcp.ts';
import { archivosDe, configEjemplo, correrInstall, escribirConfig, proyectoParaInstall } from './apoyo.ts';

const FIXTURES = resolve('tests/fixtures/tareas-hogar-agents');
const OVERLAY = resolve('examples/tareas-hogar/bdd-pipeline/agents');
const ROLES = ['analyst', 'spec-writer', 'gherkin-writer', 'core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'];
const HOOK = `${resolve('bdd-pipeline')} hook`;
const LEGADO = '"$CLAUDE_PROJECT_DIR"/scripts/gate-hook.sh';

let proyecto: string;

function config(cambios: Parameters<typeof configEjemplo>[0] = {}): void {
	escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), configEjemplo(cambios));
}

const install = (home?: string, args: string[] = []) => correrInstall(proyecto, args, home);

const agente = (rol: string) => readFileSync(join(proyecto, '.claude/agents', `${rol}.md`), 'utf8');
const settings = () => JSON.parse(readFileSync(join(proyecto, '.claude/settings.json'), 'utf8'));
const nuestro = { type: 'command', command: HOOK, timeout: 1800, statusMessage: 'Corriendo el gate del rol...' };

function escribirSettings(datos: unknown): void {
	mkdirSync(join(proyecto, '.claude'), { recursive: true });
	writeFileSync(join(proyecto, '.claude/settings.json'), `${JSON.stringify(datos, null, 2)}\n`);
}

function escribirOverlay(rol: string, texto: string): void {
	writeFileSync(join(proyecto, 'bdd-pipeline/agents', `${rol}.md`), texto);
}

beforeEach(() => {
	proyecto = proyectoParaInstall();
});

describe('install: agents', () => {
	it('reproduces the tareas-hogar agents from the example config and overlay, except the command lines the config names', () => {
		const comandos = configEjemplo().commands as { gate: string };
		const r = install();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		expect(readdirSync(FIXTURES).sort()).toEqual(ROLES.map((rol) => `${rol}.md`).sort());
		for (const rol of ROLES) {
			const esperado = readFileSync(join(FIXTURES, `${rol}.md`), 'utf8').replaceAll('node scripts/gate.ts', comandos.gate);
			expect(agente(rol), rol).toBe(esperado);
		}
	});

	it('names the commands as the config says', () => {
		config({ commands: { gate: '~/Work/bdd-pipeline/bdd-pipeline gate' } });
		expect(install().codigo).toBe(0);
		expect(agente('core')).toContain('corré `~/Work/bdd-pipeline/bdd-pipeline gate core` para dejar el sello verde');
		expect(agente('core')).not.toContain('scripts/gate.ts');
	});

	it('takes model and effort per role from config', () => {
		const agents = configEjemplo().agents as { roles: Record<string, unknown> };
		config({ agents: { ...agents, roles: { ...agents.roles, core: { model: 'claude-haiku-5-5', effort: 'high' } } } });
		expect(install().codigo).toBe(0);
		expect(agente('core')).toMatch(/^---\nname: core\n.*\nmodel: claude-haiku-5-5\neffort: high\nomitClaudeMd: true\ntools: [^\n]+\n---\n/);
	});

	it('fills project facts from config vars and from the role overlay', () => {
		const agents = configEjemplo().agents as { vars: Record<string, string> };
		config({ agents: { ...agents, vars: { ...agents.vars, coreDir: 'lib/dominio' } } });
		escribirOverlay('qa', readFileSync(join(OVERLAY, 'qa.md'), 'utf8').replace('npm run qa', 'npm run e2e'));
		expect(install().codigo).toBe(0);
		expect(agente('core')).toContain('Implementa las reglas de la feature en lib/dominio/ con TDD.');
		expect(agente('core')).not.toContain('src/lib/core');
		expect(agente('qa')).toContain('Corré `npm run e2e` (la suite completa) una sola vez');
	});

	it('ignores a slot the template no longer has, as the suiteTime of older overlays', () => {
		expect(install().codigo).toBe(0);
		const sinEl = agente('qa');
		escribirOverlay('qa', `<!-- slot: suiteTime -->\n11 a 22 minutos\n${readFileSync(join(OVERLAY, 'qa.md'), 'utf8')}`);
		const r = install();
		expect(r.stderr).toBe('');
		expect(r.codigo).toBe(0);
		expect(agente('qa')).toBe(sinEl);
	});

	it('fails naming the role and the slot when an overlay misses one, and writes nothing', () => {
		escribirOverlay('qa', '<!-- slot: backend -->\nX\n');
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('qa');
		expect(r.stderr).toContain('{{vars.qaScripts}}');
		expect(existsSync(join(proyecto, '.claude/agents'))).toBe(false);
		expect(existsSync(join(proyecto, '.claude/settings.json'))).toBe(false);
	});

	it('rejects overlay text outside a slot', () => {
		escribirOverlay('qa', `suelto\n${readFileSync(join(OVERLAY, 'qa.md'), 'utf8')}`);
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('bdd-pipeline/agents/qa.md');
	});

	it('leaves agents of other names alone', () => {
		mkdirSync(join(proyecto, '.claude/agents'), { recursive: true });
		writeFileSync(join(proyecto, '.claude/agents/otro.md'), 'mío\n');
		expect(install().codigo).toBe(0);
		expect(readFileSync(join(proyecto, '.claude/agents/otro.md'), 'utf8')).toBe('mío\n');
	});
});

describe('install: SubagentStop hook', () => {
	it('creates settings.json with the hook when there is none', () => {
		expect(install().codigo).toBe(0);
		expect(settings()).toEqual({ hooks: { SubagentStop: [{ hooks: [nuestro] }] } });
	});

	it('replaces the hook the config names as legacy in place, keeping other keys and hooks', () => {
		const ajeno = { type: 'command', command: 'echo ajeno' };
		escribirSettings({
			permissions: { allow: ['Bash(ls:*)'] },
			hooks: {
				Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }],
				SubagentStop: [{ matcher: 'x', hooks: [ajeno] }, { hooks: [{ type: 'command', command: LEGADO, timeout: 1800, statusMessage: 'viejo' }, ajeno] }]
			},
			env: { A: '1' }
		});
		expect(install().codigo).toBe(0);
		expect(settings()).toEqual({
			permissions: { allow: ['Bash(ls:*)'] },
			hooks: {
				Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }],
				SubagentStop: [{ matcher: 'x', hooks: [ajeno] }, { hooks: [nuestro, ajeno] }]
			},
			env: { A: '1' }
		});
	});

	it('replaces its own entry from another checkout path instead of adding a second one', () => {
		escribirSettings({ hooks: { SubagentStop: [{ hooks: [{ type: 'command', command: '/otro/lado/bdd-pipeline hook' }] }, { hooks: [{ type: 'command', command: '/más/bdd-pipeline hook' }] }] } });
		expect(install().codigo).toBe(0);
		expect(settings()).toEqual({ hooks: { SubagentStop: [{ hooks: [nuestro] }] } });
	});

	it('appends its entry when only foreign SubagentStop hooks exist', () => {
		escribirSettings({ hooks: { SubagentStop: [{ hooks: [{ type: 'command', command: 'echo ajeno' }] }] } });
		expect(install().codigo).toBe(0);
		expect(settings().hooks.SubagentStop).toEqual([{ hooks: [{ type: 'command', command: 'echo ajeno' }] }, { hooks: [nuestro] }]);
	});

	it('writes the hook relative to $HOME when this checkout lives under it, so settings.json carries no user name', () => {
		const casa = resolve('..');
		expect(install(casa).codigo).toBe(0);
		const comando = settings().hooks.SubagentStop[0].hooks[0].command;
		expect(comando).toBe(`"$HOME/${basename(resolve('.'))}/bdd-pipeline" hook`);
		expect(comando).not.toContain(casa);
	});

	it('leaves a $HOME-relative entry untouched on a second install', () => {
		const casa = resolve('..');
		expect(install(casa).codigo).toBe(0);
		const antes = readFileSync(join(proyecto, '.claude/settings.json'), 'utf8');
		const r = install(casa);
		expect(r.stdout).toContain('sin cambios .claude/settings.json');
		expect(readFileSync(join(proyecto, '.claude/settings.json'), 'utf8')).toBe(antes);
	});

	it('quotes the $HOME-relative path, since the home may have characters the shell would split', () => {
		expect(comandoDelHook('/home/a b/x/bdd-pipeline', '/home/a b')).toBe('"$HOME/x/bdd-pipeline" hook');
	});

	it('keeps the absolute path when the checkout is outside $HOME or $HOME is a mere prefix of its name', () => {
		expect(comandoDelHook('/opt/bdd-pipeline/bdd-pipeline', '/home/u')).toBe('/opt/bdd-pipeline/bdd-pipeline hook');
		expect(comandoDelHook('/home/user2/bdd-pipeline', '/home/user')).toBe('/home/user2/bdd-pipeline hook');
	});

	it('never touches settings.local.json', () => {
		mkdirSync(join(proyecto, '.claude'), { recursive: true });
		writeFileSync(join(proyecto, '.claude/settings.local.json'), `{"hooks":{"SubagentStop":[{"hooks":[{"type":"command","command":${JSON.stringify(LEGADO)}}]}]}}`);
		expect(install().codigo).toBe(0);
		expect(readFileSync(join(proyecto, '.claude/settings.local.json'), 'utf8')).toBe(`{"hooks":{"SubagentStop":[{"hooks":[{"type":"command","command":${JSON.stringify(LEGADO)}}]}]}}`);
	});

	it('refuses a settings.json that is not JSON, leaving it as it was', () => {
		mkdirSync(join(proyecto, '.claude'), { recursive: true });
		writeFileSync(join(proyecto, '.claude/settings.json'), '{ roto');
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain('settings.json');
		expect(readFileSync(join(proyecto, '.claude/settings.json'), 'utf8')).toBe('{ roto');
	});
});

describe('install: idempotence', () => {
	it('a second run changes nothing, not even modification times', () => {
		escribirSettings({ permissions: { allow: [] }, hooks: { SubagentStop: [{ hooks: [{ type: 'command', command: LEGADO }] }] } });
		expect(install().codigo).toBe(0);
		const archivos = [...ROLES.map((rol) => `.claude/agents/${rol}.md`), '.claude/settings.json'].map((a) => join(proyecto, a));
		const antes = archivos.map((a) => [readFileSync(a, 'utf8'), statSync(a).mtimeMs]);
		const r = install();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('sin cambios');
		expect(r.stdout).not.toContain('escrito');
		expect(archivos.map((a) => [readFileSync(a, 'utf8'), statSync(a).mtimeMs])).toEqual(antes);
	});

	it('does not rewrite a settings.json that already has the hook, keeping its formatting', () => {
		const texto = `{\n\t"hooks": {"SubagentStop": [{"hooks": [${JSON.stringify(nuestro)}]}]}\n}`;
		mkdirSync(join(proyecto, '.claude'), { recursive: true });
		writeFileSync(join(proyecto, '.claude/settings.json'), texto);
		expect(install().codigo).toBe(0);
		expect(readFileSync(join(proyecto, '.claude/settings.json'), 'utf8')).toBe(texto);
	});
});

describe('install: the MCP entry in .mcp.json', () => {
	const mcp = () => JSON.parse(readFileSync(join(proyecto, '.mcp.json'), 'utf8'));
	const escribirMcp = (texto: string) => writeFileSync(join(proyecto, '.mcp.json'), texto);

	it('creates .mcp.json with the server by absolute path outside $HOME, written last', () => {
		const r = install();
		expect(r.codigo).toBe(0);
		expect(mcp()).toEqual({ mcpServers: { 'bdd-pipeline': { command: resolve('bdd-pipeline'), args: ['mcp'] } } });
		expect(r.stdout.trim().split('\n').at(-1)).toBe('escrito .mcp.json');
	});

	it('writes the launcher as ${HOME}/… under the home, so the file carries no user name', () => {
		const casa = resolve('..');
		expect(install(casa).codigo).toBe(0);
		expect(mcp().mcpServers['bdd-pipeline'].command).toBe(`\${HOME}/${basename(resolve('.'))}/bdd-pipeline`);
		expect(lanzadorDelMcp('/home/user2/bdd-pipeline', '/home/user')).toBe('/home/user2/bdd-pipeline');
	});

	it('adds or replaces only its entry, keeping every other server and key', () => {
		escribirMcp(JSON.stringify({ comentario: 'no tocar', mcpServers: { otro: { command: 'otro-mcp' }, 'bdd-pipeline': { command: '/viejo/bdd-pipeline' } } }));
		const r = install();
		expect(r.codigo).toBe(0);
		expect(mcp()).toEqual({ comentario: 'no tocar', mcpServers: { otro: { command: 'otro-mcp' }, 'bdd-pipeline': { command: resolve('bdd-pipeline'), args: ['mcp'] } } });
		expect(r.stdout).toContain('escrito .mcp.json');
	});

	it('refuses a .mcp.json that is not JSON before writing anything', () => {
		escribirMcp('{ roto');
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline: ${join(proyecto, '.mcp.json')} no es JSON válido, no lo toco: `);
		expect(readFileSync(join(proyecto, '.mcp.json'), 'utf8')).toBe('{ roto');
		expect(existsSync(join(proyecto, '.claude'))).toBe(false);
	});

	it('a second run leaves .mcp.json unchanged', () => {
		expect(install().codigo).toBe(0);
		const r = install();
		expect(r.stdout.trim().split('\n').at(-1)).toBe('sin cambios .mcp.json');
		expect(r.stdout).not.toContain('escrito');
	});
});

describe('install --agent: one agent per run', () => {
	const USO = 'uso: bdd-pipeline install [--agent claude|opencode|antigravity]\n';

	it.each([[['--agent']], [['--agent', 'cursor']], [['--agent', 'toString']], [['--agent', 'opencode', '--agent', 'claude']], [['--agent', 'opencode', 'extra']], [['--agent=opencode']], [['opencode']]])(
		'%j is a usage error and writes nothing',
		(args) => {
			const antes = archivosDe(proyecto);
			expect(install(undefined, args)).toEqual({ codigo: 1, stdout: '', stderr: USO });
			expect(archivosDe(proyecto)).toEqual(antes);
		}
	);

	it('--agent claude is install without arguments: the second run changes nothing', () => {
		const primera = install();
		const antes = archivosDe(proyecto);
		const segunda = install(undefined, ['--agent', 'claude']);
		expect(segunda).toEqual({ codigo: 0, stdout: primera.stdout.replaceAll('escrito ', 'sin cambios '), stderr: '' });
		expect(archivosDe(proyecto)).toEqual(antes);
	});

	it.each([
		['claude', ['.claude/', '.mcp.json']],
		['opencode', ['.opencode/']],
		['antigravity', ['.agents/']]
	])('--agent %s neither reads nor changes the files of the others, valid or not', (agente, propios) => {
		const compartidos = ['.claude/agents/core.md', '.claude/settings.json', '.mcp.json', '.opencode/agents/core.md', '.opencode/plugins/bdd-pipeline.ts', '.opencode/opencode.json', '.agents/agents/core.md', '.agents/hooks/core.json', '.agents/mcp_config.json', '.agents/hooks.json'];
		const esPropio = (archivo: string) => archivo !== '.agents/hooks.json' && propios.some((p) => archivo.startsWith(p));
		for (const archivo of compartidos.filter((a) => !esPropio(a))) {
			mkdirSync(join(proyecto, archivo, '..'), { recursive: true });
			writeFileSync(join(proyecto, archivo), '{ roto');
		}
		const antes = archivosDe(proyecto);
		expect(install(undefined, ['--agent', agente]).codigo).toBe(0);
		const despues = archivosDe(proyecto);
		expect(Object.fromEntries(Object.entries(despues).filter(([archivo]) => !esPropio(archivo)))).toEqual(antes);
	});

	it.each(['opencode', 'antigravity'])('--agent %s writes at the project root from a subdirectory, whatever paths.agents says', (agente) => {
		config({ paths: { ...configEjemplo().paths, agents: 'agentes' } });
		mkdirSync(join(proyecto, 'docs'));
		expect(correrInstall(join(proyecto, 'docs'), ['--agent', agente]).codigo).toBe(0);
		expect(readdirSync(join(proyecto, 'docs'))).toEqual([]);
		expect(existsSync(join(proyecto, 'agentes'))).toBe(false);
	});

	it.each(['opencode', 'antigravity'])('--agent %s writes nothing when a role is missing in agents.roles or an overlay does not render', (agente) => {
		const { qa: _, ...sinQa } = (configEjemplo().agents as { roles: Record<string, unknown> }).roles;
		config({ agents: { ...configEjemplo().agents, roles: sinQa } });
		let antes = archivosDe(proyecto);
		expect(install(undefined, ['--agent', agente])).toEqual({ codigo: 1, stdout: '', stderr: 'bdd-pipeline: agents.roles no tiene qa (model y effort)\n' });
		expect(archivosDe(proyecto)).toEqual(antes);
		config();
		escribirOverlay('qa', 'suelto');
		antes = archivosDe(proyecto);
		expect(install(undefined, ['--agent', agente]).codigo).toBe(1);
		expect(archivosDe(proyecto)).toEqual(antes);
	});
});

describe('traducirAgente', () => {
	it('keeps name, description and body, drops the rest and quotes a description that would break the YAML', () => {
		const claude = '---\nname: core\ndescription: Rol: el "core" # 2\nmodel: x\neffort: high\ntools: Read\n---\n\nCuerpo.\n\n---\nname: otro\n';
		expect(traducirAgente(claude, ['mode: subagent'])).toBe('---\nname: core\ndescription: "Rol: el \\"core\\" # 2"\nmode: subagent\n---\n\nCuerpo.\n\n---\nname: otro\n');
	});
});

describe('the orchestrator actions denied to the roles', () => {
	it('are every action of the MCP server but gate: a new action is denied too', () => {
		expect(HERRAMIENTAS.filter((h) => !h.lectura && h.nombre !== 'gate').map((h) => h.nombre)).toEqual(ACCIONES_DEL_ORQUESTADOR);
	});
});
