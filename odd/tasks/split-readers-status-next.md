# split-readers-status-next
Objective: split the four most complex functions left in `src/` (`mutate enmascararTiposTs` 45, `mutate mascaraDeCodigo` 44, `status datosDeStatus` 40, `next calcularNext` 39) without changing what they do. Branch: `refactor/readers-status-next`, from 58a393d.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con esas cuatro funciones» (L1). As in `split-gate-follow-doctor`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 58a393d.

## Tasks
- [x] T1 S1 inline: measure the mutants of the four functions and cover the survivors.
- [x] T2 S1 inline: split `enmascararTiposTs` and `mascaraDeCodigo`.
- [x] T3 S1 inline: split `datosDeStatus`.
- [x] T4 S1 inline: split `calcularNext`.
- [x] T5 S1 independent verification (the verdicts of `mutate`, and what `next` and `status` give to other projects and to MCP: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con esas cuatro funciones», after the report of `split-gate-follow-doctor` named them as the most complex ones left.
- L2 (2026-12-23): measured on 58a393d, only the lines of each function. `datosDeStatus` 17 mutants, 7 alive; `calcularNext` 32, 6 alive. The two readers of `mutate` have not changed since L8 of `mutate-debt`: their 21 alive are equivalent. `status` and `next` also got tests of whole outputs, since `mutate` does not see a branch whose condition has no operator. All pass on the old code. Alive after them, none with an effect: status 141 (a tab never comes first in a trimmed entry), next 395 twice (size of the buffer), 445 (the group has the pending role, so it is never empty).
- L3 (2026-12-23): differentials of 58a393d against the split. `mutate`: the mask and the mutants of 1117 real files and of 1,020,000 texts cut from real sources or made at random, equal. `next` and `status`: 3762 random projects (packages, gates, parallel groups, skips, reopen, records), comparing data, text, files and refs: equal but for the clock (the milliseconds of a gate step, and runs that crossed a minute). A planted difference is detected.
- L4 (2026-12-23): T5, independent verifier: clean. 4,020,000 inputs of the reader and 1300 projects of its own. One difference, corrected: with a config without `roles.handoff`, where `next` fails in both, the estimate was no longer recorded before the failure. Four faults it planted passed the tests: the package in both checkouts, a skip that leaves no commit, the wait for the approval in a parallel group, and a skip with a branch open; each has its test now, seen to fail with its fault and to pass on 58a393d.
- L5 (2026-12-23): after L4: 738 more random projects, some without `handoff`, all equal; check 0, 1250 tests, 423 of acceptance.
- L6 (2026-12-23): found, also in 58a393d, not fixed: `next` with a pointer to a package that is not on disk ends with a bare `ENOENT` error, where `status` says that the package does not exist; and `cargarConfig` accepts a config without `roles.handoff`, with which `next` and `status` fail with a `TypeError`.
- L7 (2026-12-23, user): «corregí los dos errores y luego merge y push si pasa todo»: the two of L6 are fixed. `next` names the missing package and ends with 1, as before; `roles.handoff` is optional, and one that is not a map of lists is an error on load.
