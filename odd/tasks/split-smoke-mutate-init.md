# split-smoke-mutate-init
Objective: split the three most complex functions left in `src/` (`doctor-smoke correrHumo` 37, `acceptance-mutate main` 33, `init main` 31) without changing what they do. Branch: `refactor/smoke-mutate-init`, from bee6f53.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con correrHumo, acceptance-mutate e init» (L1). As in `split-readers-status-next`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as bee6f53.

## Tasks
- [x] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [x] T2 S1 inline: split `init main`.
- [x] T3 S1 inline: split `acceptance-mutate main`.
- [x] T4 S1 inline: split `doctor-smoke correrHumo`.
- [x] T5 S1 independent verification (what `acceptance-mutate` verifies and passes on, the files `init` writes: item 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con correrHumo, acceptance-mutate e init», after the report of `split-readers-status-next` named them as the most complex ones left.
- L2 (2026-12-23): measured on bee6f53, only the lines of each function. `init main` 37 mutants, all killed; `acceptance-mutate main` 30, 5 alive; `correrHumo` 28, measured with new tests whose gates cost nothing (tests/smoke, with real ones, takes a minute a mutant). All three also got tests of whole outputs, and pass on the old code. Alive after them, both without an effect: doctor-smoke 189 twice (size of the buffer).
- L3 (2026-12-23): differentials of bee6f53 against the split, on random projects with fake tools, comparing output, exit code, files and what each tool was called with: `init` 377 projects of 3 runs, `acceptance-mutate` 916 of 2, `doctor --smoke` 649 with the copy each gate saw. All equal. A fault planted in each is detected.
- L4 (2026-12-23): T5, independent verifier: clean. 1560 random projects of `init` and `acceptance-mutate` and 620 of the smoke, of its own. One difference, corrected: with a config without `acceptance.mutationWorkDir`, which fails in both, the error of a feature without values was another. Ten faults it planted passed the tests; each has its test now, seen to fail with its fault and to pass on bee6f53. Left as it is: the message of a role called `__proto__`.
- L5 (2026-12-23): it also reviewed bee6f53, published without that review: its check of `roles.handoff` rejected configs that worked (a comment as a key, a role with `null`). Now it reads only the implementation roles, and names the wrong ones. The docs said that `next` always ends with 1 when the package is missing: only from the `spec-writer` on.
- L6 (2026-12-23): after L4 and L5: 1090 more random projects, some without `mutationWorkDir`, all equal; check, tests and acceptance pass.
