// Steps of the MCP features: one `bdd-pipeline mcp` process per session, kept across the scenario's steps, spoken to by hand over stdio.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commitDe, expandir, instantanea } from './contexto.ts';
import { cerrarPendientes, CLI, ENTORNO_GIT, raizDelCheckout, registrarCierre, scenarioDir, type StepDefinition, type World } from './world.ts';

export interface Mensaje {
	jsonrpc?: string;
	id?: number | string | null;
	method?: string;
	result?: Record<string, any>;
	error?: { code: number; message: string };
}

export interface SesionMcp {
	pid: number;
	entrada: number;
	salida: string;
	errores: string;
	/** Bytes of the output file already split into lines. */
	leidos: number;
	/** Every line the server wrote to stdout, as written. */
	lineas: string[];
	/** Messages read and not yet taken. */
	cola: Mensaje[];
	id: number;
	inicializacion?: Mensaje;
}

const VERSION = (JSON.parse(readFileSync(join(raizDelCheckout(), 'package.json'), 'utf8')) as { version: string }).version;
const ESPERA_MS = 30_000;
const ESPERA_DE_UNA_TOOL_MS = 150_000;

const dormir = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function vivo(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
	} catch {
		return false;
	}
}

/** The scenario that opened the last session: the next one to open a session closes the servers it left. */
let mundoDeLaSesion: World | undefined;

function abrirSesion(world: World, cwd: string, env: Record<string, string> = {}): SesionMcp {
	if (mundoDeLaSesion !== world) cerrarPendientes();
	mundoDeLaSesion = world;
	const dir = scenarioDir('bdd-pipeline-acceptance-mcp-');
	const fifo = join(dir, 'entrada');
	const mk = spawnSync('mkfifo', [fifo]);
	if (mk.status !== 0) throw new Error(`mkfifo salió con ${mk.status}: ${mk.stderr}`);
	// Read-write here, so the scenario's writes never block; read-only in the server, so it sees the end of its input
	// and exits when whoever runs the scenario closes the session or dies.
	const entrada = openSync(fifo, 'r+');
	const fdEntrada = openSync(fifo, 'r');
	const salida = join(dir, 'salida');
	const errores = join(dir, 'errores');
	const fdSalida = openSync(salida, 'a');
	const fdErrores = openSync(errores, 'a');
	const base = { ...process.env };
	delete base.BDD_PIPELINE_CONFIG;
	delete base.CLAUDE_PROJECT_DIR;
	delete base.BDD_PIPELINE_DEADLINE;
	const hijo = spawn(CLI, ['mcp'], { cwd, env: { ...base, ...ENTORNO_GIT, ...env }, stdio: [fdEntrada, fdSalida, fdErrores], detached: true });
	hijo.unref();
	closeSync(fdEntrada);
	closeSync(fdSalida);
	closeSync(fdErrores);
	const sesion: SesionMcp = { pid: hijo.pid as number, entrada, salida, errores, leidos: 0, lineas: [], cola: [], id: 0 };
	registrarCierre(() => {
		try {
			process.kill(-sesion.pid, 'SIGKILL');
		} catch {
			// Already gone.
		}
		try {
			closeSync(entrada);
		} catch {
			// Already closed.
		}
	});
	world.sesion = sesion;
	return sesion;
}

function enviarLinea(sesion: SesionMcp, linea: string): void {
	writeSync(sesion.entrada, `${linea}\n`);
}

function enviar(sesion: SesionMcp, mensaje: object): void {
	enviarLinea(sesion, JSON.stringify({ jsonrpc: '2.0', ...mensaje }));
}

