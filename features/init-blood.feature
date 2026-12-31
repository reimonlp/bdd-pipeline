Feature: init-blood
  init knows Blood: a package.blood or workspace.blood at the project root picks
  the blood preset, --preset blood asks for it, and the preset writes the paths
  and commands of a Blood project. init neither touches the package nor runs blood.
  Lists in a step are comma-separated; JSON values compare as data, the whole
  value at the path. The fake blood is a program named blood, first in the PATH
  of every later run of the scenario, that records each call and exits as the
  scenario says.

  Background:
    Given an empty git repository with an empty .gitignore

  # init-blood 1
  Scenario Outline: init-blood 1
    Given the project has the empty files "<archivos>"
    When I run "bdd-pipeline init"
    Then the command exits with code 0
    And the output has the line "escrito bdd-pipeline.config.json (preset: <preset>)"

    Examples:
      | archivos                            | preset  |
      | package.blood                       | blood   |
      | workspace.blood                     | blood   |
      | package.blood, requirements.txt     | blood   |
      | workspace.blood, pyproject.toml     | blood   |
      | package.blood, setup.py             | blood   |
      | package.blood, pubspec.yaml         | flutter |
      | lib/package.blood                   | ts      |
      | lib/package.blood, requirements.txt | python  |

  # init-blood 2
  Scenario Outline: init-blood 2
    When I run "bdd-pipeline init" with the options "<opciones>"
    Then the command exits with code 1
    And the output has the line "<error>"
    And "bdd-pipeline.config.json" does not exist

    Examples:
      | opciones       | error                                                                                   |
      | --preset rust  | bdd-pipeline init: preset desconocido 'rust'. Opciones válidas: ts, flutter, python, blood  |
      | --preset Blood | bdd-pipeline init: preset desconocido 'Blood'. Opciones válidas: ts, flutter, python, blood |

  # init-blood 3
  Scenario: init-blood 3
    When I run "bdd-pipeline init" with the options "--help"
    Then the command exits with code 0
    And the output has a line starting with "uso: bdd-pipeline init [--force] [--preset ts|flutter|python|blood] [--integration "

  # init-blood 4
  Scenario Outline: init-blood 4
    Given the project has the empty files "<archivos>"
    When I run "bdd-pipeline init" with the options "<opciones>"
    Then the command exits with code 0
    And the JSON of "bdd-pipeline.config.json" has "<acceptance>" at "acceptance"

    # A workspace with a member: the paths stay the preset's, init never looks at the layout.
    Examples:
      | archivos                           | opciones       | acceptance                                                                                                                                                                                                                                                                                                                                                       |
      | package.blood                      |                | {"featuresDir": "features", "generatedDir": "tests/acceptance/generated", "generatedSuffix": "_acceptance_tests.blood", "stepsModule": "tests/acceptance/steps_tests.blood", "generateCommand": ["bdd-pipeline", "generate"], "runCommand": ["blood", "test"], "equivalenceModule": "tests/acceptance/equivalence_tests.blood", "mutationWorkDir": "tmp/acceptance-mutation"} |
      | workspace.blood, calc/package.blood |                | {"featuresDir": "features", "generatedDir": "tests/acceptance/generated", "generatedSuffix": "_acceptance_tests.blood", "stepsModule": "tests/acceptance/steps_tests.blood", "generateCommand": ["bdd-pipeline", "generate"], "runCommand": ["blood", "test"], "equivalenceModule": "tests/acceptance/equivalence_tests.blood", "mutationWorkDir": "tmp/acceptance-mutation"} |
      | requirements.txt                   | --preset blood | {"featuresDir": "features", "generatedDir": "tests/acceptance/generated", "generatedSuffix": "_acceptance_tests.blood", "stepsModule": "tests/acceptance/steps_tests.blood", "generateCommand": ["bdd-pipeline", "generate"], "runCommand": ["blood", "test"], "equivalenceModule": "tests/acceptance/equivalence_tests.blood", "mutationWorkDir": "tmp/acceptance-mutation"} |

  # init-blood 5
  Scenario Outline: init-blood 5
    When I run "bdd-pipeline init" with the options "--preset blood"
    Then the command exits with code 0
    And the JSON of "bdd-pipeline.config.json" has "<vars>" at "gate.vars"
    And the JSON of "bdd-pipeline.config.json" has "<pasos>" at "gate.steps"
    And the JSON of "bdd-pipeline.config.json" has "<agentes>" at "agents.vars"

    Examples:
      | vars                          | pasos                                | agentes                                                                                                                                                                                                                                                                                       |
      | {"testCommand": "blood test"} | {"test": {"command": "blood test"}} | {"coreDir": "src/core", "uiDir": "src/ui", "routesDir": "src/routes", "adaptersDir": "src/adapters", "unitCommand": "blood test", "acceptanceCommand": "blood test tests/acceptance", "acceptanceMutateCommand": "bdd-pipeline acceptance-mutate", "frameworks": "los frameworks de UI y de persistencia", "hardeningDir": "tests/hardening"} |

  # init-blood 6
  Scenario: init-blood 6
    Given a Blood package "calc" without dependencies
    And a fake blood on the PATH that exits with 0
    When I run "bdd-pipeline init"
    Then the command exits with code 0
    And the command left "package.blood" unchanged
    And "package.lock" does not exist
    And blood was not run
