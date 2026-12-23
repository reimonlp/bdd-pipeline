# Self-hosting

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

`tests/smoke/` runs whole gates of a toy project and takes about a third of the
CPU of all the tests, so it is a Vitest project apart from `unit`. The
hardener's gate always runs it (`test:ts`); the other roles' gates run it only
when the commits touch `doctor --smoke` or its tests (`test:smoke`). `mutate`
measures with `unit` alone, except `src/doctor-smoke.ts`, which only the smoke
tests cover (`mutate:smoke`).

No function of `src/` may pass a cyclomatic complexity of 10. The functions that
were above it when the cap was set are listed in `tests/complejidad.test.ts`,
each with its own cap: the number it had. The cleaner's gate runs that test as a
step (`complejidad`), and the push runs it with the unit tests. It needs
[crapper](https://github.com/unclebob/crapper) at `tools.crapper`; where that is
missing, as in CI, the test is skipped.

Set up once:

```sh
git worktree add --detach ~/Work/bdd-pipeline-worktrees/stable main
ln -sfn ~/Work/bdd-pipeline-worktrees/stable/bdd-pipeline ~/.local/bin/bdd-pipeline
git worktree add ~/Work/bdd-pipeline-worktrees/pipeline -b wt/pipeline main
(cd ~/Work/bdd-pipeline-worktrees/pipeline && npm ci)
bdd-pipeline install   # from ~/Work/bdd-pipeline: agents and hook from the stable copy
bdd-pipeline doctor
```

The MCP server runs from the stable copy too: `bdd-pipeline install`, run from
the stable copy, writes `.mcp.json` with the stable launcher
(`${HOME}/Work/bdd-pipeline-worktrees/stable/bdd-pipeline mcp`), so the tools
an agent calls judge with the promoted code, never with the code under change.
A change to the server reaches the agents when it is promoted.

Every push of `main` promotes the pushed commit: a `PostToolUse` hook in the
user's `.claude/settings.local.json` moves the stable copy after a `git push`
that Claude Code runs. After any other push, or when the hook reports nothing,
do it by hand:

```sh
git fetch origin
git -C ~/Work/bdd-pipeline-worktrees/stable checkout --detach origin/main
```

So the push is the last check of the tool: `.githooks/pre-push` runs the types,
the tests and the acceptance on the commit before it leaves (`npm ci` installs
the hook), and CI repeats them on a clean machine. A role never pushes nor
moves the stable copy.
