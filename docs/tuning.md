# Per-project tuning

Most of a feature's wall time goes to the gate's mutation steps and to the roles themselves. Some savings are built in; the rest depend on the project's paths and tools, so `init` cannot guess them. Go through this section when you adopt the pipeline in a project, and again when a gate or a chain feels slow (`bdd-pipeline eta` shows which roles take longest and how much of each was gate, step by step).

## Built in: nothing to set

- **Reuse.** Per-file and per-package-feature steps skip a file that already passed in this feature (see [Config schema](config.md#config-schema)). It cannot be turned off; delete `<tmp>/gate-pasos-<rol>.json` to force every file to run once.
- **Stop at the first failure.** `mutate` adds the runner's flag to every run of the test command when it can see the runner (vitest, jest, mocha, pytest, `flutter test`, `dart test`, `blood test`, `go test`).
- **Killer-first test probing.** For single-command runners that take test file paths, `mutate` probes the last test file that killed a mutant (or test files matching the target's stem) first, and falls back to the full suite only when that fast run stays green.
- **Per-mutant timeout.** `mutate` kills hanging mutants automatically (`max(30s, 5 × baseline)`, or `--timeout <dur>`) and counts them as killed.
- **Only what the feature changed.** `mutate` mutates only the lines changed since the feature base, also when the hardener runs it by hand.
- **Killed mutants are not run again.** `mutate` records the mutants it killed in `<tmp>/mutantes-muertos.json` and skips them while the function around them and the test command are unchanged; surviving mutants always run again. `mutate --fresh` measures everything once more.
- **One gate per commit.** A gate that already passed on HEAD says `ya pasó en este commit, no se repite`; one that already failed there returns that failure without running the steps again (`ya falló en este commit, no se repite`), and the hook lets a role that stops again on the same commit go for review.
- **Compiled once.** The `bdd-pipeline` launcher keeps V8's compile cache in the tool's `node_modules/.cache/bdd-pipeline-compile`, which halves the start of every command. The project's commands do not inherit it. Set `NODE_COMPILE_CACHE` to keep it elsewhere: that one does reach them, and Node never removes an entry from it.

## 1. Let `mutate` see the test runner: `gate.vars.testCommand`

**Saves:** a mutant a test kills stops at that test instead of running the whole suite.

**Set it when:** `mutate` prints `no sé cortar en el primer fallo con «…»`. That happens when the command is a script that hides the runner, such as `npm test` or `make test`.

**How:** call the runner directly, with the same filters the script uses:

```json
"gate": { "vars": { "testCommand": "./node_modules/.bin/vitest run --project unit" } }
```

A compound command works when the runner is visible in one of its parts (`npm run generate --silent && ./node_modules/.bin/vitest run src/`). Keep the full script, if it does more than the tests (lint, build), in the gate's own `test` step and in `agents.vars.unitCommand`, the command the roles use to check they are still green.

**Check:** the `Comando de test:` line of `mutate` shows the flag (for example `--bail 1`), and the `no sé cortar` line is gone.

Call the runner's local bin rather than `npx`: `npx` adds about 0.2 s to every run, and `mutate` runs the command once per mutant.

## 2. Skip the roles that have nothing to do: `roles.skippable`

**Saves:** a whole role run (one agent, from 5 to 60 minutes) when the feature does not touch that role's area.

**Set it when:** some features never touch a role's code: a backend-only feature and the `ui` role, a feature without new domain rules and `cleaner` or `architect`.

**How:** one rule per role. `emptySurface: true` skips the role when its section of the package lists no files on its «Puede editar» line. `untouched: [prefixes]` skips it when the feature changed nothing under those path prefixes. `maxChangedLines: N` skips it when total added + deleted lines since the feature base are at most `N`. `whenStepsPass: [steps]` lets `skip` skip the role only when those `gate.steps` pass on the current commit (useful for `cleaner` when `crapper` and `dryer` are already green, or `architect` when architectural checks already pass). Multiple conditions in one rule combine with AND.

```json
"roles": {
	"skippable": {
		"core": { "emptySurface": true },
		"ui": { "emptySurface": true },
		"cleaner": { "whenStepsPass": ["crapper", "dryer"] },
		"architect": { "maxChangedLines": 40, "whenStepsPass": ["test:unit"] }
	}
}
```

**Check:** `next` prints `SALTEAR: …` before the launch prompt for a role whose rule holds. `skip <rol>` leaves the empty commit and runs the role's gate; it exits 1 and leaves the branch as it was when the rule does not hold.

**Watch out:** an `untouched` prefix that is too narrow skips a role that had work to do. Use the directory the role owns, not a single file.

## 3. Run an expensive step only when its files change: `when.paths`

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

## 4. Narrow the per-file steps: `match`, `exclude`, `skipPending`

**Saves:** mutating files that are not code under test (tests themselves, generated files) or features that are not implemented yet.

**How:** `match` is a regex over each changed file's path. `exclude` drops what `match` lets through. `skipPending: true` drops the features listed in the pending file (`paths.pending`), which have no implementation yet.

```json
"mutate": {
	"kind": "perChangedFile",
	"match": "^src/.+\\.ts$",
	"exclude": "\\.test\\.ts$",
	"name": "mutate {{file}}",
	"command": "bdd-pipeline mutate {{file}} --fresh --test-command '{{testCommand}}'",
	"inputs": ["src/*.test.ts", "tests/hardening", "acceptance/steps"]
}
```

`inputs` and `--fresh` make the gate measure again when a test changes. Without `inputs`, a file that already passed is not mutated again in the feature; without `--fresh`, `mutate` does not repeat the mutants it already killed. Either one lets a test weakened later pass. List the tests that kill the mutants, as git pathspecs, and leave the features out if the mutation writes its manifest in them. The cost is that a gate after a test change runs every mutant of the changed files; the role can still iterate without `--fresh`.

**Check:** the gate's step lines (`mutate src/…`) name only the files you expect, and `bdd-pipeline doctor --smoke` says that the hardener's gate fails with a weakened test.

## 5. Mutate Gherkin without restarting the runner: `acceptance.mutationRunner`

**Saves:** the test runner's startup on every Gherkin mutant (the `process` runner pays it each time). With `in-process`, each worker loads the steps module once.

**Set it when:** the steps module is TypeScript and its handlers are synchronous. The `ts` preset of `init` already sets it, and `doctor` warns when a project with handlers that look synchronous still uses `process`.

**How:**

```json
"acceptance": { "mutationRunner": "in-process" }
```

**Check:** `acceptance-mutate` writes `tmp/mutation-runtime.mjs`, and a feature's mutation takes a fraction of its `process` time (one feature with 442 mutants and no survivors went from 2119 s to 7 s). Run `--level full` once with each runner: the surviving mutants must be the same.

**Watch out:** it does not work with asynchronous handlers or with a Dart, Python or Blood steps module; keep `process` (the default) there. A mutant that hangs ends its worker thread, and the next mutant starts a new one.

## 6. Size the Gherkin mutation workers: `acceptance.mutationWorkers`

**Saves:** wall time, with more parallel mutants (default 4; `--workers n` overrides it for one run).

**Set it when:** the machine has more cores and memory to spare, or fewer: each worker holds a test run, and a run killed for lack of memory counts as an error.

**How:**

```json
"acceptance": { "mutationWorkers": 2 }
```

**Check:** watch memory during one `acceptance-mutate`; stay below what makes the system swap.

**Watch out:** each worker runs in its own copy of the project, but the top-level ignored directories (`node_modules`, `dist/`) are links to the project's own. A step that replaces such a directory (a build that deletes `dist/` first) gets a private one; a step that writes into it in place, or uses a fixed port, a shared database or an absolute path, still collides with the other workers, and that failure counts as a killed mutant. Make those steps delete the directory first or use one worker. The copy lacks the ignored folders below the top level (`web/node_modules`, a nested `dist/`), except the generated tests: a suite that needs one fails there without any mutant, and the run ends in errors that say so. Use one worker in that project.

## 7. Reuse the Gherkin mutation results: `acceptance-mutate --level`

**Saves:** mutants whose result is already recorded in the feature's manifest.

**How:** `hard` (the default) reuses a mutant's result when the feature, scenario, background and implementation hash all match. `soft` also reuses it when only the implementation changed. `full` ignores every manifest and runs everything. A gate step with the `nothingLeftToMutate` check at `--level soft` passes as soon as the committed manifest covers the feature.

```json
"command": "npm run --silent acceptance:mutate -- {{file}} --level soft"
```

While you strengthen the steps, `acceptance-mutate <feature> --survivors` repeats only the mutants the last pass left alive. It records nothing as verified: finish with `--level full`. Do not use it in a gate step.

**Watch out:** `soft` trusts results recorded before the implementation changed. The hardener runs `hard` or `full` when it needs a fresh measurement.

## 8. Run mutants side by side: `mutate --workers n`

**Saves:** wall time on each `mutate` step, when the test suite leaves cores idle (a suite that spends its time starting processes and waiting on them, as one that drives a CLI does).

**Set it when:** the machine has idle cores during the suite (watch `top`, or the share of busy CPU in `/proc/stat`, while the suite runs) and the suite can run next to a copy of itself: no fixed ports, no shared database, no writes into a linked ignored directory such as `node_modules`.

**How:** add the flag to the `mutate` step's command. Start with the number of idle cores, at most the core count minus one:

```json
"command": "bdd-pipeline mutate {{file}} --workers 3 --test-command '{{testCommand}}'"
```

**Check:** time one `mutate --fresh` on the same file with and without the flag, and compare the surviving mutants: they must be the same.

**Watch out:** more workers than the machine can hold slow every run down, and a test that times out under load kills a mutant that should survive. Each worker copies the project's working tree once per run.

## 9. Run independent gate steps concurrently: step groups

**Saves:** wall time on gates that run several independent read-only checks (for example `check`, `dryer`, `crapper` and `test:unit`).

**Set it when:** a role's gate has steps that do not mutate the same files or bind the same port.

**How:** group independent step names in an inner array inside `gate.roles.<rol>.steps`. Steps in the same array run in parallel; the gate moves to the next entry only after every step in the group passes:

```json
"roles": {
	"cleaner": {
		"steps": [["check", "dryer", "test:unit"], "acceptance", "build"]
	}
}
```

**Watch out:** keep steps that mutate working-tree files (`mutate`, `acceptance-mutate`, `generate`) or bind the same server port in separate sequential entries.

## 10. Run independent roles concurrently: `roles.parallel`

**Saves:** the full wall time of the shorter role in every pair that edits disjoint surfaces (for example `acceptance` and `ui`, both reading `core`'s API).

**Set it when:** two or more consecutive roles in `roles.implementation` touch disjoint files and neither needs the other's commit before starting.

**How:** list each parallel group in `roles.parallel`:

```json
"roles": {
	"parallel": [["acceptance", "ui"]]
}
```

When the chain reaches the group, `bdd-pipeline next` prints `PARALELO: acceptance, ui` and one prompt per role targeting `<worktree>-<rol>` (with its own lock and progress log). Once all parallel roles finish, `next` says `SIGUIENTE: merge` and `bdd-pipeline merge` integrates both branches into the shared worktree and removes the temporary worktrees.

**Watch out:** roles in a parallel group must be consecutive in `roles.implementation` and have disjoint edit surfaces so `merge` integrates cleanly without conflicts.

## 11. Give the hook's gate enough time: `hook.gateMinutes`

**Saves:** gate runs that end before they finish. Past this many minutes (default 8) the hook lets the role stop and you, or the orchestrator, run the gate by hand.

**Set it when:** the roles' gates usually take longer than 8 minutes, even after the other points.

**How:** raise it, but keep it below the agent's own stream watchdog (about 10 minutes):

```json
"hook": { "gateMinutes": 9 }
```

**Check:** `progreso.log` no longer shows `el gate no terminó en N min`.

## 12. Reuse a command step across roles: `inputs`

**Saves:** the whole step, in every role whose commits did not touch what the step reads (for example `acceptance` touching only `acceptance/`, then `test:unit` on `src/` and `tests/`).

**Set it when:** a command step reads a known set of paths and nothing else.

**How:** list those paths; the gate stamps the step with their git tree hash and the next role with the same hash reuses the pass:

```json
"test:unit": { "command": "./node_modules/.bin/vitest run --project unit", "inputs": ["src", "tests", "vitest.config.ts", "package.json"] }
```

**Check:** the next role's gate says `paso test:unit reusado: inputs sin cambios desde un gate anterior`.

**Watch out:** a path the step reads but `inputs` misses (a config file, a fixture outside the list) makes the gate reuse a pass that no longer holds.

## 13. Test only what the feature changed in the middle roles: `{{changedFiles}}`

**Saves:** most of the suite in `core`, `acceptance`, `cleaner` and `architect`, when the runner can pick the tests that import a file.

**Set it when:** the runner has a related-tests mode (`vitest related`, `jest --findRelatedTests`) and the last role (usually `hardener`) still runs the whole suite.

**How:** a second step with `{{changedFiles}}` (the existing files changed since the feature base; the step is skipped when there are none), used by every role but the last:

```json
"test:unit:related": { "command": "./node_modules/.bin/vitest related {{changedFiles}} --run --project unit --passWithNoTests", "inputs": ["src", "tests"] }
```

**Watch out:** tests that reach a file through a subprocess or a dynamic import are not "related" to it; the full suite in the last role catches them.

## 14. One run for many files: `batch` and `parallel` on per-file steps

**Saves:** one start-up, one baseline and one set of worker copies per changed file (`batch`), or the wait between independent files (`parallel`).

**Set it when:** a `perChangedFile` step's command accepts several files at once (`bdd-pipeline mutate` does), or its runs per file do not share state.

**How:** `batch: true` with `{{files}}` in the command, or `parallel: true` (up to 3 at a time) with `{{file}}`:

```json
"mutate": { "kind": "perChangedFile", "batch": true, "match": "^src/.+\\.ts$", "command": "bdd-pipeline mutate {{files}} --workers 3 --test-command '{{testCommand}}'" },
"acceptance:mutate": { "kind": "perChangedFile", "parallel": true, "match": "^features/[^/]+\\.feature$", "command": "bdd-pipeline acceptance-mutate {{file}} --level soft" }
```

**Watch out:** with `parallel: true`, give every run its own output path (for example `tmp/gate-$(basename {{file}}).json`).

## 15. Keep the test runner warm: `mutate --runner vitest`

**Saves:** Vitest's cold start on every mutant: each worker keeps one Vitest instance alive and first re-runs the single test that killed the previous mutant.

**Set it when:** the project tests with Vitest.

**How:** add `--runner vitest` to the `mutate` step; the test command still gives the filters (`--project`, a config file), but not the test files named in it: a mutant that no quick run kills goes through every test of those projects.

**Check:** time one `mutate --fresh` with and without it; the surviving mutants must be the same.

## 16. Skip the lines no test reaches: coverage

**Saves:** every mutant on an uncovered line: it is reported as surviving (`[sin cobertura]`) without running the suite.

**Set it when:** the project writes an LCOV report (`@vitest/coverage-v8`, `jest --coverage`, `pytest-cov`).

**How:** nothing, if the report is `coverage/lcov.info` and newer than the mutated files: `mutate` reads it on its own. Otherwise `--lcov <ruta>`; `--no-lcov` turns it off.

**Watch out:** a stale report marks a line uncovered that a new test reaches; regenerate it before the hardener's run.

## 17. Typecheck incrementally: `tsc --incremental`

**Saves:** most of the `check` step after the first run (in this repo, 2.1 s to 1.0 s).

**How:** in `tsconfig.json`, `"incremental": true` and `"tsBuildInfoFile": "tmp/tsconfig.tsbuildinfo"` (an ignored path, so each worktree keeps its own).

## 18. Choose the models of the roles in OpenCode: `agents.opencodeModels`

**Saves:** time and tokens on the roles a smaller model can do. Without it every role uses the session's model.

**Set it when:** you run the pipeline in OpenCode and want a role on another model. The right value depends on the providers connected in OpenCode, so `init` cannot guess it.

**How:** one entry per role, with the exact name OpenCode gives the model, then run `bdd-pipeline install --agent opencode` again:

```json
"agents": { "opencodeModels": { "core": "openai/gpt-5#high" } }
```

**Watch out:** `install` does not check that the provider is connected; when it is not, OpenCode answers `Model unavailable` and the role does not run.

## 19. Blood: the `regex` package, `test_caps` and workspaces

**Saves:** a first acceptance run that does not compile.

**Set it when:** `init` picked the `blood` preset.

**How:** run `blood pkg add regex --test` once: the generated runtime matches the steps' patterns with it, and without it the suite exits 2 with `regex.… is not bound`. `init` does not add it, since it downloads the package. If the package limits `test_caps`, grant the tests `.Env` and `.Fs`: the generated tests read `ACCEPTANCE_IR` and the IR. With a `workspace.blood` root, move the preset's acceptance paths (`generatedDir`, `stepsModule`, `equivalenceModule`) inside a member: every `.blood` file belongs to one package. Keep `mutationRunner` on `process`.

**Check:** `bdd-pipeline generate && blood test tests/acceptance` passes. See [Acceptance](acceptance.md#blood).

## Checklist for a new project

1. `bdd-pipeline init --preset <stack>`, then `bdd-pipeline doctor`. Once the gate steps are written, `bdd-pipeline doctor --smoke`.
2. Run `bdd-pipeline mutate <a source file>` once. If it prints `no sé cortar en el primer fallo`, set point 1.
3. Write `roles.skippable` for the roles some features never touch (point 2).
4. Add `when.paths` to every step slower than a minute that checks only one area (point 3).
5. Check `match`, `exclude` and `skipPending` on the per-file steps (point 4).
6. TypeScript with synchronous handlers: `mutationRunner: "in-process"` (point 5). Blood: the `regex` package (point 19). Size `mutationWorkers` to the machine (point 6).
7. Watch the CPU while the suite runs: with idle cores, try `mutate --workers` (point 8).
8. Give each command step its `inputs` (point 12), and use `{{changedFiles}}` for the middle roles' tests (point 13).
9. `batch: true` on the `mutate` step; Vitest projects add `--runner vitest` (points 14 and 15).
10. With an LCOV report, check that `mutate` reads it (point 16); TypeScript: `tsc --incremental` (point 17).
11. If you use OpenCode, `agents.opencodeModels` for the roles that should not use the session's model (point 18).
12. After a few features, `bdd-pipeline eta` shows the slowest roles and, in their `desglose medio` and `pasos del gate` lines, how much of their time was gate and which steps it went to; come back here for the roles whose gate share is high.
