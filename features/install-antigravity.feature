# mutation-stamp: sha256=df3c70784b4163464e6aec65ee509df6a7fbc66eeba53a3fbee380d0f178bdd6
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:11:36.220396281Z","feature_name":"install-antigravity","feature_path":"features/install-antigravity.feature","background_hash":"2a4a285b543ec090a743aea0d0a8c8edefeca1f53002699cac6d7d43df74b342","implementation_hash":"sha256:20e628a747315b2fe701ee1f5087219dae67985d6b234872b16935d87adba98a","scenarios":[{"index":0,"name":"install-antigravity 1","scenario_hash":"b7a4cdc70791e41dd9174bc5607f4b48408cbf22333151d4102decdaec04c4b9","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":1,"name":"install-antigravity 2","scenario_hash":"d5af89a5a8e24a4dd5e5c8ed95234e4029db8883bc4a0897b6961ed569aaa30c","mutation_count":11,"result":{"Total":11,"Killed":11,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":2,"name":"install-antigravity 3","scenario_hash":"10afa4f762e1c346e73aaef01eb6751e42a7f9c50d4c53c45a7cea1f84c29948","mutation_count":8,"result":{"Total":8,"Killed":8,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":3,"name":"install-antigravity 4","scenario_hash":"a20b6f0816aef24a4fd2193b69fe8f7031d309303e3c0978f01b1c924f0f11a0","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":5,"name":"install-antigravity 6","scenario_hash":"650a4cd5c97483b159fd98c8670cb078a1ba3085fa8cbfa50d81cefe422be94e","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":8,"name":"install-antigravity 9","scenario_hash":"e6c58c42f0b31ca518ab10879349fc49bc548459e75557c116eb98345d2adcb0","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":9,"name":"install-antigravity 10","scenario_hash":"7e4a3e71f77e8da2c2bb60b700f9e52830c4376b813221c3e0f25f7a23111b0b","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":10,"name":"install-antigravity 11","scenario_hash":"f104e21828182f5e9f6f1302daf2ed0a21b00d451091e350b2e08d4fa07c727e","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":12,"name":"install-antigravity 13","scenario_hash":"5cb1822604c35e930bf53a9530831befcb2af5c40662b9af7c5c93c179c0c26b","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":13,"name":"install-antigravity 14","scenario_hash":"90100d0aea9b17d330e16a427ef1528277faced7f8fcd871c10ac142439d4ad1","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"},{"index":15,"name":"install-antigravity 16","scenario_hash":"76e747d7aabd1350f8cbd77ba6b0ebcf2cb705198c91e93e523649f1d5736a61","mutation_count":10,"result":{"Total":10,"Killed":10,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:36.220396281Z"}]}
# acceptance-mutation-manifest-end

