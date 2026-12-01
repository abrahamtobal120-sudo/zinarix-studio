# Pruebas con lectores de pantalla — Zinarix Studio 0.7

Guía para que una persona compruebe, con un lector de pantalla de verdad, que Zinarix Studio se puede usar sin mirar la pantalla. Son **12 recorridos**. Cada uno dice las teclas exactas, lo que se debe oír y tiene una casilla por lector: NVDA, Narrador y VoiceOver.

- **Tarea del plan:** F6.5.2 (`docs/rediseno/README.md`). La pasada completa con personas es M.7 (F8.3.2).
- **Tiempo:** unos 45 minutos por lector.
- **Lo que se oye:** las frases de cada paso salen de la app compilada, medidas en el árbol de accesibilidad de Chromium (ver "Cómo se hizo esta guía"). Cada lector añade sus palabras y cambia el orden (ver "Cómo leer las tablas"). Lo que importa es que se oiga **el nombre**, **el tipo de control** y **el estado** que dice la tabla.

---

## 1. Antes de empezar

### 1.1 Lo que hace falta

1. **Zinarix Studio 0.7** instalado (o la app de desarrollo).
2. **Una carpeta de prueba** llamada `demo` con estos tres archivos:
   - `README.md` con el texto `# Hola`
   - `package.json` con el texto `{ "name": "demo" }`
   - `src/app.js` con este texto:

     ```js
     export function suma(a, b) {
       return a + b;
     }
     ```

3. **La carpeta como repositorio de Git con un primer commit.** En una terminal, dentro de `demo`:

   ```
   git init
   git add -A
   git commit -m "inicio"
   ```

4. **Un modelo de IA conectado** que sepa usar herramientas. Sirve uno local y gratis (Ollama con `qwen2.5-coder:7b`) o cualquiera de la nube.
5. **Para el recorrido 12:** un video corto **con voz** dentro de `demo` (por ejemplo `entrevista.mp4`) y una forma de transcribirlo (whisper.cpp instalado o un proveedor con transcripción).

### 1.2 Ajustes de Zinarix para la prueba

Abre **Ajustes → Accesibilidad** (Ctrl+, y escribe `accesibilidad`):

- **Anuncios al lector de pantalla:** déjalo en **Breves** (lo normal). En los recorridos 4 y 5 puedes probarlo también en **Completos**, que lee la respuesta entera.
- **Probar anuncio:** pulsa este botón. El lector debe decir una frase de prueba. **Si no la dice, para aquí:** el lector no está leyendo las regiones vivas y ningún recorrido va a sonar bien. Revisa la sección 2.

Los atajos de esta guía son los de fábrica. Si cambiaste alguno, mira el tuyo en **Ajustes → Atajos**.

### 1.3 macOS

En macOS, donde la guía dice **Ctrl** usa **Cmd** (Cmd+, , Cmd+Shift+P, Cmd+Alt+M…). **Alt** es **Option**. Las flechas, Tab, F6, Enter y Esc son iguales.

---

## 2. Cómo activar cada lector

|                              | NVDA (Windows)                                                                                                                              | Narrador (Windows)                                                                                                                                           | VoiceOver (macOS)                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| **Encender / apagar**        | Ctrl+Alt+N (con el acceso directo del escritorio)                                                                                           | Ctrl+Win+Enter                                                                                                                                               | Cmd+F5                                                                                                            |
| **Tecla del lector**         | Insert (o Bloq Mayús, si lo elegiste)                                                                                                       | Bloq Mayús o Insert                                                                                                                                          | Ctrl+Option ("VO")                                                                                                |
| **Callar**                   | Ctrl                                                                                                                                        | Ctrl                                                                                                                                                         | Ctrl                                                                                                              |
| **Leer el control enfocado** | Insert+Tab                                                                                                                                  | Narrador+Tab                                                                                                                                                 | VO+F3                                                                                                             |
| **Modo de exploración**      | Insert+Espacio cambia entre modo foco y modo exploración                                                                                    | Narrador+Espacio (modo de examen)                                                                                                                            | VO+flechas recorre la ventana                                                                                     |
| **Para esta guía**           | Usa el **modo foco**: NVDA entra solo al llegar a una caja de texto. Si una tecla no hace nada, pulsa Insert+Espacio hasta oír "modo foco". | Deja el **modo de examen apagado**. Si las flechas leen la página en vez de mover el control, pulsa Narrador+Espacio hasta oír "modo de examen desactivado". | Deja "Navegación rápida" apagada (flechas izquierda y derecha juntas). Para interactuar con un grupo, VO+Mayús+↓. |

