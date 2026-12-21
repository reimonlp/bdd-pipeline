# mutation-stamp: sha256=77e9ba48de289ec9a68080f328b0885eedf46fef1d71031b6a4d4e8f29055c65
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:11:39.071426243Z","feature_name":"hook-opencode","feature_path":"features/hook-opencode.feature","background_hash":"8d064b8061bfbeff9776939f955edb78998cffc401820e5dd11ebc2245d99d41","implementation_hash":"sha256:30c09b1c74f53cd6ee870000e6a6577adfa149ba1d5437ffcd0c8c3d71403451","scenarios":[{"index":4,"name":"hook-opencode 5","scenario_hash":"63b317781a2d38f69c0a860af56b03022eb64d05ef0cc2b68510b60566574b3c","mutation_count":1,"result":{"Total":1,"Killed":1,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:11:39.071426243Z"}]}
# acceptance-mutation-manifest-end

Feature: hook-opencode
  OpenCode's stop plugin runs this checkout's «bdd-pipeline hook» in the
  project root with { "agent_type": <agent name>, "agent_id": <child session
  id> } on stdin (Claude's input without a transcript) when a child session
  finishes a run, and reads its exit code and stderr: exit 2 sends the text on
  stderr to the child session, exit 0 sends nothing. These scenarios run that
  call as the plugin makes it; OpenCode itself is not in the test
  environment.
  «The plugin runs the hook» runs «bdd-pipeline hook» in the project root,
  with that input and without CLAUDE_PROJECT_DIR. «The timing record» is
  tmp/tiempos.jsonl of the checkout where the role works; «a stop by the
  agent X» is a stop recorded with X as the stopped agent's id.

  Background:
    Given a pipeline project that doctor finds healthy
    And the current package lets core edit "src/"
    And every role's gate runs the steps "tests" and "crap", which pass

  # hook-opencode 1
  Scenario: hook-opencode 1
    Given the gate step "crap" fails
    And core commits a change to "src/a.ts"
    When the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    Then the command exits with code 2
    And the error output has a line containing "GATE core: FALLA en crap"
    And the first line of the worktree's "tmp/gate-bloqueos-ses_42" is "1"

  # hook-opencode 2
  Scenario: hook-opencode 2
    Given the gate step "crap" fails
    And core commits a change to "src/a.ts"
    And the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    And the gate step "crap" passes again
    And core commits a change to "src/b.ts"
    When the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    Then the command exits with code 0
    And the command printed nothing
    And the worktree's timing record has a stop of core by the agent "ses_42" with the state "DONE"
    And the worktree's "tmp/progreso.log" has a line containing "gate OK, permitiendo cierre del rol"

  # hook-opencode 3
  Scenario Outline: hook-opencode 3
    Given core commits a change to "src/a.ts"
    When the OpenCode plugin runs the hook for the agent "<agente>" in the child session "ses_43"
    Then the command exits with code 0
    And the command printed nothing
    And no file of the project or its worktree changed

    Examples:
      | agente  |
      | general |
      | build   |
      | explore |

  # hook-opencode 4
  Scenario: hook-opencode 4
    Given core commits a change to "src/a.ts"
    And the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    And core commits a change to "src/b.ts"
    When the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    Then the command exits with code 0
    And the last stop of core by the agent "ses_42" in the worktree's timing record starts where the previous one ended

  # hook-opencode 5
  Scenario Outline: hook-opencode 5
    Given the config's "hook.waitMinutes" is "<espera>"
    And core commits a change to "src/a.ts"
    And another role's gate holds the gate lock of core's checkout
    When the OpenCode plugin runs the hook for the agent "core" in the child session "ses_42"
    Then the command exits with code 2
    And the error output has a line containing "otro gate sigue corriendo tras <espera> min"

    Examples:
      | espera |
      | 0.05   |
