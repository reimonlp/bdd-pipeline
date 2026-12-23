import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';
import { borrarAbandonados, directorioTemporal } from './apoyo.ts';

it('each test file has a temporary directory of its own, with the pid that uses it', () => {
	expect(basename(tmpdir())).toMatch(new RegExp(`^bdd-pipeline-tests-${process.pid}-.{6}$`));
});

it('the folders of killed test runs are removed, and no other', () => {
	const carpeta = directorioTemporal();
	const muerto = spawnSync(process.execPath, ['-e', '']).pid;
	const quedan = [`bdd-pipeline-tests-${process.pid}-abc123`, 'bdd-pipeline-tests-abc123', `otra-${muerto}-abc123`];
	for (const nombre of [...quedan, `bdd-pipeline-tests-${muerto}-abc123`]) {
		mkdirSync(join(carpeta, nombre));
		writeFileSync(join(carpeta, nombre, 'algo'), '');
	}

	borrarAbandonados(carpeta);

	expect(readdirSync(carpeta).sort()).toEqual(quedan.sort());
});