**Recomendado en Windows:** abre Zinarix **después** de encender el lector. El editor de código (Monaco) detecta al lector al arrancar y entra en su modo para lectores. Si encendiste el lector con Zinarix ya abierto, ciérralo y vuelve a abrirlo.

---

## 3. Cómo leer las tablas

- **Tecla:** lo que pulsas. `Tab ×5` es pulsar Tab cinco veces. Las teclas entre corchetes, como `[escribe Hola]`, son texto que escribes.
- **Se oye:** el nombre del control, su tipo y su estado (lo que el lector dice al llegar). Entre comillas va el texto exacto de la app. Las frases que empiezan con 🔊 son **anuncios**: los dice el lector sin que el foco se mueva.
- **Las palabras del tipo cambian según el lector**, y también el orden:

| La guía dice       | NVDA suele decir                                  | Narrador suele decir                  | VoiceOver suele decir             |
| ------------------ | ------------------------------------------------- | ------------------------------------- | --------------------------------- |
| botón              | botón                                             | botón                                 | botón                             |
| botón (presionado) | botón de alternancia, presionado                  | botón de alternancia, activado        | botón de activación, seleccionado |
| pestaña            | pestaña, seleccionada                             | elemento de pestaña, seleccionado     | pestaña, seleccionada, 1 de N     |
| cuadro combinado   | cuadro combinado, contraído / expandido           | cuadro combinado                      | cuadro combinado                  |
| elemento de árbol  | elemento de árbol, contraído / expandido, nivel 1 | elemento de árbol, contraído, nivel 1 | fila, contraída, nivel 1          |
| control deslizante | control deslizante, 100 %                         | control deslizante, 100 %             | regulador, 100 %                  |
| editor             | edición multilínea                                | editar                                | área de texto                     |
| artículo           | artículo                                          | artículo                              | artículo                          |
| grupo              | agrupación                                        | grupo                                 | grupo                             |

**Marca la casilla** del lector cuando todo el recorrido se pudo hacer **solo con el teclado** y se oyó lo que dice la tabla (o lo mismo con otras palabras). Si algo no se oye, no se puede hacer o se oye otra cosa, deja la casilla vacía y escribe en **Notas** el paso, el lector y lo que se oyó.

---

## 4. Resumen de resultados

| #   | Recorrido                                   | NVDA | Narrador | VoiceOver |
| --- | ------------------------------------------- | ---- | -------- | --------- |
| 1   | Abrir una carpeta                           | ☐    | ☐        | ☐         |
| 2   | Recorrer el explorador                      | ☐    | ☐        | ☐         |
| 3   | Abrir y editar un archivo                   | ☐    | ☐        | ☐         |
| 4   | Enviar un mensaje y oír la respuesta        | ☐    | ☐        | ☐         |
| 5   | Aprobar una acción del agente               | ☐    | ☐        | ☐         |
| 6   | Revisar un diff                             | ☐    | ☐        | ☐         |
| 7   | Hacer un commit                             | ☐    | ☐        | ☐         |
| 8   | Cambiar de modelo                           | ☐    | ☐        | ☐         |
| 9   | Abrir Ajustes y cambiar el tamaño del texto | ☐    | ☐        | ☐         |
| 10  | Usar la paleta de comandos                  | ☐    | ☐        | ☐         |
| 11  | Mover un clip en la línea de tiempo         | ☐    | ☐        | ☐         |
| 12  | Exportar un video con subtítulos            | ☐    | ☐        | ☐         |

Quién probó, fecha, versión de Zinarix y versión de cada lector:

- NVDA: ……
- Narrador: ……
- VoiceOver: ……

---

## 5. Los 12 recorridos

### Teclas para moverse por toda la app

