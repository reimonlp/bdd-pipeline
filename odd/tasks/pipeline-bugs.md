# pipeline-bugs
Objective: fix the six bdd-pipeline bugs found by the first self-hosted run (init-trailer), directly on a branch, then promote the stable copy. Branch: `fix/pipeline-bugs` (from main b49ae59). Delivery: exception-ok (local repo, no PRs; one commit per bug, merge to main is the user's call), forecast ~700 authored lines. Runner: `npm test` (bb + vitest unit), `npm run acceptance`, `npm run check` (tsc).

## Specs
- S1 An empty list of acceptance tests runs every generated test. With every feature pending, `{{implementedTests}}` expands to nothing and `vitest run --project acceptance` runs all generated tests, pending ones included (core's gate looped 3 times on «Paso no soportado»). Fix: a gate step whose command uses `{{implementedTests}}` or `{{packageTests}}` and that expands to an empty list is skipped and logged, instead of running unfiltered. The workaround in this repo's `bdd-pipeline.config.json` goes away.
- S2 The unit tests leave their temporary directories in `/tmp`. ~12.000 `bdd-pipeline-tests-*` directories filled the inodes, and with `/tmp` full the suite failed for every mutant, so mutation reported false kills. Fix: every directory the tests create is removed when the test file ends; same for the acceptance world's `bdd-pipeline-acceptance-*`.
- S3 A gate cut short leaves a mutant in the source, and the hook's gate outlives the agent's watchdog. Twice the hardener was killed by «Agent stalled: no progress for 600s» while its SubagentStop hook ran the gate; the gate died and left `src/config.ts` mutated. Fix: (a) `mutate` restores the original file when it gets SIGTERM, SIGINT or SIGHUP; (b) the hook runs the gate with a time budget (`hook.gateMinutes`); past it, the hook stops the gate, logs it, and lets the role stop so the orchestrator runs the gate (assumption: default budget 8 min, under the 10-min watchdog).
- S4 The mutator mutates text inside strings. Examples: `'bdd-pipeline'` → `'bdd+pipeline'`, the `<date>` of a template literal → `<=date>`, the `-` of a regex class `[\w.:-]`. Fix: mutants only at code positions; text inside string, template and regex literals and comments is skipped (template `${…}` expressions are code).
- S5 The gate mutates the whole changed file, not the feature's changes. `init.ts` carried 107 mutants and the hardener wrote ~60 tests for code the feature never touched. Fix: `mutate <file> --since <ref>` keeps only mutants on lines added or changed since `<ref>`; the gate exposes `{{featureBase}}` and this repo's `mutate` step uses it.
- S6 Nobody writes the package's traceability, and audit reads it from the wrong checkout. No agent template mentions `### Traceability`, but audit C4 requires `- S#: …` lines; audit reads the package from the main checkout, so before sync it misses the worktree's edits. Fix: gherkin-writer writes the traceability lines (S# → feature and scenarios) and its gate checks `traceability`; audit reads the package from the worktree when it is there (assumption: gherkin-writer owns it because it already maps S# to scenarios).

## Tasks
- T1 S1 inline — pending
- T2 S2 inline — pending
- T3 S3 inline — pending
- T4 S4 inline — pending
- T5 S5 inline — pending
- T6 S6 inline — pending
- T7 promote stable — pending (user's call)

## Log
- L1 (2026-12-09, user): «arreglemos los bugs primero» — answer to the init-trailer report listing six findings; approach chosen: «Directo + promover».
- L2 (2026-12-09): code located. S1 `valores` in src/gate.ts:111; S2 `directorioTemporal` in tests/apoyo.ts:10 and `createWorld` in acceptance/steps/world.ts; S3 `main` in src/mutate.ts:103 (restore only in `finally`) and `correrGate` in src/hook.ts:89 (spawnSync without timeout); S4 `generarMutantes` src/mutate.ts:36 (line-based quote counting, no backticks or regex); S5 `pasosDe` perChangedFile src/gate.ts:191; S6 `trazabilidadCompleta` src/gate.ts:327, audit package path src/audit.ts:57, templates/agents/gherkin-writer.md step 7.