Feature: install-antigravity
  install --agent antigravity writes Antigravity's files under .agents/: the
  role agents in .agents/agents/<rol>.md, one Stop hook file per role in
  .agents/hooks/<rol>.json (the role fixed in the command), which the role's
  agent names by its path, and the MCP entry mcpServers.bdd-pipeline in
  .agents/mcp_config.json. It neither reads nor writes .agents/hooks.json,
  and writes nothing under the user's home.
  Antigravity ignores without a message a hook written in the frontmatter
  itself or nested in a «hooks» list, and cuts at 30 s a hook with no
  timeout: the exact shape of these files is what makes the gate run.
  A role agent with no «tools» can neither edit files nor run commands, and
  one with a name Antigravity does not know does not start.
  The project's hook config has timeout 1800 and a statusMessage.
  «The launcher under test» is the bdd-pipeline file of the checkout under
  test; {launcher} in an expected value is its absolute path. «The HOME of
  the run» is the HOME the step gave install. A JSON value in a step compares
  as JSON data, not as text; «$HOME» in it is literal text. A path «a.b.0»
  walks the keys of a JSON file and the positions of its lists, from 0.

  Background:
    Given a pipeline project that doctor finds healthy

  # install-antigravity 1
  Scenario Outline: install-antigravity 1
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the frontmatter of ".agents/agents/core.md" has exactly the keys "<claves>"

    Examples:
      | claves                                             |
      | name, description, model, tools, mcpServers, hooks |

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
    And the frontmatter of ".agents/agents/<rol>.md" has "hooks" set to the list "../hooks/<rol>.json"
    And the JSON of ".agents/hooks/<rol>.json" is exactly "<contenido>"

    Examples:
      | rol            | contenido                                                                                                                                 |
      | analyst        | {"bdd-pipeline": {"Stop": [{"type": "command", "command": "{launcher} hook --agent antigravity --rol analyst", "timeout": 1800}]}}        |
      | gherkin-writer | {"bdd-pipeline": {"Stop": [{"type": "command", "command": "{launcher} hook --agent antigravity --rol gherkin-writer", "timeout": 1800}]}} |
      | core           | {"bdd-pipeline": {"Stop": [{"type": "command", "command": "{launcher} hook --agent antigravity --rol core", "timeout": 1800}]}}           |
      | qa             | {"bdd-pipeline": {"Stop": [{"type": "command", "command": "{launcher} hook --agent antigravity --rol qa", "timeout": 1800}]}}             |

  # install-antigravity 4
  Scenario Outline: install-antigravity 4
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And the text of ".agents/hooks/<rol>.json" does not contain the HOME of the run
    And the command at "bdd-pipeline.Stop.0.command" of ".agents/hooks/<rol>.json", run in a shell, runs the launcher under the user's HOME with the arguments "hook --agent antigravity --rol <rol>"

    Examples:
      | rol     |
      | analyst |
      | core    |

  # install-antigravity 5
  Scenario Outline: install-antigravity 5
    Given the config's "hook.timeout" is "<timeout>"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the JSON of ".agents/hooks/core.json" has "<timeout>" at "bdd-pipeline.Stop.0.timeout"

    Examples:
      | timeout |
      | 600     |

  # install-antigravity 6
  Scenario Outline: install-antigravity 6
    Given the config has no "hook.timeout"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the JSON of ".agents/hooks/core.json" has "<timeout>" at "bdd-pipeline.Stop.0.timeout"

    Examples:
      | timeout |
      | 1800    |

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
    And the JSON of ".agents/mcp_config.json" has "<entrada>" at "mcpServers.bdd-pipeline"

    Examples:
      | entrada                                                              |
      | {"command": "sh", "args": ["-c", "exec \"$HOME/bdd-pipeline\" mcp"]} |

  # install-antigravity 10
  Scenario Outline: install-antigravity 10
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to a directory that does not hold the launcher under test
    Then the command exits with code 0
    And the JSON of ".agents/mcp_config.json" has "<entrada>" at "mcpServers.bdd-pipeline"
    And nothing was written under the HOME of the run

    Examples:
      | entrada                                    |
      | {"command": "{launcher}", "args": ["mcp"]} |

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
      | antes                                                                                                                     | otro                    | nota       |
      | {"nota": "no tocar", "mcpServers": {"otro": {"command": "otro-mcp"}, "bdd-pipeline": {"command": "/viejo/bdd-pipeline"}}} | {"command": "otro-mcp"} | "no tocar" |

  # install-antigravity 12
  Scenario: install-antigravity 12
    Given the file ".agents/mcp_config.json" contains "{ roto"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline: {dir}/.agents/mcp_config.json no es JSON válido, no lo toco: "
    And no file of the project or its worktree changed

  # install-antigravity 13
  Scenario Outline: install-antigravity 13
    Given the file "<archivo>" contains "contenido del usuario"
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the text of "<archivo>" does not contain "contenido del usuario"
    And the output has the line "escrito <archivo>"

    Examples:
      | archivo                 |
      | .agents/agents/core.md  |
      | .agents/hooks/core.json |

  # install-antigravity 14
  Scenario Outline: install-antigravity 14
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the only MCP server in the frontmatter of "<archivo>" is "bdd-pipeline", with the command and the arguments it has in ".agents/mcp_config.json"
    And that server's disabled tools are exactly "next, skip, reopen, merge, audit, doctor, start, sync"
    And that server's disabled tools include none of "estado, paquete, spec, gates, etas, progreso, gate"

    Examples:
      | archivo                          |
      | .agents/agents/analyst.md        |
      | .agents/agents/gherkin-writer.md |
      | .agents/agents/core.md           |
      | .agents/agents/qa.md             |

  # install-antigravity 15
  Scenario: install-antigravity 15
    When I run "bdd-pipeline install" with the options "--agent antigravity" and HOME set to the directory of the launcher under test
    Then the command exits with code 0
    And the only MCP server in the frontmatter of ".agents/agents/core.md" is "bdd-pipeline", with the command and the arguments it has in ".agents/mcp_config.json"
    And the text of ".agents/agents/core.md" does not contain the HOME of the run

  # install-antigravity 16
  Scenario Outline: install-antigravity 16
    When I run "bdd-pipeline install" with the options "--agent antigravity"
    Then the command exits with code 0
    And the frontmatter of "<archivo>" has "tools" set to the list "read_file, edit_file, write_file, run_command, send_message, grep_search, list_dir"

    Examples:
      | archivo                          |
      | .agents/agents/analyst.md        |
      | .agents/agents/spec-writer.md    |
      | .agents/agents/gherkin-writer.md |
      | .agents/agents/core.md           |
      | .agents/agents/acceptance.md     |
      | .agents/agents/ui.md             |
      | .agents/agents/cleaner.md        |
      | .agents/agents/architect.md      |
      | .agents/agents/hardener.md       |
      | .agents/agents/qa.md             |
