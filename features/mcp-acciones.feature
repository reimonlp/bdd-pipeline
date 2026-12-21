# mutation-stamp: sha256=ca10a52414a9e3aa25af2c5ad0348df02549e27b61379bebd9fd6b27e9245303
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:18:33.925160471Z","feature_name":"mcp-acciones","feature_path":"features/mcp-acciones.feature","background_hash":"731c6f6bc8806cafc46890e9401141eb4a2475ed90a79404a750075343f945fe","implementation_hash":"sha256:66460105af62dbca0ddab9d2232a151699c6491c8b4678637d87c49a9648c042","scenarios":[{"index":9,"name":"mcp-acciones 10","scenario_hash":"1911d737e42e98b398cd4ab170c0995bab40ac50812009fd4a7f7ee6da3da37f","mutation_count":5,"result":{"Total":5,"Killed":5,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:33.925160471Z"},{"index":10,"name":"mcp-acciones 11","scenario_hash":"2589b07c16ea31f2e4a16a56bc397c63502ddf71d4b6ca2b4645a9d6d7867626","mutation_count":11,"result":{"Total":11,"Killed":11,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:33.925160471Z"},{"index":11,"name":"mcp-acciones 12","scenario_hash":"94d329c0c8ab311bb5e3a6ca672ad37722339314c22e981d7ba2b7ead6b43dff","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:33.925160471Z"},{"index":18,"name":"mcp-acciones 19","scenario_hash":"e475de661bc2680b002685b540b2fb2cc6ac772242edfb020285c1e80ad969a4","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:33.925160471Z"},{"index":21,"name":"mcp-acciones 22","scenario_hash":"80ed063aa18bc1ca51f9012c84e45822a8c2e99d95da4a75df75a50a2bb023c4","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:33.925160471Z"}]}
# acceptance-mutation-manifest-end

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
