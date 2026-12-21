# mutation-stamp: sha256=6bcb63c4a71d2a13367f0a5303c5b4ecef32c43fba689e85ebb2e2790620c7e8
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:19:08.063154821Z","feature_name":"mcp-servidor","feature_path":"features/mcp-servidor.feature","background_hash":"2a4a285b543ec090a743aea0d0a8c8edefeca1f53002699cac6d7d43df74b342","implementation_hash":"sha256:990c8eb7be7a9655af71f6c5c066d0840af34f6a75840a9a75f0c29193993731","scenarios":[{"index":2,"name":"mcp-servidor 3","scenario_hash":"683b8a146d6a9c9f3775bae6ea39b57046cb5edef70a5b6c4dc9c670e26e162f","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:19:08.063154821Z"},{"index":3,"name":"mcp-servidor 4","scenario_hash":"b1de8095f4efce430986dc9b7b9e84031deba27cbc5132abbf473b8cdb6ca17a","mutation_count":7,"result":{"Total":7,"Killed":7,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:19:08.063154821Z"},{"index":8,"name":"mcp-servidor 9","scenario_hash":"b26bc8f1484daeeb339a913969e0f5c69b0e951b5146548fbd65721c1102ece4","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:19:08.063154821Z"},{"index":13,"name":"mcp-servidor 14","scenario_hash":"13940cf9c0c7ae012bafec2ca491ed43ac3a6ae24b9603166049e71cd6bc8a8d","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:19:08.063154821Z"}]}
# acceptance-mutation-manifest-end

Feature: mcp-servidor
  bdd-pipeline mcp is the MCP server an agent starts from its own config: it
  speaks JSON-RPC 2.0 over stdio, one JSON message per line, and only protocol
  messages reach its stdout.
  «The agent opened an MCP session in X» is one bdd-pipeline mcp process
  started in X that has already answered initialize (protocol version
  2025-06-18) and received notifications/initialized; the steps that follow
  talk to the last session opened.

  Background:
    Given a pipeline project that doctor finds healthy

  # mcp-servidor 1
  Scenario Outline: mcp-servidor 1
    When I run "bdd-pipeline mcp" with the options "<opciones>"
    Then the command exits with code 1
    And the output has the line "uso: bdd-pipeline mcp"

    Examples:
      | opciones  |
      | estado    |
      | --verbose |

  # mcp-servidor 2
  Scenario: mcp-servidor 2
    When I run "bdd-pipeline mcp"
    Then the command exits with code 0
    And the command printed nothing

  # mcp-servidor 3
  Scenario Outline: mcp-servidor 3
    When the agent opens an MCP session asking for the protocol version "<pedida>"
    Then the server answers initialize with the protocol version "<respondida>"
    And the server identifies itself as "bdd-pipeline" with the version of the tool's package.json
    And the server declares the capabilities "tools" and "resources"

    # Last row: a version the server does not support gets its newest one.
    Examples:
      | pedida     | respondida |
      | 2025-06-18 | 2025-06-18 |
      | 2025-03-26 | 2025-03-26 |
      | 2024-11-05 | 2024-11-05 |
      | 2099-01-01 | 2025-06-18 |

  # mcp-servidor 4
  Scenario Outline: mcp-servidor 4
    When the agent opens an MCP session asking for the protocol version "2025-06-18"
    Then the initialize instructions mention "<texto>"

    # The tools of the cycle, abort as the user's to run in the CLI, and the
    # user's approval of the specification («aprob»: aprobación, apruebe).
    Examples:
      | texto |
      | start |
      | next  |
      | gate  |
      | skip  |
      | sync  |
      | abort |
      | aprob |

  # mcp-servidor 5
  Scenario: mcp-servidor 5
    Given the agent opened an MCP session in the project
    When the agent sends a request with the method "ping"
    Then the server answers with an empty result

  # mcp-servidor 6
  Scenario Outline: mcp-servidor 6
    Given the agent opened an MCP session in the project
    When the agent sends a request with the method "<metodo>"
    Then the server answers with the JSON-RPC error -32601

    Examples:
      | metodo       |
      | prompts/list |
      | tools/borrar |

  # mcp-servidor 7
  Scenario: mcp-servidor 7
    Given the agent opened an MCP session in the project
    When the agent sends a line that is not valid JSON
    Then the server answers with the JSON-RPC error -32700
    And the server still answers a request with the method "ping"

  # mcp-servidor 8
  Scenario Outline: mcp-servidor 8
    Given the agent opened an MCP session in the project
    When the agent sends a notification with the method "<metodo>"
    Then the server sends no answer

    Examples:
      | metodo                    |
      | notifications/initialized |
      | notifications/cancelled   |
      | notifications/inventada   |

  # mcp-servidor 9
  Scenario Outline: mcp-servidor 9
    Given the agent opened an MCP session in the project
    When the agent calls the tool "<tool>"
    Then every line the server wrote to stdout is a JSON-RPC 2.0 message
    And the result's text has the line "<linea>"

    Examples:
      | tool   | linea                                 |
      | estado | === BDD Pipeline Status ===           |
      | doctor | --- Diagnóstico bdd-pipeline doctor --- |

  # mcp-servidor 10
  Scenario: mcp-servidor 10
    Given the agent opened an MCP session in the subdirectory "docs"
    When the agent calls the tool "estado"
    Then the result's text has the line "=== BDD Pipeline Status ==="

  # mcp-servidor 11
  Scenario: mcp-servidor 11
    Given the agent opened an MCP session in a directory with no bdd-pipeline config, with BDD_PIPELINE_CONFIG set to "bdd-pipeline.config.json"
    When the agent calls the tool "estado"
    Then the result's text has the line "=== BDD Pipeline Status ==="

  # mcp-servidor 12
  Scenario: mcp-servidor 12
    Given the agent opened an MCP session in a directory with no bdd-pipeline config
    When the agent lists the tools
    Then the tool list is exactly "estado, paquete, spec, gates, etas, progreso, next, gate, skip, reopen, merge, audit, doctor, start, sync"

  # mcp-servidor 13
  Scenario: mcp-servidor 13
    Given the agent opened an MCP session in a directory with no bdd-pipeline config
    When the agent lists the resources
    Then the resource list is exactly "bdd-pipeline://estado, bdd-pipeline://paquete, bdd-pipeline://spec, bdd-pipeline://gates, bdd-pipeline://etas"

  # mcp-servidor 14
  Scenario Outline: mcp-servidor 14
    Given the agent opened an MCP session in a directory with no bdd-pipeline config
    When the agent calls the tool "<tool>"
    Then the server answers with a JSON-RPC error
    And the error's message starts with "bdd-pipeline: no encontré bdd-pipeline.config.json"

    Examples:
      | tool   |
      | estado |
      | gates  |

  # mcp-servidor 15
  Scenario: mcp-servidor 15
    Given the agent opened an MCP session in a directory with no bdd-pipeline config
    When the agent reads the resource "bdd-pipeline://estado"
    Then the server answers with a JSON-RPC error
    And the error's message starts with "bdd-pipeline: no encontré bdd-pipeline.config.json"