/** Moves the complete lines the server wrote since the last look into the queue. */
function recoger(sesion: SesionMcp): void {
	const contenido = existsSync(sesion.salida) ? readFileSync(sesion.salida) : Buffer.alloc(0);
	const nuevo = contenido.subarray(sesion.leidos);
	const fin = nuevo.lastIndexOf(0x0a);
	if (fin < 0) return;
	sesion.leidos += fin + 1;
	for (const linea of nuevo.subarray(0, fin).toString('utf8').split('\n')) {
		sesion.lineas.push(linea);
		let mensaje: Mensaje;
		try {
			mensaje = JSON.parse(linea) as Mensaje;
		} catch {
			throw new Error(`el servidor escribió en stdout una línea que no es JSON: ${JSON.stringify(linea)}`);
		}
		sesion.cola.push(mensaje);
	}
}

function falla(sesion: SesionMcp, texto: string): Error {
	const errores = existsSync(sesion.errores) ? readFileSync(sesion.errores, 'utf8') : '';
	return new Error(`${texto}${errores ? `\nstderr del servidor:\n${errores}` : ''}`);
}

/** The next message the server writes. */
function siguiente(sesion: SesionMcp, esperaMs: number): Mensaje {
	const limite = Date.now() + esperaMs;
	for (;;) {
		recoger(sesion);
		const mensaje = sesion.cola.shift();
		if (mensaje) return mensaje;
		if (!vivo(sesion.pid)) throw falla(sesion, 'el servidor terminó antes de contestar');
		if (Date.now() > limite) throw falla(sesion, `el servidor no contestó en ${esperaMs} ms`);
		dormir(4);
	}
}

/** Sends a request and returns its answer (what arrives before it stays in the queue's order). */
function pedir(sesion: SesionMcp, metodo: string, params?: object, esperaMs = ESPERA_MS): Mensaje {
	const id = ++sesion.id;
	enviar(sesion, { id, method: metodo, ...(params ? { params } : {}) });
	for (;;) {
		const mensaje = siguiente(sesion, esperaMs);
		if (mensaje.id === id) return mensaje;
	}
}

