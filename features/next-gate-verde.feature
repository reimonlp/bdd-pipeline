# mutation-stamp: sha256=4636c32a292ca748daed7364f4940b051521ec6ad54fb8d46222b57d6a6d680b
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:19:00.876958689Z","feature_name":"next-gate-verde","feature_path":"features/next-gate-verde.feature","background_hash":"4eba19b5eb0a3387b662e03691ba33dbd3e943a978d4ca86ea7f2c6e15d101b6","implementation_hash":"sha256:9dc6e6af20a981156dca286620c1d80e91cf0670f3667f909429184ad837911e","scenarios":[{"index":6,"name":"next-gate-verde 7","scenario_hash":"37aa3e587f5a3ea749bad0e4fe38b023fa7d007e7bdb675b8448d652e174b4f8","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:19:00.876958689Z"}]}
# acceptance-mutation-manifest-end

Feature: next-gate-verde
  next refuses to offer a role while the previous role's commit has no green
  gate, in both chains, and gives that previous role again, preceded by one
  line with the state of its gate.
  {sha:<rol>} in an expected value stands for the abbreviated hash of the
  role's newest «By <rol>.» commit, in the checkout where the role works.
  Every preamble line ends in «antes de seguir»; an output without that text
  has no preamble.

  Background:
    Given a pipeline project that doctor finds healthy
    And every role's gate runs the steps "tests" and "crap", which pass

  # next-gate-verde 1
  Scenario Outline: next-gate-verde 1
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    When I run "bdd-pipeline next" with the options "<opciones>"
    Then the command exits with code 0
    And the output has the line "SIGUIENTE: analyst"
    And the output has the line "Paquete: docs/pipeline/paquetes/mi-feature.md"
    And the output does not contain "antes de seguir"

    Examples:
      | opciones         |
      |                  |
      | --especificacion |

  # next-gate-verde 2
  Scenario: next-gate-verde 2
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "El commit {sha:analyst} de analyst no tiene gate verde: corré bdd-pipeline gate analyst donde trabaja el rol antes de seguir; si falla, relanzá a analyst."
    And the output has the line "SIGUIENTE: analyst"
    And the output does not contain "SIGUIENTE: spec-writer"

  # next-gate-verde 3
  Scenario: next-gate-verde 3
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    And analyst runs "bdd-pipeline gate analyst" and it exits with code 0
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the output has the line "SIGUIENTE: spec-writer"
    And the output does not contain "antes de seguir"
    And the worktree has no "tmp/paquete-actual"

  # next-gate-verde 4
  Scenario: next-gate-verde 4
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    And analyst runs "bdd-pipeline gate analyst" and it exits with code 0
    And the package's Specs are filled in the main checkout without a commit
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "spec-writer no tiene commit propio: lanzalo antes de seguir."
    And the output has the line "SIGUIENTE: spec-writer"
    And the output does not contain "SIGUIENTE: gherkin-writer"

  # next-gate-verde 5
  Scenario Outline: next-gate-verde 5
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    And analyst runs "bdd-pipeline gate analyst" and it exits with code 0
    And spec-writer committed its part of the package
    And spec-writer runs "bdd-pipeline gate spec-writer" and it exits with code 0
    And gherkin-writer committed its part of the package
    When I run "bdd-pipeline next" with the options "<opciones>"
    Then the command exits with code 0
    And the first output line is "El commit {sha:gherkin-writer} de gherkin-writer no tiene gate verde: corré bdd-pipeline gate gherkin-writer donde trabaja el rol antes de seguir; si falla, relanzá a gherkin-writer."
    And the output has the line "SIGUIENTE: gherkin-writer"
    And the output does not contain "completa"
    And the worktree has no "tmp/paquete-actual"

    # The last specification role is the predecessor of the first
    # implementation role: the specification is not complete without its green gate.
    Examples:
      | opciones         |
      |                  |
      | --especificacion |

  # next-gate-verde 6
  Scenario: next-gate-verde 6
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 1
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "El commit {sha:core} de core tiene el gate en rojo (paso tests): relanzá a core para que lo corrija antes de seguir."
    And the output has a line starting with "ESTIMADO: core "
    And the output has a line starting with "SEGUIR: bdd-pipeline follow core"
    And the output has the line "SIGUIENTE: core"
    And the output does not contain "SIGUIENTE: acceptance"

  # next-gate-verde 7
  Scenario Outline: next-gate-verde 7
    Given the config's "commands.gate" is "<comando>"
    And the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "<linea>"
    And the output has the line "SIGUIENTE: core"
    And the output does not contain "SIGUIENTE: acceptance"

    # The gate never ran on core's commit (an agent without hooks).
    Examples:
      | comando               | linea                                                                                                                                       |
      | bdd-pipeline gate     | El commit {sha:core} de core no tiene gate verde: corré bdd-pipeline gate core donde trabaja el rol antes de seguir; si falla, relanzá a core.     |
      | npx bdd-pipeline gate | El commit {sha:core} de core no tiene gate verde: corré npx bdd-pipeline gate core donde trabaja el rol antes de seguir; si falla, relanzá a core. |

  # next-gate-verde 8
  Scenario: next-gate-verde 8
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the output has the line "SIGUIENTE: acceptance"
    And the output does not contain "antes de seguir"

  # next-gate-verde 9
  Scenario: next-gate-verde 9
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    And the config's "gate.failureLines" is "61"
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the output has the line "SIGUIENTE: acceptance"
    And the output does not contain "antes de seguir"

  # next-gate-verde 10
  Scenario: next-gate-verde 10
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core, acceptance" each committed a change with a green gate
    And "bdd-pipeline reopen core" has already run once
    And core commits a change to "src/b.ts"
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "El commit {sha:core} de core no tiene gate verde: corré bdd-pipeline gate core donde trabaja el rol antes de seguir; si falla, relanzá a core."
    And the output has the line "SIGUIENTE: core"

  # next-gate-verde 11
  Scenario: next-gate-verde 11
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core" each committed a change with a green gate
    And acceptance and ui run in parallel, each in its own worktree
    And the roles "acceptance" each committed a change with a green gate
    And ui commits a change to "ui/a.ts"
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the first output line is "El commit {sha:ui} de ui no tiene gate verde: corré bdd-pipeline gate ui donde trabaja el rol antes de seguir; si falla, relanzá a ui."
    And the output has the line "SIGUIENTE: ui"
    And the output does not contain "SIGUIENTE: merge"

  # next-gate-verde 12
  Scenario: next-gate-verde 12
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core" each committed a change with a green gate
    And acceptance and ui run in parallel, each in its own worktree
    And the roles "acceptance, ui" each committed a change with a green gate
    When I run "bdd-pipeline next"
    Then the command exits with code 0
    And the output has a line starting with "SIGUIENTE: merge — terminaron acceptance, ui en paralelo."
    And the output does not contain "antes de seguir"

  # next-gate-verde 13
  Scenario: next-gate-verde 13
    Given the config's "roles.skippable.cleaner.maxChangedLines" is "30"
    And the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core, acceptance, ui" each committed a change with a green gate
    When I run "bdd-pipeline next" with the options "--auto-skip"
    Then the command exits with code 0
    And the output has a line starting with "SALTEADO: cleaner — "
    And the output has the line "SIGUIENTE: architect"
    And the output does not contain "antes de seguir"
