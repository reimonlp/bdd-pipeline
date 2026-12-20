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
