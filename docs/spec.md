# Project Specification

## Summary

## Domain Rules

### `init`: the `gate.trailer` it writes

`init` writes `gate.trailer` so that the regex the gate uses accepts exactly the `Firma:` lines `next` prints.

| Aspect | Rule |
|---|---|
| Parsed value | `^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>\|Google Gemini .+ <noreply@google\.com>)$`. The dot before `com` is escaped once, so it matches a literal `.` only. |
| In the file (JSON) | The backslash is itself escaped: the file text reads `<noreply@anthropic\\.com>` and `<noreply@google\\.com>`. Four backslashes in the file (`\\\\.`) are the bug. |
| Contract | In a project freshly initialized with `init`, a role's commit that carries the `Firma:` line `next` printed for it passes the gate's trailer check. This holds for every model in `models.default`, `models.escalated` and `agents.roles`, Claude or Gemini. |
| Without the trailer | A commit that lacks the line is still rejected, with the same message the gate prints today. The gate does not detect the broken trailer and does not point to `doctor`. |

Example: `next` prints `Firma: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` for the role. A commit whose message ends with that line passes in a project initialized with `init`. A commit with no `Co-Authored-By:` line is rejected.

Everything else `init` does is unchanged: `--force`, the presets, the other config keys and the README row for `gate.trailer`.

### `doctor`: repair of the broken trailer

Projects initialized before the fix carry a broken `gate.trailer`. `doctor` repairs it by itself.

| Aspect | Rule |
|---|---|
| Broken trailer | Exactly the value the buggy `init` wrote: `gate.trailer` whose parsed value is `^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>\|Google Gemini .+ <noreply@google\\.com>)$` (doubled escape). |
| Not broken | Any other value is left untouched: the fixed value, empty `""`, a custom regex such as `^By [\w-]+\.$`, or an edited copy of the broken one. `doctor` cannot tell a deliberate custom regex from a wrong one. |
| Repair | `doctor` replaces the broken value with the value `init` writes (see above) and changes nothing else in the file: every other key, the key order and the formatting stay byte-identical. |
| File | The config `doctor` already loads (same lookup as every command: `BDD_PIPELINE_CONFIG`, then the current directory and its parents). It does not touch other copies (for example the one inside the pipeline worktree) and it does not commit. |
| When | Only when the config loads. An invalid or missing config keeps today's behavior: exit 1 before any check, no repair. |
| Idempotence | A second `doctor` run after the repair finds nothing broken, writes nothing and prints no repair line. |

Output:

| Case | Output | Exit code |
|---|---|---|
| Repaired | One warning line (`!`): `gate.trailer roto en <file>: lo corregí`, with the detail line `Commiteá el archivo para que el cambio quede en el repo.` | 0 unless something else fails |
| Trailer not broken | No new line: the output is the same as before this rule. | unchanged |
| Broken and the file cannot be written | One error line (`✗`): `gate.trailer roto en <file>: no pude corregirlo`. The file stays as it was. | 1 |

`<file>` is the path of the config file, as `doctor` already names it in its other messages.

The README `doctor` row says that `doctor` also repairs that trailer.
