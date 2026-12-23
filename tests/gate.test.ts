import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { commitDelSelloVerde, registroRojo } from '../src/gate.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

let raiz: string;
let repo: string;
let config: string;

/** Fake npm: logs each call, fails if `falla` exists and prints `salida`. */
function npmFalso(bin: string): void {
	const ruta = join(bin, 'npm');
	writeFileSync(ruta, `#!/bin/bash\necho "npm $*" >> "${raiz}/llamadas"\ncat "${raiz}/salida" 2>/dev/null\n[ ! -f "${raiz}/falla" ]\n`);
	chmodSync(ruta, 0o755);
}

/**
 * Fake npx: like emulators:exec, it really runs the command it gets. Like Playwright,
 * `--list` fails with «No tests found» for a project listed in `sin-specs`, or with what `error-de-carga`
 * says plus «No tests found», as Playwright does with a spec that does not load.
 */
function npxFalso(bin: string): void {
	const ruta = join(bin, 'npx');
	writeFileSync(
		ruta,
		`#!/bin/bash
echo "npx $*" >> "${raiz}/llamadas"
if [ "$1" = firebase ]; then bash -c "\${@: -1}"; exit $?; fi
if [ "$1" = playwright ]; then
	proyecto=$(grep -o -- '--project=[a-z]*' <<<"$*")
	if [ -f "${raiz}/error-de-carga" ]; then cat "${raiz}/error-de-carga"; [[ "$*" == *--list* ]] && printf 'Error: No tests found.\\nTotal: 0 tests in 0 files\\n'; exit 1; fi
	if [[ "$*" == *--list* ]]; then
		if grep -qx -- "$proyecto" "${raiz}/sin-specs" 2>/dev/null; then printf 'Error: No tests found.\\nListing tests:\\nTotal: 0 tests in 0 files\\n'; exit 1; fi
		cat "${raiz}/listado" 2>/dev/null
		exit 0
	fi
	cat "${raiz}/salida" 2>/dev/null
	[ ! -f "${raiz}/falla-playwright" ]
	exit $?
fi
cat "${raiz}/salida" 2>/dev/null
[ ! -f "${raiz}/falla" ]
`
	);
	chmodSync(ruta, 0o755);
}

/** The real Playwright runs, without the --list ones. */
function corridasDePlaywright(): string[] {
	return llamadas().filter((l) => l.startsWith('npx playwright') && !l.includes('--list'));
}

function correrGate(rol = 'qa', cli = CLI) {
	const bin = join(raiz, 'bin');
	const r = spawnSync(process.execPath, [cli, 'gate', rol], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config } });
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

function llamadas(): string[] {
	const ruta = join(raiz, 'llamadas');
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim().split('\n') : [];
}

function commitDe(rol: string, archivo = 'cambio.txt', firma = FIRMA): void {
	mkdirSync(join(repo, archivo, '..'), { recursive: true });
	writeFileSync(join(repo, archivo), `${Date.now()}${Math.random()}\n`);
	git(repo, 'add', '-A');
	git(repo, 'commit', '-q', '-m', `un cambio\n\nBy ${rol}.\n\n${firma}`);
}

const commitDeQa = (archivo?: string) => commitDe('qa', archivo);

beforeEach(() => {
	raiz = directorioTemporal();
	repo = join(raiz, 'repo');
	config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo());
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(repo);
	repoNuevo(repo);
	git(repo, 'checkout', '-q', '-b', 'wt');
	npmFalso(join(raiz, 'bin'));
	npxFalso(join(raiz, 'bin'));
	commitDeQa();
});

describe('the gate records the commit it judged', () => {
	it('the green stamp names the commit the gate passed on, and still reuses it', () => {
		expect(correrGate().codigo).toBe(0);
		const head = git(repo, 'rev-parse', 'HEAD');
		expect(commitDelSelloVerde(join(repo, 'tmp'), 'qa')).toBe(head);
		expect(correrGate().salida).toContain('GATE qa: OK (ya pasó en este commit)');
	});

	it('the red record names the commit and the failing step', () => {
		writeFileSync(join(raiz, 'falla'), '');
		writeFileSync(join(raiz, 'salida'), 'el test X falló\n');
		expect(correrGate().codigo).toBe(1);
		const rojo = registroRojo(join(repo, 'tmp'), 'qa');
		expect(rojo?.commit).toBe(git(repo, 'rev-parse', 'HEAD'));
		expect(rojo?.mensaje).toContain('el test X falló');
		expect(rojo?.mensaje).toContain(`GATE qa: FALLA en ${rojo?.paso}`);
	});

	it('a stamp or record from before (no commit in it) names no commit', () => {
		writeFileSync(join(repo, 'tmp', 'gate-verde-qa'), 'huella');
		writeFileSync(join(repo, 'tmp', 'gate-rojo-qa'), JSON.stringify({ huella: 'h', falla: 'f' }));
		expect(commitDelSelloVerde(join(repo, 'tmp'), 'qa')).toBeUndefined();
		expect(registroRojo(join(repo, 'tmp'), 'qa')).toBeUndefined();
		expect(commitDelSelloVerde(join(repo, 'tmp'), 'core')).toBeUndefined();
	});
});

