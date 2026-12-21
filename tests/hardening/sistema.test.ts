import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, salidaDeGit } from '../../src/sistema.ts';
import { directorioTemporal } from '../apoyo.ts';

describe('git: salidas grandes', () => {
	it('devuelve entera una salida de más de 1 MiB (el máximo por defecto de spawnSync)', () => {
		const dir = directorioTemporal();
		const mensaje = `${'x'.repeat(99)}\n`.repeat(20_000).trim();
		writeFileSync(join(dir, 'mensaje'), mensaje);
		for (const args of [['init', '--quiet'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-F', join(dir, 'mensaje')]]) expect(git(dir, ...args).ok).toBe(true);
		const r = git(dir, 'log', '-1', '--format=%B');
		expect(r.ok).toBe(true);
		expect(r.salida).toBe(mensaje);
		expect(salidaDeGit(dir, 'log', '-1', '--format=%B')).toHaveLength(mensaje.length);
	});
});
