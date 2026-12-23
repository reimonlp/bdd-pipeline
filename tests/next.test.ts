import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI, configEjemplo, directorioTemporal, EJEMPLO, escribirConfig, FIRMA, git, gitConFecha, repoNuevo } from './apoyo.ts';

const UNA_LECTURA_MS = 15_000;
const INICIO = 1_700_000_000;
const PAQUETE = 'docs/pipeline/paquetes/una.md';
const SIN_ESPECIFICAR = '# una\n\n## Specs\n\n## Artefactos\n';
const SIN_GHERKIN = '# una\n\n## Specs\n\n- **S1** (§1): «regla»\n\n## Artefactos\n';
const ESPECIFICADO = `${SIN_GHERKIN}\n- \`features/una.feature\`\n`;

let home: string;
let principal: string;
let worktree: string;
let config: string;

/** One commit by the role, `minutos` after the previous one, with its green gate (the stamp names the commit) unless `sinGate`. */
function historia(duraciones: [string, number][], sinGate = false): void {
	let momento = INICIO;
	for (const [rol, minutos] of duraciones) {
		momento += minutos * 60;
		gitConFecha(worktree, momento, 'commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`);
		if (!sinGate) sello(worktree, rol);
	}
}

/** The green stamp the gate leaves for `rol` on the checkout's HEAD. */
function sello(checkout: string, rol: string): void {
	mkdirSync(join(checkout, 'tmp'), { recursive: true });
	writeFileSync(join(checkout, 'tmp', `gate-verde-${rol}`), `huella\n${git(checkout, 'rev-parse', 'HEAD')}\n`);
}

function correrPipeline(paquete: string, ...args: string[]): string {
	writeFileSync(join(principal, PAQUETE), paquete);
	const r = spawnSync(process.execPath, [CLI, 'next', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
	expect(r.stderr).toBe('');
	expect(r.status).toBe(0);
	return r.stdout;
}

function preparar(rutaPrincipal: string, rutaWorktree: string, rama = 'v2'): void {
	principal = join(home, rutaPrincipal);
	worktree = join(home, rutaWorktree);
	mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
	mkdirSync(worktree, { recursive: true });
	repoNuevo(worktree, INICIO, rama);
	writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
}

beforeEach(() => {
	home = directorioTemporal();
	config = EJEMPLO;
	preparar('Work/tareas-hogar', 'Work/tareas-hogar-worktrees/pipeline');
});

const CADENA: [string, number][] = [
	['core', 10],
	['acceptance', 20],
	['ui', 30],
	['cleaner', 5],
	['architect', 5],
	['hardener', 40],
	['qa', 50]
];

/** Follows the role with the SEGUIR line, makes it log with its prompt's Progreso line and returns what the follower printed. */
function avisoDelRol(salida: string, directorio: string): Promise<string> {
	const [rol, ...resto] = /SEGUIR: node scripts\/progreso\.ts (.+)/.exec(salida)![1].split(' ');
	const anotar = /Progreso: .*`(.+)`/.exec(salida)![1].replace('<paso>', 'probando el aviso');
	const seguimiento = join(directorio, `tmp/seguimiento-${rol}.json`);
	return new Promise((resolver) => {
		const proceso = spawn(process.execPath, [CLI, 'follow', rol, ...resto], { env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		let avisos = '';
		const plazo = setTimeout(() => proceso.kill(), UNA_LECTURA_MS + 5000);
		const espera = setInterval(() => {
			if (!existsSync(seguimiento)) return;
			clearInterval(espera);
			spawnSync('bash', ['-c', anotar]);
		}, 20);
		proceso.stdout.on('data', (trozo) => {
			avisos += String(trozo);
			if (avisos.includes('probando el aviso')) proceso.kill();
		});
		proceso.on('close', () => {
			clearInterval(espera);
			clearTimeout(plazo);
			resolver(avisos);
		});
	});
}

describe('el circuito de avisos', () => {
	it('lo que un rol de implementación anota según su prompt lo avisa el seguimiento de su línea SEGUIR', async () => {
		historia(CADENA);
		const avisos = await avisoDelRol(correrPipeline(ESPECIFICADO), worktree);
		expect(avisos).toMatch(/^\d\d:\d\d core: probando el aviso$/m);
	}, UNA_LECTURA_MS + 10_000);
});

describe('la estimación de cada rol', () => {
	it('un rol de implementación suma él y los que le siguen', () => {
		historia(CADENA);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('ESTIMADO: core unos 10 min (hasta 10). Lo que falta de la cadena: unos 160 min');
		expect(salida).toContain('SEGUIR: node scripts/progreso.ts core 10');
	});

	it('spec-writer suma también gherkin-writer y toda la implementación', () => {
		historia([['spec-writer', 3], ['gherkin-writer', 7], ...CADENA]);
		expect(correrPipeline(SIN_ESPECIFICAR)).toContain('ESTIMADO: spec-writer unos 3 min (hasta 3). Lo que falta de la cadena: unos 170 min');
	});

	it('gherkin-writer suma toda la implementación', () => {
		historia([['spec-writer', 3], ['gherkin-writer', 7], ...CADENA]);
		expect(correrPipeline(SIN_GHERKIN)).toContain('ESTIMADO: gherkin-writer unos 7 min (hasta 7). Lo que falta de la cadena: unos 167 min');
	});

	it('un rol sin historia no inventa un número', () => {
		historia([['qa', 50]]);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('ESTIMADO: core sin historial. Lo que falta de la cadena: al menos 50 min');
		expect(salida).toMatch(/^SEGUIR: node scripts\/progreso\.ts core$/m);
		expect(salida).not.toContain('0 min (hasta');
	});

	it('una historia rebaseada, con todos los commits en el mismo momento de commit, mide por el momento del autor', () => {
		let autor = INICIO;
		for (const [rol, minutos] of CADENA) {
			autor += minutos * 60;
			const r = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', `algo\n\nBy ${rol}.\n\n${FIRMA}`], {
				cwd: worktree,
				encoding: 'utf8',
				env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: `${autor} +0000`, GIT_COMMITTER_DATE: `${INICIO + 99_999} +0000` }
			});
			expect(r.status).toBe(0);
		}
		expect(correrPipeline(ESPECIFICADO)).toContain('ESTIMADO: core unos 10 min (hasta 10). Lo que falta de la cadena: unos 160 min');
	});

	it('sin historia de ningún rol tampoco da una hora de fin', () => {
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toMatch(/^ESTIMADO: core sin historial\.$/m);
	});

	it('los mensajes de commit largos no rompen la estimación', () => {
		historia(CADENA);
		const mensaje = join(home, 'mensaje-largo');
		writeFileSync(mensaje, `largo\n\n${'x'.repeat(700_000)}\n`);
		gitConFecha(worktree, INICIO + 90_000, 'commit', '-q', '--allow-empty', '-F', mensaje);
		gitConFecha(worktree, INICIO + 90_060, 'commit', '-q', '--allow-empty', '-F', mensaje);
		expect(correrPipeline(ESPECIFICADO)).toContain('ESTIMADO: core unos 10 min');
	});
});

const MINUTO_MS = 60_000;
const registro = (directorio: string) =>
	existsSync(join(directorio, 'tmp/tiempos.jsonl'))
		? readFileSync(join(directorio, 'tmp/tiempos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
		: [];
/** A run the hook recorded: `minutos` of work ending at `fin` (ms). */
function corridaMedida(directorio: string, rol: string, fin: number, minutos: number, paquete = PAQUETE): void {
	const parada = { tipo: 'parada', rol, paquete, agente: `${rol}-${fin}`, inicio: fin - minutos * MINUTO_MS, fin, estado: 'DONE', commit: 'abc1234', minutos, esperas: 0, estimado: null };
	writeFileSync(join(directorio, 'tmp/tiempos.jsonl'), `${JSON.stringify(parada)}\n`, { flag: 'a' });
}

describe('la estimación sale del registro de tiempos del hook', () => {
	it('un rol medido usa su tiempo de trabajo, no el hueco entre commits', () => {
		historia(CADENA);
		// core committed 10 min after the start, but the hook measured 4.5 min of work around that commit.
		corridaMedida(worktree, 'core', (INICIO + 10 * 60 + 30) * 1000, 4.5);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('ESTIMADO: core unos 5 min (hasta 5). Lo que falta de la cadena: unos 155 min');
		expect(salida).toMatch(/^SEGUIR: node scripts\/progreso\.ts core 5$/m);
	});

	it('la historia de antes del registro sigue contando, por el hueco entre commits', () => {
		historia([['core', 10], ['qa', 50], ['core', 12], ...CADENA.slice(1)]);
		corridaMedida(worktree, 'core', (INICIO + 100_000) * 1000, 4.5);
		expect(correrPipeline(ESPECIFICADO)).toContain('ESTIMADO: core unos 10 min (hasta 12).');
	});

	it('los roles de especificación se miden con el registro del checkout principal', () => {
		historia([['spec-writer', 3], ['gherkin-writer', 7], ...CADENA]);
		mkdirSync(join(principal, 'tmp'), { recursive: true });
		corridaMedida(principal, 'spec-writer', (INICIO + 180 + 20) * 1000, 2);
		expect(correrPipeline(SIN_ESPECIFICAR)).toContain('ESTIMADO: spec-writer unos 2 min (hasta 2).');
	});

	it('anota el estimado que anuncia, para compararlo con el real', () => {
		historia(CADENA);
		const antes = Date.now();
		correrPipeline(ESPECIFICADO);
		expect(registro(worktree).at(-1)).toMatchObject({ tipo: 'estimado', rol: 'core', paquete: PAQUETE, minutos: 10, hasta: 10 });
		expect(registro(worktree).at(-1)!.momento as number).toBeGreaterThanOrEqual(antes);
		correrPipeline(SIN_ESPECIFICAR);
		expect(registro(principal).at(-1)).toMatchObject({ tipo: 'estimado', rol: 'spec-writer', paquete: PAQUETE, minutos: null, hasta: null });
	});
});

/** A stop of the role the hook recorded: the interval [inicio, fin] in minutes before now. */
function paradaHace(directorio: string, rol: string, estado: string, desdeMin: number, hastaMin: number): number {
	const ahora = Date.now();
	const fin = ahora - hastaMin * MINUTO_MS;
	const parada = { tipo: 'parada', rol, paquete: PAQUETE, agente: 'a1', inicio: ahora - desdeMin * MINUTO_MS, fin, estado };
	writeFileSync(join(directorio, 'tmp/tiempos.jsonl'), `${JSON.stringify(parada)}\n`, { flag: 'a' });
	return fin;
}
const horaDe = (momento: number) => new Date(momento).toTimeString().slice(0, 5);

describe('la ETA se recalcula con lo que lleva el rol y aparta las esperas por vos', () => {
	it('un rol que preguntó vuelve con lo que ya trabajó descontado, y la pregunta aparte', () => {
		historia(CADENA);
		const fin = paradaHace(worktree, 'core', 'QUESTION', 15, 10);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toMatch(/^ESTIMADO: core unos 10 min \(hasta 10\)\. Lleva 5 min de trabajo: le faltan unos 5 min\. Lo que falta de la cadena: unos 155 min, cerca de las \d\d:\d\d\.$/m);
		expect(salida).toMatch(new RegExp(`^ESPERAS: aparte de la ETA, esperas por vos: core, pregunta, abierta desde las ${horaDe(fin)} \\(10 min\\)\\.$`, 'm'));
		expect(salida).toContain('SIGUIENTE: core');
	});

	it('pasado su p90 el rol no suma más a la cadena', () => {
		historia(CADENA);
		paradaHace(worktree, 'core', 'QUESTION', 45, 40);
		paradaHace(worktree, 'core', 'QUESTION', 30, 5);
		expect(correrPipeline(ESPECIFICADO)).toMatch(/^ESTIMADO: core unos 10 min \(hasta 10\)\. Lleva 30 min de trabajo: pasó su p90 \(10 min\), puede terminar en cualquier momento\. Lo que falta de la cadena: unos 150 min/m);
	});

	it('un rol de especificación avisa que la aprobación de la especificación es una espera aparte', () => {
		historia([['spec-writer', 3], ['gherkin-writer', 7], ...CADENA]);
		expect(correrPipeline(SIN_ESPECIFICAR)).toMatch(/^ESPERAS: aparte de la ETA, la aprobación de la especificación antes de core \(no se mide\)\.$/m);
	});

	it('sin esperas ni especificación por aprobar no imprime la línea ESPERAS', () => {
		historia(CADENA);
		expect(correrPipeline(ESPECIFICADO)).not.toContain('ESPERAS:');
	});
});

describe('el prompt del rol', () => {
	it('lleva la línea de progreso con ruta absoluta al directorio donde trabaja', () => {
		historia(CADENA);
		expect(correrPipeline(ESPECIFICADO)).toContain(`>> ${worktree}/tmp/progreso.log`);
		expect(correrPipeline(SIN_ESPECIFICAR)).toContain(`>> ${principal}/tmp/progreso.log`);
	});
});

describe('la config decide', () => {
	it('las rutas del checkout principal y del worktree', () => {
		preparar('proyectos/app', 'proyectos/app-wt');
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), mainCheckout: '~/proyectos/app', worktree: '~/proyectos/app-wt' } }));
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain(`Worktree: ${worktree}. Antes de empezar: cd a esa ruta y \`git merge --no-edit v2\`.`);
		expect(correrPipeline(SIN_ESPECIFICAR)).toContain(`Worktree: ${principal} (rama v2).`);
	});

	it('las ramas de integración y del worktree', () => {
		preparar('b/principal', 'b/wt', 'main');
		const paths = { ...(configEjemplo().paths as object), mainCheckout: '~/b/principal', worktree: '~/b/wt' };
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ paths, branches: { integration: 'main', worktree: 'wt/x' } }));
		expect(correrPipeline(ESPECIFICADO)).toContain('cd a esa ruta y `git merge --no-edit main`.');
		expect(correrPipeline(SIN_ESPECIFICAR)).toContain(`(rama main).`);
		historia(CADENA);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync — qa terminó una: merge de wt/x en main, merge de main en el worktree, cierre y deploy si el usuario lo aprueba.');
	});

	it('los roles de la cadena y a quién se le pasa el traspaso', () => {
		const roles = { ...(configEjemplo().roles as object), implementation: ['core', 'qa'], handoff: { qa: ['core'] } };
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ roles }));
		correrPipeline(ESPECIFICADO);
		historia([['core', 10]]);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('SIGUIENTE: qa');
		expect(salida).toContain('--- core ---\nalgo');
	});

	it('el modelo por defecto, sus nombres y el comando de seguimiento', () => {
		const modelos = { ...(configEjemplo().models as object), default: 'claude-sonnet-5-5', claudeNames: { 'sonnet-5-5': 'Sonnet Grande' } };
		const comandos = { ...(configEjemplo().commands as object), follow: 'bdd-pipeline follow' };
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ models: modelos, commands: comandos }));
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('Firma: Co-Authored-By: Claude Sonnet Grande <noreply@anthropic.com>');
		expect(salida).toMatch(/^SEGUIR: bdd-pipeline follow core$/m);
	});

	it('el modelo del frontmatter del agente y el escalado con --opus', () => {
		mkdirSync(join(principal, '.claude/agents'), { recursive: true });
		writeFileSync(join(principal, '.claude/agents/core.md'), '---\nname: core\nmodel: gemini-3.8-flash\n---\n');
		expect(correrPipeline(ESPECIFICADO)).toContain('Firma: Co-Authored-By: Google Gemini 3.8 Flash <noreply@google.com>');
		expect(correrPipeline(ESPECIFICADO, '--opus')).toContain('Firma: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>');
	});

	it('sin trailer en la config no imprime la línea Firma, y deja el resto del prompt', () => {
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ gate: { trailer: '' } }));
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).not.toContain('Firma:');
		expect(salida).toContain('SIGUIENTE: core');
		expect(salida).toMatch(/^Paquete: .*una\.md\nProgreso: antes de cada paso/m);
	});

	it('con un trailer que no pide Co-Authored-By (By <rol>.) no imprime la línea Firma', () => {
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ gate: { trailer: '^By [\\w-]+\\.$' } }));
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('SIGUIENTE: core');
		expect(salida).not.toContain('Firma:');
		expect(salida).not.toContain('Co-Authored-By');
		expect(salida).toMatch(/^Paquete: .*una\.md\nProgreso: antes de cada paso/m);
	});

	it('sin trailer tampoco hay Firma en el prompt de un rol de especificación', () => {
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ gate: { trailer: '' } }));
		const salida = correrPipeline(SIN_GHERKIN);
		expect(salida).toContain('SIGUIENTE: gherkin-writer');
		expect(salida).not.toContain('Firma:');
		expect(salida).toMatch(/^Paquete: .*una\.md\nProgreso: antes de cada paso/m);
	});

	it('la nota de aprendizajes', () => {
		const prompts = { ...(configEjemplo().prompts as object), learnings: '(Memoria: equipo/{{role}}.)' };
		config = escribirConfig(join(home, 'config.json'), configEjemplo({ prompts }));
		expect(correrPipeline(ESPECIFICADO)).toContain('(Memoria: equipo/core.)');
	});
});

