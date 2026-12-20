Feature: install-mcp
  Besides the role agents and the SubagentStop hook, install writes the MCP
  server's entry in the project's .mcp.json, touching nothing else in that
  file, and the role agents list the server's reads and its gate among their
  tools.
  «The launcher under test» is the bdd-pipeline file of the checkout under
  test; «running the launcher under test» accepts either way of writing it
  (${HOME}/… or its absolute path). «The last output line» is the last line
  that is not empty.

  Background:
    Given a pipeline project that doctor finds healthy

  # install-mcp 1
  Scenario: install-mcp 1
    When I run "bdd-pipeline install" with HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And ".mcp.json" declares the server "bdd-pipeline" with the command "${HOME}/bdd-pipeline" and the arguments "mcp"
    And the last output line is "escrito .mcp.json"

  # install-mcp 2
  Scenario: install-mcp 2
    When I run "bdd-pipeline install" with HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".mcp.json" declares the server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"

  # install-mcp 3
  Scenario: install-mcp 3
    Given ".mcp.json" already declares the server "otro" with the command "otro-mcp"
    And ".mcp.json" already has the top-level key "comentario" with the text "no tocar"
    When I run "bdd-pipeline install" with HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And ".mcp.json" declares the server "bdd-pipeline" with the command "${HOME}/bdd-pipeline" and the arguments "mcp"
    And ".mcp.json" still declares the server "otro" with the command "otro-mcp"
    And ".mcp.json" still has the top-level key "comentario" with the text "no tocar"

  # install-mcp 4
  Scenario: install-mcp 4
    Given ".mcp.json" already declares the server "bdd-pipeline" with the command "/viejo/bdd-pipeline"
    When I run "bdd-pipeline install" with HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And ".mcp.json" declares the server "bdd-pipeline" with the command "${HOME}/bdd-pipeline" and the arguments "mcp"
    And the last output line is "escrito .mcp.json"

  # install-mcp 5
  Scenario: install-mcp 5
    Given the file ".mcp.json" contains "{ roto"
    When I run "bdd-pipeline install"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline: {dir}/.mcp.json no es JSON válido, no lo toco: "
    And no file of the project or its worktree changed

  # install-mcp 6
  Scenario: install-mcp 6
    Given "bdd-pipeline install" has already run once
    When I run "bdd-pipeline install"
    Then the command exits with code 0
    And the last output line is "sin cambios .mcp.json"
    And the output does not contain "escrito"
    And no file of the project or its worktree changed

  # install-mcp 7
  Scenario Outline: install-mcp 7
    When I run "bdd-pipeline install"
    Then the tools line of "<agente>" lists exactly the bdd-pipeline tools "mcp__bdd-pipeline__estado, mcp__bdd-pipeline__paquete, mcp__bdd-pipeline__spec, mcp__bdd-pipeline__gates, mcp__bdd-pipeline__etas, mcp__bdd-pipeline__progreso, mcp__bdd-pipeline__gate"

    Examples:
      | agente                          |
      | .claude/agents/analyst.md       |
      | .claude/agents/spec-writer.md   |
      | .claude/agents/gherkin-writer.md |
      | .claude/agents/core.md          |
      | .claude/agents/acceptance.md    |
      | .claude/agents/ui.md            |
      | .claude/agents/cleaner.md       |
      | .claude/agents/architect.md     |
      | .claude/agents/hardener.md      |
      | .claude/agents/qa.md            |

  # install-mcp 8
  Scenario: install-mcp 8
    When I run "bdd-pipeline init" with the options "--force --install"
    Then the command exits with code 0
    And ".mcp.json" declares the server "bdd-pipeline" running the launcher under test with the arguments "mcp"