describe('el gate no repite lo que ya falló', () => {
	const rojo = () => join(repo, 'tmp', 'gate-rojo-qa');
	const progreso = () => readFileSync(join(repo, 'tmp', 'progreso.log'), 'utf8');

	function fallarUnaVez() {
		writeFileSync(join(raiz, 'falla'), '');
		writeFileSync(join(raiz, 'salida'), 'el test X falló\n');
		const primero = correrGate();
		expect(primero.codigo).toBe(1);
		expect(primero.salida).toContain('el test X falló');
		return primero;
	}

	it('en el mismo commit devuelve la misma falla sin correr ningún paso', () => {
		const primero = fallarUnaVez();
		const antes = llamadas().length;
		const segundo = correrGate();
		expect(segundo.codigo).toBe(1);
		expect(segundo.salida).toContain('GATE qa: FALLA (ya falló en este commit, no se repite; borrá tmp/gate-rojo-qa para correrlo de nuevo)');
		expect(segundo.salida).toContain(primero.salida.slice(primero.salida.indexOf('GATE qa: FALLA en')).trim());
		expect(llamadas()).toHaveLength(antes);
		expect(progreso()).toMatch(/^\d\d:\d\d qa: gate: ya falló en este commit, no se repite$/m);
	});

	it('con un commit nuevo vuelve a correr los pasos, y al pasar borra la falla anotada', () => {
		fallarUnaVez();
		rmSync(join(raiz, 'falla'));
		commitDeQa();
		const antes = llamadas().length;
		const segundo = correrGate();
		expect(segundo.codigo).toBe(0);
		expect(segundo.salida).not.toContain('ya falló');
		expect(llamadas().length).toBeGreaterThan(antes);
		expect(existsSync(rojo())).toBe(false);
	});

	it('borrando tmp/gate-rojo-<rol> vuelve a correr los pasos en el mismo commit', () => {
		fallarUnaVez();
		rmSync(rojo());
		rmSync(join(raiz, 'falla'));
		const antes = llamadas().length;
		const segundo = correrGate();
		expect(segundo.codigo).toBe(0);
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('si cambia la config vuelve a correr los pasos', () => {
		fallarUnaVez();
		writeFileSync(config, `${readFileSync(config, 'utf8')}\n`);
		const antes = llamadas().length;
		expect(correrGate().salida).not.toContain('ya falló');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('una falla antes de los pasos (cambios sin commitear) no se anota', () => {
		writeFileSync(join(repo, 'suelto.txt'), 'x\n');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('hay cambios sin commitear');
		expect(existsSync(rojo())).toBe(false);
	});
});

describe('el gate no repite lo que ya pasó', () => {
	it('en el mismo commit da OK sin correr ningún paso', () => {
		expect(correrGate().codigo).toBe(0);
		const antes = llamadas().length;
		expect(antes).toBeGreaterThan(0);
		const segundo = correrGate();
		expect(segundo.codigo).toBe(0);
		expect(segundo.salida).toContain('GATE qa: OK (ya pasó en este commit)');
		expect(llamadas()).toHaveLength(antes);
	});

	it('con un commit nuevo vuelve a correr los pasos', () => {
		correrGate();
		commitDeQa();
		const antes = llamadas().length;
		const segundo = correrGate();
		expect(segundo.salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it.each(['paquete-actual', 'base-de-feature'])('si cambia tmp/%s vuelve a correr los pasos', (anotado) => {
		correrGate();
		writeFileSync(join(repo, 'tmp', anotado), 'otro\n');
		const antes = llamadas().length;
		expect(correrGate().salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('si cambia el propio gate vuelve a correr los pasos', () => {
		correrGate();
		const copia = join(raiz, 'copia');
		cpSync(join(CLI, '..'), join(copia, 'src'), { recursive: true });
		const gate = join(copia, 'src/gate.ts');
		writeFileSync(gate, `${readFileSync(gate, 'utf8')}\n// otra versión\n`);
		const antes = llamadas().length;
		expect(correrGate('qa', join(copia, 'src/cli.ts')).salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('si cambia la config vuelve a correr los pasos', () => {
		correrGate();
		writeFileSync(config, `${readFileSync(config, 'utf8')}\n`);
		const antes = llamadas().length;
		expect(correrGate().salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('sin base anotada, si cambia lo que se compara contra v2 vuelve a correr los pasos', () => {
		correrGate();
		git(repo, 'branch', '-f', 'v2', 'HEAD');
		const antes = llamadas().length;
		expect(correrGate().salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('borrar la marca fuerza una corrida nueva', () => {
		correrGate();
		rmSync(join(repo, 'tmp/gate-verde-qa'));
		const antes = llamadas().length;
		expect(correrGate().salida).not.toContain('ya pasó');
		expect(llamadas().length).toBeGreaterThan(antes);
	});

	it('una falla no queda guardada como verde', () => {
		writeFileSync(join(raiz, 'falla'), '');
		const fallida = correrGate();
		expect(fallida.codigo).toBe(1);
		expect(fallida.salida).toContain('GATE qa: FALLA en test:unit');
		rmSync(join(raiz, 'falla'));
		commitDeQa();
		const siguiente = correrGate();
		expect(siguiente.codigo).toBe(0);
		expect(siguiente.salida).not.toContain('ya pasó');
	});

	it('con el árbol sucio falla aunque ya hubiera pasado', () => {
		correrGate();
		writeFileSync(join(repo, 'cambio.txt'), 'sin commitear\n');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('hay cambios sin commitear');
	});
});

describe('gate: BDD_PIPELINE_DEADLINE', () => {
	it('past the deadline it runs no more steps and exits 124', () => {
		const bin = join(raiz, 'bin');
		const r = spawnSync(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, BDD_PIPELINE_DEADLINE: String(Date.now() - 1) } });
		expect(r.status).toBe(124);
		expect(r.stderr).toMatch(/^GATE qa: sin tiempo \(BDD_PIPELINE_DEADLINE\) antes de /m);
		expect(llamadas()).toEqual([]);
		expect(existsSync(join(repo, 'tmp/gate-verde-qa'))).toBe(false);
	});
});

describe('a per-file step always skips the files that already passed in this feature', () => {
	/** A role whose only step runs once per changed `src/*.ts`, logs the file and fails if `falla-<name>` exists. */
	function configConPasoPorArchivo(comando = 'echo {{file}} >> RAIZ/corridos && test ! -e RAIZ/falla-$(basename {{file}})', extra: Record<string, unknown> = {}): void {
		const base = configEjemplo();
		const gate = base.gate as Record<string, Record<string, unknown>>;
		const paso = { kind: 'perChangedFile', match: '^src/[^/]+\\.ts$', name: 'mutar {{file}}', command: comando.replaceAll('RAIZ', raiz), ...extra };
		escribirConfig(config, { ...base, gate: { ...gate, roles: { ...gate.roles, mutador: { steps: ['mutar'] } }, steps: { ...gate.steps, mutar: paso } } });
	}

	const corridos = (): string[] => (existsSync(join(raiz, 'corridos')) ? readFileSync(join(raiz, 'corridos'), 'utf8').trim().split('\n') : []);

	function correrConArchivos(): void {
		commitDe('mutador', 'src/a.ts');
		commitDe('mutador', 'src/b.ts');
		writeFileSync(join(raiz, 'falla-b.ts'), '');
		expect(correrGate('mutador').codigo).toBe(1);
		expect(corridos()).toEqual(['src/a.ts', 'src/b.ts']);
		rmSync(join(raiz, 'falla-b.ts'));
		rmSync(join(raiz, 'corridos'));
	}

	it('after a failure, a new commit that changes only other files reruns only the file that failed', () => {
		configConPasoPorArchivo();
		correrConArchivos();
		commitDe('mutador', 'tests/b.test.ts');
		const r = correrGate('mutador');
		expect(r.codigo).toBe(0);
		expect(corridos()).toEqual(['src/b.ts']);
		expect(r.salida).toContain('✓ mutar src/a.ts (already passed with this file)');
		expect(r.salida).toContain('GATE mutador: OK');
	});

	it('a file whose content changed runs again', () => {
		configConPasoPorArchivo();
		correrConArchivos();
		commitDe('mutador', 'src/a.ts');
		expect(correrGate('mutador').codigo).toBe(0);
		expect(corridos()).toEqual(['src/a.ts', 'src/b.ts']);
	});

	it('if the step command changes, every file runs again', () => {
		configConPasoPorArchivo();
		correrConArchivos();
		configConPasoPorArchivo('echo {{file}} >> RAIZ/corridos && true');
		commitDe('mutador', 'tests/b.test.ts');
		expect(correrGate('mutador').codigo).toBe(0);
		expect(corridos()).toEqual(['src/a.ts', 'src/b.ts']);
	});

	it('if the feature base changes, every file runs again', () => {
		configConPasoPorArchivo();
		correrConArchivos();
		writeFileSync(join(repo, 'tmp', 'base-de-feature'), `x\n${git(repo, 'rev-parse', 'v2')}\n`);
		commitDe('mutador', 'tests/b.test.ts');
		correrGate('mutador');
		expect(corridos()).toEqual(['src/a.ts', 'src/b.ts']);
	});

	it('a step that says reuse false is a config error: reuse cannot be turned off', () => {
		configConPasoPorArchivo(undefined, { reuse: false });
		commitDe('mutador', 'src/a.ts');
		const r = correrGate('mutador');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('bdd-pipeline: gate.steps.mutar.reuse false no existe: el gate siempre reusa los archivos que ya pasaron; para repetirlos todos, borrá tmp/gate-pasos-<rol>.json');
		expect(corridos()).toEqual([]);
	});

	it('reuse true, from configs written before, changes nothing', () => {
		configConPasoPorArchivo(undefined, { reuse: true });
		correrConArchivos();
		commitDe('mutador', 'tests/b.test.ts');
		expect(correrGate('mutador').codigo).toBe(0);
		expect(corridos()).toEqual(['src/b.ts']);
	});

	it('a file whose step failed is not recorded as passed', () => {
		configConPasoPorArchivo();
		correrConArchivos();
		writeFileSync(join(raiz, 'falla-b.ts'), '');
		commitDe('mutador', 'tests/b.test.ts');
		expect(correrGate('mutador').codigo).toBe(1);
		expect(corridos()).toEqual(['src/b.ts']);
	});
});

describe('gate: {{featureBase}} is the commit the feature started from', () => {
	function conPaso(): void {
		const base = configEjemplo();
		const gate = base.gate as Record<string, Record<string, unknown>>;
		const paso = { kind: 'command', name: 'base', command: `git rev-parse {{featureBase}} > ${raiz}/base` };
		escribirConfig(config, { ...base, gate: { ...gate, roles: { ...gate.roles, qa: { steps: ['base'] } }, steps: { ...gate.steps, base: paso } } });
	}
	const base = () => readFileSync(join(raiz, 'base'), 'utf8').trim();

	it('without a recorded base it is the merge-base with the integration branch', () => {
		conPaso();
		expect(correrGate().codigo).toBe(0);
		expect(base()).toBe(git(repo, 'merge-base', 'v2', 'HEAD'));
	});

	it('the base recorded for the current package wins', () => {
		conPaso();
		const inicio = git(repo, 'rev-parse', 'HEAD');
		commitDeQa();
		writeFileSync(join(repo, 'tmp', 'paquete-actual'), 'docs/p.md\n');
		writeFileSync(join(repo, 'tmp', 'base-de-feature'), `docs/p.md\n${inicio}\n`);
		expect(correrGate().codigo).toBe(0);
		expect(base()).toBe(inicio);
	});
});

describe('la suite de los specs cambiados', () => {
	const SPEC = 'e2e/nuevo.spec.ts';

	it('corre ui y después pwa sin arrastrar dependencias', () => {
		commitDeQa(SPEC);
		writeFileSync(join(raiz, 'salida'), `  ✓  1 [ui] › ${SPEC}:3:1 › un flujo (1.0s)\n`);
		expect(correrGate().codigo).toBe(0);
		const corridas = corridasDePlaywright();
		expect(corridas).toHaveLength(2);
		expect(corridas[0]).toContain('--project=ui');
		expect(corridas[1]).toContain('--project=pwa --no-deps');
	});

	it('no levanta un proyecto que no tiene ninguno de los specs', () => {
		commitDeQa(SPEC);
		writeFileSync(join(raiz, 'sin-specs'), '--project=pwa\n');
		writeFileSync(join(raiz, 'salida'), `  ✓  1 [ui] › ${SPEC}:3:1 › un flujo (1.0s)\n`);
		expect(correrGate().codigo).toBe(0);
		const corridas = corridasDePlaywright();
		expect(corridas).toHaveLength(1);
		expect(corridas[0]).toContain('--project=ui');
	});

	it('un test cuyo título menciona «No tests found» no hace saltear su proyecto', () => {
		commitDeQa(SPEC);
		writeFileSync(join(raiz, 'listado'), `  [ui] › ${SPEC}:3:1 › avisa No tests found\nTotal: 1 test in 1 file\n`);
		writeFileSync(join(raiz, 'salida'), `  ✓  1 [ui] › ${SPEC}:3:1 › avisa No tests found (1.0s)\n`);
		expect(correrGate().codigo).toBe(0);
		expect(corridasDePlaywright()[0]).toContain('--project=ui');
	});

	it('si falla un test, el gate falla aunque el otro proyecto no tenga specs', () => {
		commitDeQa(SPEC);
		writeFileSync(join(raiz, 'sin-specs'), '--project=pwa\n');
		writeFileSync(join(raiz, 'salida'), `  ✓  1 [ui] › ${SPEC}:3:1 › un flujo (1.0s)\n`);
		writeFileSync(join(raiz, 'falla-playwright'), '');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(existsSync(join(repo, 'tmp/gate-verde-qa'))).toBe(false);
	});

	it.each(['SyntaxError: e2e/nuevo.spec.ts: Unexpected token (3:1)', "Error: Cannot find module 'e2e/no-existe'"])('un spec que no carga muestra su error real: %s', (error) => {
		commitDeQa(SPEC);
		const ruidoDelServidor = Array.from({ length: 40 }, (_, i) => `[WebServer] línea ${i}`).join('\n');
		writeFileSync(join(raiz, 'error-de-carga'), `${error}\n${ruidoDelServidor}\n`);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(error);
		expect(existsSync(join(repo, 'tmp/gate-verde-qa'))).toBe(false);
	});

	it('falla si un spec cambiado no corrió ningún test, y no lo guarda como verde', () => {
		commitDeQa(SPEC);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain(`no corrió ningún test: ${SPEC}`);
		expect(existsSync(join(repo, 'tmp/gate-verde-qa'))).toBe(false);
	});

	it('un spec con todos sus tests salteados tampoco cuenta como corrido', () => {
		commitDeQa(SPEC);
		writeFileSync(join(raiz, 'salida'), `  -  1 [ui] › ${SPEC}:3:1 › un flujo\n`);
		expect(correrGate().codigo).toBe(1);
	});
});

describe('la config decide', () => {
	const conConfig = (cambios: Parameters<typeof configEjemplo>[0]) => escribirConfig(config, configEjemplo(cambios));

	it('los pasos de cada rol y sus comandos', () => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		conConfig({ gate: { ...gate, steps: { ...gate.steps, propio: { command: 'npm run propio --silent' } }, roles: { ...gate.roles, qa: { steps: ['propio'] } } } });
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('✓ propio');
		expect(llamadas()).toEqual(['npm run propio --silent']);
	});

	it('la rama de integración contra la que se miden los cambios', () => {
		git(repo, 'branch', '-m', 'v2', 'main');
		conConfig({ branches: { integration: 'main', worktree: 'wt' } });
		commitDeQa('e2e/nuevo.spec.ts');
		const r = correrGate();
		expect(r.salida).toContain('no corrió ningún test: e2e/nuevo.spec.ts');
	});

	it('la ruta de las herramientas externas', () => {
		const mutator = join(raiz, 'herramientas/mi-mutator');
		mkdirSync(join(mutator, '..'));
		writeFileSync(mutator, `#!/bin/bash\necho "mutator \${@: -1}" >> "${raiz}/llamadas"\necho 'Total 3 0 0 3'\n`);
		chmodSync(mutator, 0o755);
		const ejemplo = configEjemplo();
		conConfig({ tools: { ...(ejemplo.tools as object), mutator } });
		commitDe('hardener', 'src/lib/core/regla.ts');
		const r = correrGate('hardener');
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('✓ mutator src/lib/core/regla.ts');
		expect(llamadas()).toContain('mutator src/lib/core/regla.ts');
	});

	it('las rutas del proyecto: el directorio de temporales', () => {
		conConfig({ paths: { ...(configEjemplo().paths as object), tmp: 'tmp/otro' } });
		mkdirSync(join(repo, 'tmp/otro'));
		expect(correrGate().codigo).toBe(0);
		expect(existsSync(join(repo, 'tmp/otro/gate-verde-qa'))).toBe(true);
		expect(readFileSync(join(repo, 'tmp/otro/progreso.log'), 'utf8')).toMatch(/qa: gate: OK$/m);
	});

	it('el trailer que tiene que llevar el commit', () => {
		conConfig({ gate: { ...(configEjemplo().gate as object), trailer: '^Firmado: .+$' } });
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('el último commit no tiene el trailer Co-Authored-By');
		commitDe('qa', 'cambio.txt', 'Firmado: alguien');
		expect(correrGate().codigo).toBe(0);
	});

	it('un rol que no está en la config es un error de uso con los roles de la config', () => {
		const r = correrGate('otro');
		expect(r.codigo).toBe(1);
		expect(r.salida).toBe('uso: node scripts/gate.ts <analyst|spec-writer|gherkin-writer|core|acceptance|ui|cleaner|architect|hardener|qa>\n');
	});

	it('valida el chequeo de trazabilidad de escenarios a tests', () => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { roles: Record<string, { checks?: string[]; steps: string[] }> };
		conConfig({ gate: { ...gate, roles: { ...gate.roles, qa: { checks: ['traceability'], steps: [] } } } });

		// Paquete con S1 y S2 en Specs pero sin mapeo en trazabilidad
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(
			join(repo, 'docs/pipeline/paquetes/ejemplo.md'),
			'# ej\n\n## Specs\n- **S1** (§1): «regla 1»\n- **S2** (§2): «regla 2»\n\n## Artefactos\n'
		);
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/ejemplo.md\n');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `paquete\n\nBy qa.\n\n${FIRMA}`);

		const rFalla = correrGate('qa');
		expect(rFalla.codigo).toBe(1);
		expect(rFalla.salida).toContain('faltan escenarios por mapear a tests en trazabilidad: S1, S2');

		// Completar trazabilidad
		writeFileSync(
			join(repo, 'docs/pipeline/paquetes/ejemplo.md'),
			'# ej\n\n## Specs\n- **S1** (§1): «regla 1»\n- **S2** (§2): «regla 2»\n\n## Artefactos\n### Trazabilidad (@s ↔ test)\n- S1: `tests/test_regla1.ts`\n- @s2: `tests/test_regla2.ts`\n'
		);
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `trazabilidad ok\n\nBy qa.\n\n${FIRMA}`);
		const rOk = correrGate('qa');
		expect(rOk.codigo).toBe(0);
	});
});

describe('gate: a package feature whose mutation manifest has to be committed', () => {
	/** A package listing one feature, and a step that mutates each package feature and asks for nothing left to mutate. */
	function conFeatureDelPaquete(): void {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = { kind: 'perPackageFeature', name: 'mutar {{file}}', command: 'npm run mutar --silent -- {{file}}', check: 'nothingLeftToMutate' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { ...gate.steps, mutar: paso }, roles: { ...gate.roles, qa: { steps: ['mutar'] } } } }));
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(repo, 'docs/pipeline/paquetes/una.md'), '# una\n\n## Artefactos\n\n- Gherkin: `features/una.feature` (S1)\n');
		writeFileSync(join(repo, 'features/una.feature'), 'Feature: una\n');
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/una.md\n');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `paquete\n\nBy qa.\n\n${FIRMA}`);
	}

	const resumen = (total: number) => writeFileSync(join(raiz, 'salida'), `killed x\ntotal=${total} killed=${total} survived=0 errors=0 skipped_scenarios=6 skipped_mutations=59\n`);

	it('passes when the run finds nothing left to mutate: the committed manifest covers the feature', () => {
		conFeatureDelPaquete();
		resumen(0);
		const r = correrGate();
		expect(r.salida).toContain('✓ mutar features/una.feature');
		expect(r.codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run mutar --silent -- features/una.feature']);
	});

	it('fails when the run still had mutations to execute, even with none surviving, and does not keep it as green', () => {
		conFeatureDelPaquete();
		resumen(12);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE qa: FALLA en mutar features/una.feature — quedaban 12 mutaciones sin registrar: el manifest del feature no está commiteado o quedó viejo. Corré la mutación y commiteá el .feature');
		resumen(0);
		commitDeQa();
		expect(correrGate().salida).toContain('✓ mutar features/una.feature');
	});

	it('fails when the run does not print its summary', () => {
		conFeatureDelPaquete();
		writeFileSync(join(raiz, 'salida'), 'nada\n');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('la mutación no escribió su resumen (total=…)');
	});

	it('without the check, a package feature step only needs exit 0', () => {
		conFeatureDelPaquete();
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { ...gate.steps, mutar: { kind: 'perPackageFeature', name: 'mutar {{file}}', command: 'npm run mutar --silent -- {{file}}' } }, roles: { ...gate.roles, qa: { steps: ['mutar'] } } } }));
		resumen(12);
		expect(correrGate().codigo).toBe(0);
	});

	function conPasadas(): void {
		conFeatureDelPaquete();
		resumen(0);
		expect(correrGate().codigo).toBe(0);
	}

	it('a package feature that already passed is not run again after a commit that does not touch it', () => {
		conPasadas();
		const antes = llamadas().length;
		commitDeQa();
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('✓ mutar features/una.feature (already passed with this file)');
		expect(llamadas()).toHaveLength(antes);
	});

	it('a package feature whose content changed runs again', () => {
		conPasadas();
		const antes = llamadas().length;
		commitDeQa('features/una.feature');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toHaveLength(antes + 1);
	});
});

describe('gate: the CRAP step names the offenders and leaves the tree as it found it', () => {
	const TABLA = [
		'CRAP Report',
		'===========',
		'Languages: typescript',
		'',
		'Function                       Namespace                              CC    Cov%     CRAP',
		'------------------------------------------------------------------------------------------',
		...[90, 80, 70, 60, 50, 40, 30, 20, 11, 9, 3].map((crap, i) => `fn${i + 1}                            src.lib.core.mod${i + 1}                  ${20 - i}   ${i * 5}.0%    ${crap}.5`),
		''
	].join('\n');

	/** Fake crapper: logs its arguments, rewrites the snapshot like the real one, prints the table; exit 2 unless `bien` exists. */
	function crapperFalso(): void {
		const ruta = join(raiz, 'bin/crapper');
		writeFileSync(ruta, `#!/bin/bash\necho "crapper $*" >> "${raiz}/llamadas"\nmkdir -p .metrics && echo "{:entries [$RANDOM]}" > .metrics/crap.edn\ncat "${raiz}/tabla"\n[ -f "${raiz}/bien" ]\n`);
		chmodSync(ruta, 0o755);
	}

	function conCrapper(): void {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = { command: `${join(raiz, 'bin/crapper')} --threshold 10 --coverage-command 'npm test' src/lib/core`, diagnose: 'crap' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { crapper: paso }, roles: { ...gate.roles, qa: { steps: ['crapper'] } } } }));
		crapperFalso();
		writeFileSync(join(raiz, 'tabla'), TABLA);
		mkdirSync(join(repo, '.metrics'), { recursive: true });
		commitDeQa('.metrics/crap.edn');
	}

	const arbol = () => git(repo, 'status', '--porcelain');

	it('lists the worst functions from crapper on the existing coverage, at most 8 lines, and restores .metrics/crap.edn', () => {
		conCrapper();
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE qa: FALLA en crapper');
		const bloque = r.salida.split('las peores funciones (CRAP > 10):\n')[1].trimEnd().split('\n');
		expect(bloque).toEqual([
			'  src.lib.core.mod1: fn1 — CRAP 90.5, complejidad 20, cobertura 0.0%',
			'  src.lib.core.mod2: fn2 — CRAP 80.5, complejidad 19, cobertura 5.0%',
			'  src.lib.core.mod3: fn3 — CRAP 70.5, complejidad 18, cobertura 10.0%',
			'  src.lib.core.mod4: fn4 — CRAP 60.5, complejidad 17, cobertura 15.0%',
			'  src.lib.core.mod5: fn5 — CRAP 50.5, complejidad 16, cobertura 20.0%',
			'  src.lib.core.mod6: fn6 — CRAP 40.5, complejidad 15, cobertura 25.0%',
			'  src.lib.core.mod7: fn7 — CRAP 30.5, complejidad 14, cobertura 30.0%'
		]);
		expect(llamadas()).toEqual(['crapper --threshold 10 --coverage-command npm test src/lib/core', 'crapper --threshold 10 --use-existing-coverage src/lib/core']);
		expect(arbol()).toBe('');
		expect(readFileSync(join(repo, '.metrics/crap.edn'), 'utf8')).toBe(git(repo, 'show', 'HEAD:.metrics/crap.edn') + '\n');
	});

	it('a passing crapper prints no offenders, runs once and leaves the tree clean', () => {
		conCrapper();
		writeFileSync(join(raiz, 'bien'), '');
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).not.toContain('las peores funciones');
		expect(llamadas()).toHaveLength(1);
		expect(arbol()).toBe('');
	});

	it('another failing step keeps its output as before, without offenders', () => {
		writeFileSync(join(raiz, 'falla'), '');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).not.toContain('las peores funciones');
	});
});

describe('gate: an empty quote in ## Specs does not count as a quote', () => {
	const PAQUETE = 'docs/pipeline/paquetes/ejemplo.md';

	function conPaquete(specs: string): void {
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, roles: { ...gate.roles, qa: { checks: ['specsQuoted'], steps: [] } } } }));
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(repo, 'docs/spec.md'), '# Spec\n\nregla 1\n\nregla 2\n');
		writeFileSync(join(repo, PAQUETE), `# ej\n\n## Specs\n${specs}\n\n## Artefactos\n`);
		writeFileSync(join(repo, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		commitDeQa('docs/hecho.txt');
	}

	it.each(['«»', '«   »', '«\n  »'])('fails an S# whose quote is %j, naming the S# and the package', (vacia) => {
		conPaquete(`- **S1** (§1): «regla 1»\n- **S2** (§2): ${vacia}`);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toBe(`GATE qa: FALLA — la cita «» de S2 está vacía en ${PAQUETE}: citá la regla textual de docs/spec.md\n`);
	});

	it('still passes when every S# quotes a rule that is in the spec', () => {
		conPaquete('- **S1** (§1): «regla 1»\n- **S2** (§2): «regla 2»');
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('GATE qa: OK');
	});

	it('still fails a quote that is not in the spec', () => {
		conPaquete('- **S1** (§1): «regla 1»\n- **S2** (§2): «otra»');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('estas citas no están textuales en docs/spec.md: S2');
	});
});

