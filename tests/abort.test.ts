import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from './apoyo.ts';

let principal: string;
let worktree: string;
const PAQUETE = 'docs/pipeline/paquetes/login.md';

function runAbort(...args: string[]) {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.BDD_PIPELINE_CONFIG;
	const r = spawnSync(process.execPath, [CLI, 'abort', ...args], { cwd: principal, encoding: 'utf8', env });
	return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeEach(() => {
	principal = directorioTemporal();
	worktree = directorioTemporal();
	repoNuevo(principal, 1_700_000_000, 'v2');
	repoNuevo(worktree, 1_700_000_000, 'v2');

	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(join(principal, 'tmp'), { recursive: true });
	mkdirSync(join(worktree, 'tmp'), { recursive: true });
	writeFileSync(join(principal, 'docs/spec.md'), '# Spec\n');

	escribirConfig(
		join(principal, 'bdd-pipeline.config.json'),
		configEjemplo({
			paths: {
				mainCheckout: principal,
				worktree: worktree,
				spec: 'docs/spec.md',
				pending: 'docs/pipeline/pendientes.txt',
				tmp: 'tmp',
				agents: '.claude/agents'
			},
			branches: {
				integration: 'v2',
				worktree: 'wt/pipeline'
			},
			tools: {}
		})
	);
});

describe('bdd-pipeline abort / reset', () => {
	it('resets worktree commits back to base and cleans ephemeral gate files', () => {
		const baseSha = spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${baseSha}\n`);

		// Cometer cambios y crear archivos temporales
		gitConFecha(worktree, 1_700_000_100, 'commit', '-q', '--allow-empty', '-m', `core listo\n\nBy core.\n\n${FIRMA}`);
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), 'huella\n');
		writeFileSync(join(worktree, 'tmp/gate-bloqueos-agente1'), '2\n');
		writeFileSync(join(worktree, 'tmp/reabierto'), 'docs/pipeline/paquetes/una.md\nqa\nabc\n');
		writeFileSync(join(worktree, 'archivo-sucio.txt'), 'sucio\n');

		expect(spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()).not.toBe(baseSha);

		const r = runAbort();
		expect(r.codigo).toBe(0);
		expect(r.stdout).toContain('Worktree restaurado');

		// El HEAD del worktree volvió a baseSha
		expect(spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()).toBe(baseSha);
		// El archivo sucio no rastreado fue eliminado
		expect(existsSync(join(worktree, 'archivo-sucio.txt'))).toBe(false);
		// Los sellos temporales fueron eliminados
		expect(existsSync(join(worktree, 'tmp/gate-verde-core'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/gate-bloqueos-agente1'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/reabierto'))).toBe(false);
		// Sin flag --hard, paquete-actual se preserva para reintentar
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(true);
	});

	it('cleans paquete-actual when --hard flag is passed', () => {
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);

		const r = runAbort('--hard');
		expect(r.codigo).toBe(0);
		expect(existsSync(join(principal, 'tmp/paquete-actual'))).toBe(false);
		expect(existsSync(join(worktree, 'tmp/paquete-actual'))).toBe(false);
		expect(r.stdout).toContain('paquete-actual eliminado');
	});
});

describe('abort: the whole output, and what it leaves', () => {
	const PRESERVADO = "✓ paquete-actual preservado. Podés relanzar la implementación desde core con 'bdd-pipeline next'.";
	const informe = (primera: string, borrados: number, ultima = PRESERVADO) =>
		`\n--- bdd-pipeline abort / reset ---\n${primera}\n✓ Sellos de gate y temporales eliminados (${borrados} archivo(s))\n${ultima}\n----------------------------------\n\n`;
	const cabeza = () => git(worktree, 'rev-parse', 'HEAD');
	/** A commit in the worktree with a file of its own: its id. */
	function commit(nombre: string): string {
		writeFileSync(join(worktree, nombre), nombre);
		git(worktree, 'add', '-A');
		git(worktree, 'commit', '-q', '-m', nombre);
		return cabeza();
	}
	const anotarBase = (checkout: string, texto: string) => writeFileSync(join(checkout, 'tmp/base-de-feature'), texto);
	const restaurado = (sha: string) => `✓ Worktree restaurado a base: ${git(worktree, 'log', '-1', '--oneline', sha)}`;

	it('goes back to the base the worktree recorded, else to the one of the main checkout', () => {
		const primera = commit('uno');
		const segunda = commit('dos');
		commit('tres');
		anotarBase(worktree, `${PAQUETE}\n${segunda}\n`);
		anotarBase(principal, `${PAQUETE}\n${primera}\n`);
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(segunda), 2), stderr: '' });
		expect(cabeza()).toBe(segunda);
		expect(existsSync(join(worktree, 'tres'))).toBe(false);

		anotarBase(worktree, '\n');
		anotarBase(principal, `${PAQUETE}\n  ${primera}  \n`);
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(primera), 2), stderr: '' });
		expect(cabeza()).toBe(primera);
	});

	it.each([[undefined], [`${PAQUETE}\n`]])('without a recorded commit (%j) goes back to where the branch left the integration one', (base) => {
		const inicio = cabeza();
		git(worktree, 'checkout', '-q', '-b', 'wt');
		commit('del-rol');
		git(worktree, 'checkout', '-q', 'v2');
		commit('de-v2');
		git(worktree, 'checkout', '-q', 'wt');
		if (base) anotarBase(worktree, base);
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(inicio), base ? 1 : 0), stderr: '' });
		expect(cabeza()).toBe(inicio);
	});

	it('goes to the integration branch when they have no commit in common', () => {
		const integracion = cabeza();
		git(worktree, 'checkout', '-q', '--orphan', 'suelta');
		commit('suelto');
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(integracion), 0), stderr: '' });
		expect(cabeza()).toBe(integracion);
	});

	it('with no way to tell the base, says so, leaves the commits and the files, and still removes the stamps', () => {
		git(worktree, 'branch', '-m', 'v2', 'wt');
		const antes = commit('uno');
		writeFileSync(join(worktree, 'sin-commit'), '');
		writeFileSync(join(worktree, 'tmp/gate-verde-core'), '');
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe('! No se pudo determinar el commit base en worktree. Solo se limpiarán temporales.', 1), stderr: '' });
		expect(cabeza()).toBe(antes);
		expect(existsSync(join(worktree, 'sin-commit'))).toBe(true);
	});

	it('a base git does not know is an error on stderr, with what git said, and exits 1', () => {
		const antes = commit('uno');
		anotarBase(worktree, `${PAQUETE}\nno-existe\n`);
		writeFileSync(join(worktree, 'sin-commit'), '');
		const r = runAbort();
		expect(r.codigo).toBe(1);
		expect(r.stderr).toMatch(new RegExp(`^✗ Error al restaurar worktree en ${worktree}: .*no-existe`));
		expect(r.stdout).toBe(informe('', 1).replace('\n\n✓', '\n✓'));
		expect(cabeza()).toBe(antes);
		// What was not committed goes away all the same.
		expect(existsSync(join(worktree, 'sin-commit'))).toBe(false);
	});

	it('discards the folders without a commit too', () => {
		mkdirSync(join(worktree, 'nueva/dentro'), { recursive: true });
		writeFileSync(join(worktree, 'nueva/dentro/x'), '');
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(cabeza()), 0), stderr: '' });
		expect(existsSync(join(worktree, 'nueva'))).toBe(false);
	});

	it.skipIf(process.getuid?.() === 0)('a file git cannot delete is an error on stderr and exits 1, not a restored worktree', () => {
		const cerrada = join(worktree, 'cerrada');
		mkdirSync(cerrada);
		writeFileSync(join(cerrada, 'x'), '');
		chmodSync(cerrada, 0o555);
		try {
			const r = runAbort();
			expect(r.codigo).toBe(1);
			expect(r.stderr).toMatch(new RegExp(`^✗ Error al restaurar worktree en ${worktree}: [^]*cerrada/x`));
			expect(r.stdout).toBe(informe('', 0).replace('\n\n✓', '\n✓'));
		} finally {
			chmodSync(cerrada, 0o755);
		}
	});

	it('without the worktree cleans only the main checkout', () => {
		rmSync(worktree, { recursive: true });
		writeFileSync(join(principal, 'tmp/gate-verde-analyst'), '');
		expect(runAbort()).toEqual({ codigo: 0, stdout: informe(`! El worktree en ${worktree} no existe.`, 1), stderr: '' });
		expect(readdirSync(join(principal, 'tmp'))).toEqual([]);
	});

	const EFIMEROS = ['gate-verde-core', 'gate-bloqueos-a', 'bloqueos-a', 'seguimiento-core', 'base-de-feature', 'reabierto', 'ultimo-subagent-stop.json'];
	const DURADEROS = ['gate-rojo-core', 'mi-gate-verde-core', 'paquete-anterior', 'progreso.log', 'reabierto.txt', 'tiempos.jsonl'];
	it.each([
		[[], ['paquete-actual'], 14, PRESERVADO],
		[['--hard'], [], 16, '✓ paquete-actual eliminado (feature abortada por completo).']
	])('%j: removes the temporary files of the feature from both checkouts, and no other', (args, queda, borrados, ultima) => {
		const base = cabeza();
		for (const checkout of [principal, worktree]) {
			for (const nombre of [...EFIMEROS, ...DURADEROS, 'paquete-actual']) writeFileSync(join(checkout, 'tmp', nombre), '');
			// One of them is a folder.
			rmSync(join(checkout, 'tmp/bloqueos-a'));
			mkdirSync(join(checkout, 'tmp/bloqueos-a/x'), { recursive: true });
		}
		expect(runAbort(...args)).toEqual({ codigo: 0, stdout: informe(restaurado(base), borrados, ultima), stderr: '' });
		for (const checkout of [principal, worktree]) expect(readdirSync(join(checkout, 'tmp')).sort()).toEqual([...DURADEROS, ...queda].sort());
	});

	function conParalelos(...grupos: string[][]): void {
		const ruta = join(principal, 'bdd-pipeline.config.json');
		const config = JSON.parse(readFileSync(ruta, 'utf8')) as { roles: Record<string, unknown> };
		config.roles.parallel = grupos;
		escribirConfig(ruta, config);
	}

	it('without a base removes the parallel roles too, with the commits they did not merge', () => {
		conParalelos(['acceptance', 'ui']);
		git(worktree, 'branch', '-m', 'v2', 'otra');
		const deRol = `${worktree}-acceptance`;
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-acceptance', deRol);
		try {
			git(deRol, 'commit', '-q', '--allow-empty', '-m', 'sin fusionar');
			expect(runAbort()).toEqual({ codigo: 0, stdout: informe('! No se pudo determinar el commit base en worktree. Solo se limpiarán temporales.', 0), stderr: '' });
			expect(existsSync(deRol)).toBe(false);
			expect(git(worktree, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).toBe('otra');
		} finally {
			rmSync(deRol, { recursive: true, force: true });
		}
	});

	it('removes the worktrees and the branches of the parallel roles, each where it is left', () => {
		conParalelos(['acceptance', 'ui'], ['cleaner', 'architect']);
		const base = cabeza();
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-acceptance', `${worktree}-acceptance`);
		git(worktree, 'branch', 'wt/pipeline-ui');
		git(worktree, 'worktree', 'add', '-q', '-b', 'otra', `${worktree}-cleaner`);
		git(worktree, 'branch', 'wt/pipeline-qa');
		writeFileSync(join(`${worktree}-acceptance`, 'sin-commit'), '');
		// A folder that is not a worktree of git stays.
		mkdirSync(`${worktree}-architect`);
		try {
			expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(base), 0), stderr: '' });
			expect(['acceptance', 'ui', 'cleaner', 'architect'].map((r) => existsSync(`${worktree}-${r}`))).toEqual([false, false, false, true]);
			expect(git(worktree, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n')).toEqual(['otra', 'v2', 'wt/pipeline-qa']);
		} finally {
			for (const rol of ['acceptance', 'cleaner', 'architect']) rmSync(`${worktree}-${rol}`, { recursive: true, force: true });
		}
	});

	it('a role whose worktree folder was deleted by hand leaves neither its branch nor its worktree in git', () => {
		conParalelos(['acceptance', 'ui']);
		const base = cabeza();
		const [borrada, entera] = ['acceptance', 'ui'].map((rol) => `${worktree}-${rol}`);
		const checkouts = () => git(worktree, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-acceptance', borrada);
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-ui', entera);
		try {
			git(borrada, 'commit', '-q', '--allow-empty', '-m', 'sin fusionar');
			rmSync(borrada, { recursive: true });
			expect(checkouts()).toEqual([worktree, borrada, entera]);
			expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(base), 0), stderr: '' });
			expect(git(worktree, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).toBe('v2');
			expect(checkouts()).toEqual([worktree]);
			expect([borrada, entera].map((dir) => existsSync(dir))).toEqual([false, false]);
		} finally {
			for (const dir of [borrada, entera]) rmSync(dir, { recursive: true, force: true });
		}
	});

	/** What git says when it refuses that command: the notice carries it whole, in the language git has. */
	function queja(...args: string[]): string {
		const r = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8' });
		expect(r.status).not.toBe(0);
		return r.stderr.trim();
	}
	const ramas = () => git(worktree, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');
	const quedo = (rama: string, motivo: string) => `! Quedó la rama ${rama}, que git no borró:\n${motivo}`;

	it.each([[true], [false]])('a locked worktree of a role (with its folder: %j) stays with its branch, and it says so with what git said', (conCarpeta) => {
		conParalelos(['acceptance', 'ui']);
		const base = cabeza();
		const [bloqueada, libre] = ['acceptance', 'ui'].map((rol) => `${worktree}-${rol}`);
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-acceptance', bloqueada);
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-ui', libre);
		try {
			git(bloqueada, 'commit', '-q', '--allow-empty', '-m', 'sin fusionar');
			const sinFusionar = git(bloqueada, 'rev-parse', 'HEAD');
			git(worktree, 'worktree', 'lock', '--reason', 'disco externo', bloqueada);
			if (!conCarpeta) rmSync(bloqueada, { recursive: true });
			const r = runAbort();
			const motivos = [queja('worktree', 'remove', '--force', bloqueada), queja('branch', '-D', 'wt/pipeline-acceptance')];
			expect(motivos[0]).toContain('disco externo');
			expect(r).toEqual({ codigo: 0, stdout: informe(`${restaurado(base)}\n${quedo('wt/pipeline-acceptance', motivos.join('\n'))}`, 0), stderr: '' });
			expect(ramas()).toEqual(['v2', 'wt/pipeline-acceptance']);
			expect(git(worktree, 'rev-parse', 'wt/pipeline-acceptance')).toBe(sinFusionar);
			expect([bloqueada, libre].map((dir) => existsSync(dir))).toEqual([conCarpeta, false]);
			git(worktree, 'worktree', 'unlock', bloqueada);
			expect(runAbort()).toEqual({ codigo: 0, stdout: informe(restaurado(base), 0), stderr: '' });
			expect(ramas()).toEqual(['v2']);
		} finally {
			for (const dir of [bloqueada, libre]) rmSync(dir, { recursive: true, force: true });
		}
	});

	it('a branch of a role open in another worktree stays there, and it says which one', () => {
		conParalelos(['acceptance', 'ui']);
		const base = cabeza();
		const otro = `${worktree}-otro`;
		git(worktree, 'worktree', 'add', '-q', '-b', 'wt/pipeline-ui', otro);
		try {
			const r = runAbort();
			const motivo = queja('branch', '-D', 'wt/pipeline-ui');
			expect(motivo).toContain(otro);
			expect(r).toEqual({ codigo: 0, stdout: informe(`${restaurado(base)}\n${quedo('wt/pipeline-ui', motivo)}`, 0), stderr: '' });
			expect(ramas()).toEqual(['v2', 'wt/pipeline-ui']);
			expect(existsSync(otro)).toBe(true);
		} finally {
			rmSync(otro, { recursive: true, force: true });
		}
	});

	const USO = 'uso: bdd-pipeline abort [--hard]\n  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.\n  --hard  además borra paquete-actual: abandona la feature\n';
	it.each([[['-h']], [['--help']], [['--hard', '--help']]])('%j shows the usage and touches nothing, also without a config', (args) => {
		const antes = commit('uno');
		writeFileSync(join(worktree, 'sin-commit'), '');
		for (const nombre of ['paquete-actual', 'reabierto']) writeFileSync(join(principal, 'tmp', nombre), '');
		const uso = {
			codigo: 0,
			stdout: USO,
			stderr: ''
		};
		expect(runAbort(...args)).toEqual(uso);
		expect(cabeza()).toBe(antes);
		expect(existsSync(join(worktree, 'sin-commit'))).toBe(true);
		expect(readdirSync(join(principal, 'tmp')).sort()).toEqual(['paquete-actual', 'reabierto']);
		rmSync(join(principal, 'bdd-pipeline.config.json'));
		expect(runAbort(...args)).toEqual(uso);
	});

	it.each([[['--hrad'], 'opción desconocida --hrad'], [['--hard', 'login'], 'argumento de más login']])('%j is refused with the usage, and touches nothing', (args, queja) => {
		const antes = commit('uno');
		writeFileSync(join(worktree, 'sin-commit'), '');
		for (const nombre of ['paquete-actual', 'reabierto']) writeFileSync(join(principal, 'tmp', nombre), '');
		expect(runAbort(...args)).toEqual({ codigo: 1, stdout: '', stderr: `bdd-pipeline abort: ${queja}\n${USO}` });
		expect(cabeza()).toBe(antes);
		expect(existsSync(join(worktree, 'sin-commit'))).toBe(true);
		expect(readdirSync(join(principal, 'tmp')).sort()).toEqual(['paquete-actual', 'reabierto']);
	});

	it('without a config says so, exits 1 and removes nothing', () => {
		rmSync(join(principal, 'bdd-pipeline.config.json'));
		writeFileSync(join(principal, 'tmp/reabierto'), '');
		expect(runAbort()).toEqual({ codigo: 1, stdout: '', stderr: expect.stringMatching(/^bdd-pipeline abort: .*bdd-pipeline\.config\.json/) });
		expect(existsSync(join(principal, 'tmp/reabierto'))).toBe(true);
	});
});
