<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-light.svg">
  <img src="docs/assets/logo.svg" alt="bdd-pipeline" width="120">
</picture>

# bdd-pipeline

**Deterministic gates for a BDD pipeline of AI agents.**<br>
Each role writes, a gate judges, and the next role starts only on green.

[![CI](https://github.com/reimonlp/bdd-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/reimonlp/bdd-pipeline/actions/workflows/ci.yml)
![Node 24+](https://img.shields.io/badge/node-24%2B-0f172a?logo=nodedotjs&logoColor=white)
![TypeScript, no build step](https://img.shields.io/badge/TypeScript-no%20build%20step-0f172a?logo=typescript&logoColor=white)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-10b981)

[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Commands](#commands) ·
[Config](#config-schema) ·
[Tuning](#per-project-tuning) ·
[Self-hosting](#self-hosting)

</div>

---

The engine of a BDD multi-role agent pipeline: deterministic per-role gates, the
next-role sequencer, a progress follower for background roles, the Claude Code
`SubagentStop` hook, the APS acceptance runtime and entrypoint generator, and
Gherkin mutation (APS) with an ISO date extension.

It holds no project facts. Each consumer project describes its paths, branches,
roles, gate steps and tools in a `bdd-pipeline.config.json` at its root.

> [!NOTE]
> Role names (`analyst`, `core`, `qa`, ...) and the Spanish output lines
> (`SIGUIENTE:`, `SEGUIR:`, `ESTIMADO:`, `GATE <rol>: OK`, `Firma:`, `Progreso:`)
> are the workflow's vocabulary: agents and the orchestrator parse them.

## Quick start

```sh
cd your-project
bdd-pipeline init --preset ts --install   # config, package templates, agents and hook
bdd-pipeline doctor                       # branches, worktree, tools, hooks
bdd-pipeline next                         # the first role's launch prompt
```

Launch the role with the `SIGUIENTE:` prompt and follow it with the `SEGUIR:`
command. When it stops, the hook runs its gate; on `GATE <rol>: OK`, run `next`
again. Then walk through [Per-project tuning](#per-project-tuning): `init`
cannot guess what depends on your paths and tools.

## How it works

A feature goes through two chains of roles. The specification roles work in
the main checkout, so the next feature can be specified while the current one is
implemented in a shared worktree, each role starting from the previous role's
commit.

```mermaid
flowchart LR
  subgraph spec ["Specification · main checkout"]
    direction LR
    analyst --> sw[spec-writer] --> gw[gherkin-writer]
  end
  gw --> ok{{"you approve<br/>the .feature files"}}
  ok --> core
  subgraph impl ["Implementation · shared worktree"]
    direction LR
    core --> acceptance --> ui --> cleaner --> architect --> hardener --> qa
  end
  qa --> merge[("integration<br/>branch")]
```

Every role runs the same loop. The gate is plain code: tests, acceptance,
mutation, CRAP, surface and trailer checks, as the config lists them for that
role. No model decides whether a role is done.

```mermaid
flowchart LR
  next["bdd-pipeline next"] -- launch prompt --> role["role agent<br/>commits its work"]
  role -- SubagentStop --> hook["hook runs<br/>gate #lt;rol#gt;"]
  hook -- "first failing step<br/>(exit 2)" --> role
  hook -- "GATE #lt;rol#gt;: OK" --> next
```

The role list is the project's own (`roles.specification`, `roles.implementation`);
a project without a UI, like this one, leaves `ui` and `qa` out.

## Requirements

- Node 24+ (runs TypeScript natively; no build step).
- `git`, `bash`.
- For `generate`: `bb` and the APS checkout (`tools.apsBbEdn`); Vitest in the project.
- For `acceptance-mutate`: `bb` (babashka), `npx esbuild` in the project, and a
  checkout of the Acceptance Pipeline Specification (`tools.apsBbEdn`).
- The checkout path must not contain spaces: APS splits `--runner-worker` on whitespace.

## Commands

Invoke it by path, like `~/Work/vendor/mutator/mutator`:

```sh
~/Work/bdd-pipeline/bdd-pipeline <command> [args...]
```

| | Command | Does |
|---|---|---|
| **Set up a project** | [`init`](#cmd-init) | Scaffold the config, package templates and pipeline structure. |
|  | [`install`](#cmd-install) | Render the role agents and wire the `SubagentStop` hook. |
|  | [`doctor`](#cmd-doctor) | Validate config, branches, worktree, tools and hooks; repair leftovers. |
| **Drive the chain** | [`next`](#cmd-next) | Print the estimate, the follow command and the next role's launch prompt. |
|  | [`skip`](#cmd-skip) | Skip a role with nothing to do, with an empty checked commit. |
|  | [`reopen`](#cmd-reopen) | Send the chain back to a role for rework. |
|  | [`abort`](#cmd-abort) | Reset the shared worktree to the integration base. |
| **Watch progress** | [`follow`](#cmd-follow) | Stream a role's progress for a Monitor; exit when its gate passes. |
|  | [`status`](#cmd-status) | Show the active feature, each role's progress, gates and ETA. |
|  | [`eta`](#cmd-eta) | Compare estimates against measured runs. |
| **Check the work** | [`gate`](#cmd-gate) | Run a role's gate: `GATE <rol>: OK` or the first failing step. |
|  | [`hook`](#cmd-hook) | The `SubagentStop` hook: run the gate where the role worked. |
|  | [`audit`](#cmd-audit) | Audit the 7 quality checkpoints (C1-C7) of a package. |
|  | [`mutate`](#cmd-mutate) | Mutation-test the lines a feature changed in one source file. |
| **Acceptance (APS)** | [`generate`](#cmd-generate) | Parse each feature to IR and write its Vitest entrypoint. |
|  | [`acceptance-mutate`](#cmd-acceptance-mutate) | Mutate one feature's Gherkin with the APS gherkin-mutator. |

### Command reference

Click a command for its full behavior.

**Set up a project**

<details id="cmd-init">
<summary><code>init [--force] [--preset ts|flutter|python] [--integration &lt;branch&gt;] [--worktree &lt;path&gt;] [--install]</code></summary>

Scaffolds `bdd-pipeline.config.json`, package templates and pipeline structure in the project root. The `ts` preset runs the Gherkin mutants `in-process` and sets `gate.vars.testCommand` to `npx vitest run`, a runner `mutate` stops at the first failure; the roles' green check (`agents.vars.unitCommand`) stays the gate's `test` step (`npm test`). See [Per-project tuning](#per-project-tuning) for what each project still has to set.

</details>

<details id="cmd-install">
<summary><code>install</code></summary>

Renders role agents from templates into `paths.agents` and wires the `SubagentStop` hook in `.claude/settings.json`.

</details>

<details id="cmd-doctor">
<summary><code>doctor</code></summary>

Validates configuration, git branches, worktree link, paths, tools, and hooks before starting. It also repairs, in the loaded config file, the broken `gate.trailer` an earlier `init` wrote (the dot before `com` escaped twice), and warns to commit the file. In both checkouts it restores a file a killed `mutate` left mutated (a `tmp/mutando.json` whose pid is dead) and warns.

</details>

**Drive the chain**

<details id="cmd-next">
<summary><code>next [--opus] [--especificacion]</code></summary>

Prints the estimate, the follow command and the next role's launch prompt (`SIGUIENTE: ...`). When the role can be skipped, it prints a `SALTEAR: ...` line with the command first. It follows the worktree's feature (`<tmp>/paquete-actual` of the worktree, else of the main checkout); with `--especificacion`, only the main checkout's feature and its specification roles, so the next feature is specified while the worktree implements the current one: once specified, it says to get it approved and to start its chain after the current feature's sync. `ESTIMADO:` gives the role's median and p90 from its measured runs (active time, without the waits for the user), what it already worked when it resumes (`Lleva …`) and when the rest of the chain would end; `ESPERAS:` lists the waits for the user apart (questions, blocks, the specification approval). Each estimate is recorded in `<tmp>/tiempos.jsonl` for `eta`.

</details>

<details id="cmd-skip">
<summary><code>skip &lt;rol&gt;</code></summary>

Skips a role with nothing to do, without launching a model: if its `roles.skippable` rule holds, leaves an empty commit `By <rol>.` with the reason and runs the role's gate on it. Exit 1, with the branch as it was, when the rule does not hold or the gate fails.

</details>

<details id="cmd-reopen">
<summary><code>reopen &lt;rol&gt;</code></summary>

Rework after a later role (usually qa) found something: `next` launches `<rol>` again and then the roles after it, each needing a commit after the reopen (empty with `--allow-empty` when it has nothing to change). `abort` clears it.

</details>

<details id="cmd-abort">
<summary><code>abort [--hard] / reset</code></summary>

Resets the shared worktree back to the integration base commit and cleans ephemeral gate files (`--hard` clears active package).

</details>

**Watch progress**

<details id="cmd-follow">
<summary><code>follow &lt;rol&gt; [min] [--continuar]</code></summary>

Streams the role's `progreso.log` and, every 5 minutes, a summary only when something changed (a test counter, or a `<tmp>/*.log` written since the follow started); a role past its estimate with no change says `sin actividad desde hace N min`, at most every 15 minutes. «Last news» is the newest modification among `progreso.log` and those logs. With `--continuar`, if nobody followed for over an hour the elapsed clock starts again. For a Monitor. It prints the role's `gate OK, permitiendo cierre del rol` line when it is appended after the follow started (or while nobody followed, with `--continuar`) and then exits 0; a line from before the follow, another role's line, a failed or waiting gate or a `no corro el gate` line does not end it. The summary ends with the ETA of the role (by its active time) and of the chain after it; a role that stopped with `QUESTION` or `BLOCKED` says `esperando tu respuesta (…) desde las HH:MM, hace N min; no cuenta en la ETA` instead of `sin actividad`.

</details>

<details id="cmd-status">
<summary><code>status</code></summary>

Shows the active feature, specification and implementation role progress, commits, and gates. Each role line ends with its ETA after ` · `, then `ETA de la cadena: …` (without the waits for the user) and `Esperas por vos (aparte de la ETA): …` when there are any.

</details>

<details id="cmd-eta">
<summary><code>eta [rol] [--ultimas N]</code></summary>

Estimate against actual: the last N (default 5) measured runs of each chain role, or of one, from the DONE stops in `tmp/tiempos.jsonl` of both checkouts. Each line gives the estimate `next` announced, the active minutes, the error in minutes and percent, and the user waits apart; each role ends with its mean absolute error. A role outside the chain or a bad `--ultimas` exits 1 with the usage.

</details>

**Check the work**

<details id="cmd-gate">
<summary><code>gate &lt;rol&gt;</code></summary>

Runs the role's gate in the current directory. Exit 0 with `GATE <rol>: OK`, or 1 with the first failing step; exit 3 when another gate holds the lock (see below).

</details>

<details id="cmd-hook">
<summary><code>hook</code></summary>

`SubagentStop` hook: reads the event JSON on stdin, runs the role's gate where it works, exits 2 with the error on failure. If the role's `<tmp>/reporte-<rol>.txt` starts with `STATUS: QUESTION` or `STATUS: BLOCKED` and is newer than HEAD's commit, it does not run the gate, counts no block and exits 0 (a stale report or any other first line changes nothing). Each stop (DONE with a green gate, QUESTION, BLOCKED, or the block limit) is appended to `<tmp>/tiempos.jsonl` with its working interval, taken from the subagent's transcript: the record behind the ETA and `eta`.

</details>

<details id="cmd-audit">
<summary><code>audit [paquete]</code></summary>

Audits the 7 quality checkpoints (C1-C7): environment, feature coherence, Gherkin contract, traceability, and gates. It reads the package from the worktree when it is there, else from the main checkout, since the implementation roles edit it before the sync.

</details>

<details id="cmd-mutate">
<summary><code>mutate &lt;archivo&gt; [--max n] [--since ref] [--test-command cmd]</code></summary>

Zero-dependency token/AST mutation testing engine: verifies test suite assertion strength and kills surviving mutants. It keeps only the mutants on lines added or changed (`git diff -U0`) since the feature base, the same one the gate uses (the base recorded for the current package, else the merge-base with `branches.integration`), and says `Líneas cambiadas desde <sha> (base de la feature)`; `--since <ref>` takes another base, and an unknown ref exits 1. Without a config or a git base it mutates the whole file. Every run of the test command stops at the first failing test when it names a known runner, since a mutant only needs the suite to fail: right after the runner it adds `--bail 1` (vitest), `--bail` (jest, mocha), `-x` (pytest), `--fail-fast` (`flutter test`, `dart test`) or `-failfast` (`go test`), unless the flag is already written. A command that hides its runner (a script such as `npm test`) runs as written, with one `no sé cortar en el primer fallo con «…»` line. Before the first mutant it runs the test command on the original file: a suite that already fails exits 1 with `la suite falla sin mutantes (exit N): no hay nada que medir` and the suite's last lines, since every mutant would count as killed. When the config's tmp dir exists, the run is recorded in `tmp/mutando.json` with a copy of the original (`tmp/mutando.original`): a later run whose record has a dead pid restores the file first (`restauré <archivo>, que quedó mutado por una corrida anterior (pid N)`), and a live one makes it exit 3 (`otra corrida (pid N) está mutando …`). Each mutant also appends `HH:MM mutate <archivo>: i/n mutantes (k muertos, s vivos)` to `progreso.log`, so `follow` shows the run. It mutates only code: never inside string, template or regex literals or comments (the `${…}` holes of a template are code). It always restores the file: on SIGTERM, SIGINT or SIGHUP it exits 128 + the signal number (143 for SIGTERM) with `interrumpido por <señal>; restauré <archivo>`; when `BDD_PIPELINE_DEADLINE` (epoch ms) has passed before a mutant it exits 124 with `sin tiempo (BDD_PIPELINE_DEADLINE) tras i de n mutantes`.

</details>

**Acceptance (APS)**

<details id="cmd-generate">
<summary><code>generate</code></summary>

Parses each feature to IR with the APS `gherkin-parser` and writes its Vitest entrypoint (see [Acceptance](#acceptance)).

</details>

<details id="cmd-acceptance-mutate">
<summary><code>acceptance-mutate &lt;feature&gt; [--level hard|soft|full] [--workers n]</code></summary>

Runs APS gherkin-mutator on one feature, with `--workers`, else `acceptance.mutationWorkers`, else 4 parallel workers.

</details>

### Finding the config

1. `BDD_PIPELINE_CONFIG` (a file path).
2. For `hook` only: `$CLAUDE_PROJECT_DIR/bdd-pipeline.config.json`.
3. `bdd-pipeline.config.json` in the current directory or its nearest parent.

`hook` passes the config it found to the gate it runs, so a worktree gate uses
the main checkout's config. The gate's green stamp hashes the engine sources and
the config text: changing either re-runs the steps.

## Config schema

Paths starting with `~/` are under `$HOME`; other relative `paths.mainCheckout`
and `paths.worktree` are relative to the config file, and when that file is the
copy inside a linked git worktree, relative to the same place in the main
checkout (so `"."` names the main checkout from both). All other paths are
relative to the directory where the command runs (the role's worktree).

Templates use `{{name}}`; single braces are left alone. Unknown names are an error.

| Key | Meaning |
|---|---|
| `paths.mainCheckout`, `paths.worktree` | Where the specification roles and the implementation roles work. |
| `paths.tmp` | Ignored directory for `paquete-actual`, `base-de-feature`, `progreso.log`, `gate-verde-<rol>`, `seguimiento-<rol>.json`. |
| `paths.spec`, `paths.pending`, `paths.agents` | The spec the packages quote, the pending-features list, the agent definitions (model frontmatter). |
| `branches.integration`, `branches.worktree` | Integration branch (merge-base, feature base, core merge) and the shared worktree branch. |
| `roles.specification`, `roles.implementation` | The ordered chain. |
| `roles.withSurface`, `roles.fixedSurfaces` | Roles whose commit is limited by their package section's «Puede editar» line; fixed surfaces for specification roles. `paths.pending` is inside every surface: the role that makes a feature pass takes it out. |
| `roles.mergesIntegration`, `roles.handoff` | The role told to merge the integration branch; which roles' commit messages go into each prompt. |
| `roles.skippable` | Optional. Per role, the rule that lets `skip` skip it: `emptySurface` (its package section's «Puede editar» line lists no files) and/or `untouched` (the feature changed nothing under these path prefixes). Without it no role is skipped. A skip commit carries `Skipped-By: bdd-pipeline` instead of the author trailer, and the gate checks that it is empty and that the rule holds. How to choose the rules: [Per-project tuning](#per-project-tuning). |
| `tools.*` | External tool paths, usable as `{{tools.<name>}}`; `apsBbEdn` is the APS `bb.edn`. |
| `acceptance.*` | `featuresDir`, `generatedDir`, `generatedSuffix`, `stepsModule`, `generateCommand` and `runCommand` (argv arrays), `equivalenceModule`, `mutationWorkDir`; optional `mutationRunner` (`process` or `in-process`, see below) and `mutationWorkers` (a positive integer, default 4; fewer workers use less memory when a full run gets killed). How to choose them: [Per-project tuning](#per-project-tuning). |
| `gate.manifests`, `gate.toolOwned` | Paths restored after the steps (`acceptance.generatedDir` is always restored too, new files included: a step's `generate` rewrites it when a `.feature` changed, and the role that owns it commits it); paths exempt from the surface check. |
| `gate.trailer` | Multiline regex the role's last commit must match. Empty (`""`): the project asks for no trailer, the gate does not check it and the launch prompt carries no `Firma:` line. |
| `gate.failureLines` | Output lines shown for a failing step. |
| `gate.vars` | Named templates for steps; `{{featureBase}}` is the commit the feature started from (the base recorded for the current package, else `$(git merge-base <integration> HEAD)`, which the step's shell evaluates); `{{implementedTests}}` is the generated tests of the non-pending features; `{{packageTests}}` is only those of the current package's features plus any feature changed since the feature base (so the role gates skip the features of earlier packages and one gate, such as qa's, runs them all). A step whose own `command` uses one of these lists and gets an empty list is skipped (`- <step>: omitido, {{implementedTests}} no tiene tests`), because a runner with no file filter runs every test, pending ones included; a var that uses a list is expanded as is, since it may carry other filters. |
| `gate.steps` | Step definitions, by name (see below). |
| `gate.roles.<rol>` | `steps` (names, in order) and optional `checks`: `log`, `specsQuoted`, `gherkinComplete` (each S# has a feature that exists, is pending and whose Examples columns are names the runtime replaces as `<name>`: letters, digits and `_`), `traceability` (each S# has a `- S#: …` line; gherkin-writer writes them and `init` gives its gate this check). |
| `models` | `default` model id, `escalated` (for `--opus`), `claudeNames` and `geminiNames` display names for the `Firma:` line (printed only when `gate.trailer` is not empty). |
| `commands` | How output refers to commands: `gate`, `hookGate` (`{{projectDir}}`), `follow` (the `SEGUIR:` line), `acceptanceMutate`, and optionally `skip` (the `SALTEAR:` line). |
| `prompts.learnings`, `prompts.closing` | The learnings note after each estimate (`{{role}}`); the tail of the sync line. |
| `follow.suiteLogs` | Per role, a log whose `✓` count the summary reports. |
| `hook.maxBlocks` | Blocks of the same subagent before the hook lets it stop. |
| `hook.waitMinutes` | Optional (default 45). When the hook's gate is refused because another gate holds the lock, the hook is not a failure: it counts no block, waits (polling every 10 s, one `esperando a otro gate` line per minute in `progreso.log`) and runs the gate again once the lock is free; after this many minutes it exits 2 with `otro gate sigue corriendo tras N min`, still without counting a block. |
| `hook.gateMinutes` | Optional (default 8). The hook runs the gate with `BDD_PIPELINE_DEADLINE` set this many minutes ahead, so it ends before the agent's stream watchdog kills it. A gate out of time exits 124 (`GATE <rol>: sin tiempo (BDD_PIPELINE_DEADLINE) …`, mutants restored), and the hook lets the role stop without counting a block: `el gate no terminó en N min; dejo parar al rol, el orquestador corre el gate`. See [Per-project tuning](#per-project-tuning). |

Step kinds:

| `kind` | Fields | Runs |
|---|---|---|
| `command` (default) | `command` | Once. |
| `perChangedFile` | `match`, `exclude`, `skipPending`, `name`, `command` (`{{file}}`), `check` | Once per existing file changed since the feature base. |
| `perPackageFeature` | `name`, `command` (`{{file}}`), `check` | Once per feature in the package's `## Artefactos` Gherkin line. |
| `playwright` | `match`, `wrapper`, `projects` | The changed specs per project, skipping a project without them; fails if a spec ran no test. |

`check` adds what an exit 0 does not guarantee: `mutantsMeasured` (the mutator ran at least one mutant of the file's sites) or `nothingLeftToMutate` (the run's summary says `total=0`: the feature's mutation manifest is committed and current, so the gate does not redo the whole mutation on every run).

Per-file and per-package-feature steps always skip a file that already passed that step earlier in the same feature, while the file, the expanded command, the config, the feature base and the gate itself are unchanged; other files, tests included, may have changed. After a failure on one file, the next run repeats only that file and the ones that changed. The passes are recorded in `<tmp>/gate-pasos-<rol>.json`; deleting it forces every file to run. It trusts the earlier measurement the way a differential mutation run trusts the killed mutants of an unchanged function, so a test weakened later in the same feature is not caught by the reused files. On a `nothingLeftToMutate` Gherkin mutation step at `--level soft` the reuse is exact: that outcome depends only on the `.feature` file, which holds its own manifest. There is no way to turn this off: a step with `reuse: false` is a config error, and `reuse: true` from older configs changes nothing.

Any step may declare `when: { paths: [...] }`: it runs only if the commits no green gate of the feature has covered yet (since the HEAD the last green gate passed on, recorded in `<tmp>/gate-cubierto`, else since the feature base) touch at least one entry; so a role committing on top of another role's commit, in parallel, does not leave that commit without its step (an entry ending in `/` matches by directory prefix, any other entry matches the exact file). Otherwise the gate logs `paso <nombre> omitido: el commit no toca <rutas>` and counts the step as passed. `when.paths` must be a non-empty list of non-empty strings.

### CRAP step and empty quotes

A `command` step with `"diagnose": "crap"` is a crapper run. When it fails, the gate runs the same command again on the coverage already on disk (`--coverage-command …` becomes `--use-existing-coverage`) and appends `las peores funciones (CRAP > N):`, at most 7 rows worst first (`namespace: function — CRAP, complejidad, cobertura`; crapper's table has no file or line). Whatever the step's outcome, the gate puts `.metrics/crap.edn` back as it found it, so a failing or passing run leaves the tree clean.

The `specsQuoted` check fails an `S#` whose quote is empty (`«»` or only whitespace), naming the `S#` and the package file; before, an empty quote matched any spec.

### Gate lock and servers

A gate takes an exclusive lock `<tmp>/gate.lock` (`{pid, role, since}`) before doing anything else. If another gate of the same `<tmp>` is alive, it prints `otro gate corre: <rol> (pid N, desde hh:mm); esperá a que termine` and exits 3 without writing any progress line, stamp or `gate-*` file: a refused gate leaves no trace of a failure. A lock whose pid is dead is taken over. The lock is released on success, failure and exceptions; a gate killed by a signal leaves a dead-pid lock that the next gate takes over (the gate runs its steps synchronously, so it installs no signal handlers).

Before a step that starts servers (a `playwright` step, or a `command` step with `"startsServer": true`) the gate checks its ports: the optional `gate.servers` (`[{ "port": 4173, "command": "preview --mode qa --port 4173" }]`) plus any `preview … --port N` found in the step's own command. A listener there is killed only when its command line contains the declared `command` and its parent is pid 1 (an orphan of an interrupted run); any other listener fails the step naming its pid and command, and nothing is killed.

## Acceptance

`generate` empties `acceptance.generatedDir` and, for each `*.feature` in
`acceptance.featuresDir` (sorted), writes:

- `ir/<stem>.json`: the APS IR.
- `<stem><generatedSuffix>`: a Vitest entrypoint that runs the IR at run time
  (`ACCEPTANCE_IR` overrides it, which is how mutation runs without regenerating).
- `metadata/<feature-path-slug>.json`: the APS entrypoint metadata.
- `runtime.ts`, once: bdd-pipeline's runtime (`src/acceptance/runtime.ts`, by
  absolute path) bound to the project's `vitest` and its `acceptance.stepsModule`
  (by relative path). The runtime never imports Vitest itself, so the tests run
  under the project's own Vitest instance.

The project owns only its steps module, which exports:

```ts
export function createWorld(): World;
export const steps: { pattern: RegExp; run: (world: World, ...values: string[]) => void }[];
```

Each step's text must match exactly one `pattern`; a capture that is a
`<placeholder>` is replaced by the example's value. Point the project's Vitest
`acceptance` project at `<generatedDir>/**/*.test.ts`.

`acceptance-mutate` filters equivalent mutations with the project's
`acceptance.equivalenceModule`, which exports:

```ts
export function isEquivalent(feature: Feature, candidata: { scenario: number; example: number; key: string; mutated: string }): boolean;
```

(The legacy name `esEquivalente` is still accepted when `isEquivalent` is not exported.)

It writes `tmp/mutation-equivalence-entry.ts` (that module bound to
`src/acceptance/mutation-equivalence.ts`) and bundles it with the project's
`npx esbuild` into `tmp/mutation-equivalence.mjs`, which the mutation filter runs.
The IR types (`Feature`, `Scenario`, `Step`, `Example`) are in `src/acceptance/ir.ts`.

How each mutant runs depends on `acceptance.mutationRunner`:

- `process` (the default): the runner worker starts `acceptance.runCommand` on the
  feature's generated test with `ACCEPTANCE_IR` pointing at the mutated IR. Each
  mutant pays the test runner's startup.
- `in-process`: `acceptance-mutate` also writes `tmp/mutation-runtime-entry.ts`
  (the steps module bound to the runtime) and bundles it with `npx esbuild
  --packages=external` into `tmp/mutation-runtime.mjs`. Each runner worker loads
  that bundle once in a thread and runs every mutated IR against the scenarios of
  the feature's generated entrypoint, as the generated test would, without a test
  runner. Handlers must be synchronous, as the runtime already runs them; what they
  print goes to the job's output. A mutant past its timeout ends the thread, and
  the next mutant starts a new one.

## Per-project tuning

Most of a feature's wall time goes to the gate's mutation steps and to the roles themselves. Some savings are built in; the rest depend on the project's paths and tools, so `init` cannot guess them. Go through this section when you adopt the pipeline in a project, and again when a gate or a chain feels slow (`bdd-pipeline eta` shows which roles take longest).

### Built in: nothing to set

- **Reuse.** Per-file and per-package-feature steps skip a file that already passed in this feature (see [Config schema](#config-schema)). It cannot be turned off; delete `<tmp>/gate-pasos-<rol>.json` to force every file to run once.
- **Stop at the first failure.** `mutate` adds the runner's flag to every run of the test command when it can see the runner (vitest, jest, mocha, pytest, `flutter test`, `dart test`, `go test`).
- **Only what the feature changed.** `mutate` mutates only the lines changed since the feature base, also when the hardener runs it by hand.
- **One gate per commit.** A gate that already passed on HEAD says `ya pasó en este commit, no se repite`.

### 1. Let `mutate` see the test runner: `gate.vars.testCommand`

**Saves:** a mutant a test kills stops at that test instead of running the whole suite.

**Set it when:** `mutate` prints `no sé cortar en el primer fallo con «…»`. That happens when the command is a script that hides the runner, such as `npm test` or `make test`.

**How:** call the runner directly, with the same filters the script uses:

```json
"gate": { "vars": { "testCommand": "npx vitest run --project unit" } }
```

A compound command works when the runner is visible in one of its parts (`npm run generate --silent && npx vitest run src/`). Keep the full script, if it does more than the tests (lint, build), in the gate's own `test` step and in `agents.vars.unitCommand`, the command the roles use to check they are still green.

**Check:** the `Comando de test:` line of `mutate` shows the flag (for example `--bail 1`), and the `no sé cortar` line is gone.

### 2. Skip the roles that have nothing to do: `roles.skippable`

**Saves:** a whole role run (one agent, from 5 to 60 minutes) when the feature does not touch that role's area.

**Set it when:** some features never touch a role's code: a backend-only feature and the `ui` role, a feature without new domain rules and `cleaner` or `architect`.

**How:** one rule per role. `emptySurface: true` skips the role when its section of the package lists no files on its «Puede editar» line. `untouched: [prefixes]` skips it when the feature changed nothing under those path prefixes.

```json
"roles": {
	"skippable": {
		"core": { "emptySurface": true },
		"ui": { "emptySurface": true },
		"cleaner": { "untouched": ["src/lib/core/"] },
		"architect": { "untouched": ["src/lib/core/"] }
	}
}
```

**Check:** `next` prints `SALTEAR: …` before the launch prompt for a role whose rule holds. `skip <rol>` leaves the empty commit and runs the role's gate; it exits 1 and leaves the branch as it was when the rule does not hold.

**Watch out:** an `untouched` prefix that is too narrow skips a role that had work to do. Use the directory the role owns, not a single file.

### 3. Run an expensive step only when its files change: `when.paths`

**Saves:** a slow step (an end-to-end suite, an emulator, a build) on every commit that does not touch what it checks.

**Set it when:** a step only checks one part of the app, such as a service worker, a native plugin or a migration folder.

**How:** add `when` to the step. An entry ending in `/` matches a directory; any other entry matches one file.

```json
"pwa-service-worker": {
	"command": "npx playwright test --project=pwa e2e/pwa-offline.spec.ts",
	"startsServer": true,
	"when": { "paths": ["src/service-worker/", "src/lib/adapters/service-worker.ts"] }
}
```

**Check:** the gate logs `paso <step> omitido: el commit no toca …` in `progreso.log` when it skips the step.

**Watch out:** the step is skipped only when none of the commits since the last green gate touch those paths. List every path whose change could break what the step checks.

### 4. Narrow the per-file steps: `match`, `exclude`, `skipPending`

**Saves:** mutating files that are not code under test (tests themselves, generated files) or features that are not implemented yet.

**How:** `match` is a regex over each changed file's path. `exclude` drops what `match` lets through. `skipPending: true` drops the features listed in the pending file (`paths.pending`), which have no implementation yet.

```json
"mutate": {
	"kind": "perChangedFile",
	"match": "^src/.+\\.ts$",
	"exclude": "\\.test\\.ts$",
	"name": "mutate {{file}}",
	"command": "bdd-pipeline mutate {{file}} --test-command '{{testCommand}}'"
}
```

**Check:** the gate's step lines (`mutate src/…`) name only the files you expect.

### 5. Mutate Gherkin without restarting the runner: `acceptance.mutationRunner`

**Saves:** the test runner's startup on every Gherkin mutant (the `process` runner pays it each time). With `in-process`, each worker loads the steps module once.

**Set it when:** the steps module is TypeScript and its handlers are synchronous. The `ts` preset of `init` already sets it.

**How:**

```json
"acceptance": { "mutationRunner": "in-process" }
```

**Check:** `acceptance-mutate` writes `tmp/mutation-runtime.mjs`, and a feature's mutation takes a fraction of its `process` time.

**Watch out:** it does not work with asynchronous handlers or with a Dart or Python steps module; keep `process` (the default) there. A mutant that hangs ends its worker thread, and the next mutant starts a new one.

### 6. Size the Gherkin mutation workers: `acceptance.mutationWorkers`

**Saves:** wall time, with more parallel mutants (default 4; `--workers n` overrides it for one run).

**Set it when:** the machine has more cores and memory to spare, or fewer: each worker holds a test run, and a run killed for lack of memory counts as an error.

**How:**

```json
"acceptance": { "mutationWorkers": 2 }
```

**Check:** watch memory during one `acceptance-mutate`; stay below what makes the system swap.

### 7. Reuse the Gherkin mutation results: `acceptance-mutate --level`

**Saves:** mutants whose result is already recorded in the feature's manifest.

**How:** `hard` (the default) reuses a mutant's result when the feature, scenario, background and implementation hash all match. `soft` also reuses it when only the implementation changed. `full` ignores every manifest and runs everything. A gate step with the `nothingLeftToMutate` check at `--level soft` passes as soon as the committed manifest covers the feature.

```json
"command": "npm run --silent acceptance:mutate -- {{file}} --level soft"
```

**Watch out:** `soft` trusts results recorded before the implementation changed. The hardener runs `hard` or `full` when it needs a fresh measurement.

### 8. Give the hook's gate enough time: `hook.gateMinutes`

**Saves:** gate runs that end before they finish. Past this many minutes (default 8) the hook lets the role stop and you, or the orchestrator, run the gate by hand.

**Set it when:** the roles' gates usually take longer than 8 minutes, even after points 1 to 7.

**How:** raise it, but keep it below the agent's own stream watchdog (about 10 minutes):

```json
"hook": { "gateMinutes": 9 }
```

**Check:** `progreso.log` no longer shows `el gate no terminó en N min`.

### Checklist for a new project

1. `bdd-pipeline init --preset <stack>`, then `bdd-pipeline doctor`.
2. Run `bdd-pipeline mutate <a source file>` once. If it prints `no sé cortar en el primer fallo`, set point 1.
3. Write `roles.skippable` for the roles some features never touch (point 2).
4. Add `when.paths` to every step slower than a minute that checks only one area (point 3).
5. Check `match`, `exclude` and `skipPending` on the per-file steps (point 4).
6. TypeScript with synchronous handlers: `mutationRunner: "in-process"` (point 5). Size `mutationWorkers` to the machine (point 6).
7. After a few features, `bdd-pipeline eta` shows the slowest roles; come back here for them.

## Agent templates

`install` renders `templates/agents/<rol>.md` with the config, `agents.roles.<rol>` (`model`, `effort`) and two sources of project text:

- `agents.vars`: shared by every role. Directories (`coreDir`, `uiDir`, `routesDir`, `adaptersDir`), the commands the agents run (`unitCommand`, `acceptanceCommand`, `acceptanceMutateCommand`), `frameworks` (what must not leak into the core) and `hardeningDir`.
- `<agents.overlayDir>/<rol>.md`: one role's slots, each a line `<!-- slot: name -->` followed by its value. The stack-specific steps live here: `ui` (`uiSurface`, `uiParts`, `uiApis`, `uiFiles`, `adapterTargets`), `architect` (`archCheck`, `propertyTests`, `architectGreen`), `cleaner` (`coverage`, `crap`, `dry`), `acceptance` (`signaturesCommand`), `qa` (`qaScripts`, `qaSpec`, `qaSuiteCommand`, `qaSingleRun`, `suiteTime`). An overlay may not redefine a var.

A value is itself a template, so a slot may name a var (`{{vars.coreDir}}`). `init` writes `agents.vars` for its preset and an overlay per role with each slot set to `PENDIENTE: <name>`; an overlay that already exists is kept. [`examples/tareas-hogar/bdd-pipeline/agents/`](examples/tareas-hogar/bdd-pipeline/agents/) holds the tareas-hogar values.

## Example

[`examples/tareas-hogar.config.json`](examples/tareas-hogar.config.json)
reproduces the tareas-hogar pipeline exactly, for instance:

```json
{
	"branches": { "integration": "v2", "worktree": "wt/pipeline" },
	"gate": {
		"steps": {
			"test:unit": { "command": "npm run test:unit --silent" },
			"dryer": { "command": "{{tools.dryer}} src/lib/core" }
		},
		"roles": { "cleaner": { "steps": ["test:unit", "acceptance", "crapper", "dryer", "build"] } }
	}
}
```

## Built with bdd-pipeline

A project developed through this pipeline can show the mark next to its other badges.
It stays legible down to 16px.

| <img src="docs/assets/logo.svg" alt="" width="48"> | <img src="docs/assets/logo-light.svg" alt="" width="48"> |
|:---:|:---:|
| [`logo.svg`](docs/assets/logo.svg)<br>dark plate, for light backgrounds | [`logo-light.svg`](docs/assets/logo-light.svg)<br>light plate, for dark backgrounds |

This repository is private, so a link to it does not load elsewhere: copy both
files into the project and reference the copies.

```sh
cp ~/Work/bdd-pipeline/docs/assets/logo.svg docs/built-with-bdd-pipeline.svg
cp ~/Work/bdd-pipeline/docs/assets/logo-light.svg docs/built-with-bdd-pipeline-light.svg
```

A `<picture>` picks the plate that matches the reader's GitHub theme:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/built-with-bdd-pipeline-light.svg">
  <img src="docs/built-with-bdd-pipeline.svg" alt="Built with bdd-pipeline" height="24">
</picture>
```

## Development

```sh
npm ci
npm test        # bb date-mutation tests, then Vitest
npm run check   # tsc type check
```

CI (`.github/workflows/ci.yml`) runs `npm run check` and `npm test` on every push to `main` and every pull request. The tests that need the APS checkout in `~/Work/vendor` skip themselves there, and `npm run acceptance` stays local because it calls the `bdd-pipeline` on `PATH`.

## Self-hosting

This repository is developed with its own pipeline (`bdd-pipeline.config.json`
at the root). The tool that judges a change must not be the code under change,
so two checkouts play different parts:

| Checkout | Part | Branch |
|---|---|---|
| `~/Work/bdd-pipeline-worktrees/stable` | The tool: `~/.local/bin/bdd-pipeline`, the `SubagentStop` hook and every `bdd-pipeline` call in the config and `package.json` run from here. | detached, at the last promoted commit |
| `~/Work/bdd-pipeline` | The project: specification roles, `features/`, `docs/spec.md`. | `main` |
| `~/Work/bdd-pipeline-worktrees/pipeline` | The implementation roles' worktree (`paths.worktree`). | `wt/pipeline` |

The acceptance suite (`acceptance/steps/world.ts`) runs the launcher of the
checkout under test, never the installed one, and drops `BDD_PIPELINE_CONFIG`
so the CLI under test reads the scenario's config. The project has no UI, so
the `ui` and `qa` roles are left out.

Set up once:

```sh
git worktree add --detach ~/Work/bdd-pipeline-worktrees/stable main
ln -sfn ~/Work/bdd-pipeline-worktrees/stable/bdd-pipeline ~/.local/bin/bdd-pipeline
git worktree add ~/Work/bdd-pipeline-worktrees/pipeline -b wt/pipeline main
(cd ~/Work/bdd-pipeline-worktrees/pipeline && npm ci)
bdd-pipeline install   # from ~/Work/bdd-pipeline: agents and hook from the stable copy
bdd-pipeline doctor
```

Promote a commit to the tool only by hand, after its feature closes green on
`main`. A role never moves the stable copy:

```sh
git -C ~/Work/bdd-pipeline-worktrees/stable checkout --detach main
```
