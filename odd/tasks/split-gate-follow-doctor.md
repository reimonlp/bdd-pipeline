# split-gate-follow-doctor
Objective: split the three most complex functions left in `src/` (`gate correrGate` 65, `follow main` 64, `doctor main` 61) without changing what they do. Branch: `refactor/gate-follow-doctor`, from 31b06ce.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con correrGate, follow y doctor» (L1). As in `mutate-debt`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 31b06ce.

## Tasks
- [x] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [x] T2 S1 inline: split `doctor main`.
- [x] T3 S1 inline: split `follow main`.
- [x] T4 S1 inline: split `gate correrGate`.
- [ ] T5 S1 independent verification (the gate's verdicts and its parallel steps: items 3 and 4).

## Log
- L1 (2026-12-23, user): «dale, seguí con correrGate, follow y doctor», after the report of `mutate-debt` named them as the most complex ones left.
- L2 (2026-12-23): measured on 31b06ce, only the lines of each function: `doctor main` 32 mutants, 1 alive; `follow main` 80, 19 alive; `correrGate` 54, 16 alive. `mutate` does not see a branch that no test reaches when its condition has no operator, so `doctor` and the gate also got tests of whole outputs. All pass on the old code. Alive after them, by line of 31b06ce, none with an effect on the result:
  - follow 106 (`force` of a file just listed), 156 twice (how often the record is saved), 201 (`>`: the exact millisecond).
  - gate 780 (`undefined` exits 0 as well), 828 and 937-938 (git asked to restore what did not change), 900 and 902 (a step that ends twice, or a signal to one that already ended).
- L3 (2026-12-23): 880 (the signal reaches the whole group of a cancelled step) was a real gap; its test was added after the split and fails with that mutant.
- L4 (2026-12-23): after the split: check 0, 1222 tests, 423 of acceptance; the three lines left `EXCEPCIONES`.
