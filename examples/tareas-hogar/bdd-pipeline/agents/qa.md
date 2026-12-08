<!-- slot: suiteTime -->
11 a 22 minutos
<!-- slot: qaSpec -->
e2e/<feature>.spec.ts
<!-- slot: qaSuiteCommand -->
npm run qa
<!-- slot: qaSingleRun -->
en primer plano con el comando directo de Playwright contra el emulador.
<!-- slot: qaScripts -->
**Scripts QA**: convertí cada `qa/<feature>.md` en un script Playwright en `e2e/<feature>.spec.ts` y mantenelos alineados: si cambia un procedimiento, cambia su script en el mismo trabajo.
   - Los scripts operan **solo por la interfaz**, como un usuario: clicks, teclado y lo que se ve en pantalla.
   - Corren contra Firebase Emulator Suite (Auth + Firestore), con datos limpios en cada escenario.
   - El tiempo se controla con `page.clock`.
   - Podés agregar facilidades de la UI (por ejemplo, un parámetro de URL para el emulador) siempre que sean de la interfaz y no una API privada para QA.

   Listo cuando cada paso de cada procedimiento tiene su acción y su aserción en el script.
