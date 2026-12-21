# mutation-stamp: sha256=79aa7ec87701f70f472819346b0862a85e25e49ba5afb44160349157adbc463f
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:11:12.933428023Z","feature_name":"install-agente","feature_path":"features/install-agente.feature","background_hash":"2a4a285b543ec090a743aea0d0a8c8edefeca1f53002699cac6d7d43df74b342","implementation_hash":"sha256:0efe06b6e1182194bc6e76dbf93a08215bdfcc5bbf8aaf6c4648c520d0c93d49","scenarios":[{"index":1,"name":"install-agente 2","scenario_hash":"f4f566355976ad1e5b598fbe03af9e9ec76bf54830ca1fb0133974b1767c1170","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":2,"name":"install-agente 3","scenario_hash":"94d2aa0300aa45f9c31985bd4096886fda799c380f71db60711103e77051af20","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":3,"name":"install-agente 4","scenario_hash":"14dd2f121106612e1bec56869dbccce9ff397905bf2ea0b6cda3746a3ba16af8","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":4,"name":"install-agente 5","scenario_hash":"933d3e9897a00bb1649a1c6ba79cf7e242e42aa254b2fa3f9e29b5b0ea4f8cd9","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":5,"name":"install-agente 6","scenario_hash":"964a26e2f0cd7ea72547647b8470209d212f5d0d389868f63b46b04ed0eca8dc","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":6,"name":"install-agente 7","scenario_hash":"889af20cfa0e26bda4f910b89ab37aca4aac95c5632a9b860a6bf8dc6a2ae4d4","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":8,"name":"install-agente 9","scenario_hash":"487dd68f5d044bf77bd2d047081f868e09954ae9e6219bd8c9060ec3b1e9b2ce","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":9,"name":"install-agente 10","scenario_hash":"b5c6c81104ecd04d1f25c44cb04610a28527430b9b719193baa6e906280370ff","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":10,"name":"install-agente 11","scenario_hash":"1bdb2b382e4845b0d93aa0c72036963848c7b28b5bc1f5027a6fa7a36dc86296","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":11,"name":"install-agente 12","scenario_hash":"be843bc3266c18d09b0bf473591dd12b98e7e4b18aa2d89b5ba1bb89df6ea4df","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"},{"index":12,"name":"install-agente 13","scenario_hash":"ddd10f254138fe8bc35732b3f09b56d2cab0c37cd25aa333834612e487a52344","mutation_count":8,"result":{"Total":8,"Killed":8,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:12.933428023Z"}]}
# acceptance-mutation-manifest-end

