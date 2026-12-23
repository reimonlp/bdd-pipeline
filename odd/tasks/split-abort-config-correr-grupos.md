# split-abort-config-correr-grupos
Objective: split four of the most complex functions left in `src/` (`abort main` 21, `config cargarConfig` 21, `mutate-vitest-worker correr` 21, `gate gruposDePasos` 20) without changing what they do. Branch: `refactor/abort-config-correr-grupos`, from 11a446b.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con abort, cargarConfig, correr y gruposDePasos» (L1). As in `split-audit-etas-pasos`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 11a446b.

## Tasks
- [x] T1 S1 inline: measure the mutants of the four functions and cover the survivors.
- [x] T2 S1 inline: split `abort main` and `cargarConfig`.
- [x] T3 S1 inline: split `mutate-vitest-worker correr`.
- [x] T4 S1 inline: split `gate gruposDePasos`.
- [x] T5 S1 independent verification (`abort` deletes work: item 1; every command loads the config and every gate its groups: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con abort, cargarConfig, correr y gruposDePasos», after the report of `split-audit-etas-pasos` named them as the most complex ones left.
- L2 (2026-12-23): measured on 11a446b, only the lines of each function. `abort main` 9 mutants, 7 alive; `cargarConfig` 21, 2 alive; `correr` 21, 9 alive; `gruposDePasos` 14, 6 alive. All four got tests of whole outputs first, which pass on the old code; the worker's use a fake Vitest that logs its calls. After the split, on the changed lines: 5, 4, 21 and 13 mutants; alive, without an effect, three of gate.ts (an empty group runs nothing, and an empty list only saves a `git log`).
- L3 (2026-12-23): the random generator of the differentials of this and the earlier splits was wrong: it lost precision and repeated a cycle of some 10,000 numbers, so most of the cases counted in `split-readers-status-next`, `split-smoke-mutate-init` and `split-audit-etas-pasos` were repeats. Found because faults planted in `abort` and `cargarConfig` were not detected. With it corrected, a fault planted in each of the four is detected, and 11a446b against the split is equal: `abort` 1231 projects, `cargarConfig` 1.1 million configs, the worker 2589 sessions of 6 runs, the gate 649 of 2 or 3 runs (without parallel steps).
- L4 (2026-12-23): the earlier differentials, repeated with the generator corrected: `status` and `audit` 790, gate 450, `init` 613, `acceptance-mutate` 747, `doctor --smoke` 333, `mutate`'s code reader 1 million texts, all equal. `next` and `status` of 025283d against 02ac720 650, equal; against 11a446b they differ only in what bee6f53 fixed.
- L5 (2026-12-23): the independent verifier, with scripts and a generator of its own, found 0 differences in 700 `abort`, 28,559 distinct configs, 1200 worker sessions and 700 gates (parallel steps included). By reading it found one: a `null` in `filtros` or `excluir` of a message to the worker is now an error and was "none" before; the type forbids it and `mutate` never sends it, so it stays. Of its 47 planted faults, 23 got past the tests it ran; tests added for the ones that matter (what `abort` deletes, what the worker remembers between mutants, the order and the mark of a skip in the gate, `reuse` and `paths.tmp` in the config). 13 faults of that kind planted again are all detected, and the tests pass on 11a446b. Left without a test: the ones without an effect or that `mutate` cannot cause.
