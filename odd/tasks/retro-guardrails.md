# retro-guardrails
Objective: the environment fixes from the retro of the pipeline-bugs session. Branch `fix/retro-guardrails` from main a6faf87. Delivery: local commits, one per task; push and the CI run need the user's OK. Runner: `npm test`, `npm run check`.

## Specs
- S1 `mutate` trusts a failing suite: «Si la suite ya falla sobre el código original, todos los mutantes "mueren" y el resultado es `MUTACIÓN OK — 100%`». Fix: before the first mutant, run the test command on the original file; if it fails, exit 1 with `bdd-pipeline mutate: la suite falla sin mutantes (exit N): no hay nada que medir` and run no mutant. `acceptance-mutate` stays as is: APS classifies infrastructure failures as `error`, and the gate runs acceptance before mutating (assumption).
- S2 «el progreso de `mutate` no se ve en `progreso.log`»: `mutate` appends one line per mutant to `<tmp>/progreso.log` when the tmp dir exists: `HH:MM mutate <archivo>: i/n mutantes (k muertos, s vivos)`, so `follow` shows it.
- S3 «un mutante que quedó en el código no se detecta» (a SIGKILL skips the restore): `mutate` records the run in `<tmp>/mutando.json` ({pid, archivo, copia}) with a copy of the original, and removes both after restoring. A later `mutate` whose record has a dead pid restores the file first and says `bdd-pipeline mutate: restauré <archivo>, que quedó mutado por una corrida anterior (pid N)`; `doctor` does the same repair and lists it.
- S4 «el repo no tiene ningún guardrail fuera del pipeline»: a GitHub workflow runs `npm run check` and `npm test` on push and pull request.
- S5 CLAUDE.md pointers: config that uses a new option lands after promoting stable; `tests/fixtures/tareas-hogar-agents/` mirrors `templates/agents/`.
- S6 agent memory: `pkill -f` matches its own command line.

## Tasks
- T1 S1 inline — done: RED exit 0 (`MUTACIÓN OK`) with a suite failing on the original; GREEN mutate 10/10, tsc; the baseline shares the deadline and signal handling (the signal test is now interrupted in the baseline run); dec9379
- T2 S2 inline — done: RED no progreso.log; GREEN mutate 12/12 (lines per mutant; none without tmp dir), tsc; 6c795af
- T3 S3 inline — done: RED 3 (doctor did not repair; the next mutate took the killed run's mutant as its original; a live run was not refused); real SIGKILL in the mutate test; record helpers in src/bloqueo.ts; a live record exits 3 (added: overwriting it would lose the copy); GREEN mutate+doctor+bloqueo 52/52, tsc; 0e3c3e1
- T4 S5 S6 inline — done: two CLAUDE.md lines (Rules, Tests); agent memory `pkill-self-match`; docs only, no test; 633fe88
- T5 S4 inline — written: `.github/workflows/ci.yml` (Node 24, babashka 1.13.230, `npm ci`, check, test; APS tests self-skip; acceptance stays out since `acceptance:generate` calls the `bdd-pipeline` on PATH); proof: run 48443644119 green on a9ee834 (362 passed, 9 skipped: the APS-dependent ones), 2m17s

## Log
- L1 (2026-12-09, user): «podemos arreglar todo esto con tdd?» then «dejemos en paz al claude.md global ya bastante le recorte» (retro item 8 out).
- L2 (2026-12-09): retro item 4 corrected: a gate.lock with a dead pid is already taken over (src/bloqueo.ts); only the leftover mutant remains (S3).
