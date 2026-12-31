<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-light.svg">
  <img src="docs/assets/logo.svg" alt="bdd-pipeline" width="120">
</picture>

# bdd-pipeline

**Gates deterministas para un pipeline BDD de agentes de IA.**<br>
Cada rol escribe, un gate juzga, y el rol siguiente empieza solo en verde.

[![CI](https://github.com/reimonlp/bdd-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/reimonlp/bdd-pipeline/actions/workflows/ci.yml)
![Node 24+](https://img.shields.io/badge/node-24%2B-0f172a?logo=nodedotjs&logoColor=white)
![TypeScript, no build step](https://img.shields.io/badge/TypeScript-no%20build%20step-0f172a?logo=typescript&logoColor=white)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-10b981)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-0f172a)](LICENSE)

[English](README.md) · **Español**

[Instalación](#instalación) ·
[Inicio rápido](#inicio-rápido) ·
[Cómo funciona](#cómo-funciona) ·
[Comandos](#comandos) ·
[Configuración](docs/config.md) ·
[Ajustes](docs/tuning.md) ·
[Self-hosting](docs/self-hosting.md)

</div>

---

## Por qué

Que un agente de IA diga "listo" no prueba nada. bdd-pipeline divide una
feature en roles (analyst, spec writer, Gherkin writer, core, acceptance,
cleaner, architect, hardener, ...), le da a cada uno una tarea acotada y un
subagente de [Claude Code](https://docs.anthropic.com/en/docs/claude-code), y
pone un **gate determinista** entre cada par de roles. El gate es código, no un
modelo: tests, escenarios de aceptación, mutation testing del código y del
Gherkin, límites de CRAP y de duplicación, qué archivos puede tocar el rol, y el
trailer de su commit. Un rol que no pasa su gate vuelve a trabajar con el primer
paso que falló. El rol siguiente empieza solo en verde.

bdd-pipeline se desarrolla con sí mismo: cada feature de este repositorio pasó
por su propia cadena de roles y gates ([self-hosting](docs/self-hosting.md)).

## Qué ofrece

- **Gates por rol.** Cada rol tiene sus propios pasos y verificaciones, en orden, según la configuración. Un gate que ya pasó en un commit no se vuelve a ejecutar, y los archivos que ya pasaron antes en la feature se omiten.
- **Un secuenciador.** `next` sabe qué rol sigue e imprime el prompt para lanzarlo. Cuando un rol no tiene nada que hacer en la feature, lo avisa, y `skip` lo registra con un commit vacío verificado.
- **Gherkin que muerde.** Los escenarios se ejecutan sobre el runtime de la [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification), y mutarlos muestra cuáles no verifica realmente ningún test.
- **Mutación sobre lo que cambió.** `mutate` muta solo las líneas que cambió la feature, corta cada ejecución en el primer test que falla y no vuelve a correr un mutante que ya mató.
- **Estimaciones con datos reales.** `next`, `follow` y `status` dan la ETA de cada rol a partir de sus ejecuciones medidas, y `eta` muestra cuánto se desviaron.
- **Plantillas de agentes.** `init` tiene presets para TypeScript, Flutter, Python y Blood; `install` genera los agentes de cada rol para el stack y conecta el gate al cerrar, para Claude Code, OpenCode o Antigravity.
- **Sin datos del proyecto.** Rutas, ramas, roles, pasos y herramientas viven en el `bdd-pipeline.config.json` de cada proyecto.

## Cómo se ve

`bdd-pipeline status` en este repositorio, después de su feature `init-trailer`:

```text
=== BDD Pipeline Status ===
Feature: docs/pipeline/paquetes/init-trailer.md (init-trailer)
Base de feature: 6ae94d8 test(init-trailer): acceptance scenarios for init trailer and doctor repair
Ramas: main (integración) | wt/pipeline (worktree)

Fase de Especificación (checkout principal):
  [✓] analyst        - paquete inicializado con pedido L1
  [✓] spec-writer    - reglas de dominio especificadas (S1..)
  [✓] gherkin-writer - escenarios Gherkin y procedimientos QA listos

Fase de Implementación (worktree compartido):
  [✓] core           - commit c4387e7 (gate OK)
  [✓] acceptance     - commit 781cb1d (gate OK)
  [✓] cleaner        - commit 7fb4c7a (gate OK)
  [✓] architect      - commit 9239af0 (gate OK)
  [✓] hardener       - commit ab7d99f (gate OK)
```

> [!NOTE]
> La CLI habla en español. Los nombres de los roles (`analyst`, `core`, `qa`, ...)
> y líneas de salida como `SIGUIENTE:`, `SEGUIR:`, `ESTIMADO:`, `GATE <rol>: OK`,
> `Firma:` y `Progreso:` son el vocabulario del flujo: los agentes y el orquestador
> los interpretan. La documentación de referencia, los comentarios del código y los
> mensajes de commit están en inglés.

## Instalación

Se necesita Node 24+ (ejecuta el TypeScript directamente, sin paso de build),
`git` y `bash`. bdd-pipeline no tiene dependencias de runtime: basta con clonarlo
y poner el lanzador en el `PATH`. La ruta del clon no puede tener espacios: APS
separa por espacios el comando de worker que le pasa bdd-pipeline
(`--runner-worker`).

```sh
git clone https://github.com/reimonlp/bdd-pipeline.git ~/Work/bdd-pipeline
ln -s ~/Work/bdd-pipeline/bdd-pipeline ~/.local/bin/bdd-pipeline
```

Los gates por defecto llaman a las herramientas de calidad de Uncle Bob. `init`
las busca en `~/Work/vendor/`; se pueden clonar ahí o cambiar `tools` en la
configuración:

```sh
mkdir -p ~/Work/vendor && cd ~/Work/vendor
git clone https://github.com/unclebob/Acceptance-Pipeline-Specification.git
git clone https://github.com/unclebob/mutator.git
git clone https://github.com/unclebob/crapper.git
git clone https://github.com/unclebob/dryer.git
```

| Herramienta | La usa |
|---|---|
| [babashka](https://babashka.org) (`bb`) | `generate` y `acceptance-mutate`, que ejecutan las herramientas de APS. |
| [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification) | El parseo y la mutación del Gherkin (`tools.apsBbEdn`). |
| [mutator](https://github.com/unclebob/mutator), [crapper](https://github.com/unclebob/crapper), [dryer](https://github.com/unclebob/dryer) | Los pasos de mutación, CRAP y duplicación de los gates, cuando la configuración los usa. |
| Vitest y `npx esbuild` en el proyecto | Ejecutar los tests de aceptación generados y los mutantes de Gherkin in-process. |

`bdd-pipeline doctor` indica cuáles de estas necesita la configuración y cuáles faltan.

## Inicio rápido

```sh
cd tu-proyecto
bdd-pipeline init --preset ts --install   # config, plantillas de paquete, agentes y hook
bdd-pipeline doctor                       # ramas, worktree, herramientas, hooks (--smoke: prueba los gates)
bdd-pipeline next                         # el prompt para lanzar el primer rol
```

Lanzar el rol con el prompt de `SIGUIENTE:` y seguirlo con el comando de
`SEGUIR:`. Cuando el rol se detiene, el hook ejecuta su gate; con `GATE <rol>: OK`,
ejecutar `next` otra vez. Después, recorrer los [ajustes por proyecto](docs/tuning.md):
`init` no puede adivinar lo que depende de las rutas y herramientas de cada proyecto.

## Cómo funciona

Una feature pasa por dos cadenas de roles. Los roles de especificación trabajan
en el checkout principal y terminan con escenarios Gherkin para aprobar. Después,
los roles de implementación se turnan en un worktree compartido, cada uno a partir
del commit del anterior; así, la próxima feature se puede especificar mientras se
implementa la actual.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-chain-es-dark.svg">
  <img src="docs/assets/how-chain-es-light.svg" alt="La cadena de roles. Especificar, en el checkout principal: analyst, spec-writer y gherkin-writer, con un gate después de cada uno, y luego la aprobación de los escenarios. Implementar, en un worktree compartido: core, acceptance, ui, cleaner, architect, hardener y qa, con un gate después de cada uno, y luego la rama de integración." width="820">
</picture>
</p>

Todos los roles siguen el mismo ciclo. Cuando el rol se detiene, el hook ejecuta su
gate: los pasos que la configuración define para ese rol, como tests, aceptación,
mutación, CRAP, los archivos que el rol puede tocar y el trailer de su commit. Un
gate en rojo devuelve el rol a trabajar con el primer paso que falló; en verde,
`next` imprime el prompt para lanzar el rol siguiente. Ningún modelo decide si un
rol terminó.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-loop-es-dark.svg">
  <img src="docs/assets/how-loop-es-light.svg" alt="El ciclo de un rol. bdd-pipeline next imprime el prompt para el agente del rol, que hace commit de su trabajo y se detiene. Se ejecuta su gate: en rojo el rol vuelve con el primer paso que falló; en verde se vuelve a next para el rol siguiente." width="820">
</picture>
</p>

La lista de roles es la de cada proyecto (`roles.specification`, `roles.implementation`);
un proyecto sin interfaz, como este, excluye `ui` y `qa`.

## Comandos

```sh
bdd-pipeline <comando> [args...]
```

| | Comando | Qué hace |
|---|---|---|
| **Preparar un proyecto** | [`init`](docs/commands.md#cmd-init) | Genera la configuración, las plantillas de paquete y la estructura del pipeline. |
|  | [`install`](docs/commands.md#cmd-install) | Genera los agentes de cada rol y conecta el gate al cerrar y el servidor MCP para Claude Code, OpenCode o Antigravity (`--agent`). |
|  | [`doctor`](docs/commands.md#cmd-doctor) | Valida configuración, ramas, worktree, herramientas y hooks; repara restos. `--smoke` corre los gates con una feature de prueba. |
| **Conducir la cadena** | [`start`](docs/commands.md#cmd-start) | Empieza una feature: crea su paquete con el pedido y la deja activa. |
|  | [`next`](docs/commands.md#cmd-next) | Imprime la estimación, el comando para seguirlo y el prompt del rol siguiente; un rol sin gate verde se vuelve a dar. |
|  | [`skip`](docs/commands.md#cmd-skip) | Omite un rol sin nada que hacer, con un commit vacío verificado. |
|  | [`merge`](docs/commands.md#cmd-merge) | Integra las ramas de roles en paralelo en el worktree compartido. |
|  | [`reopen`](docs/commands.md#cmd-reopen) | Devuelve la cadena a un rol para retrabajo. |
|  | [`sync`](docs/commands.md#cmd-sync) | Sincronización final de una feature terminada: integra las dos ramas y la cierra. |
|  | [`abort`](docs/commands.md#cmd-abort) | Vuelve el worktree compartido a la base de integración. |
| **Seguir el avance** | [`follow`](docs/commands.md#cmd-follow) | Muestra el avance de un rol para un Monitor; termina cuando pasa su gate. |
|  | [`status`](docs/commands.md#cmd-status) | Muestra la feature activa, el avance de cada rol, los gates y la ETA. |
|  | [`eta`](docs/commands.md#cmd-eta) | Compara las estimaciones con las ejecuciones medidas y separa en cada una el tiempo del gate y el del modelo. |
| **Verificar el trabajo** | [`gate`](docs/commands.md#cmd-gate) | Ejecuta el gate de un rol: `GATE <rol>: OK` o el primer paso que falla. |
|  | [`hook`](docs/commands.md#cmd-hook) | El hook de cierre de cada agente (`SubagentStop` en Claude Code): ejecuta el gate donde trabajó el rol. |
|  | [`audit`](docs/commands.md#cmd-audit) | Audita los 7 checkpoints de calidad (C1-C7) de un paquete. |
|  | [`mutate`](docs/commands.md#cmd-mutate) | Hace mutation testing de las líneas que cambió la feature en un archivo. |
| **Aceptación (APS)** | [`generate`](docs/commands.md#cmd-generate) | Parsea cada feature a IR y escribe su entrypoint de Vitest. |
|  | [`acceptance-mutate`](docs/commands.md#cmd-acceptance-mutate) | Muta el Gherkin de una feature con el gherkin-mutator de APS. |
| **Agentes** | [`mcp`](docs/commands.md#cmd-mcp) | El servidor MCP que arranca el agente: las lecturas y acciones del pipeline como tools. |

Cada comando enlaza a su comportamiento completo (en inglés).

## Documentación

La documentación de referencia está en inglés.

| Guía | Para |
|---|---|
| [Commands](docs/commands.md) | Saber exactamente qué imprime, qué escribe y con qué código termina cada comando. |
| [Configuration](docs/config.md) | Escribir `bdd-pipeline.config.json`: dónde se busca, cada clave, los tipos de paso del gate, el lock, las plantillas de agentes. |
| [Per-project tuning](docs/tuning.md) | Configurar lo que `init` no puede adivinar y acelerar un gate o una cadena lentos. |
| [Acceptance](docs/acceptance.md) | Conectar el runtime de APS: los entrypoints generados, el módulo de steps y la mutación del Gherkin. |
| [Orquestación](docs/orchestration.md) | Llevar una feature por los roles como orquestador (en español). |
| [Self-hosting](docs/self-hosting.md) | Trabajar en bdd-pipeline mismo, juzgado por su propia copia estable. |

## Hecho con bdd-pipeline

Un proyecto desarrollado con este pipeline puede mostrar la marca junto a sus
otros badges. Se lee bien hasta los 16px.

| <img src="docs/assets/logo.svg" alt="" width="48"> | <img src="docs/assets/logo-light.svg" alt="" width="48"> |
|:---:|:---:|
| [`logo.svg`](docs/assets/logo.svg)<br>placa oscura, para fondos claros | [`logo-light.svg`](docs/assets/logo-light.svg)<br>placa clara, para fondos oscuros |

Basta con pegar esto en el README. El `<picture>` elige la placa que corresponde
al tema de GitHub de quien lee:

```html
<a href="https://github.com/reimonlp/bdd-pipeline">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/reimonlp/bdd-pipeline/main/docs/assets/logo-light.svg">
    <img src="https://raw.githubusercontent.com/reimonlp/bdd-pipeline/main/docs/assets/logo.svg" alt="Built with bdd-pipeline" height="24">
  </picture>
</a>
```

## Sobre qué se apoya

bdd-pipeline se apoya en el trabajo de Robert C. Martin ([Uncle Bob](https://github.com/unclebob)):
la [Acceptance Pipeline Specification](https://github.com/unclebob/Acceptance-Pipeline-Specification)
ejecuta y muta el Gherkin, y los gates llaman a su
[mutator](https://github.com/unclebob/mutator), [crapper](https://github.com/unclebob/crapper)
y [dryer](https://github.com/unclebob/dryer). El comando `mutate` de bdd-pipeline
es un motor más pequeño inspirado en su mutator.

## Desarrollo

```sh
npm ci
npm test        # tests de mutación de fechas con bb, después Vitest
npm run check   # chequeo de tipos con tsc
```

El CI (`.github/workflows/ci.yml`) ejecuta `npm run check`, `npm test` y
`npm run acceptance` en cada push a `main` y en cada pull request, con el
checkout de APS que necesitan los tests de Gherkin y el pytest que necesitan los
de Python; no instala Blood, y los tests que ejecutan `blood` se omiten sin él. Un push de `main` ejecuta antes los mismos tres en la máquina local
(`.githooks/pre-push`).

## Licencia

bdd-pipeline es software libre, publicado bajo la [GNU General Public License v3.0](LICENSE)
o cualquier versión posterior. Se puede usar en cualquier proyecto, abierto o
cerrado: el código, la configuración y los tests del proyecto no quedan cubiertos
por ella. Quien distribuya una versión modificada de bdd-pipeline debe compartir
su código bajo la misma licencia.
