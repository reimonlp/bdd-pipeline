Feature: hook-antigravity
  The Stop hook of each Antigravity role (.agents/hooks/<rol>.json) runs
  «bdd-pipeline hook --agent antigravity --rol <rol>», which reads
  Antigravity's Stop payload on stdin. The role is the one the command names;
  the stopped agent's id is the payload's conversationId. When the role may
  stop, the hook prints nothing and exits 0; when it must go on, it prints on
  stdout only {"decision":"continue","reason":<text>} and exits 0, the text
  being what Claude's hook prints on stderr. Antigravity itself is not in the
  test environment: these scenarios run the hook as its Stop event does.
  «Antigravity's Stop hook of the role R runs in the conversation C» runs
  «bdd-pipeline hook --agent antigravity --rol R» in the project's
  .agents/hooks, where Antigravity runs it, with a
  Stop payload on stdin whose conversationId is C, whose rootConversationId
  is another conversation and whose transcriptPath is a transcript the hook
  must not use, and without CLAUDE_PROJECT_DIR. «The timing record» is
  tmp/tiempos.jsonl of the checkout where the role works; «a stop by the
  agent X» is a stop recorded with X as the stopped agent's id.

  Background:
    Given a pipeline project that doctor finds healthy
    And the current package lets core edit "src/"
    And every role's gate runs the steps "tests" and "crap", which pass

  # hook-antigravity 1
  Scenario: hook-antigravity 1
    Given the gate step "crap" fails
    And core commits a change to "src/a.ts"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command prints on stdout only a JSON object with "decision" set to "continue" and a "reason" that contains "GATE core: FALLA en crap"
    And the first line of the worktree's "tmp/gate-bloqueos-conv_7" is "1"

  # hook-antigravity 2
  Scenario: hook-antigravity 2
    Given core commits a change to "src/a.ts"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command printed nothing
    And the worktree's timing record has a stop of core by the agent "conv_7" with the state "DONE"
    And the worktree's "tmp/progreso.log" has a line containing "gate OK, permitiendo cierre del rol"

  # hook-antigravity 3
  Scenario Outline: hook-antigravity 3
    Given core commits a change to "src/a.ts"
    When Antigravity's Stop hook of the role "<agente>" runs in the conversation "conv_8"
    Then the command exits with code 0
    And the command printed nothing
    And no file of the project or its worktree changed

    Examples:
      | agente      |
      | general     |
      | orquestador |

  # hook-antigravity 4
  Scenario: hook-antigravity 4
    When Antigravity's Stop hook of the role "analyst" runs in the conversation "conv_9"
    Then the command exits with code 0
    And the command prints on stdout only a JSON object with "decision" set to "continue" and a "reason" that contains "GATE analyst: FALLA"
    And the first line of "tmp/gate-bloqueos-conv_9" is "1"
    And the worktree has no "tmp/gate-bloqueos-conv_9"

  # hook-antigravity 5
  Scenario Outline: hook-antigravity 5
    Given the config's "hook.maxBlocks" is "<bloqueos>"
    And core leaves an uncommitted change to "src/a.ts"
    And Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command printed nothing

    Examples:
      | bloqueos |
      | 1        |

  # hook-antigravity 6
  Scenario: hook-antigravity 6
    Given the gate step "crap" fails
    And core commits a change to "src/a.ts"
    And Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command printed nothing

  # hook-antigravity 7
  Scenario Outline: hook-antigravity 7
    Given the gate step "crap" fails
    And core commits a change to "src/a.ts"
    And core reported STATUS: <estado> after its last commit
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command printed nothing
    And the worktree's timing record has a stop of core by the agent "conv_7" with the state "<estado>"

    Examples:
      | estado   |
      | QUESTION |
      | BLOCKED  |

  # hook-antigravity 8
  Scenario Outline: hook-antigravity 8
    Given the config's "hook.waitMinutes" is "<espera>"
    And core commits a change to "src/a.ts"
    And another role's gate holds the gate lock of core's checkout
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command prints on stdout only a JSON object with "decision" set to "continue" and a "reason" that contains "otro gate sigue corriendo tras <espera> min"

    Examples:
      | espera |
      | 0.05   |

  # hook-antigravity 9
  Scenario: hook-antigravity 9
    Given the gate step "tests" takes longer than the hook gives the gate
    And core commits a change to "src/a.ts"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the command printed nothing

  # hook-antigravity 10
  Scenario: hook-antigravity 10
    Given core commits a change to "src/a.ts"
    And Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    And core commits a change to "src/b.ts"
    When Antigravity's Stop hook of the role "core" runs in the conversation "conv_7"
    Then the command exits with code 0
    And the last stop of core by the agent "conv_7" in the worktree's timing record starts where the previous one ended
