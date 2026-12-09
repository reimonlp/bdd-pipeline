# retro-fixes
Objective: apply the seven fixes of the 2026-12-09 retro of the cv portfolio-one-pager run. Branch: `feat/retro-fixes` here; `master` in /home/reimon/.t3/projects/cv; the skill in ~/.gemini/antigravity-cli/skills/bdd-orchestrator. Delivery: ask-on-risk, forecast ~350 authored lines. Runner: `npm test` (vitest + bb) and `npm run check` (tsc) here; `npm test` in cv.

## Specs
- S1 (cv) «El check de CRAP no falla nunca»: the gate's crap step runs `crapper --threshold 10` with the coverage of the `node --test` core tests, so a CRAP above 10 fails the gate.
- S2 (cv) «Los errores de layout aparecen recién en qa»: «sumar `npm run qa` (unos 25 s) al gate de ui».
- S3 (bdd-pipeline) «`bdd-pipeline` no sabe hacer retrabajo»: «un `bdd-pipeline reopen <rol>` que mueva la base para que `next` retome desde ese rol, y una sección de retrabajo en `references/orchestration.md`».
- S4 (bdd-pipeline) «Nadie puede sacar features de `pendientes.txt` en el momento justo»: proposed «que el gate saque solo los features cuyos tests generados pasan». Assumption: the gate only measures (it never commits), so the gate lets every implementation role with a surface edit the pending file instead.
- S5 (skill) «No se vio el progreso de los roles»: «que el paso de lanzar un rol sea siempre "en segundo plano + Monitor sobre `tmp/progreso.log`"».
- S6 (bdd-pipeline) «`next` pide `Co-Authored-By` y contradice tu regla»: «que no se imprima cuando el trailer es `By <rol>.`».
- S7 (bdd-pipeline + cv) «La mutación completa se quedó sin memoria»: «un `mutation.workers` en la config»; cv sets 2.

## Tasks
- T1 S1 inline, cv — done: RED crapper --threshold 9 exit 2; GREEN step exit 0 (caseFrames 10.0 at 100%); cv 44ed7fd
- T2 S2 inline, cv — done: ui gate steps test + e2e (npm run build && npm run qa); cv 44ed7fd
- T3 S3 inline — done: RED 2 reopen tests, GREEN 30/30 next+abort; feb679b; rework section in the skill's references/orchestration.md
- T4 S4 inline — done: RED pending-file test (outside-surface test green before and after); eded39f
- T5 S5 inline, skill — done: SKILL.md execution step + decision row, references/orchestration.md «Lanzar y seguir» (no git there; backup in the session scratchpad)
- T6 S6 inline — done: RED signature test, GREEN 25/25; 0dca470
- T7 S7 inline — done: RED 2 tests, GREEN 34/34; c7224a2 (named acceptance.mutationWorkers, next to mutationRunner); cv 5eb6202 sets 2

## Log
- L1 (2026-12-09, user): «quiero todas» (answer to «¿Arranco por el 1 y el 2?» after the retro list S1–S7).
- L2 (2026-12-09): all seven done. bdd-pipeline npm test 280/280 + bb 8 tests, tsc clean; cv bdd-pipeline doctor OK and next prints no Firma line. Differential check covered by the tests that pin previous behavior (default 4 workers, Co-Authored-By signature, file outside surface fails, finished chain without reopen). Not pushed.
