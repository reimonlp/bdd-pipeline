# Commands

The full behavior of each `bdd-pipeline` command. The [README](../README.md#commands) has the one-line summary of each.

`init`, `next`, `skip`, `merge`, `reopen`, `sync`, `abort`, `follow`, `status`, `gate`, `audit` and `generate` take only the arguments listed here. `-h` or `--help` shows their usage and runs nothing. Anything else exits 1 before the command reads the config or changes a file, with `bdd-pipeline <command>: opción desconocida <option>`, or `argumento de más <argument>` for one that is not an option.


## Set up a project

<details id="cmd-init">
<summary><code>init [--force] [--preset ts|flutter|python] [--integration &lt;branch&gt;] [--worktree &lt;path&gt;] [--install]</code></summary>

Scaffolds `bdd-pipeline.config.json`, package templates and pipeline structure in the project root. The `ts` preset runs the Gherkin mutants `in-process` and sets `gate.vars.testCommand` to `./node_modules/.bin/vitest run`, a runner `mutate` stops at the first failure (the local bin, since `npx` adds about 0.2 s to each run); the roles' green check (`agents.vars.unitCommand`) stays the gate's `test` step (`npm test`). See [Per-project tuning](tuning.md) for what each project still has to set.

</details>

<details id="cmd-install">
<summary><code>install [--agent claude|opencode|antigravity]</code></summary>

Installs the pipeline's access (the role agents, the gate at stop and the MCP server's entry) for one agent per run: Claude Code (the default), OpenCode or Antigravity. A run for one agent never reads or changes another agent's files, and none writes a rules file (`AGENTS.md`, `GEMINI.md`). Any other argument exits 1 with `uso: bdd-pipeline install [--agent claude|opencode|antigravity]`.

| Agent | Role agents | Gate at stop | MCP entry |
|---|---|---|---|
| `claude` | `<paths.agents>/<rol>.md` | `.claude/settings.json` (`SubagentStop`) | `.mcp.json`, `mcpServers.bdd-pipeline` |
| `opencode` | `.opencode/agents/<rol>.md` | `.opencode/plugins/bdd-pipeline.ts` | `.opencode/opencode.json` (`.opencode/opencode.jsonc` when only that one exists), `mcp.servers.bdd-pipeline` |
| `antigravity` | `.agents/agents/<rol>.md` | `.agents/hooks/<rol>.json` | `.agents/mcp_config.json`, `mcpServers.bdd-pipeline` |

**Every agent.** The files go under the project root. In an MCP config file only our entry is added or replaced; the role agents, the plugin and Antigravity's hook files are written whole. Every file is rendered and checked before the first write: a shared file that is not valid JSON (one with comments included) is not touched and `install` exits 1 (`bdd-pipeline: <ruta> no es JSON válido, no lo toco: …`). It prints one line per file, `escrito <archivo>` or `sin cambios <archivo>`: the role agents in chain order, the stop wiring, the MCP config last. When this checkout is under the user's home no file carries the user name; elsewhere they name the launcher by absolute path. The role agents have the server's reads and `gate`, not its other actions; the orchestrator (the main session) has every tool.

**Claude Code.** Renders role agents from templates into `paths.agents`, wires the `SubagentStop` hook in `.claude/settings.json` and writes the MCP server's entry in the project's `.mcp.json` (next to the config): `mcpServers.bdd-pipeline` is `{ "command": <launcher>, "args": ["mcp"] }`, the launcher written as `${HOME}/<path>` when this checkout is under the user's home (so a committed file carries no user name), else by absolute path. The role agents list the server's reads and its `gate` among their `tools:`.

