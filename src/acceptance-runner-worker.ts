// Persistent APS runner adapter (mutator-spec.md): one JSON line per job on
// stdin, one JSON line per answer on stdout, diagnostics on stderr. Runs the
// generated acceptance test of the feature against the mutated IR (ACCEPTANCE_IR),
// with the project's acceptance.runCommand.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig } from './config.ts';

type Job = { id: string; feature_json: string; generated_dir: string; timeout?: string };

export function parseTimeoutMs(timeout: string | undefined): number {
	const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(timeout ?? '');
	if (!match) return 60_000;
	const factor = { ms: 1, s: 1000, m: 60_000 }[match[2] ?? 's']!;
	return Number(match[1]) * factor;
}

function runJob(feature: string, comando: string[], sufijo: string, job: Job): Promise<{ outcome: string; output: string; error: string }> {
	return new Promise((done) => {
		const testFile = `${job.generated_dir}/${feature}${sufijo}`;
		const [programa, ...args] = comando;
		const child = spawn(programa, [...args, testFile], {
			env: { ...process.env, ACCEPTANCE_IR: resolve(job.feature_json) },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		child.stdout.on('data', (chunk) => (output += chunk));
		child.stderr.on('data', (chunk) => (output += chunk));
		const timer = setTimeout(() => child.kill('SIGKILL'), parseTimeoutMs(job.timeout));
		child.on('error', (error) => {
			clearTimeout(timer);
			done({ outcome: 'infrastructure_error', output, error: String(error) });
		});
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			if (signal) return done({ outcome: 'infrastructure_error', output, error: `señal ${signal}` });
			done({ outcome: code === 0 ? 'test_success' : 'test_failure', output, error: '' });
		});
	});
}

function main(): void {
	const feature = process.env.ACCEPTANCE_FEATURE;
	if (!feature) {
		console.error('acceptance-runner-worker: falta ACCEPTANCE_FEATURE (stem del feature)');
		process.exit(2);
	}
	const { acceptance } = cargarConfig();
	const lines = createInterface({ input: process.stdin });
	const pending: Promise<void>[] = [];
	lines.on('line', (line) => {
		if (!line.trim()) return;
		const job = JSON.parse(line) as Job;
		const started = process.hrtime.bigint();
		console.error(`worker: ${job.id}`);
		pending.push(
			runJob(feature, acceptance.runCommand, acceptance.generatedSuffix, job).then((result) => {
				const duration = Number(process.hrtime.bigint() - started);
				process.stdout.write(JSON.stringify({ id: job.id, ...result, duration }) + '\n');
			})
		);
	});
	lines.on('close', () => void Promise.all(pending));
}

// Run as a program (APS spawns it); importing it only exposes parseTimeoutMs.
if (realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1] ?? ''))) main();
