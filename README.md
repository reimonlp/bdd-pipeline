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
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-0f172a)](LICENSE)

**English** · [Español](README.es.md)

[Install](#install) ·
[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Commands](#commands) ·
[Config](docs/config.md) ·
[Tuning](docs/tuning.md) ·
[Self-hosting](docs/self-hosting.md)

</div>

---

## Why

An AI agent that says "done" has not proven anything. bdd-pipeline splits a
feature into roles (analyst, spec writer, Gherkin writer, core, acceptance,
cleaner, architect, hardener, ...), gives each one a narrow job and a
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) subagent, and puts
a **deterministic gate** between every two of them. The gate is plain code, not a
model: tests, acceptance scenarios, mutation testing of code and of Gherkin, CRAP
and duplication limits, which files the role may touch, and its commit trailer.
A role that fails its gate is sent back with the first failing step. The next
role starts only on green.

bdd-pipeline is developed with itself: every feature in this repository went
through its own chain of roles and gates ([self-hosting](docs/self-hosting.md)).

## What you get

- **Per-role gates.** Each role gets its own ordered steps and checks, from your config. A gate that already passed on a commit is not run again, and files that passed earlier in the feature are skipped.
- **A sequencer.** `next` knows which role comes next and prints its launch prompt. When a role has nothing to do in this feature, it says so, and `skip` records that with a checked empty commit.
- **Gherkin with teeth.** Scenarios run through the [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification) runtime, and mutating them shows which ones no test really checks.
- **Mutation on what changed.** `mutate` mutates only the lines the feature changed, stops each run at the first failing test and does not run again a mutant it already killed.
- **Estimates from real runs.** `next`, `follow` and `status` give each role's ETA from its measured runs, and `eta` shows how far off they were.
- **Agent templates.** `init` has presets for TypeScript, Flutter, Python and Blood; `install` renders the role agents for your stack and wires the gate at stop, for Claude Code, OpenCode or Antigravity.
- **No project facts.** Paths, branches, roles, steps and tools all live in your project's `bdd-pipeline.config.json`.

## See it

`bdd-pipeline status` on this repository, after its `init-trailer` feature:

```text
=== BDD Pipeline Status ===
Feature: docs/pipeline/paquetes/init-trailer.md (init-trailer)
Base de feature: 6ae94d8 test(init-trailer): acceptance scenarios for init trailer and doctor repair
Ramas: main (integración) | wt/pipeline (worktree)

Fase de Especificación (checkout principal):
  [✓] analyst        - paquete inicializado con pedido L1
  [✓] spec-writer    - reglas de dominio especificadas (S1..)
  [✓] gherkin-writer - escenarios Gherkin y procedimientos QA listos

Fase de Implementación (worktree compartido):
  [✓] core           - commit c4387e7 (gate OK)
  [✓] acceptance     - commit 781cb1d (gate OK)
  [✓] cleaner        - commit 7fb4c7a (gate OK)
  [✓] architect      - commit 9239af0 (gate OK)
  [✓] hardener       - commit ab7d99f (gate OK)
```

> [!NOTE]
> The CLI speaks Spanish. Role names (`analyst`, `core`, `qa`, ...) and output
> lines such as `SIGUIENTE:`, `SEGUIR:`, `ESTIMADO:`, `GATE <rol>: OK`, `Firma:`
> and `Progreso:` are the workflow's vocabulary: the agents and the orchestrator
> parse them. Docs, code comments and commit messages are in English.

## Install

You need Node 24+ (it runs the TypeScript directly, with no build step), `git`
and `bash`. bdd-pipeline has no runtime dependencies: clone it and put the
launcher on your `PATH`. Clone it to a path without spaces: APS splits the
worker command bdd-pipeline hands it (`--runner-worker`) on whitespace.

```sh
git clone https://github.com/reimonlp/bdd-pipeline.git ~/Work/bdd-pipeline
ln -s ~/Work/bdd-pipeline/bdd-pipeline ~/.local/bin/bdd-pipeline
```

The default gates call Uncle Bob's quality tools. `init` points at them under
`~/Work/vendor/`; clone them there, or change `tools` in your config:

```sh
mkdir -p ~/Work/vendor && cd ~/Work/vendor
git clone https://github.com/unclebob/Acceptance-Pipeline-Specification.git
git clone https://github.com/unclebob/mutator.git
git clone https://github.com/unclebob/crapper.git
git clone https://github.com/unclebob/dryer.git
```

| Tool | Used by |
|---|---|
| [babashka](https://babashka.org) (`bb`) | `generate` and `acceptance-mutate`, which run the APS tools. |
| [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification) | Gherkin parsing and mutation (`tools.apsBbEdn`). |
| [mutator](https://github.com/unclebob/mutator), [crapper](https://github.com/unclebob/crapper), [dryer](https://github.com/unclebob/dryer) | The mutation, CRAP and duplication steps of the gates, when your config uses them. |
| Vitest and `npx esbuild` in your project | Running the generated acceptance tests and the in-process Gherkin mutants. |

`bdd-pipeline doctor` tells you which of these your config needs and which are missing.

## Quick start

```sh
cd your-project
bdd-pipeline init --preset ts --install   # config, package templates, agents and hook
bdd-pipeline doctor                       # branches, worktree, tools, hooks (--smoke: try the gates)
bdd-pipeline next                         # the first role's launch prompt
```

Launch the role with the `SIGUIENTE:` prompt and follow it with the `SEGUIR:`
command. When it stops, the hook runs its gate; on `GATE <rol>: OK`, run `next`
again. Then walk through [Per-project tuning](docs/tuning.md): `init`
cannot guess what depends on your paths and tools.

## How it works

A feature goes through two chains of roles. The specification roles work in
the main checkout and end with Gherkin scenarios for you to approve. The
implementation roles then take turns in a shared worktree, each one starting
from the previous role's commit, so the next feature can be specified while the
current one is implemented.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-chain-dark.svg">
  <img src="docs/assets/how-chain-light.svg" alt="The chain of roles. Specify, in the main checkout: analyst, spec-writer and gherkin-writer, with a gate after each, then you approve the scenarios. Implement, in a shared worktree: core, acceptance, ui, cleaner, architect, hardener and qa, with a gate after each, then the integration branch." width="820">
</picture>
</p>

Every role runs the same loop. When the role stops, the hook runs its gate: the
steps your config lists for that role, such as tests, acceptance, mutation,
CRAP, the files the role may touch and its commit trailer. A red gate sends the
role back with the first failing step; on green, `next` prints the next role's launch prompt.
No model decides whether a role is done.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-loop-dark.svg">
  <img src="docs/assets/how-loop-light.svg" alt="The loop of a role. bdd-pipeline next prints the launch prompt for the role agent, which commits its work and stops. Its gate runs: red sends the role back with the first failing step, green goes back to next for the next role." width="820">
</picture>
</p>

The role list is the project's own (`roles.specification`, `roles.implementation`);
a project without a UI, like this one, leaves `ui` and `qa` out.

## Commands

```sh
bdd-pipeline <command> [args...]
```

| | Command | Does |
|---|---|---|
| **Set up a project** | [`init`](docs/commands.md#cmd-init) | Scaffold the config, package templates and pipeline structure. |
|  | [`install`](docs/commands.md#cmd-install) | Render the role agents, wire the gate at stop and the MCP server for Claude Code, OpenCode or Antigravity (`--agent`). |
|  | [`doctor`](docs/commands.md#cmd-doctor) | Validate config, branches, worktree, tools and hooks; repair leftovers. `--smoke` runs the gates on a toy feature. |
| **Drive the chain** | [`start`](docs/commands.md#cmd-start) | Begin a feature: create its package with the request and make it active. |
|  | [`next`](docs/commands.md#cmd-next) | Print the estimate, the follow command and the next role's launch prompt; a role without a green gate goes again. |
|  | [`skip`](docs/commands.md#cmd-skip) | Skip a role with nothing to do, with an empty checked commit. |
|  | [`merge`](docs/commands.md#cmd-merge) | Integrate completed parallel role branches into the shared worktree. |
|  | [`reopen`](docs/commands.md#cmd-reopen) | Send the chain back to a role for rework. |
|  | [`sync`](docs/commands.md#cmd-sync) | Final sync of a finished feature: integrate both branches and close it. |
|  | [`abort`](docs/commands.md#cmd-abort) | Reset the shared worktree to the integration base. |
| **Watch progress** | [`follow`](docs/commands.md#cmd-follow) | Stream a role's progress for a Monitor; exit when its gate passes. |
|  | [`status`](docs/commands.md#cmd-status) | Show the active feature, each role's progress, gates and ETA. |
|  | [`eta`](docs/commands.md#cmd-eta) | Compare estimates against measured runs, and split each run into gate and model time. |
| **Check the work** | [`gate`](docs/commands.md#cmd-gate) | Run a role's gate: `GATE <rol>: OK` or the first failing step. |
|  | [`hook`](docs/commands.md#cmd-hook) | The stop hook of each agent (Claude Code's `SubagentStop`): run the gate where the role worked. |
|  | [`audit`](docs/commands.md#cmd-audit) | Audit the 7 quality checkpoints (C1-C7) of a package. |
|  | [`mutate`](docs/commands.md#cmd-mutate) | Mutation-test the lines a feature changed in one source file. |
| **Acceptance (APS)** | [`generate`](docs/commands.md#cmd-generate) | Parse each feature to IR and write its Vitest entrypoint. |
|  | [`acceptance-mutate`](docs/commands.md#cmd-acceptance-mutate) | Mutate one feature's Gherkin with the APS gherkin-mutator. |
| **Agents** | [`mcp`](docs/commands.md#cmd-mcp) | The MCP server the agent starts: the pipeline's reads and actions as tools. |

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

Paste this into your README. The `<picture>` picks the plate that matches the
reader's GitHub theme:

```html
<a href="https://github.com/reimonlp/bdd-pipeline">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/reimonlp/bdd-pipeline/main/docs/assets/logo-light.svg">
    <img src="https://raw.githubusercontent.com/reimonlp/bdd-pipeline/main/docs/assets/logo.svg" alt="Built with bdd-pipeline" height="24">
  </picture>
</a>
```

## Built on

bdd-pipeline stands on Robert C. Martin's ([Uncle Bob](https://github.com/unclebob))
work: the [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification)
runs and mutates the Gherkin, and the gates call his
[mutator](https://github.com/unclebob/mutator), [crapper](https://github.com/unclebob/crapper)
and [dryer](https://github.com/unclebob/dryer). bdd-pipeline's own `mutate` command
is a smaller engine inspired by his mutator.

## Development

```sh
npm ci
npm test        # bb date-mutation tests, then Vitest
npm run check   # tsc type check
```

CI (`.github/workflows/ci.yml`) runs `npm run check`, `npm test` and `npm run acceptance` on every push to `main` and every pull request, with the APS checkout the Gherkin tests need and the pytest the Python ones do; it does not install Blood, and the tests that run `blood` skip without it. A push of `main` runs the same three first, on your machine (`.githooks/pre-push`).

## License

bdd-pipeline is free software, released under the [GNU General Public License v3.0](LICENSE)
or any later version. You can use it on any project, open or closed: your
project's code, config and tests are not covered by it. If you distribute a
modified bdd-pipeline, you share its source under the same license.
