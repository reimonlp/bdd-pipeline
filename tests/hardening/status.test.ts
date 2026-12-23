import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { datosDeStatus, textoDeStatus, type DatosDeStatus } from '../../src/status.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from '../apoyo.ts';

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