describe('gate: a step with `when.paths` runs only if the commit touches one of them', () => {
	function conPasos(when: unknown): void {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const gated = when === undefined ? { command: 'npm run gated --silent' } : { command: 'npm run gated --silent', when };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { gated, plain: { command: 'npm run plain --silent' } }, roles: { ...gate.roles, qa: { steps: ['gated', 'plain'] } } } }));
	}
	const progreso = () => readFileSync(join(repo, 'tmp/progreso.log'), 'utf8');

	it('skips the step, logs why and counts it as passed when the commit touches none of the paths', () => {
		conPasos({ paths: ['e2e/', 'package.json'] });
		commitDeQa('src/otro.txt');
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run plain --silent']);
		expect(progreso()).toContain('qa: gate: paso gated omitido: el commit no toca e2e/, package.json\n');
	});

	it.each([
		['a directory prefix', ['e2e/'], 'e2e/a/b.spec.ts'],
		['an exact file', ['package.json'], 'package.json']
	])('runs the step when the commit touches %s', (_, paths, archivo) => {
		conPasos({ paths });
		commitDeQa(archivo);
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run gated --silent', 'npm run plain --silent']);
		expect(progreso()).not.toContain('omitido');
	});

	it('an entry without a trailing slash does not match by prefix', () => {
		conPasos({ paths: ['e2e'] });
		commitDeQa('e2e/a.spec.ts');
		correrGate();
		expect(llamadas()).toEqual(['npm run plain --silent']);
	});

	it.each([[{ paths: [] }], [{ paths: [''] }], [{ paths: 'e2e/' }], [{}]])('rejects the invalid when %j naming the step', (when) => {
		conPasos(when);
		const r = correrGate();
		expect(r.codigo).not.toBe(0);
		expect(r.salida).toContain('bdd-pipeline: el paso gated: when.paths tiene que ser una lista no vacía de rutas no vacías');
	});

	it('runs the step when an earlier commit no green gate covered touched the path, though the last one did not', () => {
		conPasos({ paths: ['e2e/'] });
		expect(correrGate().codigo).toBe(0);
		commitDeQa('e2e/a.spec.ts');
		commitDeQa('src/otro.txt');
		const antes = llamadas().length;
		expect(correrGate().codigo).toBe(0);
		expect(llamadas().slice(antes)).toEqual(['npm run gated --silent', 'npm run plain --silent']);
	});

	it('skips the step once a green gate covered the commit that touched the path', () => {
		conPasos({ paths: ['e2e/'] });
		commitDeQa('e2e/a.spec.ts');
		expect(correrGate().codigo).toBe(0);
		commitDeQa('src/otro.txt');
		const antes = llamadas().length;
		expect(correrGate().codigo).toBe(0);
		expect(llamadas().slice(antes)).toEqual(['npm run plain --silent']);
	});

	it('a failed gate covers nothing: the next gate still runs the step for the uncovered commit', () => {
		conPasos({ paths: ['e2e/'] });
		expect(correrGate().codigo).toBe(0);
		commitDeQa('e2e/a.spec.ts');
		writeFileSync(join(raiz, 'falla'), '');
		expect(correrGate().codigo).toBe(1);
		rmSync(join(raiz, 'falla'));
		commitDeQa('src/otro.txt');
		const antes = llamadas().length;
		expect(correrGate().codigo).toBe(0);
		expect(llamadas().slice(antes)).toEqual(['npm run gated --silent', 'npm run plain --silent']);
	});

	it('a step without `when` runs as before', () => {
		conPasos(undefined);
		commitDeQa('src/otro.txt');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run gated --silent', 'npm run plain --silent']);
	});
});