**OpenCode.** The role agents have Claude's description and body, `mode: subagent`, and a `deny` permission for each action they must not have. A role uses the session's model, unless the optional [`agents.opencodeModels`](config.md#config-schema) names one for it, written as it is; the `model` and `effort` of `agents.roles` do not reach OpenCode. A role outside the chain or a value that is not `<proveedor>/<modelo>` there exits 1 before the first write; only this `install` looks at that key. The plugin needs no package: each time a child session finishes a run it runs [`hook`](#cmd-hook) with that session's agent, and sends a failure back to it as a message. When OpenCode's event subscription ends (its server restarted) the plugin subscribes again, waiting from 50 ms up to 5 s between tries. A root `opencode.json` is never touched.

**Antigravity.** The role agents have Claude's description and body, the tier derived from the model of `agents.roles` (`opus` or `pro` in the id: `pro`; `sonnet`, `haiku` or `flash`: `flash`; anything else: `inherit`), the tools to read, edit and run commands (without that list Antigravity gives a subagent none of them), the server with the other actions in `disabledTools`, and the path of the role's hook file. Each hook file runs `hook --agent antigravity --rol <rol>` at the role's `Stop`, with `hook.timeout` as its timeout (1800 s when it is not set: Antigravity's own default, 30 s, would let the role stop without a gate). `hook.statusMessage` and `hook.replaces` are only Claude's. `.agents/hooks.json` is neither read nor written, and nothing is written in `~/.gemini`. Antigravity loads the project's agents, hooks and MCP server only once you trust the folder: until then none of them is there.

**Known limits of the gate at stop in OpenCode and Antigravity.** Neither documents a stop event for subagents: what `install` wires was tried live on OpenCode 2.5.1 and Antigravity (agy) 1.4.12, and another version may differ. Both fail open: a crash, a timeout or a plugin or hook that does not load lets the role stop without a gate. A run that finishes while OpenCode's plugin has no subscription is not judged. In every case `next` still refuses to move on without the previous role's green gate.

</details>

<details id="cmd-doctor">
<summary><code>doctor [--smoke]</code></summary>

Validates configuration, git branches, worktree link, paths, tools, and hooks before starting. It also repairs, in the loaded config file, the broken `gate.trailer` an earlier `init` wrote (the dot before `com` escaped twice), and warns to commit the file. In both checkouts it restores a file a killed `mutate` left mutated (a `tmp/mutando.json` whose pid is dead) and warns. It also warns, without failing, when the Gherkin mutation uses the `process` runner (set or by default) and no TypeScript file in the steps module's directory mentions `async`, `await`, `Promise` or `.then(`: those handlers look synchronous, so `"mutationRunner": "in-process"` ([tuning, point 5](tuning.md#5-mutate-gherkin-without-restarting-the-runner-acceptancemutationrunner)) would likely fit. Three more warnings cover what breaks a gate later: the steps module exists and `acceptance.equivalenceModule` does not; a step some role uses runs the acceptance tests without `{{implementedTests}}` or `{{packageTests}}` (npm scripts are followed), so it also runs the pending features; a step needs Docker, directly or through the Supabase CLI, and `docker info` fails, with the reason.

`--smoke` also runs the gates, in a throwaway clone of the last commit in the system's temp dir (uncommitted changes do not count; the project is not touched). It replaces the features with a toy one plus a pending one without steps, commits as each implementation role, runs its gate and the Gherkin mutation, and then checks that the acceptance gate fails with a broken scenario and the hardener's with a weakened unit test. Any surprise is an error (exit 1). It needs TypeScript steps, Vitest, and `core`, `acceptance` and `hardener` among the implementation roles. It leaves out the gate of a role that starts a server, and lists the steps the toy feature does not reach (Playwright and steps with `when`).

</details>

## Drive the chain

<details id="cmd-start">
<summary><code>start &lt;feature&gt; [pedido]</code></summary>

Begins the specification of a feature in the main checkout, whatever the current directory. `<feature>` is lowercase kebab-case (letters, digits and single hyphens); anything else, no name or more than two arguments exits 1 with `uso: bdd-pipeline start <feature> [pedido]`. When `docs/pipeline/paquetes/<feature>.md` does not exist, it creates it from `docs/pipeline/paquete.plantilla.md` with `# <feature>` as title and `- L1 (<today>): <pedido>`, the request verbatim (without a request it exits 1 and creates nothing); an existing package is activated as it is, and a request given then is not written (it says so). It writes the package path in the main checkout's `<tmp>/paquete-actual` and prints `Feature activa: <feature>` (or `<feature> ya está activa.`) and that `next` gives the analyst. It does not commit: the analyst's commit carries the package. It refuses (exit 1, nothing written) the feature the worktree already implements, and a new feature while the main checkout's active feature is another one that has not reached the worktree; a main checkout pointer that names the worktree's feature is replaced.

</details>

<details id="cmd-next">
<summary><code>next [--opus] [--especificacion] [--auto-skip]</code></summary>

