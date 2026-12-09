# pending-fixes
Objective: close the pending items left by the cv viewer-stale-image run. Branch: `feat/pending-fixes` here; `master` in /home/reimon/.t3/projects/cv. Delivery: ask-on-risk, forecast ~360 authored lines. Runner: `npm test` (vitest + bb) and `npm run check` (tsc) here; `npm test` and `bdd-pipeline mutate` in cv.

## Specs
- S1 (bdd-pipeline) `next` reads the package before core merges it. Run from the worktree, `next` failed with `ENOENT: no such file or directory, open '/home/reimon/.t3/projects/cv-worktrees/pipeline/docs/pipeline/paquetes/viewer-stale-image.md'`. Cause: a relative `paths.mainCheckout` (`"."`) resolves against the config file that was found, and from a linked worktree that is the worktree's own copy. Fix: relative `paths.mainCheckout` and `paths.worktree` resolve against the same directory of the main checkout when the config sits in a linked git worktree. Outside git, and in the main checkout, behavior is unchanged.
- S2 (bdd-pipeline) The gate's generate dirties `acceptance/generated` for other roles. core's gate regenerated the feature's new scenarios, and the hook's clean-tree check failed. Fix: the gate restores `acceptance.generatedDir` after its steps, both tracked and new files, as it already does for `gate.manifests`, because the gate only measures.
- S3 (bdd-pipeline) The gherkin-writer gate should reject placeholders with spaces. The runtime only resolves `<[A-Za-z0-9_]+>`, so an Examples column such as `first file` blocked acceptance. Fix: `gherkinComplete` fails when a listed feature has an Examples column whose name the runtime cannot resolve as a placeholder, and names the feature and the column.
- S4 (cv) The `hardening` vitest project is not in `test:ci`, nor in `npm test`. Fix: both run it.
- S5 (cv) 48 surviving mutants in `src/ui/viewer.mjs` (zoom, pan and gestures; code older than the feature). Fix: kill them with tests in `tests/hardening/`. Mutants that cannot be observed get an equivalence justification.

## Tasks
- T1 S1 inline — done: RED next from a linked worktree ENOENT on the worktree path; GREEN 43/43 next+config; differential next/status in cv main and worktree same; 66a9d3a
- T2 S2 inline — done: RED 2 tests (tree dirty: M tracked, ?? new); GREEN 88/88 gate+hook; 11cf16b
- T3 S3 inline — done: RED 2 (es/en) gate exit 0 with «first file»; GREEN 81/81; differential audit of the 3 cv packages same; no cv feature header fails; eb1bf6f
- T4 S4 inline, cv — done: test:ci 84 → 84 + 17 hardening; npm test 306 acceptance+hardening, check:cv OK; cv 7c6cff7
- T5 S5 inline, cv — done: RED baseline 73 survivors with hardening alone; GREEN 6 left: 53/55 killed by acceptance (hardener run 9710d03, same code), 58 equivalent (once), 182 ×2 equivalent (two fingers down ⇒ gesture.moved true, first lift ends at the same return); hardening 40/40, acceptance+hardening 329; cv 1030f47

## Log
- L1 (2026-12-09, user): «atendamos los pendientes» (answer to the deploy report listing the 48 mutants and the bdd-pipeline items).
- L2 (2026-12-09): causes confirmed.
  - S1 is `rutaDelProyecto` (src/config.ts:182) with cv `paths.mainCheckout: "."`.
  - S2: generate on a clean HEAD changes nothing. It only dirties the tree when a `.feature` changed without its IR, as gherkin-writer leaves it.
  - S3: `PLACEHOLDER` lives in src/acceptance/dispatch.ts:10.
  - Risk: item 3 for S1, because it changes how a documented config path resolves; README updated with it.
- L3 (2026-12-09): T1-T5 done. bdd-pipeline npm test 285 + bb, tsc clean. cv test:ci 84 + 40 hardening. Pending: one independent verifier for T1 (Risk: item 3, a shared config helper changes how a relative path resolves from a linked worktree). Nothing is merged or pushed.
- L4 (2026-12-09): An independent verifier checked S1-S5 against main (b6be7c0). It found 1 blocker and 5 advisories:
  - B1: from a worktree, doctor checked relative tools paths in the main checkout.
  - A1: a linked worktree used as the project lost its own "." (an output change, so treated as a blocker).
  - A4: an Examples header that follows a description line was not checked.
  - A2, A3, A5 and A6 are recorded and need no change.
  The correction b124cc3 adds `rutaDeCheckout`, which resolves only mainCheckout and worktree, and only from the configured worktree. It is covered by 3 config tests and the description-line case. The recheck found B1, A1 and A4 fixed and S1 still fixed. npm test 288 + bb passes and tsc is clean on b124cc3. Not merged or pushed.
