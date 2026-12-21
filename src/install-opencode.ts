// What `install --agent opencode` writes that is particular to OpenCode: the frontmatter
// of its role agents, its MCP entry and its stop plugin (docs/commands.md, «install»).
// OpenCode ignores a file it does not understand without a message: these forms are
// the ones tried live on OpenCode 2.5.1.
import { ACCIONES_DEL_ORQUESTADOR, relativaAlHome } from './config.ts';

/** `agents.roles.<rol>.model` as OpenCode's `provider/model`; undefined for an alias, which names no version: the role uses the session's model. */
export function modeloDeOpencode(modelo: string): string | undefined {
	if (modelo.includes('/')) return modelo;
	if (modelo.startsWith('claude-')) return `anthropic/${modelo}`;
	if (modelo.startsWith('gemini-')) return `google/${modelo}`;
	return undefined;
}

/** A role's frontmatter after `name` and `description`: a subagent without the orchestrator's actions. */
export function camposDeOpencode(modelo: string): string[] {
	const traducido = modeloDeOpencode(modelo);
	return [
		'mode: subagent',
		...(traducido === undefined ? [] : [`model: ${traducido}`]),
		'permissions:',
		...ACCIONES_DEL_ORQUESTADOR.map((accion) => `  - { action: bdd-pipeline_${accion}, resource: "*", effect: deny }`)
	];
}

/** The server's entry, `mcp.servers.bdd-pipeline`: under the user's home the launcher is `{env:HOME}/…`, which OpenCode expands. */
export function mcpDeOpencode(lanzador: string, home: string): object {
	const relativa = relativaAlHome(lanzador, home);
	return { type: 'local', command: [relativa === undefined ? lanzador : `{env:HOME}/${relativa}`, 'mcp'] };
}

/** The stop plugin: its template with the launcher, relative to the user's home (the plugin joins them when it runs) or absolute. */
export function pluginDeOpencode(plantilla: string, lanzador: string, home: string): string {
	return plantilla.replace("'{{lanzador}}'", () => JSON.stringify(relativaAlHome(lanzador, home) ?? lanzador));
}
