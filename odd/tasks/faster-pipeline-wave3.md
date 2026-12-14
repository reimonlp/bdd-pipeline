# faster-pipeline-wave3
Objective: finish the items of the optimization audit (`tmp/optimizaciones-pendientes.md`, gitignored) that commits 9eb6c07, 2403cac, 01fb4fe and 276c00a left open. Branch: `feat/faster-pipeline-wave3`. Delivery: ask-on-risk, forecast ~700 authored lines. Runner: `npm run check`, `npm test` (bb + vitest unit), `npm run acceptance`.

## Specs
Each spec quotes its item of the audit; numbers are the audit's.
- S1 (#36) «Agrupar `["check", "test:clj", "test:unit:related"]` (y `["check", "dryer", "test:clj", "test:unit:related"]` en `cleaner`, `["check", "test:clj", "test:unit"]` en `hardener`).»
- S2 (#44) «Configurar un `sequencer` mínimo en `vitest.config.ts` (…) que lance primero los archivos más lentos (`mutate`, `gate`, `hook`, `next`, `follow`)».
- S3 (#41) «Cuando `fecha === undefined`, crear una vez por worker un repo plantilla por rama en `tmpdir()` y copiarlo con `cpSync(plantilla, repo, { recursive: true })` (0 spawns de git!).»
- S4 (#42) «Recortar esperas fijas y polling lento en los tests más pesados» (follow, hook, bloqueo, mutate).
- S5 (#35) «`skip` llama `cambiados()` y `lineasCambiadas()` y enseguida llama `await gate([rol])`, que vuelve a calcular» them.
- S6 (#19) «Integrar `generate` como paso opcional in-process o condicionarlo con `when.paths: ["features/"]`.»
- S7 (#37) «Modernizar el preset `ts` (y `flutter`/`python` donde aplique) para entregar defaults rápidos de fábrica.»
- S8 (#39) «Refinar pasos de ejecución en las plantillas (y regenerar `tests/fixtures/tareas-hogar-agents/` + `.claude/agents/` vía `bdd-pipeline install`).»
- S9 (#38) «Agregar secciones concisas [a `docs/tuning.md`] y actualizar la checklist final» for `--runner vitest`, `batch`, `parallel`, `inputs`, `test:unit:related`, auto-LCOV / `--no-lcov`, `tsc --incremental`.
- S10 (#15) «Verificar el manifest en el `.feature` en Node antes de lanzar `bb` (cuando `--level soft` y el contenido del feature coincide con el hash registrado en el manifest)». Same output and exit code as the bb path.
- S11 (#9) «Capturar cobertura nativa V8 de Node (…) para identificar líneas con 0 hits sin agregar ninguna dependencia.»
- S12 (#43) «Mantener smoke tests vía CLI y migrar tests de lógica/validación/reglas a las funciones públicas exportadas».

## Tasks
- T0 verify main 276c00a — done: RED 4/63 mutate tests (`node-compile-cache` left in TMPDIR by #29's enableCompileCache()); GREEN 489 unit + 27 acceptance; launcher exports NODE_COMPILE_CACHE (doctor 97 → 53 ms); 29deb66
- T1 S1 inline — done: doctor OK with stable; 85ddcc3. S6 dropped: generate is already hash-incremental, acceptance/generated is ignored (must regenerate per worktree), ~50 ms left.
- T2 S2, S3, S4 inline — done: unit 36 s → 27.4 s (compile cache in the unit setup 36 → 28.9 s; repoNuevo template 13.5 → 0.8 ms per repo; follow 9.6 → 5.0 s); 3 full runs green; 2d96d69. S2 dropped: Vitest's BaseSequencer already runs failed, then longest files first; maxWorkers 4 measured 35.7 s (CPU-bound).
- T3 S5 inline — dropped: correrGate resets its cache on start; sharing it with skip adds coupling for ~30 ms on a rare command.
- T4 S7 inline — done: RED init test expected './node_modules/.bin/vitest run'; npx 281 ms vs bin 48 ms; b6a337c. roles.parallel by default: needs the user's decision.
- T5 S8 inline — done: core/acceptance templates + fixture; install tests 19/19; 1d7fb08. `.claude/agents/` re-render pending stable promotion (the dev install rewrites the hook to the dev copy).
- T6 S9 inline — done: tuning.md points 12-17, built-in compile cache, checklist; f5b19e5
- T7 S10 — dropped: measured 0.2-0.8 s per feature today (not 1.5-3 s); exact parity needs APS's hash-json key order and discover counts, and bb rewrites tested_at on every run.
- T8 S11 — needs the user's decision: vitest-transformed modules do not map to source offsets without the coverage provider (a dependency); a wrong map yields false survivors.
- T9 S12 — needs the user's decision: a spawn now costs ~50 ms; rewriting gate's 84 tests saves ~1.5 s of wall time.

## Log
- L1 (2026-12-14, user): «tenemos q encontrar la forma de hacer mas rapido el pipeline»; after the audit list: «todo», «empecemos por los q me mostraste»; then «Continue where you left off.»
- L2 (2026-12-14): done before this document, already on origin/main: #1-8, #10-14, #16-18, #20-34, #40 (9eb6c07, 2403cac, 01fb4fe, 276c00a). Stable is still at 3258d51.
- L3 (2026-12-14): main 276c00a was red (4 mutate tests) and already pushed; fixed first in 29deb66. Branch feat/faster-pipeline-wave3, 6 commits, check + npm test (bb 8/79, unit 489) + acceptance 27 green, stable doctor OK. Not merged, not pushed. Next: user decides merge/push, roles.parallel in the ts preset, S11, S12.