describe('gate: {{packageTests}} is the generated tests of the package features plus the features changed in this feature', () => {
	/** A package listing two features, a third feature from an earlier package and a step that prints the list. */
	function conPaquete(pendientes = ''): void {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const lista = { command: 'npm run aceptacion --silent -- {{packageTests}}' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { lista }, roles: { ...gate.roles, qa: { steps: ['lista'] } } } }));
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(repo, 'docs/pipeline/paquetes/una.md'), '# una\n\n## Artefactos\n\n- Gherkin: `features/una-a.feature` (S1), `features/una-b.feature` (S2)\n');
		for (const f of ['una-a', 'una-b', 'vieja']) writeFileSync(join(repo, `features/${f}.feature`), `Feature: ${f}\n`);
		writeFileSync(join(repo, 'docs/pipeline/pendientes.txt'), pendientes);
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `features\n\nBy qa.\n\n${FIRMA}`);
		git(repo, 'branch', '-f', 'v2', 'HEAD');
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/una.md\n');
	}
	const generado = (stem: string) => `acceptance/generated/${stem}.acceptance.test.ts`;

	it('lists only the package features, not the implemented features of earlier packages', () => {
		conPaquete();
		commitDeQa('src/otro.txt');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toEqual([`npm run aceptacion --silent -- ${generado('una-a')} ${generado('una-b')}`]);
	});

	it('adds a feature of another package that changed since the feature base', () => {
		conPaquete();
		commitDeQa('features/vieja.feature');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toEqual([`npm run aceptacion --silent -- ${generado('una-a')} ${generado('una-b')} ${generado('vieja')}`]);
	});

	it('leaves out the pending features', () => {
		conPaquete('una-b\n');
		commitDeQa('src/otro.txt');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toEqual([`npm run aceptacion --silent -- ${generado('una-a')}`]);
	});

	it('without a current package and no changed feature the list is empty, and the step is skipped instead of running unfiltered', () => {
		conPaquete();
		rmSync(join(repo, 'tmp/paquete-actual'));
		commitDeQa('src/otro.txt');
		const { codigo, salida } = correrGate();
		expect(codigo).toBe(0);
		expect(llamadas()).toEqual([]);
		expect(salida).toContain('- lista: omitido, {{packageTests}} no tiene tests');
		expect(readFileSync(join(repo, 'tmp/progreso.log'), 'utf8')).toMatch(/qa: gate: paso lista omitido: \{\{packageTests\}\} no tiene tests\n/);
	});

	it('with every feature pending, {{implementedTests}} is empty and the step is skipped', () => {
		conPaquete('una-a\nuna-b\nvieja\n');
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		const implementados = { command: 'npm run aceptacion --silent -- {{implementedTests}}' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { implementados }, roles: { ...gate.roles, qa: { steps: ['implementados'] } } } }));
		commitDeQa('src/otro.txt');
		const { codigo, salida } = correrGate();
		expect(codigo).toBe(0);
		expect(llamadas()).toEqual([]);
		expect(salida).toContain('- implementados: omitido, {{implementedTests}} no tiene tests');
	});

	it('a step that uses the list through a var still runs: the var may carry other filters', () => {
		conPaquete();
		rmSync(join(repo, 'tmp/paquete-actual'));
		const gate = configEjemplo().gate as { roles: Record<string, unknown>; vars: Record<string, string> };
		const lista = { command: '{{correrLista}}' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, vars: { ...gate.vars, correrLista: 'npm run aceptacion --silent -- src/ {{packageTests}}' }, steps: { lista }, roles: { ...gate.roles, qa: { steps: ['lista'] } } } }));
		commitDeQa('src/otro.txt');
		expect(correrGate().codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run aceptacion --silent -- src/']);
	});
});

describe('gate: the commit stays inside the role section of the package', () => {
	/** A package whose ui section allows only src/ui/, and a ui gate with no steps. */
	function conSuperficie(): void {
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, roles: { ...gate.roles, ui: { steps: [] } } } }));
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(repo, 'docs/pipeline/paquetes/una.md'), '# una\n\n## ui\n\n**Puede editar**: `src/ui/`\n');
		writeFileSync(join(repo, 'docs/pipeline/pendientes.txt'), 'una\n');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `paquete\n\nBy qa.\n\n${FIRMA}`);
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/una.md\n');
	}

	it('a file outside the section fails the gate and is named', () => {
		conSuperficie();
		commitDe('ui', 'src/otro.txt');
		const r = correrGate('ui');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE ui: FALLA — el commit toca archivos fuera de tu sección del paquete: src/otro.txt');
	});

	it('the pending file is inside every section: the role that makes a feature pass takes it out', () => {
		conSuperficie();
		commitDe('ui', 'src/ui/vista.ts');
		writeFileSync(join(repo, 'docs/pipeline/pendientes.txt'), '');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', `una pasa\n\nBy ui.\n\n${FIRMA}`);
		const r = correrGate('ui');
		expect(r.salida).toContain('GATE ui: OK');
		expect(r.codigo).toBe(0);
	});
});

describe('gate: the generated acceptance files are restored after the steps', () => {
	/** A step that regenerates like `generate` after a .feature changed: rewrites a tracked file and adds a new one. */
	function conGenerar(): void {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = { command: 'echo nuevo > acceptance/generated/una.json && echo nuevo > acceptance/generated/otra.json' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { generar: paso }, roles: { ...gate.roles, qa: { steps: ['generar'] } } } }));
		commitDeQa('acceptance/generated/una.json');
	}

	const arbol = () => git(repo, 'status', '--porcelain');

	it('a role that does not own them passes and leaves the tree clean, tracked and new files alike', () => {
		conGenerar();
		const antes = readFileSync(join(repo, 'acceptance/generated/una.json'), 'utf8');
		const r = correrGate();
		expect(r.salida).toContain('GATE qa: OK');
		expect(r.codigo).toBe(0);
		expect(arbol()).toBe('');
		expect(readFileSync(join(repo, 'acceptance/generated/una.json'), 'utf8')).toBe(antes);
	});

	it('a failing step restores them too', () => {
		conGenerar();
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { generar: { command: 'echo nuevo > acceptance/generated/otra.json && false' } }, roles: { ...gate.roles, qa: { steps: ['generar'] } } } }));
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(arbol()).toBe('');
	});
});

describe('gate: parallel step groups', () => {
	it('runs steps in an array group concurrently before moving to the next step', () => {
		const log = join(repo, 'tmp/par.log');
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(
			config,
			configEjemplo({
				gate: {
					...gate,
					manifests: [],
					steps: {
						a: { command: `echo "inicio a" >> ${log}; sleep 0.3; echo "fin a" >> ${log}` },
						b: { command: `echo "inicio b" >> ${log}; sleep 0.3; echo "fin b" >> ${log}` },
						c: { command: `echo "inicio c" >> ${log}` }
					},
					roles: { ...gate.roles, qa: { steps: [['a', 'b'], 'c'] } }
				}
			})
		);
		commitDeQa('src/a.ts');
		const r = correrGate();
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('✓ a');
		expect(r.salida).toContain('✓ b');
		expect(r.salida).toContain('✓ c');
		const lineas = readFileSync(log, 'utf8').trim().split('\n');
		// Both a and b start before either finishes; c starts after both finish.
		expect(lineas.slice(0, 2).sort()).toEqual(['inicio a', 'inicio b']);
		expect(lineas[4]).toBe('inicio c');
	});

	it('fails the gate when any step in a parallel group fails and does not run later steps', () => {
		const marca = join(repo, 'tmp/c-corrio');
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(
			config,
			configEjemplo({
				gate: {
					...gate,
					manifests: [],
					steps: {
						ok: { command: 'true' },
						malo: { command: 'echo boom >&2; exit 1' },
						despues: { command: `touch ${marca}` }
					},
					roles: { ...gate.roles, qa: { steps: [['ok', 'malo'], 'despues'] } }
				}
			})
		);
		commitDeQa('src/a.ts');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('GATE qa: FALLA en malo');
		expect(r.salida).toContain('boom');
		expect(existsSync(marca)).toBe(false);
	});

	it('rejects an empty parallel step group in config', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, roles: { ...gate.roles, qa: { steps: [[]] } } } }));
		commitDeQa('src/a.ts');
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('grupo paralelo');
	});
});

describe('gate: batched perChangedFile steps (batch: true)', () => {
	function conBatch(): string {
		const log = join(raiz, 'batch.log');
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = {
			kind: 'perChangedFile',
			match: '^src/[^/]+\\.ts$',
			batch: true,
			name: 'mutate {{files}}',
			command: `echo "{{files}}" >> ${log}`
		};
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { ...gate.steps, mutar: paso }, roles: { ...gate.roles, qa: { steps: ['mutar'] } } } }));
		return log;
	}

	it('runs all uncached changed files in one invocation and reuses unchanged files individually on later runs', () => {
		const log = conBatch();
		commitDeQa('src/a.ts');
		commitDeQa('src/b.ts');

		const r1 = correrGate();
		expect(r1.codigo).toBe(0);
		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['src/a.ts src/b.ts']);

		// Edit only src/b.ts in a new commit: src/a.ts is reused, only src/b.ts runs.
		commitDeQa('src/b.ts');
		const r2 = correrGate();
		expect(r2.codigo).toBe(0);
		expect(r2.salida).toContain('✓ mutate src/a.ts (already passed with this file)');
		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['src/a.ts src/b.ts', 'src/b.ts']);

		// Commit touching a non-matching file: both src/a.ts and src/b.ts are reused, command never runs again.
		commitDeQa('docs/nota.md');
		const r3 = correrGate();
		expect(r3.codigo).toBe(0);
		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['src/a.ts src/b.ts', 'src/b.ts']);
	});

	it('rejects non-boolean batch in config', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = { kind: 'perChangedFile', match: '^src/', batch: 'yes', name: 'm', command: 'true' };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { ...gate.steps, m: paso }, roles: { ...gate.roles, qa: { steps: ['m'] } } } }));
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('batch tiene que ser booleano');
	});
});

