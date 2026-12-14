# eta-desglose-gate

## Specs

- **S1** (section: Domain Rules, `eta`: gate and model split of each run; covers D5, D6): «The split is only in `eta`: `next`, `status` and `follow`, their ETAs and how the estimates are computed do not change, and neither do `eta`'s usage (`eta [rol] [--ultimas N]`), options, exit codes and the runs it selects. The split applies to the runs `eta` already shows.»

- **S2** (section: Domain Rules, `eta`: gate and model split of each run; covers D2): «| Span | The whole run, the same as its active time: every working interval of the role for that package up to its DONE stop. The waits for the user stay apart (`esperas por vos`), as today. |»

- **S3** (section: Domain Rules, `eta`: gate and model split of each run; covers D3, D9): «| Gate | Every run of the role's own gate that falls inside its working intervals, whether the hook launched it when the role stopped or the role ran it by itself. Its time is measured from the gate run's own start and end, not rebuilt from the `HH:MM` lines of `progreso.log`, so a run under a minute is not turned into 0 or 1 min. |»

- **S4** (section: Domain Rules, `eta`: gate and model split of each run; covers D10, D20): «| Esperando otro gate | The wait of the hook for the gate lock while another role's gate holds it (roles of a `roles.parallel` group). It is a third part of its own, shown only when it is not zero. It is only the hook's wait: the wait is this part whatever the gate does afterwards, and a gate the role runs itself that the lock refuses (exit 3) is not a run, so the time around it is model work. |»

- **S5** (section: Domain Rules, `eta`: gate and model split of each run; covers D1, D20): «| Modelo | The rest: active time minus gate minus `esperando otro gate`. It includes the role's own tool calls and test runs, the gate of another role, `mutate` and any test command the role runs itself. Gate + modelo + `esperando otro gate` add up to `real`. |»

- **S6** (section: Domain Rules, `eta`: gate and model split of each run; covers D13, D26): «| The gate evaluates a commit and runs its steps | Yes | Only if it exits without letting the role through | Gate; each step's time goes to that step |»

- **S7** (section: Domain Rules, `eta`: gate and model split of each run; covers D23, D26): «| The gate evaluates a new commit without running any step: it fails in a check before the steps (commit, trailer, surface, `checks`), or it passes with all its steps reused (per file, per `inputs`) or omitted (`when.paths`) | Yes | Only if it failed | Gate; outside every step |»

- **S8** (section: Domain Rules, `eta`: gate and model split of each run; covers D21, D22, D24): «| The gate reuses the whole result of the same commit (`ya pasó en este commit` or `ya falló en este commit, no se repite`) | No | No | Gate; outside every step |»

- **S9** (section: Domain Rules, `eta`: gate and model split of each run; covers D25): «| The gate on the same commit does not reuse the whole recorded result: after a config change, after deleting `<tmp>/gate-rojo-<rol>`, or after a failure that is not recorded (before the steps, out of time, busy port); a repeated failure on uncommitted changes counts each time | Yes | Only if it failed | Gate |»

- **S10** (section: Domain Rules, `eta`: gate and model split of each run; covers D19): «| The gate runs out of time (`hook.gateMinutes`, exit 124) in a run that ends in DONE | Yes | Yes | Gate, up to the cut, with its steps up to the cut |»

- **S11** (section: Domain Rules, `eta`: gate and model split of each run; covers D20): «| A gate the role runs itself and the lock refuses (exit 3) | No | No | Not gate: model work |»

- **S12** (section: Domain Rules, `eta`: gate and model split of each run; covers D19, D26): «Every run that exits without letting the role through is a failed one: a failed step, a failed check before the steps, a busy port and running out of time. Only a passing run is not a failure. A cut by time counts only inside a run that ends in DONE: when the gate runs out of time the hook lets the role stop without recording a stop, so that time enters a run only if the role starts again and then stops with DONE.»

- **S13** (section: Domain Rules, `eta`: gate and model split of each run; covers D11, D27): «| Run with a split | `    gate 12 min (3 corridas, 2 fallidas), modelo 20 min` |»

- **S14** (section: Domain Rules, `eta`: gate and model split of each run; covers D10, D11): «| Run with a split and a wait for another gate that is not zero | `    gate 12 min (3 corridas, 2 fallidas), modelo 18 min, esperando otro gate 2 min` |»

- **S15** (section: Domain Rules, `eta`: gate and model split of each run; covers D27): «| Run with a split and no gate run | `    gate 0 min (0 corridas, 0 fallidas), modelo 32 min` |»

- **S16** (section: Domain Rules, `eta`: gate and model split of each run; covers D4): «| Run recorded without gate data (measured before this rule) | `    sin desglose` |»

- **S17** (section: Domain Rules, `eta`: gate and model split of each run; covers D4, D27): «The gate part is shown even when it is zero (a zero gate tells a role whose time is all model work); only `esperando otro gate` is hidden at zero. A run without gate data is not split by guessing from `progreso.log` and counts in no summary.»

