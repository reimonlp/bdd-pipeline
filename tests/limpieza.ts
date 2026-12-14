// Setup file of the unit project: the temporary directories of each test file go away when the file ends.
import { resolve } from 'node:path';
import { afterAll } from 'vitest';
import { borrarTemporales } from './apoyo.ts';

// The hook's gate exports its deadline; the CLI runs under test must not inherit it.
delete process.env.BDD_PIPELINE_DEADLINE;

// Every CLI the tests spawn starts with the V8 compile cache, as the launcher gives it (about half the start-up).
process.env.NODE_COMPILE_CACHE ??= resolve('node_modules/.cache/bdd-pipeline-compile');

afterAll(borrarTemporales);