describe('gate: {{changedFiles}} template variable', () => {
	it('expands changed existing files since feature base and skips when empty', () => {
		const log = join(raiz, 'changed.log');
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const paso = { command: `echo "{{changedFiles}}" >> ${log}` };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { rel: paso }, roles: { ...gate.roles, qa: { steps: ['rel'] } } } }));
		// Reset feature base to current HEAD so next commit is clean, then test empty commit.
		git(repo, 'branch', '-f', 'v2', 'HEAD');
		git(repo, 'commit', '-q', '--allow-empty', '-m', `vacio\n\nBy qa.\n\n${FIRMA}`);
		const rVacio = correrGate();
		expect(rVacio.codigo).toBe(0);
		expect(rVacio.salida).toContain('{{changedFiles}} no tiene archivos');
		expect(existsSync(log)).toBe(false);

		commitDeQa('src/a.ts');
		commitDeQa('src/b.ts');
		const rCon = correrGate();
		expect(rCon.codigo).toBe(0);
		expect(readFileSync(log, 'utf8').trim()).toBe('src/a.ts src/b.ts');
	});
});

describe('gate: cross-role input-hashed step caching (inputs)', () => {
	it('reuses a command step across consecutive roles when its declared inputs did not change, and re-runs when they do', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const steps = {
			unit: { command: 'npm run unit --silent', inputs: ['src/', 'package.json'] }
		};
		const roles = {
			...gate.roles,
			core: { steps: ['unit'] },
			acceptance: { steps: ['unit'] },
			cleaner: { steps: ['unit'] }
		};
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps, roles } }));

		// core edits src/app.ts -> runs unit.
		commitDe('core', 'src/app.ts');
		const rCore = correrGate('core');
		expect(rCore.codigo).toBe(0);
		expect(llamadas()).toEqual(['npm run unit --silent']);

		// acceptance edits docs/other.md (outside inputs) -> unit is reused without running!
		commitDe('acceptance', 'docs/other.md');
		const rAcc = correrGate('acceptance');
		expect(rAcc.codigo).toBe(0);
		expect(rAcc.salida).toContain('✓ unit (cached: inputs unchanged)');
		expect(llamadas()).toEqual(['npm run unit --silent']);

		// cleaner edits src/app.ts (inside inputs) -> cache invalidates and unit runs again!
		commitDe('cleaner', 'src/app.ts');
		const rClean = correrGate('cleaner');
		expect(rClean.codigo).toBe(0);
		expect(rClean.salida).not.toContain('cached: inputs unchanged');
		expect(llamadas()).toEqual(['npm run unit --silent', 'npm run unit --silent']);
	});

	/** qa runs `mutar` once per changed src file that is not a test; `extra` goes into the step. */
	function conPasoPorArchivo(extra: Record<string, unknown>): string {
		const log = join(raiz, 'mutados');
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const mutar = { kind: 'perChangedFile', match: '^src/[^/]+\\.ts$', exclude: '\\.test\\.ts$', name: 'mutar {{file}}', command: `echo {{file}} >> ${log}`, ...extra };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { ...gate.steps, mutar }, roles: { ...gate.roles, qa: { steps: ['mutar'] } } } }));
		return log;
	}

	it.each([
		['one run per file', {}],
		['batch', { batch: true, name: 'mutar {{files}}', command: undefined }]
	])('a per-file step with inputs runs again when a matching test changes, and only then (%s)', (_nombre, extra) => {
		const log = conPasoPorArchivo({ inputs: ['src/*.test.ts'] });
		if ('batch' in extra) conPasoPorArchivo({ ...extra, command: `echo {{files}} >> ${log}`, inputs: ['src/*.test.ts'] });
		const corridos = () => readFileSync(log, 'utf8').trim().split('\n');
		commitDeQa('src/a.ts');
		expect(correrGate().codigo).toBe(0);
		expect(corridos()).toEqual(['src/a.ts']);

		commitDeQa('docs/otro.md');
		const reuso = correrGate();
		expect(reuso.codigo).toBe(0);
		expect(reuso.salida).toContain('✓ mutar src/a.ts (already passed with this file)');
		expect(corridos()).toEqual(['src/a.ts']);

		commitDeQa('src/sub/a.test.ts');
		const otraVez = correrGate();
		expect(otraVez.codigo).toBe(0);
		expect(otraVez.salida).not.toContain('already passed with this file');
		expect(corridos()).toEqual(['src/a.ts', 'src/a.ts']);
	});

	it.each([[[]], [['']], ['src/']])('rejects invalid inputs %j in config', (inputs) => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { u: { command: 'true', inputs } }, roles: { ...gate.roles, qa: { steps: ['u'] } } } }));
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('inputs tiene que ser una lista no vacía');
	});
});

describe('perChangedFile with parallel: true', () => {
	it('runs uncached matched files concurrently and stamps each file for reuse', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const barrera = join(raiz, 'barrera');
		const script = join(raiz, 'barrera.cjs');
		writeFileSync(
			script,
			`const fs = require('node:fs');
const p = ${JSON.stringify(barrera)};
fs.appendFileSync(p, process.argv[2] + '\\n');
const fin = Date.now() + 2000;
while (Date.now() < fin && fs.readFileSync(p, 'utf8').trim().split('\\n').length < 2) {}
if (fs.readFileSync(p, 'utf8').trim().split('\\n').length < 2) process.exit(1);
`
		);
		escribirConfig(
			config,
			configEjemplo({
				gate: {
					...gate,
					steps: {
						par: {
							kind: 'perChangedFile',
							parallel: true,
							match: '^src/.+\\.ts$',
							name: 'par {{file}}',
							command: `node ${script} {{file}}`
						}
					},
					roles: { ...gate.roles, qa: { steps: ['par'] } }
				}
			})
		);
		mkdirSync(join(repo, 'src'), { recursive: true });
		writeFileSync(join(repo, 'src/a.ts'), 'export const a = 1;\n');
		writeFileSync(join(repo, 'src/b.ts'), 'export const b = 2;\n');
		git(repo, 'add', 'src/a.ts', 'src/b.ts');
		git(repo, 'commit', '-q', '-m', `dos\n\nBy qa.\n\n${FIRMA}`);

		// Both files must overlap in execution to pass the 2-process barrier.
		const r1 = correrGate('qa');
		expect(r1.codigo).toBe(0);
		expect(r1.salida).toContain('✓ par src/a.ts');
		expect(r1.salida).toContain('✓ par src/b.ts');

		// A new commit without touching src/ reuses both files without running the barrier command again.
		rmSync(barrera);
		git(repo, 'commit', '-q', '--allow-empty', '-m', `otro\n\nBy qa.\n\n${FIRMA}`);
		const r2 = correrGate('qa');
		expect(r2.codigo).toBe(0);
		expect(r2.salida).toContain('✓ par src/a.ts (already passed with this file)');
		expect(r2.salida).toContain('✓ par src/b.ts (already passed with this file)');
		expect(existsSync(barrera)).toBe(false);
	});

	it('rejects non-boolean parallel in config', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(
			config,
			configEjemplo({
				gate: {
					...gate,
					steps: { par: { kind: 'perChangedFile', parallel: 'yes', match: '^src/', name: 'par {{file}}', command: 'true' } },
					roles: { ...gate.roles, qa: { steps: ['par'] } }
				}
			})
		);
		const r = correrGate();
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('parallel tiene que ser booleano');
	});

	it('cancels slow sibling steps immediately when a step in a parallel group fails', () => {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(
			config,
			configEjemplo({
				gate: {
					...gate,
					steps: {
						rapido: { command: 'echo fallo_rapido >&2; exit 1' },
						lento: { command: 'sleep 10' }
					},
					roles: { ...gate.roles, qa: { steps: [['rapido', 'lento']] } }
				}
			})
		);
		git(repo, 'commit', '-q', '--allow-empty', '-m', `failfast\n\nBy qa.\n\n${FIRMA}`);
		const inicio = Date.now();
		const r = correrGate('qa');
		const duracion = Date.now() - inicio;
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('FALLA en rapido');
		expect(duracion).toBeLessThan(3_000);
	});
});



describe('el gate anota cada ejecución en tmp/tiempos.jsonl, para el desglose de eta', () => {
	const registro = () =>
		existsSync(join(repo, 'tmp/tiempos.jsonl'))
			? readFileSync(join(repo, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { tipo: string; rol: string; inicio: number; fin: number; resultado: string; pasos: Record<string, number> })
			: [];

	/** qa runs a slow step, a per-file step over src/*.ts, a step only for web/ and two concurrent steps. */
	beforeEach(() => {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { roles: Record<string, unknown> };
		const steps = {
			lento: { command: `sleep $(cat ${raiz}/espera 2>/dev/null || echo 0.3); [ ! -f ${raiz}/falla ]` },
			'lint {{file}}': { kind: 'perChangedFile', match: '^src/.*\\.ts$', name: 'lint {{file}}', command: 'sleep 0.1 && test -f {{file}}' },
			e2e: { command: 'true', when: { paths: ['web/'] } },
			izq: { command: 'sleep 0.2' },
			der: { command: 'true' }
		};
		config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gate, steps, roles: { ...gate.roles, qa: { steps: ['lento', 'lint {{file}}', 'e2e', ['izq', 'der']] } } } }));
		commitDeQa('src/a.ts');
		commitDeQa('src/b.ts');
	});

	it('una ejecución que corre sus pasos: inicio, fin, resultado y el tiempo de cada paso que corrió, por su nombre en gate.steps', () => {
		const antes = Date.now();
		expect(correrGate().codigo).toBe(0);
		const [ejecucion, ...resto] = registro();
		expect(resto).toEqual([]);
		expect(ejecucion).toMatchObject({ tipo: 'gate', rol: 'qa', resultado: 'paso' });
		expect(Object.keys(ejecucion.pasos).sort()).toEqual(['der', 'izq', 'lento', 'lint {{file}}']);
		expect(ejecucion.pasos.lento).toBeGreaterThanOrEqual(300);
		expect(ejecucion.pasos['lint {{file}}']).toBeGreaterThanOrEqual(200);
		expect(ejecucion.pasos.izq).toBeGreaterThanOrEqual(200);
		expect(ejecucion.inicio).toBeGreaterThanOrEqual(antes);
		expect(ejecucion.fin - ejecucion.inicio).toBeGreaterThanOrEqual(ejecucion.pasos.lento + ejecucion.pasos['lint {{file}}']);
	});

	it('el mismo commit reusa el resultado entero (reuso, sin pasos); una falla antes de los pasos o en un paso es fallo', () => {
		expect(correrGate().codigo).toBe(0);
		expect(correrGate().codigo).toBe(0);
		writeFileSync(join(repo, 'src/a.ts'), 'sin commitear\n');
		expect(correrGate().codigo).toBe(1);
		git(repo, 'checkout', '--', 'src/a.ts');
		writeFileSync(join(raiz, 'falla'), '');
		commitDeQa('src/c.ts');
		expect(correrGate().codigo).toBe(1);
		expect(correrGate().codigo).toBe(1);
		expect(registro().map((e) => [e.resultado, Object.keys(e.pasos)])).toEqual([
			['paso', expect.any(Array)],
			['reuso', []],
			['fallo', []],
			['fallo', ['lento']],
			['reuso', []]
		]);
	});

	it('sin tiempo es fallo, con los pasos hasta el corte; un gate que el bloqueo rechaza no anota nada', () => {
		writeFileSync(join(raiz, 'espera'), '2');
		const bin = join(raiz, 'bin');
		const r = spawnSync(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, BDD_PIPELINE_DEADLINE: String(Date.now() + 1500) } });
		expect(r.status).toBe(124);
		expect(registro()).toMatchObject([{ resultado: 'fallo', pasos: { lento: expect.any(Number) } }]);
		expect(Object.keys(registro()[0].pasos)).toEqual(['lento']);
		writeFileSync(join(repo, 'tmp/gate.lock'), JSON.stringify({ pid: process.pid, role: 'core', since: Date.now() }));
		expect(correrGate().codigo).toBe(3);
		expect(registro()).toHaveLength(1);
	});
});

