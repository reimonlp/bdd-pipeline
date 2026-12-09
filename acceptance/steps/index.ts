// The step handlers of every feature: the acceptance role adds each feature's module here.
import { pasosDeComando } from './comando.ts';
import { pasosDeProyecto } from './proyecto.ts';
import type { StepDefinition } from './world.ts';

export { createWorld, runCli, type Run, type StepDefinition, type World } from './world.ts';

export const steps: StepDefinition[] = [...pasosDeProyecto, ...pasosDeComando];
