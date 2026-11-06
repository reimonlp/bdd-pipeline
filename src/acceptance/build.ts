// bdd-pipeline generate — for each feature in `acceptance.featuresDir`: parse it
// to IR with the APS gherkin-parser and write its entrypoint in
// `acceptance.generatedDir`, plus the runtime module the entrypoints import.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargarConfig, sinTilde } from '../config.ts';
import { generate, renderRuntime } from './generator.ts';

export function main(): number {
	const config = cargarConfig();
	const { featuresDir, generatedDir, generatedSuffix, stepsModule } = config.acceptance;
	const irDir = join(generatedDir, 'ir');

	rmSync(generatedDir, { recursive: true, force: true });
	mkdirSync(irDir, { recursive: true });

	const features = readdirSync(featuresDir).filter((name) => name.endsWith('.feature')).sort();
	for (const name of features) {
		const irPath = join(irDir, name.replace(/\.feature$/, '.json'));
		execFileSync('bb', ['--config', sinTilde(config.tools.apsBbEdn), 'gherkin-parser', join(featuresDir, name), irPath], { stdio: 'inherit' });
		generate(irPath, generatedDir, { featuresDir, generatedSuffix });
	}
	writeFileSync(join(generatedDir, 'runtime.ts'), renderRuntime(generatedDir, stepsModule));
	console.log(`acceptance: ${features.length} features generados en ${generatedDir}`);
	return 0;
}
