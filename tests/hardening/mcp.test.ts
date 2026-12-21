import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { accion, atenderLinea, ejecutarDesacoplado, lineasDesde, responder } from '../../src/mcp.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, git, repoNuevo } from '../apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/mi-feature.md';
let principal: string;
let worktree: string;

type Resultado = { structuredContent?: Record<string, unknown>; content?: { text: string }[] };
type Respuesta = { id?: unknown; result?: Resultado; error?: { code: number; message: string } };

/** One server session in `cwd`: the answers to the tool calls, in order. */
function llamadas(cwd: string, ...tools: [string, Record<string, unknown>][]): Respuesta[] {
	const entorno: NodeJS.ProcessEnv = { ...process.env };
	delete entorno.BDD_PIPELINE_CONFIG;
	const input = tools.map(([name, args], i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name, arguments: args } })).join('\n');
	const r = spawnSync(process.execPath, [CLI, 'mcp'], { cwd, input: `${input}\n`, encoding: 'utf8', env: entorno, timeout: 60_000 });
	return r.stdout
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l) as Respuesta);
}

/** What the CLI prints (stdout then stderr) running `args` in `cwd` with the project's config. */
function cli(cwd: string, ...args: string[]): { codigo: number | null; texto: string } {
	const entorno: NodeJS.ProcessEnv = { ...process.env, BDD_PIPELINE_CONFIG: join(principal, 'bdd-pipeline.config.json') };
	const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: entorno });
	return { codigo: r.status, texto: `${r.stdout}${r.stderr}` };
}

beforeEach(() => {
	const raiz = directorioTemporal();
	principal = join(raiz, 'app');
	worktree = join(raiz, 'app-wt');
	repoNuevo(principal);
	const ejemplo = configEjemplo();
	const roles = { ...(ejemplo.roles as object), implementation: ['core', 'qa'], parallel: undefined, handoff: {}, withSurface: [], fixedSurfaces: {} };
	const gate = { ...(ejemplo.gate as object), manifests: [], steps: { tests: { command: 'true' } }, roles: Object.fromEntries(['analyst', 'spec-writer', 'gherkin-writer', 'core', 'qa'].map((r) => [r, { steps: ['tests'] }])) };
	escribirConfig(join(principal, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(ejemplo.paths as object), mainCheckout: principal, worktree, spec: 'docs/spec.md' }, roles, gate, branches: { integration: 'v2', worktree: 'wt/x' } }));
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '## Reglas\nTexto.\n');
	writeFileSync(join(principal, PAQUETE), '# mi-feature\n\n## Specs\n- **S1** (§1): «regla»\n\n## Artifacts\n- `features/mi-feature.feature`\n');
	writeFileSync(join(principal, '.gitignore'), 'tmp/\nbdd-pipeline.config.json\n');
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'base');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt/x', worktree);
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
});

describe('mcp: las tools de acción devuelven lo que imprime la CLI', () => {
	it('skip corre en el worktree compartido y su rechazo es un resultado normal', () => {
		const esperado = cli(worktree, 'skip', 'qa');
		const [r] = llamadas(join(principal, 'docs'), ['skip', { rol: 'qa' }]);
		expect(r.error).toBeUndefined();
		expect(r.result?.structuredContent).toMatchObject({ ok: false, codigo: esperado.codigo, rol: 'qa', texto: esperado.texto });
		expect(r.result?.content?.[0].text).toBe(esperado.texto);
	});

	it('reopen y audit devuelven el código y el texto del comando', () => {
		const [reopen, audit] = llamadas(principal, ['reopen', { rol: 'nadie' }], ['audit', { paquete: 'docs/pipeline/paquetes/no-existe.md' }]);
		expect(reopen.error?.code).toBe(-32602);
		const esperado = cli(principal, 'audit', 'docs/pipeline/paquetes/no-existe.md');
		expect(audit.error).toBeUndefined();
		expect(audit.result?.structuredContent).toMatchObject({ ok: esperado.codigo === 0, codigo: esperado.codigo, texto: esperado.texto });
		expect(audit.result?.content?.[0].text).toBe(esperado.texto);
	});

	it('reopen de un rol de implementación devuelve un resultado con el código del comando', () => {
		const [r] = llamadas(principal, ['reopen', { rol: 'qa' }]);
		expect(r.error).toBeUndefined();
		expect(typeof r.result?.structuredContent?.codigo).toBe('number');
		expect(r.result?.structuredContent?.texto).toBe(r.result?.content?.[0].text);
		expect(r.result?.content?.[0].text).not.toBe('');
	});
});

