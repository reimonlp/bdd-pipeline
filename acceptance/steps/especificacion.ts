// Given steps of the chain features (start, sync, next, the MCP reads and actions): a feature at each point of its specification and implementation, and the git state around it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkoutDe, compartido, configDe, confirmarConfig, FIRMA, hoy, prepararCadena, registroDe, rutaDeConfig } from './contexto.ts';
import { integrarSiMezcla, escribirConfig } from './eta-registro.ts';
import { plantillaQueEscribeInit, RUTA_DE_LA_PLANTILLA } from './plantilla.ts';
import { git } from './proyecto.ts';
import { runCli, scenarioDir, type StepDefinition, type World } from './world.ts';

const PLANTILLA = RUTA_DE_LA_PLANTILLA;
const PAQUETES = 'docs/pipeline/paquetes';

function escribir(ruta: string, texto: string): void {
	mkdirSync(dirname(ruta), { recursive: true });
	writeFileSync(ruta, texto);
}

/** Commits everything tracked or new in the main checkout with a plain subject (no role). */
function commitearTodo(world: World, asunto: string): void {
	git(world.dir, 'add', '-A');
	git(world.dir, 'commit', '-q', '-m', asunto);
}

/** Writes the template in the main checkout when the project does not have it yet, committed so the tree stays clean. */
function asegurarPlantilla(world: World): void {
	const ruta = join(world.dir, PLANTILLA);
	if (existsSync(ruta)) return;
	escribir(ruta, plantillaQueEscribeInit());
	commitearTodo(world, 'Plantilla del paquete');
}

/** The feature the main checkout's `tmp/paquete-actual` names. */
function featureActiva(world: World): string {
	const ruta = join(world.dir, 'tmp', 'paquete-actual');
	if (!existsSync(ruta)) throw new Error('el checkout principal no tiene una feature activa');
	return /([^/]+)\.md$/.exec(readFileSync(ruta, 'utf8').trim())?.[1] ?? '';
}

const rutaDelPaquete = (feature: string) => `${PAQUETES}/${feature}.md`;

type Parte = 'analyst' | 'spec-writer' | 'gherkin-writer';

/** The package text after `rol`'s part, from the text before it. */
function conLaParte(texto: string, feature: string, parte: Parte): string {
	if (parte === 'analyst') return texto.replace('## Decisions\n', `## Decisions\n\n- D1 (${hoy()}, usuario): decisión del analyst para ${feature}.\n`);
	if (parte === 'spec-writer') return texto.replace('## Specs\n', `## Specs\n\n- **S1** (§ Regla de ${feature}): «${reglaDe(feature)}»\n`);
	return texto
		.replace('## Artifacts\n', `## Artifacts\n\n- Gherkin: \`features/${feature}.feature\` (S1)\n`)
		.replace('### Traceability (@s ↔ test)\n', `### Traceability (@s ↔ test)\n\n- S1: ${feature} «${feature} 1»\n`)
		.replace('## core\nAllowed edits:', '## core\n**Allowed edits**: `src/`')
		.replace('## acceptance\nAllowed edits:', '## acceptance\n**Allowed edits**: `acceptance/`')
		.replace('## ui\nAllowed edits:', '## ui\n**Allowed edits**: `ui/`');
}

const reglaDe = (feature: string) => `La feature ${feature} hace lo pedido.`;

/** A package whose three specification parts are done. */
function paqueteEspecificado(world: World, feature: string, pedido: string): string {
	const nuevo = plantillaQueEscribeInit().replace('# <feature>', `# ${feature}`).replace(/- L1 \(<date>\): .*/, `- L1 (${hoy()}): ${pedido}`);
	return (['analyst', 'spec-writer', 'gherkin-writer'] as const).reduce((texto, parte) => conLaParte(texto, feature, parte), nuevo);
}

/** The role's commit message: subject, `By <rol>.` and the signature line. */
function commitDeRol(checkout: string, rol: string, asunto: string): void {
	git(checkout, 'add', '-A');
	git(checkout, 'commit', '-q', '-m', asunto, '-m', `By ${rol}.`, '-m', FIRMA);
}

function correrGate(world: World, rol: string): void {
	const r = runCli(world, ['gate', rol], { cwd: checkoutDe(world, rol), env: { BDD_PIPELINE_CONFIG: rutaDeConfig(world) } });
	if (r.status !== 0) throw new Error(`el gate de ${rol} salió con ${r.status}:\n${r.stdout}${r.stderr}`);
}

function empezar(world: World, feature: string, pedido: string): void {
	prepararCadena(world);
	asegurarPlantilla(world);
	const r = runCli(world, ['start', feature, pedido]);
	if (r.status !== 0) throw new Error(`start salió con ${r.status}: ${r.stdout}${r.stderr}`);
}

