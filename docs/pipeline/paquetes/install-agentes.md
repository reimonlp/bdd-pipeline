# install-agentes

## Specs

## Decisions

Carried over from `docs/pipeline/paquetes/agentes-mcp.md` (still in force, not asked again):

- D1 (2026-12-21, analyst, from agentes-mcp D9 and the user's D27): scope: `install --agent claude|opencode|antigravity`, one agent per run, each agent's files independent (a run for one agent never touches another agent's files), an unknown value exits 1 with the usage. No new dependencies.
- D2 (2026-12-21, analyst, from agentes-mcp D10): every config file install shares with the user (OpenCode's and Antigravity's config files included) gets only our entry added or replaced, keeping every other key; a file that is not valid JSON is not touched and install exits 1 with `bdd-pipeline: <ruta> no es JSON válido, no lo toco: <motivo>`; everything is rendered and checked before the first write.
- D3 (2026-12-21, analyst, from the user's agentes-mcp D33): in OpenCode each role uses the model of `agents.roles`, translated by `install` to OpenCode's format; `next`'s `Firma:` does not change.
- D4 (2026-12-21, analyst, from the user's agentes-mcp D28, D29 and agentes-mcp D46): `next` keeps refusing the next role while the previous role's commit has no green gate, for every agent; the role agents of every agent have the server's reads and `gate` but not `next`, `skip`, `reopen`, `merge`, `audit`, `doctor`, `start` or `sync`; the orchestrator (the main session) has every tool; «only its own role's gate» is the template's instruction.
- D5 (2026-12-21, analyst, from agentes-mcp D25): `doctor` is unchanged (it keeps checking Claude Code's hook and warns as today).
- D6 (2026-12-21, analyst): agentes-mcp D24 (the stop wiring has the same contract as Claude's `SubagentStop` hook «in every agent with a stop event») and the user's D34 (Antigravity: a `bdd-pipeline-<proyecto>` entry in the global MCP file) rest on premises that changed: neither OpenCode nor Antigravity documents a subagent stop event that names the role and can send the failure back, and Antigravity does document a per-project MCP file (`.agents/mcp_config.json`). Both go back to the user (P1, P2). Why: a changed premise is the user's call, not the analyst's.

Analyst decisions:

- D7 (2026-12-21, analyst): `install` without `--agent` is `install --agent claude`, and `--agent claude` writes exactly what `install` writes today (`paths.agents`, `.claude/settings.json`, `.mcp.json`), with the same output. A missing value, a repeated `--agent` or any other argument exits 1 with `uso: bdd-pipeline install [--agent claude|opencode|antigravity]`. Why: D1, and existing projects and docs keep working; the usage line follows `mcp`'s rule.
- D8 (2026-12-21, analyst): `init --install` is unchanged: it installs Claude. Why: not requested; the other agents are one `install --agent` away.
- D9 (2026-12-21, analyst): each agent's files live where that agent looks for them, not where the config says: OpenCode in `.opencode/` (agents in `.opencode/agents/<rol>.md`, MCP entry in `.opencode/opencode.json`), Antigravity in `.agents/` (agents in `.agents/agents/<rol>.md`). `paths.agents`, `.claude/settings.json`, `.mcp.json` and the `hook.*` keys stay Claude's. Why: the directories are fixed by each agent; `paths.agents` is read by `next` for the `Firma:` (D3).
- D10 (2026-12-21, analyst): OpenCode's MCP entry goes to `.opencode/opencode.json` (or to `.opencode/opencode.jsonc` when only that one exists, under D2: with comments it is not valid JSON and install exits 1); a root `opencode.json(c)` is never touched. The entry is named `bdd-pipeline`, as in `.mcp.json`. Why: everything of OpenCode stays under `.opencode/`, like `.claude/`; OpenCode merges the non-conflicting keys of both files, and the `.opencode/` one wins over the root one.
- D11 (2026-12-21, analyst): the server's launcher in every agent's MCP config follows `.mcp.json`'s rule: under the user's home the file does not carry the user name (OpenCode: `{env:HOME}/<relative path>`, its documented expansion; Antigravity: however its format allows, the implementation's call), elsewhere by absolute path. Why: the same reason as in `.mcp.json`: the file may be committed.
- D12 (2026-12-21, analyst): the role agents of OpenCode and Antigravity are rendered from the same templates, `agents.vars` and overlays as Claude's: the same body, with the frontmatter translated to each agent's format (`name` and `description` kept; `model` per D3, D13 and P4; Claude-only fields such as `effort`, `omitClaudeMd` and Claude's tool list not written). D4's access is set with each agent's own mechanism (the chain actions of `bdd-pipeline` denied to the role); the role's other tools are what the agent gives by default. Why: one source of the role's instructions for every agent; what D4 requires is that roles do not move the chain, and the other tools' names differ per agent.
- D13 (2026-12-21, analyst): D3's translation for OpenCode: an id that already has a provider (`provider/model`) is kept; `claude-…` becomes `anthropic/claude-…`; `gemini-…` becomes `google/gemini-…`; anything else (an alias such as `opus`, or `inherit`) leaves the agent without `model`, so the role uses the session's model. Why: OpenCode needs `provider/model`, and an alias names no version to translate to.
- D14 (2026-12-21, analyst): `next`'s `Firma:` does not change for Antigravity either: it keeps reading `paths.agents`. Why: coherence with D3 (the user's D33 for OpenCode).
- D15 (2026-12-21, analyst): install writes no `AGENTS.md`/`GEMINI.md` or rules file: the orchestration for an agent without `CLAUDE.md` travels in the server's MCP `instructions` (agentes-mcp D23). Why: not requested, and D23 already covers it; a rules file would be a second copy to keep in sync.
- D16 (2026-12-21, analyst): output and order as today for every agent: one line per file, `escrito <archivo>` or `sin cambios <archivo>`, the MCP config file last; a second run writes nothing; nothing is written if any file fails to render or check (D2). Why: install's current rule.
- D17 (2026-12-21, analyst): docs in the same commit (CLAUDE.md): the `install` entry in `docs/commands.md`, its row in `README.md` and `README.es.md` (its purpose now names the agent), `docs/orchestration.md` (it says the agents are installed in `.claude/agents/`). Why: CLAUDE.md's docs rule.

## Artifacts

### Traceability (@s ↔ test)

## core
Allowed edits:

## acceptance
Allowed edits:

## ui
Allowed edits:

## Log

- L1 (2026-12-21): install --agent opencode|antigravity: que OpenCode y Antigravity tengan el mismo acceso al pipeline que Claude (servidor MCP, agentes de rol, gate al cerrar), segunda feature acordada en D27 de agentes-mcp (D9, D24, D33, D34). Pedido del usuario: «dale con la segunda feature»
