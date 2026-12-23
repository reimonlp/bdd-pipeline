// The commands that take only options: what `-h` shows of each, and which ones it has. The CLI looks here before
// it loads the command, so a request for help or a mistyped option never runs one that integrates or deletes work.

interface SoloOpciones {
	opciones: string[];
	uso: string;
}

const SOLO_OPCIONES: Record<string, SoloOpciones> = {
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
	}
};

/**
 * The exit code of a command that does not run with these arguments: 0 after showing its usage, 1 after refusing one
 * it does not have. Undefined when it runs, as does any command with arguments of its own, which it checks itself.
 */
export function atenderArgumentos(comando: string, args: string[]): number | undefined {
	const nombre = comando === 'reset' ? 'abort' : comando;
	if (!Object.hasOwn(SOLO_OPCIONES, nombre)) return undefined;
	const { opciones, uso } = SOLO_OPCIONES[nombre];
	if (args.includes('-h') || args.includes('--help')) {
		console.log(uso);
		return 0;
	}
	const desconocida = args.find((arg) => !opciones.includes(arg));
	if (desconocida === undefined) return undefined;
	console.error(`bdd-pipeline ${nombre}: opción desconocida ${desconocida}\n${uso}`);
	return 1;
}