/** The role's part of the package in the main checkout, committed; the role's gate still has to run. */
function commitearParte(world: World, parte: Parte): void {
	prepararCadena(world);
	const feature = featureActiva(world);
	const paquete = join(world.dir, rutaDelPaquete(feature));
	escribir(paquete, conLaParte(readFileSync(paquete, 'utf8'), feature, parte));
	if (parte === 'spec-writer') appendFileSync(join(world.dir, 'docs', 'spec.md'), `\n## Regla de ${feature}\n\n${reglaDe(feature)}\n`);
	if (parte === 'gherkin-writer') {
		escribir(join(world.dir, 'features', `${feature}.feature`), `Feature: ${feature}\n  Scenario: ${feature} 1\n    Given algo\n    Then algo\n`);
		appendFileSync(join(world.dir, 'docs', 'pipeline', 'pendientes.txt'), `${feature}\n`);
	}
	commitDeRol(world.dir, parte, `Parte de ${parte}`);
}

function especificarConGates(world: World, feature: string): void {
	empezar(world, feature, `pedido de ${feature}`);
	for (const parte of ['analyst', 'spec-writer', 'gherkin-writer'] as const) {
		commitearParte(world, parte);
		correrGate(world, parte);
	}
}

/** One commit of an implementation role in the checkout where it works, its gate passing. */
function commitDeImplementacion(world: World, rol: string): void {
	confirmarConfig(world);
	const checkout = checkoutDe(world, rol);
	integrarSiMezcla(world, rol, checkout);
	const archivo = rol === 'acceptance' ? 'acceptance/acceptance.txt' : rol === 'ui' ? 'ui/ui.txt' : `src/${rol}.txt`;
	escribir(join(checkout, archivo), `${rol} ${++registroDe(world).cambios}\n`);
	commitDeRol(checkout, rol, `Cambio de ${rol}`);
	correrGate(world, rol);
}

function sembrarWorktree(world: World, feature: string): void {
	prepararCadena(world);
	const ruta = rutaDelPaquete(feature);
	escribir(join(world.dir, ruta), paqueteEspecificado(world, feature, `pedido de ${feature}`));
	commitearTodo(world, `Paquete de ${feature}`);
	escribir(join(world.dir, 'tmp', 'paquete-actual'), `${ruta}\n`);
	const worktree = compartido(world);
	escribir(join(worktree, 'tmp', 'paquete-actual'), `${ruta}\n`);
	escribir(join(worktree, 'tmp', 'base-de-feature'), `${ruta}\n${git(world.dir, 'rev-parse', 'main')}\n`);
}

function sembrarPrincipal(world: World, feature: string, especificada: boolean): void {
	prepararCadena(world);
	const ruta = rutaDelPaquete(feature);
	const texto = especificada ? paqueteEspecificado(world, feature, `pedido de ${feature}`) : `# ${feature}\n\n## Log\n\n- L1 (${hoy()}): pedido de ${feature}\n`;
	escribir(join(world.dir, ruta), texto);
	commitearTodo(world, `Paquete de ${feature}`);
	escribir(join(world.dir, 'tmp', 'paquete-actual'), `${ruta}\n`);
}

/** Changes the dotted `clave` of the scenario's config, in the main checkout, keeping it through the later config rewrites. */
function cambiarConfig(world: World, clave: string, cambio: (seccion: Record<string, unknown>, ultima: string) => void): void {
	const poner = (objeto: Record<string, unknown>) => {
		const partes = clave.split('.');
		let actual = objeto;
		for (const parte of partes.slice(0, -1)) actual = (actual[parte] ??= {}) as Record<string, unknown>;
		cambio(actual, partes[partes.length - 1]);
	};
	const config = JSON.parse(readFileSync(rutaDeConfig(world), 'utf8')) as Record<string, unknown>;
	poner(config);
	writeFileSync(rutaDeConfig(world), `${JSON.stringify(config, null, '\t')}\n`);
	const registro = registroDe(world);
	if (registro.base) {
		poner(registro.base);
		escribirConfig(world);
	}
	confirmarConfig(world);
}

/** A cell of the scenario as the config value it stands for: JSON data, or else a string. */
function valorDeCelda(valor: string): unknown {
	try {
		return JSON.parse(valor);
	} catch {
		return valor;
	}
}

const EJEMPLO_DE_SPEC = ['## Reglas', 'Texto de reglas.', '', '### `start`: begin a feature', 'Texto de start.', '', '#### Detalle de start', 'Texto del detalle.', '', '### `sync`: the final sync', 'Texto de sync.', '', '## Otra parte', 'Texto de otra parte.', ''].join('\n');

function lineaDeProgreso(world: World, rol: string, texto: string): void {
	const tmp = join(checkoutDe(world, rol), 'tmp');
	mkdirSync(tmp, { recursive: true });
	appendFileSync(join(tmp, 'progreso.log'), texto);
}

function donde(world: World, cual: 'main' | 'worktree'): string {
	return cual === 'main' ? world.dir : compartido(world);
}

