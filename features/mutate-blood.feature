# mutation-stamp: sha256=67901c0cb14040945ae13c3366c9505e9f8fb45d9efc7397fe6651cd8d87a1e1
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-31T20:45:07.804175032Z","feature_name":"mutate-blood","feature_path":"features/mutate-blood.feature","background_hash":"f122538616b9671c3e1d745e9a3da4af98ab494501f3b0913b0a83e8c0e5771b","implementation_hash":"sha256:414bf90ace58208b7ef1564e0a04fb05ada8d014e2153f5c2e812ebfc64d926d","scenarios":[{"index":0,"name":"mutate-blood 1","scenario_hash":"d51ca23d2846548a1c524040076614dd648aa6991a27b801d689f1716b0cb89c","mutation_count":17,"result":{"Total":17,"Killed":17,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:07.804175032Z"},{"index":1,"name":"mutate-blood 2","scenario_hash":"5dea3230a88b3a7151416ea2cde38780973bf7b4177bdf24d07bac87d6e53e9d","mutation_count":8,"result":{"Total":8,"Killed":8,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:07.804175032Z"},{"index":2,"name":"mutate-blood 3","scenario_hash":"36e80cb00fbcded1af3c90173591df8569fbf218d12f4eb2e3fde9ded247ba8e","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-31T20:45:07.804175032Z"}]}
# acceptance-mutation-manifest-end

Feature: mutate-blood
  mutate reads a .blood file as Blood: // and /// comments, strings ("...",
  """...""", r"...", r#"..."#) and chars are not code, while the ${...} holes of a
  string are. It mutates the same kinds as JavaScript and never ->, =>, ?, ??,
  .., ..= or the angle brackets of a type, and it has no return mutation.
  blood test is a known runner: mutate adds --fail-fast after it unless -x or
  --fail-fast is already there, and runs first the test files that match the
  target's stem, <stem>_tests.blood.
  The project has no commit, so mutate takes every line of the file. The fake
  blood is a program named blood, first in the PATH of every later run of the
  scenario, that records each call (its arguments) and exits as the scenario says.

  Background:
    Given an empty git repository with an empty .gitignore
    And a Blood package "calc" without dependencies
    And a project freshly initialized with bdd-pipeline init
    And a fake blood on the PATH that exits with 0

  # mutate-blood 1
  Scenario Outline: mutate-blood 1
    Given the file "src/calc.blood" contains "<codigo>"
    When I run "bdd-pipeline mutate" with the options "src/calc.blood"
    Then the output has the line "Sitios identificados: 1"
    And the output has the line "Comando de test: blood test --fail-fast"
    And the output has a line containing "src/calc.blood:1  <mutante>"

    Examples:
      | codigo                                              | mutante                     |
      | fn f(x: Vec<int>) -> bool { x.len() > 0 }           | comparación ('>' -> '>=')   |
      | let v: Option<Vec<str>> = f(a) ?? g(n + 1)          | aritmética ('+' -> '-')     |
      | let r = match k { .A => 0, _ => n / 2 }             | aritmética ('/' -> '*')     |
      | for i in 0..=n { t.push(parse(s)? * i) }            | aritmética ('*' -> '/')     |
      | let c = a - b // a > b && c                         | aritmética ('-' -> '+')     |
      | let d = a <= b /// a > b && c                       | comparación ('<=' -> '<')   |
      | let s = "a > b" + t                                 | aritmética ('+' -> '-')     |
      | let s = "total ${a * b} > 0"                        | aritmética ('*' -> '/')     |
      | let s = r"a > b" == t                               | igualdad ('==' -> '!=')     |
      | let s = r#"a "<" b"# != t                           | desigualdad ('!=' -> '==')  |
      | let m = """x > y""" + ok                            | aritmética ('+' -> '-')     |
      | let c = '>' >= k                                    | comparación ('>=' -> '>')   |
      | return a == b                                       | igualdad ('==' -> '!=')     |
      | let ok = true                                       | booleano ('true' -> 'false') |

  # mutate-blood 2
  Scenario Outline: mutate-blood 2
    Given the file "src/calc.blood" contains "let c = a + b"
    When I run "bdd-pipeline mutate src/calc.blood" with the arguments "--test-command" and "<escrito>"
    Then the output has the line "Comando de test: <comando>"
    And the output does not contain "no sé cortar en el primer fallo"

    Examples:
      | escrito                | comando                           |
      | blood test             | blood test --fail-fast            |
      | blood test -x          | blood test -x                     |
      | blood test --fail-fast | blood test --fail-fast            |
      | blood test tests/unit  | blood test --fail-fast tests/unit |

  # mutate-blood 3
  Scenario Outline: mutate-blood 3
    Given the file "<archivo>" contains "let c = a + b"
    And the file "<prueba>" contains ""
    When I run "bdd-pipeline mutate" with the options "<archivo>"
    Then blood was run with the arguments "test --fail-fast <prueba>"

    Examples:
      | archivo              | prueba                     |
      | src/calc.blood       | tests/calc_tests.blood     |
      | src/money/pago.blood | src/money/pago_tests.blood |
