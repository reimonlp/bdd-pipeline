# mutation-stamp: sha256=10e8ea6d46193cf99826740d7eb019cb1eba5fe6660d26614a988081e7006c75
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-31T20:44:51.682962314Z","feature_name":"acceptance-mutate-blood","feature_path":"features/acceptance-mutate-blood.feature","background_hash":"efd1eb4f5076f276944ba6ebf7b4dbe5ce7e75058ff43e96dfdfa90cb476cfc9","implementation_hash":"sha256:3d2a1611261adf380a83c7a159cdb9631b0c996119fe83887c465d383135cba3","scenarios":[{"index":0,"name":"acceptance-mutate-blood 1","scenario_hash":"88a70606493050db5f79286d63e6fe639d51379ad361fb085f3c2297f8d514f3","mutation_count":10,"result":{"Total":10,"Killed":10,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:44:51.682962314Z"}]}
# acceptance-mutation-manifest-end

Feature: acceptance-mutate-blood
  acceptance-mutate on a Blood project: only exit 1 of blood test kills a mutant;
  exit 2 and any other exit are infrastructure errors of the run. The equivalence
  module is chosen by its extension. A .blood module runs through bdd-pipeline's
  bridge, a test that blood runs with BLOOD_NO_VERDICT_CACHE=1 and that is never
  left in the project; a module that does not compile, or an is_equivalent that
  fails, is an infrastructure error of the run, and the module must exist. A .py
  module runs as for Python: the first scenario uses one, so that what it
  measures is only how a mutant's exit is classified.
  The fake blood is a program named blood, first in the PATH of every later run
  of the scenario, that records each call (its arguments, its working directory,
  ACCEPTANCE_IR and BLOOD_NO_VERDICT_CACHE). Its rules apply in the order of the
  steps, the first that applies decides, and without one it exits with the code
  of "a fake blood on the PATH that exits with". It runs a mutated IR when
  ACCEPTANCE_IR names an IR that differs, as data, from the one generate wrote
  for the entrypoint it runs. Whether the generated runtime and the bridge
  compile and answer, and that a cached verdict never hides a mutant, only the
  real compiler shows: core's tests against it cover that, and skip without blood.
  Lists in a step are comma-separated, in any order.

  Background:
    Given an empty git repository with an empty .gitignore
    And a Blood package "calc" without dependencies
    And a project freshly initialized with bdd-pipeline init
    And the project's tools.apsBbEdn is the one of the bdd-pipeline under test
    And the feature "features/suma.feature" with a Background, the scenario "Sumar uno" and the Scenario Outline "Sumar dos números" with 2 Examples rows

  # acceptance-mutate-blood 1
  Scenario Outline: acceptance-mutate-blood 1
    Given the config's "acceptance.equivalenceModule" is "tests/acceptance/equivalence.py"
    And the file "tests/acceptance/equivalence.py" contains "def is_equivalent(feature, candidate): return False"
    And a fake blood on the PATH that exits with 0
    And the fake blood exits with <codigo> when it runs a mutated IR
    When I run "bdd-pipeline acceptance-mutate" with the options "features/suma.feature --workers 1"
    Then the command exits with code <salida>
    And every mutation in the report is "<estado>"

    Examples:
      | codigo | salida | estado   |
      | 1      | 0      | killed   |
      | 0      | 1      | survived |
      | 2      | 1      | error    |
      | 3      | 1      | error    |

  # acceptance-mutate-blood 2
  Scenario: acceptance-mutate-blood 2
    Given the file "tests/acceptance/equivalence_tests.blood" contains "namespace calc.equivalence"
    And a fake blood on the PATH that exits with 0
    And the fake blood exits with 2 when it runs anything but "tests/acceptance/generated/suma_acceptance_tests.blood"
    When I run "bdd-pipeline acceptance-mutate" with the options "features/suma.feature --workers 1"
    Then the command exits with code 1
    And the output has a line containing "el filtro de equivalentes falló"
    And blood ran a test file other than "tests/acceptance/generated/suma_acceptance_tests.blood" with BLOOD_NO_VERDICT_CACHE set to "1"
    And blood never ran "tests/acceptance/generated/suma_acceptance_tests.blood"
    And the Blood files of the project are exactly "package.blood, tests/acceptance/equivalence_tests.blood, tests/acceptance/generated/runtime_tests.blood, tests/acceptance/generated/suma_acceptance_tests.blood"

  # acceptance-mutate-blood 3
  Scenario: acceptance-mutate-blood 3
    Given a fake blood on the PATH that exits with 0
    When I run "bdd-pipeline acceptance-mutate" with the options "features/suma.feature --workers 1"
    Then the command exits with code 1
    And the output has a line containing "tests/acceptance/equivalence_tests.blood"
    And blood never ran "tests/acceptance/generated/suma_acceptance_tests.blood"
    And the Blood files of the project are exactly "package.blood, tests/acceptance/generated/runtime_tests.blood, tests/acceptance/generated/suma_acceptance_tests.blood"