describe('gate: warns of a step that took more than twice its usual time', () => {
	const MINUTO = 60_000;
	const registro = () => join(repo, 'tmp/tiempos.jsonl');
	const progreso = () => readFileSync(join(repo, 'tmp/progreso.log'), 'utf8');

	/** Past gates of the step, in ms, oldest first; they ended before now. */
	function historia(paso: string, tiempos: number[], resultado = 'paso'): void {
		mkdirSync(join(repo, 'tmp'), { recursive: true });
		const ahora = Date.now();
		const lineas = tiempos.map((ms, i) => {
			const fin = ahora - (tiempos.length - i) * 60 * MINUTO;
			return JSON.stringify({ tipo: 'gate', rol: 'qa', inicio: fin - ms, fin, resultado, pasos: { [paso]: ms } });
		});
		writeFileSync(registro(), `${lineas.join('\n')}\n`, { flag: 'a' });
	}

	/** A Date.now that jumps ahead by `<raiz>/salto` ms while the step runs, so a slow step does not need a slow test. */
	function correrConReloj(ms: number, pasos: Record<string, unknown>, orden: unknown[] = Object.keys(pasos)) {
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { roles: Record<string, unknown> };
		config = escribirConfig(join(raiz, 'bdd-pipeline.config.json'), configEjemplo({ gate: { ...gate, steps: pasos, roles: { ...gate.roles, qa: { steps: orden } } } }));
		const reloj = join(raiz, 'reloj.mjs');
		writeFileSync(reloj, `import { existsSync } from 'node:fs';\nconst real = Date.now;\nDate.now = () => real() + (existsSync(${JSON.stringify(join(raiz, 'salto'))}) ? ${ms} : 0);\n`);
		const bin = join(raiz, 'bin');
		const r = spawnSync(process.execPath, ['--import', reloj, CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config } });
		return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
	}

	const saltar = () => `touch ${raiz}/salto`;

	it('names the step, its time and the usual one, in the output and in progreso.log, and the gate still passes', () => {
		historia('e2e', [5, 5, 6, 5, 5].map((m) => m * MINUTO));
		const { codigo, salida } = correrConReloj(15 * MINUTO, { e2e: { command: saltar() } });
		expect(codigo).toBe(0);
		expect(salida).toContain('GATE qa: OK');
		expect(salida).toContain('⚠ e2e tardó 15 min, más del doble de lo habitual (5 min en sus últimas 5 corridas)');
		expect(progreso()).toMatch(/ qa: gate: e2e tardó 15 min, más del doble de lo habitual \(5 min en sus últimas 5 corridas\)\n/);
	});

	it('says nothing at up to twice the usual time', () => {
		historia('e2e', [5, 5, 5, 5, 5].map((m) => m * MINUTO));
		const { codigo, salida } = correrConReloj(9 * MINUTO, { e2e: { command: saltar() } });
		expect(codigo).toBe(0);
		expect(salida).not.toContain('lo habitual');
		expect(progreso()).not.toContain('lo habitual');
	});

	it('says nothing when the extra time is under a minute: a short step doubles for any reason', () => {
		historia('types', [5, 5, 5, 5, 5].map((s) => s * 1000));
		expect(correrConReloj(50_000, { types: { command: saltar() } }).salida).not.toContain('lo habitual');
	});

	it('gives times under two minutes in seconds', () => {
		historia('types', [5, 5, 5, 5, 5].map((s) => s * 1000));
		expect(correrConReloj(80_000, { types: { command: saltar() } }).salida).toContain('⚠ types tardó 80 s, más del doble de lo habitual (5 s en sus últimas 5 corridas)');
	});

	it('says nothing with fewer than five passed runs: failed ones do not count', () => {
		historia('e2e', [5, 5, 5, 5].map((m) => m * MINUTO));
		historia('e2e', [5, 5, 5].map((m) => m * MINUTO), 'fallo');
		expect(correrConReloj(30 * MINUTO, { e2e: { command: saltar() } }).salida).not.toContain('lo habitual');
	});

	it('the usual time is the median of the last twenty runs, so one slow run does not hide the next', () => {
		historia('e2e', [...Array(30).fill(40), ...Array(19).fill(5), 40].map((m) => m * MINUTO));
		expect(correrConReloj(15 * MINUTO, { e2e: { command: saltar() } }).salida).toContain('⚠ e2e tardó 15 min, más del doble de lo habitual (5 min en sus últimas 20 corridas)');
	});

	it('says nothing of a step whose work follows the size of the change', () => {
		commitDeQa('src/a.ts');
		historia('lint {{file}}', Array(5).fill(MINUTO));
		historia('related', Array(5).fill(MINUTO));
		const porArchivo = { 'lint {{file}}': { kind: 'perChangedFile', match: '^src/.*\\.ts$', name: 'lint {{file}}', command: `${saltar()}; test -f {{file}}` } };
		expect(correrConReloj(30 * MINUTO, porArchivo).salida).not.toContain('lo habitual');
		rmSync(join(raiz, 'salto'));
		expect(correrConReloj(30 * MINUTO, { related: { command: `${saltar()}; : {{changedFiles}}` } }).salida).not.toContain('lo habitual');
	});

	it('nor of one that runs the generated tests of the package', () => {
		historia('acceptance', Array(5).fill(MINUTO));
		mkdirSync(join(repo, 'docs/pipeline/paquetes'), { recursive: true });
		mkdirSync(join(repo, 'features'), { recursive: true });
		writeFileSync(join(repo, 'features/una.feature'), 'Feature: una\n');
		writeFileSync(join(repo, 'docs/pipeline/paquetes/una.md'), '# una\n\n## Artefactos\n\n- Gherkin: `features/una.feature` (S1)\n');
		commitDeQa();
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/pipeline/paquetes/una.md\n');
		const { codigo, salida } = correrConReloj(30 * MINUTO, { acceptance: { command: `${saltar()}; echo {{packageTests}} > ${raiz}/lista` } });
		expect(codigo).toBe(0);
		expect(readFileSync(join(raiz, 'lista'), 'utf8')).toContain('una.acceptance.test.ts');
		expect(salida).not.toContain('lo habitual');
	});

	it('also warns of a step of a parallel group', () => {
		historia('e2e', Array(5).fill(5 * MINUTO));
		expect(correrConReloj(15 * MINUTO, { e2e: { command: `${saltar()}; sleep 0.2` }, types: { command: 'true' } }, [['e2e', 'types']]).salida).toContain('⚠ e2e tardó 15 min');
	});
});

