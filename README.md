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
[Config](docs/config.md) ·
[Tuning](docs/tuning.md) ·
[Self-hosting](docs/self-hosting.md)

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
again. Then walk through [Per-project tuning](docs/tuning.md): `init`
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
| **Set up a project** | [`init`](docs/commands.md#cmd-init) | Scaffold the config, package templates and pipeline structure. |
|  | [`install`](docs/commands.md#cmd-install) | Render the role agents and wire the `SubagentStop` hook. |
|  | [`doctor`](docs/commands.md#cmd-doctor) | Validate config, branches, worktree, tools and hooks; repair leftovers. |
| **Drive the chain** | [`next`](docs/commands.md#cmd-next) | Print the estimate, the follow command and the next role's launch prompt. |
|  | [`skip`](docs/commands.md#cmd-skip) | Skip a role with nothing to do, with an empty checked commit. |
|  | [`reopen`](docs/commands.md#cmd-reopen) | Send the chain back to a role for rework. |
|  | [`abort`](docs/commands.md#cmd-abort) | Reset the shared worktree to the integration base. |
| **Watch progress** | [`follow`](docs/commands.md#cmd-follow) | Stream a role's progress for a Monitor; exit when its gate passes. |
|  | [`status`](docs/commands.md#cmd-status) | Show the active feature, each role's progress, gates and ETA. |
|  | [`eta`](docs/commands.md#cmd-eta) | Compare estimates against measured runs. |
| **Check the work** | [`gate`](docs/commands.md#cmd-gate) | Run a role's gate: `GATE <rol>: OK` or the first failing step. |
|  | [`hook`](docs/commands.md#cmd-hook) | The `SubagentStop` hook: run the gate where the role worked. |
|  | [`audit`](docs/commands.md#cmd-audit) | Audit the 7 quality checkpoints (C1-C7) of a package. |
|  | [`mutate`](docs/commands.md#cmd-mutate) | Mutation-test the lines a feature changed in one source file. |
| **Acceptance (APS)** | [`generate`](docs/commands.md#cmd-generate) | Parse each feature to IR and write its Vitest entrypoint. |
|  | [`acceptance-mutate`](docs/commands.md#cmd-acceptance-mutate) | Mutate one feature's Gherkin with the APS gherkin-mutator. |

Click a command for its full behavior.

## Documentation

| Guide | Read it to |
|---|---|
| [Commands](docs/commands.md) | Know exactly what each command prints, writes and exits with. |
| [Configuration](docs/config.md) | Write `bdd-pipeline.config.json`: where it is found, every key, the gate's step kinds, the lock, the agent templates. |
| [Per-project tuning](docs/tuning.md) | Set what `init` cannot guess and make a slow gate or chain faster. |
| [Acceptance](docs/acceptance.md) | Wire the APS runtime: the generated entrypoints, the steps module and Gherkin mutation. |
| [Orchestration](docs/orchestration.md) | Run a feature through the roles as the orchestrator (in Spanish). |
| [Self-hosting](docs/self-hosting.md) | Work on bdd-pipeline itself, judged by its own stable copy. |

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
