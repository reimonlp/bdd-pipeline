# init-trailer

## Specs

## Decisions

- D1 (2026-12-09, analyst): `init` writes `gate.trailer` so that its parsed value is the regex `^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$` (the dot escaped once, matching a literal `.`), the same value this repo's own `bdd-pipeline.config.json` already carries. Why: it is the regex that accepts exactly the two `Firma:` forms `next` prints (Claude and Gemini) and nothing else; the doubled escape is the bug.
- D2 (2026-12-09, analyst): the rule to specify is the observable contract, not the literal: in a project freshly initialized with `init`, a role's commit that carries the `Firma:` line `next` printed for it (any model in `models.default`, `models.escalated` or `agents.roles`, Claude or Gemini) passes the gate's trailer check, and a commit without it is still rejected with the current message. Why: the bug is a disagreement between what `next` asks for and what the gate accepts; specifying the contract catches any future recurrence, not only this escape.
- D3 (2026-12-09, analyst): everything else in `init` stays as it is (`--force`, presets, the other config keys, the README row for `gate.trailer`). Why: the request is the trailer bug; nothing else is reported broken.

## Artifacts

### Traceability (@s ↔ test)

## core
Allowed edits:

## acceptance
Allowed edits:

## ui
Allowed edits:

## Log

- L1 (2026-12-09): «dale, arrancá con el bug del trailer en init»
