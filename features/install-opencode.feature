Feature: install-opencode
  install --agent opencode writes OpenCode's files under .opencode/: the role
  agents in .opencode/agents/<rol>.md, the stop plugin
  .opencode/plugins/bdd-pipeline.ts and the MCP entry
  mcp.servers.bdd-pipeline in .opencode/opencode.json (or in
  .opencode/opencode.jsonc when only that one exists).
  A role agent has no model, so the role uses the session's, unless the
  optional agents.opencodeModels names one for the role: it is written as it
  is. agents.roles.<rol>.model and effort do not reach these files (the
  project's agents.roles.core is { "model": "claude-opus-5-5", "effort":
  "medium" }) and the project has no agents.opencodeModels.
  «The launcher under test» is the bdd-pipeline file of the checkout under
  test. «The HOME of the run» is the HOME the step gave install. A JSON value
  in a step (a list, an object, a quoted string, a number) compares as JSON
  data, not as text; «{env:HOME}» in it is literal text, OpenCode's own
  expansion. A path «a.b.c» walks the keys of a JSON file.

  Background:
    Given a pipeline project that doctor finds healthy

  # install-opencode 1
  Scenario Outline: install-opencode 1
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the frontmatter of "<archivo>" has exactly the keys "name, description, mode, permissions"
    And the frontmatter of "<archivo>" has "mode" set to "subagent"

    Examples:
      | archivo                     |
      | .opencode/agents/analyst.md |
      | .opencode/agents/core.md    |
      | .opencode/agents/qa.md      |

  # install-opencode 2
  Scenario Outline: install-opencode 2
    Given the config's "agents.opencodeModels" is "<modelos>"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the frontmatter of ".opencode/agents/<rol>.md" has exactly the keys "name, description, mode, model, permissions"
    And the frontmatter of ".opencode/agents/<rol>.md" has "model" set to "<modelo>"

    Examples:
      | modelos                                                    | rol     | modelo                                 |
      | {"core": "openai/gpt-5"}                                   | core    | openai/gpt-5                           |
      | {"core": "openai/gpt-5#high"}                              | core    | openai/gpt-5#high                      |
      | {"core": "openrouter/anthropic/claude-sonnet-5-5"}         | core    | openrouter/anthropic/claude-sonnet-5-5 |
      | {"analyst": "google/gemini-3-pro", "core": "openai/gpt-5"} | analyst | google/gemini-3-pro                    |

  # install-opencode 3
  Scenario Outline: install-opencode 3
    Given the config's "agents.roles.core.model" is "<modelo>"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the frontmatter of ".opencode/agents/core.md" has exactly the keys "name, description, mode, permissions"

    Examples:
      | modelo                    |
      | claude-sonnet-5-5         |
      | anthropic/claude-opus-5-5 |
      | gemini-3-pro              |
      | opus                      |

  # install-opencode 4
  Scenario Outline: install-opencode 4
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And ".opencode/opencode.json" declares the local OpenCode server "bdd-pipeline" with the command "<comando>"

    Examples:
      | comando                            |
      | ["{env:HOME}/bdd-pipeline", "mcp"] |

  # install-opencode 5
  Scenario: install-opencode 5
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".opencode/opencode.json" declares the local OpenCode server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"

  # install-opencode 6
  Scenario Outline: install-opencode 6
    Given the file ".opencode/opencode.json" contains "<antes>"
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".opencode/opencode.json" declares the local OpenCode server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"
    And the JSON of ".opencode/opencode.json" has "<tema>" at "theme"
    And the JSON of ".opencode/opencode.json" has "<espera>" at "mcp.timeout"
    And the JSON of ".opencode/opencode.json" has "<otro>" at "mcp.servers.otro"

    Examples:
      | antes                                                                                                            | tema       | espera | otro                                       |
      | {"theme": "opencode", "mcp": {"timeout": 5000, "servers": {"otro": {"type": "local", "command": ["otro-mcp"]}}}} | "opencode" | 5000   | {"type": "local", "command": ["otro-mcp"]} |

  # install-opencode 7
  Scenario Outline: install-opencode 7
    Given the file ".opencode/opencode.json" contains "<antes>"
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".opencode/opencode.json" declares the local OpenCode server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"
    And the last output line is "escrito .opencode/opencode.json"

    Examples:
      | antes                                                                             |
      | {"mcp": {"servers": {"bdd-pipeline": {"type": "remote", "url": "http://viejo"}}}} |

  # install-opencode 8
  Scenario Outline: install-opencode 8
    Given the file ".opencode/opencode.jsonc" contains "<antes>"
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And ".opencode/opencode.jsonc" declares the local OpenCode server "bdd-pipeline" with the absolute path of the launcher under test and the arguments "mcp"
    And the JSON of ".opencode/opencode.jsonc" has "<tema>" at "theme"
    And ".opencode/opencode.json" does not exist
    And the last output line is "escrito .opencode/opencode.jsonc"

    Examples:
      | antes                 | tema       |
      | {"theme": "opencode"} | "opencode" |

  # install-opencode 9
  Scenario Outline: install-opencode 9
    Given the file ".opencode/opencode.jsonc" contains "<antes>"
    And the file ".opencode/opencode.json" contains "{}"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the command left ".opencode/opencode.jsonc" unchanged
    And the last output line is "escrito .opencode/opencode.json"

    Examples:
      | antes                |
      | { /* comentario */ } |

  # install-opencode 10
  Scenario Outline: install-opencode 10
    Given the file "<archivo>" contains "<contenido>"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline: {dir}/<archivo> no es JSON válido, no lo toco: "
    And no file of the project or its worktree changed

    Examples:
      | archivo                  | contenido            |
      | .opencode/opencode.json  | { roto               |
      | .opencode/opencode.jsonc | { /* comentario */ } |

  # install-opencode 11
  Scenario: install-opencode 11
    Given the files "opencode.json, opencode.jsonc" each contain "{ roto"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the command changed only files under ".opencode/"
    And the last output line is "escrito .opencode/opencode.json"

  # install-opencode 12
  Scenario: install-opencode 12
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to the parent of the launcher's directory
    Then the command exits with code 0
    And the text of ".opencode/plugins/bdd-pipeline.ts" contains the launcher's path relative to the HOME of the run
    And the text of ".opencode/plugins/bdd-pipeline.ts" does not contain the HOME of the run

  # install-opencode 13
  Scenario: install-opencode 13
    When I run "bdd-pipeline install" with the options "--agent opencode" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And the text of ".opencode/plugins/bdd-pipeline.ts" contains the absolute path of the launcher under test

  # install-opencode 14
  Scenario Outline: install-opencode 14
    Given the file "<archivo>" contains "contenido del usuario"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the text of "<archivo>" does not contain "contenido del usuario"
    And the output has the line "escrito <archivo>"

    Examples:
      | archivo                           |
      | .opencode/plugins/bdd-pipeline.ts |
      | .opencode/agents/core.md          |

  # install-opencode 15
  Scenario: install-opencode 15
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And ".opencode/package.json" does not exist
    And ".opencode/node_modules" does not exist
    And "package.json" does not exist

  # install-opencode 16
  Scenario Outline: install-opencode 16
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the permissions of "<archivo>" are exactly one entry with the resource "*" and the effect "deny" for each action of "bdd-pipeline_next, bdd-pipeline_skip, bdd-pipeline_reopen, bdd-pipeline_merge, bdd-pipeline_audit, bdd-pipeline_doctor, bdd-pipeline_start, bdd-pipeline_sync"
    And the permissions of "<archivo>" name none of the actions "bdd-pipeline_estado, bdd-pipeline_paquete, bdd-pipeline_spec, bdd-pipeline_gates, bdd-pipeline_etas, bdd-pipeline_progreso, bdd-pipeline_gate"

    Examples:
      | archivo                            |
      | .opencode/agents/analyst.md        |
      | .opencode/agents/gherkin-writer.md |
      | .opencode/agents/core.md           |
      | .opencode/agents/qa.md             |

  # install-opencode 17
  Scenario Outline: install-opencode 17
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And ".opencode/plugins/bdd-pipeline.ts" loads in Node with no package installed, and its default export has the id "<id>" and a setup function

    Examples:
      | id           |
      | bdd-pipeline |

  # install-opencode 18
  Scenario Outline: install-opencode 18
    Given the config's "agents.opencodeModels" is "<modelos>"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 0
    And the frontmatter of ".opencode/agents/core.md" has exactly the keys "name, description, mode, permissions"

    Examples:
      | modelos                     |
      | {"analyst": "openai/gpt-5"} |
      | {}                          |

  # install-opencode 19
  Scenario Outline: install-opencode 19
    Given the config's "agents.opencodeModels" is "<modelos>"
    When I run "bdd-pipeline install" with the options "--agent opencode"
    Then the command exits with code 1
    And the output has the line "<mensaje>"
    And no file of the project or its worktree changed

    Examples:
      | modelos                                      | mensaje                                                                                                        |
      | {"revisor": "openai/gpt-5"}                  | bdd-pipeline: agents.opencodeModels.revisor: revisor no está en roles.specification ni en roles.implementation |
      | {"core": "gpt-5"}                            | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | {"core": "openai/"}                          | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | {"core": "/gpt-5"}                           | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | {"core": "openai/gpt 5"}                     | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | {"core": 5}                                  | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | {"analyst": "openai/gpt-5", "core": "gpt-5"} | bdd-pipeline: agents.opencodeModels.core tiene que ser "<proveedor>/<modelo>", el nombre exacto de OpenCode    |
      | openai/gpt-5                                 | bdd-pipeline: agents.opencodeModels tiene que ser un objeto <rol> → "<proveedor>/<modelo>"                     |
      | ["openai/gpt-5"]                             | bdd-pipeline: agents.opencodeModels tiene que ser un objeto <rol> → "<proveedor>/<modelo>"                     |
      | 5                                            | bdd-pipeline: agents.opencodeModels tiene que ser un objeto <rol> → "<proveedor>/<modelo>"                     |
