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

- Gherkin: `features/init-trailer.feature` (S1, S2, S3, S4, S5), `features/doctor-trailer-repair.feature` (S6, S7, S8, S9, S10, S11, S12, S13, S14)
- Scenarios by S#:
  - init-trailer 1: S1, S2. init-trailer 2, 3: S1, S5 (presets, `--force`). init-trailer 4: S5 (`init` without `--force` still refuses). init-trailer 5: S3 (Examples: the Firma lines for the Opus, Sonnet and Gemini models). init-trailer 6, 7: S1 (the dot only matches a literal `.`). init-trailer 8: S4. init-trailer 9: S4, D11 (the gate does not detect the broken trailer).
  - doctor-trailer-repair 1: S6, S8, S12. 2: S8 (hand formatting stays byte-identical). 3, 4: S9 (lookup: parent directory, `BDD_PIPELINE_CONFIG`). 5: S9 (the worktree's copy is not touched). 6: S9 (no commit). 7: S13. 8: S11. 9, 10, 11, 12: S7, S12 (fixed, empty, custom, edited copy). 13: S10 (invalid config). 14: S10 (missing config).
- No scenario for README text: S14 and the README part of S5 are checked by reading `README.md`, which core updates in the same commit (CLAUDE.md).
- Mutation: only init-trailer 2 and 5 have Examples. The other scenarios carry their regex literals in the step text (a regex with `|` cannot be an Examples cell) or are negative cases whose dithered values would survive.

### Traceability (@s ↔ test)

- S1: `features/init-trailer.feature` init-trailer 1, 2, 3, 6, 7; `tests/init.test.ts`
- S2: `features/init-trailer.feature` init-trailer 1; `tests/init.test.ts`
- S3: `features/init-trailer.feature` init-trailer 5; `tests/init.test.ts`
- S4: `features/init-trailer.feature` init-trailer 8, 9; `tests/init.test.ts`
- S5: `features/init-trailer.feature` init-trailer 2, 3, 4; `tests/init.test.ts`, `tests/hardening/init.test.ts`
- S6: `features/doctor-trailer-repair.feature` doctor-trailer-repair 1; `tests/doctor.test.ts`
- S7: `features/doctor-trailer-repair.feature` doctor-trailer-repair 9, 10, 11, 12; `tests/doctor.test.ts`
- S8: `features/doctor-trailer-repair.feature` doctor-trailer-repair 1, 2; `tests/doctor.test.ts`
- S9: `features/doctor-trailer-repair.feature` doctor-trailer-repair 3, 4, 5, 6; `tests/doctor.test.ts`
- S10: `features/doctor-trailer-repair.feature` doctor-trailer-repair 13, 14; `tests/doctor.test.ts`, `tests/hardening/doctor.test.ts`
- S11: `features/doctor-trailer-repair.feature` doctor-trailer-repair 8; `tests/doctor.test.ts`
- S12: `features/doctor-trailer-repair.feature` doctor-trailer-repair 1, 9, 10, 11, 12; `tests/doctor.test.ts`
- S13: `features/doctor-trailer-repair.feature` doctor-trailer-repair 7; `tests/doctor.test.ts`
- S14: no scenario; `README.md` doctor section, written by core in the same commit (see Artifacts)

## core
**Allowed edits**: `src/init.ts`, `src/doctor.ts`, `tests/init.test.ts`, `tests/doctor.test.ts`, `README.md`

**Visible behavior**:
- `init` writes `gate.trailer` with the parsed value of S1 (file text `\\.`, two backslashes, S2), in every preset and with `--force`.
- `doctor`, once the config loads (after `Configuración: OK`), checks the loaded file's `gate.trailer`: when its parsed value is exactly the broken one (S6), it rewrites only that value in the file text and adds an `aviso` item `gate.trailer roto en <file>: lo corregí` with the detail `Commiteá el archivo para que el cambio quede en el repo.`; when the write fails, an `error` item `gate.trailer roto en <file>: no pude corregirlo` and the file stays as it was. `<file>` is `archivoConfig`, the same path `Configuración: OK (…)` prints.
- Any other trailer value: no item, no write.

**Rules**:
- Byte-identical outside the value (S8): edit the file text, do not re-serialize the parsed config (doctor-trailer-repair 2 uses two-space indentation and one-line arrays).
- One source for the fixed value: `doctor` writes the same value `init` writes.
- Do not touch `src/gate.ts` (S4, D11) nor `src/next.ts`.
- README (CLAUDE.md): the `doctor` row says it also repairs the broken `gate.trailer` (S14); the `gate.trailer` row stays as it is (S5).

## acceptance
**Allowed edits**: `acceptance/steps/`, `acceptance/equivalence.ts`

**Features to connect**: `features/init-trailer.feature`, `features/doctor-trailer-repair.feature`

**New steps** (every step form is new: these are the repo's first features; quoted values are captures, `<x>` comes from Examples):
- Conventions: `{dir}` in an expected output line is the absolute path of the scenario's project directory (`world.dir`, as the CLI sees its cwd). "The output" is stdout and stderr of the last run.
- `Given an empty git repository with an empty .gitignore`: `git init` in `world.dir` plus an empty `.gitignore` (so `init` adds `tmp/` and the gate's lock does not dirty the tree).
- `Given a project freshly initialized with bdd-pipeline init`: runs `init` with no options in the scenario's repository; it must exit 0.
- `Given a pipeline project that doctor finds healthy`: a git repo on its integration branch with the pipeline worktree linked on its worktree branch, `docs/spec.md`, the pending file, no tools, and `bdd-pipeline.config.json` at the root written as `init` writes it (tab indentation); `doctor` exits 0 on it.
- `Given the file "<path>" contains "<text>"`: writes the text verbatim.
- `Given the gate.trailer of "<path>" is set to parse to "<regex>"`: replaces only the `gate.trailer` value in the file text with the JSON encoding of the regex (each `\` in the step text is written to the file as `\\`), keeping the rest of the text.
- `Given everything is committed with the message "<msg>"`: `git add -A` and a commit whose message is exactly that.
- `Given everything is committed with the message "<msg>" and the trailer line "<line>"`: same, the message ends with a blank line and the trailer line.
- `Given "<path>" is written by hand with two-space indentation and every array on a single line`: rewrites the config (same content) in that formatting, which `JSON.stringify` would not reproduce.
- `Given "<to>" is a copy of "<from>"`, `Given the pipeline worktree has its own copy of "<path>"`: copies the file (creating directories).
- `Given "<path>" has no "<section>" section`: removes that top-level key from the file text, leaving the rest.
- `Given "<path>" is deleted`. `Given "<path>" cannot be written`: read-only file (and directory, if needed for the write to fail).
- `Given "bdd-pipeline doctor" has already run once`: runs it before the When.
- `When I run "<command>"`, `When I run "<command>" with the options "<options>"` (options split on spaces), `When I run "<command>" from the subdirectory "<dir>"` (created if missing), `When I run "<command>" with BDD_PIPELINE_CONFIG set to "<path>"` (relative to `world.dir`): `<command>` starts with `bdd-pipeline `, run through `runCli`. Before each When, snapshot the files the Then steps compare and the HEAD commit.
- `Then the command exits with code <n>`.
- `Then the output has the line "<line>"`, `Then the next output line is "<line>"` (the line right after the previous match, indentation included), `Then the output does not contain "<text>"`.
- `Then the gate.trailer of "<path>" parses to "<regex>"`: `JSON.parse` of the file, `gate.trailer` equals the step's text.
- `Then the text of "<path>" contains "<text>"`.
- `Then the gate does not reject the commit for its trailer`: the output has no `GATE core: FALLA — ` line (the commit checks passed); a failing step afterwards (`GATE core: FALLA en …`) is expected in a project with no tests.
- `Then the command left "<path>" unchanged`, `Then the command left the pipeline worktree's "<path>" unchanged`: byte-identical to the snapshot before the When.
- `Then the command changed only the gate.trailer value in "<path>"`: the text before the When, with only the `gate.trailer` value replaced by the new one, equals the text after.
- `Then the command made no commit`: HEAD is the same as before the When. `Then git shows "<path>" as modified`: `git status --porcelain` lists it as modified.

**Reuses**: `runCli` and `createWorld` of `acceptance/steps/world.ts` (`runCli` needs a cwd and an extra env for the subdirectory and `BDD_PIPELINE_CONFIG` steps).

## Log

- L1 (2026-12-09): «dale, arrancá con el bug del trailer en init»
