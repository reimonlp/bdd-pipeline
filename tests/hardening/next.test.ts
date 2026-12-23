import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config.ts';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from '../apoyo.ts';

const INICIO = 1_700_000_000;
const PAQUETE = 'docs/pipeline/paquetes/una.md';
const ESPECIFICADO = '# una\n\n## Specs\n\n- **S1** (§1): «regla»\n\n## Artefactos\n\n- `features/una.feature`\n';

let home: string;
let principal: string;
let worktree: string;
let config: string;

/** One empty commit per role, with its green stamp unless `sinGate`. */
function commits(roles: string[], sinGate = false): void {
	let momento = INICIO;
	for (const rol of roles) {
		momento += 600;
		gitConFecha(worktree, momento, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
		if (!sinGate) writeFileSync(join(worktree, 'tmp', `gate-verde-${rol}`), `huella\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	}
}

function next(...args: string[]): string {
	const r = spawnSync(process.execPath, [CLI, 'next', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
	expect(r.stderr).toBe('');
	expect(r.status).toBe(0);
	return r.stdout;
}

beforeEach(() => {
	home = directorioTemporal();
	principal = join(home, 'Work/tareas-hogar');
	worktree = join(home, 'Work/tareas-hogar-worktrees/pipeline');
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(worktree, { recursive: true });
	repoNuevo(worktree, INICIO, 'v2');
	git(worktree, 'config', 'user.name', 't');
	git(worktree, 'config', 'user.email', 't@t');
	writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { roles: Record<string, unknown> };
	config = escribirConfig(
		join(home, 'bdd-pipeline.config.json'),
		configEjemplo({ roles: { ...(ejemplo.roles as object), skippable: { cleaner: { maxChangedLines: 5 } } }, gate: { ...gate, manifests: [], steps: {}, roles: Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: [] }])) } })
	);
});

describe('next: el rol hecho sin gate verde', () => {
	it('con --auto-skip, un rol que se podría saltear pero ya commiteó vuelve con su preámbulo y no se saltea', () => {
		commits(['core', 'acceptance', 'ui']);
		commits(['cleaner'], true);
		const cleaner = git(worktree, 'rev-parse', 'HEAD');
		const salida = next('--auto-skip');
		expect(salida.split('\n')[0]).toBe(`El commit ${cleaner.slice(0, 7)} de cleaner no tiene gate verde: corré node scripts/gate.ts cleaner donde trabaja el rol antes de seguir; si falla, relanzá a cleaner.`);
		expect(salida).not.toContain('SALTEADO');
		expect(salida).not.toContain('AUTO-SKIP');
		expect(salida).toContain('SIGUIENTE: cleaner');
		expect(git(worktree, 'rev-parse', 'HEAD')).toBe(cleaner);
	});

	it('el primer rol de implementación que vuelve por su gate no repite el recordatorio de la aprobación', () => {
		commits(['core'], true);
		const salida = next();
		expect(salida).toContain('de core no tiene gate verde');
		expect(salida).not.toContain('Si la especificación no se aprobó todavía');
	});

	it('el preámbulo abrevia el commit como lo abrevia git en ese checkout', () => {
		git(worktree, 'config', 'core.abbrev', '12');
		commits(['core'], true);
		const sha = git(worktree, 'rev-parse', 'HEAD');
		expect(next().split('\n')[0]).toBe(`El commit ${sha.slice(0, 12)} de core no tiene gate verde: corré node scripts/gate.ts core donde trabaja el rol antes de seguir; si falla, relanzá a core.`);
	});
});

describe('next --auto-skip: hasta el primer rol que no se saltea', () => {
	it('saltea el que se puede y da el siguiente sin intentar saltearlo', () => {
		commits(['core', 'acceptance', 'ui']);
		const salida = next('--auto-skip');
		expect(salida).toContain('SALTEADO: cleaner');
		expect(salida).toContain('SIGUIENTE: architect');
		expect(salida).not.toContain('AUTO-SKIP');
		expect(git(worktree, 'log', '-1', '--format=%B')).toContain('By cleaner.');
	});
});

describe('next --auto-skip: un salteo que sale con 0 y no deja commit', () => {
	it('no se repite: el rol se da como salteado una vez y se lanza', () => {
		commits(['core', 'acceptance', 'ui']);
		const antes = git(worktree, 'rev-parse', 'HEAD');
		// The gate of the role undoes the commit of its skip.
		const actual = JSON.parse(readFileSync(config, 'utf8')) as { gate: { roles: object } };
		escribirConfig(config, { ...actual, gate: { ...actual.gate, steps: { deshacer: { command: 'git reset -q --soft HEAD~1' } }, roles: { ...actual.gate.roles, cleaner: { steps: ['deshacer'] } } } });
		const r = spawnSync(process.execPath, [CLI, 'next', '--auto-skip'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.status).toBe(0);
		expect(r.stdout.match(/SALTEADO: cleaner/g)).toHaveLength(1);
		expect(r.stdout).toContain('SIGUIENTE: cleaner');
		expect(git(worktree, 'rev-parse', 'HEAD')).toBe(antes);
	}, 30_000);
});

describe('next: las salidas sin rol y lo que anota', () => {
	it('con toda la cadena hecha y verde pide el sync, con las ramas y el cierre de la config', () => {
		commits(['core', 'acceptance', 'ui', 'cleaner', 'architect', 'hardener', 'qa']);
		const { branches, prompts } = configEjemplo() as { branches: Record<string, string>; prompts: Record<string, string> };
		expect(next()).toBe(`SIGUIENTE: sync — qa terminó una: merge de ${branches.worktree} en ${branches.integration}, merge de ${branches.integration} en el worktree, ${prompts.closing}.\n`);
	});

	it('sin feature en ningún checkout dice cómo empezar una', () => {
		rmSync(join(worktree, 'tmp/paquete-actual'));
		expect(next()).toBe('No hay feature en curso: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>".\n');
	});

	it('con la feature en el worktree no la vuelve a anotar, y recuerda la aprobación antes del primer rol', () => {
		const salida = next();
		expect(salida).toMatch(/^\(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al core\.\)\n\nESTIMADO: core /);
		expect(salida).not.toContain('Anoté');
	});
});

describe('next: el paquete anotado que no está en disco', () => {
	it.each([[[]], [['--especificacion']]])('con %j lo dice con su ruta y sale con 1, sin anotar nada', (args) => {
		mkdirSync(join(principal, 'tmp'), { recursive: true });
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		rmSync(join(principal, PAQUETE));
		const r = spawnSync(process.execPath, [CLI, 'next', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.stderr).toBe(`bdd-pipeline: el paquete ${join(principal, PAQUETE)}, que nombra tmp/paquete-actual, no existe en disco\n`);
		expect(r.stdout).toBe('');
		expect(r.status).toBe(1);
		expect(existsSync(join(worktree, 'tmp/tiempos.jsonl'))).toBe(false);
	});
});

describe('roles.handoff', () => {
	const conHandoff = (handoff: unknown) => {
		const actual = JSON.parse(readFileSync(config, 'utf8')) as { roles: object };
		escribirConfig(config, { ...actual, roles: { ...actual.roles, handoff } });
	};

	it('sin la clave, ningún rol recibe traspaso y next da el rol igual', () => {
		commits(['core']);
		conHandoff(undefined);
		const salida = next();
		expect(salida).toContain('SIGUIENTE: acceptance');
		expect(salida).not.toContain('Traspaso de los roles anteriores');
	});

	it.each([[null], ['core'], [['core']], [{ qa: 'core' }], [{ qa: [1] }]])('%j se rechaza al cargar la config', (handoff) => {
		conHandoff(handoff);
		expect(() => cargarConfig(config)).toThrow('bdd-pipeline: roles.handoff tiene que dar, por rol, la lista de roles que le pasan su traspaso');
	});

	it('nombra los roles mal escritos, y no mira las claves que no son roles de la implementación ni las que valen null', () => {
		conHandoff({ qa: 'core', ui: ['core'], hardener: 3 });
		expect(() => cargarConfig(config)).toThrow('{"qa": ["core"]}. No es una lista de roles: hardener, qa');
		conHandoff({ '//': 'una nota', qa: null, ui: ['core'] });
		expect(cargarConfig(config).roles.handoff?.ui).toEqual(['core']);
	});
});

describe('next: el código de salida', () => {
	it('main devuelve 0, que cli.ts toma como código de salida', () => {
		commits(['core']);
		const programa = `const m = await import(${JSON.stringify(resolve('src/next.ts'))}); process.stderr.write('codigo=' + m.main([]));`;
		const r = spawnSync(process.execPath, ['--input-type=module', '-e', programa], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.stderr).toBe('codigo=0');
		expect(r.stdout).toContain('SIGUIENTE: acceptance');
	});
});
