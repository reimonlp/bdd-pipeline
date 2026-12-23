import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ejecutarDesacoplado, lineasDesde, seccionDelSpec } from '../src/mcp.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/mi-feature.md';
let principal: string;
let worktree: string;

type Respuesta = { id?: unknown; result?: Record<string, unknown> & { structuredContent?: Record<string, unknown>; content?: { text: string }[] }; error?: { code: number; message: string } };

/** One server session: the requests (objects or raw lines), in order; the answers it wrote, by line. */
function sesion(mensajes: (object | string)[], cwd = principal, env: NodeJS.ProcessEnv = {}): { codigo: number | null; respuestas: Respuesta[]; stdout: string } {
	const entorno: NodeJS.ProcessEnv = { ...process.env, ...env };
	if (!env.BDD_PIPELINE_CONFIG) delete entorno.BDD_PIPELINE_CONFIG;
	const input = mensajes.map((m, i) => (typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...m }))).join('\n');
	const r = spawnSync(process.execPath, [CLI, 'mcp'], { cwd, input: `${input}\n`, encoding: 'utf8', env: entorno, timeout: 60_000 });
	return { codigo: r.status, respuestas: r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Respuesta), stdout: r.stdout };
}

const llamar = (name: string, args: Record<string, unknown> = {}) => ({ method: 'tools/call', params: { name, arguments: args } });
const unaLlamada = (name: string, args: Record<string, unknown> = {}, cwd = principal) => sesion([llamar(name, args)], cwd).respuestas[0];

function commitDe(checkout: string, rol: string, archivo: string, firma = FIRMA): string {
	writeFileSync(join(checkout, archivo), `${rol} ${Math.random()}\n`);
	git(checkout, 'add', '-A');
	git(checkout, 'commit', '-q', '-m', `Cambio de ${rol}\n\nBy ${rol}.\n\n${firma}`);
	return git(checkout, 'rev-parse', 'HEAD');
}

beforeEach(() => {
	const raiz = directorioTemporal();
	principal = join(raiz, 'app');
	worktree = join(raiz, 'app-wt');
	repoNuevo(principal);
	const ejemplo = configEjemplo();
	const roles = { ...(ejemplo.roles as object), implementation: ['core', 'qa'], parallel: undefined, handoff: {}, withSurface: [], fixedSurfaces: {} };
	const gate = { ...(ejemplo.gate as object), manifests: [], steps: { tests: { command: 'test ! -f "$FALLA" || { echo "falla de tests"; exit 1; }' } }, roles: Object.fromEntries(['analyst', 'spec-writer', 'gherkin-writer', 'core', 'qa'].map((r) => [r, { steps: ['tests'] }])) };
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(ejemplo.paths as object), mainCheckout: principal, worktree, spec: 'docs/spec.md' }, roles, gate, branches: { integration: 'v2', worktree: 'wt/x' } }));
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '## Reglas\nTexto de reglas.\n### `start`: begin a feature\nTexto de start.\n#### Detalle\nTexto del detalle.\n### `sync`\nTexto de sync.\n## Otra parte\nTexto de otra parte.\n');
	writeFileSync(join(principal, PAQUETE), '# mi-feature\n\n## Specs\n- **S1** (§1): «regla»\n\n## Artifacts\n- `features/mi-feature.feature`\n');
	writeFileSync(join(principal, '.gitignore'), 'tmp/\nbdd-pipeline.config.json\n');
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'base');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt/x', worktree);
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
});