describe('mcp: el gate de una tool de acción', () => {
	it('con el bloqueo de otro gate vivo, es un resultado normal con codigo 3 y bloqueado', () => {
		writeFileSync(join(worktree, 'tmp/gate.lock'), JSON.stringify({ pid: process.pid, role: 'qa', since: Date.now() }));
		const [r] = llamadas(principal, ['gate', { rol: 'core' }]);
		expect(r.error).toBeUndefined();
		expect(r.result?.structuredContent).toMatchObject({ ok: false, codigo: 3, bloqueado: true, rol: 'core' });
		const sinBloqueo = llamadas(principal, ['skip', { rol: 'qa' }])[0];
		expect(sinBloqueo.result?.structuredContent).not.toHaveProperty('bloqueado');
	});

	it('pasada la espera responde que sigue corriendo, y el gate termina y deja su sello', async () => {
		const ruta = join(principal, 'bdd-pipeline.config.json');
		const crudo = JSON.parse(readFileSync(ruta, 'utf8'));
		crudo.gate.steps.tests.command = 'sleep 2';
		writeFileSync(ruta, JSON.stringify(crudo));
		writeFileSync(join(worktree, 'a.txt'), 'a\n');
		git(worktree, 'add', '-A');
		git(worktree, 'commit', '-q', '-m', 'Cambio\n\nBy core.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>');
		const r = await accion(cargarConfig(ruta), ['gate', 'core'], worktree, { rol: 'core' }, 300);
		const texto = 'El gate de core sigue corriendo (más de 2 min): su resultado queda en la lectura gates cuando termine.';
		expect(r).toEqual({ datos: { ok: false, enCurso: true, rol: 'core', texto }, texto });
		const sello = join(worktree, 'tmp/gate-verde-core');
		for (let i = 0; i < 100 && !existsSync(sello); i++) await new Promise((listo) => setTimeout(listo, 100));
		expect(readFileSync(sello, 'utf8').split('\n')[1]).toBe(git(worktree, 'rev-parse', 'HEAD'));
	});

	it('el comando corre en su propio grupo de procesos, para sobrevivir a la sesión', async () => {
		const r = await ejecutarDesacoplado(['bash', '-c', 'echo "$$ $(ps -o pgid= -p $$)"'], principal, process.env);
		const [pid, grupo] = r.texto.trim().split(/\s+/);
		expect(grupo).toBe(pid);
	});
});

describe('mcp: spec, gates y progreso, casos límite', () => {
	it('spec con una sección la da hasta el final del archivo cuando es la última', () => {
		writeFileSync(join(principal, 'docs/spec.md'), '## Reglas\nTexto.\n## Última\nFinal.\n');
		const [r] = llamadas(principal, ['spec', { seccion: '## Última' }]);
		expect(r.result?.structuredContent).toEqual({ archivo: 'docs/spec.md', seccion: 'Última', texto: '## Última\nFinal.\n' });
		expect(r.result?.content?.[0].text).toBe('## Última\nFinal.\n');
	});

	it('gates abrevia el commit como lo abrevia git en el checkout del rol', () => {
		git(worktree, 'config', 'core.abbrev', '12');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		git(worktree, 'commit', '-q', '--allow-empty', '-m', 'Cambio\n\nBy core.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>');
		const sha = git(worktree, 'rev-parse', 'HEAD');
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), `huella\n${sha}\n`);
		const [r] = llamadas(principal, ['gates', {}]);
		expect(r.result?.content?.[0].text?.split('\n')[0]).toBe(`core: verde en ${sha.slice(0, 12)} · verde para next`);
	});

	it('progreso de un rol de un grupo paralelo sin su worktree lee el log del worktree compartido', () => {
		const ruta = join(principal, 'bdd-pipeline.config.json');
		const crudo = JSON.parse(readFileSync(ruta, 'utf8'));
		crudo.roles.implementation = ['core', 'qa', 'ui'];
		crudo.roles.parallel = [['qa', 'ui']];
		crudo.gate.roles.ui = { steps: ['tests'] };
		writeFileSync(ruta, JSON.stringify(crudo));
		writeFileSync(join(worktree, 'tmp/progreso.log'), '10:02 qa: tests\n');
		const [r] = llamadas(principal, ['progreso', { rol: 'qa' }]);
		expect(r.result?.structuredContent).toEqual({ rol: 'qa', lineas: ['10:02 qa: tests'], cursor: 16 });
	});
});

describe('mcp: un comando desacoplado no deja nada', () => {
	it('borra la carpeta de su salida al terminar', async () => {
		const antes = process.env.TMPDIR;
		const propio = directorioTemporal();
		process.env.TMPDIR = propio;
		try {
			const r = await ejecutarDesacoplado(['bash', '-c', 'echo hola; echo \'{"a":1}\' > "$BDD_PIPELINE_DATOS"'], principal, process.env);
			expect(r).toEqual({ codigo: 0, texto: 'hola\n', datos: { a: 1 } });
		} finally {
			if (antes === undefined) delete process.env.TMPDIR;
			else process.env.TMPDIR = antes;
		}
		expect(readdirSync(propio)).toEqual([]);
	});
});

describe('mcp: gates sin feature activa', () => {
	it('dice que no hay feature activa en vez de una línea vacía, en el texto y en los datos', () => {
		rmSync(join(worktree, 'tmp/paquete-actual'));
		const [r] = llamadas(principal, ['gates', {}]);
		expect(r.result?.content?.[0].text).toBe('No hay feature activa en tmp/paquete-actual.\n');
		expect(r.result?.structuredContent).toEqual({ paquete: null, roles: [], mensaje: 'No hay feature activa en tmp/paquete-actual.' });
	});
});

