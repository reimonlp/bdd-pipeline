# split-abort-config-correr-grupos
Objective: split four of the most complex functions left in `src/` (`abort main` 21, `config cargarConfig` 21, `mutate-vitest-worker correr` 21, `gate gruposDePasos` 20) without changing what they do. Branch: `refactor/abort-config-correr-grupos`, from 11a446b.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con abort, cargarConfig, correr y gruposDePasos» (L1). As in `split-audit-etas-pasos`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 11a446b.

## Tasks
- [ ] T1 S1 inline: measure the mutants of the four functions and cover the survivors.
- [ ] T2 S1 inline: split `abort main` and `cargarConfig`.
- [ ] T3 S1 inline: split `mutate-vitest-worker correr`.
- [ ] T4 S1 inline: split `gate gruposDePasos`.
- [ ] T5 S1 independent verification (`abort` deletes work: item 1; every command loads the config and every gate its groups: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con abort, cargarConfig, correr y gruposDePasos», after the report of `split-audit-etas-pasos` named them as the most complex ones left.
