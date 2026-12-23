import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { datosDeStatus, textoDeStatus, type DatosDeStatus } from '../../src/status.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from '../apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function status(): { codigo: number | null; stdout: string } {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'status'], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({ paths: { mainCheckout: principal, worktree, spec: 'docs/spec.md', pending: 'docs/pipeline/pendientes.txt', tmp: 'tmp', agents: '.claude/agents' }, branches: { integration: 'v2', worktree: 'wt/pipeline' }, tools: {} })
	);
});

describe('bdd-pipeline status: paquete y base de feature', () => {
	it('con el paquete anotado y sin su archivo, dice que no existe y no muestra la feature', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		const r = status();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain(`El paquete actual '${PAQUETE}' no existe en disco.\n`);
		expect(r.stdout).not.toContain('Feature:');
	});

	it('la base de feature se muestra como su commit en una línea: hash corto y asunto', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n');
		const base = git(worktree, 'rev-parse', 'HEAD');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${base}\n`);
		const r = status();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain(`Base de feature: ${git(worktree, 'log', '-1', '--oneline', base)}\n`);
		expect(git(worktree, 'log', '-1', '--oneline', base)).toMatch(/^[0-9a-f]{7,} inicio$/);
	});
});

describe('bdd-pipeline status: the gate of each role\'s newest commit', () => {
	const commit = (repo: string, rol: string) => {
		git(repo, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
		return git(repo, 'rev-parse', 'HEAD');
	};
	const verde = (repo: string, rol: string, sha: string) => writeFileSync(join(repo, `tmp/gate-verde-${rol}`), `huella\n${sha}\n`);
	const rojo = (repo: string, rol: string, sha: string) => writeFileSync(join(repo, `tmp/gate-rojo-${rol}`), JSON.stringify({ huella: 'h', falla: 'x', commit: sha, paso: 'test:unit' }));
	const linea = (rol: string) => new RegExp(`${rol} +- (commit [^·\\n]*?)(?: ·.*)?$`, 'm').exec(status().stdout)?.[1];

	beforeEach(() => {
		for (const checkout of [principal, worktree]) writeFileSync(join(checkout, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	});

	it('is OK only when the green stamp names that commit; an older green does not count, and a red names its step', () => {
		const primero = commit(worktree, 'core');
		verde(worktree, 'core', primero);
		expect(linea('core')).toBe(`commit ${git(worktree, 'rev-parse', '--short', primero)} (gate OK)`);
		const segundo = commit(worktree, 'core');
		const corto = git(worktree, 'rev-parse', '--short', segundo);
		expect(linea('core')).toBe(`commit ${corto} (sin gate verde)`);
		rojo(worktree, 'core', segundo);
		expect(linea('core')).toBe(`commit ${corto} (gate en rojo: test:unit)`);
	});

	it('judges a parallel role in its own worktree the same way', () => {
		const ejemplo = configEjemplo();
		const config = join(principal, 'bdd-pipeline.config.json');
		const actual = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
		escribirConfig(config, { ...actual, roles: { ...ejemplo.roles, parallel: [['core', 'acceptance']] } });
		const paralelo = `${worktree}-core`;
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-core', paralelo);
		mkdirSync(join(paralelo, 'tmp'));
		try {
			verde(paralelo, 'core', commit(paralelo, 'core'));
			expect(linea('core')).toMatch(/^commit \w+ en paralelo \(wt\/pipeline-core, gate OK, pendiente de merge\)$/);
			const segundo = commit(paralelo, 'core');
			expect(linea('core')).toContain('(wt/pipeline-core, sin gate verde, pendiente de merge)');
			rojo(paralelo, 'core', segundo);
			expect(linea('core')).toContain('(wt/pipeline-core, gate en rojo: test:unit, pendiente de merge)');
		} finally {
			rmSync(paralelo, { recursive: true, force: true });
		}
	});
});

describe('bdd-pipeline status: traspaso y errores', () => {
	it('el traspaso del rol siguiente lleva el mensaje completo de cada rol que le pasa el suyo', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		git(worktree, 'commit', '-q', '--allow-empty', '-m', `Núcleo\n\nDetalle.\n\nBy core.\n\n${FIRMA}`);
		const datos = datosDeStatus(cargarConfig(join(principal, 'bdd-pipeline.config.json')), principal);
		expect(datos.traspaso?.rol).toBe('acceptance');
		expect(datos.traspaso?.mensajes).toHaveLength(1);
		expect(datos.traspaso?.mensajes[0]).toBe(`--- core ---\nNúcleo\nDetalle.\n\nBy core.\n\n${FIRMA}`);
	});

	it('sin roles.handoff en la config, el rol siguiente no recibe mensajes', () => {
		const config = join(principal, 'bdd-pipeline.config.json');
		const actual = JSON.parse(readFileSync(config, 'utf8')) as { roles: object };
		escribirConfig(config, { ...actual, roles: { ...actual.roles, handoff: undefined } });
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(principal, PAQUETE), '# login\n');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		git(worktree, 'commit', '-q', '--allow-empty', '-m', `Núcleo\n\nBy core.\n\n${FIRMA}`);
		expect(datosDeStatus(cargarConfig(config), principal).traspaso).toEqual({ rol: 'acceptance', mensajes: [] });
	});

	it('sin config sale con 1 y lo dice', () => {
		const sinConfig = directorioTemporal();
		const env: NodeJS.ProcessEnv = { ...process.env };
		delete env.BDD_PIPELINE_CONFIG;
		const r = spawnSync(process.execPath, [CLI, 'status'], { cwd: sinConfig, encoding: 'utf8', env });
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/^bdd-pipeline status: bdd-pipeline: no encontré bdd-pipeline\.config\.json/);
		expect(r.stdout).toBe('');
	});
});

describe('datosDeStatus: de dónde sale cada dato', () => {
	const ESPECIFICADO = '# login\n\n## Log\n- L1 pedido\n\n## Specs\n- **S1**: «regla»\n\n## Artefactos\n- `features/login.feature` (S1)\n';
	const datos = (cwd = principal) => datosDeStatus(cargarConfig(join(principal, 'bdd-pipeline.config.json')), cwd);
	const anotar = (checkout: string, paquete: string) => writeFileSync(join(checkout, 'tmp/paquete-actual'), `${paquete}\n`);
	const firmar = (repo: string, rol: string) => {
		git(repo, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
		return git(repo, 'rev-parse', '--short', 'HEAD');
	};
	/** The mark and the text of each role of the implementation, in one line each. */
	const implementacion = () => datos().implementacion.map((l) => `${l.marca} ${l.rol} ${l.detalle}`);

	it('el paquete es el del directorio actual, si no el del checkout principal, si no el del worktree', () => {
		const otro = directorioTemporal();
		mkdirSync(join(otro, 'tmp'));
		expect(datos(otro)).toEqual({
			tmp: 'tmp',
			mensaje: 'No hay feature activa en tmp/paquete-actual.',
			ramas: { integracion: 'v2', worktree: 'wt/pipeline' },
			especificacion: [],
			implementacion: [],
			etaDeLaCadena: [],
			archivoDePendientes: 'docs/pipeline/pendientes.txt',
			pendientes: [],
			traspaso: undefined
		});
		anotar(worktree, 'docs/del-worktree.md');
		expect(datos(otro)).toMatchObject({ paquete: 'docs/del-worktree.md', paqueteFaltante: true });
		anotar(principal, 'docs/del-principal.md');
		expect(datos(otro).paquete).toBe('docs/del-principal.md');
		anotar(otro, 'docs/del-actual.md');
		expect(datos(otro).paquete).toBe('docs/del-actual.md');
	});

	it('el paquete que no está en el checkout principal se lee del directorio actual', () => {
		anotar(worktree, PAQUETE);
		mkdirSync(join(worktree, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(worktree, PAQUETE), ESPECIFICADO);
		expect(datos()).toMatchObject({ paquete: PAQUETE, paqueteFaltante: true });
		expect(datos(worktree).feature).toBe('login');
		expect(datos(worktree).especificacion.map((l) => l.marca)).toEqual(['[✓]', '[✓]', '[✓]']);
		// In both, the one of the main checkout.
		writeFileSync(join(principal, PAQUETE), '# login\n');
		expect(datos(worktree).especificacion.map((l) => l.marca)).toEqual(['[→]', '[ ]', '[ ]']);
	});

	it('la base es la del worktree, si no la del checkout principal; la que git no conoce se muestra como está, y sin ninguna cuentan los commits desde la rama de integración', () => {
		anotar(principal, PAQUETE);
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		git(worktree, 'checkout', '-q', '-b', 'wt/pipeline');
		const core = firmar(worktree, 'core');
		expect(datos().base).toBeUndefined();
		expect(implementacion()[0]).toBe(`[✓] core commit ${core} (sin gate verde)`);
		writeFileSync(join(principal, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		expect(datos().base).toBe(`${core} algo`);
		expect(implementacion()[0]).toBe('[→] core en progreso / siguiente rol');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\nno-existe\n`);
		expect(datos().base).toBe('no-existe');
	});

	it.each([
		['# login\n', ['[→] analyst pendiente de análisis inicial', '[ ] spec-writer esperando especificación', '[ ] gherkin-writer esperando Gherkin'], '[ ] core pendiente'],
		['- L1 pedido\n', ['[✓] analyst paquete inicializado con pedido L1', '[→] spec-writer esperando especificación', '[ ] gherkin-writer esperando Gherkin'], '[ ] core pendiente'],
		['- L1 pedido\n- **S1**: «regla»\n- `featuresX/a.feature`\n', ['[✓] analyst paquete inicializado con pedido L1', '[✓] spec-writer reglas de dominio especificadas (S1..)', '[→] gherkin-writer esperando Gherkin'], '[ ] core pendiente'],
		[ESPECIFICADO, ['[✓] analyst paquete inicializado con pedido L1', '[✓] spec-writer reglas de dominio especificadas (S1..)', '[✓] gherkin-writer escenarios Gherkin y procedimientos QA listos'], '[→] core en progreso / siguiente rol']
	])('lo que ya tiene el paquete %j marca cada rol de la especificación, y el primero de la implementación espera al Gherkin', (texto, especificacion, core) => {
		anotar(principal, PAQUETE);
		writeFileSync(join(principal, PAQUETE), texto);
		expect(datos().especificacion.map((l) => `${l.marca} ${l.rol} ${l.detalle}`)).toEqual(especificacion);
		expect(implementacion()[0]).toBe(core);
	});

	it('sin el worktree la implementación queda pendiente, y con todos los roles hechos no hay traspaso', () => {
		anotar(principal, PAQUETE);
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		const roles = datos().implementacion.map((l) => l.rol);
		expect(datos().traspaso).toEqual({ rol: 'core', mensajes: [] });
		for (const rol of roles) firmar(worktree, rol);
		expect(datos().implementacion.map((l) => l.marca)).toEqual(roles.map(() => '[✓]'));
		expect(datos().traspaso).toBeUndefined();
		rmSync(worktree, { recursive: true });
		expect(implementacion()).toEqual(roles.map((rol, i) => (i === 0 ? `[→] ${rol} en progreso / siguiente rol` : `[ ] ${rol} pendiente`)));
	});

	it('los escenarios pendientes son las líneas con texto que no son comentarios', () => {
		anotar(principal, PAQUETE);
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		expect(datos().pendientes).toEqual([]);
		writeFileSync(join(principal, 'docs/pipeline/pendientes.txt'), '# por qué\n\n  features/a.feature  \n   \n  # otro\nfeatures/b.feature\n');
		expect(datos().pendientes).toEqual(['features/a.feature', 'features/b.feature']);
	});

	it('un rol de un grupo paralelo está en progreso con su rama o con su worktree, y el que le sigue queda pendiente; uno fuera del grupo no', () => {
		const config = join(principal, 'bdd-pipeline.config.json');
		const actual = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
		escribirConfig(config, { ...actual, roles: { ...configEjemplo().roles, parallel: [['core', 'acceptance']] } });
		anotar(principal, PAQUETE);
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		git(worktree, 'branch', 'wt/pipeline-ui');
		expect(implementacion().slice(0, 3)).toEqual(['[→] core en progreso / siguiente rol', '[ ] acceptance pendiente', '[ ] ui pendiente']);
		git(worktree, 'branch', 'wt/pipeline-core');
		expect(implementacion().slice(0, 3)).toEqual(['[→] core en progreso en worktree paralelo (wt/pipeline-core)', '[ ] acceptance pendiente', '[ ] ui pendiente']);
		git(worktree, 'branch', '-D', 'wt/pipeline-core');
		mkdirSync(`${worktree}-core`);
		try {
			expect(implementacion().slice(0, 2)).toEqual(['[→] core en progreso en worktree paralelo (wt/pipeline-core)', '[ ] acceptance pendiente']);
		} finally {
			rmSync(`${worktree}-core`, { recursive: true });
		}
	});
});