Prints the estimate, the follow command and the next role's launch prompt (`SIGUIENTE: ...`), including the handoff commit messages and a compact `git diff --stat` of files changed so far in the feature. When the role can be skipped, it prints a `SALTEAR: ...` line with the command first; with `--auto-skip`, it runs `skip` on consecutive skippable implementation roles in one invocation (printing `SALTEADO: <rol> — <motivo>`) and falls back to printing the role's launch prompt if its skip gate fails. When the next role belongs to a `roles.parallel` group with more than one pending role, it prints `PARALELO: <r1>, <r2>` with one prompt per role targeting `<worktree>-<rol>` (branch `<branches.worktree>-<rol>`); once all parallel branches have commits, it prints `SIGUIENTE: merge`. It follows the worktree's feature (`<tmp>/paquete-actual` of the worktree, else of the main checkout); with `--especificacion`, only the main checkout's feature and its specification roles, so the next feature is specified while the worktree implements the current one: once specified, it says to get it approved and to ask `next` after the current feature's sync. Without a feature it points to `start`. When it has to read the package the pointer names (from the `spec-writer` on) and it is not on disk, it ends with 1 and says so: `bdd-pipeline: el paquete <ruta>, que nombra <tmp>/paquete-actual, no existe en disco`.

The green gate of the previous role: walking the chain in order, a role is passed when it is done (a commit since the feature base for an implementation role, after a `reopen` a commit after it; its package section filled for `spec-writer` and `gherkin-writer`; a commit for the `analyst`) and its commit is green: the role's green stamp (`gate-verde-<rol>`, in the checkout where it works) names its newest `By <rol>.` commit (for a specification role, the newest one in the main checkout that changes the package; for a pending parallel role, the one on its branch, judged before `merge`). A config change after the gate passed does not undo it. `next` gives the first role that is not passed: a done role without a green gate comes again, its prompt preceded by one line, the first of the output: `El commit <sha> de <rol> tiene el gate en rojo (paso <paso>): relanzá a <rol> …`, `El commit <sha> de <rol> no tiene gate verde: corré <commands.gate> <rol> donde trabaja el rol antes de seguir; si falla, relanzá a <rol>.` or `<rol> no tiene commit propio: lanzalo antes de seguir.` After `start`, the first specification role is the analyst; the last specification role must be green before the specification is complete. Specification roles are judged only while the feature is in specification: once it reached the worktree, only their package sections count. There is no option to skip this check.

When it gives the first implementation role of a specified feature and the worktree has no feature, it writes the package path in the worktree's `<tmp>/paquete-actual` (with `base-de-feature`) and says so first: `Anoté <paquete> en <tmp>/paquete-actual del worktree.` The approval of the specification stays with the orchestrator: `next` keeps printing its reminder. `ESTIMADO:` gives the role's median and p90 from its measured runs (active time, without the waits for the user; before there are enough, the gaps between the role's commits by author date, which a rebase keeps), what it already worked when it resumes (`Lleva …`) and when the rest of the chain would end (taking the maximum within each parallel stage); `ESPERAS:` lists the waits for the user apart (questions, blocks, the specification approval). Each estimate is recorded in `<tmp>/tiempos.jsonl` for `eta`.

</details>

<details id="cmd-skip">
<summary><code>skip &lt;rol&gt;</code></summary>

Skips a role with nothing to do, without launching a model: if its `roles.skippable` rule holds, leaves an empty commit `By <rol>.` with the reason and runs the role's gate on it. Exit 1, with the branch as it was, when the rule does not hold or the gate fails.

</details>

<details id="cmd-merge">
<summary><code>merge</code></summary>

Integrates completed parallel role branches (`<branches.worktree>-<rol>`, configured in `roles.parallel`) into the shared worktree branch, consolidates each parallel worktree's `<tmp>/tiempos.jsonl` and green gate stamp, and removes the temporary worktrees and branches. On a merge conflict, aborts the merge, restores the shared worktree to its pre-merge commit, leaves the parallel worktrees intact and exits 1.

</details>

<details id="cmd-reopen">
<summary><code>reopen &lt;rol&gt;</code></summary>

Rework after a later role (usually qa) found something: `next` launches `<rol>` again and then the roles after it, each needing a commit after the reopen (empty with `--allow-empty` when it has nothing to change). `abort` clears it.

</details>

<details id="cmd-sync">
<summary><code>sync</code></summary>

The final sync of a feature (the mid-chain sync of a spec rework stays manual). Preconditions, each a refusal with exit 1 that names it and changes nothing: the worktree has a feature (`<tmp>/paquete-actual`); its implementation chain is complete (`la cadena de <feature> no terminó (falta <rol>).`) and every role's commit is green as `next` judges it (`el commit de <rol> no tiene gate verde.`); the main checkout is on `branches.integration` and the worktree on `branches.worktree`; neither has uncommitted changes to tracked files (untracked files do not count). Then, in the main checkout, `git merge --ff-only <branches.worktree>` (`git merge --no-edit` when the integration branch advanced; on a conflict it aborts the merge and exits 1 with the conflicting files), and in the worktree `git merge --ff-only <branches.integration>` (if it fails, exit 1 with git's message: the first step stays, and a second `sync` finishes). It closes the feature: deletes the worktree's `<tmp>/paquete-actual`, `base-de-feature` and `reabierto`, and the main checkout's `<tmp>/paquete-actual` only when it names the same feature. It prints `SYNC <feature>: <integration> y <worktree> en <sha>` and `Commits integrados (N):` with one `<sha> <asunto>` line per commit it brought into the integration branch. It does not promote any other checkout.

