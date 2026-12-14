# Project Specification

## Summary

## Domain Rules

### `init`: the `gate.trailer` it writes

`init` writes `gate.trailer` so that the regex the gate uses accepts exactly the `Firma:` lines `next` prints.

| Aspect | Rule |
|---|---|
| Parsed value | `^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>\|Google Gemini .+ <noreply@google\.com>)$`. The dot before `com` is escaped once, so it matches a literal `.` only. |
| In the file (JSON) | The backslash is itself escaped: the file text reads `<noreply@anthropic\\.com>` and `<noreply@google\\.com>`. Four backslashes in the file (`\\\\.`) are the bug. |
| Contract | In a project freshly initialized with `init`, a role's commit that carries the `Firma:` line `next` printed for it passes the gate's trailer check. This holds for every model in `models.default`, `models.escalated` and `agents.roles`, Claude or Gemini. |
| Without the trailer | A commit that lacks the line is still rejected, with the same message the gate prints today. The gate does not detect the broken trailer and does not point to `doctor`. |

Example: `next` prints `Firma: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` for the role. A commit whose message ends with that line passes in a project initialized with `init`. A commit with no `Co-Authored-By:` line is rejected.

Everything else `init` does is unchanged: `--force`, the presets, the other config keys and the README row for `gate.trailer`.

### `doctor`: repair of the broken trailer

Projects initialized before the fix carry a broken `gate.trailer`. `doctor` repairs it by itself.

| Aspect | Rule |
|---|---|
| Broken trailer | Exactly the value the buggy `init` wrote: `gate.trailer` whose parsed value is `^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>\|Google Gemini .+ <noreply@google\\.com>)$` (doubled escape). |
| Not broken | Any other value is left untouched: the fixed value, empty `""`, a custom regex such as `^By [\w-]+\.$`, or an edited copy of the broken one. `doctor` cannot tell a deliberate custom regex from a wrong one. |
| Repair | `doctor` replaces the broken value with the value `init` writes (see above) and changes nothing else in the file: every other key, the key order and the formatting stay byte-identical. |
| File | The config `doctor` already loads (same lookup as every command: `BDD_PIPELINE_CONFIG`, then the current directory and its parents). It does not touch other copies (for example the one inside the pipeline worktree) and it does not commit. |
| When | Only when the config loads. An invalid or missing config keeps today's behavior: exit 1 before any check, no repair. |
| Idempotence | A second `doctor` run after the repair finds nothing broken, writes nothing and prints no repair line. |

Output:

| Case | Output | Exit code |
|---|---|---|
| Repaired | One warning line (`!`): `gate.trailer roto en <file>: lo corregí`, with the detail line `Commiteá el archivo para que el cambio quede en el repo.` | 0 unless something else fails |
| Trailer not broken | No new line: the output is the same as before this rule. | unchanged |
| Broken and the file cannot be written | One error line (`✗`): `gate.trailer roto en <file>: no pude corregirlo`. The file stays as it was. | 1 |

`<file>` is the path of the config file, as `doctor` already names it in its other messages.

The README `doctor` row says that `doctor` also repairs that trailer.

### `eta`: gate and model split of each run

`eta` splits the active time it already shows for each run (`real N min`) in two parts: the time the role's gate took and the time the model worked. The split is only in `eta`: `next`, `status` and `follow`, their ETAs and how the estimates are computed do not change, and neither do `eta`'s usage (`eta [rol] [--ultimas N]`), options, exit codes and the runs it selects. The split applies to the runs `eta` already shows.

Parts of a run:

| Part | What it is |
|---|---|
| Span | The whole run, the same as its active time: every working interval of the role for that package up to its DONE stop. The waits for the user stay apart (`esperas por vos`), as today. |
| Gate | Every run of the role's own gate that falls inside its working intervals, whether the hook launched it when the role stopped or the role ran it by itself. Its time is measured from the gate run's own start and end, not rebuilt from the `HH:MM` lines of `progreso.log`, so a run under a minute is not turned into 0 or 1 min. |
| Esperando otro gate | The wait of the hook for the gate lock while another role's gate holds it (roles of a `roles.parallel` group). It is a third part of its own, shown only when it is not zero. It is only the hook's wait: the wait is this part whatever the gate does afterwards, and a gate the role runs itself that the lock refuses (exit 3) is not a run, so the time around it is model work. |
| Modelo | The rest: active time minus gate minus `esperando otro gate`. It includes the role's own tool calls and test runs, the gate of another role, `mutate` and any test command the role runs itself. Gate + modelo + `esperando otro gate` add up to `real`. |

