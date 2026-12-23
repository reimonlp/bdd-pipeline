# split-mutantes-when-transcript-salto
Objective: split the four most complex functions left in `src/` (`mutate generarMutantes` 18, `config validarWhen` 17, `eta inicioDelTranscript` 17, `salto evaluarSalto` 17) without changing what they do. Branch: `refactor/mutantes-when-transcript-salto`, from e00c2e8.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con esas cuatro funciones» (L1). As in `split-abort-config-correr-grupos`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as e00c2e8.

## Tasks
- [x] T1 S1 inline: measure the mutants of the four functions and cover the survivors.
- [x] T2 S1 inline: split `generarMutantes`.
- [x] T3 S1 inline: split `validarWhen` and `evaluarSalto`.
- [x] T4 S1 inline: split `inicioDelTranscript`.
- [x] T5 S1 independent verification (every command loads the config, the gate and `skip` share the rule of a skip, and every project's mutation its mutants: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con esas cuatro funciones», after the report that named `generarMutantes`, `validarWhen`, `inicioDelTranscript` and `evaluarSalto` as the first batch.
- T1: mutants of the four functions on e00c2e8 with the tests of e00c2e8: `validarWhen` 20 of 20 killed, `generarMutantes` 20 of 20, `inicioDelTranscript` 4 of 8 (its two `>` , its `&&` and the `!==` of the descriptor), `evaluarSalto` 15 of 19 (its three `>` and the `false` of the empty rule). The new tests cover the eight. After the split, with the new tests: 51 mutants in the changed lines (config 11, eta 7, salto 17, mutate 16), none survives.
- T2, T3, T4: the largest parts are `validarWhen` and `evaluarSalto` with 8; the four lines left `EXCEPCIONES`. The new tests also pass on the code of e00c2e8.
- Differentials against e00c2e8, 0 differences: `generarMutantes` 1,884 real files and 4.2 million random sources, `validarWhen` through `cargarConfig` 286,526, `inicioDelTranscript` 203,116, `evaluarSalto` 4.3 million once the text of one TypeError is normalised (below). Ten faults planted in the parts: the differentials see the ten; the tests saw seven, and the three of `generarMutantes` (the mask of the later lines, a return before a tab, a star with nothing on its left in JavaScript) got a test.
- T5: independent verification, no blockers. Its own differentials (about a million cases) and 259 runs of the CLI per version give the same output, exit code and commits. Of its 58 planted faults the tests missed 18: 6 change nothing that a config or a transcript can reach, 11 got a test, and one stays out on purpose (`when: null` ends in a raw TypeError; the test asks that it is refused, not with which words).
- What the split does change, only with a config that was already broken: `roles.skippable.<rol>.untouched` that is not a list still ends `skip` with a TypeError and exit 1, but its text names `rutas` and not `regla.untouched`. A `maxChangedLines` that is not a number, a count of lines that is NaN or a `whenStepsPass` that is not a list also give another result, and cannot arrive: the config refuses the first and the last, and both counters leave NaN out.
- Found, the same as in e00c2e8 and left as is: `mutate` gives no mutants for a JavaScript line that starts with `#`, meant for shell comments, so private fields and methods have none; `return a;` in a file with CRLF has no return mutant; a Python `return<TAB>x` has one with column -1, a label only; the config does not check that `untouched` is a list, nor that `when` is not null.