</details>

<details id="cmd-abort">
<summary><code>abort [--hard] / reset</code></summary>

Resets the shared worktree back to the integration base commit and cleans ephemeral gate files (`--hard` clears active package). Exits 1 when git could not restore the worktree, with what it said on stderr; the ephemeral files are cleaned all the same.

</details>

## Watch progress

<details id="cmd-follow">
<summary><code>follow &lt;rol&gt; [min] [--continuar]</code></summary>

Streams the role's `progreso.log` and, every 5 minutes, a summary only when something changed (a test counter, or a `<tmp>/*.log` written since the follow started); a role past its estimate with no change says `sin actividad desde hace N min`, at most every 15 minutes. «Last news» is the newest modification among `progreso.log` and those logs. With `--continuar`, if nobody followed for over an hour the elapsed clock starts again. For a Monitor. It prints the role's `gate OK, permitiendo cierre del rol` line when it is appended after the follow started (or while nobody followed, with `--continuar`) and then exits 0; a line from before the follow, another role's line, a failed or waiting gate or a `no corro el gate` line does not end it. The summary ends with the ETA of the role (by its active time) and of the chain after it; a role that stopped with `QUESTION` or `BLOCKED` says `esperando tu respuesta (…) desde las HH:MM, hace N min; no cuenta en la ETA` instead of `sin actividad`.

</details>

<details id="cmd-status">
<summary><code>status</code></summary>

Shows the active feature, specification and implementation role progress, commits, and gates. A role's gate is that of its newest commit, judged as `next` does: `gate OK`, `gate en rojo: <step>` or `sin gate verde` (no result for that commit). Each role line ends with its ETA after ` · `, then `ETA de la cadena: …` (without the waits for the user) and `Esperas por vos (aparte de la ETA): …` when there are any.

</details>

<details id="cmd-eta">
<summary><code>eta [rol] [--ultimas N]</code></summary>

Estimate against actual: the last N (default 5) measured runs of each chain role, or of one, from the DONE stops in `tmp/tiempos.jsonl` of both checkouts. Each line gives the estimate `next` announced, the active minutes, the error in minutes and percent (minutes only when the estimate was 0 min), and the user waits apart. Under each line, indented four spaces, the run's split: `gate G min (N corridas, M fallidas), modelo X min`, with `, esperando otro gate W min` when the hook waited for another role's gate lock (hidden when it rounds to 0), or `sin desglose` for a run recorded before the split. The gate part is every execution of the role's own gate inside the run's working intervals (the hook's and the role's own), timed from the gate's own start and end; `N corridas` leaves out the executions that reuse the whole result of the same commit (`ya pasó` / `ya falló en este commit`), which still count as gate time, and `M fallidas` counts every run that did not pass (a failed step or check, a busy port, out of time). A gate the lock refuses (exit 3) is model work. The gate and wait parts are rounded and the model part takes the difference from the shown `real`. Each role ends with its mean absolute error (the percent over the runs that have one), then, over the shown runs that have a split, `pasos del gate, media por corrida: …` (each `gate.steps` name that ran, a per-file step adding up its files, slowest mean first; concurrent steps each show their own time) and `desglose medio: gate G min, modelo X min (P% gate) en K corridas`. A role outside the chain or a bad `--ultimas` exits 1 with the usage.