- **F6 / Shift+F6:** pasan de una zona a otra. Las zonas son la barra de actividad, la barra lateral, el editor, el panel inferior, el chat y la barra de estado. En Video Studio, F6 recorre las zonas del estudio.
- **Tab / Shift+Tab:** pasan de un control al siguiente dentro de la zona.
- **Flechas:** se mueven dentro de un grupo (pestañas, árbol, listas, menús).
- **Esc:** cierra el menú o el diálogo y devuelve el foco a donde estaba.

### Recorrido 1 — Abrir una carpeta

**Antes:** Zinarix abierto sin ninguna carpeta (la primera vez, o con Archivo → Cerrar carpeta).

| Tecla                           | Se oye                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| F6                              | "Explorador", botón (presionado), "Explorador Ctrl+Shift+E"                                                  |
| F6                              | "Abrir carpeta", botón                                                                                       |
| Enter                           | Se abre el diálogo de carpetas de Windows (o de macOS). Lo lee el lector como cualquier diálogo del sistema. |
| [elige la carpeta `demo`] Enter | 🔊 "Carpeta abierta: demo". El foco queda en "Buscar en archivos", botón.                                    |

**Otra forma:** Ctrl+O abre el mismo diálogo desde cualquier sitio.

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 2 — Recorrer el explorador

**Antes:** la carpeta `demo` abierta.

| Tecla                               | Se oye                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| F6 (hasta oír "Buscar en archivos") | "Buscar en archivos", botón, "Ctrl+Shift+F"                                                           |
| Tab ×4                              | "Nuevo archivo", "Nueva carpeta", "Agregar carpeta al área de trabajo…" y "Actualizar", todos botones |
| Tab                                 | "src", elemento de árbol, contraído, nivel 1                                                          |
| ↓                                   | "package.json", elemento de árbol, nivel 1                                                            |
| ↓                                   | "README.md", elemento de árbol, nivel 1                                                               |
| Inicio                              | "src", elemento de árbol, contraído, nivel 1                                                          |
| →                                   | "src", **expandido**                                                                                  |
| ↓                                   | "app.js", elemento de árbol, **nivel 2**                                                              |
| ←                                   | "src", expandido, nivel 1 (sube a la carpeta)                                                         |
| ←                                   | "src", **contraído**                                                                                  |
| Fin                                 | "README.md" (la última fila)                                                                          |
| Inicio, luego [escribe `r`]         | "README.md" (salta a la primera fila que empieza con esa letra)                                       |
| Shift+F10                           | Se abre el menú del archivo: "Nuevo archivo", elemento de menú                                        |
| ↓ / ↑                               | Las demás opciones del menú                                                                           |
| Esc                                 | Vuelve a "README.md", elemento de árbol, **seleccionado**                                             |

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 3 — Abrir y editar un archivo

**Antes:** el foco en "README.md" del explorador (recorrido 2).

| Tecla                        | Se oye                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enter                        | Se abre el archivo y el foco pasa al editor: "Editor content", editor, texto multilínea. Según el lector, se lee también la línea del cursor, "# Hola". |
| ↓ / ↑                        | Cada línea del archivo                                                                                                                                  |
| Ctrl+Fin                     | La última línea (vacía)                                                                                                                                 |
| [escribe `Fin de la prueba`] | Cada letra o palabra, según cómo tengas el eco del teclado                                                                                              |
| Ctrl+S                       | 🔊 "Guardado"                                                                                                                                           |
| Shift+F6                     | El foco vuelve a la zona anterior (la barra lateral)                                                                                                    |
| F6                           | De vuelta al editor, en la línea donde estabas                                                                                                          |
| Ctrl+W                       | Se cierra la pestaña del archivo                                                                                                                        |

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 4 — Enviar un mensaje y oír la respuesta

**Antes:** la carpeta abierta y un modelo conectado.

