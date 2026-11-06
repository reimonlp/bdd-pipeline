# Orquestación del pipeline BDD

El flujo de entrega guiado por comportamiento (BDD) se ejecuta con agentes especializados coordinados por un orquestador principal. Los agentes del proyecto se instalan en `.claude/agents/` vía `bdd-pipeline install`, y el comportamiento de cada paso se describe en `bdd-pipeline.config.json`.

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

1. **analyst** — escribir la ruta del paquete (`docs/pipeline/paquetes/<feature>.md`) en `tmp/paquete-actual` del checkout principal, con el árbol limpio (el gate exige commit propio y árbol limpio), y lanzarlo con el pedido del usuario textual. Si reporta `QUESTION`, hacerle al usuario cada pregunta de `NOTES`, de a una, con la interfaz de selección y las opciones tal cual; anotar cada respuesta textual en `## Decisiones` del paquete (`Dn (fecha, usuario): «…»`) y relanzar al analyst. Repetir hasta `DONE`.
2. **spec-writer** — lanzarlo con el paquete. Si reporta `QUESTION`, igual que arriba y relanzarlo.
3. **gherkin-writer** — lanzarlo con el paquete. Si reporta `QUESTION`, igual que arriba; si la respuesta cambia una regla, vuelve al spec-writer.
4. **Aprobación** — mostrar al usuario los `.feature` y el procedimiento QA nuevos (rutas + resumen de escenarios). Si pide cambios en reglas, vuelve al spec-writer; si solo en escenarios, al gherkin-writer. Continuar solo con aprobación explícita.

Features distintas pueden especificarse en paralelo si sus spec-writers tocan secciones distintas del spec del proyecto; si se pisan, van en secuencia.

5. **core → acceptance → ui → cleaner → architect → hardener → qa**:
   - El rol siguiente y su prompt los da `bdd-pipeline next` (o `--opus` para escalar modelo). Lanzarlo con ese prompt tal cual, más los aprendizajes acumulados.
   - Antes de lanzar al core, escribir la ruta del paquete en `tmp/paquete-actual` del worktree.
   - `bdd-pipeline next` anota en `tmp/base-de-feature` del worktree la base de la rama de integración.
   - El core empieza con `git merge --no-edit <branches.integration>` en el worktree compartido; los demás roles continúan sin merge.
   - Lanzar cada rol en secuencia, esperando su reporte antes del siguiente. Avanzar solo con `STATUS: DONE` verificado: el commit del reporte es `HEAD` del worktree compartido y `bdd-pipeline gate <rol>` da `OK` (el hook `SubagentStop` lo corre automáticamente al detenerse el subagente).
6. **Sync** — al `DONE` de qa:
   - En el checkout principal: `git merge --ff-only <branches.worktree>` (o `--no-edit` si la rama principal avanzó).
   - En el worktree compartido: `git merge --ff-only <branches.integration>`.
7. **Cierre** — reportar al usuario: escenarios cubiertos, gates finales, commits.

Una feature está terminada cuando la rama de integración contiene el commit de qa y el worktree compartido está sincronizado en el mismo commit.

## Lanzar y seguir un rol

1. **Anunciar** en una línea el rol, su número en la cadena y el tiempo estimado indicado por `bdd-pipeline next`.
2. **Seguir**: lanzar el seguimiento con la línea `SEGUIR:` que imprime `bdd-pipeline next` (`bdd-pipeline follow <rol>`).
3. **Lanzar** el rol con el subagente correspondiente. El hook `SubagentStop` valida el gate de forma determinista y devuelve los errores al subagente en caso de falla.
4. **Avisar**: monitorear avances y reportar al usuario novedades periódicas.
5. **Cerrar**: al recibir la finalización, verificar el gate y avanzar al siguiente rol con `bdd-pipeline next`.

## Retrabajo de specs a mitad de la cadena

Cuando un rol posterior necesita un cambio en los `.feature` o especificaciones:
1. En el checkout principal: sincronizar con `git merge --ff-only <branches.worktree>`.
2. Lanzar al gherkin-writer o spec-writer con el ajuste necesario.
3. Si el cambio sólo agrega o ajusta escenarios cubiertos por los handlers existentes, relanzar el rol que lo pidió con `git merge --no-edit <branches.integration>`. Si requiere cambios de código o handlers, reanudar desde core o acceptance según corresponda.

## Manejo de Fallas

- `BLOCKED` o gate fallido: relanzar el mismo rol con el feedback de error. El segundo reintento escala con `bdd-pipeline next --opus`. Si persisten 2 bloqueos seguidos, pausar y consultar al usuario.
- `QUESTION`: resolver el hueco con el usuario e incorporar la decisión en el paquete.
- Contradicción en QA: escalar al usuario para decisión de producto.
