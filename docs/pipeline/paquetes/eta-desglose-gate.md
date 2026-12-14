# eta-desglose-gate

## Specs

## Decisions

- D1 (2026-12-14, analyst): a run's «model work» is its active time minus its gate time (and minus any other bucket the user's answers add): it includes the role's own tool calls and test runs. Why: the request splits each role's time in two, and the active time `eta` already shows (`real N min`) is the whole of it; gate + model add up to `real`.
- D2 (2026-12-14, analyst): the split covers the whole run, the same span as its active time today: every working interval of the role for that package up to its DONE stop. The waits for the user stay apart, as today. Why: it splits the number `eta` already shows; a different span would not add up to it.
- D3 (2026-12-14, analyst): the gate time is measured with the precision of the active time (each gate run's own start and end), not rebuilt from the `HH:MM` lines of `progreso.log`. Why: a gate run often lasts under a minute (a cached result, a fast failure), and minute-resolution lines would turn it into 0 or 1 min, so gate + model would not add up to `real` (D1).
- D4 (2026-12-14, analyst): a run recorded without gate data (measured before this feature) keeps today's line and says it has no split (`sin desglose`); it does not count in any gate summary. Why: there is nothing to split it with, and guessing from `progreso.log` contradicts D3. Neither checkout has a `tmp/tiempos.jsonl` today, so no measured run is lost.
- D5 (2026-12-14, analyst): only `eta` shows the split. `next`, `status` and `follow`, their ETAs and how estimates are computed are unchanged. Why: the request names `eta`; the estimates use the run's active time, which does not change.
- D6 (2026-12-14, analyst): `eta [rol] [--ultimas N]` keeps its usage, options, exit codes and the runs it selects; the split applies to the runs it already shows. Why: the request adds information to the same report.
- D7 (2026-12-14, analyst): for roles in a `roles.parallel` group, the gate data recorded in the parallel worktree travels with the rest of its `tmp/tiempos.jsonl` when `merge` consolidates it. Why: otherwise parallel roles would lose their split after `merge`, the same reason `merge` already consolidates the record.
- D8 (2026-12-14, analyst): the docs change with the command (CLAUDE.md): the `eta` entry in `docs/commands.md`, its row in `README.md` and `README.es.md` (it now also says how much of each role was gate), and the two places in `docs/tuning.md` that send the reader to `eta` to find the slow roles (lines 3 and 286), which now point to the gate part. Why: `docs/tuning.md` is where the gate is optimized, and the split is what tells a slow gate from a slow role.

## Artifacts

### Traceability (@s ↔ test)

## core
Allowed edits:

## acceptance
Allowed edits:

## ui
Allowed edits:

## Log

- L1 (2026-12-14): «eta con desglose por gate: eta muestra cuánto de cada rol fue gate y cuánto trabajo del modelo, para saber qué optimizar después.»
