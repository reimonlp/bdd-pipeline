# mutation-stamp: sha256=77cb436f992d40cdc630f6606518b392bd899e6209d2fe5d36a61b19f396a6c3
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T03:35:17.778731131Z","feature_name":"start","feature_path":"features/start.feature","background_hash":"f8ef8102d05dd8e87a43e914ce0f0c00bfa4b8a9a1916a0dbdebbfb53e2af76b","implementation_hash":"sha256:1cda93fcb36ae78f9a7450051b83072e1d00ef18102c0944a1c6142054c6831c","scenarios":[{"index":0,"name":"start 1","scenario_hash":"6118bd591edb694cbd8c15643330e22605b252164bb854be62c3edad9ee38e87","mutation_count":18,"result":{"Total":18,"Killed":18,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:17.778731131Z"},{"index":1,"name":"start 2","scenario_hash":"b20ee428fb43de3d8aa3ed5b391b611e76451f862a44c50a73b6212f69048a04","mutation_count":10,"result":{"Total":10,"Killed":10,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:17.778731131Z"},{"index":2,"name":"start 3","scenario_hash":"5810e2e25b89dd01ccc5f4a7f42b46e2d2ef25dd50d01ed71b195322a156584c","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:17.778731131Z"},{"index":8,"name":"start 9","scenario_hash":"f6633f545d7df70df4f16f1bbdcb8c26301eec396e88923f4cc29c062e67e630","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:17.778731131Z"},{"index":14,"name":"start 15","scenario_hash":"b90322bb00ed74e36e22889327b27c6ed97d86d20f3bb3c6c221123e131607a0","mutation_count":9,"result":{"Total":9,"Killed":9,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:17.778731131Z"}]}
# acceptance-mutation-manifest-end

