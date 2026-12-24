# split-copias-parada-merge
Objective: split the last three of the seven most complex functions of `src/` (`copias llenarCopias` 16, `hook registrarParada` 16, `merge main` 16) without changing what they do. Branch: `refactor/copias-parada-merge`, from f9b23fe.
Delivery: local commits; merge and push need the user's OK. Runner: `npm run check`, `npm test`, `npm run acceptance`.

## Specs
- S1 «dale, seguí con llenarCopias, registrarParada y merge main» (L1). As in `split-mutantes-when-transcript-salto`: the survivors of the mutation of each function get a test or a written reason first; then each part is 10 or less, its line leaves `EXCEPCIONES`, the tests that existed pass unedited, and output, exit codes, files and git state are the same as f9b23fe.

## Tasks
- [x] T1 S1 inline: measure the mutants of the three functions and cover the survivors.
- [x] T2 S1 inline: split `llenarCopias`.
- [x] T3 S1 inline: split `registrarParada`.
- [x] T4 S1 inline: split `merge main`.
- [x] T5 S1 independent verification (`merge` resets and deletes branches and worktrees: items 1 and 3).

## Log
- L1 (2026-12-23, user): «dale, seguí con llenarCopias, registrarParada y merge main».
- T1: mutants of the three functions on f9b23fe with its tests: `llenarCopias` 8 of 13 killed, `merge main` 7 of 15, `registrarParada` 11 of 14. The survivors were the size of git's output, the folders of a copy, the exit code of every refusal of `merge`, and the record of a stop of another agent or role. The new tests cover them, except two that change nothing: the parent of a copy always exists (the option is gone) and `return 0` against `undefined` at the end of `merge`, which exit the same.
- T2, T3, T4: parts of 10 or less; the three lines left `EXCEPCIONES`. The refusals of `merge` are thrown with the same text, which cli.ts prints on stderr with exit 1. 25 mutants in the changed lines, none survives. The new tests also pass on the code of f9b23fe.
- Differentials against f9b23fe, 0 differences: `copiasDelProyecto` 4,281 random projects, `registrarParada` 16,137 records, `merge` 892 sets of branches with their whole git state. Of 49 planted faults the tests miss two that change nothing (`merge --abort` before `reset --hard`; an open wait in a run that is DONE).
- T5: independent verification: 0 differences in 7,580 cases of its own and in the MCP tool. One blocker, in a new test: `git branch --format` follows the user's `branch.sort`, so the order of the branches changed with the second of each commit; `for-each-ref` does not, and the same slip in tests/abort.test.ts is fixed too. The whole unit suite passes with another git config. The gaps it named got a test: the order of the refusals, a conflict in the first role, an error while the records are gathered (the role keeps its worktree and branch), a link among the files each copy has of its own, and the order of the keys of a stop.
- Found, the same as in f9b23fe and left as is: when the folder of a role's worktree was deleted by hand, `merge` integrates it and says OK, but its branch stays, since git still counts it as checked out there; `gate` ends in a raw EISDIR when tmp/tiempos.jsonl is a folder.
