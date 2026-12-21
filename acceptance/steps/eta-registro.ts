// Steps of eta-desglose-registro: a role works in its checkout while the real hook and the real gate record their runs.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkoutDe, compartido, confirmarConfig, FIRMA, registroDe, rutaDeConfig } from './contexto.ts';
import { git } from './proyecto.ts';
import { casaDe, CLI, ENTORNO_GIT, registrarCierre, registrarTemporal, runCli, scenarioDir, type Registro, type StepDefinition, type World } from './world.ts';

const MINUTO_MS = 60_000;
/** Minutes the hook gives the gate when a step is slower than it, and how long that step takes. */
const MINUTOS_DE_GATE_CORTO = 0.05;
const SEGUNDOS_DEL_PASO_LENTO = 4;
/** How long another role's gate holds the lock when nothing releases it: more than any scenario waits, less than a run may take. */
const SEGUNDOS_DEL_BLOQUEO = 20;
/** The role started working this long before its first stop: a little under 30 min, so the run still rounds to 30 min after a few seconds of scenario. */
const MINUTOS_DE_TRABAJO = 29.75;

/** Rewrites the config from what the scenario said so far: the steps of every implementation role, their state and the hook's time. */
export function escribirConfig(world: World): void {
	const registro = registroDe(world);
	const config = structuredClone((registro.base ??= JSON.parse(readFileSync(rutaDeConfig(world), 'utf8')) as Record<string, unknown>)) as {
		roles: { implementation: string[]; parallel?: string[][] };
		gate: { steps: Record<string, unknown>; roles: Record<string, { steps: string[] }> };
		hook: Record<string, unknown>;
	};
	const comando = (nombre: string) => (registro.fallan.has(nombre) ? `echo "falla de ${nombre}"; exit 1` : registro.lentos.has(nombre) ? `sleep ${SEGUNDOS_DEL_PASO_LENTO}` : `echo "paso ${nombre}"`);
	const cuando = registro.soloCuando ? { when: { paths: [registro.soloCuando] } } : {};
	const pasos: Record<string, unknown> = { tests: { command: comando('tests'), ...cuando }, crap: { command: comando('crap'), ...cuando } };
	for (const extra of registro.extras) {
		pasos[extra.nombre] = extra.porArchivo
			? { kind: 'perChangedFile', match: `^${extra.dir}`, name: `${extra.nombre} {{file}}`, command: 'echo {{file}}' }
			: { command: comando(extra.nombre), when: { paths: [extra.dir] } };
	}
	config.gate.steps = pasos;
	for (const rol of config.roles.implementation) config.gate.roles[rol] = { steps: ['tests', 'crap', ...registro.extras.filter((e) => e.rol === rol).map((e) => e.nombre)] };
	if (registro.gateMinutes === undefined) delete config.hook.gateMinutes;
	else config.hook.gateMinutes = registro.gateMinutes;
	if (registro.paralelo) config.roles.parallel = registro.paralelo;
	writeFileSync(rutaDeConfig(world), `${JSON.stringify(config, null, '\t')}\n`);
	confirmarConfig(world);
}

/** The package file with each role's surface, and its path noted as the current package in every checkout. */
function escribirPaquete(world: World): void {
	const registro = registroDe(world);
	const paquete = join(world.dir, 'docs', 'pipeline', 'paquetes', 'prueba.md');
	mkdirSync(dirname(paquete), { recursive: true });
	const secciones = [...registro.superficies].map(([rol, rutas]) => `## ${rol}\n**Allowed edits**: ${rutas.map((r) => `\`${r}\``).join(', ')}\n`);
	writeFileSync(paquete, `# prueba\n\n${secciones.join('\n')}`);
	const checkouts = [world.dir, compartido(world), ...(registro.paralelo ?? []).flat().map((rol) => `${compartido(world)}-${rol}`)];
	for (const checkout of checkouts.filter((c) => existsSync(c))) {
		mkdirSync(join(checkout, 'tmp'), { recursive: true });
		writeFileSync(join(checkout, 'tmp', 'paquete-actual'), `${paquete}\n`);
	}
}

function transcriptDe(world: World, rol: string): string {
	const transcripts = registroDe(world).transcripts;
	let ruta = transcripts.get(rol);
	if (!ruta) {
		ruta = join(scenarioDir('bdd-pipeline-acceptance-agentes-'), `${rol}.jsonl`);
		transcripts.set(rol, ruta);
	}
	return ruta;
}

const entrada = (momento: number) => `${JSON.stringify({ type: 'user', timestamp: new Date(momento).toISOString() })}\n`;

