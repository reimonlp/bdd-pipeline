// bdd-pipeline mutate <archivo> [--max <n>] [--test-command <cmd>]
// Lightweight, zero-dependency token-level mutation engine inspired by Uncle Bob's mutate.py.
// Generates atomic defect mutants, executes tests, and verifies test assertions bite.
import { spawnSync } from 'node:child_process';
import { constants } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { CODIGO_SIN_TIEMPO, plazo, sinTiempo } from './bloqueo.ts';
import { cargarConfig, encontrarConfig } from './config.ts';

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

export function generarMutantes(codigo: string): Mutante[] {
	const mutantes: Mutante[] = [];
	const lineas = codigo.split('\n');

	for (let i = 0; i < lineas.length; i++) {
		const numLinea = i + 1;
		const linea = lineas[i];
		const trimmed = linea.trim();

		// Ignorar comentarios
		if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
			continue;
		}

		// 1. Operadores y booleanos
		for (const [regex, reemplazo, etiqueta] of OP_REEMPLAZOS) {
			regex.lastIndex = 0;
			let match: RegExpExecArray | null;
			while ((match = regex.exec(linea)) !== null) {
				// Evitar mutar dentro de strings simples si están entre comillas
				const pos = match.index;
				const antes = linea.slice(0, pos);
				const comillasSimples = (antes.match(/'/g) || []).length % 2 === 1;
				const comillasDobles = (antes.match(/"/g) || []).length % 2 === 1;
				if (comillasSimples || comillasDobles) continue;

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
		if (/^\s*return\s+[^;]+;?$/.test(linea) && !/^\s*return\s+(undefined|null|None|false|true);?$/.test(linea)) {
			const col = linea.indexOf('return ');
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

export function main(args: string[]): number {
	const cwd = process.cwd();
	let archivoRel: string | undefined;
	let maxMutantes: number | undefined;
	let testCmdOverride: string | undefined;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--max' && i + 1 < args.length) {
			maxMutantes = Number.parseInt(args[++i], 10);
		} else if (arg === '--test-command' && i + 1 < args.length) {
			testCmdOverride = args[++i];
		} else if (!arg.startsWith('--')) {
			archivoRel = arg;
		}
	}

	if (!archivoRel) {
		console.error('uso: bdd-pipeline mutate <archivo> [--max <n>] [--test-command <cmd>]');
		return 1;
	}

	const rutaAbs = isAbsolute(archivoRel) ? archivoRel : resolve(cwd, archivoRel);
	if (!existsSync(rutaAbs)) {
		console.error(`bdd-pipeline mutate: el archivo ${archivoRel} no existe`);
		return 1;
	}

	let testCommand = testCmdOverride;
	if (!testCommand) {
		try {
			const config = cargarConfig(encontrarConfig(cwd));
			testCommand = config.gate.vars?.testCommand || 'npm test';
		} catch {
			testCommand = 'npm test';
		}
	}

	const original = readFileSync(rutaAbs, 'utf8');
	let candidatos = generarMutantes(original);
	if (maxMutantes !== undefined && maxMutantes > 0) {
		candidatos = candidatos.slice(0, maxMutantes);
	}

	if (candidatos.length === 0) {
		console.log(`\nbdd-pipeline mutate: no se encontraron sitios de mutación en ${archivoRel}.\n`);
		return 0;
	}

	console.log(`\n--- Mutación Nativa bdd-pipeline (${archivoRel}) ---`);
	console.log(`Sitios identificados: ${candidatos.length}`);
	console.log(`Comando de test: ${testCommand}\n`);

	let muertos = 0;
	let sobrevivientes: { mutante: Mutante; salida: string }[] = [];
	let corte: { codigo: number; motivo: string } | undefined;
	const limite = plazo();
	// Without a handler Node dies on the signal before `finally` restores the file; with one, the dying test command ends the loop.
	const ignorar = () => {};
	for (const senal of INTERRUPCIONES) process.on(senal, ignorar);

	try {
		for (let i = 0; i < candidatos.length; i++) {
			if (sinTiempo(limite)) {
				corte = { codigo: CODIGO_SIN_TIEMPO, motivo: `sin tiempo (BDD_PIPELINE_DEADLINE) tras ${i} de ${candidatos.length} mutantes` };
				break;
			}
			const mutante = candidatos[i];
			const mutado = aplicarMutante(original, mutante);
			writeFileSync(rutaAbs, mutado);

			// Correr test suite
			const r = spawnSync('bash', ['-c', testCommand], { cwd, encoding: 'utf8' });
			const senal = INTERRUPCIONES.find((s) => s === r.signal);
			if (senal) {
				corte = { codigo: 128 + constants.signals[senal], motivo: `interrumpido por ${senal}` };
				break;
			}
			const killed = r.status !== 0;

			if (killed) {
				muertos++;
				process.stdout.write('.');
			} else {
				sobrevivientes.push({ mutante, salida: (r.stdout || r.stderr || '').slice(0, 300) });
				process.stdout.write('S');
			}
		}
		console.log('\n');
	} finally {
		// Restauración GARANTIZADA del archivo original
		writeFileSync(rutaAbs, original);
		for (const senal of INTERRUPCIONES) process.off(senal, ignorar);
	}
	if (corte) {
		console.error(`bdd-pipeline mutate: ${corte.motivo}; restauré ${archivoRel}`);
		return corte.codigo;
	}

	const total = candidatos.length;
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
