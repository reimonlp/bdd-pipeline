import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { camposDeOpencode, mcpDeOpencode, modeloDeOpencode, pluginDeOpencode } from '../src/install-opencode.ts';
import { archivosDe, correrInstall, proyectoParaInstall } from './apoyo.ts';

const ROLES = ['analyst', 'spec-writer', 'gherkin-writer', 'core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'];
const PERMISOS = `permissions:
  - { action: bdd-pipeline_next, resource: "*", effect: deny }
  - { action: bdd-pipeline_skip, resource: "*", effect: deny }
  - { action: bdd-pipeline_reopen, resource: "*", effect: deny }
  - { action: bdd-pipeline_merge, resource: "*", effect: deny }
  - { action: bdd-pipeline_audit, resource: "*", effect: deny }
  - { action: bdd-pipeline_doctor, resource: "*", effect: deny }
  - { action: bdd-pipeline_start, resource: "*", effect: deny }
  - { action: bdd-pipeline_sync, resource: "*", effect: deny }`;

let proyecto: string;
const install = (home?: string) => correrInstall(proyecto, ['--agent', 'opencode'], home);
const leer = (archivo: string) => readFileSync(join(proyecto, archivo), 'utf8');
const json = (archivo: string) => JSON.parse(leer(archivo));
function escribir(archivo: string, texto: string): void {
	mkdirSync(join(proyecto, archivo, '..'), { recursive: true });
	writeFileSync(join(proyecto, archivo), texto);
}
const NUESTRO = { type: 'local', command: [resolve('bdd-pipeline'), 'mcp'] };

beforeEach(() => {
	proyecto = proyectoParaInstall();
});

describe('install --agent opencode', () => {
	it('writes the agents in chain order, the plugin and the MCP config last, and nothing on a second run', () => {
		const archivos = [...ROLES.map((rol) => `.opencode/agents/${rol}.md`), '.opencode/plugins/bdd-pipeline.ts', '.opencode/opencode.json'];
		const antes = Object.keys(archivosDe(proyecto));
		expect(install()).toEqual({ codigo: 0, stdout: archivos.map((a) => `escrito ${a}\n`).join(''), stderr: '' });
		expect(Object.keys(archivosDe(proyecto)).sort()).toEqual([...antes, ...archivos].sort());
		expect(install().stdout).toBe(archivos.map((a) => `sin cambios ${a}\n`).join(''));
	});

	it('writes each role as a subagent with its model, the denied actions and the body of Claude\'s agent', () => {
		expect(correrInstall(proyecto).codigo).toBe(0);
		expect(install().codigo).toBe(0);
		for (const rol of ROLES) {
			const [, frontmatter, cuerpo] = /^---\n(.*?)\n---\n(.*)$/s.exec(leer(`.claude/agents/${rol}.md`))!;
			const campo = (clave: string) => new RegExp(`^${clave}: (.*)$`, 'm').exec(frontmatter)![1];
			const modelo = modeloDeOpencode(campo('model'));
			expect(leer(`.opencode/agents/${rol}.md`)).toBe(`---\nname: ${rol}\ndescription: ${JSON.stringify(campo('description'))}\nmode: subagent\n${modelo ? `model: ${modelo}\n` : ''}${PERMISOS}\n---\n${cuerpo}`);
		}
	});

	it('names the launcher without the user name under the home, in the MCP entry and in the plugin', () => {
		const casa = resolve('..');
		const relativa = `${basename(resolve('.'))}/bdd-pipeline`;
		expect(install(casa).codigo).toBe(0);
		expect(json('.opencode/opencode.json')).toEqual({ mcp: { servers: { 'bdd-pipeline': { type: 'local', command: [`{env:HOME}/${relativa}`, 'mcp'] } } } });
		expect(leer('.opencode/plugins/bdd-pipeline.ts')).toContain(`resolve(homedir(), "${relativa}")`);
		for (const [archivo, texto] of Object.entries(archivosDe(join(proyecto, '.opencode')))) expect(texto, archivo).not.toContain(casa);
	});

	it('adds or replaces only its entry in opencode.json', () => {
		const otro = { type: 'local', command: ['otro-mcp'] };
		escribir('.opencode/opencode.json', JSON.stringify({ theme: 'opencode', mcp: { timeout: 5000, servers: { otro, 'bdd-pipeline': { type: 'remote', url: 'http://viejo' } } } }));
		expect(install().codigo).toBe(0);
		expect(json('.opencode/opencode.json')).toEqual({ theme: 'opencode', mcp: { timeout: 5000, servers: { otro, 'bdd-pipeline': NUESTRO } } });
	});

	it('uses opencode.jsonc when only that one exists, and does not read it when both do', () => {
		escribir('.opencode/opencode.jsonc', '{"theme": "opencode"}');
		expect(install().stdout).toMatch(/\nescrito \.opencode\/opencode\.jsonc\n$/);
		expect(existsSync(join(proyecto, '.opencode/opencode.json'))).toBe(false);
		expect(json('.opencode/opencode.jsonc')).toEqual({ theme: 'opencode', mcp: { servers: { 'bdd-pipeline': NUESTRO } } });
		escribir('.opencode/opencode.jsonc', '{ /* comentario */ }');
		escribir('.opencode/opencode.json', '{}');
		expect(install().codigo).toBe(0);
		expect(leer('.opencode/opencode.jsonc')).toBe('{ /* comentario */ }');
		expect(json('.opencode/opencode.json')).toEqual({ mcp: { servers: { 'bdd-pipeline': NUESTRO } } });
	});

	it.each(['opencode.json', 'opencode.jsonc'])('refuses an invalid .opencode/%s before writing anything', (nombre) => {
		escribir(`.opencode/${nombre}`, '{ /* comentario */ }');
		const antes = archivosDe(proyecto);
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline: ${join(proyecto, '.opencode', nombre)} no es JSON válido, no lo toco: `);
		expect(archivosDe(proyecto)).toEqual(antes);
	});
});

describe('the translation to OpenCode', () => {
	it.each([
		['claude-opus-5-5', 'anthropic/claude-opus-5-5'],
		['gemini-3-pro', 'google/gemini-3-pro'],
		['openai/gpt-5', 'openai/gpt-5'],
		['openrouter/claude-opus-5-5', 'openrouter/claude-opus-5-5'],
		['opus', undefined],
		['inherit', undefined],
		['mi-claude-x', undefined]
	])('model %s is %s', (modelo, esperado) => {
		expect(modeloDeOpencode(modelo)).toBe(esperado);
	});

	it('an alias writes no model key', () => {
		expect(camposDeOpencode('opus').join('\n')).toBe(`mode: subagent\n${PERMISOS}`);
	});

	it('a home that is a mere prefix of the name is not the home', () => {
		expect(mcpDeOpencode('/home/user2/bdd-pipeline', '/home/user')).toEqual({ type: 'local', command: ['/home/user2/bdd-pipeline', 'mcp'] });
	});

	it('the plugin takes a path with quotes or $ as it is', () => {
		expect(pluginDeOpencode("x('{{lanzador}}')", "/a'b\"$&/bdd-pipeline", '/home/u')).toBe('x("/a\'b\\"$&/bdd-pipeline")');
	});
});