describe('next: a role that can be skipped', () => {
	const HASTA_UI: [string, number][] = [
		['core', 10],
		['acceptance', 20],
		['ui', 30]
	];

	/** The feature starts at the current HEAD and the config lets the cleaner be skipped. */
	function conSalto(): void {
		const ejemplo = configEjemplo();
		config = escribirConfig(join(home, 'bdd-pipeline.config.json'), configEjemplo({ roles: { ...ejemplo.roles, skippable: { cleaner: { untouched: ['src/lib/core/'] } } } }));
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
	}

	function tocar(archivo: string): void {
		mkdirSync(join(worktree, archivo, '..'), { recursive: true });
		writeFileSync(join(worktree, archivo), 'x');
		git(worktree, 'add', '-A');
		git(worktree, 'commit', '-q', '-m', `un cambio\n\nBy ui.\n\n${FIRMA}`);
		sello(worktree, 'ui');
	}

	it('proposes the skip with its reason and command, and still gives the prompt in case the skip fails', () => {
		conSalto();
		historia(HASTA_UI);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain(`SALTEAR: cleaner — la feature no tocó src/lib/core/. Correr \`cd ${worktree} && bdd-pipeline skip cleaner\`: si da 0, volver a pedir el siguiente; si no, lanzar el rol.`);
		expect(salida).toContain('SIGUIENTE: cleaner\n\nRol: cleaner. Feature: una.');
	});

	it('does not propose it when the feature touched a watched path', () => {
		conSalto();
		historia(HASTA_UI);
		tocar('src/lib/core/regla.ts');
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).not.toContain('SALTEAR');
		expect(salida).toContain('SIGUIENTE: cleaner');
	});

	it('does not propose it for a role without a rule', () => {
		conSalto();
		historia([...HASTA_UI, ['cleaner', 5]]);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).not.toContain('SALTEAR');
		expect(salida).toContain('SIGUIENTE: architect');
	});

	it('a skipped role does not count for how long the role usually takes', () => {
		conSalto();
		historia(HASTA_UI);
		gitConFecha(worktree, INICIO + 61 * 60, 'commit', '-q', '--allow-empty', '-m', 'Saltear cleaner: x\n\nBy cleaner.\n\nSkipped-By: bdd-pipeline');
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		historia(HASTA_UI);
		expect(correrPipeline(ESPECIFICADO)).toContain('ESTIMADO: cleaner sin historial.');
	});

	it('proposes the skip for maxChangedLines only when changed lines are within the limit', () => {
		const ejemplo = configEjemplo();
		config = escribirConfig(join(home, 'bdd-pipeline.config.json'), configEjemplo({ roles: { ...ejemplo.roles, skippable: { cleaner: { maxChangedLines: 2 } } } }));
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		historia(HASTA_UI);
		tocar('src/lib/core/regla.ts');
		expect(correrPipeline(ESPECIFICADO)).toContain('SALTEAR: cleaner — la feature cambió 1 líneas (máximo 2)');
		writeFileSync(join(worktree, 'src/lib/core/regla.ts'), '1\n2\n3\n4\n');
		git(worktree, 'add', '-A');
		git(worktree, 'commit', '-q', '-m', `mas lineas\n\nBy ui.\n\n${FIRMA}`);
		sello(worktree, 'ui');
		expect(correrPipeline(ESPECIFICADO)).not.toContain('SALTEAR');
	});

	it('includes a compact git diff --stat handoff when the feature already changed files', () => {
		const ejemplo = configEjemplo();
		config = escribirConfig(join(home, 'bdd-pipeline.config.json'), ejemplo);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		historia(HASTA_UI);
		expect(correrPipeline(ESPECIFICADO)).not.toContain('Archivos cambiados en esta feature:');
		tocar('src/lib/core/regla.ts');
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('Archivos cambiados en esta feature:');
		expect(salida).toContain('src/lib/core/regla.ts');
	});
});

