Feature: install-antigravity
  install --agent antigravity writes Antigravity's files under .agents/: the
  role agents in .agents/agents/<rol>.md, each with its own Stop hook in its
  frontmatter (the role fixed in the command), and the MCP entry
  mcpServers.bdd-pipeline in .agents/mcp_config.json. It writes no
  .agents/hooks.json and nothing under the user's home.
  The project's hook config has timeout 1800 and a statusMessage.
  «The launcher under test» is the bdd-pipeline file of the checkout under
  test. «The HOME of the run» is the HOME the step gave install. A JSON value
  in a step compares as JSON data, not as text. A path «a.b.c» walks the keys
  of a JSON file. «The Stop hook in the frontmatter» is the one command hook
  the role file declares for Antigravity's Stop event.

  Background:
    Given a pipeline project that doctor finds healthy

  # install-antigravity 1
  Scenario: install-antigravity 1
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the frontmatter of ".agents/agents/core.md" has "name" set to "core"
    And the frontmatter of ".agents/agents/core.md" has no "effort"
    And the frontmatter of ".agents/agents/core.md" has no "omitClaudeMd"
    And the frontmatter of ".agents/agents/core.md" declares exactly one hook, for the event "Stop"

  # install-antigravity 2
  Scenario Outline: install-antigravity 2
    Given the config's "agents.roles.core.model" is "<modelo>"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the frontmatter of ".agents/agents/core.md" has "model" set to "<nivel>"

    Examples:
      | modelo             | nivel   |
      | claude-opus-5-5    | pro     |
      | opus               | pro     |
      | gemini-3-pro       | pro     |
      | gemini-3-pro-flash | pro     |
      | claude-sonnet-5-5  | flash   |
      | claude-haiku-4-5   | flash   |
      | gemini-3-flash     | flash   |
      | inherit            | inherit |
      | gpt-5              | inherit |

  # install-antigravity 3
  Scenario Outline: install-antigravity 3
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And the Stop hook in the frontmatter of "<archivo>" runs "hook --agent antigravity --rol <rol>" with the absolute path of the launcher under test
    And the Stop hook in the frontmatter of "<archivo>" has the timeout "1800"
    And the Stop hook in the frontmatter of "<archivo>" has no "statusMessage"

    Examples:
      | rol            | archivo                          |
      | analyst        | .agents/agents/analyst.md        |
      | gherkin-writer | .agents/agents/gherkin-writer.md |
      | core           | .agents/agents/core.md           |
      | acceptance     | .agents/agents/acceptance.md     |
      | qa             | .agents/agents/qa.md             |

  # install-antigravity 4
  Scenario: install-antigravity 4
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And the Stop hook in the frontmatter of ".agents/agents/core.md" runs "hook --agent antigravity --rol core" with a launcher that does not contain the HOME of the run
    And the text of ".agents/agents/core.md" does not contain the HOME of the run

  # install-antigravity 5
  Scenario Outline: install-antigravity 5
    Given the config's "hook.timeout" is "<timeout>"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the Stop hook in the frontmatter of ".agents/agents/core.md" has the timeout "<timeout>"

    Examples:
      | timeout |
      | 600     |

  # install-antigravity 6
  Scenario: install-antigravity 6
    Given the config has no "hook.timeout"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the Stop hook in the frontmatter of ".agents/agents/core.md" has no "timeout"

  # install-antigravity 7
  Scenario: install-antigravity 7
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And ".agents/hooks.json" does not exist

  # install-antigravity 8
  Scenario: install-antigravity 8
    Given the file ".agents/hooks.json" contains "{ roto"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the command left ".agents/hooks.json" unchanged

  # install-antigravity 9
  Scenario Outline: install-antigravity 9
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And the JSON of ".agents/mcp_config.json" has "<argumentos>" at "mcpServers.bdd-pipeline.args"
    And the text of ".agents/mcp_config.json" does not contain the HOME of the run

    Examples:
      | argumentos |
      | ["mcp"]    |

  # install-antigravity 10
  Scenario: install-antigravity 10
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".agents/mcp_config.json" declares the server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"
    And nothing was written under the HOME of the run

  # install-antigravity 11
  Scenario Outline: install-antigravity 11
    Given the file ".agents/mcp_config.json" contains "<antes>"
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".agents/mcp_config.json" declares the server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"
    And the JSON of ".agents/mcp_config.json" has "<otro>" at "mcpServers.otro"
    And the JSON of ".agents/mcp_config.json" has "<nota>" at "nota"
    And the last output line is "escrito .agents/mcp_config.json"

    Examples:
      | antes                                                                                                          | otro                     | nota       |
      | {"nota": "no tocar", "mcpServers": {"otro": {"command": "otro-mcp"}, "bdd-pipeline": {"command": "/viejo/bdd-pipeline"}}} | {"command": "otro-mcp"}  | "no tocar" |

  # install-antigravity 12
  Scenario: install-antigravity 12
    Given the file ".agents/mcp_config.json" contains "{ roto"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline: {dir}/.agents/mcp_config.json no es JSON válido, no lo toco: "
    And no file of the project or its worktree changed

  # install-antigravity 13
  Scenario: install-antigravity 13
    Given the file ".agents/agents/core.md" contains "contenido del usuario"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the text of ".agents/agents/core.md" does not contain "contenido del usuario"
    And the output has the line "escrito .agents/agents/core.md"
