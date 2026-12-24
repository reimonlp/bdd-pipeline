import fs, { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, lstatSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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

/** Writes a file of the project with its path as text, and the folders it needs. */
function poner(...rutas: string[]): void {
	for (const ruta of rutas) {
		mkdirSync(dirname(join(proyecto, ruta)), { recursive: true });
		writeFileSync(join(proyecto, ruta), ruta);
	}
}

/** What a copy has, by path: the text of each file and `→ target` for a link, which is not followed. */
function contenido(dir: string, desde = ''): Record<string, string> {
	return Object.assign(
		{},
		...readdirSync(join(dir, desde), { withFileTypes: true })
			.sort((a, b) => (a.name < b.name ? -1 : 1))
			.map((e) => {
				const ruta = join(desde, e.name);
				if (e.isDirectory()) return contenido(dir, ruta);
				return { [ruta]: e.isSymbolicLink() ? `→ ${readlinkSync(join(dir, ruta))}` : readFileSync(join(dir, ruta), 'utf8') };
			})
	) as Record<string, string>;
}

/** The copies' contents, and whether each file of the first is the same one (the same inode) in every other. */
function copiar(n: number, excluida?: string, noCompartir?: Set<string>) {
	const { dirs, borrar } = copiasDelProyecto(proyecto, n, excluida, noCompartir, 'bdd-pipeline-prueba-');
	try {
		const inodo = (dir: string, ruta: string) => lstatSync(join(dir, ruta)).ino;
		const contenidos = dirs.map((dir) => contenido(dir));
		const compartidos = Object.keys(contenidos[0] ?? {}).filter((ruta) => !contenidos[0][ruta].startsWith('→') && dirs.slice(1).every((dir) => inodo(dir, ruta) === inodo(dirs[0], ruta)));
		const delProyecto = dirs.flatMap((dir, i) => Object.keys(contenidos[i]).filter((ruta) => inodo(dir, ruta) === inodo(proyecto, ruta)));
		return { nombres: dirs.map((dir) => dir.slice(dirname(dir).length + 1)), contenidos, compartidos, delProyecto };
	} finally {
		borrar();
		expect(dirs.filter((dir) => existsSync(dirname(dir)))).toEqual([]);
	}
}

describe('copiasDelProyecto', () => {
	it('each copy has what git sees, committed or not, and a link to each ignored entry of the top level', () => {
		writeFileSync(join(proyecto, '.gitignore'), 'node_modules/\ntmp/\n__pycache__/\n*.log\n');
		poner('src/lib/a.ts', 'src/b.ts', 'src/borrado.ts', 'solo/borrado.ts');
		git(proyecto, 'add', '-A');
		git(proyecto, 'commit', '-q', '-m', 'base');
		for (const ruta of ['src/borrado.ts', 'solo/borrado.ts']) rmSync(join(proyecto, ruta));
		poner('src/b.ts', 'src/nuevo sin agregar.ts', 'src/ignorado.log', 'suelto.log', 'node_modules/x/i.js', 'tmp/t.json', '__pycache__/a.pyc', 'src/__pycache__/b.pyc');
		writeFileSync(join(proyecto, 'src/b.ts'), 'cambiado');
		const esperado = {
			'.gitignore': 'node_modules/\ntmp/\n__pycache__/\n*.log\n',
			'a.txt': 'a',
			node_modules: `→ ${join(proyecto, 'node_modules')}`,
			'src/b.ts': 'cambiado',
			'src/lib/a.ts': 'src/lib/a.ts',
			'src/nuevo sin agregar.ts': 'src/nuevo sin agregar.ts',
			'suelto.log': `→ ${join(proyecto, 'suelto.log')}`
		};
		const sinTmp = copiar(3, join(proyecto, 'tmp'));
		expect(sinTmp.nombres).toEqual(['1', '2', '3']);
		expect(sinTmp.contenidos).toEqual([esperado, esperado, esperado]);
		expect(copiar(1).contenidos).toEqual([{ ...esperado, tmp: `→ ${join(proyecto, 'tmp')}` }]);
	});

	it('the copies share between them the files no worker writes, and none with the project', () => {
		poner('src/a.ts', 'src/a.ts.map', 'src/b.ts', 'gen/x/1.ts', 'gen/2.ts', 'gen2/3.ts', 'otro/gen/4.ts');
		symlinkSync('2.ts', join(proyecto, 'gen/enlace.ts'));
		const r = copiar(3, undefined, new Set(['src/a.ts', 'gen/']));
		expect(r.compartidos).toEqual(['a.txt', 'gen2/3.ts', 'otro/gen/4.ts', 'src/a.ts.map', 'src/b.ts']);
		expect(r.delProyecto).toEqual([]);
		expect(r.contenidos[2]).toEqual(r.contenidos[0]);
		expect(r.contenidos[0]['gen/enlace.ts']).toBe('→ 2.ts');
		expect(Object.keys(r.contenidos[0])).toHaveLength(9);
		expect(copiar(2).compartidos).toHaveLength(8);
	});

	it('where the file system does not link, each copy has its own files', () => {
		poner('src/b.ts');
		const { linkSync } = fs;
		const pedidos: string[] = [];
		fs.linkSync = (origen) => {
			pedidos.push(String(origen));
			throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
		};
		syncBuiltinESMExports();
		try {
			const r = copiar(2);
			expect(pedidos).toHaveLength(2);
			expect(r.contenidos).toEqual([{ 'a.txt': 'a', 'src/b.ts': 'src/b.ts' }, { 'a.txt': 'a', 'src/b.ts': 'src/b.ts' }]);
			expect(r.compartidos).toEqual([]);
		} finally {
			fs.linkSync = linkSync;
			syncBuiltinESMExports();
		}
	});

	it('has every file of a project whose list is long', () => {
		const rutas = Array.from({ length: 60 }, (_, i) => `src/carpeta-${i % 7}/archivo-${i}.ts`);
		writeFileSync(join(proyecto, '.gitignore'), 'ignorada-*\n');
		poner(...rutas);
		const ignoradas = Array.from({ length: 60 }, (_, i) => `ignorada-${i}`);
		poner(...ignoradas);
		const [copia] = copiar(1).contenidos;
		expect(Object.keys(copia).sort()).toEqual(['.gitignore', 'a.txt', ...ignoradas, ...rutas].sort());
	});

	it('a file stays executable in every copy, shared or not', () => {
		for (const ruta of ['uno.sh', 'dos.sh']) {
			poner(ruta);
			chmodSync(join(proyecto, ruta), 0o755);
		}
		const { dirs, borrar } = copiasDelProyecto(proyecto, 2, undefined, new Set(['uno.sh']));
		for (const dir of dirs) for (const ruta of ['uno.sh', 'dos.sh']) expect(statSync(join(dir, ruta)).mode & 0o777).toBe(0o755);
		borrar();
	});

	it('a file with a conflict, which git lists once per side, is in every copy', () => {
		const lado = (rama: string) => {
			git(proyecto, 'checkout', '-q', '-B', rama, 'base');
			writeFileSync(join(proyecto, 'a.txt'), rama);
			git(proyecto, 'commit', '-qam', rama);
		};
		git(proyecto, 'add', '-A');
		git(proyecto, 'commit', '-q', '-m', 'base');
		git(proyecto, 'branch', 'base');
		lado('uno');
		lado('dos');
		expect(() => git(proyecto, 'merge', 'uno')).toThrow();
		expect(git(proyecto, 'ls-files', '--cached').split('\n')).toEqual(['a.txt', 'a.txt', 'a.txt']);
		const texto = readFileSync(join(proyecto, 'a.txt'), 'utf8');
		expect(texto).toContain('<<<<<<<');
		expect(copiar(2).contenidos).toEqual([{ 'a.txt': texto }, { 'a.txt': texto }]);
	});

	it('without anything ignored nor committed, only the files', () => {
		expect(copiar(2).contenidos).toEqual([{ 'a.txt': 'a' }, { 'a.txt': 'a' }]);
		rmSync(join(proyecto, 'a.txt'));
		expect(copiar(2).contenidos).toEqual([{}, {}]);
		expect(copiar(0).contenidos).toEqual([]);
	});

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