describe('mcp: lecturas, casos límite', () => {
	it('etas da la ETA de cada rol que status muestra con una', () => {
		const [estado, etas] = llamadas(principal, ['estado', {}], ['etas', {}]);
		const datos = estado.result?.structuredContent as { especificacion: { rol: string; eta?: string }[]; implementacion: { rol: string; eta?: string }[] };
		const conEta = [...datos.especificacion, ...datos.implementacion].filter((l) => l.eta !== undefined).map((l) => [l.rol, l.eta]);
		expect(conEta).toContainEqual(['core', 'sin historial']);
		expect(etas.result?.structuredContent?.etaPorRol).toEqual(Object.fromEntries(conEta));
	});

	it('progreso con el cursor justo al final del log no da nada ni reinicia', () => {
		const log = Buffer.from('10:02 core: tests\n');
		expect(lineasDesde(log, log.length)).toEqual({ lineas: [], cursor: log.length });
		expect(lineasDesde(log, log.length + 1)).toEqual({ lineas: ['10:02 core: tests'], cursor: log.length, reiniciado: true });
	});

	it('progreso devuelve una línea vacía al principio del log como línea', () => {
		expect(lineasDesde(Buffer.from('\nincompleta'), 0)).toEqual({ lineas: [''], cursor: 1 });
	});
});

describe('mcp: el protocolo, casos límite', () => {
	it('solo las lecturas se anuncian de solo lectura', async () => {
		const { tools } = (await responder('tools/list', {})) as { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
		const lecturas = tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
		expect(lecturas).toEqual(['estado', 'paquete', 'spec', 'gates', 'etas', 'progreso']);
		expect(tools.filter((t) => t.annotations.readOnlyHint === false).map((t) => t.name)).toEqual(['next', 'gate', 'skip', 'reopen', 'merge', 'audit', 'doctor', 'start', 'sync']);
	});

	it('una tool que no es lectura no es un recurso', async () => {
		for (const uri of ['bdd-pipeline://next', 'bdd-pipeline://progreso', 'bdd-pipeline://sync']) {
			await expect(responder('resources/read', { uri })).rejects.toMatchObject({ codigo: -32602, message: `no hay un recurso ${uri}` });
		}
	});

	it('una llamada sin arguments, o con arguments null, se toma como sin argumentos', async () => {
		const sinArgumentos = await atenderLinea(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start' } }));
		const nulos = await atenderLinea(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'start', arguments: null } }));
		expect(sinArgumentos).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'uso: bdd-pipeline start <feature> [pedido]' } });
		expect(nulos).toEqual({ jsonrpc: '2.0', id: 2, error: { code: -32602, message: 'uso: bdd-pipeline start <feature> [pedido]' } });
	});

	it('un pedido sin params, o con params null, se responde como con params vacíos', async () => {
		for (const pedido of [{ jsonrpc: '2.0', id: 7, method: 'initialize' }, { jsonrpc: '2.0', id: 7, method: 'initialize', params: null }]) {
			const r = (await atenderLinea(JSON.stringify(pedido))) as { id: number; result: { protocolVersion: string } };
			expect(r.id).toBe(7);
			expect(r.result.protocolVersion).toBe('2025-06-18');
		}
	});

	it('un parámetro de otro tipo dice qué tipo espera', async () => {
		const llamada = async (name: string, args: object) => ((await atenderLinea(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))) as { error: { code: number; message: string } }).error;
		expect(await llamada('start', { feature: 3 })).toEqual({ code: -32602, message: 'el parámetro feature tiene que ser un texto' });
		expect(await llamada('paquete', { especificacion: 'si' })).toEqual({ code: -32602, message: 'el parámetro especificacion tiene que ser true o false' });
		expect(await llamada('etas', { ultimas: 1.5 })).toEqual({ code: -32602, message: 'el parámetro ultimas tiene que ser un entero' });
	});

	it('una línea null es una notificación: no tiene respuesta', async () => {
		expect(await atenderLinea('null')).toBeUndefined();
	});

	it('un error que no es del protocolo es un error interno -32603', async () => {
		const r = await atenderLinea(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'bdd-pipeline://progreso/%E0%A4%A' } }));
		expect(r).toMatchObject({ jsonrpc: '2.0', id: 3, error: { code: -32603 } });
	});

	it('main resuelve 0 cuando se cierra la entrada, después de responder', () => {
		const programa = `import('${join(process.cwd(), 'src/mcp.ts')}').then(async (m) => { const codigo = await m.main([]); process.stderr.write('codigo=' + codigo); });`;
		const r = spawnSync(process.execPath, ['--input-type=module', '-e', programa], { input: '{"jsonrpc":"2.0","id":1,"method":"ping"}\n', encoding: 'utf8' });
		expect(r.stdout).toBe('{"jsonrpc":"2.0","id":1,"result":{}}\n');
		expect(r.stderr).toBe('codigo=0');
	});
});
