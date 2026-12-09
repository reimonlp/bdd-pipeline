// Setup file of the acceptance project: the scenario directories of each test file go away when the file ends.
import { afterAll } from 'vitest';
import { removeScenarioDirs } from './steps/world.ts';

afterAll(removeScenarioDirs);