Feature: start
  start <feature> [pedido] begins the specification of a feature in the main
  checkout: it creates the package from the template with the request as L1
  when the package does not exist yet, and makes the feature the main
  checkout's active one. It does not commit.
  {today} stands for today's local date, YYYY-MM-DD. «tmp/paquete-actual»
  without a checkout is the main checkout's.

  Background:
    Given a pipeline project that doctor finds healthy
    And the project has the package template that init writes

  # start 1
  Scenario Outline: start 1
    When I run "bdd-pipeline start" with the arguments "<feature>" and "<pedido>"
    Then the command exits with code 0
    And the output has the line "<activa>"
    And the output has the line "Pedí next (con especificacion si el worktree tiene otra feature en curso): el analyst arranca."
    And the first line of "<paquete>" is "<titulo>"
    And the text of "<paquete>" contains "<l1>"
    And the text of "<paquete>" contains "## Specs"
    And the text of "<paquete>" does not contain "the user's original request"
    And the first line of "tmp/paquete-actual" is "<paquete>"
    And the command made no commit

    # The request is written verbatim (second row).
    Examples:
      | feature    | pedido                 | activa                     | paquete                            | titulo       | l1                                      |
      | mi-feature | quiero exportar a CSV  | Feature activa: mi-feature | docs/pipeline/paquetes/mi-feature.md | # mi-feature | - L1 ({today}): quiero exportar a CSV   |
      | csv2       | "comillas" y <ángulos> | Feature activa: csv2       | docs/pipeline/paquetes/csv2.md       | # csv2       | - L1 ({today}): "comillas" y <ángulos>  |
      | a-b-3      | una línea más          | Feature activa: a-b-3      | docs/pipeline/paquetes/a-b-3.md      | # a-b-3      | - L1 ({today}): una línea más           |

  # start 2
  Scenario Outline: start 2
    When I run "bdd-pipeline start" with the options "<argumentos>"
    Then the command exits with code 1
    And the output has the line "<uso>"
    And no file of the project or its worktree changed

    # uso carries the literal «<feature>», which only an Examples cell can hold.
    # The empty row runs start with no arguments; the last one with three.
    Examples:
      | argumentos         | uso                                        |
      | Mi-Feature pedido  | uso: bdd-pipeline start <feature> [pedido] |
      | mi_feature pedido  | uso: bdd-pipeline start <feature> [pedido] |
      | mi--feature pedido | uso: bdd-pipeline start <feature> [pedido] |
      | -mi pedido         | uso: bdd-pipeline start <feature> [pedido] |
      | mi- pedido         | uso: bdd-pipeline start <feature> [pedido] |
      | mi.feature pedido  | uso: bdd-pipeline start <feature> [pedido] |
      |                    | uso: bdd-pipeline start <feature> [pedido] |
      | mi-feature uno dos | uso: bdd-pipeline start <feature> [pedido] |

  # start 3
  Scenario Outline: start 3
    When I run "bdd-pipeline start" with the options "<feature>"
    Then the command exits with code 1
    And the output has the line "<mensaje>"
    And no file of the project or its worktree changed

    Examples:
      | feature    | mensaje                                                                                     |
      | mi-feature | bdd-pipeline start: mi-feature no tiene paquete; pasá el pedido: start mi-feature "<pedido>" |
      | csv2       | bdd-pipeline start: csv2 no tiene paquete; pasá el pedido: start csv2 "<pedido>"             |

  # start 4
  Scenario: start 4
    Given the file "docs/pipeline/paquetes/mi-feature.md" contains "# mi-feature"
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "otro pedido"
    Then the command exits with code 0
    And the output has the line "El paquete docs/pipeline/paquetes/mi-feature.md ya existe: lo activé tal cual, sin escribir el pedido."
    And the next output line is "Feature activa: mi-feature"
    And the command left "docs/pipeline/paquetes/mi-feature.md" unchanged
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"

  # start 5
  Scenario: start 5
    Given the file "docs/pipeline/paquetes/mi-feature.md" contains "# mi-feature"
    When I run "bdd-pipeline start" with the options "mi-feature"
    Then the command exits with code 0
    And the output has the line "Feature activa: mi-feature"
    And the output does not contain "ya existe"
    And the command left "docs/pipeline/paquetes/mi-feature.md" unchanged
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"

  # start 6
  Scenario: start 6
    Given the main checkout has no "tmp" directory
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "quiero exportar a CSV"
    Then the command exits with code 0
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"

  # start 7
  Scenario: start 7
    When I run "bdd-pipeline start mi-feature exportar" from the subdirectory "docs/pipeline"
    Then the command exits with code 0
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"
    And the text of "docs/pipeline/paquetes/mi-feature.md" contains "- L1 ({today}): exportar"
    And "docs/pipeline/tmp/paquete-actual" does not exist

  # start 8
  Scenario: start 8
    Given the worktree implements the feature "mi-feature"
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "otro pedido"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline start: mi-feature ya está en implementación (worktree); pedí next después de su sync para la siguiente."
    And no file of the project or its worktree changed

  # start 9
  Scenario Outline: start 9
    Given the main checkout specifies the feature "<otra>"
    When I run "bdd-pipeline start" with the arguments "<feature>" and "quiero exportar a CSV"
    Then the command exits with code 1
    And the output has the line "<mensaje>"
    And no file of the project or its worktree changed

    Examples:
      | otra   | feature      | mensaje                                                                                                                                                       |
      | otra   | mi-feature   | bdd-pipeline start: ya hay otra feature en especificación (otra); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar mi-feature.     |
      | previa | exportar-csv | bdd-pipeline start: ya hay otra feature en especificación (previa); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar exportar-csv. |

  # start 10
  Scenario: start 10
    Given the worktree implements the feature "previa"
    And the main checkout has the feature "otra" specified, waiting for the worktree
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "quiero exportar a CSV"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline start: ya hay otra feature en especificación (otra); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar mi-feature."
    And no file of the project or its worktree changed

  # start 11
  Scenario: start 11
    Given the worktree implements the feature "mi-feature"
    And the main checkout specifies the feature "otra"
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "otro pedido"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline start: mi-feature ya está en implementación (worktree); pedí next después de su sync para la siguiente."

  # start 12
  Scenario: start 12
    Given the worktree implements the feature "previa"
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "quiero exportar a CSV"
    Then the command exits with code 0
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"
    And the command left the pipeline worktree's "tmp/paquete-actual" unchanged

  # start 13
  Scenario: start 13
    Given the file "docs/pipeline/paquetes/mi-feature.md" contains "# mi-feature"
    And "bdd-pipeline start mi-feature" has already run once
    When I run "bdd-pipeline start" with the options "mi-feature"
    Then the command exits with code 0
    And the output has the line "mi-feature ya está activa."
    And the output does not contain "ya existe"
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"

  # start 14
  Scenario: start 14
    Given the file "docs/pipeline/paquetes/mi-feature.md" contains "# mi-feature"
    And "bdd-pipeline start mi-feature" has already run once
    When I run "bdd-pipeline start" with the arguments "mi-feature" and "otro pedido"
    Then the command exits with code 0
    And the output has the line "mi-feature ya está activa."
    And the output has the line "El paquete docs/pipeline/paquetes/mi-feature.md ya existe: lo activé tal cual, sin escribir el pedido."
    And the command left "docs/pipeline/paquetes/mi-feature.md" unchanged

  # start 15
  Scenario Outline: start 15
    When I run "bdd-pipeline <comando>" with the options "<opciones>"
    Then the command exits with code 0
    And the output has the line "<linea>"

    Examples:
      | comando | opciones         | linea                                                                                                   |
      | next    |                  | No hay feature en curso: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>".         |
      | next    | --especificacion | No hay feature en especificación: el analyst arranca una nueva con bdd-pipeline start <feature> "<pedido>". |
      | status  |                  | No hay feature activa en tmp/paquete-actual.                                                            |
      | status  |                  | Para iniciar una feature: bdd-pipeline start <feature> "<pedido>".                                       |
