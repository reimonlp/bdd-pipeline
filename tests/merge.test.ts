import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, repoNuevo } from './apoyo.ts';

const PAQUETE = 'docs/pipeline/paquetes/una.md';
const ESPECIFICADO = `# una\n\n## Specs\n- **S1**: «regla»\n\n## Artefactos\n- Gherkin: \`features/una.feature\` (S1)\n`;

let raiz: string;
let principal: string;
let worktree: string;
let config: string;

function configurar(parallel: unknown = [['acceptance', 'ui']]): void {
	const ejemplo = configEjemplo();
	const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
	const propio = { steps: ['propio'] };
	config = escribirConfig(
		join(raiz, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: { ...ejemplo.paths, mainCheckout: principal, worktree },
			branches: { ...ejemplo.branches, worktree: 'wt' },
			roles: { ...ejemplo.roles, parallel },
			gate: {
				...gate,
				steps: { ...gate.steps, propio: { command: 'npm run propio --silent' } },
				roles: { ...gate.roles, acceptance: propio, ui: propio }
			}
		})
	);
}

function correr(comando: string[], cwd = worktree, stdin?: string) {
	const r = spawnSync(process.execPath, [CLI, ...comando], {
		cwd,
		input: stdin,
		encoding: 'utf8',
		env: { ...process.env, PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, BDD_PIPELINE_CONFIG: config, CLAUDE_PROJECT_DIR: principal }
	});
	return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}

function commitEn(dir: string, archivo: string, texto: string, rol: string): void {
	mkdirSync(join(dir, archivo, '..'), { recursive: true });
	writeFileSync(join(dir, archivo), texto);
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', `cambio de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
}

/** The green stamp the gate leaves for `rol` on the checkout's HEAD (it names the commit, as next requires). */
function sello(checkout: string, rol: string): void {
	mkdirSync(join(checkout, 'tmp'), { recursive: true });
	writeFileSync(join(checkout, 'tmp', `gate-verde-${rol}`), `huella\n${git(checkout, 'rev-parse', 'HEAD')}\n`);
}

