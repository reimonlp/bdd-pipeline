// OpenCode's stop plugin hands the hook the agent of the child session that stopped, whichever role it is.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type plugin from '../../templates/opencode/bdd-pipeline.ts';
import { correrInstall, directorioTemporal, proyectoParaInstall } from '../apoyo.ts';

type Contexto = Parameters<typeof plugin.setup>[0];

/** Records its input and ends with code 2 and the agent's name on stderr. */
const LANZADOR_FALSO = `#!/usr/bin/env node
const fs = require('node:fs');
const entrada = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.HOME + '/entradas.jsonl', entrada + '\\n');
process.stderr.write('falla de ' + JSON.parse(entrada).agent_type);
process.exitCode = 2;
`;

let limpiar = () => {};

afterEach(() => {
	limpiar();
	vi.unstubAllEnvs();
});

describe("OpenCode's stop plugin and the role that stopped", () => {
	it('runs the hook with the agent and id of each child, and sends each its own failure', async () => {
		const casa = directorioTemporal();
		const proyecto = proyectoParaInstall();
		// Installed under the home, so the plugin looks for the launcher in the home of whoever runs OpenCode.
		expect(correrInstall(proyecto, ['--agent', 'opencode'], resolve('..')).codigo).toBe(0);
		const lanzador = join(casa, basename(resolve('.')), 'bdd-pipeline');
		mkdirSync(join(lanzador, '..'));
		writeFileSync(lanzador, LANZADOR_FALSO);
		chmodSync(lanzador, 0o755);
		vi.stubEnv('HOME', casa);

		const cola: { type: string; data: { sessionID: string } }[] = [];
		let despertar = () => {};
		const enviados: { sessionID: string; text: string }[] = [];
		const sesiones: Record<string, { parentID: string; agent: string }> = { ses_qa: { parentID: 'ses_principal', agent: 'qa' }, ses_spec: { parentID: 'ses_principal', agent: 'spec-writer' } };
		const ctx: Contexto = {
			event: {
				async *subscribe({ signal }) {
					signal.addEventListener('abort', () => despertar());
					while (!signal.aborted) {
						if (cola.length > 0) yield cola.shift()!;
						else await new Promise<void>((r) => (despertar = r));
					}
				}
			},
			session: { get: async ({ sessionID }) => sesiones[sessionID], prompt: async (mensaje) => void enviados.push(mensaje) }
		};
		const { default: instalado } = (await import(pathToFileURL(join(proyecto, '.opencode/plugins/bdd-pipeline.ts')).href)) as { default: typeof plugin };
		limpiar = await instalado.setup(ctx);
		for (const sessionID of ['ses_qa', 'ses_spec']) {
			cola.push({ type: 'session.execution.succeeded', data: { sessionID } });
			despertar();
		}

		await vi.waitFor(() => expect(enviados).toHaveLength(2), { timeout: 10_000, interval: 10 });
		expect(enviados.sort((a, b) => a.sessionID.localeCompare(b.sessionID))).toEqual([
			{ sessionID: 'ses_qa', text: 'falla de qa' },
			{ sessionID: 'ses_spec', text: 'falla de spec-writer' }
		]);
		const entradas = existsSync(join(casa, 'entradas.jsonl')) ? readFileSync(join(casa, 'entradas.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
		expect(entradas.sort((a, b) => a.agent_id.localeCompare(b.agent_id))).toEqual([
			{ agent_type: 'qa', agent_id: 'ses_qa' },
			{ agent_type: 'spec-writer', agent_id: 'ses_spec' }
		]);
	});
});