function iniciar(sesion: SesionMcp, version: string): void {
	sesion.inicializacion = pedir(sesion, 'initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'acceptance', version: '0' } });
	enviar(sesion, { method: 'notifications/initialized' });
}

function sesionDe(world: World): SesionMcp {
	if (!world.sesion) throw new Error('el agente no abrió ninguna sesión MCP');
	return world.sesion;
}

function abrirEn(world: World, cwd: string, version = '2025-06-18', env: Record<string, string> = {}): void {
	const sesion = abrirSesion(world, cwd, env);
	iniciar(sesion, version);
}

/** The arguments of a call: `clave: valor, clave: valor`, `true`/`false` and integers typed, the rest strings. A cell in another shape is a mistake of the scenario, not an empty call. */
export function argumentosDe(texto: string): Record<string, unknown> {
	const argumentos: Record<string, unknown> = {};
	if (texto === '') return argumentos;
	for (const par of texto.split(', ')) {
		const partes = /^([A-Za-z]+): (.*)$/s.exec(par);
		if (!partes) throw new Error(`los argumentos ${JSON.stringify(texto)} no son «clave: valor, clave: valor»`);
		const [, clave, valor] = partes;
		argumentos[clave] = valor === 'true' ? true : valor === 'false' ? false : /^-?\d+$/.test(valor) ? Number(valor) : valor;
	}
	return argumentos;
}

/**
 * A call with arguments names a tool the server lists and only parameters its schema declares: the server ignores an
 * unknown parameter, so a misspelled one would silently call the tool without it.
 */
function exigirDeclarada(sesion: SesionMcp, herramienta: string, argumentos: Record<string, unknown>): void {
	const tools = (pedir(sesion, 'tools/list').result as { tools?: { name: string; inputSchema: { properties: Record<string, unknown> } }[] } | undefined)?.tools ?? [];
	const tool = tools.find((t) => t.name === herramienta);
	if (!tool) throw new Error(`el servidor no tiene una tool ${herramienta}: ${tools.map((t) => t.name).join(', ')}`);
	const sobran = Object.keys(argumentos).filter((clave) => !Object.hasOwn(tool.inputSchema.properties, clave));
	if (sobran.length > 0) throw new Error(`la tool ${herramienta} no declara ${sobran.join(', ')}: ${Object.keys(tool.inputSchema.properties).join(', ')}`);
}

function llamar(world: World, herramienta: string, argumentos: string | undefined): Mensaje {
	if (argumentos !== undefined) exigirDeclarada(sesionDe(world), herramienta, argumentosDe(argumentos));
	const respuesta = pedir(sesionDe(world), 'tools/call', { name: herramienta, ...(argumentos ? { arguments: argumentosDe(argumentos) } : {}) }, ESPERA_DE_UNA_TOOL_MS);
	world.respuesta = respuesta;
	return respuesta;
}

function resultadoDe(world: World): Record<string, any> {
	const respuesta = world.respuesta;
	if (!respuesta) throw new Error('el agente no hizo ninguna llamada');
	if (respuesta.error) throw new Error(`el servidor contestó con un error: ${JSON.stringify(respuesta.error)}`);
	return respuesta.result ?? {};
}

function datosDe(world: World): Record<string, unknown> {
	const resultado = resultadoDe(world);
	if (!resultado.structuredContent || typeof resultado.structuredContent !== 'object') throw new Error(`el resultado no tiene structuredContent: ${JSON.stringify(resultado)}`);
	return resultado.structuredContent as Record<string, unknown>;
}

function textoDe(world: World): string {
	const contenido = resultadoDe(world).content as { type: string; text: string }[] | undefined;
	if (!contenido) throw new Error('el resultado no tiene content');
	return contenido.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

function errorDe(world: World): { code: number; message: string } {
	const respuesta = world.respuesta;
	if (!respuesta) throw new Error('el agente no hizo ninguna petición');
	if (!respuesta.error) throw new Error(`el servidor no contestó con un error: ${JSON.stringify(respuesta.result)}`);
	return respuesta.error;
}

/** What the CLI prints for `bdd-pipeline <args>` in the project right now, stdout and stderr as one stream. */
function salidaDelComando(world: World, comando: string): string {
	const args = comando.replace(/^bdd-pipeline /, '').split(' ');
	const env: NodeJS.ProcessEnv = { ...process.env, ...ENTORNO_GIT };
	delete env.BDD_PIPELINE_CONFIG;
	delete env.CLAUDE_PROJECT_DIR;
	const r = spawnSync('sh', ['-c', '"$0" "$@" 2>&1', CLI, ...args], { cwd: world.dir, encoding: 'utf8', env });
	return r.stdout ?? '';
}

const sinSaltosFinales = (texto: string) => texto.replace(/\n+$/, '');

function comparar(real: string, esperado: string): void {
	if (sinSaltosFinales(real) !== sinSaltosFinales(esperado)) throw new Error(`el texto no es el esperado.\n--- recibido ---\n${real}\n--- esperado ---\n${esperado}`);
}

function lista(texto: string): string[] {
	return texto.split(',').map((e) => e.trim()).filter(Boolean).sort();
}

function exigirLista(real: string[], esperado: string, que: string): void {
	const a = [...real].sort();
	const b = lista(esperado);
	if (!isDeepStrictEqual(a, b)) throw new Error(`${que}: son ${a.join(', ')}; esperaba ${b.join(', ')}`);
}

function valorComoTexto(valor: unknown): string {
	return typeof valor === 'string' ? valor : JSON.stringify(valor);
}

/** The entry of a role in the `gates` read's data: the array of objects with a `rol`. */
function entradaDeGates(world: World, rol: string): Record<string, unknown> {
	const datos = datosDe(world);
	for (const valor of Object.values(datos)) {
		if (!Array.isArray(valor)) continue;
		const entrada = valor.find((e) => typeof e === 'object' && e !== null && (e as { rol?: unknown }).rol === rol);
		if (entrada) return entrada as Record<string, unknown>;
	}
	throw new Error(`la lectura gates no tiene entrada para ${rol}: ${JSON.stringify(datos)}`);
}

function hacerAntes(world: World): void {
	instantanea(world);
}

export const pasosDeMcp: StepDefinition[] = [
	{
		pattern: /^the agent opened an MCP session in the project$/,
		run(world) {
			abrirEn(world, world.dir);
		}
	},
	{
		pattern: /^the agent opened an MCP session in the subdirectory "([^"]+)"$/,
		run(world, subdirectorio) {
			const cwd = join(world.dir, subdirectorio);
			mkdirSync(cwd, { recursive: true });
			abrirEn(world, cwd);
		}
	},
	{
		pattern: /^the agent opened an MCP session in a directory with no bdd-pipeline config$/,
		run(world) {
			abrirEn(world, scenarioDir('bdd-pipeline-acceptance-sin-config-'));
		}
	},
	{
		pattern: /^the agent opened an MCP session in a directory with no bdd-pipeline config, with BDD_PIPELINE_CONFIG set to "([^"]+)"$/,
		run(world, ruta) {
			abrirEn(world, scenarioDir('bdd-pipeline-acceptance-sin-config-'), '2025-06-18', { BDD_PIPELINE_CONFIG: resolve(world.dir, ruta) });
		}
	},
	{
		pattern: /^the agent opens an MCP session asking for the protocol version "([^"]+)"$/,
		run(world, version) {
			abrirEn(world, world.dir, version);
		}
	},
	{
		pattern: /^the agent calls the tool "([^"]+)"$/,
		run(world, herramienta) {
			hacerAntes(world);
			llamar(world, herramienta, undefined);
		}
	},
	{
		pattern: /^the agent calls the tool "([^"]+)" with the arguments "([^"]*)"$/,
		run(world, herramienta, argumentos) {
			hacerAntes(world);
			llamar(world, herramienta, argumentos);
		}
	},
	{
		pattern: /^the agent has already called the tool "([^"]+)"$/,
		run(world, herramienta) {
			llamar(world, herramienta, undefined);
		}
	},
	{
		pattern: /^the agent has already called the tool "([^"]+)" with the arguments "([^"]*)"$/,
		run(world, herramienta, argumentos) {
			llamar(world, herramienta, argumentos);
		}
	},
	{
		pattern: /^the agent reads the resource "([^"]+)"$/,
		run(world, uri) {
			hacerAntes(world);
			world.respuesta = pedir(sesionDe(world), 'resources/read', { uri });
		}
	},
	{
		pattern: /^the agent lists the (tools|resources|resource templates)$/,
		run(world, que) {
			hacerAntes(world);
			const metodo = que === 'tools' ? 'tools/list' : que === 'resources' ? 'resources/list' : 'resources/templates/list';
			world.respuesta = pedir(sesionDe(world), metodo);
		}
	},
	{
		pattern: /^the agent sends a request with the method "([^"]+)"$/,
		run(world, metodo) {
			hacerAntes(world);
			world.respuesta = pedir(sesionDe(world), metodo);
		}
	},
	{
		pattern: /^the agent sends a notification with the method "([^"]+)"$/,
		run(world, metodo) {
			hacerAntes(world);
			enviar(sesionDe(world), { method: metodo });
		}
	},
	{
		pattern: /^the agent sends a line that is not valid JSON$/,
		run(world) {
			hacerAntes(world);
			const sesion = sesionDe(world);
			enviarLinea(sesion, 'esto no es {json');
			world.respuesta = siguiente(sesion, ESPERA_MS);
		}
	},
	{
		pattern: /^the server answers initialize with the protocol version "([^"]+)"$/,
		run(world, version) {
			const real = sesionDe(world).inicializacion?.result?.protocolVersion;
			if (real !== version) throw new Error(`protocolVersion es ${JSON.stringify(real)}, esperaba "${version}"`);
		}
	},
	{
		pattern: /^the server identifies itself as "([^"]+)" with the version of the tool's package\.json$/,
		run(world, nombre) {
			const info = sesionDe(world).inicializacion?.result?.serverInfo;
			if (!isDeepStrictEqual(info, { name: nombre, version: VERSION })) throw new Error(`serverInfo es ${JSON.stringify(info)}, esperaba ${nombre} ${VERSION}`);
		}
	},
	{
		pattern: /^the server declares the capabilities "([^"]+)" and "([^"]+)"$/,
		run(world, uno, otro) {
			const capacidades = sesionDe(world).inicializacion?.result?.capabilities as Record<string, unknown> | undefined;
			for (const capacidad of [uno, otro]) if (!capacidades || !(capacidad in capacidades)) throw new Error(`falta la capacidad ${capacidad}: ${JSON.stringify(capacidades)}`);
		}
	},
	{
		pattern: /^the initialize instructions mention "([^"]+)"$/,
		run(world, texto) {
			const instrucciones = sesionDe(world).inicializacion?.result?.instructions;
			if (typeof instrucciones !== 'string' || !instrucciones.includes(texto)) throw new Error(`las instrucciones no mencionan "${texto}": ${JSON.stringify(instrucciones)}`);
		}
	},
	{
		pattern: /^the server answers with an empty result$/,
		run(world) {
			if (!isDeepStrictEqual(resultadoDe(world), {})) throw new Error(`el resultado no está vacío: ${JSON.stringify(world.respuesta)}`);
		}
	},
	{
		pattern: /^the server answers with the JSON-RPC error (-?\d+)$/,
		run(world, codigo) {
			const error = errorDe(world);
			if (error.code !== Number(codigo)) throw new Error(`el código es ${error.code}, esperaba ${codigo}: ${error.message}`);
		}
	},
	{
		pattern: /^the server answers with a JSON-RPC error$/,
		run(world) {
			errorDe(world);
		}
	},
	{
		pattern: /^the error's message is "([^"]*)"$/,
		run(world, mensaje) {
			const real = errorDe(world).message;
			if (real !== expandir(world, mensaje)) throw new Error(`el mensaje es ${JSON.stringify(real)}, esperaba ${JSON.stringify(mensaje)}`);
		}
	},
	{
		pattern: /^the error's message starts with "([^"]*)"$/,
		run(world, prefijo) {
			const real = errorDe(world).message;
			if (!real.startsWith(prefijo)) throw new Error(`el mensaje es ${JSON.stringify(real)}, esperaba que empezara con ${JSON.stringify(prefijo)}`);
		}
	},
	{
		pattern: /^the server sends no answer$/,
		run(world) {
			const sesion = sesionDe(world);
			// Anything the server wrote for the notification arrives before the answer to this ping.
			const id = ++sesion.id;
			enviar(sesion, { id, method: 'ping' });
			const mensaje = siguiente(sesion, ESPERA_MS);
			if (mensaje.id !== id) throw new Error(`el servidor contestó algo que nadie pidió: ${JSON.stringify(mensaje)}`);
		}
	},
	{
		pattern: /^the server still answers a request with the method "([^"]+)"$/,
		run(world, metodo) {
			world.respuesta = pedir(sesionDe(world), metodo);
			resultadoDe(world);
		}
	},
	{
		pattern: /^every line the server wrote to stdout is a JSON-RPC 2\.0 message$/,
		run(world) {
			const sesion = sesionDe(world);
			recoger(sesion);
			if (sesion.lineas.length === 0) throw new Error('el servidor no escribió nada en stdout');
			for (const linea of sesion.lineas) {
				const mensaje = JSON.parse(linea) as Mensaje;
				if (mensaje.jsonrpc !== '2.0') throw new Error(`la línea no es un mensaje JSON-RPC 2.0: ${linea}`);
			}
		}
	},
	{
		pattern: /^the tool list is exactly "([^"]*)"$/,
		run(world, nombres) {
			const herramientas = resultadoDe(world).tools as { name: string }[];
			exigirLista(herramientas.map((h) => h.name), nombres, 'las herramientas');
		}
	},
	{
		pattern: /^the resource list is exactly "([^"]*)"$/,
		run(world, uris) {
			const recursos = resultadoDe(world).resources as { uri: string }[];
			exigirLista(recursos.map((r) => r.uri), uris, 'los recursos');
		}
	},
	{
		pattern: /^the resource template list is exactly "([^"]*)"$/,
		run(world, uris) {
			const plantillas = resultadoDe(world).resourceTemplates as { uriTemplate: string }[];
			exigirLista(plantillas.map((p) => p.uriTemplate), uris, 'las plantillas de recurso');
		}
	},
	{
		pattern: /^the result's "([^"]+)" is "([^"]*)"$/,
		run(world, clave, valor) {
			const datos = datosDe(world);
			if (!(clave in datos)) throw new Error(`el resultado no tiene "${clave}": ${JSON.stringify(datos)}`);
			const real = valorComoTexto(datos[clave]);
			if (real !== expandir(world, valor)) throw new Error(`"${clave}" es ${real}, esperaba ${valor}`);
		}
	},
	{
		pattern: /^the result has no "([^"]+)"$/,
		run(world, clave) {
			const datos = datosDe(world);
			if (clave in datos) throw new Error(`el resultado tiene "${clave}": ${JSON.stringify(datos[clave])}`);
		}
	},
	{
		pattern: /^the result's "([^"]+)" contains "([^"]*)"$/,
		run(world, clave, texto) {
			const real = valorComoTexto(datosDe(world)[clave]);
			if (!real.includes(expandir(world, texto))) throw new Error(`"${clave}" no contiene ${JSON.stringify(texto)}: ${real}`);
		}
	},
	{
		pattern: /^the result's "([^"]+)" does not contain "([^"]*)"$/,
		run(world, clave, texto) {
			const datos = datosDe(world);
			const real = valorComoTexto(datos[clave]);
			if (real.includes(expandir(world, texto))) throw new Error(`"${clave}" contiene ${JSON.stringify(texto)}: ${real}`);
			// Cut from a file: the text left out has to be in that file, or its absence says nothing.
			if (typeof datos.archivo === 'string' && !readFileSync(join(world.dir, datos.archivo), 'utf8').includes(expandir(world, texto))) throw new Error(`${JSON.stringify(texto)} no está en ${datos.archivo}`);
		}
	},
	{
		pattern: /^the result's "([^"]+)" is the text of "([^"]+)"$/,
		run(world, clave, ruta) {
			const real = valorComoTexto(datosDe(world)[clave]);
			const esperado = readFileSync(join(world.dir, ruta), 'utf8');
			if (real !== esperado) throw new Error(`"${clave}" no es el texto de "${ruta}".\n--- recibido ---\n${real}\n--- esperado ---\n${esperado}`);
		}
	},
	{
		pattern: /^the result's text has the line "([^"]*)"$/,
		run(world, linea) {
			const esperada = expandir(world, linea);
			const lineas = textoDe(world).split('\n');
			if (!lineas.includes(esperada)) throw new Error(`falta la línea ${JSON.stringify(esperada)} en:\n${lineas.join('\n')}`);
		}
	},
	{
		pattern: /^the result's text has a line starting with "([^"]*)"$/,
		run(world, prefijo) {
			const esperado = expandir(world, prefijo);
			const lineas = textoDe(world).split('\n');
			if (!lineas.some((l) => l.startsWith(esperado))) throw new Error(`ninguna línea empieza con ${JSON.stringify(esperado)}:\n${lineas.join('\n')}`);
		}
	},
	{
		pattern: /^the result's text does not contain "([^"]*)"$/,
		run(world, texto) {
			const real = textoDe(world);
			if (real.includes(expandir(world, texto))) throw new Error(`el texto contiene ${JSON.stringify(texto)}:\n${real}`);
		}
	},
	{
		pattern: /^the result's text is its "texto"$/,
		run(world) {
			const datos = datosDe(world);
			if (typeof datos.texto !== 'string') throw new Error(`el resultado no tiene "texto": ${JSON.stringify(datos)}`);
			if (textoDe(world) !== datos.texto) throw new Error(`el texto del resultado no es su "texto":\n${textoDe(world)}\n---\n${datos.texto}`);
		}
	},
	{
		pattern: /^the result's text is exactly what "([^"]+)" prints$/,
		run(world, comando) {
			comparar(textoDe(world), salidaDelComando(world, comando));
		}
	},
	{
		pattern: /^the result's text is what "([^"]+)" prints, then an empty line and the ETA lines of "([^"]+)"$/,
		run(world, comando, estado) {
			const lineasEta = salidaDelComando(world, estado).split('\n').filter((l) => l.startsWith('ETA de la cadena:') || l.startsWith('Esperas por vos'));
			comparar(textoDe(world), `${sinSaltosFinales(salidaDelComando(world, comando))}\n\n${lineasEta.join('\n')}`);
		}
	},
	{
		pattern: /^the resource is application\/json with the data the tool "([^"]+)" returns with the arguments "([^"]*)"$/,
		run(world, herramienta, argumentos) {
			const contenido = (resultadoDe(world).contents as { mimeType: string; text: string }[] | undefined)?.[0];
			if (!contenido) throw new Error(`el recurso no tiene contenido: ${JSON.stringify(world.respuesta)}`);
			if (contenido.mimeType !== 'application/json') throw new Error(`el tipo del recurso es ${contenido.mimeType}`);
			const recurso = JSON.parse(contenido.text) as unknown;
			llamar(world, herramienta, argumentos);
			const datos = datosDe(world);
			if (!isDeepStrictEqual(recurso, datos)) throw new Error(`el recurso y la tool no coinciden.\n${JSON.stringify(recurso)}\n${JSON.stringify(datos)}`);
		}
	},
	{
		pattern: /^the gates entry of "([^"]+)" has "([^"]+)" set to "([^"]*)"$/,
		run(world, rol, clave, valor) {
			const entrada = entradaDeGates(world, rol);
			if (valorComoTexto(entrada[clave]) !== valor) throw new Error(`"${clave}" de ${rol} es ${valorComoTexto(entrada[clave])}, esperaba ${valor}`);
		}
	},
	{
		pattern: /^the gates entry of "([^"]+)" has a "([^"]+)" that contains "([^"]*)"$/,
		run(world, rol, clave, texto) {
			const real = valorComoTexto(entradaDeGates(world, rol)[clave]);
			if (!real.includes(texto)) throw new Error(`"${clave}" de ${rol} no contiene ${JSON.stringify(texto)}: ${real}`);
		}
	},
	{
		pattern: /^the gates entry of "([^"]+)" names the commit of ([\w-]+)$/,
		run(world, rol, rolDelCommit) {
			const real = String(entradaDeGates(world, rol).commit ?? '');
			const esperado = commitDe(world, rolDelCommit);
			const completo = spawnSync('git', ['rev-parse', esperado], { cwd: world.dir, encoding: 'utf8' });
			if (real === '' || !(real.startsWith(esperado) || esperado.startsWith(real))) throw new Error(`el commit de la entrada de ${rol} es ${JSON.stringify(real)}, esperaba el de ${rolDelCommit} (${esperado})${completo.status === 0 ? '' : ''}`);
		}
	},
	{
		pattern: /^the tool "([^"]+)" gives the line "([^"]*)"$/,
		run(world, herramienta, linea) {
			llamar(world, herramienta, undefined);
			const esperada = expandir(world, linea);
			const lineas = textoDe(world).split('\n');
			if (!lineas.includes(esperada)) throw new Error(`falta la línea ${JSON.stringify(esperada)} en:\n${lineas.join('\n')}`);
		}
	}
];
