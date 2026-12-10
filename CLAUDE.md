# bdd-pipeline

A CLI (`./bdd-pipeline`, entry `src/cli.ts`) that runs deterministic gates, role sequencing and progress following for a BDD multi-role agent pipeline. This repository is developed with its own pipeline: see `docs/self-hosting.md`.

## Rules

- **Never edit the stable copy** (`~/Work/bdd-pipeline-worktrees/stable`): it is the tool that judges your work. The code under change is the checkout you work in.
- The stable copy reads this repo's `bdd-pipeline.config.json`: config that uses a new option or template value lands after promoting stable (`git -C ~/Work/bdd-pipeline-worktrees/stable checkout --detach main`, the user's call).
- Node 24+ runs the TypeScript directly: no build step, only erasable syntax (`erasableSyntaxOnly`), imports with the `.ts` extension.
- No new dependencies.
- Identifiers and the CLI's user-facing messages are in Spanish (`bdd-pipeline: no encontré …`), matching the existing code. Code comments, docs and commit messages are in English.
- One command per module in `src/<command>.ts`, dispatched from `src/cli.ts`. Shared parsing lives in `src/config.ts` and `src/marcadores.ts`.
- When a command, option, config key or message changes, update the docs in the same commit: the command's entry in `docs/commands.md` (and its one-line row in the README's command table when the command is new or its purpose changes), and the key's row in `docs/config.md`. An option whose right value depends on the project (its paths, its tools, its machine) also gets an entry in `docs/tuning.md`. The README is the landing page: keep reference detail out of it.

## Tests

- `npm test`: babashka tests, then the Vitest `unit` project (`tests/**/*.test.ts`). The tests spawn the CLI, git and fake tools in temporary directories (helpers in `tests/apoyo.ts`).
- `npm run acceptance`: generates and runs the `acceptance` project from `features/`. Step handlers live in `acceptance/steps/` and drive the CLI through `runCli` (`acceptance/steps/world.ts`).
- `npm run check`: `tsc`.
- `tests/fixtures/tareas-hogar-agents/` is the rendered copy of `templates/agents/`: a template change updates its fixture in the same commit.
- Test through the public interface (the CLI or the exported function), and assert every observable effect: output, exit code and written files.
