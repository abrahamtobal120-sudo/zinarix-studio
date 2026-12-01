# Modo desarrollador de Zinarix Studio

El modo desarrollador abre un panel con el estado interno de la app, el registro, el rendimiento, las peticiones a los proveedores de IA, los flags experimentales y algunas herramientas de diagnóstico. Sirve para entender un fallo y para mandar un informe útil.

Todo se queda en esta PC: no hay telemetría y nada se envía a ningún servidor. El panel **nunca** muestra llaves de API, tokens, contraseñas ni cookies.

## Cómo se activa

1. Abre **Ajustes → Acerca de**.
2. Pulsa 7 veces seguidas el número de versión (sirve el ratón o Enter / Espacio con el foco en la versión).
   - Desde el 4.º toque aparece la cuenta ("Te faltan 3 toques para el modo desarrollador" hasta "Te falta 1 toque…"), que también se anuncia al lector de pantalla.
   - Si pasa más de 1,5 s entre dos toques, la cuenta empieza de nuevo.
3. Al 7.º toque sale el aviso "¡Modo desarrollador activado!" y junto a la versión aparece la etiqueta **Desarrollador**.

El modo se guarda en las preferencias de esta PC (`devMode`). No viaja con la cuenta ni con la licencia, y el teléfono (Zinarix Remote) no puede encenderlo.

## Cómo se abre el panel

- **Ctrl+Alt+Shift+D**.
- Paleta de comandos → "Abrir panel de desarrollador".
- Barra lateral → **Más** → "Panel de desarrollador".

El panel se abre como una pestaña del editor. Con el modo apagado no existen ni el atajo, ni el comando, ni la entrada en "Más".

## Las seis pestañas

| Pestaña              | Qué muestra                                                                                                                                                                                                                                                                                                     | Qué **no** muestra                                                                                                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estado**           | Un árbol de solo lectura con el estado de la app, la distribución de la ventana y las preferencias. Tiene búsqueda por nombre de clave, "Expandir todo", "En vivo (cada 2 s)" y "Copiar rama como JSON".                                                                                                        | El valor de toda clave cuyo nombre contenga `key`, `token`, `secret`, `password`, `auth`, `cookie`, `credential` o `license` (se ve `•••`). Cualquier llave dentro de un texto (sale `[REDACTADO]`). Lo escrito en los chats, salvo que actives "Mostrar contenido de chats". |
| **Registro**         | El registro de la app en vivo, con filtros por nivel y texto, pausa, selección de líneas, "Copiar selección", el detalle de una línea y "Abrir carpeta de registros".                                                                                                                                           | Llaves y contraseñas: el registro ya se escribe sin ellas, y se vuelve a pasar por el redactor al leerlo.                                                                                                                                                                     |
| **Rendimiento**      | Memoria y procesador de cada proceso, cuadros por segundo y tareas largas, con "Copiar instantánea".                                                                                                                                                                                                            | Nada de tus archivos ni de tus chats: solo cifras.                                                                                                                                                                                                                            |
| **Peticiones de IA** | Las últimas 200 peticiones a los proveedores, solo mientras el modo está encendido: proveedor, modelo, papel (chat, agente o edición), nombre del servidor, estado, tipo de error, tiempos, tokens, costo, reintentos y llamadas a herramientas. Con filtros, totales, detalle, "Limpiar" y "Copiar como JSON". | Cabeceras, el cuerpo de la petición, la respuesta, los mensajes, la URL con sus parámetros y el texto de los errores (solo su código). Se guardan solo en memoria y se borran al apagar el modo.                                                                              |
| **Flags**            | Las funciones experimentales (`viewTransitions`, `chatBlockFade` y `perfOverlay`), cada una con su interruptor, su valor por defecto y "Restablecer todos".                                                                                                                                                     | Ningún flag cambia lo que puede hacer el agente: solo cambian la interfaz.                                                                                                                                                                                                    |
| **Herramientas**     | Abrir DevTools, restablecer la caché, la distribución o las preferencias de interfaz (con confirmación), recargar la ventana, reiniciar la app, abrir las carpetas de datos y de registros, **Simular errores** y **Exportar paquete de diagnóstico…**                                                          | "Restablecer preferencias de interfaz" no toca los atajos, los modelos, las llaves ni el propio modo.                                                                                                                                                                         |

