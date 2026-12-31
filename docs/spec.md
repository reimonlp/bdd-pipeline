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

### MCP: one data base for `status`, `eta`, `next` and the server

`status`, `eta` and `next` compute their result as data first, and the text each prints is built from that data, so the CLI and the MCP server (below) cannot disagree. This changes no output by itself: for every state of a project, `status` and `eta` print byte for byte what they print today, and `next` prints what it prints today except where the rules below (the green gate of the previous role, the start of the implementation) say otherwise.

| Aspect | Rule |
|---|---|
| Data | Keys in Spanish, like the code's identifiers. The data carries everything the text shows (roles, commits, ETAs, waits, prompts, handoff messages), so a client never has to parse the text. |
| Text | The text of a command is a function of its data alone. |
| No state | The server keeps no state of its own: every read is computed when it is called, from the files and the git state the CLI reads, so the CLI and the server can be used at the same time and agree. A change to the config, the package or the commits shows in the next call. |
| Side effects | A read writes nothing. A command that writes when run from the CLI (`next` records its estimate in `<tmp>/tiempos.jsonl`) writes the same when run from the server. |

`next`'s data says what `next` decided: `accion` (`rol`, `paralelo`, `merge`, `sync`, `sin-feature` or `especificacion-completa`), the roles offered, each with its launch prompt, its handoff messages (the commit messages of `roles.handoff`), its `SALTEAR:` rule when it has one, the estimate and the follow command, the roles `--auto-skip` skipped with their reason, and the preamble line of the green-gate rule when it applies.

### `mcp`: the server

`bdd-pipeline mcp` is an MCP server over stdio that the agent starts from its own config: nobody types it. It has no dependencies: the JSON-RPC 2.0 messages are read and written by hand, one JSON message per line.

| Aspect | Rule |
|---|---|
| Usage | `bdd-pipeline mcp` takes no arguments; with any, it exits 1 with `uso: bdd-pipeline mcp`. It runs until its input closes and then exits 0. |
| Channels | Only protocol messages go to stdout. Diagnostics go to stderr. The text a command would print never reaches stdout: it travels inside the tool's result. |
| Methods | `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list` and `resources/read`. Any other request is answered with the JSON-RPC error `-32601`; a line that is not valid JSON, with `-32700`; a notification gets no answer. |
| Version | The server supports the protocol versions `2025-06-18`, `2025-03-26` and `2024-11-05`. It answers `initialize` with the client's version when it is one of them, else with `2025-06-18`. |
| Identity | `serverInfo` is `{ "name": "bdd-pipeline", "version": <the version in the tool's package.json> }`. It declares the `tools` and `resources` capabilities. |
| Config | The server looks for the config as every command does (`BDD_PIPELINE_CONFIG`, then the current directory and its parents), on each call. With no config it still starts and answers `initialize` and the lists; a call that needs the config is a protocol error with the CLI's message (`bdd-pipeline: no encontré …`). |
| Instructions | `initialize` carries `instructions`, in Spanish, short, that tell an agent without the project's `CLAUDE.md` how to drive the chain: `start` to begin a feature; `next` for the role and its prompt, and the launch of each role by the orchestrator; the user's approval of the specification before the implementation, which the tools neither require nor record; `gate` and `skip` to advance; `sync` at the end (the cycle of `docs/orchestration.md`). They also say that `abort` is the user's to run in the CLI, that a role only reads and runs the gate of its own role, and that the server cannot force an agent to call the gate: the enforcement is `next` refusing to advance without a green gate, and the hook of the agent that has one. |

### `mcp`: reads

Every read of the pipeline's information is offered twice, with the same content: as a read-only tool (a tool is what the three agents let the model call by itself) and as a resource (`resources/read`). The tool returns the data as `structuredContent` and as text; the resource returns the same data as `application/json`.