describe('next --especificacion: the next feature is specified while the current one is implemented', () => {
	const OTRO = 'docs/pipeline/paquetes/otra.md';

	/** The worktree implements una; the main checkout (a repo) specifies otra, each of `roles` committing its part with a green gate. */
	function otraEnEspecificacion(contenido: string, roles: string[]): void {
		repoNuevo(principal, INICIO);
		mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${OTRO}\n`);
		writeFileSync(join(principal, OTRO), contenido.replaceAll('# una', '# otra'));
		for (const rol of roles) {
			writeFileSync(join(principal, OTRO), `${readFileSync(join(principal, OTRO), 'utf8')}\n<!-- ${rol} -->\n`);
			git(principal, 'add', '-A');
			git(principal, 'commit', '-q', '-m', `parte de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
			sello(principal, rol);
		}
	}

	function siguienteDeEspecificacion(): string {
		const r = spawnSync(process.execPath, [CLI, 'next', '--especificacion'], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.status).toBe(0);
		return r.stdout;
	}

	it('gives the specification role of the main checkout feature, while plain next keeps giving the chain of the worktree feature', () => {
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		otraEnEspecificacion(SIN_ESPECIFICAR, ['analyst']);
		const salida = siguienteDeEspecificacion();
		expect(salida).toContain('SIGUIENTE: spec-writer');
		expect(salida).toContain('Rol: spec-writer. Feature: otra.');
		expect(salida).toContain(`Paquete: ${OTRO}`);
		expect(salida).toContain(`>> ${principal}/tmp/progreso.log`);
		const cadena = correrPipeline(ESPECIFICADO);
		expect(cadena).toContain('SIGUIENTE: core');
		expect(cadena).toContain('Feature: una.');
	});

	it('gives gherkin-writer once the spec-writer filled the specs and committed them with a green gate', () => {
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		otraEnEspecificacion(SIN_GHERKIN, ['analyst', 'spec-writer']);
		expect(siguienteDeEspecificacion()).toContain('Rol: gherkin-writer. Feature: otra.');
	});

	it('with the specification complete it does not start the chain: approval, then next after the current feature syncs', () => {
		writeFileSync(join(principal, PAQUETE), ESPECIFICADO);
		otraEnEspecificacion(ESPECIFICADO, ['analyst', 'spec-writer', 'gherkin-writer']);
		expect(siguienteDeEspecificacion()).toBe('Especificación de otra completa: mostrala al usuario para que la apruebe. Su core arranca después del sync de una: entonces pedí next.\n');
		expect(readFileSync(join(worktree, 'tmp/paquete-actual'), 'utf8')).toBe(`${PAQUETE}\n`);
	});

	it('without a feature in the main checkout it points to start', () => {
		expect(correrPipeline(ESPECIFICADO, '--especificacion')).toBe('No hay feature en especificación: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>".\n');
	});
});

