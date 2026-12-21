// What `install --agent antigravity` writes that is particular to Antigravity: the
// frontmatter of its role agents, their stop hooks and its MCP entry (docs/commands.md,
// «install»). Antigravity drops a file it does not understand without a message:
// these forms are the ones tried live on agy 1.4.12.
import { ACCIONES_DEL_ORQUESTADOR } from './config.ts';
import { lanzadorEnShell, relativaAlHome } from './lanzador.ts';

/** Without a `timeout` Antigravity cuts the hook at 30 s and lets the role stop without a gate. */
const TIMEOUT_DEL_HOOK = 1800;

/** The tools of every role: without the list Antigravity gives a subagent no tool to edit files or run commands, and with a name it does not know the subagent does not start. The server's need no mention. */
const HERRAMIENTAS = ['read_file', 'edit_file', 'write_file', 'run_command', 'send_message', 'grep_search', 'list_dir'];

export interface ServidorMcp {
	command: string;
	args: string[];
}

/** `agents.roles.<rol>.model` as one of the only tiers Antigravity takes. */
export function nivelDeAntigravity(modelo: string): 'pro' | 'flash' | 'inherit' {
	if (/opus|pro/.test(modelo)) return 'pro';
	if (/sonnet|haiku|flash/.test(modelo)) return 'flash';
	return 'inherit';
}

/** A role's frontmatter after `name` and `description`: its tier, its tools, the server without the orchestrator's actions, and the path of its stop hook (a hook written here would drop the agent). */
export function camposDeAntigravity(rol: string, modelo: string, { command, args }: ServidorMcp): string[] {
	return [
		`model: ${nivelDeAntigravity(modelo)}`,
		`tools: [${HERRAMIENTAS.join(', ')}]`,
		'mcpServers:',
		'  - name: bdd-pipeline',
		`    command: ${JSON.stringify(command)}`,
		`    args: [${args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
		`    disabledTools: [${ACCIONES_DEL_ORQUESTADOR.join(', ')}]`,
		`hooks: [../hooks/${rol}.json]`
	];
}

/** The server's entry, `mcpServers.bdd-pipeline`: Antigravity expands no variable, so under the user's home a shell resolves `$HOME`. */
export function mcpDeAntigravity(lanzador: string, home: string): ServidorMcp {
	const bajoElHome = relativaAlHome(lanzador, home) !== undefined;
	return bajoElHome ? { command: 'sh', args: ['-c', `exec ${lanzadorEnShell(lanzador, home)} mcp`] } : { command: lanzador, args: ['mcp'] };
}

/** `.agents/hooks/<rol>.json`: the handler goes directly in `Stop` (inside a `hooks` list Antigravity never runs it). `comando` is `<launcher> hook`. */
export function hookDeAntigravity(comando: string, rol: string, timeout = TIMEOUT_DEL_HOOK): object {
	return { 'bdd-pipeline': { Stop: [{ type: 'command', command: `${comando} --agent antigravity --rol ${rol}`, timeout }] } };
}