describe('gate: how each step ends', () => {
	const progreso = () => readFileSync(join(repo, 'tmp/progreso.log'), 'utf8').replace(/^\d\d:\d\d /gm, '');
	const rojo = () => join(repo, 'tmp/gate-rojo-qa');
	const verde = () => join(repo, 'tmp/gate-verde-qa');

	/** qa's gate is only these steps. */
	function configurar(steps: Record<string, unknown>, orden: unknown[] = Object.keys(steps), extra: Record<string, unknown> = {}): void {
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps, roles: { ...gate.roles, qa: { steps: orden } }, ...extra } }));
	}

	function conPlazo(ms: number) {
		const r = spawnSync(process.execPath, [CLI, 'gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: config, BDD_PIPELINE_DEADLINE: String(Date.now() + ms) } });
		return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
	}

	const SIETE = 'printf "1\\n2\\n3\\n4\\n5\\n6\\n7\\n"';

	it.each([
		['alone', ['corta']],
		['in a parallel group', [['corta', 'otro']]]
	])('a step that stops on the deadline, %s, is out of time: it is no failure to remember', (_caso, orden) => {
		configurar({ corta: { command: `${SIETE}; sleep 3; exit 124` }, otro: { command: 'true' } }, orden);
		expect(conPlazo(2_500)).toEqual({ codigo: 124, stdout: '', stderr: 'GATE qa: sin tiempo (BDD_PIPELINE_DEADLINE) en corta\n4\n5\n6\n7\n\n' });
		expect([existsSync(rojo()), existsSync(verde())]).toEqual([false, false]);
		expect(progreso()).toContain('qa: gate: sin tiempo en corta\n');
	});

	it.each([
		['124 before the deadline', 'exit 124', 60_000, 'GATE qa: FALLA en paso\n'],
		['another code past the deadline', 'sleep 3; exit 2', 2_500, 'GATE qa: FALLA en paso\n']
	])('a step that exits with %s failed', (_caso, command, ms, falla) => {
		configurar({ paso: { command } });
		const r = conPlazo(ms);
		expect([r.codigo, r.stderr]).toEqual([1, `${falla}\n`]);
		expect(JSON.parse(readFileSync(rojo(), 'utf8'))).toEqual({ huella: expect.stringMatching(/^[0-9a-f]{64}$/), falla, commit: git(repo, 'rev-parse', 'HEAD'), paso: 'paso' });
	});

	it('a failure shows only the last lines of the output, as many as failureLines', () => {
		configurar({ paso: { command: `${SIETE}; exit 1` } }, ['paso'], { failureLines: 3 });
		expect(correrGate().salida).toBe('GATE qa: FALLA en paso\n6\n7\n\n');
	});

	it('does not run a step whose port is taken by something else, nor the ones after it', async () => {
		const servidor = createServer();
		await new Promise<void>((resolver) => servidor.listen(0, '127.0.0.1', resolver));
		const { port } = servidor.address() as AddressInfo;
		try {
			configurar({ antes: { command: 'true' }, sirve: { command: `echo sirve >> ${raiz}/llamadas`, startsServer: true }, despues: { command: `echo despues >> ${raiz}/llamadas` } }, undefined, {
				servers: [{ port, command: 'vite preview de otro' }]
			});
			const r = correrGate();
			expect(r.codigo).toBe(1);
			expect(r.salida).toMatch(new RegExp(`^✓ antes\nGATE qa: FALLA en sirve — el puerto ${port} está ocupado por el pid ${process.pid} `));
			expect(progreso()).toBe('qa: gate: corriendo antes\nqa: gate: falla en sirve\n');
			expect(llamadas()).toEqual([]);
			expect(existsSync(rojo())).toBe(false);
		} finally {
			servidor.close();
		}
		const libre = correrGate();
		expect([libre.codigo, llamadas()]).toEqual([0, ['sirve', 'despues']]);
	});

	it('a parallel group says how each step went in its order, and the first one to fail is the one reported', () => {
		configurar({ a: { command: 'sleep 0.3' }, b: { command: 'true' } }, [['a', 'b']]);
		expect(correrGate()).toEqual({ codigo: 0, salida: '✓ a\n✓ b\nGATE qa: OK\n' });
		expect(progreso()).toBe('qa: gate: corriendo a\nqa: gate: corriendo b\nqa: gate: OK\n');

		// The shell of `c` waits for another process, which has to end with it.
		configurar({ a: { command: 'sleep 9' }, b: { command: 'echo salida; echo error >&2; exit 3' }, c: { command: 'sleep 9; true' } }, [['a', 'b', 'c']]);
		const inicio = Date.now();
		expect(correrGate()).toEqual({ codigo: 1, salida: 'GATE qa: FALLA en b\nsalida\nerror\n\n' });
		expect(Date.now() - inicio).toBeLessThan(8_000);
		expect(registroRojo(join(repo, 'tmp'), 'qa')?.paso).toBe('b');
	});

	it('in a parallel group, a step that exits 0 without passing its check cancels the others', () => {
		const tabla = 'Total  0  0  0  4';
		const mutador = (name: string, match: string, command: string) => ({ kind: 'perChangedFile', name, match, command, check: 'mutantsMeasured' });
		configurar({ sinMedir: mutador('sinMedir {{file}}', '^src/a', `echo '${tabla}'`), lento: { command: 'sleep 5' } }, [['lento', 'sinMedir']]);
		commitDeQa('src/a.ts');
		const inicio = Date.now();
		expect(correrGate()).toEqual({ codigo: 1, salida: `GATE qa: FALLA en sinMedir src/a.ts — ningún mutante medido de 4 sitios: revisá la cobertura\n${tabla}\n\n` });
		expect(Date.now() - inicio).toBeLessThan(4_000);

		const [medida, midio] = [`echo '${tabla.replace('0', '4')}'`, '✓ midio src/a.ts\n'];
		configurar({ midio: mutador('midio {{file}}', '^src/a', medida), otro: { command: 'true' } }, [['midio', 'otro']]);
		expect(correrGate()).toEqual({ codigo: 0, salida: `${midio}✓ otro\nGATE qa: OK\n` });
	});

	it.each([
		['passes', 'exit 0', 0],
		['fails', 'exit 1', 1],
		['is cancelled by another one', 'sleep 5', 1]
	])('the CRAP snapshot is put back when the crapper of a parallel group %s', (_caso, fin, codigo) => {
		const otro = fin === 'sleep 5' ? 'sleep 0.5; exit 1' : 'sleep 0.2';
		mkdirSync(join(repo, '.metrics'), { recursive: true });
		commitDeQa('.metrics/crap.edn');
		const antes = readFileSync(join(repo, '.metrics/crap.edn'), 'utf8');
		configurar({ crap: { command: `echo otra > .metrics/crap.edn; ${fin}`, diagnose: 'crap' }, otro: { command: otro } }, [['crap', 'otro']]);
		expect(correrGate().codigo).toBe(codigo);
		expect(readFileSync(join(repo, '.metrics/crap.edn'), 'utf8')).toBe(antes);
	});

	it('fails without a current package when the role has to check it', () => {
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, roles: { ...gate.roles, qa: { steps: ['check'], checks: ['log'] } } } }));
		expect(correrGate()).toEqual({ codigo: 1, salida: 'GATE qa: FALLA — no hay paquete actual (tmp/paquete-actual)\n' });
	});

	it('restores the manifests a step rewrote, and leaves alone what changed outside them', () => {
		commitDeQa('manifiestos/m.json');
		const antes = readFileSync(join(repo, 'manifiestos/m.json'), 'utf8');
		configurar({ paso: { command: 'echo otro > manifiestos/m.json; echo otro > cambio.txt' } }, ['paso'], { manifests: ['manifiestos/'] });
		expect(correrGate().codigo).toBe(0);
		expect(readFileSync(join(repo, 'manifiestos/m.json'), 'utf8')).toBe(antes);
		expect(git(repo, 'status', '--porcelain')).toBe('M cambio.txt');
	});
});

describe('the V8 compile cache of the CLI', () => {
	/** A copy of the tool, so its cache starts empty, run through its launcher. */
	function correrCopia(env: NodeJS.ProcessEnv = {}) {
		const herramienta = join(raiz, 'herramienta');
		cpSync('src', join(herramienta, 'src'), { recursive: true });
		cpSync('bdd-pipeline', join(herramienta, 'bdd-pipeline'));
		const { NODE_COMPILE_CACHE: _, ...limpio } = process.env;
		const r = spawnSync(join(herramienta, 'bdd-pipeline'), ['gate', 'qa'], { cwd: repo, encoding: 'utf8', env: { ...limpio, BDD_PIPELINE_CONFIG: config, ...env } });
		return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
	}
	const entradas = (carpeta: string) => (existsSync(carpeta) ? readdirSync(carpeta, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length : 0);
	const propia = () => entradas(join(raiz, 'herramienta/node_modules/.cache/bdd-pipeline-compile'));

	/** The step runs a module at a path of its own each time, as tests that write temporary modules do. */
	beforeEach(() => {
		const gate = configEjemplo().gate as { steps: object; roles: object };
		const command = `node -e 'require("fs").writeFileSync("tmp/m" + Date.now() + ".mjs", "export const uno = 1;")' && node "$(ls -t tmp/m*.mjs | head -1)" && printf '%s' "$NODE_COMPILE_CACHE" > "${raiz}/heredada"`;
		escribirConfig(config, configEjemplo({ gate: { ...gate, steps: { ...gate.steps, propio: { command } }, roles: { ...gate.roles, qa: { steps: ['propio'] } } } }));
	});

	it('keeps the CLI\'s modules and none of the project\'s, so it does not grow with every run', () => {
		expect(correrCopia()).toMatchObject({ codigo: 0 });
		const primera = propia();
		expect(primera).toBeGreaterThan(0);
		commitDeQa();
		expect(correrCopia()).toMatchObject({ codigo: 0 });
		expect(propia()).toBe(primera);
		expect(readFileSync(join(raiz, 'heredada'), 'utf8')).toBe('');
	});

	it('a NODE_COMPILE_CACHE of the user reaches the project\'s commands too', () => {
		const suya = join(raiz, 'cache-suya');
		expect(correrCopia({ NODE_COMPILE_CACHE: suya })).toMatchObject({ codigo: 0 });
		expect(readFileSync(join(raiz, 'heredada'), 'utf8')).toBe(suya);
		expect(entradas(suya)).toBeGreaterThan(0);
		expect(propia()).toBe(0);
	});
});

describe('gate: the steps a perChangedFile or perPackageFeature definition becomes', () => {
	const corridos = () => (existsSync(join(raiz, 'corridos')) ? readFileSync(join(raiz, 'corridos'), 'utf8').trim().split('\n') : []);
	/** The gate of qa with only this step, which writes its files in `corridos`; `corridos` starts empty. */
	function conPaso(paso: Record<string, unknown>): void {
		const gate = configEjemplo().gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps: { p: { name: 'p {{file}}', command: `echo {{file}} >> ${raiz}/corridos`, ...paso } }, roles: { ...gate.roles, qa: { steps: ['p'] } } } }));
		rmSync(join(raiz, 'corridos'), { force: true });
	}
	const pendiente = (texto: string) => {
		mkdirSync(join(repo, 'docs/pipeline'), { recursive: true });
		writeFileSync(join(repo, 'docs/pipeline/pendientes.txt'), texto);
	};
	const VERDE = 'GATE qa: OK\n';

	const ARCHIVOS = { kind: 'perChangedFile', match: '\\.(ts|feature)$' };
	/** Every kind of file a step can choose from. */
	function cambiarDeTodo(): void {
		pendiente('# nada\nlogin\n');
		for (const archivo of ['src/a.ts', 'src/a.test.ts', 'src/borrado.ts', 'docs/nota.md', 'features/lista.feature', 'features/login.feature', 'otra/login.feature']) commitDeQa(archivo);
		rmSync(join(repo, 'src/borrado.ts'));
		commitDeQa();
	}

	it.each([
		['the changed files that match and still exist', {}, ['features/lista.feature', 'features/login.feature', 'otra/login.feature', 'src/a.test.ts', 'src/a.ts']],
		['an empty exclude leaves nothing out', { exclude: '' }, ['features/lista.feature', 'features/login.feature', 'otra/login.feature', 'src/a.test.ts', 'src/a.ts']],
		['without the ones in exclude', { exclude: '\\.test\\.ts$' }, ['features/lista.feature', 'features/login.feature', 'otra/login.feature', 'src/a.ts']],
		['without the pending features with skipPending', { skipPending: true }, ['features/lista.feature', 'otra/login.feature', 'src/a.test.ts', 'src/a.ts']]
	])('runs on %s, one by one or in a batch', (_, opciones, archivos) => {
		cambiarDeTodo();
		conPaso({ ...ARCHIVOS, ...opciones });
		expect(correrGate()).toEqual({ codigo: 0, salida: archivos.map((a) => `✓ p ${a}\n`).join('') + VERDE });
		expect(corridos()).toEqual(archivos);

		conPaso({ ...ARCHIVOS, ...opciones, batch: true });
		commitDeQa();
		expect(correrGate()).toEqual({ codigo: 0, salida: `✓ p ${archivos.join(' ')}\n${VERDE}` });
		expect(corridos()).toEqual([archivos.join(' ')]);
	});

	it.each([[false], [true]])('has no step when no file matches (batch: %s)', (batch) => {
		conPaso({ ...ARCHIVOS, batch });
		expect(correrGate()).toEqual({ codigo: 0, salida: VERDE });
		expect(existsSync(join(repo, 'tmp/gate-pasos-qa.json'))).toBe(false);
	});

	it('a batch names its files in {{files}} and {{file}} alike, and later says each file that already passed before the ones it runs', () => {
		conPaso({ ...ARCHIVOS, batch: true, name: 'p {{files}} = {{file}}', command: `echo {{files}} = {{file}} >> ${raiz}/corridos` });
		for (const archivo of ['src/a.ts', 'src/b.ts', 'src/c.ts']) commitDeQa(archivo);
		expect(correrGate().salida).toBe(`✓ p src/a.ts src/b.ts src/c.ts = src/a.ts src/b.ts src/c.ts\n${VERDE}`);
		commitDeQa('src/b.ts');
		expect(correrGate().salida).toBe(`✓ p src/a.ts = src/a.ts (already passed with this file)\n✓ p src/c.ts = src/c.ts (already passed with this file)\n✓ p src/b.ts = src/b.ts\n${VERDE}`);
		commitDeQa();
		expect(correrGate().salida).toBe(`${['a', 'b', 'c'].map((n) => `✓ p src/${n}.ts = src/${n}.ts (already passed with this file)\n`).join('')}${VERDE}`);
		expect(corridos()).toEqual(['src/a.ts src/b.ts src/c.ts = src/a.ts src/b.ts src/c.ts', 'src/b.ts = src/b.ts']);
	});

	it('a batch that fails, by its exit code or by its check, records no file as passed', () => {
		commitDeQa('src/a.ts');
		const comando = `echo {{files}} >> ${raiz}/corridos; cat ${raiz}/salida; test ! -e ${raiz}/falla`;
		conPaso({ ...ARCHIVOS, batch: true, command: comando, check: 'nothingLeftToMutate' });
		writeFileSync(join(raiz, 'salida'), 'total=3\n');
		expect(correrGate()).toEqual({ codigo: 1, salida: expect.stringContaining('GATE qa: FALLA en p src/a.ts — quedaban 3 mutaciones sin registrar') });
		writeFileSync(join(raiz, 'salida'), 'total=0\n');
		writeFileSync(join(raiz, 'falla'), '');
		commitDeQa();
		expect(correrGate()).toEqual({ codigo: 1, salida: 'GATE qa: FALLA en p src/a.ts\ntotal=0\n\n' });
		rmSync(join(raiz, 'falla'));
		commitDeQa();
		expect(correrGate()).toEqual({ codigo: 0, salida: `✓ p src/a.ts\n${VERDE}` });
		expect(corridos()).toEqual(['src/a.ts', 'src/a.ts', 'src/a.ts']);
	});

	it('a batch runs a file again when its inputs or its command change', () => {
		const paso = { ...ARCHIVOS, match: '^src/', batch: true, inputs: ['datos.txt'] };
		conPaso(paso);
		commitDeQa('src/a.ts');
		expect(correrGate().codigo).toBe(0);
		commitDeQa('otro.txt');
		expect(correrGate().codigo).toBe(0);
		expect(corridos()).toEqual(['src/a.ts']);
		commitDeQa('datos.txt');
		expect(correrGate().codigo).toBe(0);
		expect(corridos()).toEqual(['src/a.ts', 'src/a.ts']);
		conPaso({ ...paso, command: `echo otra vez {{file}} >> ${raiz}/corridos` });
		expect(correrGate().codigo).toBe(0);
		expect(corridos()).toEqual(['otra vez src/a.ts']);
	});

	it('a batch that uses an empty test list is skipped, and its files count as not passed', () => {
		conPaso({ ...ARCHIVOS, batch: true, command: `echo {{files}} {{packageTests}} >> ${raiz}/corridos` });
		commitDeQa('src/a.ts');
		expect(correrGate()).toEqual({ codigo: 0, salida: `- p src/a.ts: omitido, {{packageTests}} no tiene tests\n${VERDE}` });
		commitDeQa();
		expect(correrGate().salida).toContain('- p src/a.ts: omitido');
		expect(corridos()).toEqual([]);
	});

	it('perPackageFeature runs on each feature the package lists, changed or not, and has no step without a package', () => {
		conPaso({ kind: 'perPackageFeature' });
		expect(correrGate()).toEqual({ codigo: 0, salida: VERDE });
		mkdirSync(join(repo, 'docs'), { recursive: true });
		writeFileSync(join(repo, 'docs/login.md'), '# login\n\n## Artefactos\n- Gherkin: `features/b.feature` (S1), `features/a.feature` (S2)\n\n## qa\n**Puede editar**: `cambio.txt`, `features/`\n');
		commitDeQa('features/a.feature');
		commitDeQa('features/b.feature');
		commitDeQa();
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/login.md\n');
		expect(correrGate()).toEqual({ codigo: 0, salida: `✓ p features/b.feature\n✓ p features/a.feature\n${VERDE}` });
		expect(corridos()).toEqual(['features/b.feature', 'features/a.feature']);
	});

	it.each([[undefined], ['command']])('a step of kind %s runs its command once, under its name in gate.steps', (kind) => {
		conPaso({ kind, name: undefined, command: `echo una >> ${raiz}/corridos` });
		expect(correrGate()).toEqual({ codigo: 0, salida: `✓ p\n${VERDE}` });
		expect(corridos()).toEqual(['una']);
	});
});

