// The step handlers of every feature: the acceptance role adds each feature's module here.
import { pasosDeBlood } from './blood.ts';
import { pasosDeComando } from './comando.ts';
import { pasosDeEtaDesglose } from './eta-desglose.ts';
import { pasosDeEtaRegistro } from './eta-registro.ts';
import { pasosDeEspecificacion } from './especificacion.ts';
import { conIncrustados } from './incrustados.ts';
import { pasosDeInstalacion } from './instalacion.ts';
import { pasosDeParada } from './parada.ts';
import { pasosDeProyecto } from './proyecto.ts';
import { pasosDeMcp } from './sesion-mcp.ts';
import { pasosDeSalida } from './salida.ts';
import type { StepDefinition } from './world.ts';

export { createWorld, runCli, type Run, type StepDefinition, type World } from './world.ts';

export const steps: StepDefinition[] = [...pasosDeProyecto, ...pasosDeBlood, ...pasosDeComando, ...pasosDeEtaDesglose, ...pasosDeEtaRegistro, ...pasosDeEspecificacion, ...pasosDeMcp, ...pasosDeSalida, ...pasosDeInstalacion, ...pasosDeParada].map(conIncrustados);
