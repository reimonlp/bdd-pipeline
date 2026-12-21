// What must hold for any name, path or shared file, checked over a table of awkward ones.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { partirAgente } from '../acceptance/steps/frontmatter.ts';
import { camposDeAntigravity, mcpDeAntigravity } from '../src/install-antigravity.ts';
import { camposDeOpencode, mcpDeOpencode, modelosDeOpencode, pluginDeOpencode } from '../src/install-opencode.ts';
import { comandoDelHook, PROPIO, traducirAgente } from '../src/install.ts';
import { archivosDe, correrInstall, directorioTemporal, proyectoParaInstall } from './apoyo.ts';

const RAROS = ['simple', 'año_1.2-x', 'con espacios', 'dos: puntos', 'con "dobles"', "con 'simples'", 'un $HOME y $(id)', 'un `id`', 'barra\\invertida', '$& # {x}, [y]', 'a;b&c|d', '- guion', '*', '~'];

/** A launcher that prints its path and its arguments, one per line. */
function lanzadorEn(directorio: string): string {
	const lanzador = join(directorio, 'bdd-pipeline');
	mkdirSync(directorio, { recursive: true });
	writeFileSync(lanzador, '#!/bin/sh\nprintf \'%s\\n\' "$0" "$@"\n');
	chmodSync(lanzador, 0o755);
	return lanzador;
}

function correr(comando: string, args: string[], HOME: string): string[] {
	const r = spawnSync(comando, args, { encoding: 'utf8', env: { ...process.env, HOME } });
	expect(r).toMatchObject({ status: 0, stderr: '' });
	return r.stdout.trimEnd().split('\n');
}

describe.each(RAROS)('with %j in the paths', (raro) => {
	it.each(['under the home', 'outside the home'])('the hook command and the MCP entry run the launcher %s', (lugar) => {
		const base = directorioTemporal();
		const casa = join(base, `casa ${raro}`);
		const lanzador = lanzadorEn(join(lugar === 'under the home' ? casa : base, raro));
		const hook = comandoDelHook(lanzador, casa);
		expect(correr('sh', ['-c', hook], casa)).toEqual([lanzador, 'hook']);
		expect(hook).toMatch(PROPIO);
		const { command, args } = mcpDeAntigravity(lanzador, casa);
		expect(correr(command, args, casa)).toEqual([lanzador, 'mcp']);
	});

	it.each([
		['under the home', '/casa'],
		['outside the home', '/otra']
	])('the frontmatter is YAML with the same data %s', (_, casa) => {
		const claude = `---\nname: core\ndescription: ${raro}\nmodel: x\n---\n\n${raro}\n`;
		const modelo = `openai/m${raro.replaceAll(' ', '')}`;
		const deOpencode = partirAgente(traducirAgente(claude, camposDeOpencode(modelosDeOpencode({ core: modelo }, ['core']).core)));
		expect(deOpencode).toMatchObject({ campos: { name: 'core', description: raro, model: modelo }, cuerpo: `\n${raro}\n` });
		const mcp = mcpDeAntigravity(`/casa/${raro}/bdd-pipeline`, casa);
		const deAntigravity = partirAgente(traducirAgente(claude, camposDeAntigravity('core', 'opus', mcp)));
		expect(deAntigravity).toMatchObject({ campos: { name: 'core', description: raro, mcpServers: [{ name: 'bdd-pipeline', ...mcp }] }, cuerpo: `\n${raro}\n` });
	});

	it("OpenCode's MCP entry and plugin name the launcher as it is", () => {
		const relativa = `${raro}/bdd-pipeline`;
		expect(mcpDeOpencode(`/casa/${relativa}`, '/casa')).toEqual({ type: 'local', command: [`{env:HOME}/${relativa}`, 'mcp'] });
		expect(JSON.parse(pluginDeOpencode("'{{lanzador}}'", `/casa/${relativa}`, '/casa'))).toBe(relativa);
		expect(JSON.parse(pluginDeOpencode("'{{lanzador}}'", `/casa/${relativa}`, '/otra'))).toBe(`/casa/${relativa}`);
	});
});

describe('the shared JSON files', () => {
	const OTRO = { command: 'otro', args: ['a: b', '$HOME'] };
	const VIEJO = { command: '/viejo/bdd-pipeline', env: {} };
	/** Files to install over, with our entry's map under `claves`. */
	const contenidos = (claves: string[]): object[] => {
		const dentro = (valor: object) => claves.reduceRight<object>((interior, clave) => ({ antes: 1, [clave]: interior, despues: [null, { x: '"' }] }), valor);
		return [{}, { b: 1, a: { '10': 'x', '2': 'y' } }, dentro({ otro: OTRO }), dentro({ z: OTRO, 'bdd-pipeline': VIEJO, a: OTRO })];
	};
	const ENTRADAS: [string, string, string[]][] = [
		['claude', '.mcp.json', ['mcpServers']],
		['opencode', '.opencode/opencode.json', ['mcp', 'servers']],
		['antigravity', '.agents/mcp_config.json', ['mcpServers']]
	];
	/** The file without our entry, nor the maps left empty by it, as text: the order of the keys counts. */
	const sinNuestro = (texto: string, claves: string[]): string => {
		const quitar = (mapa: Record<string, unknown>, [clave, ...resto]: string[]): object => {
			const interior = resto.length === 0 ? mapa[clave] : mapa[clave] && quitar(mapa[clave] as Record<string, unknown>, resto);
			const { [clave]: _, ...otras } = mapa;
			return clave === 'bdd-pipeline' || !interior || Object.keys(interior).length === 0 ? otras : { ...mapa, [clave]: interior };
		};
		return JSON.stringify(quitar(JSON.parse(texto), [...claves, 'bdd-pipeline']));
	};
	const casos = ENTRADAS.flatMap(([agente, archivo, claves]) => contenidos(claves).map((c) => ({ agente, archivo, claves, texto: JSON.stringify(c, null, '\t') })));

	it.each(casos)('--agent $agente keeps every other key of $archivo, and a second run changes nothing: $texto', ({ agente, archivo, claves, texto }) => {
		const proyecto = proyectoParaInstall();
		const ruta = join(proyecto, archivo);
		mkdirSync(dirname(ruta), { recursive: true });
		writeFileSync(ruta, texto);
		expect(correrInstall(proyecto, ['--agent', agente]).codigo).toBe(0);
		const escrito = readFileSync(ruta, 'utf8');
		expect(escrito).toContain('"bdd-pipeline": {');
		expect(sinNuestro(escrito, claves)).toBe(sinNuestro(texto, claves));
		const antes = archivosDe(proyecto);
		expect(correrInstall(proyecto, ['--agent', agente]).stdout).not.toContain('escrito ');
		expect(archivosDe(proyecto)).toEqual(antes);
	});
});
