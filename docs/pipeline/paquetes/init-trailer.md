# init-trailer

## Specs

- **S1** (`### init: the gate.trailer it writes`, D1): «| Parsed value | `^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>\|Google Gemini .+ <noreply@google\.com>)$`. The dot before `com` is escaped once, so it matches a literal `.` only. |»
- **S2** (same section, D1): «| In the file (JSON) | The backslash is itself escaped: the file text reads `<noreply@anthropic\\.com>` and `<noreply@google\\.com>`. Four backslashes in the file (`\\\\.`) are the bug. |»
- **S3** (same section, D2): «| Contract | In a project freshly initialized with `init`, a role's commit that carries the `Firma:` line `next` printed for it passes the gate's trailer check. This holds for every model in `models.default`, `models.escalated` and `agents.roles`, Claude or Gemini. |»
- **S4** (same section, D2, D11): «| Without the trailer | A commit that lacks the line is still rejected, with the same message the gate prints today. The gate does not detect the broken trailer and does not point to `doctor`. |»
- **S5** (same section, D3): «Everything else `init` does is unchanged: `--force`, the presets, the other config keys and the README row for `gate.trailer`.»
- **S6** (`### doctor: repair of the broken trailer`, D4, D5): «| Broken trailer | Exactly the value the buggy `init` wrote: `gate.trailer` whose parsed value is `^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>\|Google Gemini .+ <noreply@google\\.com>)$` (doubled escape). |»
- **S7** (same section, D5): «| Not broken | Any other value is left untouched: the fixed value, empty `""`, a custom regex such as `^By [\w-]+\.$`, or an edited copy of the broken one. `doctor` cannot tell a deliberate custom regex from a wrong one. |»
- **S8** (same section, D6): «| Repair | `doctor` replaces the broken value with the value `init` writes (see above) and changes nothing else in the file: every other key, the key order and the formatting stay byte-identical. |»
- **S9** (same section, D7): «| File | The config `doctor` already loads (same lookup as every command: `BDD_PIPELINE_CONFIG`, then the current directory and its parents). It does not touch other copies (for example the one inside the pipeline worktree) and it does not commit. |»
- **S10** (same section, D10): «| When | Only when the config loads. An invalid or missing config keeps today's behavior: exit 1 before any check, no repair. |»
- **S11** (same section, D10): «| Idempotence | A second `doctor` run after the repair finds nothing broken, writes nothing and prints no repair line. |»
- **S12** (same section, D8): «| Repaired | One warning line (`!`): `gate.trailer roto en <file>: lo corregí`, with the detail line `Commiteá el archivo para que el cambio quede en el repo.` | 0 unless something else fails |» and «| Trailer not broken | No new line: the output is the same as before this rule. | unchanged |»
- **S13** (same section, D9): «| Broken and the file cannot be written | One error line (`✗`): `gate.trailer roto en <file>: no pude corregirlo`. The file stays as it was. | 1 |»
- **S14** (same section, D11): «The README `doctor` row says that `doctor` also repairs that trailer.»

## Decisions

- D1 (2026-12-09, analyst): `init` writes `gate.trailer` so that its parsed value is the regex `^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$` (the dot escaped once, matching a literal `.`), the same value this repo's own `bdd-pipeline.config.json` already carries. Why: it is the regex that accepts exactly the two `Firma:` forms `next` prints (Claude and Gemini) and nothing else; the doubled escape is the bug.
- D2 (2026-12-09, analyst): the rule to specify is the observable contract, not the literal: in a project freshly initialized with `init`, a role's commit that carries the `Firma:` line `next` printed for it (any model in `models.default`, `models.escalated` or `agents.roles`, Claude or Gemini) passes the gate's trailer check, and a commit without it is still rejected with the current message. Why: the bug is a disagreement between what `next` asks for and what the gate accepts; specifying the contract catches any future recurrence, not only this escape.
- D3 (2026-12-09, analyst): everything else in `init` stays as it is (`--force`, presets, the other config keys, the README row for `gate.trailer`). Why: the request is the trailer bug; nothing else is reported broken.
- D4 (2026-12-09, usuario): «doctor lo reescribe solo» — answer to the analyst's P1 (projects already initialized with the broken trailer), option (d): «La herramienta reescribe sola el trailer roto en el archivo cuando corre `doctor`.»
- D5 (2026-12-09, analyst): «broken trailer» means exactly the value the buggy `init` wrote: `gate.trailer` whose parsed value is `^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$` (doubled escape). Any other value (D1's, empty `""`, a custom regex like `^By [\w-]+\.$`, or an edited copy of the broken one) is left untouched. Why: it is the only value the bug produced; any other value was written by the user, and `doctor` cannot tell a deliberate custom regex from a wrong one.
- D6 (2026-12-09, analyst): `doctor` replaces the broken value with D1's value and changes nothing else in the file: every other key, the key order and the formatting stay byte-identical. Why: the user asked that it rewrite «solo el trailer roto».
- D7 (2026-12-09, analyst): the file `doctor` rewrites is the config it already loads (the same lookup as every command: `BDD_PIPELINE_CONFIG`, then the current directory and its parents). It does not touch other copies (e.g. the one inside the pipeline worktree) and it does not commit. Why: `init` doesn't commit what it writes either; the SubagentStop hook runs the gate with the main checkout's config, so fixing the loaded copy is enough, and the user commits it like any other config change.
- D8 (2026-12-09, analyst): when it rewrites, `doctor` prints one warning line (`!`) naming the file and saying it fixed `gate.trailer`, with a detail line telling the user to commit the file; it is a non-blocking warning (exit 0 unless something else fails). When the trailer is not broken, `doctor` prints no new line. Why: the file changed under the user's feet and must be committed, which is what `doctor`'s warnings with detail are for (like the SubagentStop hook one); healthy projects keep their current output.
- D9 (2026-12-09, analyst): if the broken trailer cannot be rewritten (the file cannot be written), `doctor` prints an error line (`✗`) naming the file and exits 1, and the file stays as it was. Why: with that trailer every role's gate fails, so the environment is not ready, which is what a `doctor` error means.
- D10 (2026-12-09, analyst): the repair runs only when the config loads; an invalid or missing config keeps today's behavior (exit 1 before any check). A second `doctor` run after the repair finds nothing broken and writes nothing. Why: it follows from `doctor`'s current flow and from D5.
- D11 (2026-12-09, analyst): the gate does not detect the broken trailer or point to `doctor`; a commit that fails the trailer check keeps the current message (D2). The README's `doctor` row is updated to say it also repairs that trailer. Why: the request is `init`'s bug plus D4's repair; the README rule comes from `CLAUDE.md`.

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
