import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git, leer, salidaDeGit } from '../src/sistema.ts';

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sistema-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('leer', () => {
	it.each([
		['  hola\n', 'hola'],
		['', ''],
		['a\nb\n', 'a\nb']
	])('devuelve el texto recortado de %j', (contenido, esperado) => {
		const ruta = join(dir, 'archivo');
		writeFileSync(ruta, contenido);
		expect(leer(ruta)).toBe(esperado);
	});

	it('devuelve undefined si el archivo no existe', () => {
		expect(leer(join(dir, 'nada'))).toBeUndefined();
	});
});

describe('git', () => {
	it('falla con la salida de error fuera de un repositorio', () => {
		const r = git(dir, 'rev-parse', 'HEAD');
		expect(r.ok).toBe(false);
		expect(r.salida).not.toBe('');
		expect(salidaDeGit(dir, 'rev-parse', 'HEAD')).toBe('');
	});

	it('devuelve solo stdout recortado cuando funciona', () => {
		expect(git(dir, 'init', '--quiet').ok).toBe(true);
		expect(git(dir, 'rev-parse', '--is-inside-work-tree')).toEqual({ ok: true, salida: 'true' });
		expect(salidaDeGit(dir, 'rev-parse', '--is-inside-work-tree')).toBe('true');
	});
});
