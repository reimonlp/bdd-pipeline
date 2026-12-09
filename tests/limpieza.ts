// Setup file of the unit project: the temporary directories of each test file go away when the file ends.
import { afterAll } from 'vitest';
import { borrarTemporales } from './apoyo.ts';

afterAll(borrarTemporales);
