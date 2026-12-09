Feature: init-trailer
  init writes a gate.trailer whose regex accepts the Firma line next prints
  for a role, so the gate of a freshly initialized project takes the role's commit.
  {dir} in an expected output line stands for the absolute path of the
  scenario's project directory.

  Background:
    Given an empty git repository with an empty .gitignore

  # init-trailer 1
  Scenario: init-trailer 1
    When I run "bdd-pipeline init"
    Then the command exits with code 0
    And the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    And the text of "bdd-pipeline.config.json" contains "<noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>"

  # init-trailer 2
  Scenario Outline: init-trailer 2
    When I run "bdd-pipeline init" with the options "<options>"
    Then the command exits with code 0
    And the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"

    Examples:
      | options          |
      | --preset ts      |
      | --preset flutter |
      | --preset python  |

  # init-trailer 3
  Scenario: init-trailer 3
    Given the file "bdd-pipeline.config.json" contains "{}"
    When I run "bdd-pipeline init" with the options "--force"
    Then the command exits with code 0
    And the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"

  # init-trailer 4
  Scenario: init-trailer 4
    Given the file "bdd-pipeline.config.json" contains "{}"
    When I run "bdd-pipeline init"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline init: {dir}/bdd-pipeline.config.json ya existe. Usá --force para sobreescribirlo."
    And the command left "bdd-pipeline.config.json" unchanged

  # init-trailer 5
  Scenario Outline: init-trailer 5
    Given a project freshly initialized with bdd-pipeline init
    And everything is committed with the message "By core." and the trailer line "<trailer>"
    When I run "bdd-pipeline gate core"
    Then the gate does not reject the commit for its trailer

    # The Firma lines next prints for the models init configures:
    # Opus 5.5 is models.default, models.escalated and the Opus roles of agents.roles;
    # Sonnet 5.5 is the Sonnet roles of agents.roles; the Gemini line is the form
    # next prints for a Gemini model in agents.roles.
    Examples:
      | trailer                                                    |
      | Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>    |
      | Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>  |
      | Co-Authored-By: Google Gemini 2.5 Pro <noreply@google.com> |

  # init-trailer 6
  Scenario: init-trailer 6
    Given a project freshly initialized with bdd-pipeline init
    And everything is committed with the message "By core." and the trailer line "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic-com>"
    When I run "bdd-pipeline gate core"
    Then the command exits with code 1
    And the output has the line "GATE core: FALLA — el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)"

  # init-trailer 7
  Scenario: init-trailer 7
    Given a project freshly initialized with bdd-pipeline init
    And everything is committed with the message "By core." and the trailer line "Co-Authored-By: Google Gemini 2.5 Pro <noreply@google-com>"
    When I run "bdd-pipeline gate core"
    Then the command exits with code 1
    And the output has the line "GATE core: FALLA — el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)"

  # init-trailer 8
  Scenario: init-trailer 8
    Given a project freshly initialized with bdd-pipeline init
    And everything is committed with the message "By core."
    When I run "bdd-pipeline gate core"
    Then the command exits with code 1
    And the output has the line "GATE core: FALLA — el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)"
    And the output does not contain "doctor"

  # init-trailer 9
  Scenario: init-trailer 9
    Given a project freshly initialized with bdd-pipeline init
    And the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And everything is committed with the message "By core." and the trailer line "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
    When I run "bdd-pipeline gate core"
    Then the command exits with code 1
    And the output has the line "GATE core: FALLA — el último commit no tiene el trailer Co-Authored-By (la línea Firma: del prompt)"
    And the output does not contain "doctor"
