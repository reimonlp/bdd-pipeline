// bdd-pipeline mutate <archivo> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>]
// Lightweight, zero-dependency token-level mutation engine inspired by Uncle Bob's mutate.py.
// Generates atomic defect mutants, executes tests, and verifies test assertions bite.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, tmpdir } from 'node:os';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { CODIGO_OCUPADO, CODIGO_SIN_TIEMPO, estaVivo, leerMutacion, plazo, registrarMutacion, restaurarMutacionHuerfana, sinTiempo } from './bloqueo.ts';
import { cargarConfig, encontrarConfig } from './config.ts';
import { commitBaseDeLaFeature, usar } from './gate.ts';

/** The signals of a killed process group: the run stops and restores the file instead of leaving a mutant in the source. */
const INTERRUPCIONES = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

export interface Mutante {
	linea: number; // 1-based
	col: number; // 0-based
	original: string;
	reemplazo: string;
	etiqueta: string;
}

const OP_REEMPLAZOS: [RegExp, string, string][] = [
	[/(?<![<>=!])<=(?![=])/g, '<', 'comparación'],
	[/(?<![<>=!])>=(?![=])/g, '>', 'comparación'],
	[/(?<![<>=!])<(?![=])/g, '<=', 'comparación'],
	[/(?<![<>=!])>(?![=])/g, '>=', 'comparación'],
	[/===/g, '!==', 'igualdad estricta'],
	[/!==/g, '===', 'desigualdad estricta'],
	[/(?<![<>=!])==(?![=])/g, '!=', 'igualdad'],
	[/(?<![<>=!])!=(?![=])/g, '==', 'desigualdad'],
	[/(?<![<>=!+-])\+(?![+=])/g, '-', 'aritmética'],
	[/(?<![<>=!+-])-(?![-=])/g, '+', 'aritmética'],
	[/(?<![<>=!*])\*(?![*=])/g, '/', 'aritmética'],
	[/(?<![<>=!/])\/(?![/=])/g, '*', 'aritmética'],
	[/\btrue\b/g, 'false', 'booleano'],
	[/\bfalse\b/g, 'true', 'booleano'],
	[/&&/g, '||', 'lógico'],
	[/\|\|/g, '&&', 'lógico']
];

