// Run as a script by tests/bloqueo.test.ts: takes the gate lock of <tmp> as `A` and, right before its file operation
// number <momento>, lets another process ask for it as `B`. Both stay alive until each has its answer, printed as JSON.
// Without <momento> it is the other process: it asks, leaves its answer and waits to be killed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

const [tmp, momento] = process.argv.slice(2);
const RESPUESTA = join(tmp, '..', 'respuesta-b.json');
const buffer = new Int32Array(new SharedArrayBuffer(4));
const esperarRespuesta = (ms: number) => {
	for (const limite = Date.now() + ms; !fs.existsSync(RESPUESTA) && Date.now() < limite; ) Atomics.wait(buffer, 0, 0, 10);
};
const { tomarBloqueo } = await import('../src/bloqueo.ts');

if (momento === undefined) {
	fs.writeFileSync(`${RESPUESTA}.parcial`, JSON.stringify(tomarBloqueo(tmp, 'B')));
	fs.renameSync(`${RESPUESTA}.parcial`, RESPUESTA);
	setInterval(() => {}, 1000);
} else {
	const fsConPausas = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
	const nombres = ['openSync', 'closeSync', 'writeFileSync', 'readFileSync', 'readdirSync', 'renameSync', 'linkSync', 'rmSync', 'unlinkSync'];
	const originales = nombres.map((nombre) => fsConPausas[nombre]);
	const restaurar = () => {
		nombres.forEach((nombre, i) => (fsConPausas[nombre] = originales[i]));
		syncBuiltinESMExports();
	};
	let operaciones = 0;
	let otro: ReturnType<typeof spawn> | undefined;
	nombres.forEach((nombre, i) => {
		fsConPausas[nombre] = (...args) => {
			if (operaciones++ === Number(momento)) {
				restaurar();
				otro = spawn(process.execPath, [import.meta.filename, tmp], { stdio: 'ignore' });
				// B may have to wait for A: then A goes on without its answer.
				esperarRespuesta(600);
			}
			return originales[i](...args);
		};
	});
	syncBuiltinESMExports();
	const a = tomarBloqueo(tmp, 'A');
	restaurar();
	if (otro) esperarRespuesta(8000);
	const b = fs.existsSync(RESPUESTA) ? JSON.parse(fs.readFileSync(RESPUESTA, 'utf8')) : undefined;
	const dueno = JSON.parse(fs.readFileSync(join(tmp, 'gate.lock'), 'utf8'));
	console.log(JSON.stringify({ interrumpido: otro !== undefined, a, b, pidA: process.pid, pidB: otro?.pid, dueno, archivos: fs.readdirSync(tmp) }));
	otro?.kill('SIGKILL');
}