| Read | Tool and resource | Parameters | Content |
|---|---|---|---|
| Chain state | `estado`, `bdd-pipeline://estado` | none | What `status` reports: the active feature, the specification and implementation roles with their progress, commits and gate marks, the ETAs, the waits for the user, the pending scenarios, and the handoff commit messages `next` includes for the next role. Its text is exactly what `status` prints. With no active feature the data says so too, in `mensaje`: `No hay feature activa en <tmp>/paquete-actual.` (some clients show the agent only the data). |
| Package | `paquete`, `bdd-pipeline://paquete` | `especificacion` (boolean, default false) | The package file of the feature `next` follows: the worktree's `<tmp>/paquete-actual`, else the main checkout's. With `especificacion` true, the main checkout's, as `next --especificacion` does. Data: `paquete` (path) and `texto` (the whole file, whose `## Specs` quotes each rule with its section). |
| Spec | `spec`, `bdd-pipeline://spec` | `seccion` (a heading's text, optional) | The `paths.spec` file, whole; with `seccion`, the section under the heading whose text equals it (the `#` marks, the backticks and the spaces around are ignored), up to the next heading of the same or a higher level. Data: `archivo`, `seccion` and `texto`. A heading that is not in the file is a protocol error: `no encontré la sección «<seccion>» en <paths.spec>`. |
| Gates | `gates`, `bdd-pipeline://gates` | none | The last gate result of each role of the active chain, as the gate records it today in the checkout where the role works (see below). |
| ETAs | `etas`, `bdd-pipeline://etas` | `rol`, `ultimas` (as `eta`) | `eta`'s data for the same runs, plus the ETA of each role, the ETA of the chain and the waits for the user that `status` shows. Its text is what `eta` prints, then an empty line, then the `ETA de la cadena: …` and `Esperas por vos …` lines of `status`. |
| Progress | `progreso`, resource template `bdd-pipeline://progreso/{rol}` | `rol` (required), `desde` (integer, default 0) | The role's own lines of the `progreso.log` that `follow <rol>` streams, from the cursor `desde`. Data: `lineas` and `cursor`. |

Both `paquete` and the reads with a `rol` follow the CLI's lookup: the checkout where the role works is the main checkout for a specification role, the shared worktree for an implementation role and `<worktree>-<rol>` for a pending role of a `roles.parallel` group. A `rol` outside the chain is a protocol error with the CLI's message.

The gates read has, per role, one entry:

| Case | `estado` | Other keys |
|---|---|---|
| The green stamp (`gate-verde-<rol>`) names the checkout's current commit | `verde` | `commit` |
| The red record (`gate-rojo-<rol>`) names the current commit | `rojo` | `commit`, `paso` (the failing step) and `mensaje` (its message) |
| Anything else | `sin resultado` | none |

A failure the gate does not record (before the steps, out of time, a busy port) shows as `sin resultado`: the read exposes what the gate records, it does not change it. Every entry also has `verdeParaNext`, true when the role's commit is green as `next` judges it (see «`next`: the green gate of the previous role»), so the orchestrator sees why `next` relaunches a role. The text of the read is one line per role: `<rol>: verde en <sha>`, `<rol>: rojo en <sha> (<paso>): <mensaje>` or `<rol>: sin resultado`, each followed by ` · verde para next` or ` · no verde para next`. With no active feature `roles` is empty, and the text and `mensaje` in the data say `No hay feature activa en <tmp>/paquete-actual.`, as `estado` does.

The progress cursor is a byte offset into the log. A call returns only complete lines (those ending in a newline), from `desde`, and `cursor` is the offset after the last complete line of the log, whichever role wrote it: the next call passes it back. The roles that share a checkout share its log, and `lineas` holds only those of `rol`: the lines `HH:MM <rol>: …`, and the lines that name no role (the ones of `mutate`) when the last line before them that names one, also before `desde`, names `rol`. `mutate` writes a line per mutant (`HH:MM mutate <file>: <n>/<total> mutantes …`): in a stretch of such lines with no other in between, `lineas` leaves out each one followed by a higher count of the same file and total, so a run shows only its last count in the call. It does not wait: with no new lines it returns an empty `lineas` and the same cursor. When `desde` is past the end of the log (the log was replaced) it reads from 0 and says `reiniciado: true`. `follow` stays the CLI's streaming command, unchanged.

Example: the log of `core` holds `10:02 core: tests` and `10:09 core: mutación`. `progreso` with `rol: core` returns both lines and a `cursor` of 40. The same call with `desde: 40` returns no lines and `cursor` 40; once `10:15 core: crap` is appended, it returns that line and a new cursor.

### `mcp`: action tools

The action tools keep the CLI's command names and take its arguments and options as parameters. A tool does exactly what the command does, with the same effects on git and on `<tmp>`.

| Tool | Parameters | Same as |
|---|---|---|
| `next` | `opus`, `especificacion`, `autoSkip` (booleans) | `next [--opus] [--especificacion] [--auto-skip]` |
| `gate` | `rol` | `gate <rol>` |
| `skip` | `rol` | `skip <rol>` |
| `reopen` | `rol` | `reopen <rol>` |
| `merge` | none | `merge` |
| `audit` | `paquete` (optional) | `audit [paquete]` |
| `doctor` | none | `doctor`, without `--smoke` |
| `start` | `feature`, `pedido` (optional) | `start <feature> [pedido]` |
| `sync` | none | `sync` |

There is no tool for `abort` or `reset` (the agent asks the user to run it in the CLI), nor for `init`, `install`, `hook`, `follow`, `mutate`, `acceptance-mutate`, `generate` or `doctor --smoke`.

The result of an action tool has the data of the command plus: `ok` (true when the command exits 0), `codigo` (its exit code) and `texto` (everything the command prints, stdout and stderr in the order printed, which is also the result's text). Gate-running tools add `rol`, and, when the gate failed on a step, `paso`.

| Case | Result |
|---|---|
| The command exits 0 | `ok: true`. |
| The gate (or `skip`) does not let the role through: a failed step, a failed check, the rule of `skip` not holding | A normal result: `ok: false`, `codigo` 1, `paso` when there is one, and the CLI's message in `texto`. It is not an error: an agent acts on it as on the exit 1. |
| The lock refuses the gate (exit 3) | A normal result: `ok: false`, `codigo` 3, `bloqueado: true` and the CLI's message. |
| A precondition of `start`, `sync`, `merge` or `next` is refused (exit 1) | A normal result: `ok: false` and the CLI's message. |
| An invalid call: an unknown tool, a missing or mistyped parameter, a role outside the chain, a `feature` that is not kebab-case, no config found | A JSON-RPC protocol error `-32602` (`-32601` for an unknown tool) whose message is the CLI's Spanish message. |

Where a gate runs: the `gate` tool runs the role's gate where the role works, whatever the server's directory: the shared worktree for an implementation role, the main checkout for a specification role, `<worktree>-<rol>` for a pending role of a `roles.parallel` group. `skip` runs where the CLI's `skip` does, in the shared worktree.

Waiting for a gate: every tool that runs a gate (`gate`, `skip`, `next` with `autoSkip`) waits up to 2 minutes for it. If the gate has not finished by then, the tool answers with `enCurso: true`, `ok: false` and `texto` `El gate de <rol> sigue corriendo (más de 2 min): su resultado queda en la lectura gates cuando termine.` The gate is not cut: it runs to its end even if the server or the agent's session ends, and records its result as usual (green stamp or red record, `<tmp>/tiempos.jsonl`), which the `gates` and `progreso` reads show. A second call to run a gate while it runs gets the lock's result (exit 3).

Access: the orchestrator (the main session of the agent) has every tool. The role agents `install` renders, for every agent, have of this server only the reads (`estado`, `paquete`, `spec`, `gates`, `etas`, `progreso`) and `gate`; `next`, `skip`, `reopen`, `merge`, `audit`, `doctor`, `start` and `sync` are not available to them. In Claude this is the role's `tools:` list; in OpenCode and Antigravity, each agent's own mechanism (see «`install --agent opencode`» and «`install --agent antigravity`»). The server cannot tell who calls: that a role runs only the gate of its own role is the instruction in its template, and a gate of another role changes no commit and records only what that gate would.

### `next`: the green gate of the previous role

`next` (in the CLI and in the MCP tool, for every agent) refuses to offer a role while the previous role's commit has no green gate, and gives that previous role again.

| Aspect | Rule |
|---|---|
| A role's commit | Its newest `By <rol>.` commit. For a specification role: in the main checkout, and changing the active package. For an implementation role: since the feature base, as `next` counts them today (after a `reopen`, a commit after it). For a role of a `roles.parallel` group: on its parallel branch. |
| Green | The role's green stamp (`gate-verde-<rol>`, in the checkout where it works) names that commit. A change in the config after the gate passed does not undo it: it judges the role's work, it does not judge it again. A role with no commit is not green. |
| Where it applies | In both chains. Walking the chain in order, a role is passed when it is done as `next` already decides (a commit since the base for an implementation role; its package section filled for `spec-writer` and `gherkin-writer`; a commit for `analyst`) and its commit is green. `next` offers the first role that is not passed. |
| The analyst | After `start`, the first specification role `next` gives is the `analyst`, with the package as its `Paquete:`, until it has a commit with a green gate. Today `next` never names it. |
| The last specification role | Its commit must be green before `next` says the specification is complete and before it gives the first implementation role. |
| Parallel roles | The commits of the parallel branches are checked before `next` offers `merge`. |
| No override | There is no option to advance without the green gate. `reopen` and `abort` already cover going back. |

When the role `next` would give is done but its commit is not green, `next` prints that role's launch prompt again (`SIGUIENTE: <rol>`, `--opus` escalates it as usual, exit 0), preceded by one line with the state of the gate on that commit:

| Gate state of the commit | Line |
|---|---|
| Red (`gate-rojo-<rol>` names it) | `El commit <sha> de <rol> tiene el gate en rojo (paso <paso>): relanzá a <rol> para que lo corrija antes de seguir.` |
| No result | `El commit <sha> de <rol> no tiene gate verde: corré <comandos.gate> <rol> donde trabaja el rol antes de seguir; si falla, relanzá a <rol>.` |
| The role has no commit | `<rol> no tiene commit propio: lanzalo antes de seguir.` |

`<sha>` is the commit's abbreviated hash; `<comandos.gate>` is the config's `commands.gate`. The `ESTIMADO:` and `SEGUIR:` lines are those of the relaunched role.

Example: `core` committed `abc1234` and its gate was never run (an agent without hooks). `next` prints `El commit abc1234 de core no tiene gate verde: corré bdd-pipeline gate core donde trabaja el rol antes de seguir; si falla, relanzá a core.` and then `SIGUIENTE: core` with its prompt; it does not give `acceptance`. After `bdd-pipeline gate core` passes, `next` gives `acceptance`.

With `--auto-skip`, a role skipped by `skip` has its gate run by `skip` itself, so it is green when `next` goes on.

### `next`: it starts the implementation

When `next` gives the first implementation role it writes the package's path in the worktree's `<tmp>/paquete-actual`, so the orchestrator no longer does it by hand.

| Aspect | Rule |
|---|---|
| When | Only when the worktree has no active feature, at the same moment `next` records `base-de-feature`, and only when it gives the first implementation role: not while the specification is incomplete, nor while the last specification role's commit is not green. The file holds the package path the main checkout's `<tmp>/paquete-actual` names. |
| What it says | One line before the rest of the output: `Anoté <paquete> en <tmp>/paquete-actual del worktree.` |
| A feature already active in the worktree | `next` follows it, as today, and writes nothing. |
| The approval | Showing the specification to the user and asking for approval stays with the orchestrator: `next` keeps printing its reminder and neither requires nor records the approval. |
| A specified feature behind another | `next --especificacion` on a feature already specified while the worktree implements another says: `Especificación de <feature> completa: mostrala al usuario para que la apruebe. Su <primer rol de implementación> arranca después del sync de <otra>: entonces pedí next.` (no longer to write the pointer by hand). |

The main checkout's `<tmp>/paquete-actual` is not touched: `sync` clears it (see below).

### `start`: begin a feature

`start <feature> [pedido]` starts the specification of a feature: step 1 of `docs/orchestration.md` plus the analyst's first step, creating the package with `L1`.

| Aspect | Rule |
|---|---|
| Name | `<feature>` is lowercase kebab-case: letters, digits and single hyphens (`^[a-z0-9]+(-[a-z0-9]+)*$`). Anything else, or a missing name, or more than two arguments, exits 1 with `uso: bdd-pipeline start <feature> [pedido]`. |
| Where | In the main checkout (`paths.mainCheckout`), whatever the current directory. |
| New package | When `docs/pipeline/paquetes/<feature>.md` does not exist, it creates it from `docs/pipeline/paquete.plantilla.md` with `# <feature>` as its title and the log line `- L1 (<YYYY-MM-DD, today>): <pedido>`, the request verbatim. Without a request it exits 1 and creates nothing: `bdd-pipeline start: <feature> no tiene paquete; pasá el pedido: start <feature> "<pedido>"`. |
| Existing package | It is activated as it is: it does not write the request, and when a request was given it says so in one line: `El paquete docs/pipeline/paquetes/<feature>.md ya existe: lo activé tal cual, sin escribir el pedido.` |
| Active feature | It writes `docs/pipeline/paquetes/<feature>.md` in the main checkout's `<tmp>/paquete-actual` (creating `<tmp>` if needed). |
| Commit | It does not commit: the analyst's commit carries the package, as today. |
| Output | On success, one line `Feature activa: <feature>` (after the line of the new or existing package) and the line `Pedí next (con especificacion si el worktree tiene otra feature en curso): el analyst arranca.` Exit 0. |

Refusals (exit 1, nothing is written), checked in this order:

| Case | Message |
|---|---|
| `<feature>` is the worktree's current feature (already in implementation) | `bdd-pipeline start: <feature> ya está en implementación (worktree); pedí next después de su sync para la siguiente.` |
| The main checkout's active feature is another one that has not reached the worktree (in specification, or specified and waiting for the worktree's) | `bdd-pipeline start: ya hay otra feature en especificación (<otra>); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar <feature>.` |

Not a refusal: the main checkout's pointer names a feature that is also the worktree's (it is in implementation: its pointer stays until `sync`), and `start` replaces it. Starting the feature already active in the main checkout succeeds and says `<feature> ya está activa.`; with a request it also gives the line of the existing package.

Example: with no active feature, `start mi-feature "quiero exportar a CSV"` on 2026-12-20 creates `docs/pipeline/paquetes/mi-feature.md` with `- L1 (2026-12-20): quiero exportar a CSV`, writes `docs/pipeline/paquetes/mi-feature.md` in the main checkout's `<tmp>/paquete-actual`, and `next --especificacion` (or `next`, with no feature in the worktree) gives the `analyst`. With `otra` in specification, the same call exits 1 with the second message.

The messages that tell how to begin a feature point to `start`, not to writing the pointer by hand:

| Command and case | Message |
|---|---|
| `next`, no active feature | `No hay feature en curso: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>".` |
| `next --especificacion`, no feature in the main checkout | `No hay feature en especificación: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>".` |
| `status`, no active feature | The first line stays (`No hay feature activa en <tmp>/paquete-actual.`); the second is `Para iniciar una feature: bdd-pipeline start <feature> "<pedido>".` |

### `sync`: the final sync

`sync` does the final sync of `docs/orchestration.md` and closes the feature. The sync in the middle of a chain for a spec rework («Retrabajo de specs a mitad de la cadena») stays a manual step.

| Step | Rule |
|---|---|
| 1 | In the main checkout: `git merge --ff-only <branches.worktree>`, or `git merge --no-edit <branches.worktree>` when the integration branch advanced. |
| 2 | In the worktree: `git merge --ff-only <branches.integration>`. |

Preconditions; each refusal exits 1, names which one failed and changes nothing:

| Precondition | Message |
|---|---|
| The worktree has an active feature | `bdd-pipeline sync: no hay feature en implementación (el worktree no tiene <tmp>/paquete-actual).` |
| The implementation chain is complete, where `next` prints `SIGUIENTE: sync` | `bdd-pipeline sync: la cadena de <feature> no terminó (falta <rol>).` |
| The last implementation role's commit is green (as `next` judges it) | `bdd-pipeline sync: el commit de <rol> no tiene gate verde.` |
| The main checkout is on `branches.integration` and the worktree on `branches.worktree` | `bdd-pipeline sync: <checkout> está en <rama>, no en <rama esperada>.` |
| Neither checkout has uncommitted changes to tracked files (untracked files do not count) | `bdd-pipeline sync: <checkout> tiene cambios sin commitear en archivos versionados.` |

On a merge conflict in step 1, `sync` aborts the merge, leaves both checkouts as they were and exits 1 with `bdd-pipeline sync: conflicto al integrar <branches.worktree> en <branches.integration>: <archivos en conflicto>`. If step 2 fails, it exits 1 with git's message, step 1 stays done and the feature is not closed (a second `sync` finishes it). `sync` does not promote any other checkout: the stable copy of self-hosting stays the user's call.

After a successful sync, `sync` closes the feature:

| Effect | Rule |
|---|---|
| Worktree | It deletes `<tmp>/paquete-actual`, `<tmp>/base-de-feature` and `<tmp>/reabierto`. |
| Main checkout | It deletes its `<tmp>/paquete-actual` only when it names the same feature: a feature specified meanwhile stays active, and the next `next` gives it to the worktree. |
| Output | `SYNC <feature>: <branches.integration> y <branches.worktree> en <sha>`, then `Commits integrados (N):` and one line `<sha> <asunto>` for each commit step 1 brought into the integration branch (`N` is 0 and the list is empty when it brought none). Exit 0. |

Example: `qa` has a green commit, the integration branch did not advance, both checkouts are clean. `sync` fast-forwards `v2` to `wt/pipeline`, then `wt/pipeline` to `v2`, clears the worktree's three files and prints the commits. A second `sync` exits 1 with `no hay feature en implementación`.

### `install`: the MCP entry and the role tools

`install --agent claude`, and `install` without `--agent` (see «`install --agent`: the agent it installs»), writes, besides the role agents and the `SubagentStop` hook, the server's entry in the project's `.mcp.json` (the project root, next to the config).

| Aspect | Rule |
|---|---|
| Entry | `mcpServers.bdd-pipeline` is `{ "command": <launcher>, "args": ["mcp"] }`. The launcher is this checkout's `bdd-pipeline` file: written as `${HOME}/<relative path>` when it is under the user's home, so a committed `.mcp.json` does not carry the user name; by absolute path elsewhere. |
| Other keys | Only our entry is added or replaced: every other server and every other key of the file stays as it was. A file that does not exist is created. |
| Invalid file | A `.mcp.json` that is not valid JSON is not touched and `install` exits 1 with `bdd-pipeline: <ruta> no es JSON válido, no lo toco: <motivo>`, the message it already gives for `.claude/settings.json`. |
| Order | Everything (the agents, `.claude/settings.json` and `.mcp.json`) is rendered and checked before the first write: a bad file leaves the project as it was. |
| Output | One line per file, `escrito <archivo>` or `sin cambios <archivo>`, `.mcp.json` last. A second `install` writes nothing. |
| Role tools | The `tools:` line of every role template adds `mcp__bdd-pipeline__estado`, `mcp__bdd-pipeline__paquete`, `mcp__bdd-pipeline__spec`, `mcp__bdd-pipeline__gates`, `mcp__bdd-pipeline__etas`, `mcp__bdd-pipeline__progreso` and `mcp__bdd-pipeline__gate`, and its body says that the role may use those reads and runs only the gate of its own role. `tests/fixtures/tareas-hogar-agents/` changes with the templates. |

`doctor` is unchanged: it keeps checking Claude Code's hook and warns as today.

`init --install` runs `install` for Claude, so it also writes `.mcp.json`; it installs neither OpenCode nor Antigravity (each is one `install --agent` away).

### `install --agent`: the agent it installs

`install` installs the pipeline's access (the role agents, the gate at stop and the MCP server's entry) for one agent per run: Claude Code, OpenCode or Antigravity.

