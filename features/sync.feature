# mutation-stamp: sha256=8e36f3897b1177244a80cb63ee1b49bb28a8a627f96d46f639b38235296affd1
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T03:35:38.691013856Z","feature_name":"sync","feature_path":"features/sync.feature","background_hash":"4eba19b5eb0a3387b662e03691ba33dbd3e943a978d4ca86ea7f2c6e15d101b6","implementation_hash":"sha256:6b3247a40d6e6caf298eb66ae99dc15b1f199afb0916d11a0a37643e64409138","scenarios":[{"index":8,"name":"sync 9","scenario_hash":"cd7c1992341bd35a823a506124437d2bd500b976aecab72e0d26339dc7468068","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T03:35:38.691013856Z"}]}
# acceptance-mutation-manifest-end

Feature: sync
  sync does the final sync of a feature whose implementation chain finished
  green: it integrates the worktree branch into the integration branch, brings
  the worktree up to it, and closes the feature.
  «The whole implementation chain» leaves exactly one commit per
  implementation role in the worktree, with the subject «Cambio de <rol>»;
  core's commit changes «src/core.txt». The integration branch has not moved
  since core merged it, unless a scenario says so.
  {sha:<rol>} in an expected value stands for the abbreviated hash of the
  role's newest «By <rol>.» commit, in the checkout where the role works;
  {head} for the abbreviated hash of the main checkout's HEAD.
  «tmp/paquete-actual» without a checkout is the main checkout's.

  Background:
    Given a pipeline project that doctor finds healthy
    And every role's gate runs the steps "tests" and "crap", which pass

  # sync 1
  Scenario: sync 1
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the output has the line "SYNC mi-feature: main y wt/pipeline en {sha:qa}"
    And the next output line is "Commits integrados (7):"
    And the output has the line "{sha:core} Cambio de core"
    And the output has the line "{sha:qa} Cambio de qa"
    And the branches "main" and "wt/pipeline" are at the same commit
    And the worktree has no "tmp/paquete-actual"
    And the worktree has no "tmp/base-de-feature"
    And "tmp/paquete-actual" does not exist

  # sync 2
  Scenario: sync 2
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core, acceptance, ui, cleaner, architect, hardener, qa" each committed a change with a green gate
    And "bdd-pipeline reopen qa" has already run once
    And the roles "qa" each committed a change with a green gate
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the worktree has no "tmp/reabierto"
    And the worktree has no "tmp/paquete-actual"
    And the worktree has no "tmp/base-de-feature"

  # sync 3
  Scenario: sync 3
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the feature "otra" was started with the request "pedido de otra"
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the first line of "tmp/paquete-actual" is "docs/pipeline/paquetes/otra.md"

  # sync 4
  Scenario: sync 4
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the integration branch advanced with the commit "Arreglo en main" that adds "docs/otro.md"
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the output has the line "SYNC mi-feature: main y wt/pipeline en {head}"
    And the branches "main" and "wt/pipeline" are at the same commit
    And the branch "main" has the commit "Arreglo en main"
    And the branch "main" has the commit "Cambio de qa"

  # sync 5
  Scenario: sync 5
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the integration branch advanced with a commit that writes other text to "src/core.txt"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline sync: conflicto al integrar wt/pipeline en main: src/core.txt"
    And the branches "main" and "wt/pipeline" did not move
    And the main checkout has no merge in progress
    And no file of the project or its worktree changed

  # sync 6
  Scenario: sync 6
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the integration branch advanced with the commit "Arreglo en main" that adds "docs/otro.md"
    And the worktree has the untracked file "docs/otro.md"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the branch "main" has the commit "Cambio de qa"
    And the first line of the worktree's "tmp/paquete-actual" is "docs/pipeline/paquetes/mi-feature.md"

  # sync 7
  Scenario: sync 7
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the integration branch advanced with the commit "Arreglo en main" that adds "docs/otro.md"
    And the worktree has the untracked file "docs/otro.md"
    And "bdd-pipeline sync" has already run once
    And the worktree's "docs/otro.md" is deleted
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the output has the line "Commits integrados (0):"
    And the branches "main" and "wt/pipeline" are at the same commit
    And the worktree has no "tmp/paquete-actual"

  # sync 8
  Scenario: sync 8
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And "bdd-pipeline sync" has already run once
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline sync: no hay feature en implementación (el worktree no tiene tmp/paquete-actual)."

  # sync 9
  Scenario Outline: sync 9
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "<roles>" each committed a change with a green gate
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has the line "<mensaje>"
    And the branches "main" and "wt/pipeline" did not move
    And no file of the project or its worktree changed

    Examples:
      | roles                                              | mensaje                                                            |
      | core                                               | bdd-pipeline sync: la cadena de mi-feature no terminó (falta acceptance). |
      | core, acceptance, ui, cleaner, architect, hardener | bdd-pipeline sync: la cadena de mi-feature no terminó (falta qa).         |

  # sync 10
  Scenario: sync 10
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the roles "core, acceptance, ui, cleaner, architect, hardener" each committed a change with a green gate
    And qa commits a change to "src/qa.txt"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has the line "bdd-pipeline sync: el commit de qa no tiene gate verde."
    And the branches "main" and "wt/pipeline" did not move
    And no file of the project or its worktree changed

  # sync 11
  Scenario: sync 11
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the main checkout is on the branch "otra"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has a line starting with "bdd-pipeline sync: "
    And the output has a line containing "está en otra, no en main."
    And no file of the project or its worktree changed

  # sync 12
  Scenario: sync 12
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the worktree is on the branch "otra"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has a line containing "está en otra, no en wt/pipeline."
    And no file of the project or its worktree changed

  # sync 13
  Scenario: sync 13
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the main checkout has an uncommitted change to the tracked file "docs/spec.md"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has a line containing "tiene cambios sin commitear en archivos versionados."
    And the branches "main" and "wt/pipeline" did not move
    And no file of the project or its worktree changed

  # sync 14
  Scenario: sync 14
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the worktree has an uncommitted change to the tracked file "src/core.txt"
    When I run "bdd-pipeline sync"
    Then the command exits with code 1
    And the output has a line containing "tiene cambios sin commitear en archivos versionados."
    And the branches "main" and "wt/pipeline" did not move
    And no file of the project or its worktree changed

  # sync 15
  Scenario: sync 15
    Given the feature "mi-feature" went through its whole implementation chain with a green gate on each role's commit
    And the main checkout has the untracked file "notas.txt"
    And the worktree has the untracked file "notas.txt"
    When I run "bdd-pipeline sync"
    Then the command exits with code 0
    And the branches "main" and "wt/pipeline" are at the same commit