## Cómo se apaga

Cualquiera de estas opciones:

- El botón **Desactivar modo desarrollador** de la cabecera del panel (pide confirmación).
- Paleta de comandos → "Desactivar modo desarrollador".
- **Ajustes → Acerca de** → **Desactivar**, junto a la etiqueta Desarrollador.

Al apagarlo, en el momento:

- se cierra el panel y dejan de existir el atajo, el comando y la entrada en "Más";
- se olvidan las peticiones guardadas y se deja de seguir el registro;
- los flags vuelven a su valor por defecto (lo que elegiste se conserva para la próxima vez);
- el proceso principal rechaza todos los canales `dev:*`;
- en la app instalada desaparece el menú "Herramientas de desarrollo" y se cierran las DevTools abiertas.

## Paquete de diagnóstico

**Herramientas → Exportar paquete de diagnóstico…** guarda un solo archivo `zinarix-diagnostico-<fecha>.json`, en la carpeta que elijas. Antes de guardar, el diálogo deja elegir las secciones, incluir o no los atajos de teclado y ver el tamaño. "Ver contenido" lo abre en una pestaña de solo lectura.

Secciones:

1. **Acerca de:** versión, build y sistema operativo.
2. **Preferencias**, sin llaves (los atajos, solo si marcas "Incluir atajos de teclado").
3. **Flags** que cambiaste.
4. **Distribución** de la ventana.
5. **Rendimiento:** la última medida de la pestaña Rendimiento.
6. **Peticiones de IA**, con los mismos campos de la pestaña (sin su contenido).
7. **Errores recientes:** los últimos 50.
8. **Registro:** las últimas 2000 líneas.
9. **Sistema:** pantallas, escala, memoria y núcleos.

Antes de guardar, el paquete:

- quita las llaves, también las que están dentro de un texto normal o en variables de entorno;
- cambia las rutas dentro de las carpetas abiertas por `<carpeta>/…`;
- cambia tu carpeta personal por `~`;
- cambia los correos por `•••@•••`;
- pasa todo el texto una vez más por el redactor.

**Nunca lleva** conversaciones, contenido de archivos, cookies, llaves ni contraseñas. El "Exportar diagnóstico" normal (el `.txt`) sigue existiendo para todos, con el modo encendido o apagado.

## Reglas de seguridad y sus pruebas

Las seis reglas de la Fase 7 del rediseño, cada una con su prueba automática:

| #   | Regla                                                                                         | Prueba                                                                                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Ningún dato del modo sale de la PC. No hay telemetría.                                        | `devMode.test.ts`, "rule 1": ningún archivo del modo usa la red (`fetch`, `WebSocket`, `http`, `openExternal`…); el panel solo habla con el proceso principal por `dev:*`, `app.relaunch` y los eventos; el paquete solo se escribe donde elegiste.                                                                                   |
| 2   | Todo texto que se muestra o se exporta pasa por `redact` de `@omni/security`.                 | `devMode.test.ts`, "rule 2": una llave con forma conocida y otra que solo conoce el almacén, sembradas en el registro, una petición, el estado y el paquete, no salen en ninguna parte. `devSanitize.test.ts`: "Estado" no dibuja ni copia nada antes de que el proceso principal pase la instantánea por su redactor (`dev:redact`). |
| 3   | El visor de peticiones guarda solo una lista cerrada de campos.                               | `devMode.test.ts`: "(a) keeps only the 17 allowed fields" y "rule 3" (cabeceras, cuerpo, URL y mensajes nunca se guardan).                                                                                                                                                                                                            |
| 4   | El inspector oculta el valor de las claves con nombre de secreto.                             | `devSanitize.test.ts` ("sanitize") y `devMode.test.ts`, "rule 4": las ocho palabras, en cualquier lugar del nombre y con cualquier mayúscula.                                                                                                                                                                                         |
| 5   | Los canales `dev:*` responden solo con `prefs.devMode` verdadero **en el proceso principal**. | `devMode.test.ts`: cada método de `DevTools` rechaza con el modo apagado, y "rule 5" comprueba en el código que cada canal `dev:*` se registra una sola vez en `main.ts` y empieza con `devGuard()`, y que el preload no tiene comprobación propia.                                                                                   |
| 6   | El modo no da permisos nuevos al agente ni cambia las aprobaciones.                           | `devMode.test.ts`, "rule 6": solo el modo, su panel y sus menús leen `devMode` (ningún archivo del agente, herramientas ni aprobaciones, ni los paquetes ni el CLI); los flags solo los lee la interfaz; el teléfono no puede encender el modo ni un flag.                                                                            |

