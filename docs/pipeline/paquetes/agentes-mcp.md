# agentes-mcp

## Specs

## Decisions

- D1 (2026-12-20, usuario): «que lea y actúe, dale con tu diseño, usa bdd» — the agent both reads the pipeline's information and acts on it. Context the design starts from: today only Claude Code is integrated (`install` renders `.claude/agents/` and wires the `SubagentStop` hook in `.claude/settings.json`, `src/install.ts`); OpenCode and Antigravity get neither the role agents nor the gate at stop; the pipeline's information comes out as Spanish text from `status`, `eta`, `next`, `follow`, or loose files in `tmp/` (`tiempos.jsonl`, `gate-rojo-<rol>`, `progreso.log`, `paquete-actual`).
- D2 (2026-12-20, usuario, diseño aprobado): «Un comando nuevo `bdd-pipeline mcp`: servidor MCP por stdio (JSON-RPC escrito a mano, sin dependencias nuevas), que lo arranca el agente desde su config; el usuario no tipea nada.»
- D3 (2026-12-20, usuario, diseño aprobado): «Recursos de lectura: estado de la cadena, paquete y spec de la feature activa, último resultado de cada gate con el paso que falló, ETAs, progreso en vivo, traspasos.»
- D4 (2026-12-20, usuario, diseño aprobado): «Tools de acción: `next`, `gate`, `skip`, `reopen`; `abort` fuera o con confirmación.»
- D5 (2026-12-20, usuario, diseño aprobado): «Base estructurada: `status`/`eta`/`next` devuelven datos y el texto de la CLI se arma encima, para que CLI y MCP no diverjan.»
- D6 (2026-12-20, usuario, diseño aprobado): «`install --agent claude|opencode|antigravity`: escribe la config MCP, los agentes de rol y el hook/plugin que hace cumplir el gate en el formato de cada uno.»
- D7 (2026-12-20, usuario, diseño aprobado): «Limitación conocida: MCP no obliga al agente a llamar al gate; la imposición sigue siendo por hook/plugin de cada agente.»
- D8 (2026-12-20, analyst): `install` without `--agent` is `install --agent claude`, and for Claude it now also writes the MCP server entry in the project's `.mcp.json` besides the agents and the hook. Why: existing projects and docs keep working; D6 makes the MCP config part of what install writes for every agent.
- D9 (2026-12-20, analyst): `--agent` takes one agent per run; installing one agent writes only that agent's files and never removes or edits another agent's. An unknown value exits 1 with the usage, which lists the three agents. Why: a project may use more than one agent; the three named in the request are the supported set, others can come later.
- D10 (2026-12-20, analyst): every config file install shares with the user (`.mcp.json`, `.claude/settings.json`, OpenCode's config) gets only our entry added or replaced, keeping every other key; a file that is not valid JSON is not touched and install exits 1 with today's message (`… no es JSON válido, no lo toco: …`); everything is rendered and checked before the first write. Why: it is install's current rule for `.claude/settings.json`.
- D11 (2026-12-20, analyst): the MCP server keeps no state of its own: every read is computed when it is called, from the same files and git state the CLI reads, so the CLI and the MCP can be used at the same time and agree. Why: D5.
- D12 (2026-12-20, analyst): every read of D3 is offered as a read-only tool as well as a resource, with the same content. Why: a tool is the only primitive the three agents let the model call on its own; in some clients a resource is reachable only when the user mentions it, which would defeat «acceso total».
- D13 (2026-12-20, analyst): each tool returns the structured data (JSON, keys in Spanish like the code's identifiers) and, as text, exactly what the CLI prints for the same command. Why: D5 (one base, the CLI's text built on it) and CLAUDE.md (identifiers in Spanish).
- D14 (2026-12-20, analyst): the action tools keep the CLI command names (`next`, `gate`, `skip`, `reopen`) and take the CLI's arguments and options as parameters (`rol`; `opus`, `especificacion`, `autoSkip` for `next`); they do exactly what the command does, with the same effects on git and `tmp/`. Why: D5, no divergence between CLI and MCP.
- D15 (2026-12-20, analyst): a gate (or `skip`) that does not let the role through is a normal result (`ok: false`, the failing step and the CLI's message), not a protocol error; a protocol error is only an invalid call (unknown role, no config found, a role outside the chain), with the CLI's Spanish message. A gate refused by the lock (the CLI's exit 3) is a normal result that says so, with the CLI's message. Why: a red gate is information the agent acts on, as with the CLI's exit 1.
- D16 (2026-12-20, analyst): the `gate` tool runs the role's gate where the role works (the shared worktree for implementation roles, the main checkout for specification roles, `<worktree>-<rol>` for a pending role of a `roles.parallel` group), not in the server's directory. Why: the agent starts the server in the project root, where the CLI's «current directory» would judge implementation roles on the wrong checkout; the hook already runs the gate where the role works.
- D17 (2026-12-20, analyst): the reads resolve the feature as the CLI does: the chain state reports what `status` reports; the package read follows `next` (the worktree's `<tmp>/paquete-actual`, else the main checkout's), with a parameter for the main checkout's feature, like `next --especificacion`. Why: D5 and D11; two features can be active at once (one implemented, one specified).
- D18 (2026-12-20, analyst): the spec read returns the `paths.spec` file, whole or the section under a heading given as parameter; the package read returns the package file, whose `## Specs` already quotes each item with its section. Why: «spec de la feature activa» (D3) is the project spec's sections the package cites; the package names them and the agent picks.
- D19 (2026-12-20, analyst): the gate-result read gives, per role of the active chain, what the gate records today in the checkout where the role works: green on commit X (`gate-verde-<rol>`), red on commit X with the failing step and its message (`gate-rojo-<rol>`), or no result for the current commit. Failures the gate does not record today (before the steps, out of time, busy port) show as no result. Why: this feature exposes the record, it does not change what the gate records (the gate rule keeps those failures unrecorded so they run again).
- D20 (2026-12-20, analyst): the ETA read gives `eta`'s data (same `rol` and `ultimas` parameters, same runs) plus the per-role and chain ETAs and the waits for the user that `status` shows. Why: D3 «ETAs», D5.
- D21 (2026-12-20, analyst): the live-progress read returns the lines of the role's `progreso.log` (the one `follow` reads) from a cursor the caller passes, plus the next cursor; it does not wait. `follow` stays the CLI's streaming command for a Monitor. Why: an MCP call returns once, so «en vivo» is polling with a cursor; it gives the same lines without a second streaming behavior to keep in sync.
- D22 (2026-12-20, analyst): «traspasos» (D3) are the handoff commit messages `next` already includes for the next role (`roles.handoff`); they are part of `next`'s data and of the chain-state read. Why: it is the handoff information the pipeline already produces.
- D23 (2026-12-20, analyst): the server's MCP `instructions` explain, in Spanish and briefly, how to drive the chain with its tools (the cycle of `docs/orchestration.md`), so an agent without the project's `CLAUDE.md` knows the order. Why: OpenCode and Antigravity do not read `CLAUDE.md`, and the instructions travel with the server to every client.
- D24 (2026-12-20, analyst): in every agent with a stop event, the gate wiring has the same contract as Claude's `SubagentStop` hook: it runs the role's gate when the role stops, returns the failure to the role, honours `hook.maxBlocks`, skips the gate on a fresh `STATUS: QUESTION`/`BLOCKED` report, and appends the stop to `<tmp>/tiempos.jsonl` with its working interval (and the gate data for `eta`'s split). Why: D6 («hace cumplir el gate») and the ETAs of D3 depend on those records; a weaker contract per agent would make the chain behave differently depending on who runs it.
- D25 (2026-12-20, analyst): `doctor` is unchanged by this feature (it keeps checking Claude Code's hook and warns as today). Why: not requested; checking the other agents' wiring goes to `docs/pipeline/pendientes.txt` if the user wants it.
- D26 (2026-12-20, analyst): docs change in the same commit (CLAUDE.md): a `mcp` entry in `docs/commands.md` and its row in `README.md` and `README.es.md`; the `install` entry with `--agent` and what it writes per agent; `docs/config.md` for any new key; `docs/self-hosting.md` for wiring the MCP from the stable copy. Why: CLAUDE.md's docs rule.

## Artifacts

### Traceability (@s ↔ test)

## core
Allowed edits:

## acceptance
Allowed edits:

## ui
Allowed edits:

## Log

- L1 (2026-12-20): «quisiera buscar mejorar la integracion con agentes, tipo claude antigravity u opencode por ej, quisiera q los mismos tuvieran acceso total a la informacion del pipeline y de ser posible sin usar cli» Then: «que lea y actúe, dale con tu diseño, usa bdd»