</details>

## Check the work

<details id="cmd-gate">
<summary><code>gate &lt;rol&gt;</code></summary>

Runs the role's gate in the current directory. Exit 0 with `GATE <rol>: OK`, or 1 with the first failing step; exit 3 when another gate holds the lock (see below). A step failure is recorded in `<tmp>/gate-rojo-<rol>` with the same fingerprint as the green stamp (commit, engine, config, package, base): a later gate on that fingerprint runs no step and exits 1 with `GATE <rol>: FALLA (ya falló en este commit, no se repite; borrá <tmp>/gate-rojo-<rol> para correrlo de nuevo)` and the recorded failure. A new commit, a config change or deleting the file runs it again; a pass deletes it. Failures before the steps (uncommitted changes, a missing trailer), out of time or on a busy port are not recorded. Every execution that takes the lock appends its start, end, outcome (`paso`, `fallo`, or `reuso` for a whole recorded result) and the time of each step that ran to `<tmp>/tiempos.jsonl`, for `eta`'s split. A command step that passed in more than twice its usual time, and at least a minute over it, prints `⚠ <step> tardó 15 min, más del doble de lo habitual (5 min en sus últimas 20 corridas)` and leaves the same line in `<tmp>/progreso.log`, where `follow` shows it; the gate still passes. The usual time is the median of the step's last 20 passed gates, with at least 5 of them. A per-file, per-feature or `playwright` step, and one whose command has `{{changedFiles}}` or `{{packageTests}}`, takes as long as the change is big: it is never warned about.

</details>

<details id="cmd-hook">
<summary><code>hook [--agent antigravity --rol &lt;rol&gt;]</code></summary>

`SubagentStop` hook: reads the event JSON on stdin, runs the role's gate where it works, exits 2 with the error on failure. If the role's `<tmp>/reporte-<rol>.txt` starts with `STATUS: QUESTION` or `STATUS: BLOCKED` and is newer than HEAD's commit, it does not run the gate, counts no block and exits 0 (a stale report or any other first line changes nothing). When the gate fails again on the commit of the subagent's previous block, with a clean tree, the role changed nothing: the hook lets it stop for review at once (`el rol no cambió nada desde el bloqueo anterior (mismo commit); permitiendo parada para revisión`, recorded as LIMITE) instead of spending its other blocks. Each stop (DONE with a green gate, QUESTION, BLOCKED, or the block limit) is appended to `<tmp>/tiempos.jsonl` with its working interval, taken from the subagent's transcript (without one, from the end of its previous stop): the record behind the ETA and `eta`. A DONE stop also carries the gate data of its run (the gate executions and the hook's waits for the gate lock inside its working intervals), for `eta`'s split; each wait for another role's gate lock is appended as it ends.

The other agents run the same rule. OpenCode's plugin (see [`install`](#cmd-install)) calls `hook` in the project root with `{"agent_type": <agent>, "agent_id": <child session id>}`, and sends the text on stderr to that session when it exits 2. Antigravity's hook files call `hook --agent antigravity --rol <rol>`, which reads the `Stop` payload (the stopped agent is its `conversationId`; the config is looked for from the current directory up): when the role may stop it prints nothing, when it must go on it prints `{"decision":"continue","reason":<the same text>}`, and it exits 0 in both cases. A `--rol` outside the chain passes without running anything.

</details>

<details id="cmd-audit">
<summary><code>audit [paquete]</code></summary>

Audits the 7 quality checkpoints (C1-C7): environment, feature coherence, Gherkin contract, traceability, and gates. It reads the package from the worktree when it is there, else from the main checkout, since the implementation roles edit it before the sync. C6 fails when the newest commit of an implementation role has no green gate, judged as `next` and `sync` do, and names the role and the failing step; C7 fails when that role is `hardener`, whose gate runs the mutation. Roles without a commit yet do not fail. For a package that is not the feature in the worktree (a closed one, or one still in specification) there are no gates to check, and the detail says so.

</details>