| Tecla                                                                 | Se oye                                                                                                                                                                                  |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F6 (hasta oír "Mensaje para la IA")                                   | "Mensaje para la IA", editar texto multilínea                                                                                                                                           |
| [escribe `Hola, ¿quién eres?`] Enter                                  | 🔊 "<modelo> está respondiendo". Mientras escribe **no** se lee palabra por palabra. Al terminar: 🔊 "Respuesta lista" (con **Anuncios: completos**, también el texto de la respuesta). |
| Alt+↑                                                                 | "<modelo>, <hora>", artículo (la respuesta)                                                                                                                                             |
| ↓ (NVDA en modo exploración, Narrador en modo de examen o VO+flechas) | El texto de la respuesta, línea a línea                                                                                                                                                 |
| Alt+↑                                                                 | "Tú, <hora>", artículo (tu mensaje)                                                                                                                                                     |
| Tab                                                                   | "Editar", botón                                                                                                                                                                         |
| Alt+↓                                                                 | "<modelo>, <hora>", artículo                                                                                                                                                            |
| Alt+Fin                                                               | De vuelta a "Mensaje para la IA"                                                                                                                                                        |

Si la respuesta falla, se oye un aviso urgente con el motivo (por ejemplo, sin conexión).

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 5 — Aprobar una acción del agente

**Antes:** el foco en "Mensaje para la IA" (recorrido 4).

| Tecla                                                         | Se oye                                                                                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shift+Tab (repite hasta oír "Modo Agente")                    | 🔊 "Modo Agente: Trabaja en el proyecto; apruebas cada cambio". Cada Shift+Tab pasa al modo siguiente (Preguntar, Plan, Agente, Auto-aprobar).                                           |
| [escribe `Ejecuta el comando echo hola en la terminal`] Enter | 🔊 "<modelo> está respondiendo" y luego, **urgente**: 🔊 "El agente pide permiso para ejecutar comando: echo hola. Riesgo bajo. Alt+A para ir a la aprobación." El foco **no** se mueve. |
| Alt+A                                                         | "El agente pide permiso para ejecutar comando: echo hola. Riesgo bajo.", grupo                                                                                                           |
| Tab                                                           | "run_command echo hola Espera tu aprobación", botón, expandido                                                                                                                           |
| Tab                                                           | "Aprobar", botón                                                                                                                                                                         |
| Tab                                                           | "Siempre este comando (esta conversación)", botón                                                                                                                                        |
| Tab                                                           | "Rechazar", botón                                                                                                                                                                        |
| Alt+A                                                         | De vuelta al grupo de la aprobación                                                                                                                                                      |
| Enter                                                         | Se aprueba. El foco vuelve a "Mensaje para la IA". Al terminar: 🔊 "Respuesta lista".                                                                                                    |

**Rechazar:** en el grupo, **Esc** rechaza (igual que el botón "Rechazar").

**Si el modelo no pide permiso:** algunos modelos contestan sin usar herramientas. Repite la pregunta pidiendo de forma directa "usa la herramienta run_command". Alt+A sin nada pendiente dice 🔊 "No hay nada pendiente de aprobar en este chat".

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 6 — Revisar un diff

**Antes:** el chat en modo Agente (recorrido 5), con el foco en "Mensaje para la IA".

| Tecla                                                                          | Se oye                                                                                                                                                         |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [escribe `En src/app.js cambia "return a + b;" por "return a + b + 0;"`] Enter | 🔊 (urgente) "El agente pide permiso para editar archivo: src/app.js. Riesgo bajo. Alt+A para ir a la aprobación."                                             |
| Alt+A                                                                          | "El agente pide permiso para editar archivo: src/app.js. Riesgo bajo.", grupo                                                                                  |
| Tab                                                                            | "edit_file src/app.js Espera tu aprobación", botón, expandido                                                                                                  |
| Tab                                                                            | "Antes: src/app.js", editor (solo lectura). ↓ y ↑ leen las líneas de antes.                                                                                    |
| Tab                                                                            | "Después: src/app.js", editor. ↓ y ↑ leen las líneas nuevas.                                                                                                   |
| Tab                                                                            | "Aprobar", botón                                                                                                                                               |
| Alt+A, Enter                                                                   | Se aprueba el cambio. 🔊 "Respuesta lista".                                                                                                                    |
| Alt+↑                                                                          | "<modelo>, <hora>", artículo                                                                                                                                   |
| Tab (hasta oír "Revisar cambios")                                              | Pasa por las tarjetas de las herramientas ("read_file…", "edit_file src/app.js src/app.js editado Hecho"), sus editores, "Copiar", "Citar" y "Pasar a otra IA" |
| Enter en "Revisar cambios"                                                     | Se abre la revisión: "Cerrar", botón                                                                                                                           |
| Tab                                                                            | "Abrir archivo", "Aceptar todo", "Rechazar todo", "Aceptar" (presionado), "Rechazar" y "Cancelar", todos botones                                               |
| Esc                                                                            | Se cierra y el foco vuelve a "Revisar cambios", botón                                                                                                          |

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 7 — Hacer un commit

