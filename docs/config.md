# Configuration

## Finding the config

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
| `roles.mergesIntegration`, `roles.handoff` | The role told to merge the integration branch; which roles' commit messages go into each prompt, as `{"qa": ["core"]}`. `roles.handoff` is optional: a role that is not in it gets none. |
| `roles.skippable` | Optional. Per role, the rule that lets `skip` skip it: `emptySurface` (its package section's «Puede editar» line lists no files), `untouched` (a list: the feature changed nothing under these path prefixes), `maxChangedLines` (total added + deleted lines since the feature base is at most N) and/or `whenStepsPass` (these `gate.steps` must pass; `skip` and `gate` verify them on the `Skipped-By` commit). Without it no role is skipped. A skip commit carries `Skipped-By: bdd-pipeline` instead of the author trailer, and the gate checks that it is empty and that the rule holds. How to choose the rules: [Per-project tuning](tuning.md). |
| `roles.parallel` | Optional. Disjoint groups of ≥2 consecutive roles in `roles.implementation` (for example `[["acceptance", "ui"]]`) that may run concurrently in isolated worktrees (`<worktree>-<rol>`, branch `<branches.worktree>-<rol>`). `next` emits `PARALELO:` prompts for them and `SIGUIENTE: merge` once their branches have commits; `hook` runs each role's gate in its own worktree without lock contention; `merge` integrates them into `paths.worktree` and cleans up. |
| `tools.*` | External tool paths, usable as `{{tools.<name>}}`; `apsBbEdn` is the APS `bb.edn`. |
| `acceptance.*` | `featuresDir`, `generatedDir`, `generatedSuffix`, `stepsModule`, `generateCommand` and `runCommand` (argv arrays), `equivalenceModule`, `mutationWorkDir`; optional `mutationRunner` (`process` or `in-process`, see below) and `mutationWorkers` (a positive integer, default 4; fewer workers use less memory when a full run gets killed). How to choose them: [Per-project tuning](tuning.md). |
| `gate.manifests`, `gate.toolOwned` | Paths restored after the steps (`acceptance.generatedDir` is always restored too, new files included: a step's `generate` rewrites it when a `.feature` changed, and the role that owns it commits it); paths exempt from the surface check. |
| `gate.trailer` | Multiline regex the role's last commit must match. Empty (`""`): the project asks for no trailer, the gate does not check it and the launch prompt carries no `Firma:` line. |
| `gate.failureLines` | Output lines shown for a failing step. |
| `gate.vars` | Named templates for steps; `{{featureBase}}` is the commit the feature started from (the base recorded for the current package, else `$(git merge-base <integration> HEAD)`, which the step's shell evaluates); `{{implementedTests}}` is the generated tests of the non-pending features; `{{packageTests}}` is only those of the current package's features plus any feature changed since the feature base (so the role gates skip the features of earlier packages and one gate, such as qa's, runs them all). A step whose own `command` uses one of these lists and gets an empty list is skipped (`- <step>: omitido, {{implementedTests}} no tiene tests`), because a runner with no file filter runs every test, pending ones included; a var that uses a list is expanded as is, since it may carry other filters. |
| `gate.steps` | Step definitions, by name (see below). |
| `gate.roles.<rol>` | `steps` (step names in order; an array entry `["a", "b"]` runs those steps concurrently and stops before the next entry if any fails) and optional `checks`: `log`, `specsQuoted`, `gherkinComplete` (each S# has a feature that exists, is pending and whose Examples columns are names the runtime replaces as `<name>`: letters, digits and `_`), `traceability` (each S# has a `- S#: …` line; gherkin-writer writes them and `init` gives its gate this check). |
| `models` | `default` model id, `escalated` (for `--opus`), `claudeNames` and `geminiNames` display names for the `Firma:` line (printed only when `gate.trailer` is not empty). |
| `commands` | How output refers to commands: `gate`, `hookGate` (`{{projectDir}}`), `follow` (the `SEGUIR:` line), `acceptanceMutate`, and optionally `skip` (the `SALTEAR:` line). |
| `prompts.learnings`, `prompts.closing` | The learnings note after each estimate (`{{role}}`); the tail of the sync line. |
| `follow.suiteLogs` | Per role, a log whose `✓` count the summary reports. |
| `hook.maxBlocks` | Blocks of the same subagent before the hook lets it stop. A stop on the same commit as the previous block, with a clean tree, ends it at once (see [`hook`](commands.md#cmd-hook)). |
| `hook.waitMinutes` | Optional (default 45). When the hook's gate is refused because another gate holds the lock, the hook is not a failure: it counts no block, waits (polling every 10 s, one `esperando a otro gate` line per minute in `progreso.log`) and runs the gate again once the lock is free; after this many minutes it exits 2 with `otro gate sigue corriendo tras N min`, still without counting a block. |
| `hook.gateMinutes` | Optional (default 8). The hook runs the gate with `BDD_PIPELINE_DEADLINE` set this many minutes ahead, so it ends before the agent's stream watchdog kills it. A gate out of time exits 124 (`GATE <rol>: sin tiempo (BDD_PIPELINE_DEADLINE) …`, mutants restored), and the hook lets the role stop without counting a block: `el gate no terminó en N min; dejo parar al rol, el orquestador corre el gate`. See [Per-project tuning](tuning.md). |
| `agents.opencodeModels` | Optional. The model of each role in OpenCode, an object `<rol>` → `"<proveedor>/<modelo>"` with OpenCode's exact name (a `#variant` included), for example `{ "core": "openai/gpt-5#high" }`. A role that is not in it uses the session's model. Only `install --agent opencode` reads and checks it. See [tuning, point 18](tuning.md#18-choose-the-models-of-the-roles-in-opencode-agentsopencodemodels). |

Step kinds:

| `kind` | Fields | Runs |
|---|---|---|
| `command` (default) | `command`, `inputs` | Once. Command templates can use `{{tools.*}}`, `{{vars.*}}`, `{{featureBase}}`, `{{implementedTests}}`, `{{packageTests}}`, and `{{changedFiles}}` (existing files changed since the feature base; skips the step when empty). |
| `perChangedFile` | `match`, `exclude`, `skipPending`, `batch`, `parallel`, `name`, `command` (`{{file}}` or `{{files}}`), `check`, `inputs` | Once per existing file changed since the feature base. With `batch: true`, runs one command for all uncached files via `{{files}}`; with `parallel: true`, runs uncached files concurrently (up to 3 at a time). Both stamp each file individually for reuse. |
| `perPackageFeature` | `parallel`, `name`, `command` (`{{file}}`), `check`, `inputs` | Once per feature in the package's `## Artefactos` Gherkin line (concurrently up to 3 at a time when `parallel: true`). |
| `playwright` | `match`, `wrapper`, `projects` | The changed specs per project, skipping a project without them; fails if a spec ran no test. |

`check` adds what an exit 0 does not guarantee: `mutantsMeasured` (the mutator ran at least one mutant of the file's sites) or `nothingLeftToMutate` (the run's summary says `total=0`: the feature's mutation manifest is committed and current, so the gate does not redo the whole mutation on every run).

Per-file and per-package-feature steps always skip a file that already passed that step earlier in the same feature, while the file, the expanded command, the config, the feature base and the gate itself are unchanged; other files, tests included, may have changed. After a failure on one file, the next run repeats only that file and the ones that changed. The passes are recorded in `<tmp>/gate-pasos-<rol>.json`; deleting it forces every file to run. It trusts the earlier measurement the way a differential mutation run trusts the killed mutants of an unchanged function, so a test weakened later in the same feature is not caught by the reused files. To catch it, declare on the step `inputs: [...]` with the tests as git pathspecs (`src/*.test.ts` also matches in subdirectories): a change in any of them runs every file again; and add `--fresh` to its `bdd-pipeline mutate`, which keeps its own record of killed mutants ([tuning, point 4](tuning.md#4-narrow-the-per-file-steps-match-exclude-skippending)). On a `nothingLeftToMutate` Gherkin mutation step at `--level soft` the reuse is exact: that outcome depends only on the `.feature` file, which holds its own manifest. Apart from `inputs`, there is no way to turn this off: a step with `reuse: false` is a config error, and `reuse: true` from older configs changes nothing.

Any `command` step may declare `inputs: [...]` (a non-empty list of paths, files or directories): on pass, the gate records the git tree hash (`git ls-tree HEAD -- <inputs>`) together with the expanded command and config fingerprint in `<tmp>/gate-pasos-comunes.json` (shared across roles). A later role whose HEAD has the exact same input tree hash reuses the green result without re-running the command (`paso <nombre> reusado: inputs sin cambios desde un gate anterior`).

Any step may declare `when: { paths: [...] }`: it runs only if the commits no green gate of the feature has covered yet (since the HEAD the last green gate passed on, recorded in `<tmp>/gate-cubierto`, else since the feature base) touch at least one entry; so a role committing on top of another role's commit, in parallel, does not leave that commit without its step (an entry ending in `/` matches by directory prefix, any other entry matches the exact file). Otherwise the gate logs `paso <nombre> omitido: el commit no toca <rutas>` and counts the step as passed. `when.paths` must be a non-empty list of non-empty strings.

### CRAP step and empty quotes

A `command` step with `"diagnose": "crap"` is a crapper run. When it fails, the gate runs the same command again on the coverage already on disk (`--coverage-command …` becomes `--use-existing-coverage`) and appends `las peores funciones (CRAP > N):`, at most 7 rows worst first (`namespace: function — CRAP, complejidad, cobertura`; crapper's table has no file or line). Whatever the step's outcome, the gate puts `.metrics/crap.edn` back as it found it, so a failing or passing run leaves the tree clean.

The `specsQuoted` check fails an `S#` whose quote is empty (`«»` or only whitespace), naming the `S#` and the package file; before, an empty quote matched any spec.

### Gate lock and servers

A gate takes an exclusive lock `<tmp>/gate.lock` (`{pid, role, since}`) before doing anything else. If another gate of the same `<tmp>` is alive, it prints `otro gate corre: <rol> (pid N, desde hh:mm); esperá a que termine` and exits 3 without writing any progress line, stamp or `gate-*` file: a refused gate leaves no trace of a failure. A lock whose pid is dead is taken over. Gates that ask for it at the same moment take turns, each with a `<tmp>/gate.lock.<pid>-<id>` file that lasts as long as taking the lock; one that gets no turn in 5 seconds prints `otro gate corre: no pude tomar el bloqueo gate.lock; esperá a que termine` and exits 3 too. `merge` holds the same lock, with the role `merge`, in the shared worktree and in those of the roles it integrates: a gate refused by it says `otro merge corre (pid N, desde hh:mm); esperá a que termine`. The lock is released on success, failure and exceptions; a gate killed by a signal leaves a dead-pid lock that the next gate takes over (the gate runs its steps synchronously, so it installs no signal handlers).

Before a step that starts servers (a `playwright` step, or a `command` step with `"startsServer": true`) the gate checks its ports: the optional `gate.servers` (`[{ "port": 4173, "command": "preview --mode qa --port 4173" }]`) plus any `preview … --port N` found in the step's own command. A listener there is killed only when its command line contains the declared `command` and its parent is pid 1 (an orphan of an interrupted run); any other listener fails the step naming its pid and command, and nothing is killed.

## Agent templates

`install` renders `templates/agents/<rol>.md` with the config, `agents.roles.<rol>` (`model`, `effort`) and two sources of project text:

- `agents.vars`: shared by every role. Directories (`coreDir`, `uiDir`, `routesDir`, `adaptersDir`), the commands the agents run (`unitCommand`, `acceptanceCommand`, `acceptanceMutateCommand`), `frameworks` (what must not leak into the core) and `hardeningDir`.
- `<agents.overlayDir>/<rol>.md`: one role's slots, each a line `<!-- slot: name -->` followed by its value. The stack-specific steps live here: `ui` (`uiSurface`, `uiParts`, `uiApis`, `uiFiles`, `adapterTargets`), `architect` (`archCheck`, `propertyTests`, `architectGreen`), `cleaner` (`coverage`, `crap`, `dry`), `acceptance` (`signaturesCommand`), `qa` (`qaScripts`, `qaSpec`, `qaSuiteCommand`, `qaSingleRun`). An overlay may not redefine a var; a slot the template no longer has is ignored.

A value is itself a template, so a slot may name a var (`{{vars.coreDir}}`). `init` writes `agents.vars` for its preset and an overlay per role with each slot set to `PENDIENTE: <name>`; an overlay that already exists is kept. [`examples/tareas-hogar/bdd-pipeline/agents/`](../examples/tareas-hogar/bdd-pipeline/agents/) holds the tareas-hogar values.

## Example

[`examples/tareas-hogar.config.json`](../examples/tareas-hogar.config.json)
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
