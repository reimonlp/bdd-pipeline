// The arguments of the commands: what `-h` shows of each, and which ones it has. The CLI looks here before it loads
// the command, so a request for help or a mistyped option never runs one that integrates, skips or deletes work.

interface Argumentos {
	uso: string;
	/** Without it, the command looks for the arguments it does not have by itself. */
	opciones?: string[];
	/** How many arguments that are not options it takes: 0 without it. Whether they are right is for the command to say. */
	posicionales?: number;
}

/** A command that is not here gets its arguments as they come. */
const ARGUMENTOS: Record<string, Argumentos> = {
	abort: {
		opciones: ['--hard'],
		uso: `uso: bdd-pipeline abort [--hard]
  Descarta los commits y cambios del worktree compartido y borra los temporales de la feature.
  --hard  además borra paquete-actual: abandona la feature`
	},
	sync: {
		opciones: [],
		uso: `uso: bdd-pipeline sync
  Integra la rama del worktree en la de integración, pone el worktree al día y cierra la feature.`
	},
	merge: {
		opciones: [],
		uso: `uso: bdd-pipeline merge
  Integra en el worktree compartido las ramas de los roles paralelos y borra sus worktrees.`
	},
	next: {
		opciones: ['--opus', '--especificacion', '--auto-skip'],
		uso: `uso: bdd-pipeline next [--opus] [--especificacion] [--auto-skip]
  Dice qué rol sigue en la feature en curso, con su estimado y su prompt.
  --opus            escala el modelo del rol
  --especificacion  mira solo la feature del checkout principal y sus roles de especificación
  --auto-skip       saltea los roles seguidos que no tienen nada que hacer`
	},
	status: {
		opciones: [],
		uso: `uso: bdd-pipeline status
  Muestra la feature activa y, de cada rol, el avance, el gate y la ETA.`
	},
	generate: {
		opciones: ['--silent'],
		uso: `uso: bdd-pipeline generate [--silent]
  Genera los tests de aceptación de los features que cambiaron.
  --silent  no cambia nada: se acepta porque hay configs que lo pasan`
	},
	gate: {
		opciones: [],
		posicionales: 1,
		uso: `uso: bdd-pipeline gate <rol>
  Corre el gate del rol en la carpeta actual.`
	},
	skip: {
		opciones: [],
		posicionales: 1,
		uso: `uso: bdd-pipeline skip <rol>
  Saltea un rol que no tiene nada que hacer: deja un commit vacío y corre su gate.`
	},
	reopen: {
		opciones: [],
		posicionales: 1,
		uso: `uso: bdd-pipeline reopen <rol>
  Reabre la cadena en ese rol: next lo vuelve a lanzar, y después a los que le siguen.`
	},
	follow: {
		opciones: ['--continuar'],
		posicionales: 2,
		uso: `uso: bdd-pipeline follow <rol> [minutos estimados] [--continuar]
  Muestra el avance del rol mientras trabaja, y termina cuando su gate lo deja cerrar.
  --continuar  sigue desde donde quedó el seguimiento anterior`
	},
	audit: {
		opciones: [],
		posicionales: 1,
		uso: `uso: bdd-pipeline audit [paquete]
  Revisa los 7 checkpoints de calidad de la feature activa, o de la del paquete.`
	},
	init: {
		uso: `uso: bdd-pipeline init [--force] [--preset ts|flutter|python|blood] [--integration <rama>] [--worktree <ruta>] [--install]
  Crea bdd-pipeline.config.json, las plantillas y las carpetas del pipeline en la carpeta actual.
  --force, -f  escribe de nuevo lo que ya existe, menos el spec
  --install    instala también los agentes y el hook`
	}
};

/** What is wrong with an argument the command does not have. */
export function quejaDe(arg: string): string {
	return `${arg.startsWith('-') ? 'opción desconocida' : 'argumento de más'} ${arg}`;
}

/** The first argument that is not one of `opciones` nor one of the first `posicionales` that are not options. */
function elQueSobra(args: string[], opciones: string[], posicionales: number): string | undefined {
	let vistos = 0;
	return args.find((arg) => (arg.startsWith('-') ? !opciones.includes(arg) : ++vistos > posicionales));
}

/**
 * The exit code of a command that does not run with these arguments: 0 after showing its usage, 1 after refusing one
 * it does not have. Undefined when it runs.
 */
export function atenderArgumentos(comando: string, args: string[]): number | undefined {
	const nombre = comando === 'reset' ? 'abort' : comando;
	if (!Object.hasOwn(ARGUMENTOS, nombre)) return undefined;
	const { uso, opciones, posicionales = 0 } = ARGUMENTOS[nombre];
	if (args.includes('-h') || args.includes('--help')) {
		console.log(uso);
		return 0;
	}
	const sobra = opciones && elQueSobra(args, opciones, posicionales);
	if (sobra === undefined) return undefined;
	console.error(`bdd-pipeline ${nombre}: ${quejaDe(sobra)}\n${uso}`);
	return 1;
}
