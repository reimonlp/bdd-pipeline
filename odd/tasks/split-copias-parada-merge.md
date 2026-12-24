# split-copias-parada-merge
Objective: split the last three of the seven most complex functions of `src/` (`copias llenarCopias` 16, `hook registrarParada` 16, `merge main` 16) without changing what they do. Branch: `refactor/copias-parada-merge`, from f9b23fe.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con llenarCopias, registrarParada y merge main» (L1). As in `split-mutantes-when-transcript-salto`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes, files and git state are the same as f9b23fe.

## Tasks
- [ ] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [ ] T2 S1 inline: split `llenarCopias`.
- [ ] T3 S1 inline: split `registrarParada`.
- [ ] T4 S1 inline: split `merge main`.
- [ ] T5 S1 independent verification (`merge` resets and deletes branches and worktrees: items 1 and 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con llenarCopias, registrarParada y merge main».