describe('mcp: the protocol', () => {
	it('takes no arguments', () => {
		const r = spawnSync(process.execPath, [CLI, 'mcp', 'estado'], { encoding: 'utf8' });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('uso: bdd-pipeline mcp');
	});

	it('exits 0 printing nothing when its input closes', () => {
		const r = sesion([]);
		expect(r.codigo).toBe(0);
		expect(r.stdout).toBe('');
	});

	it('answers initialize with a supported version, its identity, capabilities and instructions', () => {
		const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
		const [conocida, desconocida] = sesion([
			{ method: 'initialize', params: { protocolVersion: '2024-11-05' } },
			{ method: 'initialize', params: { protocolVersion: '2099-01-01' } }
		]).respuestas;
		expect(conocida.result).toMatchObject({ protocolVersion: '2024-11-05', serverInfo: { name: 'bdd-pipeline', version }, capabilities: { tools: {}, resources: {} } });
		expect(desconocida.result?.protocolVersion).toBe('2025-06-18');
		for (const palabra of ['start', 'next', 'gate', 'skip', 'sync', 'abort', 'aprob']) expect(conocida.result?.instructions).toContain(palabra);
	});

	it('answers ping, -32601 for an unknown method, -32700 for a line that is not JSON, and nothing to a notification', () => {
		const { respuestas } = sesion([{ method: 'ping' }, '{"jsonrpc":"2.0","method":"notifications/inventada"}', '{ roto', { method: 'prompts/list' }, { method: 'ping' }]);
		expect(respuestas).toHaveLength(4);
		expect(respuestas[0].result).toEqual({});
		expect(respuestas[1].error?.code).toBe(-32700);
		expect(respuestas[2].error?.code).toBe(-32601);
		expect(respuestas[3].result).toEqual({});
	});

	it('lists the tools, the resources and the progress template, even without a config', () => {
		const sinConfig = directorioTemporal();
		const [tools, recursos, plantillas] = sesion([{ method: 'tools/list' }, { method: 'resources/list' }, { method: 'resources/templates/list' }], sinConfig).respuestas;
		expect((tools.result?.tools as { name: string }[]).map((t) => t.name)).toEqual(['estado', 'paquete', 'spec', 'gates', 'etas', 'progreso', 'next', 'gate', 'skip', 'reopen', 'merge', 'audit', 'doctor', 'start', 'sync']);
		expect((recursos.result?.resources as { uri: string }[]).map((r) => r.uri)).toEqual(['bdd-pipeline://estado', 'bdd-pipeline://paquete', 'bdd-pipeline://spec', 'bdd-pipeline://gates', 'bdd-pipeline://etas']);
		expect((plantillas.result?.resourceTemplates as { uriTemplate: string }[]).map((r) => r.uriTemplate)).toEqual(['bdd-pipeline://progreso/{rol}']);
	});

	it('a call that needs the config, without one, is a protocol error with the CLI message', () => {
		const sinConfig = directorioTemporal();
		const { respuestas } = sesion([llamar('estado'), llamar('next'), { method: 'resources/read', params: { uri: 'bdd-pipeline://estado' } }], sinConfig);
		for (const r of respuestas) {
			expect(r.error?.code).toBe(-32602);
			expect(r.error?.message).toMatch(/^bdd-pipeline: no encontré bdd-pipeline\.config\.json/);
		}
	});

	it('an unknown tool is -32601; an invalid parameter is -32602', () => {
		const { respuestas } = sesion([llamar('abort'), llamar('gate', { rol: 'nadie' }), llamar('gate', { rol: 3 }), llamar('next', { opus: 'si' }), llamar('start', { feature: 'Mi_Feature' }), llamar('progreso', { rol: 'core', desde: 'mucho' })]);
		expect(respuestas[0].error?.code).toBe(-32601);
		for (const r of respuestas.slice(1)) expect(r.error?.code).toBe(-32602);
		expect(respuestas[4].error?.message).toBe('uso: bdd-pipeline start <feature> [pedido]');
	});
});

