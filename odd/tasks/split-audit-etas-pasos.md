# split-audit-etas-pasos
Objective: split the three most complex functions left in `src/` (`audit main` 27, `status etas` 26, `gate pasosDe` 23) without changing what they do. Branch: `refactor/audit-etas-pasos`, from 8c1ee28.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con audit, etas y pasosDe» (L1). As in `split-smoke-mutate-init`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 8c1ee28.

## Tasks
- [ ] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [ ] T2 S1 inline: split `audit main`.
- [ ] T3 S1 inline: split `status etas`.
- [ ] T4 S1 inline: split `gate pasosDe`.
- [ ] T5 S1 independent verification (what every gate runs and what it reuses: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con audit, etas y pasosDe», after the report of `split-smoke-mutate-init` named them as the most complex ones left.
