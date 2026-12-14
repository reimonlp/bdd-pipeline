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
- D9 (2026-12-14, usuario): P1 «¿Qué cuenta como tiempo de gate de un rol?» → «Toda corrida del gate de ese rol que cae dentro de su tiempo de trabajo, tanto las que lanza el hook cuando el rol para como las que el rol corre por su cuenta. El resto es trabajo del modelo.»
- D10 (2026-12-14, usuario): P2 «Cuando el hook espera a que termine el gate de otro rol (roles paralelos), ¿de quién es ese tiempo?» → «Va en una tercera parte propia, «esperando otro gate», que se muestra solo cuando no es cero.»
- D11 (2026-12-14, usuario): P3 «¿Cuánto detalle del gate muestra cada corrida?» → «Lo de (a) y además, por rol, los minutos medios de cada paso del gate (tests, mutación, crap, …) en las corridas que se muestran.» — (a) es: «Los minutos de gate con cuántas veces corrió y cuántas falló, y los minutos de modelo. Por ejemplo: `gate 12 min (3 corridas, 2 fallidas), modelo 20 min`.»
- D12 (2026-12-14, usuario): P4 «¿Lleva cada rol un resumen del desglose, como hoy lleva el error medio?» → «Sí: una línea final por rol con la media de gate y la de modelo, y qué porcentaje del trabajo fue gate, sobre las corridas que se muestran.»
- D13 (2026-12-14, analyst): the step detail (D11) groups by the step's name in `gate.steps`: a per-file or per-feature step adds up all its files, and a run adds up that step over all the role's gate runs inside it. The gate's work outside the steps (lock, uncommitted-changes and trailer checks, `checks`, surface) counts in the gate total but is not listed as a step. Why: the user named steps as «tests, mutación, crap», which are the config's step names; per file would be too fine to tell what to optimize.
- D14 (2026-12-14, analyst): a step's mean is taken over the same runs as the role's summary (D12, D18): the shown runs that have a split, counting 0 min in a run where the step did not run (an earlier step failed, `when.paths` omitted it, or `inputs` or per-file passes reused it). Why: the user said «en las corridas que se muestran», and a step that is cheap because it is reused must show as cheap.
- D15 (2026-12-14, analyst): only the steps that ran at least once in those runs are listed, slowest mean first. Why: the detail is there to tell what to optimize; a step that never ran says nothing about it.
- D16 (2026-12-14, analyst): steps that run concurrently (an array entry in `gate.roles.<rol>.steps`) each show their own time; so the step times need not add up to the gate time, and no remainder line is shown. Why: the user asked for each step, and splitting overlapping time between them would make up numbers.
- D17 (2026-12-14, analyst): all minutes are shown whole, as `eta` shows them today. The parts of one run add up to its shown `real`: the model part takes the rounding difference. Means and the gate percentage are computed before rounding. Why: D1 (gate + model = real) and `eta`'s current format.
- D18 (2026-12-14, analyst): the role's summary line (D12) and the step detail use only the shown runs that have a split, and say how many (as `error medio … en N corridas` does). A role with no run that has a split shows neither. The summary also gives the mean of «esperando otro gate» only when it is not zero. The gate percentage is gate over `real`. Why: D4 (a run without data counts in no summary), D10 (the third part shows only when not zero), D12.
- D19 (2026-12-14, analyst): a gate run that runs out of time (the hook's `hook.gateMinutes`, exit 124) counts as a run and as a failed one, and its time up to the cut is gate time, with its steps up to the cut. Why: «fallidas» counts the runs that did not let the role through, and the time was spent in the gate.
- D20 (2026-12-14, analyst): «esperando otro gate» (D10) is only the hook's wait for the lock. A gate the role runs itself and the lock refuses (exit 3) is not a run, and the role's time around it is model work. A gate of another role, `mutate` or a test command the role runs itself are model work too. Why: P2 asked about the hook's wait, a refused gate leaves no trace (gate lock rule), and D9 names only the role's own gate.
- D21 (2026-12-14, usuario): P5 «Un gate que no corre nada porque reusa un resultado del mismo commit («ya pasó en este commit» o «ya falló en este commit, no se repite») ¿cuenta en «N corridas, M fallidas»?» → «No cuenta. «N corridas» son las veces que el gate corrió de verdad sus pasos.»
- D22 (2026-12-14, analyst): a gate that reuses the whole result of the same commit («ya pasó en este commit» or «ya falló en este commit, no se repite») counts neither in «N corridas» nor in «M fallidas», adds nothing to any step, and its seconds are model work. The hook's wait for the lock before it is still «esperando otro gate». Why: D21 says it is not a run, D9 makes gate time only the role's gate runs («el resto es trabajo del modelo»), as D20 already does for a refused gate; the wait is the hook's wait whatever the gate then does (D10, D20). This drops D3's «a cached result» example: those seconds are no longer gate time.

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
