// Setup file of the unit and smoke projects: each test file has a temporary directory of its own, gone when the file ends.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll } from 'vitest';
import { borrarAbandonados, borrarTemporales, PREFIJO_TEMPORAL } from './apoyo.ts';

// The hook's gate exports its deadline; the CLI runs under test must not inherit it.
delete process.env.BDD_PIPELINE_DEADLINE;

// Every CLI the tests spawn starts with the V8 compile cache, as the launcher gives it (about half the start-up).
process.env.NODE_COMPILE_CACHE ??= resolve('node_modules/.cache/bdd-pipeline-compile');

// A test that lists the temporary directory sees only what its own file left there, not another run's folders (`mutate
// --workers` runs the suite several times at once), and what a killed CLI leaves goes away with the rest.
const compartido = process.env.TMPDIR;
borrarAbandonados(tmpdir());
const propio = mkdtempSync(join(tmpdir(), `${PREFIJO_TEMPORAL}${process.pid}-`));
process.env.TMPDIR = propio;

afterAll(() => {
	borrarTemporales();
	if (compartido === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = compartido;
	rmSync(propio, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
