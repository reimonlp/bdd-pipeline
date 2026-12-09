# mutation-stamp: sha256=f8249be09b46eb0ef10c21dbee15063e654ab9706b482af582515219a3c449b9
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-09T18:15:09.733857382Z","feature_name":"doctor-trailer-repair","feature_path":"features/doctor-trailer-repair.feature","background_hash":"2a4a285b543ec090a743aea0d0a8c8edefeca1f53002699cac6d7d43df74b342","implementation_hash":"sha256:c4dad16a992f8e00ea1fe1e40793266edf416c2754171e1a67eedfa4053ce8a9","scenarios":[]}
# acceptance-mutation-manifest-end

Feature: doctor-trailer-repair
  doctor rewrites, by itself, the broken gate.trailer the buggy init wrote
  (the doubled escape) and leaves any other value alone.
  {dir} in an expected output line stands for the absolute path of the
  scenario's project directory.

  Background:
    Given a pipeline project that doctor finds healthy

  # doctor-trailer-repair 1
  Scenario: doctor-trailer-repair 1
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output has the line "! gate.trailer roto en {dir}/bdd-pipeline.config.json: lo corregí"
    And the next output line is "    Commiteá el archivo para que el cambio quede en el repo."
    And the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    And the command changed only the gate.trailer value in "bdd-pipeline.config.json"

  # doctor-trailer-repair 2
  Scenario: doctor-trailer-repair 2
    Given "bdd-pipeline.config.json" is written by hand with two-space indentation and every array on a single line
    And the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    When I run "bdd-pipeline doctor"
    Then the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    And the command changed only the gate.trailer value in "bdd-pipeline.config.json"

  # doctor-trailer-repair 3
  Scenario: doctor-trailer-repair 3
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    When I run "bdd-pipeline doctor" from the subdirectory "sub"
    Then the output has the line "! gate.trailer roto en {dir}/bdd-pipeline.config.json: lo corregí"
    And the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"

  # doctor-trailer-repair 4
  Scenario: doctor-trailer-repair 4
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And "otro/bdd-pipeline.config.json" is a copy of "bdd-pipeline.config.json"
    When I run "bdd-pipeline doctor" with BDD_PIPELINE_CONFIG set to "otro/bdd-pipeline.config.json"
    Then the output has the line "! gate.trailer roto en {dir}/otro/bdd-pipeline.config.json: lo corregí"
    And the gate.trailer of "otro/bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 5
  Scenario: doctor-trailer-repair 5
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And the pipeline worktree has its own copy of "bdd-pipeline.config.json"
    When I run "bdd-pipeline doctor"
    Then the gate.trailer of "bdd-pipeline.config.json" parses to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    And the command left the pipeline worktree's "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 6
  Scenario: doctor-trailer-repair 6
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And everything is committed with the message "chore: config"
    When I run "bdd-pipeline doctor"
    Then the command made no commit
    And git shows "bdd-pipeline.config.json" as modified

  # doctor-trailer-repair 7
  Scenario: doctor-trailer-repair 7
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And "bdd-pipeline.config.json" cannot be written
    When I run "bdd-pipeline doctor"
    Then the command exits with code 1
    And the output has the line "✗ gate.trailer roto en {dir}/bdd-pipeline.config.json: no pude corregirlo"
    And the output does not contain "lo corregí"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 8
  Scenario: doctor-trailer-repair 8
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And "bdd-pipeline doctor" has already run once
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 9
  Scenario: doctor-trailer-repair 9
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\.com>)$"
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 10
  Scenario: doctor-trailer-repair 10
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to ""
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 11
  Scenario: doctor-trailer-repair 11
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^By [\w-]+\.$"
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 12
  Scenario: doctor-trailer-repair 12
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    When I run "bdd-pipeline doctor"
    Then the command exits with code 0
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 13
  Scenario: doctor-trailer-repair 13
    Given the gate.trailer of "bdd-pipeline.config.json" is set to parse to "^Co-Authored-By: (Claude .+ <noreply@anthropic\\.com>|Google Gemini .+ <noreply@google\\.com>)$"
    And "bdd-pipeline.config.json" has no "models" section
    When I run "bdd-pipeline doctor"
    Then the command exits with code 1
    And the output has the line "✗ Configuración inválida en {dir}/bdd-pipeline.config.json: bdd-pipeline: a {dir}/bdd-pipeline.config.json le faltan las secciones: models"
    And the output does not contain "gate.trailer"
    And the command left "bdd-pipeline.config.json" unchanged

  # doctor-trailer-repair 14
  Scenario: doctor-trailer-repair 14
    Given "bdd-pipeline.config.json" is deleted
    When I run "bdd-pipeline doctor"
    Then the command exits with code 1
    And the output has the line "✗ Configuración: bdd-pipeline: no encontré bdd-pipeline.config.json (BDD_PIPELINE_CONFIG, {dir} y sus padres)"
    And the output does not contain "gate.trailer"