describe('gate: in what order the steps run, and which ones at the same time', () => {
	/** A command that logs its start and its end, with time in between for the others of its group to start. */
	const anotado = (nombre: string) => `echo "+${nombre}" >> ${raiz}/orden; sleep 0.3; echo "=${nombre}" >> ${raiz}/orden`;
	/** What ran at the same time, in order: the names of each group. */
	function grupos(): string[][] {
		const abiertos = new Set<string>();
		const todos: string[][] = [[]];
		for (const linea of readFileSync(join(raiz, 'orden'), 'utf8').trim().split('\n')) {
			const nombre = linea.slice(1);
			if (linea.startsWith('+')) {
				abiertos.add(nombre);
				todos.at(-1)?.push(nombre);
			} else {
				abiertos.delete(nombre);
				if (abiertos.size === 0) todos.push([]);
			}
		}
		return todos.slice(0, -1).map((g) => g.sort());
	}
	function conPasos(steps: Record<string, unknown>, deQa: unknown[], roles: Record<string, unknown> = {}): void {
		const gate = configEjemplo().gate as { roles: Record<string, unknown> };
		escribirConfig(config, configEjemplo({ gate: { ...gate, manifests: [], steps, roles: { ...gate.roles, qa: { steps: deQa } } }, roles }));
	}
	const comandos = (...nombres: string[]) => Object.fromEntries(nombres.map((n) => [n, { command: anotado(n) }]));
	const porArchivo = { kind: 'perChangedFile', match: '^src/', name: 'f {{file}}', command: `f=$(basename {{file}} .ts); ` };
	const deArchivos = (extra: Record<string, unknown> = {}) => ({ ...porArchivo, command: porArchivo.command + anotado('$f'), ...extra });
	const cambiar = (...nombres: string[]) => {
		for (const n of nombres) commitDeQa(`src/${n}.ts`);
	};

	it('a name runs alone and a list runs together, in the order of the config; `parallel` in a command step changes nothing', () => {
		conPasos({ ...comandos('a', 'b', 'c', 'd'), a: { command: anotado('a'), parallel: true } }, ['a', ['c', 'b'], 'd', ['a']]);
		expect(correrGate()).toEqual({ codigo: 0, salida: '✓ a\n✓ c\n✓ b\n✓ d\n✓ a\nGATE qa: OK\n' });
		expect(grupos()).toEqual([['a'], ['b', 'c'], ['d'], ['a']]);
	});

	it('the files of a parallel step run three at a time, and those of another one by one', () => {
		cambiar('a', 'b', 'c', 'd', 'e', 'f', 'g');
		conPasos({ p: deArchivos({ parallel: true }) }, ['p']);
		expect(correrGate().codigo).toBe(0);
		expect(grupos()).toEqual([['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]);
		rmSync(join(raiz, 'orden'));
		conPasos({ p: deArchivos({ match: '^src/[ab]', parallel: false }) }, ['p']);
		expect(correrGate().codigo).toBe(0);
		expect(grupos()).toEqual([['a'], ['b']]);
	});

	it('the files of a step inside a list run together with the rest of it, however many', () => {
		cambiar('a', 'b', 'c', 'd');
		conPasos({ ...comandos('z'), p: deArchivos() }, [['p', 'z']]);
		expect(correrGate().salida).toBe('✓ f src/a.ts\n✓ f src/b.ts\n✓ f src/c.ts\n✓ f src/d.ts\n✓ z\nGATE qa: OK\n');
		expect(grupos()).toEqual([['a', 'b', 'c', 'd', 'z']]);
	});

	it('the features of the package run together with parallel', () => {
		mkdirSync(join(repo, 'docs'), { recursive: true });
		writeFileSync(join(repo, 'docs/una.md'), '# una\n\n## Artefactos\n- Gherkin: `features/a.feature` (S1), `features/b.feature` (S2)\n\n## qa\n**Puede editar**: `cambio.txt`\n');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', 'paquete');
		commitDeQa();
		writeFileSync(join(repo, 'tmp/paquete-actual'), 'docs/una.md\n');
		for (const parallel of [true, false]) {
			rmSync(join(raiz, 'orden'), { force: true });
			conPasos({ p: { kind: 'perPackageFeature', parallel, name: 'f {{file}}', command: `f=$(basename {{file}} .feature); ${anotado('$f')}` } }, ['p']);
			expect(correrGate().codigo).toBe(0);
			expect(grupos()).toEqual(parallel ? [['a', 'b']] : [['a'], ['b']]);
		}
	});

	it('a list whose steps have nothing to run is no group', () => {
		conPasos({ ...comandos('z'), p: deArchivos({ match: '^nada/' }) }, [['p', 'p'], 'z']);
		expect(correrGate()).toEqual({ codigo: 0, salida: '✓ z\nGATE qa: OK\n' });
	});

	it('a skipped role runs first its whenStepsPass, the ones its gate does not have, and only on the commit that skips it', () => {
		const saltar = { skippable: { qa: { whenStepsPass: ['extra', 'suelto', 'junto', 'otro'] } } };
		conPasos(comandos('extra', 'suelto', 'junto', 'otro', 'z'), ['suelto', ['z', 'junto']], saltar);
		expect(correrGate().salida).toBe('✓ suelto\n✓ z\n✓ junto\nGATE qa: OK\n');
		rmSync(join(raiz, 'orden'));
		git(repo, 'commit', '-q', '--allow-empty', '-m', 'Saltear qa: nada que hacer\n\nBy qa.\n\nSkipped-By: bdd-pipeline');
		expect(correrGate()).toEqual({ codigo: 0, salida: '✓ extra\n✓ otro\n✓ suelto\n✓ z\n✓ junto\nGATE qa: OK\n' });
		expect(grupos()).toEqual([['extra'], ['otro'], ['suelto'], ['junto', 'z']]);
	});

	it('a step named twice runs twice, and a message that only mentions the mark of a skip is no skip', () => {
		conPasos(comandos('a', 'extra'), ['a', 'a'], { skippable: { qa: { whenStepsPass: ['extra', 'extra'] } } });
		git(repo, 'commit', '-q', '--allow-empty', '-m', `algo\n\nNo lleva Skipped-By: bdd-pipeline\n\nBy qa.\n\n${FIRMA}`);
		expect(correrGate().salida).toBe('✓ a\n✓ a\nGATE qa: OK\n');
		git(repo, 'commit', '-q', '--allow-empty', '-m', 'Saltear qa: nada\n\nBy qa.\n\nSkipped-By: bdd-pipeline');
		expect(correrGate().salida).toBe('✓ extra\n✓ extra\n✓ a\n✓ a\nGATE qa: OK\n');
	});

	it('progreso.log names the steps their `when` leaves out in the order they would run', () => {
		const fuera = { command: 'true', when: { paths: ['nada/'] } };
		conPasos({ ...comandos('z'), uno: fuera, dos: fuera, extra: fuera }, ['uno', ['z', 'dos']], { skippable: { qa: { whenStepsPass: ['extra'] } } });
		git(repo, 'commit', '-q', '--allow-empty', '-m', 'Saltear qa: nada\n\nBy qa.\n\nSkipped-By: bdd-pipeline');
		expect(correrGate()).toEqual({ codigo: 0, salida: '✓ z\nGATE qa: OK\n' });
		const omitidos = [...readFileSync(join(repo, 'tmp/progreso.log'), 'utf8').matchAll(/paso (\w+) omitido/g)].map((m) => m[1]);
		expect(omitidos).toEqual(['extra', 'uno', 'dos']);
	});

	it.each([['falta'], [['falta']]])('a step that is not in gate.steps (%j) is an error that names it and its role', (entrada) => {
		conPasos(comandos('a'), ['a', entrada]);
		expect(correrGate()).toEqual({ codigo: 1, salida: 'bdd-pipeline: el rol qa usa el paso falta, que no está en gate.steps\n' });
		expect(existsSync(join(raiz, 'orden'))).toBe(false);
	});
});