What counts as a gate run:

| Case | Counts in «N corridas» | Counts in «M fallidas» | Time |
|---|---|---|---|
| The gate evaluates a commit and runs its steps | Yes | Only if it exits without letting the role through | Gate; each step's time goes to that step |
| The gate evaluates a new commit without running any step: it fails in a check before the steps (commit, trailer, surface, `checks`), or it passes with all its steps reused (per file, per `inputs`) or omitted (`when.paths`) | Yes | Only if it failed | Gate; outside every step |
| The gate reuses the whole result of the same commit (`ya pasó en este commit` or `ya falló en este commit, no se repite`) | No | No | Gate; outside every step |
| The gate on the same commit does not reuse the whole recorded result: after a config change, after deleting `<tmp>/gate-rojo-<rol>`, or after a failure that is not recorded (before the steps, out of time, busy port); a repeated failure on uncommitted changes counts each time | Yes | Only if it failed | Gate |
| The gate runs out of time (`hook.gateMinutes`, exit 124) in a run that ends in DONE | Yes | Yes | Gate, up to the cut, with its steps up to the cut |
| A gate the role runs itself and the lock refuses (exit 3) | No | No | Not gate: model work |

Every run that exits without letting the role through is a failed one: a failed step, a failed check before the steps, a busy port and running out of time. Only a passing run is not a failure. A cut by time counts only inside a run that ends in DONE: when the gate runs out of time the hook lets the role stop without recording a stop, so that time enters a run only if the role starts again and then stops with DONE.

Each run line of `eta` keeps today's text. Under it, indented four spaces, goes one line with the split:

| Case | Line |
|---|---|
| Run with a split | `    gate 12 min (3 corridas, 2 fallidas), modelo 20 min` |
| Run with a split and a wait for another gate that is not zero | `    gate 12 min (3 corridas, 2 fallidas), modelo 18 min, esperando otro gate 2 min` |
| Run with a split and no gate run | `    gate 0 min (0 corridas, 0 fallidas), modelo 32 min` |
| Run recorded without gate data (measured before this rule) | `    sin desglose` |

The gate part is shown even when it is zero (a zero gate tells a role whose time is all model work); only `esperando otro gate` is hidden at zero. A run without gate data is not split by guessing from `progreso.log` and counts in no summary.

Rounding: all minutes are whole, as `eta` shows them today. The parts of one run add up to its shown `real`: the gate and `esperando otro gate` parts are rounded and the model part takes the difference (never below 0). Means and percentages are computed before rounding.

After the run lines of a role, `eta` shows two more things, both over the shown runs that have a split (a run without gate data counts in neither) and both saying how many, as `error medio … en N corridas` does. A role with no run that has a split shows neither.

| Line | Rule |
|---|---|
| Steps, first | `  pasos del gate, media por corrida: tests 6 min, mutación 3 min, crap 1 min en 4 corridas`. One entry per step name in `gate.steps`: a per-file or per-feature step adds up all its files, and a run adds up that step over all the gate runs of the role inside it. Only the steps that ran at least once in those runs are listed, slowest mean first. A run where the step did not run (an earlier step failed, `when.paths` omitted it, `inputs` or per-file passes reused it) counts 0 min in the mean. Steps that run concurrently (an array entry in `gate.roles.<rol>.steps`) each show their own time, so the step times need not add up to the gate time and no remainder line is shown. The gate's work outside the steps (lock, uncommitted-changes and trailer checks, `checks`, surface) counts in the gate total but is not listed. |
| Summary, last | `  desglose medio: gate 10 min, modelo 22 min (31% gate) en 4 corridas`, with `, esperando otro gate 2 min` after the model mean only when that mean is not zero. The percentage is the mean gate over the mean `real` of those runs. |

Example, role `core` with four runs that have a split, `real` of 30, 40, 25 and 33 min: each run line is followed by its split line; then `  pasos del gate, media por corrida: tests 6 min, crap 2 min en 4 corridas` and `  desglose medio: gate 10 min, modelo 22 min (31% gate) en 4 corridas`.

Recording: the stop of each DONE run carries the gate data the split needs (each gate run's start, end and outcome, the time of each of its steps, and each wait for the lock). For the roles of a `roles.parallel` group, the gate data recorded in the parallel worktree travels with the rest of its `tmp/tiempos.jsonl` when `merge` consolidates it.

Docs: the `eta` entry in `docs/commands.md`, its row in `README.md` and `README.es.md` (it now also says how much of each role was gate), and the two places in `docs/tuning.md` that send the reader to `eta` to find the slow roles now point to the gate part.