describe('mcp: reads', () => {
	it('estado is what status prints, wherever the session started in the project', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const status = spawnSync(process.execPath, [CLI, 'status'], { cwd: principal, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: '' } }).stdout;
		const r = unaLlamada('estado', {}, join(principal, 'docs'));
		expect(r.result?.content?.[0].text).toBe(status);
		expect(r.result?.structuredContent?.feature).toBe('mi-feature');
	});

	it('estado says in its data that there is no active feature, for the clients that show only the data', () => {
		const sinFeature = unaLlamada('estado').result;
		expect(sinFeature?.structuredContent?.mensaje).toBe('No hay feature activa en tmp/paquete-actual.');
		expect(sinFeature?.structuredContent?.feature).toBeUndefined();
		expect(sinFeature?.content?.[0].text).toBe('\n=== BDD Pipeline Status ===\nNo hay feature activa en tmp/paquete-actual.\nPara iniciar una feature: bdd-pipeline start <feature> "<pedido>".\n\n');
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		expect(unaLlamada('estado').result?.structuredContent).not.toHaveProperty('mensaje');
	});

	it('the resource carries the same data as the tool', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const [tool, recurso] = sesion([llamar('paquete'), { method: 'resources/read', params: { uri: 'bdd-pipeline://paquete' } }]).respuestas;
		const contenido = (recurso.result?.contents as { mimeType: string; text: string }[])[0];
		expect(contenido.mimeType).toBe('application/json');
		expect(JSON.parse(contenido.text)).toEqual(tool.result?.structuredContent);
		expect(tool.result?.structuredContent).toEqual({ paquete: PAQUETE, texto: readFileSync(join(principal, PAQUETE), 'utf8') });
	});

	it('paquete follows the worktree feature, and the main checkout one with especificacion', () => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/a.md\n');
		writeFileSync(join(principal, 'docs/pipeline/paquetes/a.md'), '# a\n');
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const [porDefecto, especificacion] = sesion([llamar('paquete'), llamar('paquete', { especificacion: true })]).respuestas;
		expect(porDefecto.result?.structuredContent?.paquete).toBe('docs/pipeline/paquetes/a.md');
		expect(especificacion.result?.structuredContent?.paquete).toBe(PAQUETE);
	});

	it('spec gives the whole file, or a section up to the next heading of the same or a higher level', () => {
		const texto = readFileSync(join(principal, 'docs/spec.md'), 'utf8');
		expect(unaLlamada('spec').result?.structuredContent).toEqual({ archivo: 'docs/spec.md', seccion: null, texto });
		expect(seccionDelSpec(texto, 'Reglas')).toContain('Texto de sync.');
		expect(seccionDelSpec(texto, 'Reglas')).not.toContain('Texto de otra parte.');
		expect(seccionDelSpec(texto, '### `start`: begin a feature')).toBe('### `start`: begin a feature\nTexto de start.\n#### Detalle\nTexto del detalle.\n');
		expect(seccionDelSpec(texto, 'Texto de start.')).toBeUndefined();
		// The backticks are ignored on either side: in the heading, and in the text asked for.
		const start = seccionDelSpec(texto, '`start`: begin a feature');
		const sinBackticks = unaLlamada('spec', { seccion: 'start: begin a feature' }).result;
		expect(sinBackticks?.structuredContent).toEqual({ archivo: 'docs/spec.md', seccion: 'start: begin a feature', texto: start });
		expect(sinBackticks?.content?.[0].text).toBe(start);
		expect(seccionDelSpec(texto, '`Reglas`')).toBe(seccionDelSpec(texto, 'Reglas'));
		expect(seccionDelSpec('```\n# no\n```\n# sí\nx\n', 'no')).toBeUndefined();
		const error = unaLlamada('spec', { seccion: 'Nada' }).error;
		expect(error?.message).toBe('no encontré la sección «Nada» en docs/spec.md');
	});

	it('progreso returns complete lines from a byte cursor, and restarts past the end', () => {
		const log = Buffer.from('10:02 core: tests\n10:09 core: mutación\n10:15 core: cr');
		expect(lineasDesde(log, 0)).toEqual({ lineas: ['10:02 core: tests', '10:09 core: mutación'], cursor: 40 });
		expect(lineasDesde(log, 18)).toEqual({ lineas: ['10:09 core: mutación'], cursor: 40 });
		expect(lineasDesde(log, 40)).toEqual({ lineas: [], cursor: 40 });
		expect(lineasDesde(log, 1000)).toEqual({ lineas: ['10:02 core: tests', '10:09 core: mutación'], cursor: 40, reiniciado: true });
	});

	it('progreso returns only the lines of the role, and a line that names none goes with the role before it', () => {
		const lineas = ['10:02 core: tests', '10:04 qa: steps', '10:05 mutate src/a.ts: 1/2 mutantes', '10:06 core: crap', '10:07 mutate src/a.ts: 2/2 mutantes'];
		const log = `${lineas.join('\n')}\n`;
		writeFileSync(join(worktree, 'tmp/progreso.log'), log);
		const hastaMutate = Buffer.byteLength(`${lineas.slice(0, 4).join('\n')}\n`);
		const leer = (args: Record<string, unknown>) => llamar('progreso', args);
		const [core, qa, desdeMutate, nadaNuevo, reiniciado] = sesion([leer({ rol: 'core' }), leer({ rol: 'qa' }), leer({ rol: 'core', desde: hastaMutate }), leer({ rol: 'qa', desde: hastaMutate }), leer({ rol: 'qa', desde: 9999 })]).respuestas;
		const cursor = Buffer.byteLength(log);
		expect(core.result?.structuredContent).toEqual({ rol: 'core', lineas: [lineas[0], lineas[3], lineas[4]], cursor });
		expect(core.result?.content?.[0].text).toBe(`${lineas[0]}\n${lineas[3]}\n${lineas[4]}\n`);
		expect(qa.result?.structuredContent).toEqual({ rol: 'qa', lineas: [lineas[1], lineas[2]], cursor });
		// The role is known from the lines before the cursor, and the cursor moves past the other roles' lines.
		expect(desdeMutate.result?.structuredContent).toEqual({ rol: 'core', lineas: [lineas[4]], cursor });
		expect(nadaNuevo.result?.structuredContent).toEqual({ rol: 'qa', lineas: [], cursor });
		expect(reiniciado.result?.structuredContent).toEqual({ rol: 'qa', lineas: [lineas[1], lineas[2]], cursor, reiniciado: true });
	});

	it('progreso gives to no role the lines before the first one that names a role', () => {
		writeFileSync(join(worktree, 'tmp/progreso.log'), '10:01 mutate src/a.ts: 1/2 mutantes\n10:02 core: tests\n');
		expect(unaLlamada('progreso', { rol: 'core' }).result?.structuredContent?.lineas).toEqual(['10:02 core: tests']);
	});

	it('progreso keeps of each mutate run only the last count of each file', () => {
		const cuenta = (archivo: string, hechos: number, total: number, vivos = 0) => `10:03 mutate ${archivo}: ${hechos}/${total} mutantes (${hechos - vivos} muertos, ${vivos} vivos)`;
		const lineas = [
			'10:02 core: mutación',
			cuenta('src/a.ts', 1, 3),
			cuenta('src/b.ts', 1, 2),
			cuenta('src/a.ts', 2, 3),
			cuenta('src/b.ts', 2, 2, 1),
			cuenta('src/a.ts', 3, 3),
			// Counting again from 1 is another run, and so is another total.
			cuenta('src/a.ts', 1, 3),
			cuenta('src/a.ts', 2, 3),
			cuenta('src/a.ts', 3, 4),
			'10:04 core: matar el vivo',
			cuenta('src/a.ts', 4, 4)
		];
		const log = `${lineas.join('\n')}\n`;
		writeFileSync(join(worktree, 'tmp/progreso.log'), log);
		const cursor = Buffer.byteLength(log);
		const esperadas = [0, 4, 5, 7, 8, 9, 10].map((i) => lineas[i]);
		const [todo, desde] = sesion([llamar('progreso', { rol: 'core' }), llamar('progreso', { rol: 'core', desde: Buffer.byteLength(`${lineas[0]}\n${lineas[1]}\n`) })]).respuestas;
		expect(todo.result?.structuredContent).toEqual({ rol: 'core', lineas: esperadas, cursor });
		expect(todo.result?.content?.[0].text).toBe(`${esperadas.join('\n')}\n`);
		expect(desde.result?.structuredContent).toEqual({ rol: 'core', lineas: esperadas.slice(1), cursor });
	});

	it('progreso reads the log where the role works', () => {
		writeFileSync(join(worktree, 'tmp/progreso.log'), '10:02 core: tests\n');
		writeFileSync(join(principal, 'tmp/progreso.log'), '10:05 analyst: pedido\n');
		const [core, analyst] = sesion([llamar('progreso', { rol: 'core' }), llamar('progreso', { rol: 'analyst' })]).respuestas;
		expect(core.result?.structuredContent).toEqual({ rol: 'core', lineas: ['10:02 core: tests'], cursor: 18 });
		expect(analyst.result?.structuredContent).toEqual({ rol: 'analyst', lineas: ['10:05 analyst: pedido'], cursor: 22 });
	});

	it('gates: what the gate recorded on the current commit of each role, and whether next sees it green', () => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		const core = commitDe(worktree, 'core', 'core.txt');
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), `huella\n${core}\n`);
		let r = unaLlamada('gates');
		expect(r.result?.structuredContent).not.toHaveProperty('mensaje');
		expect(r.result?.content?.[0].text).toBe(`core: verde en ${core.slice(0, 7)} · verde para next\nqa: sin resultado · no verde para next\n`);
		expect((r.result?.structuredContent?.roles as object[])[0]).toEqual({ rol: 'core', estado: 'verde', commit: core, verdeParaNext: true });
		const qa = commitDe(worktree, 'qa', 'qa.txt');
		writeFileSync(join(worktree, 'tmp/gate-rojo-qa'), JSON.stringify({ huella: 'h', falla: 'GATE qa: FALLA en tests\nfalla de tests', commit: qa, paso: 'tests' }));
		r = unaLlamada('gates');
		expect(r.result?.content?.[0].text).toBe(`core: sin resultado · verde para next\nqa: rojo en ${qa.slice(0, 7)} (tests): falla de tests · no verde para next\n`);
		expect((r.result?.structuredContent?.roles as object[])[1]).toEqual({ rol: 'qa', estado: 'rojo', commit: qa, paso: 'tests', mensaje: 'falla de tests', verdeParaNext: false });
	});

	it('gates of a feature only in specification lists the specification roles', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const analyst = commitDe(principal, 'analyst', PAQUETE);
		writeFileSync(join(principal, 'tmp/gate-verde-analyst'), `huella\n${analyst}\n`);
		expect(unaLlamada('gates').result?.content?.[0].text).toBe(`analyst: verde en ${analyst.slice(0, 7)} · verde para next\nspec-writer: sin resultado · no verde para next\ngherkin-writer: sin resultado · no verde para next\n`);
	});

	it('etas is eta, an empty line and the ETA lines of status', () => {
		const eta = spawnSync(process.execPath, [CLI, 'eta', 'core'], { cwd: principal, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: '' } }).stdout;
		const r = unaLlamada('etas', { rol: 'core' });
		expect(r.result?.content?.[0].text).toBe(`${eta}\n`);
		expect(unaLlamada('etas', { rol: 'nadie' }).error?.code).toBe(-32602);
	});

	it('a read writes nothing', () => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const antes = spawnSync('bash', ['-c', `find ${principal} ${worktree} -newer ${join(principal, 'docs/spec.md')} -type f | grep -v '/.git/' | sort`], { encoding: 'utf8' }).stdout;
		sesion([llamar('estado'), llamar('paquete'), llamar('spec'), llamar('gates'), llamar('etas'), llamar('progreso', { rol: 'core' })]);
		const despues = spawnSync('bash', ['-c', `find ${principal} ${worktree} -newer ${join(principal, 'docs/spec.md')} -type f | grep -v '/.git/' | sort`], { encoding: 'utf8' }).stdout;
		expect(despues).toBe(antes);
		expect(existsSync(join(worktree, 'tmp/base-de-feature'))).toBe(false);
	});
});

