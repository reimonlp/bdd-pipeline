Feature: mcp-acciones
  The action tools of the MCP server do what the CLI command of the same name
  does, with the same effects on git and on tmp, and answer with the
  command's data plus ok, codigo and texto. A gate that does not let the role
  through, or a refused precondition, is a normal result; only an invalid
  call is a protocol error.
  {sha:<rol>} in an expected value stands for the abbreviated hash of the
  role's newest «By <rol>.» commit, in the checkout where the role works.
  {today} stands for today's local date, YYYY-MM-DD.

  Background:
    Given a pipeline project that doctor finds healthy
    And every role's gate runs the steps "tests" and "crap", which pass
    And the agent opened an MCP session in the project

  # mcp-acciones 1
  Scenario: mcp-acciones 1
    When the agent lists the tools
    Then the tool list is exactly "estado, paquete, spec, gates, etas, progreso, next, gate, skip, reopen, merge, audit, doctor, start, sync"

  # mcp-acciones 2
  Scenario Outline: mcp-acciones 2
    When the agent calls the tool "<tool>"
    Then the server answers with the JSON-RPC error -32601

    Examples:
      | tool              |
      | abort             |
      | reset             |
      | init              |
      | install           |
      | hook              |
      | follow            |
      | mutate            |
      | acceptance-mutate |
      | generate          |
      | inventada         |

  # mcp-acciones 3
  Scenario: mcp-acciones 3
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    When the agent calls the tool "gate" with the arguments "rol: core"
    Then the result's "ok" is "true"
    And the result's "codigo" is "0"
    And the result's "rol" is "core"
    And the result's text has the line "GATE core: OK"
    And the result's text is its "texto"
    And the tool "gates" gives the line "core: verde en {sha:core} · verde para next"

  # mcp-acciones 4
  Scenario: mcp-acciones 4
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the gate step "tests" fails
    And core commits a change to "src/a.ts"
    When the agent calls the tool "gate" with the arguments "rol: core"
    Then the result's "ok" is "false"
    And the result's "codigo" is "1"
    And the result's "rol" is "core"
    And the result's "paso" is "tests"
    And the result's text has the line "GATE core: FALLA en tests"

  # mcp-acciones 5
  Scenario: mcp-acciones 5
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts" without the Co-Authored-By trailer
    When the agent calls the tool "gate" with the arguments "rol: core"
    Then the result's "ok" is "false"
    And the result's "codigo" is "1"
    And the result has no "paso"
    And the result's text has the line "GATE core: FALLA — el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)"

  # mcp-acciones 6
  Scenario: mcp-acciones 6
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And another role's gate holds the gate lock of core's checkout
    When the agent calls the tool "gate" with the arguments "rol: core"
    Then the result's "ok" is "false"
    And the result's "codigo" is "3"
    And the result's "bloqueado" is "true"

  # mcp-acciones 7
  Scenario: mcp-acciones 7
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    And the agent opened an MCP session in the subdirectory "docs"
    When the agent calls the tool "gate" with the arguments "rol: analyst"
    Then the result's "ok" is "true"
    And the tool "gates" gives the line "analyst: verde en {sha:analyst} · verde para next"

  # mcp-acciones 8
  Scenario: mcp-acciones 8
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And the agent opened an MCP session in a directory with no bdd-pipeline config, with BDD_PIPELINE_CONFIG set to "bdd-pipeline.config.json"
    When the agent calls the tool "gate" with the arguments "rol: core"
    Then the result's "ok" is "true"
    And the tool "gates" gives the line "core: verde en {sha:core} · verde para next"

  # mcp-acciones 9
  Scenario: mcp-acciones 9
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core" each committed a change with a green gate
    And acceptance and ui run in parallel, each in its own worktree
    And ui commits a change to "ui/a.ts"
    When the agent calls the tool "gate" with the arguments "rol: ui"
    Then the result's "ok" is "true"
    And the tool "gates" gives the line "ui: verde en {sha:ui} · verde para next"

  # mcp-acciones 10
  Scenario Outline: mcp-acciones 10
    When the agent calls the tool "start" with the arguments "<argumentos>"
    Then the server answers with the JSON-RPC error -32602
    And the error's message is "<mensaje>"

    # The usage carries the literal «<feature>», which only an Examples cell can hold.
    Examples:
      | argumentos                              | mensaje                                    |
      | feature: Mi_Feature, pedido: exportar   | uso: bdd-pipeline start <feature> [pedido] |
      | feature: mi--feature                    | uso: bdd-pipeline start <feature> [pedido] |
      | pedido: exportar                        | uso: bdd-pipeline start <feature> [pedido] |

  # mcp-acciones 11
  Scenario Outline: mcp-acciones 11
    When the agent calls the tool "<tool>" with the arguments "<argumentos>"
    Then the server answers with the JSON-RPC error -32602

    # A role outside the chain, a missing role, parameters of the wrong type.
    Examples:
      | tool  | argumentos                     |
      | gate  | rol: nadie                     |
      | gate  |                                |
      | gate  | rol: 3                         |
      | next  | opus: si                       |
      | start | feature: mi-feature, pedido: 7 |
      | audit | paquete: true                  |

  # mcp-acciones 12
  Scenario Outline: mcp-acciones 12
    Given the agent opened an MCP session in a directory with no bdd-pipeline config
    When the agent calls the tool "<tool>" with the arguments "<argumentos>"
    Then the server answers with the JSON-RPC error -32602
    And the error's message starts with "bdd-pipeline: no encontré bdd-pipeline.config.json"

    Examples:
      | tool  | argumentos                           |
      | next  |                                      |
      | start | feature: mi-feature, pedido: exportar |
      | sync  |                                      |

  # mcp-acciones 13
  Scenario: mcp-acciones 13
    When the agent calls the tool "skip" with the arguments "rol: cleaner"
    Then the result's "ok" is "false"
    And the result's "codigo" is "1"
    And the result's text has the line "SALTEAR cleaner: NO — roles.skippable no tiene una regla para cleaner"

  # mcp-acciones 14
  Scenario: mcp-acciones 14
    Given the config's "roles.skippable.cleaner.maxChangedLines" is "30"
    And the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core, acceptance, ui" each committed a change with a green gate
    When the agent calls the tool "skip" with the arguments "rol: cleaner"
    Then the result's "ok" is "true"
    And the result's text has a line starting with "SALTEAR cleaner: OK — "
    And the worktree's last commit says "By cleaner."
    And the tool "gates" gives the line "cleaner: verde en {sha:cleaner} · verde para next"

  # mcp-acciones 15
  Scenario: mcp-acciones 15
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    When the agent calls the tool "next"
    Then the result's "ok" is "true"
    And the result's "accion" is "rol"
    And the result's text has the line "SIGUIENTE: analyst"
    And the main checkout's timing record has an estimate for analyst
    And the result's text is exactly what "bdd-pipeline next" prints

  # mcp-acciones 16
  Scenario: mcp-acciones 16
    When the agent calls the tool "next"
    Then the result's "accion" is "sin-feature"

  # mcp-acciones 17
  Scenario: mcp-acciones 17
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    When the agent calls the tool "next" with the arguments "especificacion: true"
    Then the result's "accion" is "especificacion-completa"

  # mcp-acciones 18
  Scenario: mcp-acciones 18
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    When the agent calls the tool "next"
    Then the result's "accion" is "sync"

  # mcp-acciones 19
  Scenario Outline: mcp-acciones 19
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core" each committed a change with a green gate
    And acceptance and ui run in parallel, each in its own worktree
    And the roles "<roles>" each committed a change with a green gate
    When the agent calls the tool "next"
    Then the result's "accion" is "<accion>"

    Examples:
      | roles           | accion   |
      | acceptance      | paralelo |
      | acceptance, ui  | merge    |

  # mcp-acciones 20
  Scenario: mcp-acciones 20
    When the agent calls the tool "start" with the arguments "feature: mi-feature, pedido: quiero exportar a CSV"
    Then the result's "ok" is "true"
    And the result's "codigo" is "0"
    And the result's text has the line "Feature activa: mi-feature"
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"
    And the text of "docs/pipeline/paquetes/mi-feature.md" contains "- L1 ({today}): quiero exportar a CSV"

  # mcp-acciones 21
  Scenario: mcp-acciones 21
    Given the main checkout specifies the feature "otra"
    When the agent calls the tool "start" with the arguments "feature: mi-feature, pedido: exportar"
    Then the result's "ok" is "false"
    And the result's "codigo" is "1"
    And the result's text has the line "bdd-pipeline start: ya hay otra feature en especificación (otra); terminá su especificación y pedí next después del sync de la feature en curso antes de empezar mi-feature."

  # mcp-acciones 22
  Scenario Outline: mcp-acciones 22
    When the agent calls the tool "<tool>"
    Then the result's "ok" is "<ok>"
    And the result's "codigo" is "<codigo>"
    And the result's text is exactly what "<comando>" prints

    Examples:
      | tool   | ok    | codigo | comando             |
      | doctor | true  | 0      | bdd-pipeline doctor |
      | merge  | false | 1      | bdd-pipeline merge  |
      | sync   | false | 1      | bdd-pipeline sync   |

  # mcp-acciones 23
  Scenario: mcp-acciones 23
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core" each committed a change with a green gate
    When the agent calls the tool "reopen" with the arguments "rol: core"
    Then the result's "ok" is "true"
    And the result's text has a line starting with "REABIERTO: core desde "
    And the worktree's "tmp/reabierto" has the line "core"
