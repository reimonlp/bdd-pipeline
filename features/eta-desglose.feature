# mutation-stamp: sha256=e7ddf8a2b7f03b8362a6b765c141fd1eca008387846dbb4ad26b2b51a10de21c
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-14T11:29:39.091487837Z","feature_name":"eta-desglose","feature_path":"features/eta-desglose.feature","background_hash":"2a4a285b543ec090a743aea0d0a8c8edefeca1f53002699cac6d7d43df74b342","implementation_hash":"sha256:00e939cdc01608707df94585b2449ffee7994aae812f896ad6e0ca6ff5e7016f","scenarios":[{"index":1,"name":"eta-desglose 2","scenario_hash":"e69d2427a671c97ec32047db51b6a351f55f9057bcaca5aca459fce4275dc128","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-14T11:29:39.091487837Z"},{"index":2,"name":"eta-desglose 3","scenario_hash":"afa710d6845011942632a2e23632d386a11a6d22de5a96fa227915d40f6f0e49","mutation_count":18,"result":{"Total":18,"Killed":18,"Survived":0,"Errors":0},"tested_at":"2026-12-14T11:29:39.091487837Z"}]}
# acceptance-mutation-manifest-end

Feature: eta-desglose
  eta splits each run it shows in the time the role's gate took and the time
  the model worked, and sums both up per role, so the slow part is the one
  that gets optimized.
  The runs are given as they were recorded: «the gate ran N times, M of them
  failed, for S s in all» are the gate runs that count in «N corridas», and
  their whole time; «the gate step X took S s» adds up that step over all the
  gate runs inside the run.

  Background:
    Given a pipeline project that doctor finds healthy

  # eta-desglose 1
  Scenario: eta-desglose 1
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min
    And in the run of "a" the gate ran 3 times, 2 of them failed, for 720 s in all
    When I run "bdd-pipeline eta core"
    Then the command exits with code 0
    And the output has the line "  2026-12-14 10:00 a: estimado 30 min, real 32 min, error +2 min (+7%)"
    And the next output line is "    gate 12 min (3 corridas, 2 fallidas), modelo 20 min"

  # eta-desglose 2
  Scenario Outline: eta-desglose 2
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real <real> min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for <segundos> s in all
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate <gate> min (2 corridas, 1 fallidas), modelo <modelo> min"

    # The model part takes the difference from the shown real (30.4 shows 30).
    Examples:
      | real | segundos | gate | modelo |
      | 30.4 | 100      | 2    | 28     |
      | 30   | 89       | 1    | 29     |
      | 30   | 20       | 0    | 30     |

  # eta-desglose 3
  Scenario Outline: eta-desglose 3
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real <real> min, estimated 30 min
    And in the run of "a" the gate ran 3 times, 2 of them failed, for <segundos> s in all
    And in the run of "a" the hook waited <espera> s for another role's gate
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate <gate> min (3 corridas, 2 fallidas), modelo <modelo> min, esperando otro gate <esperando> min"

    # Last row: the rounded gate and wait add up to more than the shown real; the model part stays at 0.
    Examples:
      | real | segundos | espera | gate | modelo | esperando |
      | 32   | 720      | 120    | 12   | 18     | 2         |
      | 32   | 720      | 40     | 12   | 19     | 1         |
      | 2.4  | 100      | 40     | 2    | 0      | 1         |

  # eta-desglose 4
  Scenario: eta-desglose 4
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min
    And in the run of "a" the gate ran 3 times, 2 of them failed, for 720 s in all
    And in the run of "a" the hook waited 25 s for another role's gate
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 12 min (3 corridas, 2 fallidas), modelo 20 min"
    And the output does not contain "esperando otro gate"

  # eta-desglose 5
  Scenario: eta-desglose 5
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min
    When I run "bdd-pipeline eta core"
    Then the output has the line "  2026-12-14 10:00 a: estimado 30 min, real 32 min, error +2 min (+7%)"
    And the next output line is "    gate 0 min (0 corridas, 0 fallidas), modelo 32 min"
    And the next output line is "  error medio: 2 min (7%) en 1 corridas"
    And the next output line is "  desglose medio: gate 0 min, modelo 32 min (0% gate) en 1 corridas"
    And the output does not contain "pasos del gate"

  # eta-desglose 6
  Scenario: eta-desglose 6
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min, recorded without gate data
    When I run "bdd-pipeline eta core"
    Then the command exits with code 0
    And the output has the line "  2026-12-14 10:00 a: estimado 30 min, real 32 min, error +2 min (+7%)"
    And the next output line is "    sin desglose"
    And the next output line is "  error medio: 2 min (7%) en 1 corridas"
    And the output does not contain "pasos del gate"
    And the output does not contain "desglose medio"

  # eta-desglose 7
  Scenario: eta-desglose 7
    Given core finished a run of the package "a" at "2026-12-11 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for 600 s in all
    And in the run of "a" the gate step "tests" took 360 s
    And in the run of "a" the gate step "crap" took 120 s
    And core finished a run of the package "b" at "2026-12-12 10:00" with real 40 min, estimated 30 min
    And in the run of "b" the gate ran 3 times, 1 of them failed, for 900 s in all
    And in the run of "b" the gate step "tests" took 480 s
    And in the run of "b" the gate step "crap" took 180 s
    And core finished a run of the package "c" at "2026-12-13 10:00" with real 25 min, estimated 30 min
    And in the run of "c" the gate ran 2 times, 0 of them failed, for 300 s in all
    And in the run of "c" the gate step "tests" took 240 s
    And in the run of "c" the gate step "crap" took 60 s
    And core finished a run of the package "d" at "2026-12-14 10:00" with real 34 min, estimated 30 min
    And in the run of "d" the gate ran 2 times, 1 of them failed, for 600 s in all
    And in the run of "d" the gate step "tests" took 360 s
    And in the run of "d" the gate step "crap" took 120 s
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 15 min (3 corridas, 1 fallidas), modelo 25 min"
    And the output has the line "  2026-12-14 10:00 d: estimado 30 min, real 34 min, error +4 min (+13%)"
    And the next output line is "    gate 10 min (2 corridas, 1 fallidas), modelo 24 min"
    And the next output line is "  error medio: 5 min (16%) en 4 corridas"
    And the next output line is "  pasos del gate, media por corrida: tests 6 min, crap 2 min en 4 corridas"
    And the next output line is "  desglose medio: gate 10 min, modelo 22 min (31% gate) en 4 corridas"

  # eta-desglose 8
  Scenario: eta-desglose 8
    Given core finished a run of the package "a" at "2026-12-13 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 0 of them failed, for 600 s in all
    And in the run of "a" the gate step "tests" took 240 s
    And in the run of "a" the gate step "mutación" took 400 s
    And in the run of "a" the gate step "check" took 180 s
    And core finished a run of the package "b" at "2026-12-14 10:00" with real 30 min, estimated 30 min
    And in the run of "b" the gate ran 2 times, 0 of them failed, for 480 s in all
    And in the run of "b" the gate step "tests" took 480 s
    And in the run of "b" the gate step "check" took 60 s
    When I run "bdd-pipeline eta core"
    Then the output has the line "  pasos del gate, media por corrida: tests 6 min, mutación 3 min, check 2 min en 2 corridas"
    And the next output line is "  desglose medio: gate 9 min, modelo 21 min (30% gate) en 2 corridas"

  # eta-desglose 9
  Scenario: eta-desglose 9
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for 540 s in all
    And in the run of "a" the gate reused the whole result of the same commit for 60 s
    When I run "bdd-pipeline eta core"
    Then the output has the line "    gate 10 min (2 corridas, 1 fallidas), modelo 20 min"

  # eta-desglose 10
  Scenario: eta-desglose 10
    Given core finished a run of the package "a" at "2026-12-13 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for 600 s in all
    And in the run of "a" the hook waited 120 s for another role's gate
    And core finished a run of the package "b" at "2026-12-14 10:00" with real 30 min, estimated 30 min
    And in the run of "b" the gate ran 2 times, 1 of them failed, for 600 s in all
    And in the run of "b" the hook waited 120 s for another role's gate
    When I run "bdd-pipeline eta core"
    Then the output has the line "  desglose medio: gate 10 min, modelo 18 min, esperando otro gate 2 min (33% gate) en 2 corridas"

  # eta-desglose 11
  Scenario: eta-desglose 11
    Given core finished a run of the package "a" at "2026-12-13 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for 600 s in all
    And in the run of "a" the hook waited 20 s for another role's gate
    And core finished a run of the package "b" at "2026-12-14 10:00" with real 30 min, estimated 30 min
    And in the run of "b" the gate ran 2 times, 1 of them failed, for 600 s in all
    When I run "bdd-pipeline eta core"
    Then the output has the line "  desglose medio: gate 10 min, modelo 20 min (33% gate) en 2 corridas"
    And the output does not contain "esperando otro gate"

  # eta-desglose 12
  Scenario: eta-desglose 12
    Given core finished a run of the package "a" at "2026-12-11 10:00" with real 30 min, estimated 30 min
    And in the run of "a" the gate ran 2 times, 1 of them failed, for 1200 s in all
    And core finished a run of the package "b" at "2026-12-12 10:00" with real 30 min, estimated 30 min, recorded without gate data
    And core finished a run of the package "c" at "2026-12-13 10:00" with real 30 min, estimated 30 min
    And in the run of "c" the gate ran 2 times, 0 of them failed, for 300 s in all
    And core finished a run of the package "d" at "2026-12-14 10:00" with real 30 min, estimated 30 min
    And in the run of "d" the gate ran 2 times, 0 of them failed, for 300 s in all
    When I run "bdd-pipeline eta core" with the options "--ultimas 3"
    Then the command exits with code 0
    And the output has the line "=== Estimado contra real (últimas 3 corridas por rol) ==="
    And the output has the line "  2026-12-14 10:00 d: estimado 30 min, real 30 min, error +0 min (+0%)"
    And the next output line is "    gate 5 min (2 corridas, 0 fallidas), modelo 25 min"
    And the next output line is "  error medio: 0 min (0%) en 3 corridas"
    And the next output line is "  desglose medio: gate 5 min, modelo 25 min (17% gate) en 2 corridas"
    And the output does not contain "2026-12-11 10:00 a:"

  # eta-desglose 13
  Scenario: eta-desglose 13
    Given core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min
    And in the run of "a" the gate ran 3 times, 2 of them failed, for 720 s in all
    When I run "bdd-pipeline eta core" with the options "--ultimas 0"
    Then the command exits with code 1
    And the output has the line "uso: bdd-pipeline eta [rol] [--ultimas N]"
    And the output does not contain "gate 12 min"