describe('mcp: action tools', () => {
	beforeEach(() => {
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	});

	it('gate runs where the role works, whatever the session directory, and records its green stamp', () => {
		const core = commitDe(worktree, 'core', 'core.txt');
		const r = unaLlamada('gate', { rol: 'core' }, join(principal, 'docs'));
		expect(r.result?.structuredContent).toMatchObject({ ok: true, codigo: 0, rol: 'core' });
		expect(r.result?.content?.[0].text).toContain('GATE core: OK');
		expect(r.result?.structuredContent?.texto).toBe(r.result?.content?.[0].text);
		expect(readFileSync(join(worktree, 'tmp/gate-verde-core'), 'utf8').split('\n')[1]).toBe(core);
	});

	it('a failing gate is a normal result with its step', () => {
		commitDe(worktree, 'core', 'core.txt');
		writeFileSync(join(principal, 'falla'), '');
		const r = sesion([llamar('gate', { rol: 'core' })], principal, { FALLA: join(principal, 'falla') }).respuestas[0];
		expect(r.error).toBeUndefined();
		expect(r.result?.structuredContent).toMatchObject({ ok: false, codigo: 1, rol: 'core', paso: 'tests' });
		expect(r.result?.content?.[0].text).toContain('GATE core: FALLA en tests');
	});

	it('a gate that fails before its steps has no step', () => {
		commitDe(worktree, 'core', 'core.txt', '');
		const r = unaLlamada('gate', { rol: 'core' });
		expect(r.result?.structuredContent).toMatchObject({ ok: false, codigo: 1 });
		expect(r.result?.structuredContent).not.toHaveProperty('paso');
	});

	it('next returns its decision as data and prints what the CLI prints', () => {
		const r = unaLlamada('next');
		expect(r.result?.structuredContent).toMatchObject({ ok: true, codigo: 0, accion: 'rol', feature: 'mi-feature' });
		expect((r.result?.structuredContent?.roles as { rol: string }[])[0].rol).toBe('core');
		expect(r.result?.content?.[0].text).toContain('SIGUIENTE: core');
	});

	it('a refused precondition is a normal result', () => {
		const r = unaLlamada('sync');
		expect(r.result?.structuredContent).toMatchObject({ ok: false, codigo: 1 });
		expect(r.result?.content?.[0].text).toContain('bdd-pipeline sync: la cadena de mi-feature no terminó (falta core).');
	});

	it('start creates and activates the feature', () => {
		writeFileSync(join(principal, 'docs/pipeline/paquete.plantilla.md'), '# <feature>\n\n## Log\n\n- L1 (<date>): x\n');
		const r = unaLlamada('start', { feature: 'otra', pedido: 'exportar' });
		expect(r.result?.structuredContent).toMatchObject({ ok: true, codigo: 0, feature: 'otra', creado: true });
		expect(readFileSync(join(principal, 'tmp/paquete-actual'), 'utf8')).toBe('docs/pipeline/paquetes/otra.md\n');
	});
});

describe('mcp: a detached command', () => {
	/** Where the commands leave their output: each test file has a temporary directory of its own. */
	const carpetas = () => readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-mcp-'));

	it('returns its exit code, everything it printed in order and the data it published', async () => {
		const r = await ejecutarDesacoplado(['bash', '-c', 'echo uno; echo dos >&2; echo tres; echo \'{"a":1}\' > "$BDD_PIPELINE_DATOS"; exit 4'], principal, process.env);
		expect(r).toEqual({ codigo: 4, texto: 'uno\ndos\ntres\n', datos: { a: 1 } });
	});

	it('past the wait it answers that it is still running, and the command runs to its end', async () => {
		const marca = join(principal, 'terminó');
		const r = await ejecutarDesacoplado(['bash', '-c', `sleep 1; touch ${marca}`], principal, process.env, 100);
		expect(r).toEqual({ texto: '', enCurso: true });
		expect(existsSync(marca)).toBe(false);
		expect(carpetas()).toHaveLength(1);
		await new Promise((resolver) => setTimeout(resolver, 1500));
		expect(existsSync(marca)).toBe(true);
		expect(carpetas()).toEqual([]);
		appendFileSync(marca, '');
	});
});