describe('textoDeStatus: las secciones opcionales', () => {
	const datos = (cambios: Partial<DatosDeStatus> = {}): DatosDeStatus => ({
		tmp: 'tmp',
		feature: 'login',
		paquete: 'docs/pipeline/paquetes/login.md',
		ramas: { integracion: 'v2', worktree: 'wt/pipeline' },
		especificacion: [{ rol: 'analyst', marca: '[✓]', detalle: 'listo' }],
		implementacion: [{ rol: 'core', marca: '[ ]', detalle: 'pendiente' }],
		etaDeLaCadena: [],
		archivoDePendientes: 'docs/pipeline/pendientes.txt',
		pendientes: [],
		traspaso: undefined,
		...cambios
	});
	const cabeza = ['', '=== BDD Pipeline Status ===', 'Feature: docs/pipeline/paquetes/login.md (login)', 'Ramas: v2 (integración) | wt/pipeline (worktree)', '', 'Fase de Especificación (checkout principal):', '  [✓] analyst        - listo', '', 'Fase de Implementación (worktree compartido):', '  [ ] core           - pendiente'];

	it('sin ETA de la cadena ni pendientes no agrega sus bloques ni líneas vacías', () => {
		expect(textoDeStatus(datos())).toBe(`${[...cabeza, ''].join('\n')}\n`);
	});

	it('con ETA y pendientes, cada bloque va tras una línea vacía', () => {
		expect(textoDeStatus(datos({ etaDeLaCadena: ['ETA de la cadena: 1 h'], pendientes: ['features/a.feature'] }))).toBe(
			`${[...cabeza, '', 'ETA de la cadena: 1 h', '', 'Escenarios pendientes en docs/pipeline/pendientes.txt:', '  - features/a.feature', ''].join('\n')}\n`
		);
	});

	it('con el paquete faltante solo dice eso', () => {
		expect(textoDeStatus(datos({ paqueteFaltante: true }))).toBe("\n=== BDD Pipeline Status ===\nEl paquete actual 'docs/pipeline/paquetes/login.md' no existe en disco.\n");
	});
});

