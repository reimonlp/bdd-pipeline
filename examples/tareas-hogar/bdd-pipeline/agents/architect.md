<!-- slot: archCheck -->
**Checks automáticos**: mantené `npm run check:arch` (dirección de dependencias, imports prohibidos en `core/`, ciclos). La lista de dependencias permitidas describe la estructura deseada: si la corrección correcta es una llamada hacia adentro, actualizá la lista.
<!-- slot: propertyTests -->
**Property tests** con fast-check en `npm run test:props`: invariantes, rangos amplios de entrada, idempotencia, orden. Los candidatos naturales son las reglas de estado, la cobertura de ocurrencias y el ordenamiento. Listo cuando cada regla del core con una propiedad expresable tiene la suya.
<!-- slot: architectGreen -->
`npm run test:unit`, `npm run acceptance`, `npm run test:props` y `npm run check:arch`