**Antes:** la carpeta con cambios sin confirmar (los del recorrido 6, o edita `README.md`).

| Tecla                                      | Se oye                                                                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+Shift+G                               | Se abre el panel de Git en la barra lateral                                                                                                                                                     |
| F6 (hasta oír "Revisar cambios con IA")    | "Revisar cambios con IA (local, rama o PR)", botón                                                                                                                                              |
| Tab ×3                                     | "Actualizar", "Más acciones de Git" (botón con menú) y "master" (botón, "Ramas")                                                                                                                |
| Tab                                        | "Cambios2", botón de opción, seleccionado (el número es la cantidad de archivos cambiados)                                                                                                      |
| Tab                                        | "Publicar en GitHub" y "Conectar URL…" (solo sin remoto), luego "Mensaje del commit", editar texto multilínea                                                                                   |
| Tab ×5                                     | "Mensaje con IA", "Corregir último" (casilla), "Descartar todos los cambios", "Preparar todo" y la primera fila: "README.md Abrir archivo Descartar cambios Preparar (stage) modificado", botón |
| Enter                                      | Se abre el diff del archivo: "Abrir archivo", botón                                                                                                                                             |
| Tab                                        | "Cerrar", botón; luego "Antes: README.md" y "Después: README.md", editores                                                                                                                      |
| Esc                                        | Vuelve a la fila del archivo                                                                                                                                                                    |
| Shift+Tab (hasta oír "Mensaje del commit") | "Mensaje del commit", editar texto multilínea                                                                                                                                                   |
| [escribe `Primer cambio`] Ctrl+Enter       | 🔊 "Commit creado"                                                                                                                                                                              |

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 8 — Cambiar de modelo

**Antes:** el foco en "Mensaje para la IA".

| Tecla                                          | Se oye                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+Alt+M                                     | Se abre el selector: "Buscar entre N modelos… (nombre, proveedor, id)", cuadro combinado, expandido. Se lee el primer proveedor, por ejemplo "Ollama (local) 2 modelos · … Conectado". |
| ↓ / ↑                                          | Los proveedores, uno a uno, con su estado ("Conectado" o "Sin conectar")                                                                                                               |
| [escribe parte del nombre, por ejemplo `qwen`] | Se lee el primer modelo que coincide: nombre, proveedor, contexto y precio                                                                                                             |
| ↓ / ↑                                          | Los demás modelos que coinciden                                                                                                                                                        |
| Enter                                          | Se elige. 🔊 "Chat: <modelo>". El foco vuelve al botón del modelo del chat, que dice el modelo nuevo.                                                                                  |

**Otra forma:** desde "Mensaje para la IA", Tab hasta el botón del modelo ("Modelo de este chat") y Enter. Se abre el mismo selector y al elegir se oye 🔊 "Modelo de este chat: <modelo>" (ver "Diferencias conocidas").

**Si eliges un modelo de un proveedor sin conectar**, Enter abre Proveedores para conectarlo ("Buscar proveedor…").

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 9 — Abrir Ajustes y cambiar el tamaño del texto

**Antes:** cualquier sitio de la app.