describe('next: the green gate of the previous role', () => {
	/** The main checkout (a repo) specifies una, which the worktree does not implement yet. */
	function enEspecificacion(contenido: string): void {
		repoNuevo(principal, INICIO);
		rmSync(join(worktree, 'tmp/paquete-actual'));
		mkdirSync(join(principal, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(principal, PAQUETE), contenido);
		writeFileSync(join(principal, 'tmp/paquete-actual'), `${PAQUETE}\n`);
	}

	function commitDe(checkout: string, rol: string, contenido?: string): string {
		if (contenido !== undefined) writeFileSync(join(checkout, PAQUETE), contenido);
		git(checkout, 'add', '-A');
		git(checkout, 'commit', '-q', '--allow-empty', '-m', `parte de ${rol}\n\nBy ${rol}.\n\n${FIRMA}`);
		return git(checkout, 'rev-parse', '--short', 'HEAD');
	}

	function next(...args: string[]): string {
		const r = spawnSync(process.execPath, [CLI, 'next', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		expect(r.stderr).toBe('');
		expect(r.status).toBe(0);
		return r.stdout;
	}

	it('gives the analyst, with the package, until it has a commit', () => {
		enEspecificacion('# una\n\n## Specs\n\n## Artefactos\n\n## Log\n\n- L1 (2026-12-20): pedido\n');
		const salida = next();
		expect(salida).toMatch(/^ESTIMADO: analyst /);
		expect(salida).toContain(`SIGUIENTE: analyst\n\nRol: analyst. Feature: una.\nWorktree: ${principal} (rama v2).\nPaquete: ${PAQUETE}`);
		expect(next('--especificacion')).toContain('SIGUIENTE: analyst');
	});

	it('gives the analyst again while its commit has no green gate, saying how to run it', () => {
		enEspecificacion(SIN_ESPECIFICAR);
		const sha = commitDe(principal, 'analyst');
		const salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha} de analyst no tiene gate verde: corré node scripts/gate.ts analyst donde trabaja el rol antes de seguir; si falla, relanzá a analyst.`);
		expect(salida).toContain('SIGUIENTE: analyst');
		expect(salida).not.toContain('SIGUIENTE: spec-writer');
	});

	it('a commit of the role that does not change the package is not its commit', () => {
		enEspecificacion(SIN_ESPECIFICAR);
		commitDe(principal, 'analyst');
		sello(principal, 'analyst');
		writeFileSync(join(principal, 'otro.txt'), 'x');
		commitDe(principal, 'analyst');
		expect(next()).toContain('SIGUIENTE: spec-writer');
	});

	it('a filled section without a commit of its own is not passed', () => {
		enEspecificacion(SIN_ESPECIFICAR);
		commitDe(principal, 'analyst');
		sello(principal, 'analyst');
		writeFileSync(join(principal, PAQUETE), SIN_GHERKIN);
		const salida = next();
		expect(salida.split('\n')[0]).toBe('spec-writer no tiene commit propio: lanzalo antes de seguir.');
		expect(salida).toContain('SIGUIENTE: spec-writer');
	});

	it('the last specification role must be green before the specification is complete, and then next starts the implementation', () => {
		enEspecificacion(SIN_ESPECIFICAR);
		commitDe(principal, 'analyst');
		sello(principal, 'analyst');
		commitDe(principal, 'spec-writer', SIN_GHERKIN);
		sello(principal, 'spec-writer');
		const sha = commitDe(principal, 'gherkin-writer', ESPECIFICADO);
		expect(next('--especificacion').split('\n')[0]).toBe(`El commit ${sha} de gherkin-writer no tiene gate verde: corré node scripts/gate.ts gherkin-writer donde trabaja el rol antes de seguir; si falla, relanzá a gherkin-writer.`);
		expect(next()).toContain('SIGUIENTE: gherkin-writer');
		expect(existsSync(join(worktree, 'tmp/paquete-actual'))).toBe(false);
		sello(principal, 'gherkin-writer');
		expect(next('--especificacion')).toBe('Especificación de una completa: mostrala al usuario para que la apruebe; después pedí next.\n');
		const salida = next();
		expect(salida.split('\n')[0]).toBe(`Anoté ${PAQUETE} en tmp/paquete-actual del worktree.`);
		expect(salida).toContain('(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al core.)');
		expect(salida).toContain('SIGUIENTE: core');
		expect(readFileSync(join(worktree, 'tmp/paquete-actual'), 'utf8')).toBe(`${PAQUETE}\n`);
		expect(readFileSync(join(worktree, 'tmp/base-de-feature'), 'utf8').split('\n')[0]).toBe(PAQUETE);
		expect(readFileSync(join(principal, 'tmp/paquete-actual'), 'utf8')).toBe(`${PAQUETE}\n`);
		expect(next()).not.toContain('Anoté');
	});

	it('once the feature is in the worktree, its specification roles are not judged again', () => {
		enEspecificacion(ESPECIFICADO);
		writeFileSync(join(worktree, 'tmp/paquete-actual'), `${PAQUETE}\n`);
		expect(next()).toContain('SIGUIENTE: core');
	});

	it('gives an implementation role again while its commit has no green gate, red with its step or without a result', () => {
		correrPipeline(ESPECIFICADO);
		historia([['core', 10]], true);
		const sha = git(worktree, 'rev-parse', '--short', 'HEAD');
		let salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha} de core no tiene gate verde: corré node scripts/gate.ts core donde trabaja el rol antes de seguir; si falla, relanzá a core.`);
		expect(salida).toMatch(/^ESTIMADO: core /m);
		expect(salida).toContain('SIGUIENTE: core');
		writeFileSync(join(worktree, 'tmp/gate-rojo-core'), JSON.stringify({ huella: 'h', falla: 'GATE core: FALLA en tests', commit: git(worktree, 'rev-parse', 'HEAD'), paso: 'tests' }));
		salida = next();
		expect(salida.split('\n')[0]).toBe(`El commit ${sha} de core tiene el gate en rojo (paso tests): relanzá a core para que lo corrija antes de seguir.`);
		expect(salida).toContain('SIGUIENTE: core');
		sello(worktree, 'core');
		salida = next();
		expect(salida).toContain('SIGUIENTE: acceptance');
		expect(salida).not.toContain('antes de seguir');
	});

	it('a stamp of an older commit of the role does not make its newest commit green', () => {
		correrPipeline(ESPECIFICADO);
		historia([['core', 10]]);
		historia([['core', 12]], true);
		expect(next()).toContain('SIGUIENTE: core');
	});

	it('the last implementation role must be green before sync', () => {
		correrPipeline(ESPECIFICADO);
		historia(CADENA.slice(0, -1));
		historia([['qa', 5]], true);
		const salida = next();
		expect(salida).toContain('SIGUIENTE: qa');
		expect(salida).not.toContain('SIGUIENTE: sync');
	});
});

describe('reopen: rework after a later role', () => {
	function reabrir(...args: string[]) {
		const r = spawnSync(process.execPath, [CLI, 'reopen', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, BDD_PIPELINE_CONFIG: config } });
		return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
	}

	/** The base recorded first, then the whole chain committed: next says sync. */
	function cadenaTerminada(): void {
		correrPipeline(ESPECIFICADO);
		historia(CADENA);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync');
	}

	it('without reopen, a finished chain stays finished', () => {
		cadenaTerminada();
		historia([['qa', 5]]);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync');
	});

	it.each([['--help', 0], ['qa', 1]])('with %s after the role it reopens nothing', (arg, codigo) => {
		cadenaTerminada();
		expect(reabrir('acceptance', arg).codigo).toBe(codigo);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync');
	});

	it('reopen <rol> makes next launch that role and then the ones after it, keeping the earlier handoff', () => {
		cadenaTerminada();
		const r = reabrir('acceptance');
		expect(r.codigo).toBe(0);
		expect(r.salida).toMatch(/^REABIERTO: acceptance desde [0-9a-f]{7}/m);
		const salida = correrPipeline(ESPECIFICADO);
		expect(salida).toContain('SIGUIENTE: acceptance');
		expect(salida).toContain('--- core ---\nalgo');
		historia([['acceptance', 5]]);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: ui');
		historia([['ui', 5], ['cleaner', 5], ['architect', 5], ['hardener', 5], ['qa', 5]]);
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync');
	});

	it('a role outside the implementation chain is a usage error that lists the roles', () => {
		cadenaTerminada();
		const r = reabrir('gherkin-writer');
		expect(r.codigo).toBe(1);
		expect(r.salida).toContain('uso: bdd-pipeline reopen <core|acceptance|ui|cleaner|architect|hardener|qa>');
		expect(correrPipeline(ESPECIFICADO)).toContain('SIGUIENTE: sync');
	});
});

