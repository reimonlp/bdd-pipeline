import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, lstatSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { copiasDelProyecto } from '../src/copias.ts';
import { directorioTemporal, git } from './apoyo.ts';

let proyecto: string;
let afuera: string;

beforeEach(() => {
	proyecto = directorioTemporal();
	afuera = directorioTemporal();
	git(proyecto, 'init', '-q');
	mkdirSync(join(afuera, 'paquete'), { recursive: true });
	writeFileSync(join(afuera, 'paquete/index.js'), 'export {};\n');
	writeFileSync(join(proyecto, 'a.txt'), 'a');
});

describe('copiasDelProyecto', () => {
	it('un enlace que git ve como archivo (a una carpeta, o versionado) se copia como enlace', () => {
		// `node_modules/` in .gitignore matches directories only: a link named node_modules is an untracked file to git.
		writeFileSync(join(proyecto, '.gitignore'), 'node_modules/\n');
		symlinkSync(join(afuera, 'paquete'), join(proyecto, 'node_modules'));
		symlinkSync('a.txt', join(proyecto, 'alias.txt'));
		git(proyecto, 'add', 'alias.txt');
		const copias = copiasDelProyecto(proyecto, 2, undefined);
		try {
			for (const dir of copias.dirs) {
				expect(lstatSync(join(dir, 'node_modules')).isSymbolicLink()).toBe(true);
				expect(readlinkSync(join(dir, 'node_modules'))).toBe(join(afuera, 'paquete'));
				expect(readlinkSync(join(dir, 'alias.txt'))).toBe('a.txt');
				expect(readFileSync(join(dir, 'alias.txt'), 'utf8')).toBe('a');
			}
		} finally {
			copias.borrar();
		}
	});

	it('si una copia falla a la mitad, no deja nada en el directorio temporal', () => {
		writeFileSync(join(proyecto, 'secreto.txt'), 's');
		chmodSync(join(proyecto, 'secreto.txt'), 0);
		const antes = new Set(readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-prueba-')));
		try {
			expect(() => copiasDelProyecto(proyecto, 2, undefined, new Set(), 'bdd-pipeline-prueba-')).toThrow(/EACCES/);
		} finally {
			chmodSync(join(proyecto, 'secreto.txt'), 0o644);
		}
		expect(readdirSync(tmpdir()).filter((d) => d.startsWith('bdd-pipeline-prueba-') && !antes.has(d))).toEqual([]);
		expect(existsSync(join(proyecto, 'secreto.txt'))).toBe(true);
	});
});
