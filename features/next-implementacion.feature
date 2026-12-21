# mutation-stamp: sha256=212056ebf604e1d1641fe406e744ad6a87a4cf0693e70d9c69a1010c74fc5351
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:18:20.382297103Z","feature_name":"next-implementacion","feature_path":"features/next-implementacion.feature","background_hash":"4eba19b5eb0a3387b662e03691ba33dbd3e943a978d4ca86ea7f2c6e15d101b6","implementation_hash":"sha256:a4254fb23af89e61d13ce54d6d020b45819be9c9d51a917e072f25deead99128","scenarios":[{"index":0,"name":"next-implementacion 1","scenario_hash":"23080f18d047a55c77235fb60420aa7a2cab1a341bc06f9556c5692f9fc82d18","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:20.382297103Z"},{"index":2,"name":"next-implementacion 3","scenario_hash":"347b1051df6afc2cce97f7d8042e2215e6be373624020dd47ec952eaa6b03d4a","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:20.382297103Z"}]}
# acceptance-mutation-manifest-end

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