describe('a config found in a linked worktree', () => {
	it('resolves a relative mainCheckout to the main checkout, where the package is, not to the worktree copy', () => {
		const app = join(home, 'app');
		repoNuevo(app, INICIO);
		escribirConfig(join(app, 'bdd-pipeline.config.json'), configEjemplo({ paths: { ...(configEjemplo().paths as object), mainCheckout: '.', worktree: '../app-wt' } }));
		git(app, 'add', '-A');
		git(app, 'commit', '-q', '-m', 'config');
		git(app, 'worktree', 'add', '-q', '-b', 'wt/pipeline', join(home, 'app-wt'));
		mkdirSync(join(app, 'docs/pipeline/paquetes'), { recursive: true });
		writeFileSync(join(app, PAQUETE), SIN_ESPECIFICAR);
		mkdirSync(join(home, 'app-wt/tmp'), { recursive: true });
		writeFileSync(join(home, 'app-wt/tmp/paquete-actual'), `${PAQUETE}\n`);
		const { BDD_PIPELINE_CONFIG: _c, CLAUDE_PROJECT_DIR: _p, ...entorno } = process.env;
		const r = spawnSync(process.execPath, [CLI, 'next'], { cwd: join(home, 'app-wt'), encoding: 'utf8', env: { ...entorno, HOME: home } });
		expect(r.stderr).toBe('');
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('SIGUIENTE: spec-writer');
	});
});

