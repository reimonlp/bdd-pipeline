// What `install --agent opencode` writes that is particular to OpenCode: the frontmatter
// of its role agents, its MCP entry and its stop plugin (docs/commands.md, «install»).
// OpenCode ignores a file it does not understand without a message: these forms are
// the ones tried live on OpenCode 2.5.1.
import { ACCIONES_DEL_ORQUESTADOR, esObjeto } from './config.ts';
import { relativaAlHome } from './lanzador.ts';

/** OpenCode's exact name: a provider, `/` and a model, which may hold more `/` and a variant `#…`. */
const NOMBRE_DE_MODELO = /^[^\s/#]+\/[^\s/#]\S*$/;

/** `agents.opencodeModels`, checked: the model of each role that does not use the session's. `roles` is the chain. */
export function modelosDeOpencode(valor: unknown, roles: string[]): Record<string, string> {
	if (valor === undefined) return {};
	if (!esObjeto(valor)) throw new Error('bdd-pipeline: agents.opencodeModels tiene que ser un objeto <rol> → "<proveedor>/<modelo>"');
	for (const [rol, modelo] of Object.entries(valor)) {
		if (!roles.includes(rol)) throw new Error(`bdd-pipeline: agents.opencodeModels.${rol}: ${rol} no está en roles.specification ni en roles.implementation`);
		if (typeof modelo !== 'string' || !NOMBRE_DE_MODELO.test(modelo)) throw new Error(`bdd-pipeline: agents.opencodeModels.${rol} tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode`);
	}
	return valor as Record<string, string>;
}

/** A role's frontmatter after `name` and `description`: a subagent without the orchestrator's actions, with the session's model unless it has its own. */
export function camposDeOpencode(modelo: string | undefined): string[] {
	return [
		'mode: subagent',
		...(modelo === undefined ? [] : [`model: ${JSON.stringify(modelo)}`]),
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
