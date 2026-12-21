# mutation-stamp: sha256=d71fb19ecab293994bd7603c4bda9a8476c6f6c015dbea6c0e49d341a30e338e
# acceptance-mutation-manifest-begin
# {"version":1,"tested_at":"2026-12-21T18:18:57.456417541Z","feature_name":"mcp-lecturas","feature_path":"features/mcp-lecturas.feature","background_hash":"731c6f6bc8806cafc46890e9401141eb4a2475ed90a79404a750075343f945fe","implementation_hash":"sha256:de1fc5b4cbdaa60271045923e6146f44665e08007e37f875691923f855b07f89","scenarios":[{"index":2,"name":"mcp-lecturas 3","scenario_hash":"7c09421ea6714726176fba8e60054cbfbb87bb41f95103b54ce3460339872e9a","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":3,"name":"mcp-lecturas 4","scenario_hash":"812b98373b9aa8e1b9f0d3d09dbb57d87f3edfc8ccb03ea467e371afc11e7a26","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":4,"name":"mcp-lecturas 5","scenario_hash":"715ef2325f957ca7da48e668da80b5faf4cae4de3ce79c2e6e71af68f75e2103","mutation_count":16,"result":{"Total":16,"Killed":16,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":6,"name":"mcp-lecturas 7","scenario_hash":"d5bb0b0715943e95ded90f6fb2c43bd1d085aeeb966d76cc82ad45830039396e","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":7,"name":"mcp-lecturas 8","scenario_hash":"6a5c0541d1e9740563806f07b10df155167a527a94cb252ff5a70a717d23d14b","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":11,"name":"mcp-lecturas 12","scenario_hash":"415c513b1794d4810f3e12fbe2c640f347caf7ed10a177ef441edf5698de7e13","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":12,"name":"mcp-lecturas 13","scenario_hash":"3cc8871dbe4afd96497e00b41082017445f2df136934cbb1a8b2a59008907d82","mutation_count":3,"result":{"Total":3,"Killed":3,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":13,"name":"mcp-lecturas 14","scenario_hash":"e907487382f04f5af6f4023b1a55fd02d36bcb835019129fc26fe8194bb8bbea","mutation_count":6,"result":{"Total":6,"Killed":6,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":14,"name":"mcp-lecturas 15","scenario_hash":"1367fb7434225303f4fea5617a67bcbdd29037ab60b8d4d80a829b5912e2ab78","mutation_count":9,"result":{"Total":9,"Killed":9,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":15,"name":"mcp-lecturas 16","scenario_hash":"26631de977d704b23dfa41a322019f56f3360016b5b83d366e03da96d36c4bb9","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":16,"name":"mcp-lecturas 17","scenario_hash":"e873d938d075e6798ca04337bea8cc5c3f3ce38f6fe5d84cd491ee74c02808d6","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":17,"name":"mcp-lecturas 18","scenario_hash":"c99cf8ab2ce833fdd394dac5a288d0dcfddc0d69e9bb82c817a495c50d3c0a6a","mutation_count":4,"result":{"Total":4,"Killed":4,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":18,"name":"mcp-lecturas 19","scenario_hash":"f21ef9d86d76c20a68eeb92d42e940d62cfcc2048e1f2f462cc9585823db1250","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":19,"name":"mcp-lecturas 20","scenario_hash":"557f19d9b866aaa60a5f0814c08ff3ee80a69eed00544e410d9b4c18c1eeb07f","mutation_count":2,"result":{"Total":2,"Killed":2,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":20,"name":"mcp-lecturas 21","scenario_hash":"156f7dc1f7665e1613ddc345245121012b8236d687df19f16b19f4ef581254ea","mutation_count":18,"result":{"Total":18,"Killed":18,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"},{"index":24,"name":"mcp-lecturas 25","scenario_hash":"0ed08c18e045732458bc7dcf12ee0043f89f308927602e8b6d66a22b6dba91f0","mutation_count":12,"result":{"Total":12,"Killed":12,"Survived":0,"Errors":0},"tested_at":"2026-12-21T18:18:57.456417541Z"}]}
# acceptance-mutation-manifest-end