/** What the hook's process sees when an agent runs it, without the variables of the pipeline that runs the suite. */
export function envDelHook(world: World): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env, ...ENTORNO_GIT, HOME: casaDe(world) };
	delete env.CLAUDE_PROJECT_DIR;
	delete env.BDD_PIPELINE_CONFIG;
	delete env.BDD_PIPELINE_DEADLINE;
	return env;
}

/** Runs `bdd-pipeline hook` as the SubagentStop event of `rol` (the real hook, which runs the real gate). `liberar` frees the gate lock that many seconds after it starts. */
function correrHook(world: World, rol: string, liberar?: { pid: number; segundos: number }): { status: number | null; stderr: string } {
	const evento = JSON.stringify({ agent_type: rol, agent_id: `agente-${rol}`, agent_transcript_path: transcriptDe(world, rol) });
	const env = { ...envDelHook(world), CLAUDE_PROJECT_DIR: world.dir };
	const r = liberar
		? spawnSync('bash', ['-c', '(sleep "$1"; kill "$2" 2>/dev/null) & "$3" hook; codigo=$?; wait; exit $codigo', 'bash', String(liberar.segundos), String(liberar.pid), CLI], { cwd: world.dir, input: evento, encoding: 'utf8', env, timeout: 60_000 })
		: spawnSync(CLI, ['hook'], { cwd: world.dir, input: evento, encoding: 'utf8', env, timeout: 60_000 });
	return { status: r.status, stderr: r.stderr ?? '' };
}

/** The role's report where it works, dated after its last commit. */
export function escribirReporte(world: World, rol: string, estado: string): void {
	const reporte = join(checkoutDe(world, rol), 'tmp', `reporte-${rol}.txt`);
	mkdirSync(dirname(reporte), { recursive: true });
	writeFileSync(reporte, `STATUS: ${estado}\n`);
	// The commit's date has a resolution of seconds, so push the report's ahead.
	const futuro = new Date(Date.now() + MINUTO_MS);
	utimesSync(reporte, futuro, futuro);
}

function progreso(world: World, rol: string): string[] {
	const ruta = join(checkoutDe(world, rol), 'tmp', 'progreso.log');
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim().split('\n') : [];
}

function exigirParada(world: World, rol: string, esperado: number, resultado: { status: number | null; stderr: string }): void {
	if (resultado.status !== esperado) throw new Error(`el hook de ${rol} salió con ${resultado.status}, esperaba ${esperado}:\n${resultado.stderr}\n${progreso(world, rol).slice(-6).join('\n')}`);
}

function commitear(world: World, rol: string, ruta: string, conFirma: boolean): void {
	const checkout = checkoutDe(world, rol);
	if (world.cadena) integrarSiMezcla(world, rol, checkout);
	escribirArchivo(world, checkout, ruta);
	git(checkout, 'add', '--', ruta);
	git(checkout, 'commit', '-q', '-m', `Cambio en ${ruta}`, '-m', `By ${rol}.`, ...(conFirma ? ['-m', FIRMA] : []));
}

/** The role that merges the integration branch does it before its commit, as its prompt says (a fast-forward while the worktree has no commits of its own). */
export function integrarSiMezcla(world: World, rol: string, checkout: string): void {
	const config = JSON.parse(readFileSync(rutaDeConfig(world), 'utf8')) as { roles: { mergesIntegration: string }; branches: { integration: string } };
	if (rol === config.roles.mergesIntegration) git(checkout, 'merge', '-q', '--ff-only', config.branches.integration);
}

/** A file whose text differs each time, so every commit changes something. */
function escribirArchivo(world: World, checkout: string, ruta: string): void {
	mkdirSync(dirname(join(checkout, ruta)), { recursive: true });
	writeFileSync(join(checkout, ruta), `${ruta} ${++registroDe(world).cambios}\n`);
}

/** Runs the CLI where the role works, with the config the hook gives the gate, and checks the exit code. */
function correrEnCheckout(world: World, checkout: string, comando: string, codigo: string): void {
	const r = runCli(world, comando.split(' '), { cwd: checkout, env: { BDD_PIPELINE_CONFIG: rutaDeConfig(world) } });
	if (r.status !== Number(codigo)) throw new Error(`"bdd-pipeline ${comando}" salió con ${r.status}, esperaba ${codigo}:\n${r.stdout}${r.stderr}`);
}

function cambiarPaso(world: World, cambio: (registro: Registro) => void): void {
	cambio(registroDe(world));
	escribirConfig(world);
}

