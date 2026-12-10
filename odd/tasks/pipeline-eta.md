# pipeline-eta
Objective: an accurate ETA for every stage of the pipeline, shown in `status`, `next` and `follow`. Branch: `feat/pipeline-eta` in the worktree `~/Work/bdd-pipeline-worktrees/eta`. Do not touch `~/Work/bdd-pipeline`: the live `bdd-pipeline` binary runs from there while the cv chain works. Runner: `npm test` (vitest + bb) and `npm run check` (tsc).

## Specs
- S1 User request, verbatim: «quiero q integremos una forma de calcular el eta del pipeline en todas sus etapas»
- S2 The scope the user chose, verbatim: «Además, que sea precisa», which is option 2 and therefore includes option 1:
  - Option 1, verbatim: «Una ETA por rol y para la cadena completa en status, next y follow, que se recalcula con lo que lleva el rol en curso. Cubre las 10 etapas y muestra aparte las esperas por vos (preguntas, aprobaciones).»
  - Option 2, verbatim: «Lo anterior y, además, medir el tiempo de cada rol desde que arranca hasta su commit, sin pausas ni esperas por vos, y registrar estimado contra real para que se vea si acierta.»
- S3 Gaps found in the current code (context, not new requirements):
  - `estimacion()`/`minutosPorRol()` in `src/next.ts` measure a role as the gap between consecutive commits (`PAUSA_S` drops long gaps).
  - Only `next` prints the ETA; `follow` compares elapsed time with a passed-in estimate; `status` shows none.
  - Waits for the user (a role's `STATUS: QUESTION`, the specification approval, the design gate) end up inside a role's time or are dropped as pauses.
  - Estimate against actual is recorded nowhere.

## Tasks
- [x] T1 S2 (precise) writer: a durable timing record. For each role run, record when it starts working, when it stops (SubagentStop hook, with its STATUS), and its commit. The active time is the sum of its working intervals; a stop with `QUESTION` (or waiting for an approval) opens a user wait that ends when the role is relaunched. Measure from these records, falling back to the commit gaps for history recorded before them. Record each role's estimate and its actual time. Done in f5b5de2: `src/eta.ts`, hook writes `parada` events to `<tmp>/tiempos.jsonl` (start from the subagent transcript), `next` writes `estimado` events; RED 6 hook + 5 next tests, then GREEN (300 tests).
- [x] T2 S1, S2 (option 1) writer: the ETA per role and for the whole chain (specification and implementation roles, 10 stages) in `status`, `next` and `follow`. It is recalculated with the elapsed time of the role in progress (a role past its median uses its p90, then the elapsed time). User waits are shown apart and not counted as work. Done in d9e15dd: `ESTIMADO:` adds «Lleva N min de trabajo», new `ESPERAS:` line; `status` per-role ETA, `ETA de la cadena:` and `Esperas por vos` lines; `follow` summary ends with the ETA and a waiting line replaces «sin actividad»; RED 4 next + 4 status + 4 follow tests, then GREEN (311 tests).
- [x] T3 S2 (estimate vs actual) inline: a way to see whether the estimates hit, for example the last N runs per role with estimated, actual and error. It goes in `status` or in a subcommand. Done as `bdd-pipeline eta [rol] [--ultimas N]` in src/eta.ts, from the DONE stops' `minutos`/`estimado`/`esperas`; RED 3 (unknown command), GREEN 3, tsc; ccfe006.
- [x] T4 docs: `--help`, the README and the bdd-orchestrator skill reference (`~/.claude/skills/bdd-orchestrator/references/orchestration.md`, only its commands table and the "Lanzar y seguir un rol" step) describe the new output. Done: README rows of next, follow, hook and status (eta's row came with T3); the skill reference's commands table (status, next, follow, new eta) and step 1 of «Lanzar y seguir un rol». There is no `--help` flag: the usage lines are the help, and eta's is `uso: bdd-pipeline eta [rol] [--ultimas N]`; commit below.

## Log
- L1 (2026-12-09): «quiero q integremos una forma de calcular el eta del pipeline en todas sus etapas»
- L2 (2026-12-09): to «¿Qué querés que haga la ETA del pipeline?» the user answered «Además, que sea precisa».
- L3 (2026-12-09, writer evidence): calibration on the cv chain's real data (read-only). Subagent transcripts give each run's start to the second (e.g. hardener 66.0 min by transcript = 66 min by commit gap; qa 5.9 min); a resumed agent (acceptance resumed after ui) stops twice, and the per-agent «first entry after the previous stop» rule splits it into two runs. Merging consecutive commits of one role into one fallback sample was tried and reverted: on real data one ui run absorbed a 222-min design-gate wait and the ui median became ~228 min; the per-commit gap fallback (median ~6) stays as it was.
- L4 (2026-12-10): user «implementemos el eta»; branch rebased on main 4942e8d (one conflict in tests/hook.test.ts: both new describe blocks kept), npm test 394 green after the rebase. The header's «do not touch ~/Work/bdd-pipeline» no longer applies: the stable copy is now a separate worktree.