Feature: install-agente
  install --agent installs the pipeline's access (the role agents, the gate
  at stop and the MCP server's entry) for one agent per run: Claude Code,
  OpenCode or Antigravity. Without --agent it is install --agent claude. Each
  agent's files live where that agent looks for them, under the project root,
  and a run for one agent never reads, writes or deletes another agent's
  files.
  The project has the roles analyst, spec-writer and gherkin-writer
  (specification) and core, acceptance, ui, cleaner, architect, hardener and
  qa (implementation), with paths.agents ".claude/agents" and the overlay
  directory "bdd-pipeline/agents".
  A list of files or path prefixes in a step is comma-separated. «Changed»
  means written, created or deleted.

  Background:
    Given a pipeline project that doctor finds healthy

  # install-agente 1
  Scenario Outline: install-agente 1
    When I run "bdd-pipeline install" with the options "<opciones>"
    Then the command exits with code 1
    And the output has the line "uso: bdd-pipeline install [--agent claude|opencode|antigravity]"
    And no file of the project or its worktree changed

    Examples:
      | opciones                        |
      | --agent                         |
      | --agent cursor                  |
      | --agent opencode --agent claude |
      | --agent claude --agent claude   |
      | --agent opencode extra          |
      | --otra                          |
      | opencode                        |

  # install-agente 2
  Scenario Outline: install-agente 2
    When I run "bdd-pipeline install" with the options "<opciones>"
    Then the command exits with code 0
    And the output lists, in this order, with "escrito", exactly the files "<archivos>"

    Examples:
      | opciones            | archivos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
      | --agent claude      | .claude/agents/analyst.md, .claude/agents/spec-writer.md, .claude/agents/gherkin-writer.md, .claude/agents/core.md, .claude/agents/acceptance.md, .claude/agents/ui.md, .claude/agents/cleaner.md, .claude/agents/architect.md, .claude/agents/hardener.md, .claude/agents/qa.md, .claude/settings.json, .mcp.json                                                                                                                                                                                                                                                                                    |
      | --agent opencode    | .opencode/agents/analyst.md, .opencode/agents/spec-writer.md, .opencode/agents/gherkin-writer.md, .opencode/agents/core.md, .opencode/agents/acceptance.md, .opencode/agents/ui.md, .opencode/agents/cleaner.md, .opencode/agents/architect.md, .opencode/agents/hardener.md, .opencode/agents/qa.md, .opencode/plugins/bdd-pipeline.ts, .opencode/opencode.json                                                                                                                                                                                                                                      |
      | --agent antigravity | .agents/agents/analyst.md, .agents/agents/spec-writer.md, .agents/agents/gherkin-writer.md, .agents/agents/core.md, .agents/agents/acceptance.md, .agents/agents/ui.md, .agents/agents/cleaner.md, .agents/agents/architect.md, .agents/agents/hardener.md, .agents/agents/qa.md, .agents/hooks/analyst.json, .agents/hooks/spec-writer.json, .agents/hooks/gherkin-writer.json, .agents/hooks/core.json, .agents/hooks/acceptance.json, .agents/hooks/ui.json, .agents/hooks/cleaner.json, .agents/hooks/architect.json, .agents/hooks/hardener.json, .agents/hooks/qa.json, .agents/mcp_config.json |

  # install-agente 3
  Scenario Outline: install-agente 3
    Given "bdd-pipeline <antes>" has already run once
    When I run "bdd-pipeline <comando>"
    Then the command exits with code 0
    And the output lists, in this order, with "sin cambios", exactly the files "<archivos>"
    And no file of the project or its worktree changed

    Examples:
      | antes                       | comando                     | archivos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
      | install                     | install --agent claude      | .claude/agents/analyst.md, .claude/agents/spec-writer.md, .claude/agents/gherkin-writer.md, .claude/agents/core.md, .claude/agents/acceptance.md, .claude/agents/ui.md, .claude/agents/cleaner.md, .claude/agents/architect.md, .claude/agents/hardener.md, .claude/agents/qa.md, .claude/settings.json, .mcp.json                                                                                                                                                                                                                                                                                    |
      | install --agent claude      | install                     | .claude/agents/analyst.md, .claude/agents/spec-writer.md, .claude/agents/gherkin-writer.md, .claude/agents/core.md, .claude/agents/acceptance.md, .claude/agents/ui.md, .claude/agents/cleaner.md, .claude/agents/architect.md, .claude/agents/hardener.md, .claude/agents/qa.md, .claude/settings.json, .mcp.json                                                                                                                                                                                                                                                                                    |
      | install --agent opencode    | install --agent opencode    | .opencode/agents/analyst.md, .opencode/agents/spec-writer.md, .opencode/agents/gherkin-writer.md, .opencode/agents/core.md, .opencode/agents/acceptance.md, .opencode/agents/ui.md, .opencode/agents/cleaner.md, .opencode/agents/architect.md, .opencode/agents/hardener.md, .opencode/agents/qa.md, .opencode/plugins/bdd-pipeline.ts, .opencode/opencode.json                                                                                                                                                                                                                                      |
      | install --agent antigravity | install --agent antigravity | .agents/agents/analyst.md, .agents/agents/spec-writer.md, .agents/agents/gherkin-writer.md, .agents/agents/core.md, .agents/agents/acceptance.md, .agents/agents/ui.md, .agents/agents/cleaner.md, .agents/agents/architect.md, .agents/agents/hardener.md, .agents/agents/qa.md, .agents/hooks/analyst.json, .agents/hooks/spec-writer.json, .agents/hooks/gherkin-writer.json, .agents/hooks/core.json, .agents/hooks/acceptance.json, .agents/hooks/ui.json, .agents/hooks/cleaner.json, .agents/hooks/architect.json, .agents/hooks/hardener.json, .agents/hooks/qa.json, .agents/mcp_config.json |

  # install-agente 4
  Scenario Outline: install-agente 4
    Given the files "<ajenos>" each contain "{ roto"
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 0
    And the command changed only files under "<propios>"

    Examples:
      | agente      | ajenos                                                                                                                                                                             | propios             |
      | opencode    | .claude/agents/core.md, .claude/settings.json, .mcp.json, .agents/agents/core.md, .agents/hooks/core.json, .agents/mcp_config.json, .agents/hooks.json                             | .opencode/          |
      | antigravity | .claude/agents/core.md, .claude/settings.json, .mcp.json, .opencode/agents/core.md, .opencode/plugins/bdd-pipeline.ts, .opencode/opencode.json                                     | .agents/            |
      | claude      | .opencode/agents/core.md, .opencode/plugins/bdd-pipeline.ts, .opencode/opencode.json, .agents/agents/core.md, .agents/hooks/core.json, .agents/mcp_config.json, .agents/hooks.json | .claude/, .mcp.json |

  # install-agente 5
  Scenario Outline: install-agente 5
    Given the config's "paths.agents" is "agentes"
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 0
    And the frontmatter of "<archivo>" has "name" set to "core"
    And "agentes" does not exist

    Examples:
      | agente      | archivo                  |
      | opencode    | .opencode/agents/core.md |
      | antigravity | .agents/agents/core.md   |

  # install-agente 6
  Scenario Outline: install-agente 6
    When I run "bdd-pipeline install --agent <agente>" from the subdirectory "docs"
    Then the command exits with code 0
    And the command changed only files under "<propios>"
    And "docs/<propios>" does not exist

    Examples:
      | agente      | propios    |
      | opencode    | .opencode/ |
      | antigravity | .agents/   |

  # install-agente 7
  Scenario Outline: install-agente 7
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 0
    And "AGENTS.md" does not exist
    And "GEMINI.md" does not exist
    And ".agents/rules" does not exist

    Examples:
      | agente      |
      | claude      |
      | opencode    |
      | antigravity |

  # install-agente 8
  Scenario: install-agente 8
    When I run "bdd-pipeline init" with the options "--force --install"
    Then the command exits with code 0
    And ".opencode" does not exist
    And ".agents" does not exist

  # install-agente 9
  Scenario Outline: install-agente 9
    Given the config has no "agents.roles.qa"
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline: agents.roles no tiene qa (model y effort)"
    And no file of the project or its worktree changed

    Examples:
      | agente      |
      | opencode    |
      | antigravity |

  # install-agente 10
  Scenario Outline: install-agente 10
    Given the file "bdd-pipeline/agents/qa.md" contains "texto suelto"
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline: bdd-pipeline/agents/qa.md tiene texto fuera de un slot"
    And no file of the project or its worktree changed

    Examples:
      | agente      |
      | opencode    |
      | antigravity |

  # install-agente 11
  Scenario Outline: install-agente 11
    Given "bdd-pipeline install" has already run once
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 0
    And the frontmatter of "<archivo>" has "name" set to "<rol>"
    And the frontmatter of "<archivo>" has the same "description" as ".claude/agents/<rol>.md"
    And the body of "<archivo>" is the body of ".claude/agents/<rol>.md"

    Examples:
      | agente      | rol            | archivo                          |
      | opencode    | analyst        | .opencode/agents/analyst.md      |
      | opencode    | core           | .opencode/agents/core.md         |
      | antigravity | gherkin-writer | .agents/agents/gherkin-writer.md |
      | antigravity | qa             | .agents/agents/qa.md             |

  # install-agente 12
  Scenario Outline: install-agente 12
    Given the file "<ajeno>" contains "contenido del usuario"
    When I run "bdd-pipeline install" with the options "--agent <agente>"
    Then the command exits with code 0
    And the command left "<ajeno>" unchanged

    Examples:
      | agente      | ajeno                       |
      | opencode    | .opencode/agents/propio.md  |
      | opencode    | .opencode/plugins/propio.ts |
      | antigravity | .agents/agents/propio.md    |
      | antigravity | .agents/hooks/propio.json   |

  # install-agente 13
  Scenario Outline: install-agente 13
    Given the config's "agents.opencodeModels" is "<modelos>"
    When I run "bdd-pipeline <comando>"
    Then the command exits with code 0
    And the output does not contain "opencodeModels"

    Examples:
      | modelos                     | comando                     |
      | {"revisor": "openai/gpt-5"} | install --agent claude      |
      | {"core": "gpt-5"}           | install --agent claude      |
      | openai/gpt-5                | install                     |
      | {"revisor": "openai/gpt-5"} | install --agent antigravity |
      | {"core": "gpt-5"}           | install --agent antigravity |
      | openai/gpt-5                | install --agent antigravity |
      | {"core": "gpt-5"}           | doctor                      |
      | {"core": "gpt-5"}           | status                      |
