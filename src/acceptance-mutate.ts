// bdd-pipeline acceptance-mutate <feature> [--level hard|soft|full] [--workers n]
// Runs the APS gherkin-mutator on one feature with the persistent runner adapter
// (src/acceptance-runner-worker.ts) and the project's equivalence filter.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderEntrada } from './acceptance/mutation-equivalence.ts';
import { BUNDLE_RUNTIME, ENTRADA_RUNTIME, renderEntradaRuntime } from './acceptance/mutation-runtime.ts';
import { cargarConfig, sinTilde } from './config.ts';

const ENTRADA = 'tmp/mutation-equivalence-entry.ts';

const FILTRO = fileURLToPath(new URL('../clj/mutation-filter.clj', import.meta.url));
// APS splits --runner-worker on whitespace: the bdd-pipeline path must not contain spaces.
const WORKER = fileURLToPath(new URL('./acceptance-runner-worker.ts', import.meta.url));

export function main(args: string[]): number {
	const config = cargarConfig();
	const { acceptance } = config;
	const featureArg = args.find((arg) => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--level' && args[args.indexOf(arg) - 1] !== '--workers');
	if (!featureArg) {
		console.error(`uso: ${config.commands.acceptanceMutate} <feature> [--level hard|soft|full] [--workers n]`);
		return 2;
	}
	const featurePath = featureArg.includes('/') ? featureArg : join(acceptance.featuresDir, featureArg);
	const stem = basename(featurePath).replace(/\.feature$/, '');
	const rest = args.filter((arg) => arg !== featureArg);
	const withDefault = (flag: string, value: string) => (rest.includes(flag) ? [] : [flag, value]);

	const [generar, ...generarArgs] = acceptance.generateCommand;
	const build = spawnSync(generar, generarArgs, { stdio: 'inherit' });
	if (build.status !== 0) return build.status ?? 1;

	// The filter is bdd-pipeline's shim bound to the project's equivalence module (TypeScript
	// that may import without extensions): bundle both once. The bundle path is the seam
	// mutation-filter.clj reads.
	mkdirSync('tmp', { recursive: true });
	writeFileSync(ENTRADA, renderEntrada(resolve(acceptance.equivalenceModule)));
	const bundle = spawnSync(
		'npx',
		['esbuild', ENTRADA, '--bundle', '--platform=node', '--format=esm', '--log-level=warning', '--outfile=tmp/mutation-equivalence.mjs'],
		{ stdio: 'inherit' }
	);
	if (bundle.status !== 0) return bundle.status ?? 1;

	if (acceptance.mutationRunner === 'in-process') {
		// Bundled so the project's TypeScript (imports without extensions) loads in plain Node; its packages stay external.
		writeFileSync(ENTRADA_RUNTIME, renderEntradaRuntime(resolve(acceptance.stepsModule)));
		const runtime = spawnSync(
			'npx',
			['esbuild', ENTRADA_RUNTIME, '--bundle', '--platform=node', '--format=esm', '--packages=external', '--log-level=warning', `--outfile=${BUNDLE_RUNTIME}`],
			{ stdio: 'inherit' }
		);
		if (runtime.status !== 0) return runtime.status ?? 1;
	}

	const result = spawnSync(
		'bb',
		[
			'--config', sinTilde(config.tools.apsBbEdn),
			'-f', FILTRO,
			'--feature', featurePath,
			'--work-dir', join(acceptance.mutationWorkDir, stem),
			'--generated-dir', acceptance.generatedDir,
			'--runner-worker', `node ${WORKER}`,
			...withDefault('--workers', String(acceptance.mutationWorkers ?? 4)),
			...withDefault('--status-interval', '30s'),
			...withDefault('--timeout', '30m'),
			...rest
		],
		// The worker reads the same config.
		{ stdio: 'inherit', env: { ...process.env, ACCEPTANCE_FEATURE: stem, BDD_PIPELINE_CONFIG: config.archivo } }
	);
	return result.status ?? 1;
}