| Aspect | Rule |
|---|---|
| Usage | `install [--agent claude\|opencode\|antigravity]`. Without `--agent` it is `install --agent claude`. A missing value, an unknown value, a repeated `--agent` or any other argument exits 1 with `uso: bdd-pipeline install [--agent claude\|opencode\|antigravity]` and writes nothing. |
| Claude | `install --agent claude` writes exactly what `install` writes before this feature (`paths.agents`, `.claude/settings.json`, `.mcp.json`, see «`install`: the MCP entry and the role tools»), with the same output. |
| Where | Each agent's files live where that agent looks for them, under the project root (the config's directory), whatever the config says. `paths.agents`, `.claude/settings.json` and `.mcp.json` stay Claude's. |
| Independence | A run for one agent never reads, writes or deletes another agent's files: `install --agent opencode` leaves `paths.agents`, `.claude/`, `.mcp.json` and `.agents/` as they were. |
| Shared files | A config file the agent shares with the user (`.opencode/opencode.json` or `.opencode/opencode.jsonc`, `.agents/mcp_config.json`) gets only our entry added or replaced: every other key stays as it was. A file that does not exist is created. A file that is not valid JSON is not touched and `install` exits 1 with `bdd-pipeline: <ruta> no es JSON válido, no lo toco: <motivo>`. `.agents/hooks.json` is not ours for any agent: no run reads or writes it, so it stays as it is, valid or not. |
| Wholly ours | The role agent files, `.opencode/plugins/bdd-pipeline.ts` and Antigravity's hook files (`.agents/hooks/<rol>.json`) are written whole: whatever they held is replaced. Any other file in those directories stays as it was. |
| Order | Every file of the run is rendered and checked before the first write: a bad file (an overlay that does not render, a shared file that is not valid JSON) leaves the project as it was. |
| Output | One line per file, `escrito <archivo>` or `sin cambios <archivo>` (the path relative to the project root): the role agents in chain order (`roles.specification`, then `roles.implementation`), then the stop wiring (`.claude/settings.json`; `.opencode/plugins/bdd-pipeline.ts`; Antigravity's `.agents/hooks/<rol>.json`, one per role in the same chain order), the MCP config file last. A second `install` with the same `--agent` writes nothing and prints only `sin cambios` lines. |
| Role agents | Every agent's role files are rendered from the same templates, `agents.vars` and overlays as Claude's: the same body, with the frontmatter translated to each agent's format. `name` and `description` are kept; `model` follows each agent's rule below; Claude-only fields (`effort`, `omitClaudeMd` and Claude's `tools:` list) are not written. `agents.roles` must still have every role, with the message it gives today. |
| No rules file | `install` writes no `AGENTS.md`, `GEMINI.md`, `.agents/rules/` or any other rules file for any agent: an agent without the project's `CLAUDE.md` learns how to drive the chain from the server's `instructions` (see «`mcp`: the server»). |
| `Firma:` | `next`'s `Firma:` does not change for any agent: it keeps reading `paths.agents` and `agents.roles` as today. |
| `doctor`, `init` | `doctor` is unchanged: it checks Claude Code's hook only. `init --install` installs Claude only. |

The files of each agent:

| `--agent` | Role agents | Stop wiring | MCP config |
|---|---|---|---|
| `claude` | `<paths.agents>/<rol>.md` | `.claude/settings.json` (the `SubagentStop` hook) | `.mcp.json`, `mcpServers.bdd-pipeline` |
| `opencode` | `.opencode/agents/<rol>.md` | `.opencode/plugins/bdd-pipeline.ts` | `.opencode/opencode.json`, `mcp.servers.bdd-pipeline` |
| `antigravity` | `.agents/agents/<rol>.md` | `.agents/hooks/<rol>.json`, one per role, named by the role's agent file | `.agents/mcp_config.json`, `mcpServers.bdd-pipeline` |

The launcher: every file that runs this checkout's `bdd-pipeline` (an MCP entry, a role agent that declares the server, the plugin, a hook file) follows `.mcp.json`'s rule: when the checkout is under the user's home the file does not carry the user name, and elsewhere it names the launcher by absolute path. How each file avoids the name is in each agent's rule below.

Example: this checkout is `/home/ana/Work/bdd-pipeline`, the project `/home/ana/proyecto` has the roles `analyst`, `spec-writer`, `gherkin-writer`, `core` and `qa`, and nothing of OpenCode. `install --agent opencode` prints `escrito .opencode/agents/analyst.md`, `escrito .opencode/agents/spec-writer.md`, `escrito .opencode/agents/gherkin-writer.md`, `escrito .opencode/agents/core.md`, `escrito .opencode/agents/qa.md`, `escrito .opencode/plugins/bdd-pipeline.ts` and `escrito .opencode/opencode.json`, and leaves `.claude/`, `.mcp.json` and `.agents/` untouched. Run again, it prints the same seven files with `sin cambios`. `install --agent cursor` exits 1 with `uso: bdd-pipeline install [--agent claude|opencode|antigravity]`.

### `install --agent opencode`

OpenCode's files follow its documented V2 format.

| Aspect | Rule |
|---|---|
| Role agents | `.opencode/agents/<rol>.md` for each role of `roles.specification` and `roles.implementation`. Frontmatter: `name`, `description`, `mode: subagent`, `model` (below; only when the config sets one) and `permissions` (below). |
| Model | By default the agent has no `model`, so the role uses the session's model. The optional config key `agents.opencodeModels`, an object `<rol>` → `"<proveedor>/<modelo>"`, sets it per role with OpenCode's exact name (table below). It is read only by `install --agent opencode`: a bad value stops no other command and no other agent's `install`. `agents.roles.<rol>.model` and `agents.roles.<rol>.effort` do not reach OpenCode's files. |
| Access | `permissions` has one entry `{ action: bdd-pipeline_<tool>, resource: "*", effect: deny }` for each action tool of the server `bdd-pipeline` the role must not have (`next`, `skip`, `reopen`, `merge`, `audit`, `doctor`, `start`, `sync`). It has no other entry: the role's other tools, the server's reads and `gate` included, are what OpenCode gives an agent by default. |
| MCP entry | `mcp.servers.bdd-pipeline` is `{ "type": "local", "command": [<launcher>, "mcp"] }`. The launcher is `{env:HOME}/<relative path>` (OpenCode's documented expansion) when the checkout is under the user's home, else the absolute path. |
| MCP file | `.opencode/opencode.json`. When it does not exist and `.opencode/opencode.jsonc` does, the entry goes to `.opencode/opencode.jsonc` (a file with comments is not valid JSON: the shared files' rule applies and `install` exits 1). With neither, `.opencode/opencode.json` is created. A root `opencode.json` or `opencode.jsonc` is never touched. Only `mcp.servers.bdd-pipeline` is added or replaced: the other servers, the other keys of `mcp` and every other key stay. |
| Stop plugin | `.opencode/plugins/bdd-pipeline.ts`: a default export that OpenCode loads as a plugin, with an `id` (`bdd-pipeline`) and a `setup` function (the form OpenCode 2.5.1 loads; a V1 plugin, a named exported function, does not load). It imports nothing but Node's built-ins: no import of OpenCode's packages, and `install` writes no `package.json` and installs nothing. The names of OpenCode's events and calls it uses are the implementation's. When the checkout is under the user's home the file names the launcher by its path relative to the home, joined at run time with the home directory of the user running OpenCode; else by absolute path. What it does: «The gate at stop in OpenCode and Antigravity». |

The model of each role:

| `agents.opencodeModels` | Result |
|---|---|
| No `agents.opencodeModels`, or the role is not in it | No `model` key: the role uses the session's model |
| The role has a name of that form (a provider, `/` and a model, neither empty, without spaces; the model may hold more `/` and a variant `#…`), e.g. `openai/gpt-5#high` | `model` is that text as it is: `openai/gpt-5#high`. `install` does not check that OpenCode has the provider connected |
| It names a role that is not in `roles.specification` nor in `roles.implementation` | `install` exits 1 before the first write: `bdd-pipeline: agents.opencodeModels.<rol>: <rol> no está en roles.specification ni en roles.implementation` |
| A value that is not text of that form, e.g. `gpt-5`, `openai/` or `5` | `install` exits 1 before the first write: `bdd-pipeline: agents.opencodeModels.<rol> tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode`. When the key itself is not an object: `bdd-pipeline: agents.opencodeModels tiene que ser un objeto <rol> → "<proveedor>/<modelo>"` |

Example: with `agents.roles.core` `{ "model": "claude-opus-5-5", "effort": "medium" }`, and no `agents.opencodeModels`, `.opencode/agents/core.md` has no `model`, no `effort` and no `tools`, and the body of `.claude/agents/core.md`. With `agents.opencodeModels` `{ "core": "openai/gpt-5" }` it has `model: openai/gpt-5`, and the other roles' files have no `model`. With this checkout at `/home/ana/Work/bdd-pipeline`, `.opencode/opencode.json` gets `"mcp": { "servers": { "bdd-pipeline": { "type": "local", "command": ["{env:HOME}/Work/bdd-pipeline/bdd-pipeline", "mcp"] } } }` next to its existing keys; with the checkout at `/opt/bdd-pipeline`, the command is `["/opt/bdd-pipeline/bdd-pipeline", "mcp"]`.

### `install --agent antigravity`

| Aspect | Rule |
|---|---|
| Role agents | `.agents/agents/<rol>.md` for each role of `roles.specification` and `roles.implementation`. Frontmatter: `name`, `description`, `model` (a tier, below), `tools` and `mcpServers` (the access, below) and `hooks: [../hooks/<rol>.json]`, the path of the role's hook file relative to the agent file. `hooks` is a list of paths: a hook written in the frontmatter itself makes Antigravity drop the whole agent without a message. |
| Model | Antigravity takes only `pro`, `flash` or `inherit`; the tier is derived from `agents.roles.<rol>.model`, checked in this order: an id with `opus` or `pro` in its name gives `pro`; with `sonnet`, `haiku` or `flash`, `flash`; anything else (including `inherit`), `inherit`. |
| Access | The role's `mcpServers` is a list with one entry, the server with `name: bdd-pipeline`, and with the `command` and `args` of the MCP entry (below) and `disabledTools` with exactly the action tools the role must not have: `next`, `skip`, `reopen`, `merge`, `audit`, `doctor`, `start` and `sync`. The server's reads and `gate` stay available without being listed anywhere. `tools` is exactly `[read_file, edit_file, write_file, run_command, send_message, grep_search, list_dir]`, the same for every role: without it Antigravity gives the subagent no tool to edit files or run commands, and with a name it does not know the subagent does not start. |
| MCP entry | `.agents/mcp_config.json`, entry `mcpServers.bdd-pipeline`. When the checkout is under the user's home it is `{ "command": "sh", "args": ["-c", "exec \"$HOME/<relative path>\" mcp"] }`: Antigravity expands no variable in `command`, so a shell does. Elsewhere it is `{ "command": <absolute path>, "args": ["mcp"] }`. Only that entry is added or replaced. `install` writes nothing in `~/.gemini`. |
| Stop hook | `.agents/hooks/<rol>.json`, one per role, holds exactly one hook: `{ "bdd-pipeline": { "Stop": [ { "type": "command", "command": "<launcher> hook --agent antigravity --rol <rol>", "timeout": <seconds> } ] } }`, with the role fixed in the command. The handler goes directly in the event's list: nested in a `hooks` list, Antigravity accepts it and never runs it. `timeout` is always written: `hook.timeout`, or 1800 when it is not set; without it Antigravity cuts the hook at 30 s and lets the role stop without a gate. Under the user's home the command does not carry the user name: a shell resolves `$HOME` when the hook runs; elsewhere the launcher is the absolute path. `hook.statusMessage` and `hook.replaces` are Claude's only: they do not reach these files. `.agents/hooks.json` is neither written nor read. What the hook does: «The gate at stop in OpenCode and Antigravity». |

Example: `agents.roles` gives `analyst` `claude-opus-5-5`, `spec-writer` `claude-sonnet-5-5`, `core` `gemini-3-pro`, `qa` `claude-haiku-4-5` and `cleaner` `inherit`: their files have `model: pro`, `model: flash`, `model: pro`, `model: flash` and `model: inherit`. With `hook.timeout` 1800 and this checkout at `/opt/bdd-pipeline`, `.agents/agents/core.md` has `hooks: [../hooks/core.json]`, and the `Stop` hook of `.agents/hooks/core.json` runs `/opt/bdd-pipeline/bdd-pipeline hook --agent antigravity --rol core` with `timeout` 1800 and no `statusMessage`; with no `hook.timeout`, `timeout` is 1800 too. With this checkout at `/home/ana/Work/bdd-pipeline`, `mcpServers.bdd-pipeline` is `{ "command": "sh", "args": ["-c", "exec \"$HOME/Work/bdd-pipeline/bdd-pipeline\" mcp"] }`. The run prints the role agents, then `.agents/hooks/analyst.json` and the other roles' hook files, then `.agents/mcp_config.json`. A user's `.agents/hooks.json` with the text `{ roto` stays as it was and `install` exits 0.

### The gate at stop in OpenCode and Antigravity

OpenCode's plugin and the `Stop` hook of each Antigravity role keep the contract of Claude's `SubagentStop` hook: both run this checkout's `bdd-pipeline hook`, so the rule lives in one place. Neither OpenCode nor Antigravity documents a subagent stop event that names the role. OpenCode's plugin uses the end of a child session's run, which names the session's agent. Antigravity's `Stop` payload names no agent (it has `conversationId`, `rootConversationId`, `cwd`, `terminationReason` and others), so the role is fixed in the hook file its agent names.

| Aspect | Rule |
|---|---|
| When | OpenCode: each time a child session (a session with a parent) finishes a run. The main session finishing a run never runs a gate. When OpenCode's event subscription ends without the plugin having been closed (its server restarted), the plugin subscribes again, waiting longer after each failed try up to a fixed cap (the times are the implementation's); once closed, it does not. Antigravity: each time a role's subagent stops, by the `Stop` hook its agent file names. The main session's stop runs none of these hooks. |
| The role | Only from what the stop itself says about the agent that stopped: in OpenCode, the agent of the child session; in Antigravity, the role named by `--rol` in the role's own hook file. The name must be one of `roles.specification` or `roles.implementation` (each role's agent file is named after it). It is never inferred from `progreso.log`, the reports, `paquete-actual`, the last role `next` gave or anything else. |
| Not a role | When the role cannot be identified that way (the orchestrator's stop, a subagent that is not a role, a `--rol` that names no role of the chain), the stop passes: no gate runs, nothing is printed and nothing is written, as today's hook does for an agent that is not a role. |
| The agent's id | The id of the stopped agent (the block counter of `hook.maxBlocks`, the record in `<tmp>/tiempos.jsonl`) is the child session's id in OpenCode and the payload's `conversationId` in Antigravity (the subagent's own, the same each time it goes on; not `rootConversationId`). |
| Same rule as Claude | For an identified role, everything the `SubagentStop` hook does applies unchanged: the gate runs where the role works; `hook.maxBlocks` blocks at most; a fresh `STATUS: QUESTION` or `STATUS: BLOCKED` report lets the role stop without a gate; a role that changed nothing since its previous block is let stop; another gate's lock is waited for up to `hook.waitMinutes`; the gate gets `hook.gateMinutes`; the stop is appended to `<tmp>/tiempos.jsonl` and its lines to `<tmp>/progreso.log`. |
| Working interval | No transcript is read (OpenCode's call carries none, and Antigravity's `transcriptPath` is not used): the run's start is the previous stop's end, as the hook does today when the event carries no transcript. |
| OpenCode's call | The plugin runs `<launcher> hook` in the project root, without `CLAUDE_PROJECT_DIR`, with `{ "agent_type": <agent name>, "agent_id": <child session id> }` on stdin, Claude's input without a transcript, and reads its exit code and stderr. |
| Antigravity's call | `hook --agent antigravity --rol <rol>` reads Antigravity's `Stop` payload on stdin. Antigravity runs it in the hook file's directory (`.agents/hooks`), so it finds the project's config from there, in a parent directory. `hook` without `--agent` reads Claude's event, as today. |

The failure goes back to the role as each agent allows, with the same text in every agent (the gate's output, or `otro gate sigue corriendo tras N min; …`):

| Agent | The role may stop | The role must go on |
|---|---|---|
| Claude | `hook` exits 0 (as today) | `hook` exits 2 with the text on stderr (as today) |
| OpenCode | The plugin sends nothing | The plugin sends the text as a message to the child session, which goes on working |
| Antigravity | `hook --agent antigravity --rol <rol>` prints nothing and exits 0: the loop ends | It prints on stdout only the JSON object `{"decision":"continue","reason":<text>}` and exits 0: Antigravity injects `reason` as a system message and the loop goes on |

Known limits: neither event is documented to fire for subagents; that both do, and that the role goes on with the failure, was tried live on Antigravity (agy) 1.4.12 and OpenCode 2.5.1, and another version may differ. Antigravity loads the project's agents, hooks and MCP server only once the user trusts the folder: until then the role agents, their gate at stop and the server are not there. Antigravity's hooks and OpenCode's plugins fail open (a crash, a timeout or a plugin OpenCode does not load lets the role stop). A run that finishes while the plugin has no subscription is not judged. In every case, and for every agent, `next` still refuses to move on without the previous role's green gate (see «`next`: the green gate of the previous role»).

Example: in OpenCode the orchestrator launches `core`, which runs in the child session `ses_42`, commits `abc1234` and finishes its run. The plugin runs `hook` with `{ "agent_type": "core", "agent_id": "ses_42" }`; the gate fails at step `crap`, `hook` exits 2 and the plugin sends its text to `ses_42`, whose `core` goes on: `gate-bloqueos-ses_42` counts 1. When `ses_42` finishes a run again with a green gate, the stop is appended to `<tmp>/tiempos.jsonl` as DONE and nothing is sent. When the main session finishes a run, or a child session of the agent `general`, nothing runs and nothing is written. In Antigravity, the same failure of `core` in the conversation `conv_7` makes `hook --agent antigravity --rol core` print `{"decision":"continue","reason":"…GATE core: FALLA en crap…"}` and exit 0, and `gate-bloqueos-conv_7` counts 1.

### The docs of `install --agent`

The docs change in the same commit as the behavior: the `install` entry in `docs/commands.md` (the `--agent` option, each agent's files, and the known limits of the OpenCode and Antigravity stop wiring, the trust Antigravity asks for included), the `hook` entry (`--agent antigravity --rol <rol>` and the OpenCode plugin's call), `install`'s row in `README.md` and `README.es.md` (its purpose now names the agent), `docs/orchestration.md` (it says the agents are installed in `.claude/agents/`), and `agents.opencodeModels` in `docs/config.md` (its row) and `docs/tuning.md` (its entry: the right value depends on the providers connected in OpenCode).

### The docs of the MCP server, `start`, `sync` and the green gate

The docs change in the same commit as the behavior: the entries `mcp`, `start` and `sync` in `docs/commands.md` and their rows in `README.md` and `README.es.md`; the `install` entry (it now writes `.mcp.json`) and the `next` entry (the green gate, the pointer it writes in the worktree) in `docs/commands.md`; `docs/orchestration.md` for the cycle with `start`, `sync` and the gate `next` requires; `docs/self-hosting.md` for the server running from the stable copy; `docs/config.md` for any new key (there is none planned).

### `init`: the `blood` preset

Blood is Anomaly's general-purpose language (`.blood` sources, `package.blood` manifest). Blood gets what Python got: `init`, `generate`, `acceptance-mutate` and `mutate` know it. The output and behavior for TypeScript, Python and Flutter projects do not change.

`init [--preset ts|flutter|python|blood]`: the unknown-preset error lists `blood` too.

| Aspect | Rule |
|---|---|
| Detection | Without `--preset`, in this order: `pubspec.yaml` is flutter; `package.blood` or `workspace.blood` is blood; the Python markers are python; anything else is ts. A project with `package.blood` and a `requirements.txt` is blood. |
| `generatedDir` | `tests/acceptance/generated` |
| `generatedSuffix` | `_acceptance_tests.blood` (Blood discovers tests only in `*_tests.blood`) |
| `stepsModule` | `tests/acceptance/steps_tests.blood` (a test file, so it stays out of `blood build` and may use `provide`) |
| `equivalenceModule` | `tests/acceptance/equivalence_tests.blood` (a test file, for the same reasons) |
| `runCommand` | `["blood", "test"]`. The runner appends the feature's generated file: a directory there would run every feature against one feature's mutated IR. |
| `mutationRunner` | Not written: the default `process` applies. |
| `gate.vars.testCommand` and `gate.steps.test` | `blood test` |
| `agents.vars` | Python's: `src/core`, `src/ui`, `src/routes`, `src/adapters`, `tests/hardening`; `acceptanceCommand` is `blood test tests/acceptance`. |
| `workspace.blood` | `init` writes the same paths. It never inspects the project's layout. |
| Not done | `init` does not edit `package.blood`, does not download anything and does not check Blood's version. `doctor`, `install` and the agent templates are unchanged. |

The values are starting values that `docs/tuning.md` already tells each project to review. Its entry says, for Blood: with a `workspace.blood` root, every `.blood` file belongs to one package, so the acceptance paths must point inside a member; and run `blood pkg add regex --test` once (see «The Blood steps module»).

Example: in a directory with `package.blood` and `requirements.txt`, `init` writes the `blood` preset. With `pubspec.yaml` too, it writes flutter. `init --preset rust` fails and the message lists `ts`, `flutter`, `python` and `blood`.

### `generate`: Blood entrypoints and runtime

`generate` with a `generatedSuffix` that ends in `.blood` writes, per feature, `ir/<stem>.json` as today and a Blood entrypoint, plus a full copy of the Blood runtime in `generatedDir`, named as a test file (`*_tests.blood`), so the generated suite runs without bdd-pipeline installed.

| Aspect | Rule |
|---|---|
| Entrypoint | One `test` per scenario and per Examples row. Its name carries the scenario's number and name and, for a row, the row's number. |
| Semantics | The same as the TypeScript and Python runtimes: Background steps run before each scenario; Examples rows each run; a capture that is a whole `<placeholder>` is replaced by the row's value; when the row lacks it the step fails with `Falta el valor de <x> en el ejemplo`. |
| One pattern per step | Each step matches exactly one pattern of the steps module. None: `Paso no soportado: "<texto>"`. More than one: `Paso ambiguo (N handlers): "<texto>"`. |
| IR at run time | The runtime reads the IR at run time; the environment variable `ACCEPTANCE_IR` overrides its path. A scenario missing from the IR fails asking to regenerate the entrypoints. |
| Namespaces | Derived from the steps module and the package: no new config key. |
| Values | A captured value reaches the handler as text; the handler converts it. |
| Verdict cache | A cached verdict of `blood test` never hides a mutant: neither a mutated IR in `acceptance-mutate` nor a mutated source in `mutate`, also with `--workers` copies that share the cache. |
| Without the package | `generate` does not check for the `regex` package. Without it the generated suite does not compile: exit 2 with `regex.… is not bound`. |

Blood's `package.blood` may limit `test_caps`: the docs say it must grant the generated tests `.Env` and `.Fs`.

Example: a feature `suma.feature` with a Background, scenario 2 «Sumar dos números» and an Examples table of 3 rows gets `ir/suma.json`, `suma_acceptance_tests.blood` with 3 tests for scenario 2 (named with `2`, the name and `1`, `2`, `3`), and the runtime next to it.

### The Blood steps module

The steps module (`stepsModule`, a `.blood` file) is one `run` with a `match` on the pattern, plus a list of patterns. Each pattern is written twice: once in `patterns()` and once as the `match` arm.

| Aspect | Rule |
|---|---|
| Functions | The module defines `create_world()`, `patterns() -> Vec<str>` and `run(pattern, mut world, values: [str])`. |
| `run` | May declare `needs` (any service `std.sys.Host` provides: files, environment, clock, processes) and `fails` (any error, which fails the step with its message). |
| Patterns | Each pattern is a regular expression of the official `regex` package. Raw strings are the documented form: `r"^sumo (\d+)$"`. The regex is searched in the step's text, not anchored, like `re.search` and the TypeScript `RegExp`: `^` and `$` are the author's. |
| Choice | The runtime picks the one pattern of `patterns()` that matches and calls `run` with that same string and groups 1 to n as `values`, in order. |
| Group that did not take part | Arrives as `""`, and cannot be told from a group that matched nothing. |
| Unhandled | `run` tells whether it handled the pattern (its `_` arm says no). A pattern listed in `patterns()` that `run` does not handle fails the step with `Paso no soportado: "<texto>"`, never a silent pass. |
| Invalid regex | A pattern that is not a valid regular expression fails the step with a message that names the pattern. |
| The package | `blood pkg add regex --test` once: a test dependency, pinned in `package.lock`. `init` does not do it. |

Example: `patterns()` lists `r"^sumo (\d+) y (\d+)$"`; the step `sumo 2 y 3` calls `run` with that pattern and `values = ["2", "3"]`. If `patterns()` lists `r"^resto (\d+)$"` but `run` has no arm for it, the step `resto 4` fails with `Paso no soportado: "resto 4"`.

### `acceptance-mutate` on a Blood project

| Aspect | Rule |
|---|---|
| Kills | Only exit 1 of `blood test` kills a mutant (an assert, a trap or an uncaught error). |
| Infrastructure | Exit 2 (does not compile, unknown target, no test matches) and any other exit are infrastructure errors of the run, as for pytest. |
| `in-process` | Not supported for Blood: the docs say to keep `process`, as for Python. |
| Equivalence module | A `.blood` file, chosen by its extension like `.py`; `.ts` and `.py` keep working. It defines `is_equivalent(feature, candidate) -> bool`; the IR types (`Feature`, `Scenario`, `Step`, and the candidate's `scenario`, `example`, `key`, `mutated`) come from the generated runtime, so `generate` must have run (`acceptance-mutate` runs it first). The file must exist, as for Python. |
| Bridge | bdd-pipeline's bridge runs as a test, reading its input path and writing its output path from environment variables, with `BLOOD_NO_VERDICT_CACHE=1`. It is not left in the project after the run: the project's own `blood test` neither compiles nor lists it. |
| Module failure | A module that does not compile, or an `is_equivalent` that fails, is an infrastructure error of the run, as a Python module that raises. |

Example: a mutant whose run ends with exit 1 is killed; one that ends with exit 0 survives; one that ends with exit 2 stops the run as an infrastructure error.

### `mutate` on a Blood project

`mutate` reads a `.blood` file as Blood.

| Aspect | Rule |
|---|---|
| Not code | `//` and `///` comments, strings (`"..."`, `"""..."""`, `r"..."`, `r#"..."#`) and chars (`'x'`). |
| Code in strings | The `${...}` holes of a string are code, as in JavaScript templates. |
| Mutated | The same kinds as JavaScript: comparison, equality, arithmetic, `true`/`false`, `&&`/`||`. No new kinds. |
| Never mutated | `->`, `=>`, `?`, `??`, `..`, `..=` and the angle brackets of a type (`Vec<T>`). There is no `return` mutation. |
| Runner | `blood test` is a known runner: it adds `--fail-fast` unless `-x` or `--fail-fast` is already written. For the killer-first runs it accepts test files: those matching the target's stem are `<stem>_tests.blood`. |
| Compiler rejects | For a `.blood` target, a mutant whose run exits 2 is neither killed nor a survivor: it is left out of the score, counted on its own line of the summary, not recorded in `mutantes-muertos.json`, and runs again next time. A timeout still kills. |
| Unchanged | Other languages do not change. A suite that exits 2 without mutants still exits 1 with `la suite falla sin mutantes (exit 2): no hay nada que medir`. |

Example: in `a >= b && ok`, `>=` and `&&` are mutated; in `fn f(x: Vec<int>) -> int`, neither `<`, `>` nor `->` is. A mutant `a - b` that the compiler rejects (exit 2) is not counted in the score; with 4 killed and 1 survivor the score is 4 of 5, and the summary counts the rejected one apart.

### The docs of the Blood support

The docs change in the same commit as the behavior: `docs/acceptance.md` gets a `## Blood` section next to `## Python` (the layout, the steps module, `blood pkg add regex --test`, what happens without it, `test_caps` with `.Env` and `.Fs`, `workspace.blood` and the acceptance paths inside a member, `process` only, the equivalence module, and the Blood version it was tested with, 0.0.28, with the warning that Blood is pre-alpha and has no backward compatibility before 1.0); `docs/commands.md` (`init`, `generate`, `acceptance-mutate`, `mutate`), `docs/tuning.md`, `README.md` and `README.es.md` name Blood where they list the stacks and runners.

Tests: this repo's tests never require `blood`. They use a fake `blood`; a test against the real binary skips when `blood` is not on the PATH. No new dependency.
