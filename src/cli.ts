// bdd-pipeline <command> [args...] — the single entry point (see docs/commands.md).
import { enableCompileCache } from 'node:module';
import { join } from 'node:path';

// Halves the start of every command. The default directory is TMPDIR, which mutate and the tests keep clean,
// so the cache lives next to the tool, in its gitignored node_modules/.cache, unless NODE_COMPILE_CACHE says where.
try {
	enableCompileCache(process.env.NODE_COMPILE_CACHE || join(import.meta.dirname, '..', 'node_modules', '.cache', 'bdd-pipeline-compile'));
} catch {
	// Read-only or unsupported cache directory: continue without compile cache.
}

const COMANDOS: Record<string, () => Promise<{ main: (args: string[]) => number | void | Promise<number | void> }>> = {
	gate: () => import('./gate.ts'),
	next: () => import('./next.ts'),
	skip: () => import('./skip.ts'),
	merge: () => import('./merge.ts'),
	follow: () => import('./follow.ts'),
	hook: () => import('./hook.ts'),
	generate: () => import('./acceptance/build.ts'),
	'acceptance-mutate': () => import('./acceptance-mutate.ts'),
	install: () => import('./install.ts'),
	init: () => import('./init.ts'),
	doctor: () => import('./doctor.ts'),
	status: () => import('./status.ts'),
	eta: () => import('./eta.ts'),
	abort: () => import('./abort.ts'),
	reset: () => import('./abort.ts'),
	audit: () => import('./audit.ts'),
	mutate: () => import('./mutate.ts'),
	reopen: () => import('./reopen.ts'),
	start: () => import('./start.ts'),
	sync: () => import('./sync.ts'),
	mcp: () => import('./mcp.ts')
};

const [comando, ...args] = process.argv.slice(2);
const cargar = comando ? COMANDOS[comando] : undefined;
if (!cargar) {
	console.error(`uso: bdd-pipeline <${Object.keys(COMANDOS).join('|')}> [args...]`);
	process.exit(1);
}
try {
	const codigo = await (await cargar()).main(args);
	if (typeof codigo === 'number') process.exit(codigo);
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}