| Tecla                                                       | Se oye                                                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+,                                                      | Se abre Ajustes: "Buscar en ajustes…", cuadro combinado                                                                                                                               |
| [escribe `tamaño del texto`]                                | Se lee el primer resultado: "Tamaño del texto Accesibilidad"                                                                                                                          |
| ↓ / ↑                                                       | Los demás resultados ("Aumentar tamaño del texto Atajos de teclado"…)                                                                                                                 |
| ↑ (hasta volver a "Tamaño del texto Accesibilidad") y Enter | Se abre la sección Accesibilidad y el foco pasa a: "Tamaño del texto", control deslizante, "100 %", "Del 80 % al 200 %. Cambia el texto de toda la app, del editor y de la terminal." |
| →                                                           | "110 %" (el texto de toda la app crece al momento)                                                                                                                                    |
| →                                                           | "120 %"                                                                                                                                                                               |
| ← ←                                                         | "110 %", "100 %"                                                                                                                                                                      |
| Esc                                                         | Se cierra Ajustes y el foco vuelve al control donde estabas antes de abrirlo                                                                                                          |

**Otra forma, por secciones:** con la búsqueda vacía, Tab lleva a la lista de secciones ("Apariencia", botón). ↓ pasa a "Accesibilidad" y Enter la abre.

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 10 — Usar la paleta de comandos

**Antes:** cualquier sitio de la app.

| Tecla                                 | Se oye                                                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+Shift+P                          | "Busca archivos. Escribe > comandos, @ símbolos, # chats, : línea", cuadro combinado, expandido, con el texto ">". Se lee el primer comando, "Abrir carpeta… Ctrl O". |
| [escribe `reducir tamaño`]            | "Reducir tamaño del texto Comandos"                                                                                                                                   |
| Enter                                 | Se cierra la paleta y se oye 🔊 "Tamaño del texto: 90 %"                                                                                                              |
| Ctrl+Shift+P                          | Se abre otra vez. Arriba queda el último comando usado: "Reducir tamaño del texto".                                                                                   |
| [escribe `aumentar tamaño del`] Enter | 🔊 "Tamaño del texto: 100 %"                                                                                                                                          |

**Lo que se puede escribir:** sin ">" la paleta busca archivos, "@" busca símbolos del archivo, "#" busca chats y ":" va a una línea.

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 11 — Mover un clip en la línea de tiempo

**Antes:** un video en la carpeta (`entrevista.mp4` o cualquier otro) y el foco en el explorador.

| Tecla                                      | Se oye                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| ↓ / ↑ (hasta oír "entrevista.mp4") y Enter | Se abre Video Studio con el clip en la línea de tiempo: "Zinarix Video Studio", aplicación |
| F6                                         | "Archivo: nuevo, abrir, guardar, importar", botón con menú (barra superior)                |
| F6                                         | "Importar", botón (panel de medios)                                                        |
| F6                                         | "Posición de la imagen (flechas para moverla)", control deslizante (visor)                 |
| F6                                         | "Volumen · 100 %", control deslizante (inspector)                                          |
| F6                                         | "Clip entrevista.mp4, pista V1, de 00:00 a 00:08", botón (línea de tiempo)                 |
| Enter                                      | 🔊 "Elegido: entrevista.mp4"                                                               |
| Alt+→                                      | 🔊 "Movido a 00:00,03" (un cuadro). El nombre del clip cambia a "de 00:00,03 a …".         |
| Alt+Shift+→                                | 🔊 "Movido a 00:01,03" (un segundo)                                                        |
| Alt+←                                      | 🔊 "Movido a 00:01"                                                                        |
| Alt+↑                                      | 🔊 "Pasado a la pista V2". El foco sigue en el clip: "Clip entrevista.mp4, pista V2, …".   |
| Alt+↓                                      | 🔊 "Pasado a la pista V1"                                                                  |
| Ctrl+Z                                     | Se deshace el último paso                                                                  |

**Otras teclas sobre un clip:** ← y → van al clip anterior o siguiente de la pista. ↑ y ↓ van a la pista de arriba o de abajo. **S** divide el clip en el cabezal. **[** y **]** recortan el inicio o el final hasta el cabezal. **Supr** borra el clip. Shift+F10 abre su menú. **Tab** sale de los clips (son un solo paso de Tab).

**El cabezal:** desde el clip, Tab hasta oír "Cabezal de reproducción", control deslizante. ← y → lo mueven un cuadro, Shift+← y Shift+→ un segundo, e Inicio y Fin lo llevan a los extremos.

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

### Recorrido 12 — Exportar un video con subtítulos