export const pasosDeEspecificacion: StepDefinition[] = [
	{
		pattern: /^the project has the package template that init writes$/,
		run(world) {
			prepararCadena(world);
			asegurarPlantilla(world);
		}
	},
	{
		pattern: /^the feature "([^"]+)" was started with the request "([^"]*)"$/,
		run(world, feature, pedido) {
			empezar(world, feature, pedido);
		}
	},
	{
		pattern: /^(analyst|spec-writer|gherkin-writer) committed its part of the package$/,
		run(world, rol) {
			commitearParte(world, rol as Parte);
		}
	},
	{
		pattern: /^the package's Specs are filled in the main checkout without a commit$/,
		run(world) {
			const feature = featureActiva(world);
			const paquete = join(world.dir, rutaDelPaquete(feature));
			writeFileSync(paquete, conLaParte(readFileSync(paquete, 'utf8'), feature, 'spec-writer'));
		}
	},
	{
		pattern: /^the feature "([^"]+)" is specified, with a green gate on each specification role's commit$/,
		run(world, feature) {
			especificarConGates(world, feature);
		}
	},
	{
		pattern: /^the roles "([^"]+)" each committed a change with a green gate$/,
		run(world, roles) {
			prepararCadena(world);
			for (const rol of roles.split(',').map((r) => r.trim())) commitDeImplementacion(world, rol);
		}
	},
	{
		pattern: /^the feature "([^"]+)" went through its whole implementation chain with a green gate on each role's commit$/,
		run(world, feature) {
			especificarConGates(world, feature);
			const r = runCli(world, ['next']);
			if (r.status !== 0) throw new Error(`next salió con ${r.status}: ${r.stdout}${r.stderr}`);
			for (const rol of configDe(world).roles.implementation) commitDeImplementacion(world, rol);
		}
	},
	{
		pattern: /^the worktree implements the feature "([^"]+)"$/,
		run(world, feature) {
			sembrarWorktree(world, feature);
		}
	},
	{
		pattern: /^the main checkout specifies the feature "([^"]+)"$/,
		run(world, feature) {
			sembrarPrincipal(world, feature, false);
		}
	},
	{
		pattern: /^the main checkout has the feature "([^"]+)" specified, waiting for the worktree$/,
		run(world, feature) {
			sembrarPrincipal(world, feature, true);
		}
	},
	{
		pattern: /^the spec "([^"]+)" is the example spec$/,
		run(world, ruta) {
			writeFileSync(join(world.dir, ruta), EJEMPLO_DE_SPEC);
		}
	},
	{
		pattern: /^the progress log of ([\w-]+) has the line "([^"]*)"$/,
		run(world, rol, linea) {
			lineaDeProgreso(world, rol, `${linea}\n`);
		}
	},
	{
		pattern: /^the progress log of ([\w-]+) ends with the unfinished line "([^"]*)"$/,
		run(world, rol, linea) {
			lineaDeProgreso(world, rol, linea);
		}
	},
	{
		pattern: /^the config's "([^"]+)" is "([^"]*)"$/,
		run(world, clave, valor) {
			prepararCadena(world);
			cambiarConfig(world, clave, (seccion, ultima) => {
				seccion[ultima] = valorDeCelda(valor);
			});
		}
	},
	{
		pattern: /^the config has no "([^"]+)"$/,
		run(world, clave) {
			prepararCadena(world);
			cambiarConfig(world, clave, (seccion, ultima) => {
				delete seccion[ultima];
			});
		}
	},
	{
		pattern: /^the main checkout has no "tmp" directory$/,
		run(world) {
			rmSync(join(world.dir, 'tmp'), { recursive: true, force: true });
		}
	},
	{
		pattern: /^the integration branch advanced with the commit "([^"]+)" that adds "([^"]+)"$/,
		run(world, asunto, ruta) {
			escribir(join(world.dir, ruta), `${asunto}\n`);
			commitearTodo(world, asunto);
		}
	},
	{
		pattern: /^the integration branch advanced with a commit that writes other text to "([^"]+)"$/,
		run(world, ruta) {
			escribir(join(world.dir, ruta), 'otro texto en main\n');
			commitearTodo(world, `Otro texto en ${ruta}`);
		}
	},
	{
		pattern: /^the main checkout is on the branch "([^"]+)"$/,
		run(world, rama) {
			git(world.dir, 'checkout', '-q', '-b', rama);
		}
	},
	{
		pattern: /^the worktree is on the branch "([^"]+)"$/,
		run(world, rama) {
			git(compartido(world), 'checkout', '-q', '-b', rama);
		}
	},
	{
		pattern: /^the (main checkout|worktree) has an uncommitted change to the tracked file "([^"]+)"$/,
		run(world, cual, ruta) {
			const archivo = join(donde(world, cual === 'worktree' ? 'worktree' : 'main'), ruta);
			if (!existsSync(archivo)) throw new Error(`"${ruta}" no existe en ${cual}`);
			appendFileSync(archivo, 'cambio sin commitear\n');
		}
	},
	{
		pattern: /^the (main checkout|worktree) has the untracked file "([^"]+)"$/,
		run(world, cual, ruta) {
			escribir(join(donde(world, cual === 'worktree' ? 'worktree' : 'main'), ruta), 'sin versionar\n');
		}
	},
	{
		pattern: /^the worktree's "([^"]+)" is deleted$/,
		run(world, ruta) {
			rmSync(join(compartido(world), ruta));
		}
	}
];
