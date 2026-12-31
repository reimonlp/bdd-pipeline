# mutation-stamp: sha256=04348afa11fb0e57aaf35c724ff590bb63f0b17124a3891dbb059f42c10af631
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-31T20:44:35.584828593Z","feature_name":"generate-blood","feature_path":"features/generate-blood.feature","background_hash":"f56d964ebc3ca24f127c863703527ca1078a4da7453cc4df7a963e480a282850","implementation_hash":"sha256:d3ceb18cb77336f21f9dfb89f29d4b9ba1a1acdfb8c66cbf47276c3da23435cc","scenarios":[{"index":0,"name":"generate-blood 1","scenario_hash":"97f09dda67dd00820a52f741d6d835b256a0951690919ce8defd9ad4a016ee86","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:44:35.584828593Z"},{"index":1,"name":"generate-blood 2","scenario_hash":"db3376b99f4f7e84b2eaa0a22c6edb3075882eb7ead31e49a061501a22cfb8ec","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:44:35.584828593Z"},{"index":2,"name":"generate-blood 3","scenario_hash":"fa7392a31a052a3cda4bea61dc6666a22f8c76732917056e1173452f44242ba1","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:44:35.584828593Z"}]}
# acceptance-mutation-manifest-end

Feature: generate-blood
  generate with a generatedSuffix that ends in .blood writes, per feature, the IR
  and a Blood entrypoint with one test per scenario and per Examples row, plus one
  full copy of the Blood runtime in the generated directory, runtime_tests.blood,
  named as a test file. The test of a scenario without Examples is named
  "<number> <name>", the test of a row "<number> <name> [example_<row>]": the
  number is the scenario's place in the feature, from 1. generate needs no blood:
  it neither runs it nor looks for the regex package in package.blood.
  What the generated Blood does when blood test runs it (Background, Examples,
  placeholders, the steps module, ACCEPTANCE_IR) only the real compiler shows:
  core's tests against it cover that, and skip without blood.
  Lists in a step are comma-separated, in any order unless the step says "in
  order". The fake blood is a program named blood, first in the PATH of every
  later run of the scenario, that records each call and exits as the scenario says.

  Background:
    Given an empty git repository with an empty .gitignore
    And a Blood package "calc" without dependencies
    And a project freshly initialized with bdd-pipeline init
    And the project's tools.apsBbEdn is the one of the bdd-pipeline under test
    And a fake blood on the PATH that exits with 0

  # generate-blood 1
  Scenario Outline: generate-blood 1
    Given the feature "features/<stem>.feature" with a Background, the scenario "<uno>" and the Scenario Outline "<dos>" with <filas> Examples rows
    When I run "bdd-pipeline generate"
    Then the command exits with code 0
    And the files under "tests/acceptance/generated" are exactly "<generados>"
    And the Blood tests declared in "tests/acceptance/generated/<stem>_acceptance_tests.blood" are, in order, "<tests>"
    And no file under "tests/acceptance/generated" contains the path of the bdd-pipeline checkout under test
    And the command left "package.blood" unchanged
    And blood was not run

    Examples:
      | stem  | uno       | dos                 | filas | generados                                                                                              | tests                                                                                                        |
      | suma  | Sumar uno | Sumar dos números   | 3     | ir/suma.json, metadata/features-suma-feature.json, runtime_tests.blood, suma_acceptance_tests.blood    | 1 Sumar uno, 2 Sumar dos números [example_1], 2 Sumar dos números [example_2], 2 Sumar dos números [example_3] |
      | resta | Restar    | Restar con ejemplos | 1     | ir/resta.json, metadata/features-resta-feature.json, resta_acceptance_tests.blood, runtime_tests.blood | 1 Restar, 2 Restar con ejemplos [example_1]                                                                   |

  # generate-blood 2
  Scenario Outline: generate-blood 2
    Given the config's "acceptance.generatedSuffix" is "<sufijo>"
    And the feature "features/suma.feature" with a Background, the scenario "Sumar uno" and the Scenario Outline "Sumar dos números" with 1 Examples rows
    When I run "bdd-pipeline generate"
    Then the command exits with code 0
    And the files under "tests/acceptance/generated" are exactly "<generados>"
    And the Blood tests declared in "tests/acceptance/generated/suma<sufijo>" are, in order, "1 Sumar uno, 2 Sumar dos números [example_1]"
    And blood was not run

    Examples:
      | sufijo                  | generados                                                                                           |
      | _aceptacion_tests.blood | ir/suma.json, metadata/features-suma-feature.json, runtime_tests.blood, suma_aceptacion_tests.blood |
      | .blood                  | ir/suma.json, metadata/features-suma-feature.json, runtime_tests.blood, suma.blood                  |

  # generate-blood 3
  Scenario Outline: generate-blood 3
    Given the feature "features/suma.feature" with a Background, the scenario "Sumar uno" and the Scenario Outline "Sumar dos números" with 2 Examples rows
    And the feature "features/resta.feature" with a Background, the scenario "Restar" and the Scenario Outline "Restar con ejemplos" with 1 Examples rows
    When I run "bdd-pipeline generate"
    Then the command exits with code 0
    And the files under "tests/acceptance/generated" are exactly "<generados>"
    And blood was not run

    # One runtime for every feature.
    Examples:
      | generados                                                                                                                                                                              |
      | ir/resta.json, ir/suma.json, metadata/features-resta-feature.json, metadata/features-suma-feature.json, resta_acceptance_tests.blood, runtime_tests.blood, suma_acceptance_tests.blood |
