# mutation-stamp: sha256=2bbc83bbb298212887e9a3d750894f5c38298d1209f42a00fa6357357509c80c
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-14T11:29:39.423309984Z","feature_name":"eta-desglose-registro","feature_path":"features/eta-desglose-registro.feature","background_hash":"524caf83466ffd0ccdb990b1373e728f84c30305cf2e3b3c69ff924d3e0fc607","implementation_hash":"sha256:54a99c6cbaba820530902ff58cb478a551ce50735dda223988f96003131b47c5","scenarios":[]}
# acceptance-mutation-manifest-end

Feature: eta-desglose-registro
  What the gate and the hook leave recorded while a role works, seen through
  the split eta shows for that role's run: which gate executions count in
  «N corridas» and «M fallidas», and which steps ran.
  Every gate run here lasts a few seconds, so the gate part shows 0 min and
  the model part takes the whole 30 min the role worked.
  «the gate steps line» is the «  pasos del gate, media por corrida: …» line
  of the role; its steps all show 0 min here, so their order is not checked.

  Background:
    Given a pipeline project that doctor finds healthy
    And the current package lets core edit "src/, docs/"
    And every role's gate runs the steps "tests" and "crap", which pass
    And core has been working on the package for 30 min

  # eta-desglose-registro 1
  Scenario: eta-desglose-registro 1
    Given the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core stops and the hook sends the gate failure back
    And the gate step "tests" passes again
    And core commits a change to "src/b.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"
    And the gate steps line names exactly the steps "crap, tests"

  # eta-desglose-registro 2
  Scenario: eta-desglose-registro 2
    Given the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core stops and the hook sends the gate failure back
    And the gate step "tests" passes again
    And core commits a change to "src/b.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"

  # eta-desglose-registro 3
  Scenario: eta-desglose-registro 3
    Given the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 1
    And core stops and the hook sends the gate failure back
    And the gate step "tests" passes again
    And core commits a change to "src/b.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"

  # eta-desglose-registro 4
  Scenario: eta-desglose-registro 4
    Given every role's gate steps only run when "src/" changes
    And core commits a change to "docs/notas.md" without the Co-Authored-By trailer
    And core stops and the hook sends the gate failure back
    And core commits a change to "docs/notas.md"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"
    And the next output line is "  desglose medio: gate 0 min, modelo 30 min (0% gate) en 1 corridas"
    And the output does not contain "pasos del gate"

  # eta-desglose-registro 5
  Scenario: eta-desglose-registro 5
    Given core leaves an uncommitted change to "src/a.ts"
    And core stops and the hook sends the gate failure back
    And core stops and the hook sends the gate failure back
    And core commits a change to "src/a.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (3 corridas, 2 fallidas), modelo 30 min"

  # eta-desglose-registro 6
  Scenario: eta-desglose-registro 6
    Given the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core stops and the hook sends the gate failure back
    And core deletes "tmp/gate-rojo-core" in its checkout
    And core runs "bdd-pipeline gate core" and it exits with code 1
    And the gate step "tests" passes again
    And core commits a change to "src/b.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (3 corridas, 2 fallidas), modelo 30 min"

  # eta-desglose-registro 7
  Scenario: eta-desglose-registro 7
    Given the gate step "tests" takes longer than the hook gives the gate
    And core commits a change to "src/a.ts"
    And core stops and the hook lets it stop because the gate ran out of time
    And the gate step "tests" passes again
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"
    And the gate steps line names exactly the steps "crap, tests"

  # eta-desglose-registro 8
  Scenario: eta-desglose-registro 8
    Given core commits a change to "src/a.ts"
    And another role's gate holds the gate lock of core's checkout
    And core runs "bdd-pipeline gate core" and it exits with code 3
    And core stops, the hook waits for the other role's gate to release the lock, and then lets core stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (1 corridas, 0 fallidas), modelo 30 min"
    And the output does not contain "esperando otro gate"

  # eta-desglose-registro 9
  Scenario: eta-desglose-registro 9
    Given core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate acceptance" and it exits with code 1
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (1 corridas, 0 fallidas), modelo 30 min"

  # eta-desglose-registro 10
  Scenario: eta-desglose-registro 10
    Given core commits a change to "src/a.ts"
    And core stops with STATUS: QUESTION
    And the gate step "tests" fails
    And the orchestrator runs "bdd-pipeline gate core" and it exits with code 1
    And the gate step "tests" passes again
    And core resumes
    And core commits a change to "src/b.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (1 corridas, 0 fallidas), modelo 30 min"

  # eta-desglose-registro 11
  Scenario: eta-desglose-registro 11
    Given core's gate also has the step "lint", which runs once per changed file under "src/"
    And core's gate also has the step "e2e", which only runs when "web/" changes
    And core commits a change to "src/a.ts"
    And core commits a change to "src/b.ts"
    And core stops and the hook lets it stop
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 0 min (1 corridas, 0 fallidas), modelo 30 min"
    And the gate steps line names exactly the steps "crap, lint, tests"

  # eta-desglose-registro 12
  Scenario: eta-desglose-registro 12
    Given acceptance and ui run in parallel, each in its own worktree
    And the current package lets acceptance edit "acceptance/"
    And the current package lets ui edit "ui/"
    And acceptance has been working on the package for 30 min
    And the gate step "tests" fails
    And acceptance commits a change to "acceptance/a.ts"
    And acceptance stops and the hook sends the gate failure back
    And the gate step "tests" passes again
    And acceptance commits a change to "acceptance/b.ts"
    And acceptance stops and the hook lets it stop
    And ui commits a change to "ui/a.ts"
    And "bdd-pipeline merge" has already run once
    When I run "bdd-pipeline eta acceptance"
    Then the output has the line "    gate 0 min (2 corridas, 1 fallidas), modelo 30 min"
