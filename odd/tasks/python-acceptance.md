# python-acceptance
Objective: the `python` preset works end to end (generate, acceptance-mutate, mutate), so a Python project can use the pipeline. Branch: `feat/python-acceptance`. Delivery: one branch, push and merge are the user's call. Runner: `npm test` and `npm run check`.

## Specs
- S1 `generate` with a `.py` `generatedSuffix` writes pytest entrypoints and a Python runtime instead of TypeScript. Today pytest fails with `SyntaxError: invalid syntax` on `// Generado por acceptance/generator.ts. No editar.` Same semantics as the TypeScript runtime: Background, Examples, one matching handler per step, `ACCEPTANCE_IR`.
- S2 `acceptance-mutate` works with a Python equivalence module, and only an actual test failure counts as a killed mutant (pytest exit 1); other exits are infrastructure errors.
- S3 The preset's `runCommand` runs only the feature's test file: `pytest tests/acceptance <file>` runs every feature against one feature's mutated IR, so every mutant looks killed.
- S4 `mutate` reads Python: strings, docstrings and comments are not code; `and`/`or`/`not`, `True`/`False` and `return None` are mutated; annotations and star arguments are not. A stale `.pyc` never hides a mutant.
- S5 The TypeScript output and behavior do not change.

## Tasks
- [x] T1 S1,S3,S5 generate and preset (inline)
- [x] T2 S2 acceptance-mutate (inline)
- [x] T3 S4 mutate (inline)
- [x] T4 check on the meal-planner project in a scratch clone (inline)

## Log
- L1 (2026-12-16, user): «quiero utilizar bdd» in meal-planner, then «2», the option «El pipeline completo, arreglando antes `bdd-pipeline`. Habría que agregarle soporte real para Python».
- L2: the Engram mirror is pending: the session runs in meal-planner, where Engram is disabled.
- L3 (2026-12-16): T1-T4 done. RED 28 of 58 (python + init tests); GREEN npm test 553, tsc clean, acceptance 56. The pyc test fails without its fix (1 of 2 mutants killed).
- L4: on a scratch clone of meal-planner: 2 scenarios pass, acceptance-mutate killed 6 of 6, all 85 mutants of planner.py compile, mutate killed 59 of 85 (real gaps in that project's tests).
- L5: Risk: item 3 (generate, acceptance-mutate and mutate are shared with the TypeScript projects). No independent verifier ran. Pending, the user's call: merge to main, push and promote stable.
- L6: found, not changed: the flutter preset has both defects too (`generate` writes TypeScript into `.dart`, and `runCommand` names the directory).