**Antes:** el video del recorrido 11 en la línea de tiempo y transcrito. Para transcribirlo: F6 hasta el panel de medios, la pestaña "IA" y luego el botón "Transcribir". Si no lo transcribes, el video se exporta igual, pero sin subtítulos (ver el último paso).

| Tecla                             | Se oye                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ctrl+E                            | Se abre "Exportar": "YouTube 1080p", botón de opción, seleccionado                                                                                                                                                                                                                                                                       |
| Tab ×8                            | "Resolución · 1920×1080", "Fotogramas por segundo", "Calidad (CRF) · 20", "Velocidad de codificación", "Audio", "Volumen final" y "Rango" (cuadros combinados y un control deslizante), y luego "Subtítulos", cuadro combinado, "Quemados en la imagen", "Una pista o un archivo aparte dejan que quien mira los encienda o los apague…" |
| Alt+↓                             | Se abre la lista                                                                                                                                                                                                                                                                                                                         |
| ↓                                 | "Pista que se puede apagar"                                                                                                                                                                                                                                                                                                              |
| ↓                                 | "Archivo aparte (.srt y .vtt)"                                                                                                                                                                                                                                                                                                           |
| ↑ y Enter                         | Queda "Pista que se puede apagar"                                                                                                                                                                                                                                                                                                        |
| Tab                               | "Exportar descripciones (.txt y .vtt)", casilla, no marcada                                                                                                                                                                                                                                                                              |
| Tab (hasta oír "Exportar", botón) | Si falta algo, antes se oyen "Transcribir" o "Escribir el texto" (botones que lo arreglan)                                                                                                                                                                                                                                               |
| Enter                             | Se abre el diálogo de Guardar del sistema. Escribe el nombre y Enter.                                                                                                                                                                                                                                                                    |
| (esperar)                         | Se abre la cola de exportación: 🔊 "salida.mp4 Renderizando · 0 %", luego el avance, y al final 🔊 "Listo" y 🔊 "Video exportado: salida.mp4". El foco queda en la cola ("Cerrar", "Abrir carpeta", "Quitar de la lista: salida.mp4").                                                                                                   |
| Esc                               | Se cierra la cola                                                                                                                                                                                                                                                                                                                        |

**Sin transcripción**, al terminar se oye 🔊 "No hay subtítulos que exportar: transcribe la voz primero."

**Comprobar el resultado:** abre `salida.mp4` en un reproductor que muestre pistas de subtítulos (VLC, Películas y TV). Debe tener una pista de subtítulos que se puede encender y apagar.

NVDA ☐ · Narrador ☐ · VoiceOver ☐

Notas: ……

---

## 6. Diferencias conocidas

Cosas que ya se sabe que suenan o funcionan distinto. **No** cuentan como fallo del recorrido, pero anótalas si molestan más de lo que dice aquí.

1. **El primer Tab de la app va a la burbuja de ayuda** ("Chat con Zinarix AI · Ayuda de Zinarix…"). El segundo y el tercero son los enlaces "Saltar al editor" y "Saltar al chat". Para moverse es mejor F6.
2. **En "Mensaje para la IA", Shift+Tab no retrocede: cambia de modo** (Preguntar, Plan, Agente, Auto-aprobar) y anuncia el modo nuevo. Para salir de la caja usa Tab o F6. El atajo se puede cambiar en Ajustes → Atajos ("Chat: cambiar de modo").
3. **El editor de código dice "Editor content", en inglés.** Es el nombre que le pone el editor (Monaco). VoiceOver puede añadir "editor".
4. **El editor necesita que el lector esté encendido antes de abrir Zinarix** para entrar en su modo para lectores (ver la sección 2). Si no, las flechas pueden no leer las líneas: cierra y abre Zinarix.
5. **Los avisos pueden terminar con "Cerrar"**, que es el nombre del botón × del aviso. Algunos lectores lo dicen al leer el aviso.
6. **Las filas de Git leen todo su contenido de una vez:** "README.md Abrir archivo Descartar cambios Preparar (stage) modificado". Los tres botones se alcanzan con Tab después de la fila.
7. **"Cambios2" se lee junto**, sin pausa entre la palabra y el número de archivos.
8. **En el selector de modelos, cada opción se lee como una sola frase larga.** Incluye las iniciales del proveedor, el nombre, el proveedor, el contexto y el precio, por ejemplo "MO demo en uso Local Mock · demo Gratis Gratis Usar".
9. **El selector abierto desde el botón del modelo del chat no se cierra al elegir.** Se oye "Modelo de este chat: <modelo>" y hay que pulsar Esc. Desde Ctrl+Alt+M sí se cierra.
10. **En Video Studio, Shift+Tab desde el principio del estudio sale a los controles de la app que quedan detrás** (el chat, la barra de estado). Usa F6 y Shift+F6, que se quedan dentro del estudio.
11. **La barra de "Controlar la compu" no recibe el foco.** Mientras la IA usa el ratón y el teclado, Zinarix se minimiza y la barra con el paso, "Pausar", "Ver chat" y "Detener" queda encima, pero no se puede alcanzar con Tab. Para detener: Ctrl+Alt+Esc.
12. **Los atajos Ctrl+O, Ctrl+, , Ctrl+Shift+P, Ctrl+Shift+E y Ctrl+Shift+G son del menú de la app.** Funcionan desde cualquier sitio, también con el foco en el editor.
13. **Ctrl+Shift+E y Ctrl+Shift+G abren y cierran.** Si el panel ya estaba abierto, la primera pulsación lo cierra. Pulsa otra vez.

