# split-audit-etas-pasos
Objective: split the three most complex functions left in `src/` (`audit main` 27, `status etas` 26, `gate pasosDe` 23) without changing what they do. Branch: `refactor/audit-etas-pasos`, from 8c1ee28.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con audit, etas y pasosDe» (L1). As in `split-smoke-mutate-init`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 8c1ee28.

## Tasks
- [x] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [x] T2 S1 inline: split `audit main`.
- [x] T3 S1 inline: split `status etas`.
- [x] T4 S1 inline: split `gate pasosDe`.
- [x] T5 S1 independent verification (what every gate runs and what it reuses: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con audit, etas y pasosDe», after the report of `split-smoke-mutate-init` named them as the most complex ones left.
- L2 (2026-12-23): measured on 8c1ee28, only the lines of each function. `audit main` 23 mutants, 13 alive; `status etas` 25, 7 alive; `gate pasosDe` 13, 1 alive. All three got tests of whole outputs first, which pass on the old code. After the split, on the changed lines: 37, 28 and 13 mutants, one alive without an effect (the `false` of a type in audit.ts). `leerPrimero` moved from status.ts to sistema.ts, since audit reads the pointer the same way.
- L3 (2026-12-23): differentials of 8c1ee28 against the split on random projects: `status` and `audit` 2292, all equal; `gate` 2398 of 2 or 3 runs without steps at the same time, all equal in output, exit code, files and recorded fingerprints' use. With parallel steps the order of what runs at once differs, and 8c1ee28 against itself differs as often (5 of 498). Three faults planted in the texts, the waits and the batch order: two are detected; `activo > 1` for `>= 1` is not (it needs exactly one minute), and a test covers it.
- L4 (2026-12-23): T5, independent verifier: clean. 1400 random projects of `audit` and `status` and 1100 of the gate, of its own; the only one that differs has parallel steps, and differs in 8c1ee28 against itself. Left as they are: with a config without `paths.tmp`, `roles.withSurface` or `acceptance.featuresDir`, which ended with 1 and still does, the message of `audit` can be another. Six of the 25 faults it planted passed the tests; each has its test now, seen to fail with its fault and to pass on 8c1ee28.