<details id="cmd-mutate">
<summary><code>mutate &lt;archivo...&gt; [--max n] [--since ref] [--test-command cmd] [--runner process|vitest] [--related] [--fresh] [--workers n] [--skip-baseline] [--timeout dur] [--lcov ruta] [--no-lcov]</code></summary>

Zero-dependency token/AST mutation testing engine: verifies test suite assertion strength and kills surviving mutants. A `.py` file is read as Python (`and`/`or`/`not`, `True`/`False`, `return None`; strings, docstrings and comments are left alone), and no test run takes a `.pyc` compiled from another version of the file, even with a `pytest` that ignores the `PYTHON*` variables, as the ones `pipx` installs do. Any other file is read with JavaScript's operators and literals; a line that starts with `#` is a comment, except in JavaScript and TypeScript (`.js`, `.ts`, `.jsx`, `.tsx`, `.mjs`, `.cts` and the like), where it is a private member and is mutated. Accepts one or more source files; with multiple files it runs the baseline once and shares the worker copy pool across all of them. It keeps only the mutants on lines added or changed (`git diff -U0`) since the feature base, the same one the gate uses (the base recorded for the current package, else the merge-base with `branches.integration`), and says `Líneas cambiadas desde <sha> (base de la feature)`; `--since <ref>` takes another base, and an unknown ref exits 1. Without a config or a git base it mutates the whole file. Every run of the test command stops at the first failing test when it names a known runner, since a mutant only needs the suite to fail: right after the runner it adds `--bail 1` (vitest), `--bail` (jest, mocha), `-x` (pytest), `--fail-fast` (`flutter test`, `dart test`) or `-failfast` (`go test`), unless the flag is already written. The runner is the first one the command calls, by its name (`npx vitest`, also with a version, `npx vitest@4`), its path (`./node_modules/.bin/vitest`, also between quotes) or its file (`node node_modules/jest/bin/jest.js`). A command that hides its runner (a script such as `npm test` or `npm run vitest:unit`) runs as written, with one `no sé cortar en el primer fallo con «…»` line. For single-command runners that accept test file paths (`vitest`, `jest`, `mocha`, `pytest`, `flutter test`, `dart test`), unless the runner is inside a `sh -c '…'` or parentheses, `mutate` uses two-phase killer-first execution: it tries first the file that killed the previous mutant, or the test files matching the target's stem (without any, `--related` tries `vitest related <target> --run --passWithNoTests`, the tests that import the target, also through other modules; only for Vitest), and falls back to the full test command only if that fast run stays green, preserving exact survival results while killing mutants in seconds. With `--runner vitest` (the default, `process`, starts the command for each run), each worker keeps a persistent Vitest Node API instance alive across mutants (respawned cleanly on `--timeout`), eliminating Vitest's per-mutant cold boot and adding Phase-0 test-case killer-first (re-running the single `TestCase` that killed the previous mutant first, then the killer/related files, then the remaining specs). Before the first mutant it runs the test command on the original file (unless `--skip-baseline` is given, e.g. when a gate step just ran the suite): a suite that already fails exits 1 with `la suite falla sin mutantes (exit N): no hay nada que medir` and the suite's last lines, since every mutant would count as killed. For the same reason, a run kills a mutant only when the same run passes without it: the first time one that the baseline did not make fails (the command with the stop flag, a quick run of some test files, a run of `--runner vitest`, any run in a copy of `--workers`), it runs once more on the original file. If it fails there too, or does not fit in `--timeout`, it is dropped and the next one decides (after the quick runs the whole suite, and after the stop flag the command as written). At the end one line names the first command dropped and counts the rest: `descarté «…»: falla también sin mutantes` (or `descarté «…» y N más: fallan también sin mutantes`); `--runner vitest` has no command to name, so it prints none. When no run is left, it restores the file and exits 1 with the same `la suite falla sin mutantes (…): no hay nada que medir`, also with `--skip-baseline`; with `--workers` it says `en una copia de --workers`, where a suite that is green in the project can also fail: the copies lack the ignored folders that are not at the top level, and the runs go side by side. With `--skip-baseline` and without copies, a command that runs exactly as written is taken at its word, unless `--timeout` is given: nobody vouched for the time it takes. Each mutant runs with a per-mutant timeout (`--timeout <dur>`, e.g. `30s`, `500ms`, `2m`, or automatically `max(30s, 5 × baseline)` when the baseline ran): a mutant that hangs past it is killed and counted as killed (`T`). With `--lcov <ruta>` — or automatically when a fresh `coverage/lcov.info` (mtime ≥ target files) exists, unless `--no-lcov` is passed — mutants on lines with `0` hits in that LCOV report are reported immediately as surviving (`[sin cobertura]`) without running the suite. When the config's tmp dir exists, the run is recorded in `tmp/mutando.json` with a copy of the original (`tmp/mutando.original`): a later run whose record has a dead pid restores the file first (`restauré <archivo>, que quedó mutado por una corrida anterior (pid N)`), and a live one makes it exit 3 (`otra corrida (pid N) está mutando …`). Each mutant also appends `HH:MM mutate <archivo>: i/n mutantes (k muertos, s vivos)` to `progreso.log`, so `follow` shows the run. In that tmp dir it also keeps the mutants it killed, in `tmp/mutantes-muertos.json`: a later run does not run a mutant again while its top-level block (the function or statement around it, from a line at column 0 to the next), its place in that block, the mutation and the test command are unchanged, and says `Ya muertos en una corrida anterior: N (no se repiten)`; they count as killed. Lines added elsewhere in the file do not invalidate it; any edit inside the block does. Surviving mutants always run again. With every mutant already killed it does not run the suite either. Like the gate's reuse, it trusts that the tests that killed a mutant still do, so use `--fresh` in the gate's step ([tuning, point 4](tuning.md#4-narrow-the-per-file-steps-match-exclude-skippending)): it ignores the recorded kills (it still records the new ones, and takes out of the record a mutant that now survives), and deleting the file forgets them. `--workers n` (default 1) runs n mutants at a time, each in its own copy of the project in the system's temp dir (`bdd-pipeline-mutate-*`), so the file under test is never mutated in place: the first copy clones tracked and untracked files with copy-on-write (`COPYFILE_FICLONE`) plus a symlink to each top-level ignored entry (`node_modules`, a virtualenv) except the pipeline's tmp dir and `__pycache__`, and workers `2..n` hardlink immutable files from copy 1 (cloning only the target files to be mutated). The suite's first run, on the original, stays in the project. The copies are removed when the run ends. Outside a git repo it exits 1 with `--workers necesita un repo git para copiar el proyecto`; a value that is not a positive integer exits 1 with `--workers espera un entero positivo, no «…»`. Use it only when the suite can run beside itself: tests that bind fixed ports, share a database or write into a linked ignored directory collide. It mutates only code: never inside string, template or regex literals or comments (the `${…}` holes of a template are code). It always restores the file: on SIGTERM, SIGINT (Ctrl+C) or SIGHUP it stops the runs in progress (SIGTERM to each with every process it started, SIGKILL to what is left 2 s later), counts none of them as a kill and exits 128 + the signal number (143 for SIGTERM) with `interrumpido por <señal>; restauré <archivo>`; a SIGKILL gives it no time to restore (the next run does it), and only the processes of `--runner vitest` end with it; when `BDD_PIPELINE_DEADLINE` (epoch ms) has passed before a mutant it exits 124 with `sin tiempo (BDD_PIPELINE_DEADLINE) tras i de n mutantes`.