---

## 7. Cómo se hizo esta guía y su verificación

### 7.1 De dónde sale "Se oye"

Cada tabla sale de recorrer la app compilada **solo con el teclado** y leer, después de cada tecla, el control enfocado en el árbol de accesibilidad de Chromium. Del árbol salen el rol, el nombre, el valor, los estados y la descripción, que es lo que reciben NVDA, Narrador y VoiceOver. También se leyó todo lo que llega a las regiones vivas (los anuncios 🔊).

- **Lo que no salió del árbol:** los diálogos del sistema (abrir carpeta y guardar), que se simularon.
- **El modelo de IA:** en los recorridos 4 a 6 respondió un modelo falso local, que pidió las mismas herramientas que pide uno real.

### 7.2 Lo que se arregló al escribirla

Al recorrer la app para escribir la guía aparecieron estos problemas, y se arreglaron:

- **Buscador de Ajustes (recorrido 9):**
  - Las flechas movían el resultado resaltado, pero el lector no lo oía. Ahora el cuadro anuncia el resultado activo.
  - Enter dejaba el foco en la búsqueda. Ahora el foco pasa a la opción encontrada.
- **F6 hasta el chat (recorridos 4 a 6):** el foco caía en la pestaña "Chat 1", desde donde Alt+Fin no llega a la caja. Ahora va directo a "Mensaje para la IA" (después vuelve a donde estabas).
- **Diff del agente y de Git (recorridos 6 y 7):** los dos lados se leían como cajas de texto sin nombre. Ahora se llaman "Antes: <archivo>" y "Después: <archivo>".
- **Abrir un video desde el explorador (recorrido 11):** solo se podía con doble clic. Ahora Enter sobre un video, un audio o un `.zvproj` lo abre en Video Studio.
- **F6 en Video Studio (recorrido 11):** no hacía nada, y la línea de tiempo quedaba a unas 95 pulsaciones de Tab. Ahora F6 recorre las zonas del estudio y en la línea de tiempo empieza en los clips.
- **Abrir una carpeta (recorrido 1):** no se anunciaba nada y el foco se perdía. Ahora se oye "Carpeta abierta: <nombre>" y el foco pasa a la barra lateral.

### 7.3 Prueba de la guía (F6.5.2)

**Lo que pide el plan:** recorrer 2 de los 12 recorridos con Narrador siguiendo solo el documento.

**Lo que se hizo:** se siguieron solo las teclas de este documento en los recorridos **9** y **10**, con la app compilada y Windows 11. Lo que diría el lector se comparó con la columna "Se oye", usando el mismo árbol de accesibilidad que lee Narrador.

- **El resultado está en el README**, en la entrada de F6.5.2 de la sección E.
- **Falta la prueba con Narrador de verdad:** escuchar los mismos dos recorridos lo tiene que hacer una persona, y queda para M.7.
