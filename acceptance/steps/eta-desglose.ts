// Given steps of eta-desglose: the runs `eta` reads, written to the timing record as the hook records them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CorridaSembrada, StepDefinition, World } from './world.ts';

const MINUTO_MS = 60_000;

const aMs = (segundos: string) => Math.round(Number(segundos) * 1000);

function corridaDe(world: World, paquete: string): CorridaSembrada {
	const corrida = world.corridas?.find((c) => c.paquete === paquete);
	if (!corrida) throw new Error(`ninguna corrida del paquete "${paquete}" fue registrada antes`);
	return corrida;
}

/** `total` ms split into `partes` pieces that add up to it. */
function repartir(total: number, partes: number): number[] {
	const base = Math.floor(total / partes);
	return Array.from({ length: partes }, (_, i) => (i === partes - 1 ? total - base * (partes - 1) : base));
}

/** The record line of a run: its gate runs one after the other from the start of the run, then the reuse, then the waits. */
function paradaDe(corrida: CorridaSembrada): Record<string, unknown> {
	const inicio = Math.round(corrida.fin - corrida.real * MINUTO_MS);
	const parada: Record<string, unknown> = { tipo: 'parada', rol: corrida.rol, paquete: `docs/pipeline/paquetes/${corrida.paquete}.md`, agente: 'a', inicio, fin: corrida.fin, estado: 'DONE', commit: 'abc1234', minutos: corrida.real, esperas: 0, estimado: corrida.estimado };
	if (!corrida.conDatos) return parada;
	let momento = inicio;
	const ejecuciones: Record<string, unknown>[] = [];
	const duraciones = corrida.ejecuciones > 0 ? repartir(corrida.gateMs, corrida.ejecuciones) : [];
	const pasosPorEjecucion = new Map(Object.entries(corrida.pasosMs).map(([nombre, ms]) => [nombre, corrida.ejecuciones > 0 ? repartir(ms, corrida.ejecuciones) : []]));
	duraciones.forEach((duracion, i) => {
		const pasos = Object.fromEntries([...pasosPorEjecucion].map(([nombre, partes]) => [nombre, partes[i]]));
		ejecuciones.push({ inicio: momento, fin: momento + duracion, resultado: i < corrida.fallidas ? 'fallo' : 'paso', pasos });
		momento += duracion;
	});
	if (corrida.reusoMs > 0) {
		ejecuciones.push({ inicio: momento, fin: momento + corrida.reusoMs, resultado: 'reuso', pasos: {} });
		momento += corrida.reusoMs;
	}
	const esperas = corrida.esperaMs > 0 ? [{ inicio: momento, fin: momento + corrida.esperaMs }] : [];
	momento += corrida.esperaMs;
	if (momento > corrida.fin) throw new Error(`el gate y las esperas de "${corrida.paquete}" duran más que la corrida`);
	parada.gate = { ejecuciones, esperas };
	return parada;
}

/** Rewrites the record of the shared worktree with every run the scenario gave so far. */
function escribir(world: World): void {
	if (!world.worktree) throw new Error('el proyecto no tiene worktree del pipeline');
	const tmp = join(world.worktree, 'tmp');
	mkdirSync(tmp, { recursive: true });
	writeFileSync(join(tmp, 'tiempos.jsonl'), (world.corridas ?? []).map((c) => `${JSON.stringify(paradaDe(c))}\n`).join(''));
}

function sembrar(world: World, rol: string, paquete: string, cuando: string, real: string, estimado: string, sinDatos: string | undefined): void {
	const [, anio, mes, dia, hora, minuto] = /^(\d+)-(\d+)-(\d+) (\d+):(\d+)$/.exec(cuando) ?? [];
	if (anio === undefined) throw new Error(`la fecha "${cuando}" no es YYYY-MM-DD HH:MM`);
	const fin = new Date(Number(anio), Number(mes) - 1, Number(dia), Number(hora), Number(minuto)).getTime();
	(world.corridas ??= []).push({ rol, paquete, fin, real: Number(real), estimado: Number(estimado), conDatos: sinDatos === undefined, ejecuciones: 0, fallidas: 0, gateMs: 0, pasosMs: {}, reusoMs: 0, esperaMs: 0 });
	escribir(world);
}

/** Applies `cambio` to the run of `paquete` and writes the record again. */
function enLaCorrida(world: World, paquete: string, cambio: (corrida: CorridaSembrada) => void): void {
	const corrida = corridaDe(world, paquete);
	if (!corrida.conDatos) throw new Error(`la corrida de "${paquete}" se registró sin datos del gate`);
	cambio(corrida);
	escribir(world);
}

export const pasosDeEtaDesglose: StepDefinition[] = [
	{
		pattern: /^(\w+) finished a run of the package "([^"]+)" at "([^"]+)" with real (\S+) min, estimated (\S+) min(, recorded without gate data)?$/,
		run(world, rol, paquete, cuando, real, estimado, sinDatos) {
			sembrar(world, rol, paquete, cuando, real, estimado, sinDatos);
		}
	},
	{
		pattern: /^in the run of "([^"]+)" the gate ran (\S+) times, (\S+) of them failed, for (\S+) s in all$/,
		run(world, paquete, veces, fallidas, segundos) {
			enLaCorrida(world, paquete, (c) => {
				c.ejecuciones = Number(veces);
				c.fallidas = Number(fallidas);
				c.gateMs = aMs(segundos);
			});
		}
	},
	{
		pattern: /^in the run of "([^"]+)" the gate step "([^"]+)" took (\S+) s$/,
		run(world, paquete, paso, segundos) {
			enLaCorrida(world, paquete, (c) => {
				c.pasosMs[paso] = aMs(segundos);
			});
		}
	},
	{
		pattern: /^in the run of "([^"]+)" the gate reused the whole result of the same commit for (\S+) s$/,
		run(world, paquete, segundos) {
			enLaCorrida(world, paquete, (c) => {
				c.reusoMs = aMs(segundos);
			});
		}
	},
	{
		pattern: /^in the run of "([^"]+)" the hook waited (\S+) s for another role's gate$/,
		run(world, paquete, segundos) {
			enLaCorrida(world, paquete, (c) => {
				c.esperaMs = aMs(segundos);
			});
		}
	}
];