describe('datosDeStatus: la ETA, con la hora fija', () => {
	const MIN = 60_000;
	const HORA = 60 * MIN;
	const AHORA = new Date(2026, 0, 15, 12, 0).getTime();
	const VIEJO = 'docs/pipeline/paquetes/vieja.md';
	const ESPECIFICADO = '# login\n\n## Log\n- L1 pedido\n\n## Specs\n- **S1**: «regla»\n\n## Artefactos\n- `features/login.feature` (S1)\n';
	const IMPLEMENTACION = ['core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa'];

	const parada = (rol: string, minutosAtras: number, cambios: Record<string, unknown> = {}, checkout = worktree) =>
		writeFileSync(
			join(checkout, 'tmp/tiempos.jsonl'),
			`${JSON.stringify({ tipo: 'parada', rol, paquete: PAQUETE, agente: 'a', inicio: AHORA - (minutosAtras + 5) * MIN, fin: AHORA - minutosAtras * MIN, estado: 'DONE', minutos: 5, ...cambios })}\n`,
			{ flag: 'a' }
		);
	/** Two runs of an earlier feature, so that the median and the p90 are told apart. */
	const historial = (rol: string, uno: number, otro: number) => {
		for (const [i, minutos] of [uno, otro].entries()) parada(rol, 0, { paquete: VIEJO, inicio: AHORA - (48 - i) * HORA - minutos * MIN, fin: AHORA - (48 - i) * HORA, minutos });
	};
	/** `rol` wrote a line of progress `minutosAtras` minutes ago. */
	const avanzar = (rol: string, minutosAtras: number, checkout = worktree) => {
		const ruta = join(checkout, 'tmp/progreso.log');
		writeFileSync(ruta, `${new Date(AHORA - minutosAtras * MIN).toTimeString().slice(0, 5)} ${rol}: trabajando\n`, { flag: 'a' });
		utimesSync(ruta, AHORA / 1000, AHORA / 1000);
	};
	/** The commits of `roles`, hours apart: they leave no samples. */
	const terminados = (...roles: string[]) => {
		for (const [i, rol] of roles.entries()) gitConFecha(worktree, (AHORA - (50 - 5 * i) * HORA) / 1000, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
	};
	const paquete = (texto: string) => writeFileSync(join(principal, PAQUETE), texto);
	const datos = () => datosDeStatus(cargarConfig(join(principal, 'bdd-pipeline.config.json')), principal);
	/** The ETA of the roles that have one. */
	const etas = () => {
		const { especificacion, implementacion } = datos();
		return Object.fromEntries([...especificacion, ...implementacion].flatMap(({ rol, eta }) => (eta === undefined ? [] : [[rol, eta]])));
	};
	const SIN = Object.fromEntries(IMPLEMENTACION.map((r) => [r, 'sin historial']));
	const APROBACION = 'Esperas por vos (aparte de la ETA): la aprobación de la especificación antes de core (no se mide).';

	beforeEach(() => {
		vi.spyOn(Date, 'now').mockReturnValue(AHORA);
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		paquete(ESPECIFICADO);
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('sin historial lo dice en cada rol y en la cadena, y nombra la aprobación que falta', () => {
		expect(etas()).toEqual(SIN);
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: sin historial para estimarla.', APROBACION]);
	});

	it('el estimado es la mediana, con el p90 aparte, y la cadena suma las medianas', () => {
		for (const rol of IMPLEMENTACION) historial(rol, 10, 5);
		expect(etas()).toEqual(Object.fromEntries(IMPLEMENTACION.map((r) => [r, 'unos 10 min (hasta 10)'])));
		for (const n of [1, 2, 3]) parada('core', 0, { paquete: `otro-${n}`, inicio: AHORA - (30 - n) * HORA - 6 * MIN, fin: AHORA - (30 - n) * HORA });
		expect(etas().core).toBe('unos 6 min (hasta 10)');
		expect(datos().etaDeLaCadena[0]).toBe('ETA de la cadena: unos 66 min, cerca de las 13:06 (sin contar las esperas por vos).');
	});

	it('un rol hecho dice lo que tomó su última corrida de este paquete, con su estimado si lo tuvo', () => {
		terminados('core', 'acceptance', 'ui', 'cleaner', 'architect');
		parada('core', 90, { minutos: 40, estimado: 30 });
		parada('core', 60, { minutos: 12.6, estimado: 10 });
		parada('core', 50, { minutos: 99, paquete: VIEJO });
		parada('acceptance', 40, { minutos: 7.4 });
		parada('ui', 30, { minutos: null, estimado: 3 });
		parada('cleaner', 20, { minutos: 3, estado: 'QUESTION' });
		expect(etas()).toEqual({ core: 'tomó 13 min (estimado 10)', acceptance: 'tomó 7 min', hardener: 'sin historial', qa: 'sin historial' });
	});

	it('un rol pendiente que ya cerró una corrida de este paquete muestra su estimado, no lo que tomó', () => {
		parada('core', 60, { minutos: 12 });
		expect(etas().core).toBe('unos 5 min (hasta 5)');
	});

	it('el rol en curso dice lo que lleva y lo que le falta, y la cadena cuenta solo lo que le falta', () => {
		terminados('core', 'acceptance', 'ui', 'cleaner', 'architect');
		historial('hardener', 30, 20);
		historial('qa', 8, 8);
		avanzar('hardener', 10);
		expect(etas()).toEqual({ hardener: 'lleva 10 min de trabajo: le faltan unos 20 min', qa: 'unos 8 min (hasta 8)' });
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: unos 28 min, cerca de las 12:28 (sin contar las esperas por vos).']);
	});

	it.each([
		[1, 'lleva 1 min de trabajo: le faltan unos 29 min'],
		[0, 'unos 30 min (hasta 30)']
	])('el rol en curso que lleva %i min', (lleva, eta) => {
		historial('core', 30, 20);
		avanzar('core', lleva);
		expect(etas().core).toBe(eta);
	});

	it('el rol en curso que empezó hace menos de un minuto muestra su estimado', () => {
		historial('core', 30, 20);
		avanzar('core', 0);
		vi.mocked(Date.now).mockReturnValue(AHORA + 30_000);
		expect(etas().core).toBe('unos 30 min (hasta 30)');
	});

	it('de un rol que paró a preguntar cuentan los minutos de su última parada, y un estimado null no se nombra', () => {
		terminados('core');
		parada('core', 60, { estado: 'QUESTION', minutos: 2 });
		parada('core', 30, { minutos: 21, estimado: null });
		expect(etas().core).toBe('tomó 21 min');
	});

	it('con el primer rol ya trabajando, o que ya paró una vez, no falta la aprobación', () => {
		avanzar('core', 3);
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: sin historial para estimarla.']);
		rmSync(join(worktree, 'tmp/progreso.log'));
		parada('core', 10, { paquete: VIEJO });
		expect(datos().etaDeLaCadena).toContain(APROBACION);
		parada('core', 5);
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: al menos 5 min (sin contar las esperas por vos).']);
	});

	it('con el primer rol hecho no falta la aprobación, aunque nadie anotara su corrida', () => {
		terminados('core');
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: sin historial para estimarla.']);
	});

	it.each([
		['QUESTION', 'pregunta'],
		['BLOCKED', 'bloqueo'],
		['LIMITE', 'revisión tras el límite de bloqueos']
	])('un rol parado en %s espera tu respuesta, y la espera va aparte', (estado, motivo) => {
		parada('core', 20, { estado });
		expect(etas().core).toBe(`esperando tu respuesta (${motivo}) desde las 11:40; lleva 5 min de trabajo`);
		expect(datos().etaDeLaCadena[1]).toBe(`Esperas por vos (aparte de la ETA): core, ${motivo}, abierta desde las 11:40 (20 min).`);
	});

	it('un rol que retomó tras una pregunta suma sus dos tramos, y la espera queda cerrada', () => {
		parada('core', 20, { estado: 'QUESTION' });
		avanzar('core', 8);
		expect(etas().core).toBe('lleva 13 min de trabajo');
		expect(datos().etaDeLaCadena).toEqual(['ETA de la cadena: sin historial para estimarla.', 'Esperas por vos (aparte de la ETA): core, pregunta, 12 min.']);
	});

	it('un rol de la especificación se sigue en el checkout principal, y la aprobación va tras las demás esperas', () => {
		paquete('# login\n\n## Log\n- L1 pedido\n\n## Specs\n\n## Artefactos\n');
		parada('analyst', 60, { minutos: 9, estimado: 4 }, principal);
		parada('spec-writer', 20, { estado: 'QUESTION' }, principal);
		avanzar('spec-writer', 1, worktree);
		avanzar('spec-writer', 8, principal);
		expect(etas()).toEqual({ analyst: 'tomó 9 min (estimado 4)', 'spec-writer': 'lleva 13 min de trabajo', 'gherkin-writer': 'sin historial', ...SIN });
		expect(datos().etaDeLaCadena).toEqual([
			'ETA de la cadena: sin historial para estimarla.',
			'Esperas por vos (aparte de la ETA): spec-writer, pregunta, 12 min; la aprobación de la especificación antes de core (no se mide).'
		]);
	});

	it('los roles de un grupo paralelo cuentan una sola vez, por el que más tarda, y se lee el registro de sus worktrees', () => {
		const ruta = join(principal, 'bdd-pipeline.config.json');
		const config = JSON.parse(readFileSync(ruta, 'utf8')) as { roles: Record<string, unknown> };
		config.roles.parallel = [['acceptance', 'ui']];
		escribirConfig(ruta, config);
		const paralelo = `${worktree}-ui`;
		mkdirSync(join(paralelo, 'tmp'), { recursive: true });
		try {
			terminados('core');
			for (const rol of ['acceptance', 'cleaner', 'architect', 'hardener', 'qa']) historial(rol, 10, 10);
			parada('ui', 0, { paquete: VIEJO, inicio: AHORA - 40 * HORA, fin: AHORA - 40 * HORA + 25 * MIN }, paralelo);
			expect(etas().ui).toBe('unos 25 min (hasta 25)');
			expect(datos().etaDeLaCadena[0]).toBe('ETA de la cadena: unos 65 min, cerca de las 13:05 (sin contar las esperas por vos).');
		} finally {
			rmSync(paralelo, { recursive: true, force: true });
		}
	});

	it('con todos los roles hechos queda lo que tomó cada uno, sin la cadena', () => {
		terminados(...IMPLEMENTACION);
		parada('qa', 5, { minutos: 6 });
		expect(etas()).toEqual({ qa: 'tomó 6 min' });
		expect(datos().etaDeLaCadena).toEqual([]);
	});
});