Feature: mcp-lecturas
  The MCP server offers each read of the pipeline twice, as a read-only tool
  and as a resource, with the same data. A read is computed when it is called,
  from the files and the git state the CLI reads, and writes nothing.
  The session is opened before each scenario's state is set up: what a read
  returns comes from the moment it is called.
  {sha:<rol>} in an expected value stands for the abbreviated hash of the
  role's newest «By <rol>.» commit, in the checkout where the role works.
  «The example spec» is docs/spec.md with the headings «## Reglas»,
  «### `start`: begin a feature», «#### Detalle de start»,
  «### `sync`: the final sync» and «## Otra parte», in that order, each
  followed by one line of text: «Texto de reglas.», «Texto de start.»,
  «Texto del detalle.», «Texto de sync.» and «Texto de otra parte.».

  Background:
    Given a pipeline project that doctor finds healthy
    And every role's gate runs the steps "tests" and "crap", which pass
    And the agent opened an MCP session in the project

  # mcp-lecturas 1
  Scenario: mcp-lecturas 1
    When the agent calls the tool "estado"
    Then the result's text is exactly what "bdd-pipeline status" prints

  # mcp-lecturas 1b
  Scenario: mcp-lecturas 1b
    When the agent calls the tool "estado"
    Then the result's "mensaje" is "No hay feature activa en tmp/paquete-actual."
    And the result's text is exactly what "bdd-pipeline status" prints

  # mcp-lecturas 1c
  Scenario: mcp-lecturas 1c
    When the agent calls the tool "gates"
    Then the result's "mensaje" is "No hay feature activa en tmp/paquete-actual."
    And the result's text has the line "No hay feature activa en tmp/paquete-actual."

  # mcp-lecturas 2
  Scenario: mcp-lecturas 2
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    When the agent calls the tool "estado"
    Then the result's text is exactly what "bdd-pipeline status" prints
    And the result's text has the line "Feature: docs/pipeline/paquetes/mi-feature.md (mi-feature)"

  # mcp-lecturas 3
  Scenario Outline: mcp-lecturas 3
    Given the worktree implements the feature "a"
    And the main checkout specifies the feature "b"
    When the agent calls the tool "paquete" with the arguments "<argumentos>"
    Then the result's "paquete" is "<paquete>"
    And the result's "texto" is the text of "<paquete>"

    Examples:
      | argumentos            | paquete                     |
      |                       | docs/pipeline/paquetes/a.md |
      | especificacion: false | docs/pipeline/paquetes/a.md |
      | especificacion: true  | docs/pipeline/paquetes/b.md |

  # mcp-lecturas 4
  Scenario Outline: mcp-lecturas 4
    Given the main checkout specifies the feature "b"
    When the agent calls the tool "paquete" with the arguments "<argumentos>"
    Then the result's "paquete" is "docs/pipeline/paquetes/b.md"

    Examples:
      | argumentos           |
      |                      |
      | especificacion: true |

  # mcp-lecturas 5
  Scenario Outline: mcp-lecturas 5
    Given the spec "docs/spec.md" is the example spec
    When the agent calls the tool "spec" with the arguments "<argumentos>"
    Then the result's "archivo" is "docs/spec.md"
    And the result's "texto" contains "<primero>"
    And the result's "texto" contains "<ultimo>"
    And the result's "texto" does not contain "<fuera>"

    # A section runs up to the next heading of the same or a higher level; the
    # # marks of the given heading are ignored (third row), and so are the
    # backticks (last row).
    Examples:
      | argumentos                         | primero            | ultimo             | fuera                |
      | seccion: Reglas                    | Texto de reglas.   | Texto de sync.     | Texto de otra parte. |
      | seccion: `start`: begin a feature  | Texto de start.    | Texto del detalle. | Texto de sync.       |
      | seccion: ### `sync`: the final sync | Texto de sync.     | Texto de sync.     | Texto de otra parte. |
      | seccion: Detalle de start          | Texto del detalle. | Texto del detalle. | Texto de sync.       |
      | seccion: start: begin a feature    | Texto de start.    | Texto del detalle. | Texto de sync.       |

  # mcp-lecturas 6
  Scenario: mcp-lecturas 6
    Given the spec "docs/spec.md" is the example spec
    When the agent calls the tool "spec"
    Then the result's "archivo" is "docs/spec.md"
    And the result's "texto" is the text of "docs/spec.md"

  # mcp-lecturas 7
  Scenario Outline: mcp-lecturas 7
    Given the spec "docs/spec.md" is the example spec
    When the agent calls the tool "spec" with the arguments "<argumentos>"
    Then the server answers with a JSON-RPC error
    And the error's message is "<mensaje>"

    # Second row: a line of text that is not a heading is not a section.
    Examples:
      | argumentos               | mensaje                                                   |
      | seccion: Nada            | no encontré la sección «Nada» en docs/spec.md             |
      | seccion: Texto de start. | no encontré la sección «Texto de start.» en docs/spec.md  |

  # mcp-lecturas 8
  Scenario Outline: mcp-lecturas 8
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    When the agent calls the tool "gates"
    Then the result's text has the line "<linea>"
    And the gates entry of "<rol>" has "estado" set to "<estado>"
    And the gates entry of "<rol>" has "verdeParaNext" set to "<verde>"

    Examples:
      | rol        | linea                                          | estado        | verde |
      | core       | core: verde en {sha:core} · verde para next    | verde         | true  |
      | acceptance | acceptance: sin resultado · no verde para next | sin resultado | false |
      | qa         | qa: sin resultado · no verde para next         | sin resultado | false |

  # mcp-lecturas 9
  Scenario: mcp-lecturas 9
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    When the agent calls the tool "gates"
    Then the gates entry of "core" names the commit of core

  # mcp-lecturas 10
  Scenario: mcp-lecturas 10
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And the gate step "tests" fails
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 1
    When the agent calls the tool "gates"
    Then the result's text has a line starting with "core: rojo en {sha:core} (tests): "
    And the gates entry of "core" has "estado" set to "rojo"
    And the gates entry of "core" has "paso" set to "tests"
    And the gates entry of "core" has a "mensaje" that contains "falla de tests"
    And the gates entry of "core" has "verdeParaNext" set to "false"
    And the gates entry of "core" names the commit of core

  # mcp-lecturas 11
  Scenario: mcp-lecturas 11
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts" without the Co-Authored-By trailer
    And core runs "bdd-pipeline gate core" and it exits with code 1
    When the agent calls the tool "gates"
    Then the result's text has the line "core: sin resultado · no verde para next"
    And the gates entry of "core" has "estado" set to "sin resultado"

  # mcp-lecturas 12
  Scenario Outline: mcp-lecturas 12
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    And core runs "bdd-pipeline gate core" and it exits with code 0
    And acceptance commits a change to "acceptance/a.ts"
    When the agent calls the tool "gates"
    Then the result's text has the line "<linea>"

    # core's green stamp names its commit, which is no longer the worktree's
    # current one: no result on the checkout, still green for next.
    Examples:
      | linea                                          |
      | core: sin resultado · verde para next          |
      | acceptance: sin resultado · no verde para next |

  # mcp-lecturas 13
  Scenario Outline: mcp-lecturas 13
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And analyst committed its part of the package
    And analyst runs "bdd-pipeline gate analyst" and it exits with code 0
    When the agent calls the tool "gates"
    Then the result's text has the line "<linea>"
    And the result's text does not contain "core: "

    Examples:
      | linea                                              |
      | analyst: verde en {sha:analyst} · verde para next  |
      | spec-writer: sin resultado · no verde para next    |
      | gherkin-writer: sin resultado · no verde para next |

  # mcp-lecturas 14
  Scenario Outline: mcp-lecturas 14
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And core finished a run of the package "a" at "2026-12-14 10:00" with real 32 min, estimated 30 min
    When the agent calls the tool "etas" with the arguments "<argumentos>"
    Then the result's text is what "<comando>" prints, then an empty line and the ETA lines of "bdd-pipeline status"

    Examples:
      | argumentos            | comando                           |
      |                       | bdd-pipeline eta                  |
      | rol: core             | bdd-pipeline eta core             |
      | rol: core, ultimas: 1 | bdd-pipeline eta core --ultimas 1 |

  # mcp-lecturas 15
  Scenario Outline: mcp-lecturas 15
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of core has the line "10:09 core: mutación"
    When the agent calls the tool "progreso" with the arguments "<argumentos>"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    # The cursor counts bytes: «ó» takes two.
    Examples:
      | argumentos           | lineas                                       | cursor |
      | rol: core            | ["10:02 core: tests","10:09 core: mutación"] | 40     |
      | rol: core, desde: 18 | ["10:09 core: mutación"]                     | 40     |
      | rol: core, desde: 40 | []                                           | 40     |

  # mcp-lecturas 16
  Scenario Outline: mcp-lecturas 16
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of core has the line "10:09 core: mutación"
    And the agent has already called the tool "progreso" with the arguments "rol: core, desde: 40"
    And the progress log of core has the line "10:15 core: crap"
    When the agent calls the tool "progreso" with the arguments "rol: core, desde: 40"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    Examples:
      | lineas                 | cursor |
      | ["10:15 core: crap"]   | 57     |

  # mcp-lecturas 17
  Scenario Outline: mcp-lecturas 17
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of core ends with the unfinished line "10:09 core: muta"
    When the agent calls the tool "progreso" with the arguments "rol: core"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    Examples:
      | lineas                | cursor |
      | ["10:02 core: tests"] | 18     |

  # mcp-lecturas 18
  Scenario Outline: mcp-lecturas 18
    Given the progress log of core has the line "10:02 core: tests"
    When the agent calls the tool "progreso" with the arguments "<argumentos>"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "18"
    And the result's "reiniciado" is "true"

    # The log holds 18 bytes: a cursor past its end means the log was replaced.
    # lineas carries quotes, which only an Examples cell can hold.
    Examples:
      | argumentos             | lineas                |
      | rol: core, desde: 19   | ["10:02 core: tests"] |
      | rol: core, desde: 1000 | ["10:02 core: tests"] |

  # mcp-lecturas 19
  Scenario Outline: mcp-lecturas 19
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of analyst has the line "10:05 analyst: pedido"
    When the agent calls the tool "progreso" with the arguments "rol: analyst"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    # analyst works in the main checkout, core in the shared worktree.
    Examples:
      | lineas                    | cursor |
      | ["10:05 analyst: pedido"] | 22     |

  # mcp-lecturas 19b
  Scenario Outline: mcp-lecturas 19b
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of core has the line "10:04 acceptance: steps"
    And the progress log of core has the line "10:05 mutate src/a.ts: 1/2 mutantes"
    And the progress log of core has the line "10:06 core: crap"
    And the progress log of core has the line "10:07 mutate src/a.ts: 2/2 mutantes"
    When the agent calls the tool "progreso" with the arguments "<argumentos>"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    # core and acceptance share the worktree's log: each gets its own lines, a
    # line of mutate (it names no role) goes with the role before it, and the
    # cursor moves past the lines of the others.
    Examples:
      | argumentos                 | lineas                                                                                   | cursor |
      | rol: core                  | ["10:02 core: tests","10:06 core: crap","10:07 mutate src/a.ts: 2/2 mutantes"]           | 131    |
      | rol: acceptance            | ["10:04 acceptance: steps","10:05 mutate src/a.ts: 1/2 mutantes"]                        | 131    |
      | rol: core, desde: 95       | ["10:07 mutate src/a.ts: 2/2 mutantes"]                                                  | 131    |
      | rol: acceptance, desde: 95 | []                                                                                       | 131    |

  # mcp-lecturas 19c
  Scenario Outline: mcp-lecturas 19c
    Given the progress log of core has the line "10:02 core: tests"
    And the progress log of core has the line "10:03 mutate src/a.ts: 1/3 mutantes (1 muertos, 0 vivos)"
    And the progress log of core has the line "10:04 mutate src/a.ts: 2/3 mutantes (2 muertos, 0 vivos)"
    And the progress log of core has the line "10:05 mutate src/a.ts: 3/3 mutantes (3 muertos, 0 vivos)"
    When the agent calls the tool "progreso" with the arguments "<argumentos>"
    Then the result's "lineas" is "<lineas>"
    And the result's "cursor" is "<cursor>"

    # mutate writes a line per mutant: only the last count of a run is returned.
    Examples:
      | argumentos            | lineas                                                                              | cursor |
      | rol: core             | ["10:02 core: tests","10:05 mutate src/a.ts: 3/3 mutantes (3 muertos, 0 vivos)"]    | 189    |
      | rol: core, desde: 75  | ["10:05 mutate src/a.ts: 3/3 mutantes (3 muertos, 0 vivos)"]                        | 189    |

  # mcp-lecturas 20
  Scenario Outline: mcp-lecturas 20
    When the agent calls the tool "progreso" with the arguments "<argumentos>"
    Then the server answers with a JSON-RPC error

    # A role outside the chain, the required rol missing, desde not an integer.
    Examples:
      | argumentos              |
      | rol: nadie              |
      | desde: 0                |
      | rol: core, desde: mucho |

  # mcp-lecturas 21
  Scenario Outline: mcp-lecturas 21
    Given the feature "mi-feature" was started with the request "quiero exportar a CSV"
    And the progress log of core has the line "10:02 core: tests"
    When the agent reads the resource "<recurso>"
    Then the resource is application/json with the data the tool "<tool>" returns with the arguments "<argumentos>"

    Examples:
      | recurso                      | tool     | argumentos |
      | bdd-pipeline://estado        | estado   |            |
      | bdd-pipeline://paquete       | paquete  |            |
      | bdd-pipeline://spec          | spec     |            |
      | bdd-pipeline://gates         | gates    |            |
      | bdd-pipeline://etas          | etas     |            |
      | bdd-pipeline://progreso/core | progreso | rol: core  |

  # mcp-lecturas 22
  Scenario: mcp-lecturas 22
    When the agent lists the resource templates
    Then the resource template list is exactly "bdd-pipeline://progreso/{rol}"

  # mcp-lecturas 23
  Scenario: mcp-lecturas 23
    Given the agent has already called the tool "estado"
    And the feature "mi-feature" was started with the request "quiero exportar a CSV"
    When the agent calls the tool "estado"
    Then the result's text has the line "Feature: docs/pipeline/paquetes/mi-feature.md (mi-feature)"

  # mcp-lecturas 24
  Scenario: mcp-lecturas 24
    Given the agent has already called the tool "spec"
    And the file "docs/otra.md" contains "# Otra"
    And the config's "paths.spec" is "docs/otra.md"
    When the agent calls the tool "spec"
    Then the result's "archivo" is "docs/otra.md"
    And the result's "texto" is the text of "docs/otra.md"

  # mcp-lecturas 25
  Scenario Outline: mcp-lecturas 25
    Given the feature "mi-feature" is specified, with a green gate on each specification role's commit
    And "bdd-pipeline next" has already run once
    And core commits a change to "src/a.ts"
    When the agent calls the tool "<tool>" with the arguments "<argumentos>"
    Then no file of the project or its worktree changed

    Examples:
      | tool     | argumentos |
      | estado   |            |
      | paquete  |            |
      | spec     |            |
      | gates    |            |
      | etas     |            |
      | progreso | rol: core  |
