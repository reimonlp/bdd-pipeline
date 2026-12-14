# Per-project tuning

Most of a feature's wall time goes to the gate's mutation steps and to the roles themselves. Some savings are built in; the rest depend on the project's paths and tools, so `init` cannot guess them. Go through this section when you adopt the pipeline in a project, and again when a gate or a chain feels slow (`bdd-pipeline eta` shows which roles take longest).

## Built in: nothing to set

- **Reuse.** Per-file and per-package-feature steps skip a file that already passed in this feature (see [Config schema](config.md#config-schema)). It cannot be turned off; delete `<tmp>/gate-pasos-<rol>.json` to force every file to run once.
- **Stop at the first failure.** `mutate` adds the runner's flag to every run of the test command when it can see the runner (vitest, jest, mocha, pytest, `flutter test`, `dart test`, `go test`).
- **Killer-first test probing.** For single-command runners that take test file paths, `mutate` probes the last test file that killed a mutant (or test files matching the target's stem) first, and falls back to the full suite only when that fast run stays green.
- **Per-mutant timeout.** `mutate` kills hanging mutants automatically (`max(30s, 5 × baseline)`, or `--timeout <dur>`) and counts them as killed.
- **Only what the feature changed.** `mutate` mutates only the lines changed since the feature base, also when the hardener runs it by hand.
- **Killed mutants are not run again.** `mutate` records the mutants it killed in `<tmp>/mutantes-muertos.json` and skips them while the function around them and the test command are unchanged; surviving mutants always run again. `mutate --fresh` measures everything once more.
- **One gate per commit.** A gate that already passed on HEAD says `ya pasó en este commit, no se repite`.

## 1. Let `mutate` see the test runner: `gate.vars.testCommand`

**Saves:** a mutant a test kills stops at that test instead of running the whole suite.

**Set it when:** `mutate` prints `no sé cortar en el primer fallo con «…»`. That happens when the command is a script that hides the runner, such as `npm test` or `make test`.

**How:** call the runner directly, with the same filters the script uses:

```json
"gate": { "vars": { "testCommand": "npx vitest run --project unit" } }
```

A compound command works when the runner is visible in one of its parts (`npm run generate --silent && npx vitest run src/`). Keep the full script, if it does more than the tests (lint, build), in the gate's own `test` step and in `agents.vars.unitCommand`, the command the roles use to check they are still green.

**Check:** the `Comando de test:` line of `mutate` shows the flag (for example `--bail 1`), and the `no sé cortar` line is gone.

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
	"command": "bdd-pipeline mutate {{file}} --test-command '{{testCommand}}'"
}
```

**Check:** the gate's step lines (`mutate src/…`) name only the files you expect.

## 5. Mutate Gherkin without restarting the runner: `acceptance.mutationRunner`

**Saves:** the test runner's startup on every Gherkin mutant (the `process` runner pays it each time). With `in-process`, each worker loads the steps module once.

**Set it when:** the steps module is TypeScript and its handlers are synchronous. The `ts` preset of `init` already sets it.

**How:**

```json
"acceptance": { "mutationRunner": "in-process" }
```

**Check:** `acceptance-mutate` writes `tmp/mutation-runtime.mjs`, and a feature's mutation takes a fraction of its `process` time.

**Watch out:** it does not work with asynchronous handlers or with a Dart or Python steps module; keep `process` (the default) there. A mutant that hangs ends its worker thread, and the next mutant starts a new one.

## 6. Size the Gherkin mutation workers: `acceptance.mutationWorkers`

**Saves:** wall time, with more parallel mutants (default 4; `--workers n` overrides it for one run).

**Set it when:** the machine has more cores and memory to spare, or fewer: each worker holds a test run, and a run killed for lack of memory counts as an error.

**How:**

```json
"acceptance": { "mutationWorkers": 2 }
```

**Check:** watch memory during one `acceptance-mutate`; stay below what makes the system swap.

## 7. Reuse the Gherkin mutation results: `acceptance-mutate --level`

**Saves:** mutants whose result is already recorded in the feature's manifest.

**How:** `hard` (the default) reuses a mutant's result when the feature, scenario, background and implementation hash all match. `soft` also reuses it when only the implementation changed. `full` ignores every manifest and runs everything. A gate step with the `nothingLeftToMutate` check at `--level soft` passes as soon as the committed manifest covers the feature.

```json
"command": "npm run --silent acceptance:mutate -- {{file}} --level soft"
```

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

**Set it when:** the roles' gates usually take longer than 8 minutes, even after points 1 to 10.

**How:** raise it, but keep it below the agent's own stream watchdog (about 10 minutes):

```json
"hook": { "gateMinutes": 9 }
```

**Check:** `progreso.log` no longer shows `el gate no terminó en N min`.

## Checklist for a new project

1. `bdd-pipeline init --preset <stack>`, then `bdd-pipeline doctor`.
2. Run `bdd-pipeline mutate <a source file>` once. If it prints `no sé cortar en el primer fallo`, set point 1.
3. Write `roles.skippable` for the roles some features never touch (point 2).
4. Add `when.paths` to every step slower than a minute that checks only one area (point 3).
5. Check `match`, `exclude` and `skipPending` on the per-file steps (point 4).
6. TypeScript with synchronous handlers: `mutationRunner: "in-process"` (point 5). Size `mutationWorkers` to the machine (point 6).
7. Watch the CPU while the suite runs: with idle cores, try `mutate --workers` (point 8).
8. After a few features, `bdd-pipeline eta` shows the slowest roles; come back here for them.
