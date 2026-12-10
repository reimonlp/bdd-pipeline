// Setup file of the acceptance project: the scenario directories of each test file go away when the file ends.
import { afterAll } from 'vitest';
import { removeScenarioDirs } from './steps/world.ts';

// The hook's gate exports its deadline; the CLI runs under test must not inherit it.
delete process.env.BDD_PIPELINE_DEADLINE;

afterAll(removeScenarioDirs);
