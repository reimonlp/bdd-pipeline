# Orquestación del pipeline BDD

El flujo de entrega guiado por comportamiento (BDD) se ejecuta con agentes especializados coordinados por un orquestador principal. Los agentes del proyecto se instalan con `bdd-pipeline install [--agent claude|opencode|antigravity]` (en `.claude/agents/`, `.opencode/agents/` o `.agents/agents/`), y el comportamiento de cada paso se describe en `bdd-pipeline.config.json`.

## Topología

| Rol | Dónde trabaja | Rama |
|---|---|---|
| analyst, spec-writer, gherkin-writer | checkout principal (`paths.mainCheckout`) | `branches.integration` (ej. `v2`) |
| core, acceptance, ui, cleaner, architect, hardener, qa | worktree compartido (`paths.worktree`) | `branches.worktree` (ej. `wt/pipeline`) |

Los siete roles de implementación se suceden en el mismo worktree: cada uno empieza donde dejó el commit del anterior, sin merges entre roles. La fase de especificación queda aparte para poder especificar la próxima feature mientras corre la cadena de implementación de la actual.

## Preparación del worktree (una vez)

1. Crear el worktree de implementación: `git worktree add <paths.worktree> -b <branches.worktree> <branches.integration>`.
2. Opcional: inicializar el índice de símbolos/código en el worktree (ej. `gentle-ai codegraph init --cwd <paths.worktree>`).

Listo cuando `git worktree list` muestra el worktree vinculado.

## Ciclo de una Feature

1. **analyst** — `bdd-pipeline start <feature> "<pedido>"` crea el paquete (`docs/pipeline/paquetes/<feature>.md`) con el pedido textual como `L1` y lo deja activo en `tmp/paquete-actual` del checkout principal; `bdd-pipeline next` (con `--especificacion` si el worktree implementa otra feature) da el analyst con ese paquete. El árbol tiene que quedar limpio: el gate exige commit propio y árbol limpio. Si reporta `QUESTION`, hacerle al usuario cada pregunta de `NOTES`, de a una, con la interfaz de selección y las opciones tal cual; anotar cada respuesta textual en `## Decisiones` del paquete (`Dn (fecha, usuario): «…»`) y relanzar al analyst. Repetir hasta `DONE`.
2. **spec-writer** — lanzarlo con el paquete. Si reporta `QUESTION`, igual que arriba y relanzarlo.
3. **gherkin-writer** — lanzarlo con el paquete. Si reporta `QUESTION`, igual que arriba; si la respuesta cambia una regla, vuelve al spec-writer.
4. **Aprobación** — mostrar al usuario los `.feature` y el procedimiento QA nuevos (rutas + resumen de escenarios). Si pide cambios en reglas, vuelve al spec-writer; si solo en escenarios, al gherkin-writer. Continuar solo con aprobación explícita.

Features distintas pueden especificarse en paralelo si sus spec-writers tocan secciones distintas del spec del proyecto; si se pisan, van en secuencia.

5. **core → acceptance → ui → cleaner → architect → hardener → qa**:
   - El rol siguiente y su prompt los da `bdd-pipeline next` (o `--opus` para escalar modelo). Lanzarlo con ese prompt tal cual, más los aprendizajes acumulados.
   - Al dar el core de una feature especificada con el worktree libre, `bdd-pipeline next` escribe la ruta del paquete en `tmp/paquete-actual` del worktree (lo dice en su primera línea: `Anoté …`) y anota en `tmp/base-de-feature` la base de la rama de integración. La aprobación del paso 4 sigue siendo del orquestador: `next` la recuerda, no la exige ni la registra.
   - `bdd-pipeline next` no avanza mientras el commit del rol anterior no tenga gate verde (el sello `gate-verde-<rol>` nombra ese commit), en las dos cadenas: vuelve a dar ese rol, con una primera línea que dice el estado de su gate. Si dice que no tiene gate verde (un agente sin hook), correr `bdd-pipeline gate <rol>` donde trabaja el rol y volver a pedir `next`.
   - El core empieza con `git merge --no-edit <branches.integration>` en el worktree compartido; los demás roles continúan sin merge.
   - Lanzar cada rol en secuencia, esperando su reporte antes del siguiente. Avanzar solo con `STATUS: DONE` verificado: el commit del reporte es `HEAD` del worktree compartido y `bdd-pipeline gate <rol>` da `OK` (el hook de cierre, `SubagentStop` en Claude Code, lo corre automáticamente al detenerse el subagente).
6. **Sync** — al `DONE` de qa (`next` imprime `SIGUIENTE: sync`): `bdd-pipeline sync`. Comprueba que la cadena terminó con gate verde, que cada checkout está en su rama y sin cambios sin commitear; hace en el checkout principal `git merge --ff-only <branches.worktree>` (o `--no-edit` si la rama principal avanzó) y en el worktree compartido `git merge --ff-only <branches.integration>`, y cierra la feature (borra `tmp/paquete-actual`, `tmp/base-de-feature` y `tmp/reabierto` del worktree, y el `tmp/paquete-actual` del principal si nombra la misma feature). Una feature especificada mientras tanto queda activa: el `next` siguiente la da al worktree.
7. **Cierre** — reportar al usuario: escenarios cubiertos, gates finales, commits.

Una feature está terminada cuando la rama de integración contiene el commit de qa y el worktree compartido está sincronizado en el mismo commit.

## Lanzar y seguir un rol

1. **Anunciar** en una línea el rol, su número en la cadena y el tiempo estimado indicado por `bdd-pipeline next`.
2. **Seguir**: lanzar el seguimiento con la línea `SEGUIR:` que imprime `bdd-pipeline next` (`bdd-pipeline follow <rol>`).
3. **Lanzar** el rol con el subagente correspondiente. El hook de cierre valida el gate de forma determinista y devuelve los errores al subagente en caso de falla.
4. **Avisar**: monitorear avances y reportar al usuario novedades periódicas.
5. **Cerrar**: al recibir la finalización, verificar el gate y avanzar al siguiente rol con `bdd-pipeline next`.

## Desde un agente con MCP

`bdd-pipeline mcp` ofrece todo esto como tools (`install` lo registra en la config del agente: `.mcp.json` en Claude Code): las lecturas `estado`, `paquete`, `spec`, `gates`, `etas` y `progreso`, y las acciones `start`, `next`, `gate`, `skip`, `reopen`, `merge`, `audit`, `doctor` y `sync`, con los mismos efectos que la CLI. `abort` queda en la CLI, para el usuario. Los agentes de rol solo tienen las lecturas y el `gate`, y corren el de su propio rol.

## Retrabajo de specs a mitad de la cadena

Cuando un rol posterior necesita un cambio en los `.feature` o especificaciones:
1. En el checkout principal: sincronizar con `git merge --ff-only <branches.worktree>`.
2. Lanzar al gherkin-writer o spec-writer con el ajuste necesario.
3. Si el cambio sólo agrega o ajusta escenarios cubiertos por los handlers existentes, relanzar el rol que lo pidió con `git merge --no-edit <branches.integration>`. Si requiere cambios de código o handlers, reanudar desde core o acceptance según corresponda.

## Manejo de Fallas

- `BLOCKED` o gate fallido: relanzar el mismo rol con el feedback de error. El segundo reintento escala con `bdd-pipeline next --opus`. Si persisten 2 bloqueos seguidos, pausar y consultar al usuario.
- `QUESTION`: resolver el hueco con el usuario e incorporar la decisión en el paquete.
- Contradicción en QA: escalar al usuario para decisión de producto.
