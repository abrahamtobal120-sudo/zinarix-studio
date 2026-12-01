# Plan por fases: lo que le falta a Zinarix Studio

Fecha: 2026-11-20. Revisé el código el mismo día, así que la lista de lo que falta ya no incluye lo que el código tiene.

---

## ✅ Lo que ya tiene (no hay que hacerlo, solo terminar o pulir)

| Área                       | Qué hay en el código                                                                                                                                                       | Dónde                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Depurador visual           | Panel de depuración con puntos de parada, por DAP (Python, C#, etc.) y CDP (Node/Chrome), con source maps                                                                  | `src/main/debug/*`, `components/DebugPanel.tsx`                  |
| Autocompletado LSP         | Cliente LSP para Python (pyright/basedpyright), Java (jdtls), Go (gopls), Rust (rust-analyzer), C/C++ (clangd), C# (csharp-ls/OmniSharp), con instrucciones de instalación | `src/main/lsp.ts`, `src/shared/lsp.ts`, `renderer/lsp.ts`        |
| Notebooks Jupyter          | Kernel de Jupyter en el proceso principal                                                                                                                                  | `src/main/jupyter.ts`                                            |
| Extensiones                | Tienda de Open VSX e instalación de `.vsix`                                                                                                                                | `src/main/extensions/*`                                          |
| Visor y estudio 3D         | Visor three.js (glb, obj, stl, fbx…), escena con gizmos, herramientas rápidas                                                                                              | `components/three/*`                                             |
| 3D con IA                  | Texto → modelo 3D (Replicate)                                                                                                                                              | `src/main/gen3d.ts`, `Gen3DDialog.tsx`                           |
| Conexión con Blender       | Puente con Blender (addon Python), render, la IA lo controla con herramientas                                                                                              | `blenderBridge.ts`, `scene3d.ts`, `scene3dTools.ts`, `blender/`  |
| Imagen, video y voz con IA | `generate_image`, `generate_video` y `generate_speech`                                                                                                                     | `src/main/media.ts`, `mediaTools.ts`                             |
| Editor de video            | Línea de tiempo, cortes, transiciones, subtítulos, silencios, muletillas, edición por texto, formato vertical, exportar                                                    | `components/video/*`                                             |
| Video pro (parcial)        | Velocidad de clip, fotogramas clave de transformación, panel de color con scopes                                                                                           | `Inspector.tsx`, `ColorPanel.tsx`, `colorGrade.ts`, `Scopes.tsx` |
| Control del equipo         | Uso de la computadora (computer use)                                                                                                                                       | `computer*.ts` (nuevo, sin commit)                               |

> Tarea de la Fase 0: **probar cada uno en la app real** y anotar qué funciona de verdad y qué está a medias.

---

## Fase 0: verificar y pulir lo que ya existe (1 semana)

- [~] Depurador: probar puntos de parada, variables, pila y "paso a paso" con Node, Python y C#. Agregar puntos de parada condicionales y logpoints si no están. **Hecho (2026-11-21):** los condicionales ya existían; se agregaron **logpoints** (clic derecho en el margen o el botón 💬 del panel; `x = {x}` imprime sin detenerse). En Node (CDP) se convierten en una condición que imprime; en DAP se mandan como `logMessage` si el adaptador los soporta (si no, no se envían, para que no se detenga). Probado con un programa de Node real (`test/logpoints.test.ts`). Falta probar Python y C# (no instalados aquí).
- [~] LSP: probar cada lenguaje. Detectar si falta el servidor y ofrecer instalarlo con un clic. **Hecho (2026-11-21):** indicador en la barra de estado con el servidor del archivo abierto ("pyright" o "Python: sin autocompletado"); al hacer clic muestra las opciones con **"Instalar en la terminal"** (el comando según el sistema: npm, pip, winget, brew, apt…) y "Volver a buscar". Código: `LspStatusItem.tsx`, `installCommand` en `shared/lsp.ts`. Falta probar cada lenguaje con su servidor instalado.
- [x] Jupyter: solo estaba el kernel, sin vista. Se hizo en la Fase 2A.
- [ ] Extensiones: confirmar qué tipos de extensión funcionan (temas, snippets, gramáticas, LSP). Documentar que las extensiones que usan la API completa de VS Code no van a funcionar.
- [ ] 3D: abrir glb, obj, stl y fbx; generar un modelo con IA; controlar Blender desde el chat.
- [ ] Video: probar velocidad, fotogramas clave y color con un video pesado (4K).

---

## Fase 1: imágenes (3–4 semanas) — la parte más vacía

**1A. Editor de imágenes sencillo** — ✅ hecho (2026-11-20)

- [x] Abrir png, jpg, webp y bmp: botón **✎ Editar** en el visor de imágenes (`components/image/ImageEditor.tsx`).
- [x] Recortar (libre, 1:1, 4:3, 3:2, 16:9, 9:16, 4:5), rotar, voltear y cambiar tamaño (con proporción).
- [x] Brillo, contraste, saturación, temperatura y exposición. (No se reusó `colorGrade.ts`: ese trabaja con ruedas y curvas de video; las fórmulas nuevas están en `src/shared/imageEdit.ts`.)
- [x] Filtros: desenfoque, nitidez, blanco y negro, sepia, y 8 estilos rápidos.
- [x] Deshacer y rehacer (Ctrl+Z / Ctrl+Y), botón "Original" para comparar; guardar copia en png, jpg o webp (Ctrl+S) o reemplazar el original (pide confirmación).
- [x] Herramientas para la IA: `image_info` (libre) e `image_edit` (con permiso; reemplazar un archivo se pregunta siempre). Usan FFmpeg y las mismas funciones que el editor (`src/main/imageTools.ts`).
- [x] Pruebas: `test/imageEdit.test.ts`, `test/imageTools.test.ts` (con FFmpeg real) y prueba manual en la app con Playwright.
- [x] El cálculo pesado va en un worker (`components/image/image.worker.ts`): vista previa, histograma, Auto y guardar. Guardar una foto de 6000 × 4000 tarda ~0,7 s y la ventana no se congela (pausa máxima 23 ms).
- [x] Mejoras (2026-11-20): asas en las esquinas y lados del recorte, mover el recorte con las flechas, tecla C para recortar; **enderezar** (−45…45°, con zoom para no dejar esquinas vacías); **luces, sombras, intensidad (vibrance), tono y viñeta**; botón **✨ Auto** (contraste, brillo, dominante de color); **histograma**; botón "Restablecer" por sección; tamaños rápidos 25/50/75 %; 4 estilos nuevos (Película, Drama, Noir, Pastel). La IA tiene los mismos ajustes en `image_edit`, más `auto: true`.

**1B. Quitar el fondo y mejorar fotos** — ✅ hecho (quitar el fondo 2026-11-21; nube y resolución 2026-11-30)

- [x] Quitar el fondo **en la PC** con un modelo ONNX, sin pagar y sin subir la foto. Dos modelos (licencia Apache 2.0; RMBG no, porque no permite uso comercial): **Rápido** (U²-Net pequeño, 4,6 MB, va incluido, ~1 s) y **Preciso** (IS-Net, 179 MB, se descarga una vez desde el editor con su progreso y se verifica con SHA-256, ~3–6 s, bordes y pelo más finos). Corre con ONNX Runtime Web (WebAssembly, MIT) en un proceso aparte (`resources/bgremove`, como OpenSCAD), con 4 hilos. En el editor: sección **Fondo** (quitar / poner otra vez, fondo transparente, blanco, negro u otro color), con deshacer y rehacer porque es parte de la edición; cambia a PNG para conservar la transparencia. IA: `image_remove_bg` (con permiso; recibe una vista previa sobre cuadros para revisar el recorte; `trim` recorta al sujeto). Código: `shared/bgRemove.ts`, `main/bgRemove.ts`, `main/bgWorker.ts`. Pruebas: `test/bgRemove.test.ts` (con el modelo real y como proceso aparte) y en la app con Playwright (los dos modelos, la descarga real y guardar el PNG).
- [x] Opción en la nube (Replicate) para quien quiera más calidad (2026-11-30): **Nube** en la sección Fondo (Bria RMBG 2.0) y en Mejorar resolución (Real-ESRGAN x4plus, con "Mejorar caras"). Usa la clave del proveedor Replicate; antes de subir la foto el editor pregunta y avisa que se cobra a la cuenta de Replicate. IA: `image_remove_bg` con `model: "cloud"` e `image_upscale` con `engine: "cloud"` (con permiso, nunca "siempre"). Código: `shared/imageCloud.ts`, `main/media/imageCloud.ts`.
- [x] Mejorar resolución ×2 o ×4 (2026-11-30): **Real-ESRGAN general x4v3 en esta PC**, gratis y sin internet. Los autores solo publican el `.pth` de PyTorch, así que Zinarix lo convierte a ONNX él mismo, sin PyTorch (`main/media/esrgan.ts`: lee el zip y el pickle y escribe el protobuf de ONNX). El `.pth` oficial (4,9 MB, BSD-3, verificado con SHA-256) va incluido en la compilación con los modelos de fondo, o se descarga una vez. Corre en el mismo proceso aparte que quitar el fondo, por bloques de 192 px con margen (sin costuras), con barra de avance y Cancelar; guarda un PNG nuevo (`foto-x2.png`) y lo abre. Límite: 12 000 px por lado y 50 MP. IA: `image_upscale`. Código: `shared/upscale.ts`, `main/media/upscale.ts`, `main/media/bgWorker.ts`. Pruebas: `test/upscale.test.ts` (el ONNX da los mismos números que la red escrita a mano, bloques sin costuras, ×2/×4 con transparencia, proceso aparte con cancelación y la herramienta con FFmpeg real).

**1C. Editar con IA** — ✅ hecho (2026-11-30)

- [x] Herramienta `edit_image(path, prompt, mask?)`: "cambia el cielo", "quita a la persona". La máscara es un recuadro `{x, y, w, h}` o un PNG (transparente = cambiar); con máscara, fuera de la zona la foto queda exactamente igual (se mezcla con borde suave en esta PC, también con Gemini, que no acepta máscara). La tarjeta de permiso muestra el modelo y el costo estimado, y avisa que la foto se sube. Usa los modelos de imagen que editan (OpenAI GPT Image, Gemini); `media.ts` ya pasa la imagen y la máscara al proveedor (`editPath`/`maskPath` o los bytes del editor).
- [x] Pincel para marcar la máscara en el lienzo: **Marcar zona** (tamaño, borrador, limpiar) en la sección **Editar con IA**; el resultado queda como una capa nueva que solo cubre la zona pintada, así que se puede ocultar, bajar de opacidad o deshacer.
- [x] Panel de generación de imágenes dentro del editor: **Generar imagen** con el modelo y el costo estimado; el resultado entra como capa centrada. Código: `components/image/AiPanel.tsx`, `MaskBrush.tsx`. Pruebas: `test/imageAi.test.ts` (OpenAI y Replicate falsos detrás de `fetch`: máscara enviada, cambio solo en la zona, costo en la tarjeta, cancelar en Replicate).

**1D. Capas** — ✅ hecho (2026-11-30)

- [x] Capas con opacidad, orden, ocultar y modos de fusión básicos: panel **Capas** en el editor de fotos (la foto es la capa de abajo, "Foto"); agregar imagen (botón o arrastrar archivos sobre la foto), mover arrastrando o con flechas, ajustar al lienzo, subir/bajar, duplicar, borrar, renombrar, opacidad y los 8 modos de fusión del lienzo de pintura. Todo entra en deshacer/rehacer. La mezcla es matemática pura (`compositeLayer`, `flattenLayers` en `shared/imageEdit.ts`; `blendChannel` en `shared/paint.ts`) y corre en el worker del editor.
- [x] Guardar el proyecto en un formato propio (json + imágenes) y exportar a png: **Guardar proyecto** escribe un `.zimg` (JSON con la foto original en PNG, sus ajustes, la máscara del fondo y cada capa en PNG), que se abre directo en el editor; "Guardar copia" exporta el PNG aplanado. Pruebas: `test/imageLayers.test.ts` y Playwright en la app (`%TEMP%\zs-image1bd.mjs`, 25/25: capas, proyecto, ×2 real, edición con IA de una zona, generar como capa y fondo en la nube).

---

## Fase 2: notebooks y Docker (2–3 semanas)

**2A. Notebooks** — ✅ hecho (2026-11-20). El motor (`jupyter.ts`, `shared/notebook.ts`) existía pero no estaba conectado: no había vista ni IPC.

- [x] Abrir `.ipynb` como celdas de código y de texto (markdown): `components/notebook/NotebookView.tsx`. Editor Monaco por celda (se crea al verse en pantalla), texto con vista previa (doble clic para editar).
- [x] Ejecutar una celda, todas, desde aquí; interrumpir, reiniciar, reiniciar y ejecutar todo, borrar resultados. Teclas como Jupyter: Shift+Enter, Ctrl+Enter, Alt+Enter; fuera del editor A/B, D D, M/Y, flechas. Ctrl+S guarda.
- [x] Resultados: texto, errores, tablas HTML (pandas), imágenes (png/jpg/gif/svg), markdown y JSON. El HTML se convierte a elementos seguros: no corre scripts, estilos ni carga nada de internet (probado).
- [x] Elegir el Python (venv del proyecto, conda, PATH) y ver si tiene Jupyter; si falta, aviso con el comando `pip` y botón para instalar en la terminal.
- [x] IA: `notebook_read` (libre), `notebook_edit` y `notebook_run` (con permiso). La IA usa el mismo kernel que la ventana, guarda los resultados en el archivo y ve la última gráfica.
- [x] Pruebas: `test/notebookTools.test.ts` (con kernel real), y prueba en la app con Playwright.
- [x] Mejoras (2026-11-20): **autocompletado del kernel** en las celdas (complete_request; sabe las variables e imports de lo que ya corrió) y **ayuda al pasar el ratón** (firma y docstring, inspect_request); **panel de variables** (nombre, tipo, forma/tamaño, valor; se actualiza al terminar de ejecutar; oculta módulos y funciones); **tiempo de cada celda** (en vivo mientras corre); **colores ANSI** en errores y salidas (con los colores del tema); botón **✨ Arreglar con IA** en los errores (la IA lee, corrige y vuelve a ejecutar la celda, con permiso) y **Copiar error**; **Exportar como script** (`# %%`, lo leen VS Code, Spyder, PyCharm y jupytext); botón "Ejecutar las de arriba"; salidas enormes se recortan con "Mostrar todo". IA: `notebook_variables` (libre). Pruebas: `test/phase2-mejoras.test.ts` (con kernel real) y en la app con Playwright.
- [x] Widgets interactivos (ipywidgets) y gráficas de Plotly (2026-11-30, 0C.2 de `README-LO-QUE-FALTA.md`). Cada salida se dibuja en su propio marco aislado (`<iframe sandbox="allow-scripts">`, servido desde `znb://frame/` con una CSP sin red): el JavaScript del kernel no puede tocar la ventana, el disco ni internet, solo hablar con la ventana por `postMessage`. Los widgets usan el `html-manager` oficial de ipywidgets (`src/nbframe/frame.ts`); main reenvía los mensajes `comm` en las dos direcciones (también los binarios, como `Image.value`), guarda el último estado de cada widget (una salida que se vuelve a ver o una ventana recargada los reconstruye) y solo deja escribir a widgets que el kernel abrió. `with out:` va al widget `Output`; lo que imprime un clic sin `Output` va a la celda. El mismo widget en dos salidas se mueve junto. Plotly usa su versión sin `eval` y el kernel arranca con `PLOTLY_RENDERER=plotly_mimetype` (solo la figura, no 3 MB de JS por notebook); la barra de Plotly funciona, sin el botón de descarga. Colores del tema del editor. Al reiniciar el kernel, los widgets viejos quedan atenuados. Sin kernel se usa el estado que JupyterLab guarda en el archivo, si lo hay. La IA lee las gráficas como «[Plotly chart "Título": 1 trace (bar)]». Arreglo de paso: una celda ya no se da por terminada hasta que llegan todas sus salidas (antes, un `print` después de mostrar widgets se podía perder). Pruebas: `test/notebookWidgets.test.ts` (partes puras y kernel real: deslizador en las dos direcciones, botón con `Output`, bytes, Plotly, el notebook de ejemplo `test/fixtures/widgets-plotly.ipynb` con `notebook_run`, reinicio) y en la app con Playwright (20/20).

**2B. Panel de Docker** — ✅ hecho (2026-11-20). En "Más" → Docker (`components/docker/DockerPanel.tsx`, `src/main/docker.ts`).

- [x] Contenedores (agrupados por proyecto compose), imágenes, volúmenes y redes, con el CLI `docker`. Se actualiza cada 5 s.
- [x] Iniciar, detener, reiniciar, reanudar y borrar (borrar pide confirmación). Los puertos se abren en el navegador con un clic.
- [x] Registros en vivo (`docker logs -f`) y terminal dentro del contenedor (`docker exec -it … sh`).
- [x] `docker compose up/down/restart/pull` con los archivos compose del proyecto.
- [x] Si Docker está apagado: botón "Abrir Docker Desktop" que espera a que encienda.
- [x] IA: `docker_ps`, `docker_logs` (libres), `docker_action`, `docker_run`, `docker_compose` (con permiso; borrar nunca queda en "siempre"). `docker_run` solo acepta opciones seguras (sin `--privileged` ni comandos sueltos) y avisa si monta carpetas de la PC.
- [x] Pruebas: `test/docker.test.ts` (incluye prueba en vivo con Docker real) y prueba en la app.
- [x] Mejoras (2026-11-20): **CPU y RAM** de cada contenedor en marcha (docker stats); **detalles** al hacer clic en el nombre (imagen, comando, estado y código de salida, salud, reinicio, puertos, montajes, redes con IP, variables con los valores secretos ocultos hasta pedirlos); **buscador**; **descargar imagen** (pull) y **construir imagen** con los Dockerfile del proyecto, con la salida en vivo y botón Detener; **crear contenedor** desde una imagen con un formulario (nombre, puertos, variables, volúmenes, reinicio, comando; avisa si monta carpetas de la PC); pestaña **Espacio** (docker system df) con **limpieza** de contenedores detenidos, imágenes sin nombre, caché de construcción y volúmenes sin usar (siempre pregunta); colores ANSI en registros y salidas. IA: `docker_inspect` (libre; oculta valores secretos), `docker_ps` con `stats`, `disk` y `dockerfiles`, `docker_pull`, `docker_build` y `docker_prune` (con permiso; limpiar nunca queda en "siempre"). Pruebas: `test/phase2-mejoras.test.ts` (con Docker real) y en la app (pull de alpine, build, contenedor con `sleep`, CPU/RAM, detalles, espacio).

---

## Fase 3: diseño y vectores — ✅ hecha (2026-11-20)

Todo entra por **Más → Estudio gráfico** (`components/graphics/GraphicsPanel.tsx`) o abriendo un `.svg` / `.zdraw`.

**3A. Dibujo y pintura** — `components/paint/PaintView.tsx`, `src/shared/paint.ts`

- [x] Lienzo con pincel (presión de la pluma con Pointer Events y eventos "coalesced"; la presión cambia tamaño y/o opacidad), borrador, cubeta (tolerancia, "usar todas las capas", sin halo en los bordes) y gotero (I, o Alt mientras pintas; clic derecho = segundo color). Dureza, opacidad del trazo, Shift = línea recta desde el último trazo, [ ] cambian el tamaño, X intercambia colores, muestras y colores recientes.
- [x] Capas: nueva, duplicar, borrar, subir/bajar, combinar hacia abajo, vaciar, ocultar, renombrar, opacidad y 8 modos de fusión. Deshacer/rehacer de todo (Ctrl+Z / Ctrl+Y). Se guarda como `.zdraw` (JSON con un PNG por capa) y "Exportar PNG" aplana.
- [x] Botón **🖌 Pintar** en el visor de imágenes: la foto queda como capa "Fondo" y el dibujo se guarda junto a ella.
- Nota: las capas se hicieron en el lienzo de pintura; la Fase 1D agregó capas también al editor de fotos (2026-11-30), con los mismos modos de fusión.

**3B. Vectores y logos** — `components/vector/VectorEditor.tsx`, `vectorSession.ts`, `src/shared/graphics.ts`

- [x] Los `.svg` se abren en el editor de diseño (botón **</> Código** para ver el texto y **🎨 Diseño** para volver). El SVG sigue siendo el archivo: cada cambio se escribe en su texto, así que Guardar, el punto de "sin guardar" y los cambios de la IA funcionan igual que con cualquier archivo.
- [x] Herramientas: seleccionar (clic, Shift, recuadro), rectángulo, elipse, línea, plumilla (Bézier: clic = esquina, arrastrar = curva, clic en el primer punto cierra), texto (varias líneas), formas listas (estrella, triángulo, hexágono, flecha, corazón, globo) e imágenes (botón o arrastrar; quedan dentro del SVG).
- [x] Mover (con guías "imán" a la página y a otros elementos; Shift fija el eje; Alt+arrastrar duplica), cambiar tamaño con asas (Shift = proporción, Alt = desde el centro), girar (Shift = de 15 en 15°), voltear, X/Y/W/H/giro exactos, flechas para mover.
- [x] Relleno, borde, grosor, opacidad, esquinas redondeadas, colores de degradados; texto: fuente, tamaño, negrita, cursiva, alineación y espaciado.
- [x] Alinear (a la página con uno, entre ellos con varios), repartir, orden (al frente/al fondo), agrupar/desagrupar (doble clic entra al grupo), duplicar, copiar/pegar, borrar. Panel de **capas** con nombres, ocultar, bloquear, arrastrar para reordenar y renombrar (se pliega si hay poco espacio).
- [x] Deshacer/rehacer, zoom (Ctrl+rueda, Ctrl+0 ajusta), mover la vista (Espacio o botón del medio). Exportar **PNG / JPG** a 0,5×–4× (fondo transparente opcional).
- [x] Seguridad: el SVG va en un shadow DOM (sus `<style>` e ids no tocan la app), se quitan scripts, eventos `on…` y enlaces `javascript:`.
- [x] Mover y escalar figuras simples se guarda en sus atributos (x, y, width…), no como matriz, para que el SVG quede limpio.
- [x] IA: `design_templates` y `svg_render` (libres; `svg_render` le **muestra la imagen** a la IA para que revise su logo), `design_new` y `svg_export` (con permiso; reemplazar un archivo se pregunta siempre). El SVG se dibuja en una ventana oculta aparte que no carga nada de internet ni corre scripts (`src/main/svgRaster.ts`). Botón **✨ IA** en el editor ("cambia los colores a tonos café") y **Crear con IA** en el panel ("hazme un logo de…").

**3C. Diseño tipo Canva**

- [x] 9 plantillas: post de Instagram, historia, miniatura de YouTube, tarjeta de presentación, logo, póster, diapositiva 16:9, portada (Facebook/X/LinkedIn) y en blanco; 5 paletas de colores; textos propios y tamaño a medida. Se crean en `disenos/` con nombre libre.
- [x] No se reusó el panel de Edición (`DesignPanel`): ese edita páginas web en vivo; los diseños usan el editor SVG nuevo.
- [x] Pruebas: `test/graphics.test.ts` y `test/paint.test.ts` (29), el dibujo de SVG en Electron real (PNG, JPG, SVG roto, SVG con script) y la app con Playwright (plantilla → mover, tamaño, color, figuras, plumilla, texto, recuadro, alinear, agrupar, girar, deshacer, guardar, código, exportar 2×; lienzo: pincel, capa, cubeta, fusión, guardar, exportar; pintar sobre una foto).
      **Mejora (2026-11-20)**
- [x] **Editar puntos** de un trazo (`src/shared/pathEdit.ts`): A, Enter o doble clic en un trazo. Lee cualquier trazo SVG (relativo, H/V, S/T, Q y arcos) y lo vuelve a escribir como M/L/C/Z. Mover puntos y manijas (las suaves giran juntas; Alt las separa), doble clic en la línea agrega un punto sin cambiar la forma, Supr borra, esquina ↔ suave, abrir/cerrar, recuadro para elegir varios, flechas. Rectángulos, elipses, líneas y polígonos se convierten en trazo al editarlos. Deshacer mantiene el modo de puntos.
- [x] **Texto que se ajusta a un ancho** (`data-wrap-width`): las líneas se cortan con la medida real de la fuente; las asas de los lados cambian el ancho del cuadro sin cambiar la letra; al editar se ve el párrafo completo (las líneas cortadas llevan `data-soft`). Cambiar fuente, tamaño o espaciado vuelve a acomodar el texto.
- [x] 4 plantillas más (13): invitación, menú de restaurante, diploma y oferta.
- [x] Lienzo: **selección rectangular (M) y lazo (L)** con hormigas (Shift suma, Alt resta), pintar/cubeta solo dentro, Ctrl+A / Ctrl+D / Ctrl+Shift+I, borrar, rellenar, copiar a capa nueva (Ctrl+J), Ctrl+C / X / V.
- [x] Lienzo: **mover y transformar (V)**: levanta lo seleccionado (o la capa), arrastrar, esquinas para escalar (Shift sin proporción), voltear, flechas; Enter aplica (un paso de deshacer), Esc cancela; la selección se mueve con los píxeles.
- [x] Lienzo: **pinceles** redondo, lápiz, aerógrafo, marcador, spray y tiza; **simetría** espejo ↔, ↕ y 4 lados.
- [x] Pruebas: `test/pathEdit.test.ts` (17) y la app con Playwright (plantilla nueva, puntos, texto con ancho, selección, mover/escalar, lazo + Supr, spray con simetría, marcador, tiza, guardar).
- [ ] Pendiente: fuentes de internet, páginas múltiples, girar en la transformación del lienzo y operaciones entre figuras (unir / restar).

---

## Fase 4: video que falta (3–4 semanas)

Ya existían en Video Studio: velocidad fija por clip, fotogramas clave (transformación, volumen, panorama, efectos y mezcla de color A/B), ruedas de color con LUT `.cube` y scopes, mezclador con volumen/panorama/EQ/compresor por pista, y textos animados (paquete de animaciones y máquina de escribir).

- [x] **4A. Grabar la pantalla** (como OBS/Loom). Hecho: botón **⏺ Grabar** en Medios. Elegir pantalla o ventana (con miniaturas), sonido de la PC (Windows), micrófono y cámara; calidad (30/60 fps o ligera), cuenta regresiva, minimizar Zinarix. Barra flotante con tiempo, medidor del micrófono, pausa, detener (también con **Ctrl+Alt+R** desde cualquier lugar) y descartar. Se guarda en `media/recordings/` del proyecto (o en Videos), se reempaqueta con FFmpeg para que tenga duración, y va a la línea de tiempo; la cámara queda en su propia pista, chica en la esquina. Código: `src/main/recorder.ts`, `components/video/screenRecord.ts` y `RecordDialog.tsx`.
- [x] **4B. Rampas de velocidad.** Hecho: 6 curvas (Héroe, Bala, Montaje, Entrada rápida, Salida rápida, Frenar al final) y una curva propia que se dibuja arrastrando puntos. Se guardan como pasos cortos de velocidad fija (uno cada ~¼ s), así la vista previa, el audio y la exportación ya funcionan; al hacer clic se selecciona toda la rampa y se mueve como un clip. Quitar la rampa devuelve el clip original. IA: `video_speed_ramp`. Código: `src/shared/videoRamp.ts`, `RampSection.tsx`.
- [x] **4C. Archivos proxy.** Hecho: copias de 540p (H.264, un fotograma clave cada medio segundo) en la caché; se crean solas para videos de más de 1080p (opción), o con el botón ⚡ de cada video o "Crear proxies de los videos". La vista previa las usa y la exportación siempre usa el original. Interruptor "Usar proxies" en el panel del proyecto. IA: `video_proxies`. Código: `src/main/videoProxy.ts`, `components/video/proxies.ts`.
- [x] **Audio multipista** (ya existía): volumen, panorama y EQ por clip y por pista, compresor por pista, fundidos, solo y silencio. **Mejora:** medidores de nivel L/R por pista y general en el mezclador (estimados con la forma de onda, con retención de pico). Código: `src/shared/videoMeter.ts`, `MixerMeters.tsx`.
- [x] **Fotogramas clave para todo** (ya existía): transformación, opacidad, volumen, panorama, efectos y mezcla de color.
- [x] **Color nivel DaVinci** (ya existía en su mayoría): ruedas lift/gamma/gain, LUT `.cube`, grado A/B con mezcla y scopes. **Mejora:** curvas RGB (general, rojo, verde y azul) con 5 curvas listas; la vista previa y la exportación dan los mismos valores (probado con FFmpeg). IA: `video_color` (estilos, ruedas, balance y curvas). Código: `src/shared/videoColor.ts`, `CurvesBlock.tsx`. Falta: nodos.
- [x] **Zoom automático en grabaciones** (mejora, como Screen Studio): mientras se graba una pantalla se guarda el recorrido del cursor (`<grabación>.cursor.json`); donde el cursor se detiene, la imagen se acerca, lo sigue al siguiente punto y se aleja. Se aplica al terminar de grabar (opción del diálogo) o desde el inspector (acercamiento 1.1× a 3×, quitar). Se guarda como fotogramas clave de escala y posición, editables. IA: `video_auto_zoom`. Código: `src/shared/videoZoom.ts`, `autoZoom.ts`, `AutoZoomSection.tsx`.
- [x] **Animación de texto** (ya existía): animaciones de entrada/salida, paquete de animaciones y máquina de escribir.
- [x] **4D. Avatares que hablan** (hecho 2026-11-30). Pestaña **Avatar** en Generar (Video Studio) y herramienta de la IA `generate_avatar`. Tres formas:
  - **Personaje animado (gratis, en esta PC):** un personaje dibujado (4 estilos de color) que abre la boca según el volumen de la voz y parpadea; los cuadros se dibujan en Zinarix y FFmpeg hace el MP4 (16:9, 9:16 o 1:1). No usa internet.
  - **HeyGen (API v3)** y **D-ID (Talks)**: hacen hablar una foto de la biblioteca, con la clave del usuario (se guarda en el llavero del sistema). Cobran en créditos de su plan: el costo no se estima.
  - La voz: el texto leído con la voz gratis de la PC, un audio de la biblioteca o, en HeyGen / D-ID, una voz del servicio.
  - El resultado va a `media/generated`, a la biblioteca y (opción) a la línea de tiempo.
  - Código: `src/shared/videoAvatar.ts`, `src/main/media/avatar.ts`, `components/video/AvatarForm.tsx`.
  - Pruebas: `test/videoAvatar.test.ts` (18: labios, parpadeo, dibujo, render real con FFmpeg y con la voz del sistema, HeyGen y D-ID simulados) y la app con Playwright (22).
  - Sin probar con las cuentas reales de HeyGen y D-ID (no hay una de pago): los pedidos siguen su documentación de 2026-11-30.

Arreglado en la mejora: el panel de Color y el mezclador se veían deformados por dos clases CSS repetidas (`.vs-color` de los selectores de color y `.vs-strip` de las miniaturas de la línea de tiempo).

Pendiente / ideas para mejorar la Fase 4:

- Zoom: usar los clics (Electron no los da fuera de la ventana; haría falta un módulo nativo) y resaltar el cursor. Hoy el zoom se basa en dónde se detiene el cursor, y solo en grabaciones de pantalla completa (no de ventanas).
- Medidores: son una estimación con la forma de onda (no incluyen EQ ni compresor).
- Rampas: editar la curva sobre la línea de tiempo; hoy cambian en pasos de ~¼ s (se nota poco).
- Grabación: Chromium solo manda un cuadro cuando algo cambia en la pantalla (si la pantalla está quieta, el archivo tiene pocos cuadros; se ve bien y exporta bien).
- Color: nodos de corrección.

---

## Fase 5: hardware y móviles (4–6 semanas)

**5A. Arduino / PlatformIO** ✅ (panel **Más → Hardware**; probado en la app real)

- [x] Detectar `platformio.ini` (en la carpeta y hasta 2 niveles abajo) y mostrar un panel: proyecto, entorno, placa, compilar, subir, limpiar y monitor serie.
- [x] `pio run`, `pio run -t upload`, `-t clean` con la salida en vivo; errores con archivo y línea (clic → abre el archivo en esa línea), uso de RAM y Flash, botón "✨ Arreglar con IA".
- [x] Puertos serie (`pio device list`), marcando cuáles parecen placas. Monitor serie propio (pyserial del Python de PlatformIO): velocidad, hora por línea, fin de línea, historial con ↑, y "abrir en la terminal" (`pio device monitor`). Al subir, el monitor suelta el puerto y vuelve a abrirlo.
- [x] Nuevo proyecto: buscar entre las placas que conoce PlatformIO, elegir framework y crear con un sketch de inicio.
- [x] Herramientas para la IA: `pio_info` (proyectos, puertos, placas), `pio_build` (con permiso), `pio_upload` (con permiso, riesgo alto) y `serial_monitor` (leer gratis; abrir y enviar con permiso).
- [x] `compile_commands.json` con un botón ("Autocompletado C++") para clangd. Falta instalar clangd en la PC (la app ya avisa cómo).

**Mejoras 5A** ✅ (probadas en la app real)

- [x] **Gráfica del monitor serie** (como el Serial Plotter de Arduino): botones Texto / Gráfica; lee "12 34", "12,34", "temp:23.5,hum:40", "temp=23.5"; leyenda con el último valor (y min/máx/promedio al pasar el mouse), ocultar series, últimas 100–2000 muestras, pausa, cursor con los valores de un punto, guardar como CSV en `serial/`.
- [x] **Librerías**: lib_deps del entorno, buscar en el registro de PlatformIO, instalar y quitar con `pio pkg` (guarda lib_deps en platformio.ini).
- [x] IA: `pio_library` (list y search libres; install y uninstall con permiso) y `serial_monitor` action `values` (resumen de los números que imprime la placa).

**Pruebas con hardware real 5A** (subfase 0C.4; guía `docs/hardware/PRUEBAS-HARDWARE-REAL.md`)

- [x] Guía y script: `node apps/desktop/scripts/hw-check.mjs --board COM5 --env uno` corre `test/hardwareReal.test.ts` (compilar, `pio_upload`, saludo por el monitor serie, ping/pong, `serial_monitor values`, subir con el monitor abierto) y deja un informe en `docs/hardware/informes/`. Sketch de prueba con entornos para Uno, Nano, Mega, ESP32, ESP32-S3, ESP8266, Pico y Blue Pill (`test/fixtures/hw-echo`).
- [x] Comprobado en esta PC: el sketch de prueba compila con PlatformIO real para Uno, ESP32 DevKit y Blue Pill.
- [ ] Comprobar con una placa conectada: subir y el monitor serie (en esta PC no hay ninguna; COM3 es de Intel AMT). Correr el script cuando haya una.

Pendiente / ideas 5A: depurar con `pio debug`; pruebas unitarias con `pio test` (necesitan g++ o una placa); ESP32 instala paquetes de Python la primera vez, y en una red que revisa los certificados HTTPS falla ("Failed to install Python dependencies into penv"; con los paquetes ya instalados, `PLATFORMIO_OFFLINE=1` lo evita).

**5B. Apps de celular** ✅ parcial (panel **Más → Celular**; en esta PC no hay Android SDK)

- [x] Detectar Android SDK (ANDROID_HOME / lugar usual), `adb`, emulador, Flutter, scrcpy y Xcode (macOS); listar teléfonos (`adb devices -l`) y emuladores (`emulator -list-avds`); encender un emulador.
- [x] Detectar proyectos Flutter, Expo, React Native y Android (Gradle), y correrlos o compilarlos en la terminal integrada (`gradlew installDebug`, `flutter run -d`, `npx expo start`, `npx react-native run-android`).
- [x] Ver el teléfono con **scrcpy** (ventana aparte), y captura de pantalla dentro del panel (se puede guardar en `media/screenshots/`).
- [x] Logcat en vivo con filtros (nivel y texto), pausa y colores.
- [x] iPhone: en macOS `flutter run -d ios` / `npx expo run:ios`; en Windows, Expo EAS en la nube (el panel lo explica).
- [x] Herramientas para la IA: `mobile_info`, `mobile_logcat` (con filtro por app), `mobile_screenshot` (la IA ve la pantalla del celular; con permiso) y `mobile_emulator` (con permiso).

**Mejoras 5B** ✅ (la interfaz probada en la app real con un adb simulado; no hay teléfono en esta PC)

- [x] **Pantalla del celular dentro de Zinarix** (botón **Pantalla**): se actualiza sola (2–10 imágenes/s según el USB); clic = tocar, mantener = presión larga, arrastrar = deslizar, teclado = escribir (Enter, Borrar, flechas, Esc = atrás); botones Atrás, Inicio, Recientes, volumen y encendido; pausa y guardar captura en `media/screenshots/`. scrcpy queda como "Ventana" (más fluida).
- [x] **Apps del celular**: lista (propias o del sistema), buscar, abrir, cerrar a la fuerza, borrar datos y desinstalar (con confirmación); instalar los `.apk` que hay en el proyecto.
- [x] **Conectar por Wi-Fi**: `adb pair` con el código de 6 números (Android 11+) y `adb connect`.
- [x] IA: `mobile_input` (tocar, deslizar, escribir, teclas; devuelve una captura nueva para ver el resultado), `mobile_app` (list libre; abrir, cerrar, instalar con permiso; borrar datos y desinstalar con permiso cada vez) y `mobile_connect`.
- [x] Seguridad: `adb shell` junta las palabras en un solo comando del teléfono, así que el texto va entre comillas simples para el sh del teléfono y las coordenadas son números enteros; los paquetes y direcciones se validan.

**Pruebas con hardware real 5B** (subfase 0C.4)

- [x] Script: `node apps/desktop/scripts/hw-check.mjs --android auto [--apk …]` (dispositivo autorizado, captura, `mobile_input`, instalar / abrir / logcat / cerrar un `.apk`, abrir Ajustes y desinstalar la app de prueba solo si no estaba antes).
- [x] Comprobado con un **emulador Android 15 real** (adb de verdad, sin simular): el script pasa entero, y en la app el panel Celular lista el emulador, la **Pantalla** en vivo se ve, el botón Inicio funciona, arrastrar sobre la imagen abre el cajón de apps, un clic toca el cuadro de búsqueda de Ajustes y el teclado de la PC escribe en él, y **Apps** lista la app instalada (Playwright, 14/14 junto con la impresora).
- [ ] Comprobar con un celular físico por USB y por Wi-Fi (`adb pair`).

Pendiente 5B: el teclado de adb solo escribe ASCII (sin acentos ni emojis); la imagen en vivo es más lenta que scrcpy (con un emulador de 2560×1600, 0,3–2 imágenes/s).

**5C. App del control remoto para Android (Zinarix Remote)** ✅ (`apps/remote-android`, Java sin librerías, 31 KB)

- [x] El mismo panel del celular a pantalla completa; guarda el enlace (Wi-Fi, túnel, dominio propio o enlace permanente) y el emparejamiento.
- [x] Se conecta pegando el enlace, con "Compartir → Zinarix Remote" o escaneando el QR permanente con la cámara (App Link verificado con `website/.well-known/assetlinks.json`).
- [x] Funciones nativas por `ZinarixNative`: notificaciones del sistema con la app en segundo plano, vibración, dictado por voz del teléfono, pantalla encendida, botón Atrás que cierra menús y "Cambiar de computadora".
- [x] Solo muestra páginas del host del enlace (y túneles de Cloudflare con el enlace permanente); lo demás se abre en el navegador. Sin copia de seguridad en la nube del token.
- [x] Release: el job `android` de `release.yml` sube `Zinarix-Remote.apk` firmada con la clave permanente (secretos `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD`). Configuración → Celular muestra un QR para descargarla.
- [x] Probada en emulador Android 15: emparejar con PIN, quedar emparejada al reiniciar, notificación en segundo plano, Atrás, bloqueo de otros sitios y cambiar de computadora.
- [x] Mejoras (2026-11-21): lista de computadoras guardadas con su nombre (`/api/me` da `computer`), tocar para cambiar y mantener para olvidar; aviso fijo con "Detener" mientras la IA trabaja o espera (`WorkService`, servicio en primer plano `dataSync`) para que Android no congele la app y lleguen los avisos; reconexión sola (al volver la red y cada 20 s) y límite de 15 s para "Conectando…"; compartir texto de otras apps al cuadro de mensaje (solo un enlace seguro de Zinarix cambia de computadora); accesos directos del ícono "Nuevo chat" y "Dictar"; el dictado nativo gana al `webkitSpeechRecognition` del WebView (antes nunca se usaba); el dictado ya no borra las "s" del final del texto.
- [x] Opciones de la app (2026-11-21, `Options.java`; botón en la pantalla de inicio y "Opciones de la app" en la configuración del panel vía `ZinarixNative.options()`): bloquear con huella / cara / PIN del celular (`BiometricPrompt`, o `KeyguardManager` en Android 8–10) al salir o tras 1 / 5 / 30 min, y entonces los avisos no muestran su texto en la pantalla de bloqueo ni la carpeta en el aviso fijo; ocultar en Recientes y capturas (`FLAG_SECURE`); pausar avisos 1 h / 8 h / hasta mañana 8:00 / indefinido; vibrar sí/no; aviso fijo sí/no; atajos a los ajustes de sonido y de batería ("Sin restricciones"); al abrir: última computadora o la lista; orientación; idioma del dictado; borrar todo. Mantener una computadora: abrir, renombrar (el nombre propio gana al de la computadora), acceso directo en la pantalla de inicio (se desactiva al olvidarla), olvidar. Acceso directo nuevo del ícono: "Detener la IA". Probado todo en el emulador con el servidor del celular real.
- [x] La app de escritorio trae la APK (2026-11-21): `pnpm apk` (`scripts/build-remote-apk.mjs`) compila la APK firmada con la clave permanente y la deja en `apps/desktop/build/remote-app` (va en git y en `extraResources` → `resources/remote-app`). Configuración → Celular: botón "Guardar APK" y QR que la descarga desde esta computadora (`/Zinarix-Remote.apk` del servidor del celular, misma Wi-Fi); el panel en Android también la ofrece desde ahí. Sin APK incluida, el enlace de GitHub. iPhone: aviso de "en camino".

Pendiente 5C: iPhone (necesita cuenta de Apple Developer; mientras, "Agregar a inicio" desde Safari); probar en un celular real y el enlace permanente con internet (el emulador de esta PC no tenía red); avisos con la app cerrada del todo (necesitaría push).

---

## Fase 6: videojuegos (6+ semanas, la más grande)

No vale la pena hacer un motor como Unity desde cero. Hay que **integrarse** con uno:

- [x] **Godot primero** (hecho 2026-11-20): panel **Más → Juegos**. Detecta `project.godot` (y Godot 4 instalado: PATH, winget, scoop, Steam, Descargas o el ejecutable que elija el usuario). Ejecutar el juego o una escena con la salida en vivo y errores clicables (`res://x.gd:12`), revisar scripts (`--check-only`), captura del juego (movie writer), exportar con los presets, abrir el editor. LSP de GDScript con un editor de Godot sin ventana (puente TCP) y resaltado de GDScript en Monaco. Depurador: tipo `godot` (DAP del editor sin ventana; F5 en un `.gd`).
- [x] Vista de escena `.tscn`: árbol de nodos, propiedades, scripts, señales; sigue al texto en vivo. (Los `.glb` ya los abre el estudio 3D.)
- [x] Juegos web: plantillas canvas 2D y three.js (incluido, sin internet) y vista previa en el navegador integrado con un servidor local (127.0.0.1 + clave en la ruta).
- [x] Unity y Unreal (2026-11-30): se detectan y se abren en su editor, y ahora **se compilan con su línea de comandos** desde Más → Juegos o con la herramienta de la IA `engine_build`. Zinarix encuentra el motor (Unity Hub y su carpeta de instalación, el Epic Games Launcher, compilaciones de Unreal desde el código registradas, `ZINARIX_UNITY` / `ZINARIX_UNREAL` o el que elija el usuario) y usa la versión del proyecto (o la más cercana, con aviso). **Revisar código**: Unity `-batchmode -nographics -quit -logFile -` compila todos los scripts; Unreal compila el C++ con UnrealBuildTool (`<Juego>Editor Win64 Development -Project=…`; un proyecto solo de Blueprints no tiene nada que compilar). **Compilar juego** (Windows, macOS, Linux, Android, iOS y WebGL en Unity): Unity con un script de editor temporal (`Assets/ZinarixBuildTemp`, se borra al terminar y antes de empezar si quedó de una vez interrumpida) que llama a `BuildPipeline.BuildPlayer` con las escenas de Build Settings → `Builds/<Plataforma>/`; Unreal con AutomationTool `BuildCookRun` (cook, stage, pak, archive) → `Builds/<Plataforma>/`. La salida llega en vivo, se puede detener (cierra también los procesos hijos), y los errores de C#, MSVC, clang, Unreal Header Tool, el enlazador y las categorías `Log…: Error` salen con archivo:línea que abre el editor, más consejos (licencia de Unity, proyecto abierto en el editor, módulo o SDK que falta, Live Coding, Visual Studio). Código: `shared/engineBuild.ts`, `main/games/engines.ts`, `renderer/components/games/EngineBox.tsx`. Prueba `test/engineBuild.test.ts` con Unity, UnrealBuildTool y AutomationTool simulados, y en la app real con esos simulados como ejecutables (28/28). Sin probar con un Unity o Unreal reales: no están instalados en esta PC.
- IA: `game_info` (también dice qué Unity / Unreal hay instalados), `godot_scene` (sin permiso); `engine_build` (Unity / Unreal: check o build, con permiso); `godot_run`, `godot_screenshot` (la IA ve el juego), `godot_check`, `godot_export`, `game_new`; `web_game_url` + `browser_open`.
- [x] Mejoras (2026-11-20): **editar la escena** desde la vista de árbol (propiedades con casilla / selector de color / texto, añadir y quitar propiedades, añadir hijo, renombrar con F2, subir/bajar, borrar con confirmación, script nuevo o existente; deshacer/rehacer y Ctrl+S sobre el mismo documento; se apila cuando el editor es angosto). Código en `shared/tscnEdit.ts` (toca solo las líneas necesarias, conserva CRLF). **Prueba automática** `godot_playtest`: la IA juega (acciones, teclas, clics, lecturas como `Player:position`, hasta 6 capturas) con un autoload temporal vía `override.cfg` que se restaura exacto (y se limpia si quedó de una ejecución interrumpida). IA: `godot_scene_edit` (operaciones set/add/remove/rename/move/connect/disconnect/script, todo o nada).
- [x] (2026-11-21) Plantilla **Web · Phaser 2D**: plataformas con física, monedas y marcador, con Phaser 4.2.1 (MIT) copiado en `lib/` para que funcione sin internet (`dist/vendor/phaser.min.js`). Probada en Chromium: el jugador camina, salta y junta una moneda sin errores (`test/phaserTemplate.test.ts`).
- [x] (2026-11-21) **Renombrar un nodo actualiza sus referencias**: los `NodePath("…")` de la escena y, en los scripts de los nodos de la escena, `$Nodo`, `$"…"`, `get_node("…")`, `get_node_or_null`, `has_node`, `^"…"` y `%Único`. Solo cambia el nombre dentro de la ruta (se respeta cómo estaba escrita) y no toca comentarios ni textos. En la vista de escena los scripts quedan como cambios sin guardar en sus pestañas (se pueden deshacer); `godot_scene_edit` los escribe y avisa cuáles cambió. Pruebas: `test/tscnRename.test.ts` y en la app.
- Pendiente: probar la compilación con un Unity y un Unreal instalados de verdad; rutas armadas en tiempo de ejecución (textos unidos en el código) no se siguen al renombrar.

---

## Fase 7: modelado 3D avanzado (opcional)

La conexión con Blender ya cubre modelado, escultura y texturas: la IA controla Blender.

- [x] Herramientas de Blender para la IA (hecho 2026-11-21): `blender_model` aplica **operaciones** (sin escribir Python) a un `.blend` del proyecto: figuras, mover/girar/escalar, duplicar, **16 modificadores** (bisel, subdivisión, espejo, matriz, solidificar, booleano, diezmar, remallado…) con cada ajuste validado, aplicar modificadores, **materiales** (color, metal, rugosidad, transparencia, emisión, textura de imagen), **UV** (smart, cubo, cilindro, esfera, lightmap), sombreado suave, origen, unir, importar y **exportar** (GLB, glTF, FBX, OBJ, STL, PLY, USD). Un script fijo de Zinarix (`shared/blenderOps.ts`) las aplica en Blender sin ventana y con `--disable-autoexec`; si una falla no se guarda nada; devuelve un informe y una imagen (Workbench). `blender_inspect` lee un `.blend`/`.glb`/`.fbx`/`.obj`/`.stl`/`.ply` sin permiso. `blender_script` sigue para lo demás.
- [x] **CAD con OpenSCAD** (código → modelo): al abrir un `.scad`, la **vista 3D** sale junto al código (mismo texto: Ctrl+Z/Ctrl+S del editor); se actualiza sola al escribir (o con F6), **parámetros** del Customizer (`ancho = 60; // [20:1:200]`, listas, casillas, grupos) con deslizadores y "Guardar en el archivo", mensajes con su línea (clic → la línea, también en archivos incluidos) y "Arreglar con IA". Usa el OpenSCAD instalado (con Manifold) o el **incluido** (WebAssembly, en su propio proceso, como FFmpeg: programa aparte en `resources/openscad` con licencia GPL-2.0+, aviso y código fuente). Solo lee archivos dentro del proyecto. Panel **Más → CAD 3D** con 7 plantillas (caja con tapa, llavero con texto, soporte de celular, engranaje, maceta, placa con agujeros, en blanco). CadQuery: ver abajo (subfase 0C.6).
- [x] **Impresión 3D**: exportar a STL, 3MF u OBJ; revisión para imprimir (hermético, bordes abiertos / no-manifold / caras volteadas, piezas, tamaño contra la cama, volumen y gramos de PLA, aviso de metros vs mm). **Visor de mallas** (`.stl`, `.3mf`, `.obj`, `.off`, `.ply`, `.glb`, `.gltf`, `.fbx`) con cama de impresión y caras al revés en rojo.
- IA: `cad_info`, `cad_render` (la IA **ve** el modelo: 4 vistas con un dibujante propio sin GPU), `mesh_check` y `blender_inspect` sin permiso; `cad_export`, `cad_new` y `blender_model` con permiso.
- [x] **Mejora (2026-11-21): rebanar e imprimir.**
  - **Rebanar a G-code** con PrusaSlicer / SuperSlicer instalado (Zinarix lo busca solo o se elige; es un programa aparte, no va incluido). Opciones sencillas: 6 impresoras de ejemplo (220×220, Prusa MK4, 256, Klipper 235, 300, Mini), material (PLA, PETG, ABS, ASA, TPU con sus temperaturas), altura de capa, relleno, paredes, soportes y borde (brim). Se escriben en un `.ini` temporal. También se puede usar **tu perfil de PrusaSlicer** (`.ini` exportado): entonces la cama y el G-code de inicio son los tuyos. Un `.scad` se rebana tal como está en el editor (con los parámetros sin guardar). Botones "Abrir en OrcaSlicer / Bambu Studio / Cura / PrusaSlicer" si están instalados.
  - **Visor de G-code** (`.gcode` se abre así; botón "Texto" para verlo como texto y "Ver capas" para volver): capas con deslizador, animación, "solo esta capa", movimientos en vacío, tiempo, filamento (m y g), temperaturas, tamaño de la pieza (sin la línea de purga) y aviso si se sale de la cama. Lee G0/G1, arcos G2/G3, modos relativos, G92, pulgadas y los comentarios de PrusaSlicer, Orca, Bambu y Cura.
  - **Impresoras en red** (panel CAD 3D → Impresoras): OctoPrint y Klipper (Moonraker: Mainsail / Fluidd). Probar conexión, estado en vivo (progreso, tiempo restante, temperaturas), enviar (y opcionalmente imprimir, con confirmación), pausar, reanudar y cancelar (con confirmación). La clave de API va al llavero del sistema, no al JSON.
  - **Visor 3D**: medir entre dos puntos (distancia y X/Y/Z) y corte por altura para ver adentro.
  - IA: `slice_model` (con permiso; devuelve tiempo, filamento y una **imagen de las trayectorias**), `gcode_info` (sin permiso) y `printer` (ver estado sin permiso; enviar, imprimir, pausar y cancelar piden permiso **cada vez**, y no imprime si la impresora está ocupada).
  - Arreglos: "Guardar en el archivo" de los parámetros ahora también guarda en disco; el estudio 3D no podía cargar modelos por `zmedia:` (la CSP bloqueaba `fetch`), ya se permite.
- Arreglos (2026-11-21): en una ventana angosta la barra de capas del G-code ya no tapa la vista (pasa abajo); las temperaturas que el G-code no trae ya no salen como "?".
- Impresoras con un servidor real (subfase 0C.4): `hw-check.mjs --printer <url> --kind octoprint|moonraker [--print]` (la clave en `ZINARIX_HW_PRINTER_KEY`; `--print` imprime un G-code que no calienta ni mueve, y lo pausa, reanuda y cancela). ✅ Comprobado con **OctoPrint 2.0.2 real** y su impresora virtual, desde el script y desde el panel Impresoras de la app; encontró un error, ya arreglado: con OctoPrint en "Pausing" Zinarix ya la daba por pausada y un "Reanudar" en ese momento se perdía. Falta: una impresora física y Klipper / Moonraker.
- [x] **CadQuery (subfase 0C.6, 2026-11-30)**: un `.py` que importa `cadquery` se abre con la misma vista 3D que un `.scad`. CadQuery no va incluido (Python + OpenCascade pesan ~500 MB): Zinarix usa un Python que lo tenga (`ZINARIX_CADQUERY_PYTHON`, el elegido en Más → CAD 3D con «Elegir Python…», el `.venv` del proyecto, conda o el PATH). Como es Python de verdad, la vista **pregunta antes de ejecutarlo** («Ejecutar y ver», una vez por archivo en la sesión). Un script fijo (`main/cad/cadquery.ts`) lo corre en su carpeta (sus imports funcionan) y toma lo que se pasó a `show_object()`, o `result`, o el último modelo. Parámetros como en OpenSCAD (`ancho = 60  # [20:1:200]`, listas, casillas, grupos `# [Medidas]`) con «Guardar en el archivo»; errores con su línea y «Arreglar con IA»; `print()` sale en Mensajes. Exporta STL, **STEP**, 3MF y AMF, y se rebana con PrusaSlicer como un `.scad`. Plantilla «Nuevo modelo CadQuery (.py)». IA: `cad_info`, `cad_render`, `cad_export` (también STEP) y `cad_new` (plantilla `cadquery`) aceptan `.py`; ejecutar un `.py` pide permiso (riesgo alto). ✅ Probado con **CadQuery 2.8.0 real** (`test/cad-cadquery.test.ts` y en la app: 31/31 con Playwright).
- [x] **Bambu Lab por LAN (subfase 0C.6)**: tipo de impresora nuevo «Bambu Lab (LAN: X1, P1, A1…)» con IP, número de serie y código de acceso (al llavero). Sin su nube: estado y órdenes por **MQTT con TLS** (puerto 8883) y archivos por **FTPS implícito** (puerto 990), con un cliente propio sin dependencias; el certificado de la impresora se comprueba por su número de serie. Estado en vivo, enviar e imprimir, pausar, reanudar y cancelar, igual que OctoPrint/Klipper. Se envía la **placa rebanada** que exportan Bambu Studio u OrcaSlicer (`.gcode.3mf`, comando `project_file` con la placa 1; un 3MF sin G-code se rechaza con la explicación) o un `.gcode`; al visor de un `.3mf` se le agregó «Enviar a la Bambu Lab», y al mandar un G-code de PrusaSlicer a una Bambu avisa que es de un perfil genérico. La herramienta `printer` de la IA también. ✅ Probado con una Bambu **simulada** (MQTT y FTPS con TLS, en la prueba y en la app). Falta: una Bambu física (con firmware reciente hay que activar el modo LAN y el «Modo desarrollador»). No hecho: rebanar con la línea de comandos de Bambu Studio (se elige la vía LAN; Bambu Studio / Orca siguen con «Abrir en…»).
- Pendiente: editar el `.blend` con una vista en vivo dentro de Zinarix; probar con una Bambu Lab física.

---

## Orden recomendado y por qué

1. **Fase 0**: muchas cosas ya existen; primero hay que saber qué funciona de verdad.
2. **Fase 1 (imágenes)**: es lo más vacío y lo que más gente usa.
3. **Fase 2 (notebooks y Docker)**: rápido y muy útil para programadores.
4. **Fase 4 (video)**: ya hay una buena base; sube mucho de nivel con poco trabajo.
5. **Fase 5A (Arduino)**: fácil, porque PlatformIO hace casi todo.
6. **Fases 3, 5B, 6 y 7**: grandes; mejor hacerlas cuando todo lo demás esté estable.

## Reglas para todas las fases

- Cada función nueva tiene que tener **herramientas para la IA**, con permiso del usuario, igual que el resto de la app.
- Primero lo que funciona sin internet (local); la nube como opción.
- Textos en `i18n` (español e inglés) y pruebas en `apps/desktop/test/`.
- Lo que cuesta dinero (APIs de IA) muestra el costo antes de usarse.
