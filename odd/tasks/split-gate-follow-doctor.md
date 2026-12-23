# split-gate-follow-doctor
Objective: split the three most complex functions left in `src/` (`gate correrGate` 65, `follow main` 64, `doctor main` 61) without changing what they do. Branch: `refactor/gate-follow-doctor`, from 31b06ce.
Delivery: local commits, one per task; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con correrGate, follow y doctor» (L1). As in `mutate-debt`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes and files are the same as 31b06ce.

## Tasks
- [ ] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [ ] T2 S1 inline: split `doctor main`.
- [ ] T3 S1 inline: split `follow main`.
- [ ] T4 S1 inline: split `gate correrGate`.
- [ ] T5 S1 independent verification (the gate's verdicts and its parallel steps: items 3 and 4).

## Log
- L1 (2026-12-23, user): «dale, seguí con correrGate, follow y doctor», after the report of `mutate-debt` named them as the most complex ones left.
