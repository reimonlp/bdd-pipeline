import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { nivelDeAntigravity } from '../src/install-antigravity.ts';
import { archivosDe, configEjemplo, correrInstall, escribirConfig, proyectoParaInstall } from './apoyo.ts';

const ROLES = ['analyst', 'spec-writer', 'gherkin-writer', 'core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'];
const LANZADOR = resolve('bdd-pipeline');
const CASA = resolve('..');
const RELATIVA = `${basename(resolve('.'))}/bdd-pipeline`;

let proyecto: string;
const install = (home?: string) => correrInstall(proyecto, ['--agent', 'antigravity'], home);
const leer = (archivo: string) => readFileSync(join(proyecto, archivo), 'utf8');
const json = (archivo: string) => JSON.parse(leer(archivo));

beforeEach(() => {
	proyecto = proyectoParaInstall();
});

describe('install --agent antigravity', () => {
	it('writes the agents, their hooks and the MCP config last, and nothing on a second run', () => {
		const archivos = [...ROLES.map((rol) => `.agents/agents/${rol}.md`), ...ROLES.map((rol) => `.agents/hooks/${rol}.json`), '.agents/mcp_config.json'];
		const antes = Object.keys(archivosDe(proyecto));
		expect(install()).toEqual({ codigo: 0, stdout: archivos.map((a) => `escrito ${a}\n`).join(''), stderr: '' });
		expect(Object.keys(archivosDe(proyecto)).sort()).toEqual([...antes, ...archivos].sort());
		expect(install().stdout).toBe(archivos.map((a) => `sin cambios ${a}\n`).join(''));
	});

	it.each([
		['outside the home', undefined, `"${LANZADOR}"`, '"mcp"'],
		['under the home', CASA, '"sh"', `"-c", "exec \\"$HOME/${RELATIVA}\\" mcp"`]
	])('writes each role with its tier, its tools, its server without the actions and the path of its hook (%s)', (_, home, command, args) => {
		expect(correrInstall(proyecto).codigo).toBe(0);
		expect(install(home).codigo).toBe(0);
		for (const rol of ROLES) {
			const [, frontmatter, cuerpo] = /^---\n(.*?)\n---\n(.*)$/s.exec(leer(`.claude/agents/${rol}.md`))!;
			const campo = (clave: string) => new RegExp(`^${clave}: (.*)$`, 'm').exec(frontmatter)![1];
			expect(leer(`.agents/agents/${rol}.md`)).toBe(`---
name: ${rol}
description: ${JSON.stringify(campo('description'))}
model: ${nivelDeAntigravity(campo('model'))}
tools: [read_file, edit_file, write_file, run_command, send_message, grep_search, list_dir]
mcpServers:
  - name: bdd-pipeline
    command: ${command}
    args: [${args}]
    disabledTools: [next, skip, reopen, merge, audit, doctor, start, sync]
hooks: [../hooks/${rol}.json]
---
${cuerpo}`);
		}
	});

	it('writes each hook file with the handler directly in Stop, the role fixed and only Claude keeping statusMessage', () => {
		expect(install().codigo).toBe(0);
		for (const rol of ROLES) expect(json(`.agents/hooks/${rol}.json`)).toEqual({ 'bdd-pipeline': { Stop: [{ type: 'command', command: `${LANZADOR} hook --agent antigravity --rol ${rol}`, timeout: 1800 }] } });
	});

	it.each([
		[600, 600],
		[undefined, 1800]
	])('with hook.timeout %s the hook always has a timeout: %s', (timeout, esperado) => {
		const config = configEjemplo();
		config.hook = { ...config.hook, timeout };
		escribirConfig(join(proyecto, 'bdd-pipeline.config.json'), config);
		expect(install().codigo).toBe(0);
		expect(json('.agents/hooks/core.json')['bdd-pipeline'].Stop[0].timeout).toBe(esperado);
	});

	it('under the home a shell resolves $HOME, and no file carries it', () => {
		expect(install(CASA).codigo).toBe(0);
		expect(json('.agents/hooks/core.json')['bdd-pipeline'].Stop[0].command).toBe(`"$HOME/${RELATIVA}" hook --agent antigravity --rol core`);
		expect(json('.agents/mcp_config.json')).toEqual({ mcpServers: { 'bdd-pipeline': { command: 'sh', args: ['-c', `exec "$HOME/${RELATIVA}" mcp`] } } });
		for (const [archivo, texto] of Object.entries(archivosDe(join(proyecto, '.agents')))) expect(texto, archivo).not.toContain(CASA);
	});

	it('adds or replaces only its entry in mcp_config.json', () => {
		mkdirSync(join(proyecto, '.agents'));
		writeFileSync(join(proyecto, '.agents/mcp_config.json'), JSON.stringify({ nota: 'no tocar', mcpServers: { otro: { command: 'otro-mcp' }, 'bdd-pipeline': { command: '/viejo', env: {} } } }));
		expect(install().codigo).toBe(0);
		expect(json('.agents/mcp_config.json')).toEqual({ nota: 'no tocar', mcpServers: { otro: { command: 'otro-mcp' }, 'bdd-pipeline': { command: LANZADOR, args: ['mcp'] } } });
	});

	it('refuses an invalid mcp_config.json before writing anything', () => {
		mkdirSync(join(proyecto, '.agents'));
		writeFileSync(join(proyecto, '.agents/mcp_config.json'), '{ roto');
		const antes = archivosDe(proyecto);
		const r = install();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toContain(`bdd-pipeline: ${join(proyecto, '.agents/mcp_config.json')} no es JSON válido, no lo toco: `);
		expect(archivosDe(proyecto)).toEqual(antes);
	});
});

describe('nivelDeAntigravity', () => {
	it.each([
		['claude-opus-5-5', 'pro'],
		['gemini-3-pro', 'pro'],
		['gemini-3-pro-flash', 'pro'],
		['claude-sonnet-5-5', 'flash'],
		['claude-haiku-4-5', 'flash'],
		['gemini-3-flash', 'flash'],
		['inherit', 'inherit'],
		['gpt-5', 'inherit']
	])('%s is %s', (modelo, nivel) => {
		expect(nivelDeAntigravity(modelo)).toBe(nivel);
	});
});
