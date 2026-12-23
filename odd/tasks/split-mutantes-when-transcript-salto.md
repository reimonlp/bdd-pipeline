# split-mutantes-when-transcript-salto
Objective: split the four most complex functions left in `src/` (`mutate generarMutantes` 18, `config validarWhen` 17, `eta inicioDelTranscript` 17, `salto evaluarSalto` 17) without changing what they do. Branch: `refactor/mutantes-when-transcript-salto`, from e00c2e8.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con esas cuatro funciones» (L1). As in `split-abort-config-correr-grupos`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as e00c2e8.

## Tasks
- [ ] T1 S1 inline: measure the mutants of the four functions and cover the survivors.
- [ ] T2 S1 inline: split `generarMutantes`.
- [ ] T3 S1 inline: split `validarWhen` and `evaluarSalto`.
- [ ] T4 S1 inline: split `inicioDelTranscript`.
- [ ] T5 S1 independent verification (every command loads the config, the gate and `skip` share the rule of a skip, and every project's mutation its mutants: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con esas cuatro funciones», after the report that named `generarMutantes`, `validarWhen`, `inicioDelTranscript` and `evaluarSalto` as the first batch.