/** Characters after which a `/` opens a regex literal instead of dividing. */
const ANTES_DE_REGEX = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const PALABRAS_ANTES_DE_REGEX = /\b(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * Which characters of the source are code: string, template and regex literals and comments are not, so their
 * contents are never mutated. The `${…}` holes of a template are code again.
 */
export function mascaraDeCodigo(codigo: string): boolean[] {
	const esCodigo = new Array<boolean>(codigo.length).fill(true);
	// Each open template remembers the brace depth of its current `${` hole.
	const plantillas: number[] = [];
	let llaves = 0;
	let anterior = '';
	const literal = (desde: number, hasta: number) => esCodigo.fill(false, desde, Math.min(hasta, codigo.length));
	let i = 0;
	const cerrarCadena = (cierre: string) => {
		let j = i + 1;
		while (j < codigo.length && codigo[j] !== cierre && codigo[j] !== '\n') j += codigo[j] === '\\' ? 2 : 1;
		return j + 1;
	};
	// The text of a template from `desde` to its end or to its next `${` hole.
	const recorrerPlantilla = (desde: number) => {
		let j = desde;
		while (j < codigo.length && codigo[j] !== '`' && !(codigo[j] === '$' && codigo[j + 1] === '{')) j += codigo[j] === '\\' ? 2 : 1;
		if (codigo[j] === '`') {
			literal(desde, j + 1);
			return j + 1;
		}
		literal(desde, j + 2);
		plantillas.push(llaves);
		return j + 2;
	};
	while (i < codigo.length) {
		const c = codigo[i];
		if (c === '/' && codigo[i + 1] === '/') {
			const fin = codigo.indexOf('\n', i);
			literal(i, fin === -1 ? codigo.length : fin);
			i = fin === -1 ? codigo.length : fin;
		} else if (c === '/' && codigo[i + 1] === '*') {
			const fin = codigo.indexOf('*/', i + 2);
			const hasta = fin === -1 ? codigo.length : fin + 2;
			literal(i, hasta);
			i = hasta;
		} else if (c === "'" || c === '"') {
			const hasta = cerrarCadena(c);
			literal(i, hasta);
			i = hasta;
			anterior = c;
		} else if (c === '`') {
			literal(i, i + 1);
			i = recorrerPlantilla(i + 1);
			anterior = '`';
		} else if (c === '/' && (anterior === '' || ANTES_DE_REGEX.has(anterior) || PALABRAS_ANTES_DE_REGEX.test(codigo.slice(0, i).trimEnd()))) {
			let j = i + 1;
			let clase = false;
			while (j < codigo.length && codigo[j] !== '\n' && (clase || codigo[j] !== '/')) {
				if (codigo[j] === '\\') j++;
				else if (codigo[j] === '[') clase = true;
				else if (codigo[j] === ']') clase = false;
				j++;
			}
			j++;
			while (j < codigo.length && /[a-z]/i.test(codigo[j])) j++;
			literal(i, j);
			i = j;
			anterior = '/re';
		} else if (c === '}' && plantillas.length > 0 && plantillas[plantillas.length - 1] === llaves) {
			plantillas.pop();
			literal(i, i + 1);
			i = recorrerPlantilla(i + 1);
			anterior = '`';
		} else {
			if (c === '{') llaves++;
			else if (c === '}') llaves--;
			if (!/\s/.test(c)) anterior = c;
			i++;
		}
	}
	return esCodigo;
}

export function generarMutantes(codigo: string): Mutante[] {
	const mutantes: Mutante[] = [];
	const lineas = codigo.split('\n');
	const esCodigo = mascaraDeCodigo(codigo);
	let inicio = 0;

	for (let i = 0; i < lineas.length; i++, inicio += lineas[i - 1].length + 1) {
		const numLinea = i + 1;
		const linea = lineas[i];

		// Shell and Python comments: the lexer reads JavaScript only.
		if (linea.trim().startsWith('#')) continue;

		// 1. Operadores y booleanos, only where the lexer sees code
		for (const [regex, reemplazo, etiqueta] of OP_REEMPLAZOS) {
			regex.lastIndex = 0;
			let match: RegExpExecArray | null;
			while ((match = regex.exec(linea)) !== null) {
				const pos = match.index;
				if (!esCodigo[inicio + pos]) continue;

				mutantes.push({
					linea: numLinea,
					col: pos,
					original: match[0],
					reemplazo,
					etiqueta
				});
			}
		}

		// 2. Mutación de return: `return <expr>` -> `return undefined` (si no es ya void)
		const col = linea.indexOf('return ');
		if (col !== -1 && esCodigo[inicio + col] && /^\s*return\s+[^;]+;?$/.test(linea) && !/^\s*return\s+(undefined|null|None|false|true);?$/.test(linea)) {
			mutantes.push({
				linea: numLinea,
				col,
				original: linea.trim(),
				reemplazo: 'return undefined;',
				etiqueta: 'retorno'
			});
		}
	}

	return mutantes;
}

/** The lines of the file added or changed since `ref`, from the hunks of `git diff -U0`. */
function lineasCambiadas(archivo: string, ref: string, cwd: string): { lineas: Set<number> } | { error: string } {
	const r = spawnSync('git', ['diff', '-U0', '--no-color', ref, '--', archivo], { cwd, encoding: 'utf8' });
	if (r.status !== 0) return { error: (r.stderr || r.stdout || `git terminó con ${r.status}`).trim() };
	const lineas = new Set<number>();
	for (const [, inicio, cantidad] of r.stdout.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
		for (let n = Number(inicio); n < Number(inicio) + Number(cantidad ?? 1); n++) lineas.add(n);
	}
	return { lineas };
}

/** Each known runner, the words that invoke it, its stop-at-the-first-failure flag and how that flag may already be written. */
const CORTES: { runner: RegExp; flag: string; yaEsta: RegExp }[] = [
	{ runner: /\bvitest(?:\s+run)?\b/, flag: '--bail 1', yaEsta: /(^|\s)--bail\b/ },
	{ runner: /\bjest\b/, flag: '--bail', yaEsta: /(^|\s)--bail\b/ },
	{ runner: /\bmocha\b/, flag: '--bail', yaEsta: /(^|\s)(--bail|-b)\b/ },
	{ runner: /\bpytest\b/, flag: '-x', yaEsta: /(^|\s)(-x|--exitfirst|--maxfail)\b/ },
	{ runner: /\b(?:flutter|dart)\s+test\b/, flag: '--fail-fast', yaEsta: /(^|\s)--fail-fast\b/ },
	{ runner: /\bgo\s+test\b/, flag: '-failfast', yaEsta: /(^|\s)-failfast\b/ }
];

/**
 * The test command with each known runner told to stop at its first failing test: a mutant only needs the suite to
 * fail, so the rest of the run is wasted. The flag goes right after the runner's words (go reads flags before its
 * packages). A command that names no known runner (a script such as `npm test`) stays as written.
 */
export function conCorteAlPrimerFallo(comando: string): { comando: string; reconocido: boolean } {
	let reconocido = false;
	const partes = comando.split(/(\s*(?:&&|\|\||;|\|)\s*)/).map((parte) => {
		const corte = CORTES.find(({ runner }) => runner.test(parte));
		if (!corte) return parte;
		reconocido = true;
		if (corte.yaEsta.test(parte)) return parte;
		const encontrado = corte.runner.exec(parte)!;
		const fin = encontrado.index + encontrado[0].length;
		return `${parte.slice(0, fin)} ${corte.flag}${parte.slice(fin)}`;
	});
	return { comando: partes.join(''), reconocido };
}

export function aplicarMutante(codigo: string, mutante: Mutante): string {
	const lineas = codigo.split('\n');
	const idx = mutante.linea - 1;
	const linea = lineas[idx];

	if (mutante.etiqueta === 'retorno') {
		const indent = linea.match(/^\s*/)?.[0] || '';
		lineas[idx] = `${indent}${mutante.reemplazo}`;
	} else {
		lineas[idx] = linea.slice(0, mutante.col) + mutante.reemplazo + linea.slice(mutante.col + mutante.original.length);
	}

	return lineas.join('\n');
}

/** Where each line's top-level block starts: a line at column 0 that is not a closing bracket opens one, and it runs to the next. */
function iniciosDeBloque(lineas: string[]): number[] {
	let inicio = 0;
	return lineas.map((linea, i) => {
		if (/^[^\s)\]}]/.test(linea)) inicio = i;
		return inicio;
	});
}

