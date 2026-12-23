# mutate-debt
Objective: pay the technical debt of `src/mutate.ts` found by the audit of 1a4e955. Branch: `refactor/mutate-main`.
Delivery: local commits, one per task, «en una rama y sin publicar»; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
The quotes are the plan and the debt list the user accepted (L1).
- S1 «Medir la mutación de `mutate.ts` y cubrir los huecos, porque dividirlo sin tests confiables es arriesgado.» Accepted when every survivor has a test that kills it or a written reason (equivalent mutant).
- S2 «Dividir su `main` en partes, sin cambiar lo que hace.» Accepted when the tests that existed before pass unedited, a differential run against 1a4e955 gives the same output, exit code and files, and no part of `main` exceeds the cap of S3 (L6).
- S3 «Agregar al gate un tope de complejidad para que no vuelva a crecer.»
- S4 «Corregir los cinco puntos menores»:
  - S4.1 «`--skip-baseline`: con un `--timeout` más corto que la suite todavía puede dar 100 % falso.»
  - S4.2 «`--fresh`: si un mutante sobrevive, no se borra de los muertos ya registrados.»
  - S4.3 «Procesos abiertos: si se mata `mutate` a la fuerza, sus procesos de Vitest siguen corriendo.»
  - S4.3b (found while measuring, L5) A signal that reaches only `mutate`, as Ctrl+C does, stops it, and no run it cuts counts as a kill.
  - S4.4 «Carpetas en `/tmp`: cada gate lanzado por MCP que tarda más de 2 minutos deja una sin borrar. Con los restos de tests interrumpidos, hoy suman 153 MB.»
  - S4.5 «Documentación: `--related` no figura en `docs/`.»

## Tasks
- [x] T1 S1 inline: the tests that fail when another run works at the same time (they kill mutants that are alive). 7aef60e; with noise in /tmp the old code failed 3 of 3 runs, the new one none; 1035 tests passed.
- [x] T2 S1 inline: measure `src/mutate.ts` and cover the survivors (L8, L9).
- [x] T3 S2 inline: split `main` (L12).
- [x] T4 S3 inline: the complexity cap in this repo's gate (L6, L7). It fails for a new function of 11 and for a listed one that grows by one.
- [x] T5 S4 inline: the five minor points: S4.1 and S4.2 470c878, S4.3 and S4.3b 9e02e73, S4.4 9395d80, S4.5 8d7ec3e, the quotes of L11 9b92f58. Each test was seen to fail without its fix. On 9b92f58: check 0, 1181 tests, 423 of acceptance, no new folder in /tmp, and the differential of L12 still equal in the 91 runs.
- [x] T6 independent verification before proposing the merge (S2 and S4 touch the verdicts and exit codes other projects use). One blocker, corrected in 7cf01da; its recheck is clean (L13, L16). On 7cf01da: check 0, 1189 tests, 423 of acceptance.