- **S18** (section: Domain Rules, `eta`: gate and model split of each run; covers D17): «Rounding: all minutes are whole, as `eta` shows them today. The parts of one run add up to its shown `real`: the gate and `esperando otro gate` parts are rounded and the model part takes the difference (never below 0). Means and percentages are computed before rounding.»

- **S19** (section: Domain Rules, `eta`: gate and model split of each run; covers D18): «After the run lines of a role, `eta` shows two more things, both over the shown runs that have a split (a run without gate data counts in neither) and both saying how many, as `error medio … en N corridas` does. A role with no run that has a split shows neither.»

- **S20** (section: Domain Rules, `eta`: gate and model split of each run; covers D11, D13, D14, D15, D16): «| Steps, first | `  pasos del gate, media por corrida: tests 6 min, mutación 3 min, crap 1 min en 4 corridas`. One entry per step name in `gate.steps`: a per-file or per-feature step adds up all its files, and a run adds up that step over all the gate runs of the role inside it. Only the steps that ran at least once in those runs are listed, slowest mean first. A run where the step did not run (an earlier step failed, `when.paths` omitted it, `inputs` or per-file passes reused it) counts 0 min in the mean. Steps that run concurrently (an array entry in `gate.roles.<rol>.steps`) each show their own time, so the step times need not add up to the gate time and no remainder line is shown. The gate's work outside the steps (lock, uncommitted-changes and trailer checks, `checks`, surface) counts in the gate total but is not listed. |»

- **S21** (section: Domain Rules, `eta`: gate and model split of each run; covers D12, D18): «| Summary, last | `  desglose medio: gate 10 min, modelo 22 min (31% gate) en 4 corridas`, with `, esperando otro gate 2 min` after the model mean only when that mean is not zero. The percentage is the mean gate over the mean `real` of those runs. |»

- **S22** (section: Domain Rules, `eta`: gate and model split of each run; covers D7): «For the roles of a `roles.parallel` group, the gate data recorded in the parallel worktree travels with the rest of its `tmp/tiempos.jsonl` when `merge` consolidates it.»

- **S23** (section: Domain Rules, `eta`: gate and model split of each run; covers D8): «Docs: the `eta` entry in `docs/commands.md`, its row in `README.md` and `README.es.md` (it now also says how much of each role was gate), and the two places in `docs/tuning.md` that send the reader to `eta` to find the slow roles now point to the gate part.»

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
- D22 (2026-12-14, analyst): a gate that reuses the whole result of the same commit («ya pasó en este commit» or «ya falló en este commit, no se repite») counts neither in «N corridas» nor in «M fallidas», and adds nothing to any step; its seconds are gate time (D24), outside every step (as D13's work outside the steps). The hook's wait for the lock before it is still «esperando otro gate». Why: D21 says it is not a run, and P5 was answered on the premise that its time goes to the gate in every option (D24); the wait is the hook's wait whatever the gate then does (D10, D20). Amended 2026-12-14 by D24: it first sent those seconds to model work. D3's «a cached result» example stands.
- D23 (2026-12-14, usuario): P6 «Aparte de reusar el resultado del mismo commit, ¿qué otras ejecuciones del gate cuentan como una de las «N corridas»?» → «Toda vez que el gate evalúa un commit nuevo, aunque no ejecute ningún paso. Cuenta la que falla en los chequeos previos (commit, trailer, superficie, `checks`) y la que pasa con todos sus pasos reusados (por archivo, por `inputs`) u omitidos (`when.paths`).»
- D24 (2026-12-14, orquestador): P5 (D21) se le preguntó al usuario con la premisa textual «Su tiempo (casi cero) va al gate en cualquiera de las tres opciones». La respuesta vale con esa premisa: los segundos de un gate que reusa el resultado del mismo commit son tiempo de gate (no trabajo del modelo); solo no cuentan en «N corridas, M fallidas». Corrige la parte de D22 que los pasaba al modelo.
- D25 (2026-12-14, analyst): a gate on the same commit that does not reuse the whole recorded result also counts as a run: after a config change, after deleting `<tmp>/gate-rojo-<rol>`, or after a failure that is not recorded (before the steps, out of time, busy port), so a repeated failure on uncommitted changes counts each time. Why: D21 excludes only the reuse of the whole result, and D23's «commit nuevo» is said against that reuse; such a gate evaluates the commit again, the case D23 counts.
- D26 (2026-12-14, analyst): every run that exits without letting the role through counts in «M fallidas»: a failed step, a failed check before the steps (D23), a busy port and running out of time (D19). Only a passing run is not a failure. Why: D11's «fallidas» counts the runs that did not pass, and D23 makes the pre-step failures runs.
- D27 (2026-12-14, analyst): each run with a split shows its gate part in the user's format (D11) even when it is zero, `gate 0 min (0 corridas, 0 fallidas)` included; only «esperando otro gate» is hidden at zero (D10). Why: D11's example is the format the user chose, and a zero gate is itself what tells a role whose time is all model work.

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
