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