Además, "with the mode off (step 3)" comprueba que con el modo apagado ningún canal responde, no se guarda ninguna petición, no se sigue el registro, los flags valen su valor por defecto y el monitor de rendimiento no se monta.

## Revisión de seguridad (F7.4.10, 2026-11-30)

Hecha en la app compilada, con estas llaves de prueba (no son reales):

- una llave sin forma conocida, conectada a Mistral (está en el almacén y solo el proceso principal la conoce);
- una llave con forma de llave de OpenAI;
- las dos pegadas en una preferencia de texto (`fontFamily`) y escritas en el registro;
- además, una conversación real con Ollama.

Se recorrieron las seis pestañas y se leyó el portapapeles después de cada "Copiar". El script está en `%TEMP%\zs-f7410\va.mjs`; resultado: 35 de 35.

| Comprobación                                                                              | Resultado                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado: árbol expandido, con y sin "Mostrar contenido de chats"                           | Sin llaves. `fontFamily` se ve como `Consolas, [REDACTADO], [REDACTADO]`.                                                                                                                                    |
| Estado: "Copiar rama como JSON" en sus tres raíces y con los chats visibles               | Sin llaves en el portapapeles.                                                                                                                                                                               |
| Registro: la lista, el detalle de la línea sembrada y "Copiar selección" con todo elegido | La línea sembrada sale como `fallo con [REDACTADO] y [REDACTADO]`. Sin llaves.                                                                                                                               |
| Rendimiento: la vista y "Copiar instantánea"                                              | Sin llaves.                                                                                                                                                                                                  |
| Peticiones de IA: la lista, el detalle y "Copiar como JSON"                               | Salen las de Ollama, sin llaves.                                                                                                                                                                             |
| Flags y Herramientas                                                                      | Sin llaves.                                                                                                                                                                                                  |
| Paquete: "Ver contenido" y el archivo guardado (abierto a mano)                           | JSON válido con las 9 secciones; sin llaves, rutas, usuario ni correos.                                                                                                                                      |
| Red durante todo el recorrido (ventana y proceso principal)                               | Ninguna petición.                                                                                                                                                                                            |
| Con el modo apagado desde el botón del panel                                              | Los 12 canales `dev:*` rechazan; el panel se cierra; el atajo no lo abre; el contador de fps no sale aunque `perfOverlay` esté guardado (con el modo encendido sí salía); la cola de peticiones queda vacía. |

La revisión encontró dos fugas, ya arregladas:

1. **"Estado" mostraba la llave del almacén** si estaba pegada en una preferencia de texto. El redactor de la ventana solo reconoce la forma de las llaves; las del almacén solo las conoce el proceso principal. Ahora cada instantánea pasa por `dev:redact` (con la misma guarda del modo) antes de dibujarse o copiarse. Mientras tanto, la vista muestra "Leyendo el estado…" y, si falla, un error con "Reintentar".
2. **"Peticiones de IA" mostraba el nombre del modelo sin pasar por el redactor** (el paquete sí lo tapaba). Ahora el proveedor, el modelo y el servidor pasan por `redact` al guardarse, antes de cortarlos, y otra vez al leerse.

Límites conocidos:

- En "Estado" y en el paquete se tapa cualquier preferencia cuyo nombre contenga una de las ocho palabras, aunque sea un número (por ejemplo, `singleKeyShortcuts` o `mcpSamplingMaxTokens`). Se deja así por seguridad.
- "Registro" muestra rutas de tu PC (por ejemplo, en las pilas de error). No salen de la PC; en el paquete se acortan.
- `dev:redact` devuelve el texto que recibe ya tapado. Con el modo encendido, alguien que ya conozca una llave podría usarlo para confirmar que está guardada, pero nunca para leerla.