</details>

## Agents

<details id="cmd-mcp">
<summary><code>mcp</code></summary>

The MCP server the agent starts from its config (`install` writes it there); nobody types it. JSON-RPC 2.0 over stdio, one message per line, no dependencies; it takes no arguments (`uso: bdd-pipeline mcp`) and exits 0 when its input closes. Only protocol messages go to stdout; diagnostics to stderr. It answers `initialize` (protocol `2025-06-18`, `2025-03-26` or `2024-11-05`, the client's when supported; `serverInfo` with the tool's version; `instructions` in Spanish on how to drive the chain), `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list` and `resources/read`; another request gets `-32601`, a line that is not JSON `-32700`, a notification nothing. It keeps no state: each call finds the config as every command does (`BDD_PIPELINE_CONFIG`, then the current directory and its parents) and reads the files and git state the CLI reads; without a config it still answers `initialize` and the lists. Requests are answered one at a time, in order.

Reads, each a read-only tool and a resource with the same data (`structuredContent` and text for the tool, `application/json` for the resource): `estado` (`bdd-pipeline://estado`, the text `status` prints; with no active feature the data says it in `mensaje`), `paquete` (`especificacion`: the package `next` follows, or the main checkout's), `spec` (`seccion`: the `paths.spec` file, or the section under that heading, given with or without its `#` marks and backticks, up to the next heading of the same or a higher level), `gates` (per role of the active chain `verde`/`rojo`/`sin resultado` on the checkout's current commit, from the green stamp and the red record, plus `verdeParaNext`; one text line per role; `mensaje` as in `estado`), `etas` (`rol`, `ultimas`: what `eta` prints, an empty line and `status`'s ETA lines) and `progreso` (`rol`, `desde`; the template `bdd-pipeline://progreso/{rol}`: the complete lines of the role in its checkout's `progreso.log` from the byte cursor `desde`, without those of the other roles that share the log (a line that names no role, as `mutate`'s, goes with the role before it) and with only the last count of each file in a `mutate` run, and the next `cursor`; `reiniciado: true` when `desde` was past the end).

Action tools, with the CLI's names and arguments: `next` (`opus`, `especificacion`, `autoSkip`), `gate` (`rol`, run where the role works whatever the server's directory), `skip` (`rol`, in the shared worktree), `reopen` (`rol`), `merge`, `audit` (`paquete`), `doctor` (without `--smoke`), `start` (`feature`, `pedido`) and `sync`. Each runs the CLI command, detached with its output in a file, and returns the command's data plus `ok`, `codigo` and `texto` (everything it printed, in order); gate-running tools add `rol`, `paso` when a step failed, and `bloqueado` on the lock's exit 3. A failing gate or a refused precondition is a normal result; an invalid call (unknown tool: `-32601`; a missing or mistyped parameter, a role outside the chain, a feature that is not kebab-case, no config: `-32602`) is a protocol error with the CLI's message. A tool that runs a gate waits up to 2 minutes; then it answers `enCurso: true` and the gate runs to its end, its result in the `gates` read. There is no tool for `abort`/`reset`, `init`, `install`, `hook`, `follow`, `mutate`, `acceptance-mutate`, `generate` or `doctor --smoke`.

</details>

## Acceptance (APS)

<details id="cmd-generate">
<summary><code>generate [--silent]</code></summary>

Parses each feature to IR with the APS `gherkin-parser` and writes its entrypoint: Vitest, or pytest when `acceptance.generatedSuffix` ends in `.py` (see [Acceptance](acceptance.md)). Incremental: caches each feature's content hash in `<tmp>/generate-cache.json` with the hash of its generated files and skips parsing features where both are unchanged, removes stale generated files, and batches multiple changed features into a single Babashka process. `--silent` is accepted and changes nothing: configs that used to call it through `npm run … --silent` pass it.

</details>

<details id="cmd-acceptance-mutate">
<summary><code>acceptance-mutate &lt;feature&gt; [--level hard|soft|full | --survivors] [--workers n]</code></summary>

Runs APS gherkin-mutator on one feature, with `--workers`, else `acceptance.mutationWorkers`, else 4 parallel workers. With more than one, in a git project, each worker runs in its own copy of the project in the system's temp dir (tracked and untracked files copied, top-level ignored directories linked except `paths.tmp`), deleted when it ends, so steps that write the same files do not fail each other's mutants. The mutator only changes `Examples` cells: a feature with no `Examples` row exits 1 before generating, saying to put its scenarios' values in a `Scenario Outline` with `Examples`. Caches the `esbuild` bundles (`tmp/mutation-equivalence.mjs` and `tmp/mutation-runtime.mjs`) in `tmp/mutation-bundles.json` by hashing the entry and all transitive local imports, skipping rebuilds when nothing changed.

`--survivors` runs only the mutants the last pass left alive or in error, to iterate while strengthening the steps. Every pass without it replaces that list (`<mutationWorkDir>/<feature>/sobrevivientes.json`); `--survivors` always repeats the whole list, so a fix that revives another survivor shows. It first runs the unmutated feature and exits 1 if it is red, since every mutant would look killed. It writes neither the manifest nor the stamp, so it does not replace the final pass (`--level full`). It exits 0 when every listed mutant dies or the list is empty, and 1 when one survives, the last pass did not finish, or the `.feature` changed since. It cannot be combined with `--level`.

</details>