export const pasosDeEtaRegistro: StepDefinition[] = [
	{
		pattern: /^the current package lets (\w+) edit "([^"]+)"$/,
		run(world, rol, rutas) {
			registroDe(world).superficies.set(rol, rutas.split(',').map((r) => r.trim()));
			escribirPaquete(world);
		}
	},
	{
		pattern: /^every role's gate runs the steps "tests" and "crap", which pass$/,
		run(world) {
			cambiarPaso(world, () => undefined);
		}
	},
	{
		pattern: /^every role's gate steps only run when "([^"]+)" changes$/,
		run(world, directorio) {
			cambiarPaso(world, (r) => {
				r.soloCuando = directorio;
			});
		}
	},
	{
		pattern: /^(\w+)'s gate also has the step "([^"]+)", which runs once per changed file under "([^"]+)"$/,
		run(world, rol, nombre, directorio) {
			cambiarPaso(world, (r) => r.extras.push({ rol, nombre, porArchivo: true, dir: directorio }));
		}
	},
	{
		pattern: /^(\w+)'s gate also has the step "([^"]+)", which only runs when "([^"]+)" changes$/,
		run(world, rol, nombre, directorio) {
			cambiarPaso(world, (r) => r.extras.push({ rol, nombre, porArchivo: false, dir: directorio }));
		}
	},
	{
		pattern: /^the gate step "([^"]+)" fails$/,
		run(world, nombre) {
			cambiarPaso(world, (r) => r.fallan.add(nombre));
		}
	},
	{
		pattern: /^the gate step "([^"]+)" takes longer than the hook gives the gate$/,
		run(world, nombre) {
			cambiarPaso(world, (r) => {
				r.lentos.add(nombre);
				r.gateMinutes = MINUTOS_DE_GATE_CORTO;
			});
		}
	},
	{
		pattern: /^the gate step "([^"]+)" passes again$/,
		run(world, nombre) {
			cambiarPaso(world, (r) => {
				r.fallan.delete(nombre);
				r.lentos.delete(nombre);
				if (r.lentos.size === 0) r.gateMinutes = undefined;
			});
		}
	},
	{
		pattern: /^(\w+) has been working on the package for 30 min$/,
		run(world, rol) {
			writeFileSync(transcriptDe(world, rol), entrada(Date.now() - MINUTOS_DE_TRABAJO * MINUTO_MS));
		}
	},
	{
		pattern: /^(\w+) commits a change to "([^"]+)"$/,
		run(world, rol, ruta) {
			commitear(world, rol, ruta, true);
		}
	},
	{
		pattern: /^(\w+) commits a change to "([^"]+)" without the Co-Authored-By trailer$/,
		run(world, rol, ruta) {
			commitear(world, rol, ruta, false);
		}
	},
	{
		pattern: /^(\w+) leaves an uncommitted change to "([^"]+)"$/,
		run(world, rol, ruta) {
			escribirArchivo(world, checkoutDe(world, rol), ruta);
		}
	},
	{
		pattern: /^(\w+) stops and the hook sends the gate failure back$/,
		run(world, rol) {
			const r = correrHook(world, rol);
			exigirParada(world, rol, 2, r);
			if (!r.stderr.includes(`GATE ${rol}: FALLA`)) throw new Error(`el hook no devolvió la falla del gate:\n${r.stderr}`);
		}
	},
	{
		pattern: /^(\w+) stops and the hook lets it stop$/,
		run(world, rol) {
			exigirParada(world, rol, 0, correrHook(world, rol));
			const ultima = progreso(world, rol).at(-1) ?? '';
			if (!ultima.endsWith('gate OK, permitiendo cierre del rol')) throw new Error(`el hook no dejó parar por el gate verde; última línea: ${ultima}`);
		}
	},
	{
		pattern: /^(\w+) stops and the hook lets it stop because the gate ran out of time$/,
		run(world, rol) {
			exigirParada(world, rol, 0, correrHook(world, rol));
			const ultima = progreso(world, rol).at(-1) ?? '';
			if (!ultima.includes('el gate no terminó en')) throw new Error(`el hook no dejó parar por falta de tiempo; última línea: ${ultima}`);
		}
	},
	{
		pattern: /^(\w+) stops, the hook waits for the other role's gate to release the lock, and then lets \1 stop$/,
		run(world, rol) {
			const dueno = registroDe(world).dueno;
			if (dueno === undefined) throw new Error('ningún gate de otro rol tiene el bloqueo');
			exigirParada(world, rol, 0, correrHook(world, rol, { pid: dueno, segundos: 2 }));
			const lineas = progreso(world, rol);
			if (!lineas.some((l) => l.includes('esperando a otro gate'))) throw new Error(`el hook no esperó al otro gate:\n${lineas.join('\n')}`);
			if (!(lineas.at(-1) ?? '').endsWith('gate OK, permitiendo cierre del rol')) throw new Error(`el hook no dejó parar por el gate verde:\n${lineas.join('\n')}`);
		}
	},
	{
		pattern: /^(\w+) stops with STATUS: QUESTION$/,
		run(world, rol) {
			escribirReporte(world, rol, 'QUESTION');
			exigirParada(world, rol, 0, correrHook(world, rol));
			if (!progreso(world, rol).at(-1)?.includes('el rol reportó STATUS: QUESTION')) throw new Error('el hook no registró la pregunta del rol');
		}
	},
	{
		pattern: /^(\w+) resumes$/,
		run(world, rol) {
			rmSync(join(checkoutDe(world, rol), 'tmp', `reporte-${rol}.txt`), { force: true });
			// The first entry after the stop starts the next working interval: wait out the stop's own millisecond.
			const desde = Date.now();
			while (Date.now() <= desde + 1);
			appendFileSync(transcriptDe(world, rol), entrada(Date.now()));
		}
	},
	{
		pattern: /^([\w-]+) runs "bdd-pipeline ([^"]+)" and it exits with code (\d+)$/,
		run(world, rol, comando, codigo) {
			correrEnCheckout(world, checkoutDe(world, rol), comando, codigo);
		}
	},
	{
		pattern: /^the orchestrator runs "bdd-pipeline ([^"]+)" and it exits with code (\d+)$/,
		run(world, comando, codigo) {
			correrEnCheckout(world, compartido(world), comando, codigo);
		}
	},
	{
		pattern: /^(\w+) deletes "([^"]+)" in its checkout$/,
		run(world, rol, ruta) {
			rmSync(join(checkoutDe(world, rol), ruta));
		}
	},
	{
		pattern: /^another role's gate holds the gate lock of (\w+)'s checkout$/,
		run(world, rol) {
			// A live process that is nobody's child once the shell ends, so it never lingers as a zombie the hook would take for a live gate.
			const r = spawnSync('bash', ['-c', `sleep ${SEGUNDOS_DEL_BLOQUEO} </dev/null >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' });
			const pid = Number(r.stdout.trim());
			registrarCierre(() => {
				try {
					process.kill(pid);
				} catch {
					// Already gone.
				}
			});
			const tmp = join(checkoutDe(world, rol), 'tmp');
			mkdirSync(tmp, { recursive: true });
			writeFileSync(join(tmp, 'gate.lock'), JSON.stringify({ pid, role: 'acceptance', since: Date.now() }));
			registroDe(world).dueno = pid;
		}
	},
	{
		pattern: /^(\w+) and (\w+) run in parallel, each in its own worktree$/,
		run(world, uno, otro) {
			const registro = registroDe(world);
			registro.paralelo = [[uno, otro]];
			// A feature already in the worktree: each branch starts from its HEAD with the package pointer and base, as next's prompt says.
			const propio = registro.superficies.size === 0 && existsSync(join(compartido(world), 'tmp', 'paquete-actual'));
			if (propio) {
				for (const rol of [uno, otro]) {
					const directorio = `${compartido(world)}-${rol}`;
					registrarTemporal(directorio);
					git(compartido(world), 'worktree', 'add', '-q', '-b', `wt/pipeline-${rol}`, directorio, 'HEAD');
					mkdirSync(join(directorio, 'tmp'), { recursive: true });
					for (const archivo of ['paquete-actual', 'base-de-feature']) copyFileSync(join(compartido(world), 'tmp', archivo), join(directorio, 'tmp', archivo));
				}
				escribirConfig(world);
				return;
			}
			for (const rol of [uno, otro]) {
				const directorio = `${compartido(world)}-${rol}`;
				registrarTemporal(directorio);
				git(compartido(world), 'worktree', 'add', '-q', directorio, '-b', `wt/pipeline-${rol}`);
			}
			escribirConfig(world);
			escribirPaquete(world);
		}
	},
	{
		pattern: /^the gate steps line names exactly the steps "([^"]+)"$/,
		run(world, nombres) {
			if (!world.last) throw new Error('no corrió ningún comando');
			const prefijo = '  pasos del gate, media por corrida: ';
			const lineas = `${world.last.stdout}${world.last.stderr}`.split('\n').filter((l) => l.startsWith(prefijo));
			if (lineas.length !== 1) throw new Error(`esperaba una línea de pasos del gate y hay ${lineas.length}:\n${world.last.stdout}`);
			const reales = lineas[0]
				.slice(prefijo.length)
				.replace(/ en \d+ corridas$/, '')
				.split(', ')
				.map((paso) => paso.replace(/ \d+ min$/, ''))
				.sort();
			const esperados = nombres.split(',').map((n) => n.trim()).sort();
			if (JSON.stringify(reales) !== JSON.stringify(esperados)) throw new Error(`los pasos son ${reales.join(', ')}, esperaba ${esperados.join(', ')}`);
		}
	}
];
