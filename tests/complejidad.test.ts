// A cap on the cyclomatic complexity of src/, so that no function grows again as the main of `mutate` did (238).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { directorioTemporal } from './apoyo.ts';

/** What the pipeline asks of the projects it runs: a CRAP of 10, which is the complexity of a function with every line covered. */
const TOPE = 10;

/**
 * The functions that were above the cap when it was set, as `module function`, each with a cap of its own: what it had. A
 * new one is split instead of added here. When you make one of these simpler, lower its number, or take it out at 10 or
 * less: the test does not ask for it, since failing for a lower complexity would count as a kill in `mutate`.
 */
const EXCEPCIONES: Record<string, number> = {
	'gate correrGate': 65,
	'follow main': 64,
	'doctor main': 61,
	'mutate enmascararTiposTs': 45,
	'mutate mascaraDeCodigo': 44,
	'status datosDeStatus': 40,
	'next calcularNext': 39,
	'doctor-smoke correrHumo': 37,
	'acceptance-mutate main': 33,
	'init main': 31,
	'audit main': 27,
	'status etas': 26,
	'gate pasosDe': 23,
	'abort main': 21,
	'config cargarConfig': 21,
	'mutate-vitest-worker correr': 21,
	'gate gruposDePasos': 20,
	'mutate generarMutantes': 18,
	'config validarWhen': 17,
	'eta inicioDelTranscript': 17,
	'salto evaluarSalto': 17,
	'copias llenarCopias': 16,
	'hook registrarParada': 16,
	'merge main': 16,
	'acceptance-mutate empaquetarSiCambio': 15,
	'acceptance.runtime crearRuntime': 15,
	'config validarSkippable': 15,
	'eta avanceDelRol': 15,
	'skip main': 14,
	'start main': 14,
	'acceptance.build main': 13,
	'config validarParalelos': 13,
	'eta muestrasPorRol': 13,
	'hook atenderParada': 13,
	'mcp responder': 13,
	'mutate mascaraDePython': 13,
	'next estimacion': 13,
	'next textoDeNext': 13,
	'abort limpiarTemporales': 12,
	'eta muestrasDeCommits': 12,
	'gate resolverBaseSha': 12,
	'install conectarHook': 12,
	'mutate parsearOpcionesVitest': 12,
	'eta corridas': 11,
	'merge consolidarJsonObjeto': 11,
	'merge consolidarMutantesMuertos': 11,
	'mutate testsRelacionados': 11,
	'mutate.ClienteVitestWorker correr': 11
};

const { tools } = JSON.parse(readFileSync('bdd-pipeline.config.json', 'utf8')) as { tools: { crapper: string } };
const CRAPPER = tools.crapper.replace(/^~/, homedir());

// CI does not have crapper: the pre-push hook runs this test on the machine that has it.
it.skipIf(!existsSync(CRAPPER))(`ninguna función de src/ pasa de ${TOPE} de complejidad, ni de la suya las que ya pasaban`, () => {
	const r = spawnSync(CRAPPER, ['--no-coverage', '--root', directorioTemporal(), '--source-root', resolve('src')], { encoding: 'utf8' });
	expect(r.status, r.stderr).toBe(0);

	const funciones = [...r.stdout.matchAll(/^(\S+) +(\S+) +(\d+) +N\/A +N\/A$/gm)];
	const pasadas = funciones.flatMap(([, funcion, modulo, complejidad]) => {
		const tope = EXCEPCIONES[`${modulo} ${funcion}`] ?? TOPE;
		return Number(complejidad) > tope ? [`${modulo} ${funcion}: ${complejidad} (tope ${tope})`] : [];
	});

	expect(funciones.length).toBeGreaterThan(400);
	expect(pasadas).toEqual([]);
});