## Log
- L1 (2026-12-22, user): «hay deuda tecnica por arreglar?», and to the plan in the answer: «si, arrancá con ese plan».
- L2 (2026-12-22): order kept from the plan, measure first. The measurement runs on a clone: `mutate` writes the original back when it ends, and would overwrite edits made here meanwhile.
- L3 (2026-12-22): the unit suite, unmutated, run three times at once: one of the three failed `las copias de los workers se borran al terminar`, which lists the shared temp folder. This repo's gate runs three workers, so that test killed live mutants (it was the recorded killer in a trial of six). `tests/copias.test.ts` has the same check. Hence T1.
- L4 (2026-12-22): found, not in the plan: `--runner vitest` ignores the test files named in `--test-command` and runs every spec of the project.
- L5 (2026-12-23): found while measuring: since 3fdc437 each test command has a process group of its own and `mutate` ignored the signal on purpose, waiting for the command to die of it. A signal that reaches only `mutate` (Ctrl+C) did not stop it, and Vitest, which answers SIGTERM with an exit code, had the mutant recorded as killed. Fixed with S4.3, since it is the same code.
- L6 (2026-12-23): the first text of S2's acceptance asked the cap of every function of the file. S2 is about `main`; the scanners outside it (`enmascararTiposTs` 45, `mascaraDeCodigo` 44 and five more) keep their number as a cap of their own (S3).
- L7 (2026-12-23): the cap test only fails upwards. Asking for the exact numbers would make it fail for a function that a mutant simplified (`return undefined`), a false kill.
- L8 (2026-12-23): code reader, lines 77-325: 21 mutants alive, none with an observable effect on valid code: reads one past the end, conditions that repeat a check made elsewhere (`invalido`, the `<<`), `p + 2` that only matters for `a<>`, `literal(i, i ± 1)` over a text that is not an operator. Equivalent.
- L9 (2026-12-23): the measurement of 1a4e955 ended: 557 mutants, 425 killed, 132 alive. The new tests (they pass on that code unedited) kill all but these, by line of 1a4e955:
  - Same result on any input: the 21 of L8; 330 (git fails without a word in stderr); 576, 579 `force`, 602 `<=`, 612 (the key moves by a constant); 661 (a run cut by its limit has no status); 745 (one run at a time per worker); 899-905 (an option written last without its value); 1121 (`resolve` twice); 1160, 1163 (a path outside the repo is not in the copy); 1201, 1338 (an empty list); 1015, 1026, 1059, 1454 (`undefined` exits 0 as well).
  - Only when or how fast something is done: 986-989 and 997 (when the records are saved), 1186 (threads of each Vitest), 1238 (a copy for one mutant), 1215 and 1244 (a baseline as long as the limit, to the millisecond).
  - 1288: the next run is cut by the same signal.
  - 1214 and 1236, the automatic limit (`5 × baseline`, from 30 s): only a suite of more than 6 s shows it; T3 leaves it in a function of its own with a direct test.
- L10 (2026-12-23): two tests checked nothing: `--no-lcov` ran when the report was already older than the source, and no test at all used `--max`.
- L11 (2026-12-23): found, not in the plan: a quote inside a word of the test command (`--grep='a b'`, `--project="unit"`) reached the command with its quotes, or cut in two, since 9eb6c07 started simple commands without a shell. Fixed in a commit of its own in T5.
- L12 (2026-12-23): `main` went from a complexity of 238 to parts of 10 at most. The 317 tests of both files pass unedited, and a differential against 1a4e955 (76 runs in the same folder: options, records of earlier runs, git, copies, Python, a fake and the real Vitest, signals, deadline; 15 more with real test commands) gave the same output, exit code and files in all. A planted difference is detected. With Vitest the order of the test files had to be fixed: in parallel it changes from run to run, also with the old code against itself.
- L13 (2026-12-23): T6, first pass on 7f9cb77 by an independent verifier: no difference between the old `main` and its parts, and one blocker in 9e02e73: with `--runner vitest`, a signal during the start-up or with idle workers ended `mutate` with a Node stack and left its record and its copy. Corrected in 7cf01da with S4.2 for LCOV; each test was seen to fail without it. The recheck is limited to that blocker.
- L14 (2026-12-23): the differential after 7cf01da: 75 of 76 runs equal. The other one, two workers of Vitest, counts one run of the tests more or less; the old code against itself does too (2 of 5 times): it depends on which worker gets there first.
- L15 (2026-12-23): minor points of the verifier left as they are: `--project='mi unidad'` (a quoted value with a space) loses the quick run, with a line that says so and the right score, and fails with `--runner vitest`, both also before; `nohup mutate` now ends with a SIGHUP, as `docs/commands.md` says; Vitest's own temp folder stays after a signal, as with Vitest alone; the cap does not see an anonymous default export.
- L16 (2026-12-23): the recheck on 7cf01da, with the verifier's own reproduction: clean. Every signal during the start-up, the baseline, a run or with idle workers ends with 128 + n and leaves nothing; the edits made after an interrupted run survive; 14 normal scenarios give the same as 1a4e955. A signal that arrives once the last mutant is decided gives the whole report with its normal exit code, as before.
