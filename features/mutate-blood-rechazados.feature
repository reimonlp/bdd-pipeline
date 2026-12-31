# mutation-stamp: sha256=2308ac06b8c2656d8a494e321e462aa5e7dabf48dabba0810b415680febe66f6
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-31T20:45:22.127317920Z","feature_name":"mutate-blood-rechazados","feature_path":"features/mutate-blood-rechazados.feature","background_hash":"4089b7f2025149afba9b0b54518403aa1cac5496d0ad3df250a661cd5c217f67","implementation_hash":"sha256:0ff95b0fbc42bbe1abb104c26533257961e8277fd3256231fe89ed6040632735","scenarios":[{"index":0,"name":"mutate-blood-rechazados 1","scenario_hash":"1b880d4a6ff23060d6fd803668459a1790ff1f68963fa2630567dafa47563e7c","mutation_count":5,"result":{"Total":5,"Killed":5,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"},{"index":1,"name":"mutate-blood-rechazados 2","scenario_hash":"11736b7bfe02435bf546a6a077fe3c46e1e46c8cce5dbbedec4552d59e15d02a","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"},{"index":2,"name":"mutate-blood-rechazados 3","scenario_hash":"3f508d3171724a00f0544067e21f20b8d15fb66a081eab8b2754f38d39ee7701","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"},{"index":3,"name":"mutate-blood-rechazados 4","scenario_hash":"1d40d61d10f851e645f6a89f6c82dffc37b96024bc22df732428604e843bbb20","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"},{"index":4,"name":"mutate-blood-rechazados 5","scenario_hash":"f36291811ad195721ba8380cd411b36c0c65183b5a10a9adf95754f302143b6f","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"},{"index":5,"name":"mutate-blood-rechazados 6","scenario_hash":"848afa1d8ef22f2496878357ad85804dcc05c66c56144f080b4a9e191eb58c06","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:22.127317920Z"}]}
# acceptance-mutation-manifest-end

Feature: mutate-blood-rechazados
  For a .blood target, a mutant whose run exits 2 (the compiler rejects it) is
  neither killed nor a survivor: it is left out of the score, counted on its own
  line of the summary, "Rechazados por el compilador (exit 2): <n>", printed only
  when some mutant was rejected, never recorded as killed, and it runs again next
  time. A timeout still kills. Other exits and other languages do not change,
  and a suite that exits 2 without mutants still has nothing to measure.
  The project has no commit, so mutate takes every line of the file; its tmp
  directory exists, so mutate keeps the mutants it killed. The fake blood is a
  program named blood, first in the PATH of every later run of the scenario, that
  records each call. Its rules apply in the order of the steps, the first that
  applies decides, and without one it exits with the code of "a fake blood on the
  PATH that exits with". A rule on what a file contains reads the file in the
  call's working directory when the call starts.

  Background:
    Given an empty git repository with an empty .gitignore
    And a Blood package "calc" without dependencies
    And a project freshly initialized with bdd-pipeline init
    And the file "tmp/progreso.log" contains ""
    And a fake blood on the PATH that exits with 1

  # mutate-blood-rechazados 1
  Scenario Outline: mutate-blood-rechazados 1
    Given the file "src/calc.blood" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with 0 when "src/calc.blood" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with <rechazo> when "src/calc.blood" contains "a - b"
    And the fake blood exits with 0 when "src/calc.blood" contains "b >= c"
    When I run "bdd-pipeline mutate" with the options "src/calc.blood"
    Then the command exits with code 1
    And the output has the line "Sitios identificados: 6"
    And the output has the line "Muertos (killed):  <muertos>"
    And the output has the line "Vivos (survived):  <vivos>"
    And the output has the line "Score de mutación: <score>"
    And the output has the line "Rechazados por el compilador (exit 2): <rechazados>"
    And the output has a line containing "✗ src/calc.blood:1  comparación ('>' -> '>=')"
    And the output does not contain "✗ src/calc.blood:1  aritmética ('+' -> '-')"

    Examples:
      | rechazo | muertos | vivos | score | rechazados |
      | 2       | 4       | 1     | 80%   | 1          |

  # mutate-blood-rechazados 2
  Scenario Outline: mutate-blood-rechazados 2
    Given the file "src/calc.blood" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with 0 when "src/calc.blood" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with 2 when "src/calc.blood" contains "a - b"
    And the fake blood exits with 0 when "src/calc.blood" contains "b >= c"
    And "bdd-pipeline mutate src/calc.blood" has already run once
    When I run "bdd-pipeline mutate" with the options "src/calc.blood"
    Then the command exits with code 1
    And the output has the line "Ya muertos en una corrida anterior: <reusados> (no se repiten)"
    And the output has the line "Rechazados por el compilador (exit 2): <rechazados>"
    And the output has the line "Score de mutación: <score>"

    Examples:
      | reusados | rechazados | score |
      | 4        | 1          | 80%   |

  # mutate-blood-rechazados 3
  Scenario Outline: mutate-blood-rechazados 3
    Given the file "<archivo>" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with 0 when "<archivo>" contains "let r = a + b > c && d * e == f || g"
    And the fake blood exits with <codigo> when "<archivo>" contains "a - b"
    And the fake blood exits with 0 when "<archivo>" contains "b >= c"
    When I run "bdd-pipeline mutate" with the options "<archivo>"
    Then the command exits with code 1
    And the output has the line "Muertos (killed):  <muertos>"
    And the output has the line "Score de mutación: <score>"
    And the output does not contain "Rechazados por el compilador"

    # Another exit of a .blood target, and exit 2 of another language, kill as before.
    Examples:
      | archivo        | codigo | muertos | score |
      | src/calc.blood | 3      | 5       | 83%   |
      | src/calc.ts    | 2      | 5       | 83%   |

  # mutate-blood-rechazados 4
  Scenario Outline: mutate-blood-rechazados 4
    Given the file "src/calc.blood" contains "let c = a + b"
    And the fake blood exits with 0 when "src/calc.blood" contains "let c = a + b"
    And the fake blood exits with <rechazo> when "src/calc.blood" contains "a - b"
    When I run "bdd-pipeline mutate" with the options "src/calc.blood"
    Then the command exits with code 0
    And the output has the line "Vivos (survived):  <vivos>"
    And the output has the line "Rechazados por el compilador (exit 2): <rechazados>"
    And the output does not contain "NaN"

    # Every mutant rejected: nothing measured, nothing survived.
    Examples:
      | rechazo | vivos | rechazados |
      | 2       | 0     | 1          |

  # mutate-blood-rechazados 5
  Scenario Outline: mutate-blood-rechazados 5
    Given the file "src/calc.blood" contains "let c = a + b"
    And the fake blood exits with 0 when "src/calc.blood" contains "let c = a + b"
    And the fake blood hangs when "src/calc.blood" contains "a - b"
    When I run "bdd-pipeline mutate" with the options "src/calc.blood --timeout <limite>"
    Then the command exits with code 0
    And the output has the line "Muertos (killed):  <muertos>"
    And the output does not contain "Rechazados por el compilador"

    Examples:
      | limite | muertos |
      | 1s     | 1       |

  # mutate-blood-rechazados 6
  Scenario Outline: mutate-blood-rechazados 6
    Given the file "<archivo>" contains "let c = a + b"
    And the fake blood exits with 2 when "<archivo>" contains "let c = a + b"
    When I run "bdd-pipeline mutate" with the options "<archivo>"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline mutate: la suite falla sin mutantes (exit <codigo>): no hay nada que medir"

    Examples:
      | archivo        | codigo |
      | src/calc.blood | 2      |
      | src/calc.ts    | 2      |