/**
 * A killed mutant's fingerprint: its top-level block (the function around it) and its place there, the mutation and the
 * test command. Lines added elsewhere in the file move it without changing it; any edit to its block does.
 */
function huellasDeMutantes(codigo: string, archivo: string, comando: string): (m: Mutante) => string {
	const lineas = codigo.split('\n');
	const inicios = iniciosDeBloque(lineas);
	return (m) => {
		const inicio = inicios[m.linea - 1];
		let fin = m.linea;
		while (fin < lineas.length && inicios[fin] === inicio) fin++;
		const bloque = lineas.slice(inicio, fin).join('\n');
		return createHash('sha256')
			.update(JSON.stringify([archivo, comando, bloque, m.linea - 1 - inicio, m.col, m.original, m.reemplazo, m.etiqueta]))
			.digest('hex');
	};
}

function leerMuertos(ruta: string): Set<string> {
	try {
		return new Set(JSON.parse(readFileSync(ruta, 'utf8')) as string[]);
	} catch {
		return new Set();
	}
}

/**
 * `n` copies of the project in the system's temp dir, for workers that run mutants side by side: what git sees in the
 * working tree (tracked and untracked files, not the ignored ones), plus a link to each top-level ignored entry
 * (node_modules, a virtualenv) except the pipeline's tmp dir. Outside the project, so its own suite never finds them.
 */
