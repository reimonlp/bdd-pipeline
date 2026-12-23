<!-- slot: coverage -->
**Cobertura**: este repo no mide cobertura; revisá que cada rama nueva de `{{vars.coreDir}}/` tenga un test en `tests/` o un escenario de aceptación que la ejercite.
<!-- slot: crap -->
**CRAP**: sin cobertura no hay CRAP: el gate pone un tope a la complejidad ciclomática de cada función de `{{vars.coreDir}}/` (`tests/complejidad.test.ts`, con `crapper --no-coverage`). Dividí la que lo pase en vez de sumarla a `EXCEPCIONES`; si achicás una de esa lista, bajá su número. Reportá la función más compleja que tocaste.
<!-- slot: dry -->
**DRY**: corré `{{tools.dryer}} {{vars.coreDir}}` y reducí la duplicación que reporte en los archivos que tocó la feature.