describe('next --auto-skip', () => {
	const HASTA_UI: [string, number][] = [
		['core', 10],
		['acceptance', 5],
		['ui', 5]
	];

	function conReglasDeSalto(pasoFalla = false): void {
		git(worktree, 'config', 'user.name', 't');
		git(worktree, 'config', 'user.email', 't@t');
		const ejemplo = configEjemplo();
		const gate = ejemplo.gate as { steps: Record<string, unknown>; roles: Record<string, unknown> };
		const rolesGate = Object.fromEntries(Object.keys(gate.roles).map((r) => [r, { steps: [] }]));
		config = escribirConfig(
			join(home, 'bdd-pipeline.config.json'),
			configEjemplo({
				roles: {
					...(ejemplo.roles as object),
					skippable: {
						cleaner: { maxChangedLines: 5, whenStepsPass: ['chequeo'] },
						architect: { maxChangedLines: 5 }
					}
				},
				gate: {
					...gate,
					manifests: [],
					steps: { chequeo: { command: pasoFalla ? 'exit 1' : 'true' } },
					roles: rolesGate
				}
			})
		);
	}

	it('skips consecutive skippable roles in one invocation and prints the next real role', () => {
		conReglasDeSalto(false);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		historia(HASTA_UI);

		const salida = correrPipeline(ESPECIFICADO, '--auto-skip');

		expect(salida).toContain('SALTEADO: cleaner');
		expect(salida).toContain('SALTEADO: architect');
		expect(salida).toContain('SIGUIENTE: hardener');
		const mensajes = git(worktree, 'log', '-2', '--format=%B');
		expect(mensajes).toContain('By architect.');
		expect(mensajes).toContain('By cleaner.');
	});

	it('falls back to launching the role when its skip gate fails', () => {
		conReglasDeSalto(true);
		writeFileSync(join(worktree, 'tmp/base-de-feature'), `${PAQUETE}\n${git(worktree, 'rev-parse', 'HEAD')}\n`);
		historia(HASTA_UI);

		const salida = correrPipeline(ESPECIFICADO, '--auto-skip');

		expect(salida).toContain('AUTO-SKIP cleaner: no se pudo saltear');
		expect(salida).toContain('GATE cleaner: FALLA en chequeo');
		expect(salida).toContain('SIGUIENTE: cleaner');
		expect(salida).not.toContain('SALTEAR: cleaner');
		expect(git(worktree, 'log', '-1', '--format=%B')).toContain('By ui.');
	});
});

