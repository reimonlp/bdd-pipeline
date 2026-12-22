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

Promote a commit to the tool only by hand, after its feature closes green on
`main`. A role never moves the stable copy:

```sh
git -C ~/Work/bdd-pipeline-worktrees/stable checkout --detach main
```
