// bdd-pipeline status — live dashboard of the active feature and roles.
// Inspects current package, specification progress, worktree commits, and gates.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cargarConfig, encontrarConfig, rutaDelProyecto } from './config.ts';

function git(dir: string, ...args: string[]): string {
	const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
	return (r.stdout || '').trim();
}

function leer(ruta: string): string | undefined {
	return existsSync(ruta) ? readFileSync(ruta, 'utf8').trim() : undefined;
}

export function main(): number {
	const cwd = process.cwd();
	let config: ReturnType<typeof cargarConfig>;
	try {
		config = cargarConfig(encontrarConfig(cwd));
	} catch (error) {
		console.error(`bdd-pipeline status: ${(error as Error).message}`);
		return 1;
	}

	const principal = rutaDelProyecto(config, config.paths.mainCheckout);
	const worktree = rutaDelProyecto(config, config.paths.worktree);
	const tmpPrincipal = join(principal, config.paths.tmp);
	const tmpWorktree = join(worktree, config.paths.tmp);

	// Buscar paquete actual en el directorio actual, en principal o en worktree
	const paqueteRel =
		leer(join(cwd, config.paths.tmp, 'paquete-actual')) ||
		leer(join(tmpPrincipal, 'paquete-actual')) ||
		leer(join(tmpWorktree, 'paquete-actual'));

	console.log('\n=== BDD Pipeline Status ===');

	if (!paqueteRel) {
		console.log(`No hay feature activa en ${config.paths.tmp}/paquete-actual.`);
		console.log(`Para iniciar una feature, anotá la ruta del paquete en ${config.paths.tmp}/paquete-actual.\n`);
		return 0;
	}

	const rutaPaqueteAbs = existsSync(join(principal, paqueteRel)) ? join(principal, paqueteRel) : join(cwd, paqueteRel);
	if (!existsSync(rutaPaqueteAbs)) {
		console.log(`El paquete actual '${paqueteRel}' no existe en disco.`);
		return 0;
	}

	const nombreFeature = basename(paqueteRel, '.md');
	console.log(`Feature: ${paqueteRel} (${nombreFeature})`);

	// Base de feature si existe
	const baseInfo = leer(join(tmpWorktree, 'base-de-feature')) || leer(join(tmpPrincipal, 'base-de-feature'));
	if (baseInfo) {
		const [paq, sha] = baseInfo.split('\n');
		if (sha) {
			const infoCommit = git(worktree, 'log', '-1', '--oneline', sha) || sha;
			console.log(`Base de feature: ${infoCommit}`);
		}
	}
	console.log(`Ramas: ${config.branches.integration} (integración) | ${config.branches.worktree} (worktree)\n`);

	// 1. Fase de especificación
	console.log('Fase de Especificación (checkout principal):');
	const textoPaquete = readFileSync(rutaPaqueteAbs, 'utf8');
	const tieneL1 = /- L1 /m.test(textoPaquete);
	const tieneSpecs = /\*\*S\d+\*\*[^\u00ab]*\u00ab/.test(textoPaquete);
	const featuresDirEscaped = config.acceptance.featuresDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tieneGherkin = new RegExp(`\`${featuresDirEscaped}\\/[^\`]+\\.feature\``).test(textoPaquete);

	const iconAnalyst = tieneL1 ? '[✓]' : '[→]';
	const iconSpec = tieneSpecs ? '[✓]' : tieneL1 ? '[→]' : '[ ]';
	const iconGherkin = tieneGherkin ? '[✓]' : tieneSpecs ? '[→]' : '[ ]';

	console.log(`  ${iconAnalyst} analyst        - ${tieneL1 ? 'paquete inicializado con pedido L1' : 'pendiente de análisis inicial'}`);
	console.log(`  ${iconSpec} spec-writer    - ${tieneSpecs ? 'reglas de dominio especificadas (S1..)' : 'esperando especificación'}`);
	console.log(`  ${iconGherkin} gherkin-writer - ${tieneGherkin ? 'escenarios Gherkin y procedimientos QA listos' : 'esperando Gherkin'}\n`);

	// 2. Fase de implementación
	console.log('Fase de Implementación (worktree compartido):');
	let commitsPorRol = new Map<string, { sha: string; mensaje: string }>();

	if (existsSync(worktree)) {
		const baseSha = baseInfo?.split('\n')[1]?.trim();
		const desde = baseSha || config.branches.integration;
		const shas = git(worktree, 'rev-list', '--reverse', `${desde}..HEAD`).split('\n').filter(Boolean);
		for (const sha of shas) {
			const msg = git(worktree, 'log', '-1', '--format=%s%n%b', sha);
			const matchRol = /^By ([\w-]+)\.$/m.exec(msg);
			if (matchRol) {
				commitsPorRol.set(matchRol[1], { sha: sha.slice(0, 7), mensaje: msg.split('\n')[0] });
			}
		}
	}

	let primerPendiente = true;
	for (const rol of config.roles.implementation) {
		const commit = commitsPorRol.get(rol);
		const verdeRuta = join(tmpWorktree, `gate-verde-${rol}`);
		const gateOk = existsSync(verdeRuta);

		if (commit) {
			const detalleGate = gateOk ? '(gate OK)' : '(sin gate verde)';
			console.log(`  [✓] ${rol.padEnd(14)} - commit ${commit.sha} ${detalleGate}`);
		} else if (tieneGherkin && primerPendiente) {
			primerPendiente = false;
			console.log(`  [→] ${rol.padEnd(14)} - en progreso / siguiente rol`);
		} else {
			console.log(`  [ ] ${rol.padEnd(14)} - pendiente`);
		}
	}

	// 3. Pendientes
	const pendingRuta = join(principal, config.paths.pending);
	if (existsSync(pendingRuta)) {
		const lista = readFileSync(pendingRuta, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l && !l.startsWith('#'));
		if (lista.length > 0) {
			console.log('\nEscenarios pendientes en ' + config.paths.pending + ':');
			for (const p of lista) {
				console.log(`  - ${p}`);
			}
		}
	}

	console.log('');
	return 0;
}
