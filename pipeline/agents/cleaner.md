<!-- slot: coverage -->
**Cobertura**: este repo no mide cobertura; revisá que cada rama nueva de `{{vars.coreDir}}/` tenga un test en `tests/` o un escenario de aceptación que la ejercite.
<!-- slot: crap -->
**CRAP**: este repo no corre `crapper`; mantené chicas las funciones nuevas o cambiadas de `{{vars.coreDir}}/` (complejidad ciclomática baja) y dividí las que crecieron. Reportá la función más compleja que tocaste.
<!-- slot: dry -->
**DRY**: corré `{{tools.dryer}} {{vars.coreDir}}` y reducí la duplicación que reporte en los archivos que tocó la feature.