function copiasDelProyecto(raiz: string, n: number, excluida: string | undefined): { dirs: string[]; borrar: () => void } {
	const git = (...args: string[]) => spawnSync('git', args, { cwd: raiz, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\0').filter(Boolean);
	const archivos = git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
	const ignoradas = [...new Set(git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory').map((r) => r.split('/')[0]))].filter(
		(r) => resolve(raiz, r) !== excluida
	);
	const base = mkdtempSync(join(tmpdir(), 'bdd-pipeline-mutate-'));
	const dirs = Array.from({ length: n }, (_, i) => join(base, String(i + 1)));
	for (const dir of dirs) {
		for (const archivo of archivos) {
			if (!existsSync(join(raiz, archivo))) continue;
			mkdirSync(dirname(join(dir, archivo)), { recursive: true });
			copyFileSync(join(raiz, archivo), join(dir, archivo));
		}
		mkdirSync(dir, { recursive: true });
		for (const ignorada of ignoradas) if (!existsSync(join(dir, ignorada))) symlinkSync(join(raiz, ignorada), join(dir, ignorada));
	}
	return { dirs, borrar: () => rmSync(base, { recursive: true, force: true }) };
}

interface Corrida {
	status: number | null;
	senal?: (typeof INTERRUPCIONES)[number];
	salida: string;
}

export async function main(args: string[]): Promise<number> {
	const cwd = process.cwd();
	let archivoRel: string | undefined;
	let maxMutantes: number | undefined;
	let testCmdOverride: string | undefined;
	let desde: string | undefined;
	let fresca = false;
	let workers = 1;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--fresh') {
			fresca = true;
		} else if (arg === '--workers') {
			const valor = args[++i] ?? '';
			if (!/^\d+$/.test(valor) || Number(valor) < 1) {
				console.error(`bdd-pipeline mutate: --workers espera un entero positivo, no «${valor}»`);
				return 1;
			}
			workers = Number(valor);
		} else if (arg === '--max' && i + 1 < args.length) {
			maxMutantes = Number.parseInt(args[++i], 10);
		} else if (arg === '--since' && i + 1 < args.length) {
			desde = args[++i];
		} else if (arg === '--test-command' && i + 1 < args.length) {
			testCmdOverride = args[++i];
		} else if (!arg.startsWith('--')) {
			archivoRel = arg;
		}
	}

	if (!archivoRel) {
		console.error('uso: bdd-pipeline mutate <archivo> [--max <n>] [--since <ref>] [--test-command <cmd>] [--fresh] [--workers <n>]');
		return 1;
	}

	const rutaAbs = isAbsolute(archivoRel) ? archivoRel : resolve(cwd, archivoRel);
	if (!existsSync(rutaAbs)) {
		console.error(`bdd-pipeline mutate: el archivo ${archivoRel} no existe`);
		return 1;
	}

	const raiz = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
	if (workers > 1 && raiz.status !== 0) {
		console.error('bdd-pipeline mutate: --workers necesita un repo git para copiar el proyecto');
		return 1;
	}

	let config: ReturnType<typeof cargarConfig> | undefined;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch {
		config = undefined;
	}
	const comandoEscrito = testCmdOverride || config?.gate.vars?.testCommand || 'npm test';
	const { comando: testCommand, reconocido } = conCorteAlPrimerFallo(comandoEscrito);
	// One line per mutant for the orchestrator's Monitor (bdd-pipeline follow), only where the pipeline keeps its tmp dir.
	const progreso = config ? join(cwd, config.paths.tmp, 'progreso.log') : undefined;
	const anotar = (mensaje: string) => {
		if (progreso && existsSync(dirname(progreso))) appendFileSync(progreso, `${new Date().toTimeString().slice(0, 5)} mutate ${archivoRel}: ${mensaje}\n`);
	};

	// The pipeline's tmp dir records the run, so a killed run's mutant does not become the next run's original.
	const tmp = progreso && existsSync(dirname(progreso)) ? dirname(progreso) : undefined;
	if (tmp) {
		const previa = leerMutacion(tmp);
		if (previa && estaVivo(previa.pid)) {
			console.error(`bdd-pipeline mutate: otra corrida (pid ${previa.pid}) está mutando ${previa.archivo}; esperá a que termine`);
			return CODIGO_OCUPADO;
		}
		const restaurada = restaurarMutacionHuerfana(tmp);
		if (restaurada) console.log(`bdd-pipeline mutate: restauré ${relative(cwd, restaurada.archivo)}, que quedó mutado por una corrida anterior (pid ${restaurada.pid})`);
	}

	const original = readFileSync(rutaAbs, 'utf8');
	let candidatos = generarMutantes(original);
	// In a pipeline project the gate measures what the feature changed: without --since, so does a manual run.
	if (desde === undefined && config) {
		usar(config);
		desde = commitBaseDeLaFeature();
		if (desde) console.log(`Líneas cambiadas desde ${desde.slice(0, 7)} (base de la feature)`);
	}
	if (desde !== undefined) {
		const cambios = lineasCambiadas(rutaAbs, desde, cwd);
		if ('error' in cambios) {
			console.error(`bdd-pipeline mutate: no pude leer los cambios de ${archivoRel} desde ${desde}: ${cambios.error}`);
			return 1;
		}
		candidatos = candidatos.filter((m) => cambios.lineas.has(m.linea));
		if (candidatos.length === 0) {
			console.log(`\nbdd-pipeline mutate: no hay sitios de mutación en las líneas de ${archivoRel} cambiadas desde ${desde}.\n`);
			return 0;
		}
	}
	if (maxMutantes !== undefined && maxMutantes > 0) {
		candidatos = candidatos.slice(0, maxMutantes);
	}

	if (candidatos.length === 0) {
		console.log(`\nbdd-pipeline mutate: no se encontraron sitios de mutación en ${archivoRel}.\n`);
		return 0;
	}

	// The kills of earlier runs, kept in the pipeline's tmp dir: a killed mutant whose block and test command are unchanged is not run again.
	const muertosRuta = tmp ? join(tmp, 'mutantes-muertos.json') : undefined;
	const muertosAntes = muertosRuta ? leerMuertos(muertosRuta) : new Set<string>();
	const huella = huellasDeMutantes(original, relative(cwd, rutaAbs), testCommand);
	const reusados = fresca ? [] : candidatos.filter((m) => muertosAntes.has(huella(m)));
	const total = candidatos.length;
	candidatos = candidatos.filter((m) => !reusados.includes(m));

	console.log(`\n--- Mutación Nativa bdd-pipeline (${archivoRel}) ---`);
	console.log(`Sitios identificados: ${total}`);
	if (reusados.length > 0) console.log(`Ya muertos en una corrida anterior: ${reusados.length} (no se repiten)`);
	console.log(`Comando de test: ${testCommand}\n`);
	if (!reconocido) console.log(`bdd-pipeline mutate: no sé cortar en el primer fallo con «${comandoEscrito}»: cada mutante corre la suite entera\n`);

	let muertos = reusados.length;
	const sobrevivientes: { indice: number; mutante: Mutante }[] = [];
	let corte: { codigo: number; motivo: string } | undefined;
	const limite = plazo();
	// Without a handler Node dies on the signal before `finally` restores the file; with one, the dying test command ends the loop.
	const ignorar = () => {};
	for (const senal of INTERRUPCIONES) process.on(senal, ignorar);

	const correrSuite = (dir: string) =>
		new Promise<Corrida>((resolver) => {
			const hijo = spawn('bash', ['-c', testCommand], { cwd: dir });
			let salida = '';
			hijo.stdout.on('data', (d) => (salida += d));
			hijo.stderr.on('data', (d) => (salida += d));
			hijo.on('close', (status, signal) => resolver({ status, senal: INTERRUPCIONES.find((s) => s === signal), salida }));
		});
	const interrumpido = (senal: string) => ({ codigo: 128 + constants.signals[senal as (typeof INTERRUPCIONES)[number]], motivo: `interrumpido por ${senal}` });

	const liberarRegistro = tmp ? registrarMutacion(tmp, rutaAbs, original) : () => {};
	let copias: { dirs: string[]; borrar: () => void } | undefined;
	try {
		// A suite that already fails would kill every mutant and report a perfect score: measure only from green.
		// With every mutant already killed there is nothing to measure, so the suite does not run either.
		const base = sinTiempo(limite) || candidatos.length === 0 ? undefined : await correrSuite(cwd);
		if (base?.senal) corte = interrumpido(base.senal);
		else if (base && base.status !== 0) {
			console.error(`bdd-pipeline mutate: la suite falla sin mutantes (exit ${base.status}): no hay nada que medir`);
			console.error(base.salida.trimEnd().split('\n').slice(-20).join('\n'));
			return 1;
		}

		// One worker mutates the file in place; more run each in its own copy, where the same paths are relative to its root.
		const lugares = [{ cwd, archivo: rutaAbs }];
		if (workers > 1 && !corte && !sinTiempo(limite) && candidatos.length > 1) {
			const top = raiz.stdout.trim();
			copias = copiasDelProyecto(top, Math.min(workers, candidatos.length), tmp ? resolve(tmp) : undefined);
			lugares.splice(0, 1, ...copias.dirs.map((dir) => ({ cwd: join(dir, relative(top, cwd)), archivo: join(dir, relative(top, rutaAbs)) })));
		}
		let siguiente = 0;
		let hechos = 0;
		const trabajar = async (lugar: { cwd: string; archivo: string }) => {
			while (!corte && siguiente < candidatos.length) {
				if (sinTiempo(limite)) {
					corte ??= { codigo: CODIGO_SIN_TIEMPO, motivo: `sin tiempo (BDD_PIPELINE_DEADLINE) tras ${hechos} de ${candidatos.length} mutantes` };
					return;
				}
				const indice = siguiente++;
				const mutante = candidatos[indice];
				writeFileSync(lugar.archivo, aplicarMutante(original, mutante));
				const r = await correrSuite(lugar.cwd);
				writeFileSync(lugar.archivo, original);
				if (r.senal) {
					corte ??= interrumpido(r.senal);
					return;
				}
				hechos++;
				if (r.status !== 0) {
					muertos++;
					process.stdout.write('.');
					if (muertosRuta) {
						muertosAntes.add(huella(mutante));
						writeFileSync(muertosRuta, JSON.stringify([...muertosAntes]));
					}
				} else {
					sobrevivientes.push({ indice, mutante });
					process.stdout.write('S');
				}
				anotar(`${reusados.length + hechos}/${total} mutantes (${muertos} muertos, ${sobrevivientes.length} vivos)`);
			}
		};
		await Promise.all(lugares.map(trabajar));
		console.log('\n');
	} finally {
		// Restauración GARANTIZADA del archivo original
		writeFileSync(rutaAbs, original);
		copias?.borrar();
		liberarRegistro();
		for (const senal of INTERRUPCIONES) process.off(senal, ignorar);
	}
	if (corte) {
		console.error(`bdd-pipeline mutate: ${corte.motivo}; restauré ${archivoRel}`);
		return corte.codigo;
	}
	sobrevivientes.sort((a, b) => a.indice - b.indice);

	const score = Math.round((muertos / total) * 100);

	console.log('--------------------------------------------------');
	console.log(`Total mutantes:    ${total}`);
	console.log(`Muertos (killed):  ${muertos}`);
	console.log(`Vivos (survived):  ${sobrevivientes.length}`);
	console.log(`Score de mutación: ${score}%\n`);

	if (sobrevivientes.length > 0) {
		console.log('Mutantes SOBREVIVIENTES (huecos en los tests):');
		for (const { mutante } of sobrevivientes) {
			console.log(`  ✗ ${archivoRel}:${mutante.linea}  ${mutante.etiqueta} ('${mutante.original}' -> '${mutante.reemplazo}')`);
		}
		console.log('\nResultado: MUTACIÓN FALLA — cubrí los mutantes sobrevivientes con tests.\n');
		return 1;
	}

	console.log('Resultado: MUTACIÓN OK — 100% de los mutantes fueron aniquilados.\n');
	return 0;
}
