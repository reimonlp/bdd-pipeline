# BDD Audit Checkpoints (Quality Matrix)

## C1 — Harness and Environment
- [ ] bdd-pipeline.config.json present and valid.
- [ ] docs/spec.md and docs/pipeline/pendientes.txt present.
- [ ] bdd-pipeline doctor exits 0.

## C2 — State Coherence
- [ ] A single active feature in tmp/paquete-actual.
- [ ] The package exists and holds no leftovers from earlier sessions.

## C3 — Specification and Gherkin Contract
- [ ] The user's original request verbatim in ## Log (L1).
- [ ] Domain rules quoted verbatim in ## Specs (S1..Sn).
- [ ] Gherkin scenarios (.feature) listed in ## Artifacts.

## C4 — Scenario Traceability (@s ↔ test)
- [ ] Each S# / @s# scenario mapped to its test file/function in ### Traceability.

## C5 — Surface Discipline (Allowed edits)
- [ ] Each implementation role stays within the limits of its Allowed edits section.

## C6 — Deterministic Verification
- [ ] Green gates verified by bdd-pipeline gate <role>.

## C7 — Mutation Testing
- [ ] Mutants measured and killed; the tests really bite.
