Feature: next-implementacion
  next writes the package of a specified feature in the worktree's
  tmp/paquete-actual, and says so, when it gives that feature's first
  implementation role and the worktree has no feature of its own: the
  orchestrator no longer writes it by hand. The approval of the
  specification stays with the orchestrator: next keeps reminding it.

  Background:
    Given a pipeline project that doctor finds healthy
    And every role's gate runs the steps "tests" and "crap", which pass

  # next-implementacion 1
  Scenario Outline: next-implementacion 1
    Given the feature "<feature>" is specified, with a green gate on each specification role's commit
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "<anoto>"
    And the output has the line "(Si la especificación no se aprobó todavía, mostrarla al usuario antes de lanzar al core.)"
    And the output has the line "SIGUIENTE: core"
    And the first line of the worktree's "tmp/paquete-actual" is "<paquete>"
    And the first line of the worktree's "tmp/base-de-feature" is "<paquete>"
    And the command left "tmp/paquete-actual" unchanged

    Examples:
      | feature      | paquete                               | anoto                                                                         |
      | mi-feature   | docs/pipeline/paquetes/mi-feature.md   | Anoté docs/pipeline/paquetes/mi-feature.md en tmp/paquete-actual del worktree.   |
      | exportar-csv | docs/pipeline/paquetes/exportar-csv.md | Anoté docs/pipeline/paquetes/exportar-csv.md en tmp/paquete-actual del worktree. |

  # next-implementacion 2
  Scenario: next-implementacion 2
    Given the worktree implements the feature "otra"
    And the feature "mi-feature" is specified, with a green gate on each specification role's commit
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the output does not contain "Anoté"
    And the command left the pipeline worktree's "tmp/paquete-actual" unchanged

  # next-implementacion 3
  Scenario Outline: next-implementacion 3
    Given the worktree implements the feature "<otra>"
    And the feature "<feature>" is specified, with a green gate on each specification role's commit
    When I run "bdd-pipeline next" with the options "--especificacion"
    Then the command exits with code 0
    And the output has the line "<linea>"
    And the command left the pipeline worktree's "tmp/paquete-actual" unchanged

    Examples:
      | otra   | feature      | linea                                                                                                                       |
      | otra   | mi-feature   | Especificación de mi-feature completa: mostrala al usuario para que la apruebe. Su core arranca después del sync de otra: entonces pedí next.     |
      | previa | exportar-csv | Especificación de exportar-csv completa: mostrala al usuario para que la apruebe. Su core arranca después del sync de previa: entonces pedí next. |