function crearParalelo(rol: string): string {
	const wtRol = `${worktree}-${rol}`;
	const ramaRol = `wt-${rol}`;
	git(worktree, 'worktree', 'add', '-q', '-b', ramaRol, wtRol, 'HEAD');
	mkdirSync(join(wtRol, 'tmp'), { recursive: true });
	writeFileSync(join(wtRol, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(wtRol, 'tmp/base-de-feature'), readFileSync(join(worktree, 'tmp/base-de-feature'), 'utf8'));
	return wtRol;
}

beforeEach(() => {
	raiz = directorioTemporal();
	principal = join(raiz, 'principal');
	worktree = join(raiz, 'wt');
	mkdirSync(join(raiz, 'bin'));
	mkdirSync(principal);
	repoNuevo(principal);
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
	git(principal, 'add', '-A');
	git(principal, 'commit', '-q', '-m', 'spec');
	git(principal, 'worktree', 'add', '-q', '-b', 'wt', worktree, 'v2');
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	writeFileSync(join(raiz, 'bin/npm'), '#!/bin/bash\nexit 0\n');
	chmodSync(join(raiz, 'bin/npm'), 0o755);
	configurar();
	commitEn(worktree, 'src/core.ts', 'export const a = 1;\n', 'core');
	sello(worktree, 'core');
});

describe('roles.parallel: config validation', () => {
	it('rejects non-consecutive, unknown, duplicate or singleton parallel groups', () => {
		configurar([['core', 'cleaner']]);
		expect(correr(['next']).salida).toContain('consecutivos');
		configurar([['acceptance']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
		configurar([['acceptance', 'ui'], ['ui', 'cleaner']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
		configurar([['acceptance', 'inexistente']]);
		expect(correr(['next']).salida).toContain('roles.parallel');
	});
});

describe('roles.parallel: next, hook, merge and status', () => {
	it('next announces PARALELO with prompts for both parallel roles and their worktree paths', () => {
		const r = correr(['next']);
		expect(r.codigo).toBe(0);
		expect(r.salida).toContain('PARALELO: acceptance, ui');
		expect(r.salida).toContain(`SIGUIENTE: acceptance`);
		expect(r.salida).toContain(`Worktree: ${worktree}-acceptance`);
		expect(r.salida).toContain(`SIGUIENTE: ui`);
		expect(r.salida).toContain(`Worktree: ${worktree}-ui`);
		expect(r.salida).toContain('bdd-pipeline merge');
	});

	it('hook runs the gate inside the parallel worktree when it exists', () => {
		const wtAcc = crearParalelo('acceptance');
		commitEn(wtAcc, 'src/acc.ts', 'export const acc = 1;\n', 'acceptance');
		const evento = JSON.stringify({ agent_type: 'acceptance', agent_id: 'a1' });
		const r = correr(['hook'], principal, evento);
		expect(r.codigo).toBe(0);
		expect(existsSync(join(wtAcc, 'tmp/gate-verde-acceptance'))).toBe(true);
		expect(existsSync(join(worktree, 'tmp/gate-verde-acceptance'))).toBe(false);
	});

	it('next announces SIGUIENTE: merge once all parallel branches have commits, and merge integrates and cleans up', () => {
		const wtAcc = crearParalelo('acceptance');
		const wtUi = crearParalelo('ui');
		commitEn(wtAcc, 'src/acc.ts', 'export const acc = 1;\n', 'acceptance');
		commitEn(wtUi, 'src/ui.ts', 'export const ui = 1;\n', 'ui');
		sello(wtAcc, 'acceptance');
		sello(wtUi, 'ui');
		writeFileSync(
			join(wtAcc, 'tmp/tiempos.jsonl'),
			`${JSON.stringify({ tipo: 'gate', rol: 'acceptance', inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } })}\n${JSON.stringify({ tipo: 'parada', rol: 'acceptance', paquete: PAQUETE, agente: 'a1', inicio: 1000, fin: 61000, estado: 'DONE', minutos: 1, gate: { ejecuciones: [{ inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } }], esperas: [] } })}\n`
		);
		writeFileSync(
			join(wtUi, 'tmp/tiempos.jsonl'),
			`${JSON.stringify({ tipo: 'parada', rol: 'ui', paquete: PAQUETE, agente: 'u1', inicio: 1000, fin: 121000, estado: 'DONE', minutos: 2 })}\n`
		);
		writeFileSync(join(wtAcc, 'tmp/gate-pasos-comunes.json'), JSON.stringify({ check: 'hash-check' }));
		writeFileSync(join(wtUi, 'tmp/gate-pasos-comunes.json'), JSON.stringify({ lint: 'hash-lint' }));
		writeFileSync(join(wtAcc, 'tmp/mutantes-muertos.json'), JSON.stringify(['m1', 'm2']));
		writeFileSync(join(wtUi, 'tmp/mutantes-muertos.json'), JSON.stringify(['m2', 'm3']));
		writeFileSync(join(wtAcc, 'tmp/mutantes-asesinos.json'), JSON.stringify({ b1: { archivo: 'tests/a.test.ts' } }));

		const st = correr(['status']);
		expect(st.codigo).toBe(0);
		expect(st.salida).toContain('paralelo');

		const nxt = correr(['next']);
		expect(nxt.codigo).toBe(0);
		expect(nxt.salida).toContain('SIGUIENTE: merge');

		const m = correr(['merge']);
		expect(m.codigo).toBe(0);
		expect(m.salida).toContain('MERGE: OK');
		expect(existsSync(join(worktree, 'src/acc.ts'))).toBe(true);
		expect(existsSync(join(worktree, 'src/ui.ts'))).toBe(true);
		expect(existsSync(wtAcc)).toBe(false);
		expect(existsSync(wtUi)).toBe(false);
		const tiempos = readFileSync(join(worktree, 'tmp/tiempos.jsonl'), 'utf8');
		expect(tiempos).toContain('"rol":"acceptance"');
		expect(tiempos).toContain('"rol":"ui"');
		expect(tiempos).toContain(JSON.stringify({ tipo: 'gate', rol: 'acceptance', inicio: 2000, fin: 3000, resultado: 'paso', pasos: { tests: 900 } }));
		expect(correr(['eta', 'acceptance']).salida).toContain('\n    gate 0 min (1 corridas, 0 fallidas), modelo 1 min\n');
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/gate-pasos-comunes.json'), 'utf8'))).toEqual({
			check: 'hash-check',
			lint: 'hash-lint'
		});
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/mutantes-muertos.json'), 'utf8'))).toEqual(['m1', 'm2', 'm3']);
		expect(JSON.parse(readFileSync(join(worktree, 'tmp/mutantes-asesinos.json'), 'utf8'))).toEqual({
			b1: { archivo: 'tests/a.test.ts' }
		});

		// After merge, next advances to cleaner.
		const despues = correr(['next']);
		expect(despues.salida).toContain('SIGUIENTE: cleaner');
	});

	it.each([['--help', 0], ['--dry-run', 1]])('merge %s with the branches ready integrates nothing and leaves their worktrees', (arg, codigo) => {
		const roles = ['acceptance', 'ui'].map((rol) => {
			const wtRol = crearParalelo(rol);
			commitEn(wtRol, `src/${rol}.ts`, 'export const x = 1;\n', rol);
			sello(wtRol, rol);
			return wtRol;
		});
		const antes = git(worktree, 'rev-parse', 'HEAD');
		expect(correr(['merge', arg]).codigo).toBe(codigo);
		expect(git(worktree, 'rev-parse', 'HEAD')).toBe(antes);
		expect(roles.map((dir) => existsSync(dir))).toEqual([true, true]);
	});

	it('merge aborts cleanly on conflict and preserves parallel worktrees', () => {
		const wtAcc = crearParalelo('acceptance');
		const wtUi = crearParalelo('ui');
		commitEn(wtAcc, 'src/compartido.ts', 'export const x = "acc";\n', 'acceptance');
		commitEn(wtUi, 'src/compartido.ts', 'export const x = "ui";\n', 'ui');

		const m = correr(['merge']);
		expect(m.codigo).toBe(1);
		expect(m.salida).toContain('CONFLICTO');
		expect(existsSync(wtAcc)).toBe(true);
		expect(existsSync(wtUi)).toBe(true);
		expect(git(worktree, 'status', '--porcelain')).toBe('');
	});

	it('uses max instead of sum for parallel stage ETA', () => {
		const eventos = [
			{ tipo: 'parada', rol: 'acceptance', paquete: 'p1.md', agente: 'a', inicio: 0, fin: 10 * 60_000, estado: 'DONE', minutos: 10 },
			{ tipo: 'parada', rol: 'ui', paquete: 'p1.md', agente: 'u', inicio: 0, fin: 20 * 60_000, estado: 'DONE', minutos: 20 },
			{ tipo: 'parada', rol: 'cleaner', paquete: 'p1.md', agente: 'c', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'architect', paquete: 'p1.md', agente: 'ar', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'hardener', paquete: 'p1.md', agente: 'h', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 },
			{ tipo: 'parada', rol: 'qa', paquete: 'p1.md', agente: 'q', inicio: 0, fin: 5 * 60_000, estado: 'DONE', minutos: 5 }
		];
		writeFileSync(join(worktree, 'tmp/tiempos.jsonl'), `${eventos.map((e) => JSON.stringify(e)).join('\n')}\n`);
		// max(10, 20) + 5 + 5 + 5 + 5 = 40 min (sum would be 50 min)
		const r = correr(['next']);
		expect(r.salida).toContain('unos 40 min');
	});
});

describe('merge: what it says, and what it leaves', () => {
	/** `merge` with its two outputs apart. */
	function merge() {
		const r = spawnSync(process.execPath, [CLI, 'merge'], { cwd: worktree, encoding: 'utf8', env: { ...process.env, BDD_PIPELINE_CONFIG: config } });
		return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
	}
	const no = (mensaje: string) => ({ codigo: 1, stdout: '', stderr: `MERGE: ${mensaje}\n` });
	const bien = (roles: string) => ({ codigo: 0, stdout: `MERGE: OK — integrados ${roles} en wt\n`, stderr: '' });
	const ramas = () => git(principal, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');
	const checkouts = () => git(principal, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
	/** Everything a refused merge must leave as it was. */
	const estado = () => ({
		head: git(worktree, 'rev-parse', 'HEAD'),
		pendiente: git(worktree, 'status', '--porcelain'),
		ramas: ramas(),
		checkouts: checkouts(),
		tmp: readdirSync(join(worktree, 'tmp')).sort()
	});

	/** The role's worktree with its commit, which writes `archivo`. */
	function listo(rol: string, archivo = `src/${rol}.ts`): string {
		const dir = crearParalelo(rol);
		commitEn(dir, archivo, `${rol}\n`, rol);
		return dir;
	}

	function rechaza(mensaje: string): void {
		const antes = estado();
		expect(merge()).toEqual(no(mensaje));
		expect(estado()).toEqual(antes);
	}

	it.each([[{}], [{ parallel: [] }]])('without groups (%j) there is nothing to merge', (grupos) => {
		const { parallel: _parallel, ...roles } = configEjemplo().roles;
		escribirConfig(config, { ...JSON.parse(readFileSync(config, 'utf8')), roles: { ...roles, ...grupos } });
		listo('acceptance');
		rechaza('no hay grupos paralelos configurados en roles.parallel');
	});

	it('without branches there is nothing to merge, also with the worktree dirty', () => {
		writeFileSync(join(worktree, 'suelto.txt'), 'x');
		rechaza('no hay ramas paralelas para integrar');
	});

	it('a worktree without its branch is not something to merge', () => {
		git(worktree, 'worktree', 'add', '-q', '--detach', `${worktree}-ui`, 'HEAD');
		rechaza('no hay ramas paralelas para integrar');
		writeFileSync(join(worktree, 'suelto.txt'), 'x');
		rechaza(`hay cambios sin commitear en ${worktree}`);
	});

	it('nothing is merged with something to commit in the shared worktree or in the one of a role', () => {
		listo('acceptance');
		const ui = listo('ui');
		writeFileSync(join(ui, 'suelto.txt'), 'x');
		rechaza(`hay cambios sin commitear en ${ui} (ui)`);
		writeFileSync(join(worktree, 'suelto.txt'), 'x');
		rechaza(`hay cambios sin commitear en ${worktree}`);
	});

	it('nothing is merged until every role has its commit', () => {
		listo('acceptance');
		const ui = crearParalelo('ui');
		rechaza('la rama wt-ui no tiene ningún commit firmado "By ui."');
		commitEn(ui, 'src/ui.ts', 'x\n', 'acceptance');
		rechaza('la rama wt-ui no tiene ningún commit firmado "By ui."');
	});

	it('looks at each role in the order of the group: first its changes, then its commit', () => {
		const acceptance = crearParalelo('acceptance');
		const ui = listo('ui');
		for (const dir of [acceptance, ui]) writeFileSync(join(dir, 'suelto.txt'), 'x');
		rechaza(`hay cambios sin commitear en ${acceptance} (acceptance)`);
		rmSync(join(acceptance, 'suelto.txt'));
		rechaza('la rama wt-acceptance no tiene ningún commit firmado "By acceptance."');
		commitEn(acceptance, 'src/acceptance.ts', 'x\n', 'acceptance');
		rechaza(`hay cambios sin commitear en ${ui} (ui)`);
	});

	it('a commit of the role before the base of the feature does not count, with the base noted or not', () => {
		commitEn(worktree, 'src/viejo.ts', 'x\n', 'acceptance');
		git(worktree, 'branch', 'wt-acceptance');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		rechaza('la rama wt-acceptance no tiene ningún commit firmado "By acceptance."');
		git(principal, 'merge', '-q', '--ff-only', 'wt');
		rmSync(join(worktree, 'tmp/base-de-feature'));
		rechaza('la rama wt-acceptance no tiene ningún commit firmado "By acceptance."');
	});

	it('merges every role in the order of the group, and removes their worktrees and branches', () => {
		const dirs = [listo('ui'), listo('acceptance')];
		for (const [dir, rol] of [[dirs[0], 'ui'], [dirs[1], 'acceptance']]) sello(dir, rol);
		const sellos = dirs.map((dir, i) => readFileSync(join(dir, 'tmp', ['gate-verde-ui', 'gate-verde-acceptance'][i]), 'utf8'));
		expect(merge()).toEqual(bien('acceptance, ui'));
		expect(ramas()).toEqual(['v2', 'wt']);
		expect(checkouts()).toEqual([principal, worktree]);
		expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
		expect(git(worktree, 'log', '--first-parent', '--format=%s').split('\n').slice(0, 2)).toEqual(["Merge branch 'wt-ui' into wt", 'cambio de acceptance']);
		expect(['gate-verde-ui', 'gate-verde-acceptance'].map((f) => readFileSync(join(worktree, 'tmp', f), 'utf8'))).toEqual(sellos);
		expect(readdirSync(join(worktree, 'tmp')).sort()).toEqual(['base-de-feature', 'gate-verde-acceptance', 'gate-verde-core', 'gate-verde-ui', 'paquete-actual']);
		expect(git(worktree, 'status', '--porcelain')).toBe('');
		expect(merge()).toEqual(no('no hay ramas paralelas para integrar'));
	});

	it('merges the roles that have a branch, with or without a worktree, and only those', () => {
		const ui = listo('ui');
		git(principal, 'worktree', 'remove', '--force', ui);
		expect(merge()).toEqual(bien('ui'));
		expect(ramas()).toEqual(['v2', 'wt']);
		expect(readFileSync(join(worktree, 'src/ui.ts'), 'utf8')).toBe('ui\n');
	});

	it.each([[['gate-verde-acceptance']], [[]]])('a shared worktree without its tmp gets one only for what the role leaves: %j', (dejados) => {
		const dir = listo('acceptance');
		rmSync(join(worktree, 'tmp'), { recursive: true });
		if (dejados.length > 0) sello(dir, 'acceptance');
		expect(merge()).toEqual(bien('acceptance'));
		expect(existsSync(join(worktree, 'tmp')) ? readdirSync(join(worktree, 'tmp')) : []).toEqual(dejados);
		expect(existsSync(join(worktree, 'tmp'))).toBe(dejados.length > 0);
	});

	it('a role whose worktree folder was deleted by hand leaves neither its branch nor its worktree in git', () => {
		const dirs = [listo('acceptance'), listo('ui')];
		rmSync(dirs[0], { recursive: true });
		expect(checkouts()).toEqual([principal, worktree, ...dirs]);
		expect(merge()).toEqual(bien('acceptance, ui'));
		expect(ramas()).toEqual(['v2', 'wt']);
		expect(checkouts()).toEqual([principal, worktree]);
		expect(readFileSync(join(worktree, 'src/acceptance.ts'), 'utf8')).toBe('acceptance\n');
		expect(merge()).toEqual(no('no hay ramas paralelas para integrar'));
	});

	/** What git says when it refuses that command: the notice carries it whole, in the language git has. */
	function queja(...args: string[]): string {
		const r = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8' });
		expect(r.status).not.toBe(0);
		return r.stderr.trim();
	}
	const conAviso = (rama: string, motivo: string, roles: string) => ({ ...bien(roles), stdout: `⚠ Quedó la rama ${rama}, que git no borró:\n${motivo}\n${bien(roles).stdout}` });

	it.each([[true], [false]])('a locked worktree of a role (with its folder: %j) stays with its branch, and it says so with what git said', (conCarpeta) => {
		const dirs = [listo('acceptance'), listo('ui')];
		git(worktree, 'worktree', 'lock', '--reason', 'disco externo', dirs[0]);
		if (!conCarpeta) rmSync(dirs[0], { recursive: true });
		const r = merge();
		const motivos = [queja('worktree', 'remove', '--force', dirs[0]), queja('branch', '-d', 'wt-acceptance')];
		expect(motivos[0]).toContain('disco externo');
		expect(r).toEqual(conAviso('wt-acceptance', motivos.join('\n'), 'acceptance, ui'));
		expect(ramas()).toEqual(['v2', 'wt', 'wt-acceptance']);
		expect(checkouts()).toEqual([principal, worktree, dirs[0]]);
		expect(existsSync(dirs[0])).toBe(conCarpeta);
		expect(['acceptance', 'ui'].map((rol) => readFileSync(join(worktree, `src/${rol}.ts`), 'utf8'))).toEqual(['acceptance\n', 'ui\n']);
		git(worktree, 'worktree', 'unlock', dirs[0]);
		expect(merge()).toEqual(bien('acceptance'));
		expect(ramas()).toEqual(['v2', 'wt']);
	});

	it('a branch open in another worktree stays there, and it says which one', () => {
		const otro = join(raiz, 'otro');
		git(principal, 'worktree', 'remove', '--force', listo('ui'));
		git(principal, 'worktree', 'add', '-q', otro, 'wt-ui');
		const r = merge();
		const motivo = queja('branch', '-d', 'wt-ui');
		expect(motivo).toContain(otro);
		expect(r).toEqual(conAviso('wt-ui', motivo, 'ui'));
		expect(ramas()).toEqual(['v2', 'wt', 'wt-ui']);
		expect(checkouts().sort()).toEqual([principal, worktree, otro].sort());
	});

	it('a branch with commits its upstream lacks is not forced: it stays without its worktree, and it says why', () => {
		const dir = listo('ui');
		git(worktree, 'update-ref', 'refs/remotes/origen/ui', 'wt-ui~1');
		git(worktree, 'config', 'remote.origen.url', 'no-existe');
		git(worktree, 'config', 'remote.origen.fetch', '+refs/heads/*:refs/remotes/origen/*');
		git(worktree, 'config', 'branch.wt-ui.remote', 'origen');
		git(worktree, 'config', 'branch.wt-ui.merge', 'refs/heads/ui');
		const r = merge();
		expect(r).toEqual(conAviso('wt-ui', queja('branch', '-d', 'wt-ui'), 'ui'));
		expect(ramas()).toEqual(['v2', 'wt', 'wt-ui']);
		expect(existsSync(dir)).toBe(false);
		expect(checkouts()).toEqual([principal, worktree]);
	});

	it('takes the first group that has something to merge, and leaves the others', () => {
		configurar([['acceptance', 'ui'], ['cleaner', 'architect'], ['hardener', 'qa']]);
		listo('architect');
		const qa = listo('qa');
		expect(merge()).toEqual(bien('architect'));
		expect(ramas()).toEqual(['v2', 'wt', 'wt-qa']);
		expect(checkouts()).toEqual([principal, worktree, qa]);
		expect(merge()).toEqual(bien('qa'));
	});

	it('a role whose records it cannot read keeps its worktree and its branch', () => {
		const dir = listo('acceptance');
		mkdirSync(join(dir, 'tmp/tiempos.jsonl'));
		expect(merge()).toEqual({ codigo: 1, stdout: '', stderr: 'EISDIR: illegal operation on a directory, read\n' });
		expect(ramas()).toEqual(['v2', 'wt', 'wt-acceptance']);
		expect(checkouts()).toEqual([principal, worktree, dir]);
		expect(existsSync(join(dir, 'tmp/tiempos.jsonl'))).toBe(true);
	});

	/** A `git` before the real one that runs `antes` when its arguments contain `cuando`. */
	function gitConPausa(cuando: string, antes: string): void {
		const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
		writeFileSync(join(raiz, 'bin/git'), `#!/bin/bash\ncase " $* " in *" ${cuando} "*) ${antes};; esac\nexec ${real} "$@"\n`);
		chmodSync(join(raiz, 'bin/git'), 0o755);
	}

	it('a second merge is refused while one runs, and loses nothing of what the first one integrates', () => {
		listo('acceptance');
		listo('ui');
		const otro = `env PATH="${process.env.PATH}" ${process.execPath} ${CLI} merge > ${raiz}/otro.txt 2>&1; echo "exit $?" >> ${raiz}/otro.txt`;
		gitConPausa('merge --no-edit wt-ui', otro);
		expect(correr(['merge'])).toEqual({ codigo: 0, salida: 'MERGE: OK — integrados acceptance, ui en wt\n' });
		expect(readFileSync(join(raiz, 'otro.txt'), 'utf8')).toMatch(/^MERGE: otro merge corre \(pid \d+, desde \d\d:\d\d\); esperá a que termine\nexit 3\n$/);
		expect(['acceptance', 'ui'].map((rol) => readFileSync(join(worktree, `src/${rol}.ts`), 'utf8'))).toEqual(['acceptance\n', 'ui\n']);
	});

	it('nothing is merged while the gate of a role runs in its worktree', async () => {
		const ui = listo('ui');
		listo('acceptance');
		const gate = spawn('sleep', ['60']);
		try {
			writeFileSync(join(ui, 'tmp/gate.lock'), JSON.stringify({ pid: gate.pid, role: 'ui', since: Date.parse('2026-01-01T09:05:00') }));
			const antes = estado();
			expect(merge()).toEqual({ codigo: 3, stdout: '', stderr: `MERGE: otro gate corre: ui (pid ${gate.pid}, desde 09:05); esperá a que termine\n` });
			expect(estado()).toEqual(antes);
			expect(existsSync(join(`${worktree}-acceptance`, 'tmp/gate.lock'))).toBe(false);
		} finally {
			gate.kill('SIGKILL');
			await once(gate, 'exit');
		}
		expect(merge()).toEqual(bien('acceptance, ui'));
	});

	it('its own lock is not an uncommitted change where git does not ignore the tmp dir', () => {
		listo('ui');
		listo('acceptance');
		const datos = JSON.parse(readFileSync(config, 'utf8'));
		datos.paths.tmp = 'salida/gate';
		writeFileSync(config, JSON.stringify(datos));
		expect(merge()).toEqual(bien('acceptance, ui'));
		expect(existsSync(join(worktree, 'salida'))).toBe(false);
	});

	it('a gate does not start in the worktree of a role while it is merged', () => {
		listo('ui');
		gitConPausa('merge --no-edit wt-ui', `cp ${worktree}-ui/tmp/gate.lock ${raiz}/candado`);
		expect(correr(['merge']).codigo).toBe(0);
		expect(JSON.parse(readFileSync(join(raiz, 'candado'), 'utf8'))).toMatchObject({ role: 'merge' });
	});

	it('what is written in the worktree of a role while it is merged stays there, and it says so', () => {
		const ui = listo('ui');
		gitConPausa('merge --no-edit wt-ui', `echo tarde > ${ui}/tarde.txt`);
		expect(correr(['merge'])).toEqual({ codigo: 0, salida: `⚠ Quedó ${ui}, con la rama wt-ui: tiene cambios sin commitear\nMERGE: OK — integrados ui en wt\n` });
		expect(readFileSync(join(ui, 'tarde.txt'), 'utf8')).toBe('tarde\n');
		expect(ramas()).toEqual(['v2', 'wt', 'wt-ui']);
		expect(existsSync(join(ui, 'tmp/gate.lock'))).toBe(false);
	});

	it.each([['acceptance'], ['ui']])('with a conflict in the role %s none is merged, and it says what git said', (rol) => {
		if (rol === 'ui') listo('acceptance', 'src/igual.ts');
		listo(rol, 'src/igual.ts');
		if (rol === 'acceptance') {
			listo('ui');
			commitEn(worktree, 'src/igual.ts', 'core\n', 'core');
		}
		const antes = estado();
		const igual = () => (existsSync(join(worktree, 'src/igual.ts')) ? readFileSync(join(worktree, 'src/igual.ts'), 'utf8') : undefined);
		const r = merge();
		expect(estado()).toEqual(antes);
		expect({ ...r, stderr: '' }).toEqual({ codigo: 1, stdout: '', stderr: '' });
		expect(r.stderr).toMatch(new RegExp(`^MERGE: CONFLICTO al integrar ${rol} \\(wt-${rol}\\):\\n.*src/igual\\.ts.*\\n(.*\\n)*$`));
		expect(igual()).toBe(rol === 'ui' ? undefined : 'core\n');
		expect(existsSync(git(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'))).toBe(false);
	});
});
