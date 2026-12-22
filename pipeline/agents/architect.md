<!-- slot: archCheck -->
**Checks automáticos**: `npm run check` (tsc) en verde. No hay checker de dependencias: verificá a mano que los comandos de `{{vars.coreDir}}/` no se importen entre sí salvo por módulos compartidos (`config.ts`, `marcadores.ts`, etc.) y que no haya ciclos.
<!-- slot: propertyTests -->
**Property tests**: este repo no usa fast-check y no se agregan dependencias. Si una regla nueva tiene una propiedad expresable (idempotencia, orden, rangos), cubrila con un test de tabla en `tests/`.
<!-- slot: architectGreen -->
`npm run test:unit`, `npm run acceptance` y `npm run check`
