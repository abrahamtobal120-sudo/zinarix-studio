# Zinarix Studio: lo hecho y lo que falta

Fecha: 2026-11-30. Un solo documento con el estado de todo el proyecto, armado a partir de:

- `docs/rediseno/README.md`
- `docs/README-ESTUDIO.md`
- `docs/README-LO-QUE-FALTA.md`
- `docs/PLAN-FASES-FUNCIONES.md`
- `docs/hardware/` y `docs/seguridad/`
- los README de los paquetes

Tiene dos partes: **Parte 1: lo que ya está hecho** (por área de la app, diciendo qué gana el usuario) y **Parte 2: lo que falta** (por prioridad). Los códigos entre paréntesis (A3, F4.2.1, F8.1.2…) llevan al detalle en el documento de origen.

---

## Estado en pocas palabras

- **Lo más cerca:** la versión **0.7.0** (rediseño). Van 150 de 167 tareas; faltan la revisión de seguridad del modo desarrollador, el control de calidad (Fase 8) y la publicación (Fase 9). Ver 2.1.
- **Lo que no se puede hacer solo con código:** pruebas con lectores de pantalla, ratón real, placas, celular e impresoras físicas. Ver 2.2.
- **Lo que te toca a ti:** Supabase y Vercel, y decidir si se paga la firma de binarios, saldo de IA y la cuenta de Apple. Ver 2.8 y 2.11.
- **Lo que sigue después:** funciones nuevas de la 4.5 a la 12 (crear apps desde un prompt, desarrollo remoto, nube, equipos…). Ver 2.9.

### Avance de cada plan

| Plan                                            | Avance                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| Rediseño 0.7.0 (`rediseno/README.md`)           | 150 de 167 tareas (fases 1 a 6 completas, la 7 casi)             |
| Funciones nuevas (`README-LO-QUE-FALTA.md`)     | Fases 1 a 4 completas (63 puntos), menos 4.5                     |
| Funciones creativas (`PLAN-FASES-FUNCIONES.md`) | 110 de 118 puntos                                                |
| Estudio de calidad (`README-ESTUDIO.md`)        | Unos 30 puntos cerrados o avanzados del 2026-11-22 al 2026-11-25 |
| Hardware                                        | Emulador Android y OctoPrint virtual: todo en verde              |

---

## Parte 1. Lo que ya está hecho

### 1.1. Interfaz nueva (rediseño, rama `rediseno/ui-2`)

#### Base visual

- **Una sola fuente de colores y medidas:** colores, medidas, radios, sombras y tiempos de animación salen de tokens. Hay pruebas que impiden volver a meter valores sueltos.
- **Alto contraste:** temas de alto contraste claro y oscuro, respeta el modo de contraste de Windows y el contraste se comprobó en los 10 temas.
- **Un juego de componentes común:**
  - Botones, campos, pestañas y un único modal.
  - Menús con submenús, avisos y tooltips.
  - Paneles con estado de carga, vacío y error.
  - Barras de progreso y filas de lista y de árbol.
  - Una galería para verlos todos.
- **Aspecto propio, sin cara de "hecho por IA":** acento azul, la letra del sistema, sin emojis ni fondos borrosos y con esquinas rectas.

#### Estabilidad

- **Errores contenidos:** cada zona tiene su propia barrera de errores con "Reintentar". Si la ventana entera se cae, aparece un aviso con "Recargar".
- **Fallos que se ven:**
  - Se acabaron las cargas infinitas.
  - Un fallo se muestra como error y no como "vacío".
  - Un clic ya no puede tumbar la interfaz.
- **Rendimiento:**
  - El chat redibuja mucho menos mientras la IA escribe.
  - El video, el 3D, las listas largas, el explorador y la paleta van más ligeros.

#### Navegación

- **Regiones con nombre:** se salta entre ellas con F6.
- **Archivos más chicos:** `App.tsx` y `Chrome.tsx` se partieron en piezas.
- **Barra de título:** tiene una píldora que abre la paleta de comandos.
- **Barras de actividades y de estado:** rehechas.
- **Atajos:**
  - La paleta muestra los atajos y tiene subpáginas.
  - Todos los atajos están reunidos en un solo lugar.
- **Pestañas del editor:** rehechas.
- **Pantalla de bienvenida:** nueva.
- **Cabeceras de panel:** todas iguales.

#### Todos los paneles rediseñados (41 de 41)

Chat, Agente, Editor, Terminal, Navegador, Git, Seguridad, Edición, Video Studio, Uso, Ajustes (ahora por secciones), Supabase, Vercel, Google Cloud, Correo, WhatsApp, Docker, Automatizaciones, Imagen, Vectores y pintura, 3D, Ejecutar y depurar, Extensiones, Notebooks, CAD, Juegos, Hardware, Celular, SketchUp, Gráficos, modales e inicio. Todos usan los componentes nuevos y muestran bien la carga, el vacío y los errores.

#### Animaciones

- **Biblioteca común:** todas las transiciones salen de una biblioteca y respetan "Reducir animaciones".
- **Dónde se animan:**
  - Paneles, pestañas, modales, menús, avisos y estudios a pantalla completa.
  - El menú "+", el cambio de chat y la respuesta mientras llega.
  - Los diffs y la barra de "Controlar la compu".
- **Al usar el ratón:** respuesta visual al pasar el puntero, pulsar, arrastrar y soltar, y al terminar algo bien o mal.
- **Con medida:** una guarda impide animar el layout y hay un medidor de cuadros por segundo.

#### Accesibilidad

- **Teclado:**
  - Foco visible en todo.
  - Flechas para moverse dentro de los grupos.
  - Todo lo que tiene clic también funciona con teclado.
  - Atajos configurables y el foco no se escapa de las ventanas flotantes.
- **Lectores de pantalla:**
  - Un anunciador central.
  - La respuesta del chat y las aprobaciones del agente se leen en voz alta.
  - Nombres y roles correctos, y tablas y gráficas legibles.
- **Visión:**
  - La escala de texto también llega al editor y a la terminal.
  - La app aguanta el texto al 200 %.
  - Modo para daltónicos.
  - Objetivos de 24 px o más.
- **Video e imágenes:**
  - Texto alternativo.
  - Subtítulos que se pueden apagar y descripciones que se pueden exportar.
  - Línea de tiempo que se maneja con teclado.
- **Ajustes:** sección "Accesibilidad" y guía para usar la app con lectores de pantalla.

#### Versión y modo desarrollador

- **Versión detallada:** el número exacto (build, commit y fecha) va dentro de la app y hay una sola versión en todo el repositorio.
- **"Acerca de":** se abre desde el menú, la paleta o la barra de estado.
- **Modo desarrollador:**
  - Se desbloquea con 7 toques sobre la versión, con su animación, y sus canales están protegidos.
  - Inspector de estado, registro en vivo y rendimiento.
  - Peticiones a la IA (con sus números), flags y herramientas.
  - Restablecer, simular errores y paquete de diagnóstico.

---

### 1.2. Motor de IA y agente

- **Menos herramientas por petición (A2):** se cargan por grupos. Bajó de 175 a 21 por petición.
- **Conversaciones largas sin cortarse (A3):** resume solo cuando pasa del 80 % del contexto.
- **Edición más robusta (A5):**
  - Varias ediciones atómicas en una sola llamada.
  - Tolera diferencias de fin de línea y de sangría.
- **Recuperación (A6):**
  - Continúa las respuestas cortadas.
  - Devuelve el JSON roto al modelo para que lo corrija.
  - Avisa al llegar a 60 pasos.
- **Diagnósticos (A4, parte):** después de editar, el agente recibe los errores del servidor de lenguaje.
- **Agente de terminal (A7, parte):**
  - Usa el mismo protocolo que el escritorio, con el árbol de archivos.
  - Obliga a leer antes de editar y corta los bucles.
- **Autocompletado (A9, parte):** caché por prefijo y FIM probado con Ollama real. No interrumpe a mitad de línea.
- **Búsqueda semántica (A8, parte):** corta el código por su estructura. Ya hay mapa del repo y un modelo de embeddings incluido.
- **Ollama:** ahora usa el contexto completo; antes lo recortaba a 4 096 tokens sin avisar.
- **Caché de prompts (A1, parte):** activa con Anthropic.
- **Banco de pruebas del agente (A10):** 36 tareas en 11 categorías, con `omni agent` y un chequeo en el CI.

#### Orquestación de agentes (Fase 1 de funciones nuevas)

- **Tablero "Agentes" (Ctrl+Shift+A):**
  - Tarjetas con modelo, rama, tiempo, costo y último paso.
  - Botones Pausar, Detener, Ver diff y Unir.
  - Se aprueba desde ahí, sin abrir el chat.
- **Agentes que se hablan entre sí:** con `@agente` y con límites para que no entren en bucle.
- **"Mejor de N":** de 2 a 4 modelos compiten en worktrees separados y un juez propone al ganador o una mezcla.
- **Agente crítico:** revisa el trabajo antes de darlo por terminado.
- **Modelo "Auto":** reglas editables y explica por qué eligió cada modelo.
- **Aprobación automática:** solo lo que el clasificador de riesgo considera seguro.
- **`/meta` y "Hasta que pasen las pruebas":** el agente sigue hasta cumplir la condición.

#### Contexto y conocimiento (Fase 2)

- **Mapa y wiki del proyecto:**
  - Mapa del proyecto y wiki automática.
  - Menciones `@mapa` y `@wiki:` y grafo interactivo.
- **Diagramas:** Mermaid en el chat y en Markdown, exportables a SVG o PNG.
- **Colecciones de contexto:** `@colección:` y menciones de carpetas enteras.
- **Memoria:** se ordena sola por categorías y nunca guarda temas sensibles.
- **Búsqueda web real:** SearXNG, Brave, Tavily, Exa o el buscador del proveedor de IA, más `web_fetch`.
- **Historial:** búsqueda en todo el historial (por texto y por significado) y "Retomar desde aquí".

#### Voz (Fase 3)

- **Dictado:** en el chat, en el editor y en Ctrl+K, con el vocabulario del proyecto.
- **Conversación por voz en tiempo real:** se aprueba diciendo "sí" y se puede interrumpir al agente hablando.
- **Resúmenes en audio:** de un chat, de una tarea o del día.

#### MCP y ecosistema (Fase 4)

- **MCP completo:**
  - OAuth 2.1 con PKCE, recursos, prompts y roots.
  - Elicitación, sampling y MCP Apps.
  - Permisos por herramienta.
- **Zinarix como servidor MCP:**
  - `omni mcp` por stdio, o por HTTP local con token.
  - Lista blanca de herramientas editable.
- **Tienda de plugins:**
  - Formatos de Zinarix, Claude Code y Kiro.
  - Catálogo firmado.
  - Escaneo de seguridad y costo de contexto.
- **Agentes externos por ACP:** 13 instalables desde la tienda.

---

### 1.3. Editor

- **Editor dividido (B1):** dos grupos, divisor arrastrable y el lado derecho vuelve al reabrir.
- **Estado por carpeta (B4):** las pestañas y el cursor se guardan por carpeta.
- **Cambios en disco (B3):** los archivos abiertos se recargan cuando cambian fuera de la app.
- **Ajustes y atajos (B5):**
  - Buscador en Ajustes.
  - `settings.json` editable con esquema.
  - `keybindings.json` con acordes y condiciones `when`.
- **Extensiones (B6):** panel de Open VSX con temas, fragmentos, lenguajes y gramáticas TextMate.
- **Navegación del código (B7):**
  - Marcas de git en el margen y migas con símbolos.
  - Esquema del archivo.
  - Varias carpetas raíz.
- **Ctrl+K (C4):** el cambio se revisa dentro del editor y se acepta o rechaza por bloque (Alt+Y / Alt+N).
- **Código en el chat (C6):** se ve con colores gracias a Monaco.
- **Cambios sin guardar (B2):** pregunta antes de cambiar de carpeta.
- **Depurador e idiomas:**
  - El depurador tiene logpoints.
  - Si falta el servidor de un lenguaje, ofrece instalarlo.

---

### 1.4. Rendimiento

- **Paquete inicial (C2):** bajó de 4,56 MB a 1,49 MB, y three.js ya no se carga al arrancar.
- **Listas largas (C5):** el explorador y el chat solo dibujan lo que está en pantalla.
- **Chat más chico (C3, parte):** `Chat.tsx` bajó de 4 244 a 2 100 líneas.
- **Arranque:** medido entre 0,66 y 0,74 s.

---

### 1.5. Seguridad

- **Contenido externo (D5):** no puede escapar de su marca `<untrusted>`.
- **Comandos del agente (D6):** ya no heredan tokens del entorno.
- **Desde el celular (D1, parte):**
  - La terminal viene apagada.
  - El emparejamiento caduca a los 30 días sin uso.
  - No se puede activar "acceso total".
- **Controlar la compu (D4):** abrir una terminal siempre pide aprobación, y también abrir algo después de haber leído contenido externo.
- **Rutas prohibidas en Windows (D7):** se comparan sin distinguir mayúsculas y se añadieron las carpetas que faltaban.
- **Configuración firmada (D8, parte):** lleva un número de secuencia contra reenvíos.
- **Fuses de Electron (D3, casi):** `NODE_OPTIONS` e `--inspect` apagados, integridad del ASAR y carga solo desde el ASAR.
- **Registro de la app (E1):** archivo de log con rotación que borra los secretos, y botón "Exportar diagnóstico".

---

### 1.6. Calidad y publicación

- **CI:**
  - En verde en Windows, macOS y Linux.
  - Cada release pasa todo el CI antes de construir.
- **Cobertura (E3):** también cubre el escritorio, con un piso del 55 % (hoy 59 %).
- **Pruebas:**
  - Prueba de punta a punta sobre la app compilada (en Windows).
  - Flujo nocturno creado.
- **Repositorio:** `SECURITY.md`, Dependabot y el código formateado entero con prettier.
- **Versión 0.6.6:** publicada. El sitio detecta el Mac correcto y se arregló la firma ad-hoc de macOS.
- **Cuentas:**
  - Servidor de cuentas y panel `/admin`.
  - Mensajes a todas las apps.
  - Licencias que se pueden cancelar.

---

### 1.7. Herramientas creativas

- **Imágenes:**
  - Editor de fotos completo.
  - Quitar el fondo en la PC (rápido o preciso) o en la nube.
  - Ampliar ×2/×4 en la PC.
  - Edición con IA con máscara, capas y formato propio `.zimg`.
- **Diseño:**
  - Pintura con capas y editor de vectores.
  - 13 plantillas tipo Canva.
  - Editar puntos, texto ajustable, transformar, pinceles y simetría.
- **Notebooks y Docker:**
  - Notebooks de Jupyter con ipywidgets y Plotly.
  - Panel completo de Docker.
- **Video:**
  - Grabar la pantalla, con zoom automático.
  - Rampas de velocidad, proxies, medidores de audio y curvas RGB.
  - Avatares que hablan.
- **Videojuegos:**
  - Godot completo: escenas, editar, jugar en automático para probar, capturas y exportar.
  - Plantilla de Phaser.
  - Compilar con Unity y Unreal.
- **3D:**
  - Blender sin escribir Python.
  - OpenSCAD y CadQuery.
  - Rebanar para imprimir.
  - Impresoras en red (OctoPrint, Klipper, Bambu por LAN).

---

### 1.8. Hardware y celular

- **Arduino / PlatformIO:**
  - Compilar, subir y monitor serie con gráfica.
  - Librerías.
  - El sketch de prueba compila para Uno, ESP32 y Blue Pill.
- **Panel Celular:**
  - Pantalla en vivo y toques.
  - Apps y logcat.
  - Conexión por Wi-Fi.
- **App Zinarix Remote para Android:** con sus mejoras y opciones.
- **Script `hw-check`** con informe automático. La corrida del 2026-11-30 salió en verde:
  - **Emulador Android 15:** captura, toques, instalar, abrir, logcat y cerrar.
  - **OctoPrint 2.0.2 con impresora virtual:** conectar, estado, subir, imprimir, pausar, reanudar, cancelar y rechazar una clave mala.
  - **Error encontrado y ya arreglado:** "Pausing" contaba como pausada.

---

### 1.9. Ya tenía desde antes (no hay que rehacer)

- **Modelos de IA:**
  - Unos 60 proveedores y modo 100 % local.
  - Enrutamiento con respaldo.
  - Presupuestos y costo por modelo.
- **Editor:**
  - Tab con predicción de la siguiente edición.
  - LSP para 7 lenguajes.
  - Depurador, tareas y pruebas.
- **Agente:**
  - Modos preguntar, plan, agente, auto y acceso total.
  - Subagentes, skills, hooks y reglas (AGENTS.md, CLAUDE.md).
  - Puntos de restauración y sandbox.
  - Tareas en worktrees y "Modo Fases".
- **Fuera del editor:**
  - Navegador integrado.
  - Control de la computadora.
  - Modo diseño.
  - Git y GitHub.
  - Centro de seguridad.
  - Servicios conectados.

---

## Parte 2. Lo que falta

### 2.1. Para publicar la versión 0.7.0 (rediseño)

El rediseño lleva **150 de 167 tareas**. Faltan 17, y con ellas sale la 0.7.0.

#### 2.1.1 Cerrar el modo desarrollador

- **F7.4.10, revisión de seguridad.** Hay que comprobar con una llave real que ningún secreto se filtra por:
  - las pestañas del panel;
  - el paquete de diagnóstico;
  - el portapapeles.

  Además: una prueba automática por cada una de sus 6 reglas, confirmar que con el modo apagado no queda nada activo y escribir `MODO-DESARROLLADOR.md`. No la bloquea nada.

#### 2.1.2 Fase 8: control de calidad (0 de 11)

| Código | Qué hay que lograr                                                                                                    |
| ------ | --------------------------------------------------------------------------------------------------------------------- |
| F8.1.1 | Pruebas por capturas: dos corridas seguidas sin diferencias y detectar un cambio de color                             |
| F8.1.2 | axe sin violaciones graves en tema claro y oscuro, como paso del CI                                                   |
| F8.1.3 | Pruebas de accesibilidad de cada componente de `ui/`                                                                  |
| F8.2.1 | Medir el arranque (meta: 815 ms o menos), el paquete inicial, los fps y la memoria; guardarlo en `medidas-final.json` |
| F8.2.2 | Regresión funcional y `ESTADOS.md` completo, panel por panel                                                          |
| F8.3.1 | Seis recorridos solo con teclado, sin quedarse atrapado fuera de los modales                                          |
| F8.3.2 | Los 12 recorridos con lectores de pantalla (**lo hace una persona**, ver 2.2.1)                                       |
| F8.4.1 | Guías del sistema de diseño y de accesibilidad, con sus limitaciones                                                  |
| F8.4.2 | Que el ayudante de la app sepa explicar cómo agrandar el texto y cómo ver la versión                                  |
| F8.5.1 | Borrar el CSS y el código sin uso (al menos un 10 % menos de CSS)                                                     |
| F8.5.2 | Quitar las listas de excepciones de las guardas y llenar la tabla de métricas finales                                 |

#### 2.1.3 Fase 9: publicación (0 de 5)

| Código | Qué hay que lograr                                      | ¿Pide tu aprobación? |
| ------ | ------------------------------------------------------- | -------------------- |
| F9.1.1 | Changelog y ventana de "Novedades"                      | No                   |
| F9.1.2 | Subir el número a 0.7.0                                 | **Sí**               |
| F9.1.3 | Fusionar en `main` con el CI en verde en los 3 sistemas | **Sí**               |
| F9.1.4 | Etiquetar `v0.7.0` y que la 0.6.6 ofrezca actualizar    | **Sí**               |
| F9.1.5 | Capturas nuevas en el sitio web y nota de cierre        | No                   |

#### 2.1.4 Arreglos conocidos que conviene hacer antes de publicar

- **Contraste y animación:**
  - El botón de peligro (`.ui-btn-danger`) tiene contraste 2,51:1 en tema oscuro.
  - Las pegatinas de Video se ven mal en tema claro.
  - `MixerMeters.tsx` sigue redibujando en cada cuadro.
- **Tablas:** 10 tablas no tienen `<caption>` ni `scope` y siguen como excepción en la guarda.
- **Lectores de pantalla** (seis detalles):
  1. Shift+Tab en el chat cambia de modo en vez de retroceder.
  2. Shift+Tab sale de Video Studio.
  3. El selector de modelo no se cierra al elegir.
  4. Las frases de Modelos y Git son demasiado largas.
  5. "Cambios2" sale pegado, sin espacio.
  6. El editor se anuncia en inglés ("Editor content").
- **Pruebas en rojo:** `uiTokens` (por `optional-integrations.css`), PlatformIO y `plans-smoke.mjs`.
- **Definición de terminado:** sus 3 casillas siguen abiertas (todas las tareas, CI en los 3 sistemas y tu visto bueno).

---

### 2.2. Pruebas que necesitan una persona o un aparato

El código ya está hecho; solo falta comprobarlo en condiciones reales.

#### 2.2.1 Lectores de pantalla

La tabla de `PRUEBAS-LECTORES.md` tiene **sus 36 casillas vacías** (12 recorridos × NVDA, Narrador y VoiceOver). Solo se revisó el árbol de accesibilidad, sin escuchar nada. Falta oír:

- las regiones y la navegación con F6;
- la respuesta del chat y las aprobaciones, también con la app minimizada;
- los grupos con flechas, los deslizadores y las ventanas flotantes;
- las tablas, las gráficas, la transcripción y la línea de tiempo;
- las secciones Accesibilidad y "Acerca de".

Si no hay una Mac, VoiceOver queda como "sin probar".

#### 2.2.2 Con ratón, pantalla y Windows reales

- **Ratón:**
  - Barra de grabación al primer clic.
  - Arrastrar la ventana con un modal abierto.
  - Píldora de la barra de título y botones − □ × (el script está en `%TEMP%\zs-va-b3\realmouse.mjs`).
  - Arrastrar archivos desde el Explorador de Windows.
- **Tamaño:** la app con el texto al 200 % y objetivos grandes.
- **Windows:**
  - Tema de contraste real (solo se emuló).
  - Contraste sobre Mica con "Efectos de ventana" encendido.
  - "Copiar ruta" y "Mostrar en la carpeta".
- **Voz:** comprobar que una letra suelta no dispara un atajo.
- **Subtítulos exportados:** encenderlos y apagarlos en VLC o en Películas y TV.
- **Botones sin probar:** "Reiniciar la app" del modo desarrollador, la barra real de "Controlar la compu" y la barra de progreso al clonar o publicar.
- **Marcadas hechas pero sin probar en la app**, unas 45 tareas:
  - Fase 1: F1.2.3–F1.4.9.
  - Fase 2: F2.1.3–F2.3.5.
  - Fase 5: F5.2.2–F5.4.1.
  - Fases 6 y 7: F6.3.3, F7.1.1, F7.1.2 y F7.3.3.

  Además, 8 tareas marcadas como "verificado" tienen criterios sin marcar: F1.4.10, F1.4.11, F1.5.2, F2.1.1, F3.1.2, F5.1.1, F5.1.2 y F7.3.1.

#### 2.2.3 Hardware físico

| Qué                                        | Qué falta para probarlo                                    |
| ------------------------------------------ | ---------------------------------------------------------- |
| Subir a una placa y monitor serie con ella | Una placa Arduino o ESP32 (COM3 es de Intel AMT, no sirve) |
| Celular por USB y por Wi-Fi, scrcpy        | Un celular Android                                         |
| Impresora con OctoPrint                    | Una impresora física                                       |
| Klipper / Moonraker                        | Una impresora con Klipper                                  |
| Bambu Lab                                  | Una impresora Bambu con modo LAN y modo desarrollador      |
| iPhone                                     | Cuenta de Apple Developer (de pago)                        |

En `PRUEBAS-HARDWARE-REAL.md` quedan 14 comprobaciones a mano: 4 de Arduino, 7 de Android y 3 de la impresora.

Otros pendientes de hardware:

- Falta probar `pio debug` y `pio test`.
- La primera compilación de ESP32 falla por TLS.
- adb solo escribe ASCII.
- La imagen en vivo del celular es lenta.

#### 2.2.4 Programas que no están instalados

- **Depurador:** Python y C#.
- **LSP:** probar cada lenguaje con su servidor real (por ejemplo, clangd).
- **Motores de juego:** Unity y Unreal.
- **3D:** abrir glb, obj, stl y fbx; generar con IA; controlar Blender.
- **Video:** probar 4K pesado.
- **Dictado:** whisper.cpp real. Smart App Control bloquea el ejecutable porque no está firmado.

#### 2.2.5 Servicios de pago o con cuenta

**Proveedores de IA sin saldo o sin clave:**

- **OpenAI** (sin saldo): voz en tiempo real, voces de pago y la calibración del modelo "Auto".
- **Gemini** (sin clave): Gemini Live.
- **Mistral y DeepSeek** (sin saldo): el autocompletado.

**Otros servicios y cuentas:**

- HeyGen y D-ID: avatares que hablan.
- MCP con OAuth real (Notion, Linear, Sentry): hay que iniciar sesión a mano.
- Agentes externos (Claude Code, Cursor, Codex, Gemini por ACP): no se completó ningún turno real.
- Banco de tareas del agente: falta la línea base con un modelo bueno. El modelo local de 7B saca 2 de 12, que no sirve para comparar.

---

### 2.3. Motor de IA

- **Caché de prompts (A1):**
  - Falta en OpenAI, Gemini, Bedrock y Vertex.
  - La de Anthropic nunca se probó contra la API real.
  - Falta confirmar que el prompt no cambia entre un paso y otro.
- **Conteo de tokens (A2, A3):**
  - Se estima por caracteres y no con el conteo real del proveedor.
  - Si no conoce el modelo, supone 32 000 tokens.
  - Cada resumen cuesta una llamada extra.
- **Servidor de lenguaje para el agente (A4):**
  - No cubre TypeScript ni JavaScript.
  - Faltan `go_to_definition`, `find_references` y `rename_symbol`.
  - Solo se probó con un servidor simulado.
- **Un solo ciclo de agente (A7):** el escritorio y la CLI siguen con bucles distintos; falta unirlos en `@omni/core`.
- **Índice del proyecto (A8):**
  - Falta el indexador en segundo plano.
  - No hay tree-sitter.
- **Autocompletado (A9):** falta medir la latencia; la pausa de 550 ms sigue igual.
- **Reanudar y MCP (A11):** los agentes de terminal no retoman su sesión y no hay foto de git antes y después.

---

### 2.4. Editor

- **Editor dividido (B1):**
  - Máximo dos grupos.
  - El grupo derecho solo muestra texto y se oculta con visores.
  - La barra de estado, el chat y la predicción siguen solo al grupo principal.
- **Archivos que cambian en disco (B3):** no sigue una carpeta renombrada ni cierra la pestaña de un archivo borrado.
- **Extensiones (B6):**
  - No avisa de actualizaciones.
  - Los colores de sintaxis son aproximados.
  - Desactivar una extensión no quita su lenguaje hasta reiniciar.
- **Varias carpetas raíz (B7):**
  - Git, la terminal y el LSP solo trabajan sobre la primera carpeta.
  - El esquema no ordena.
- **Editor clásico** (Fase 7 de `README-LO-QUE-FALTA.md`):
  - Modo Vim, Emmet y visor de CSV, Excel y Parquet.
  - Vista previa de Markdown con desplazamiento sincronizado.
  - Historial local de cada archivo.
  - La bombilla de acciones del LSP y refactorizaciones con IA en varios archivos.
  - Panel de bases de datos y cliente REST.

---

### 2.5. Interfaz

- **Arranque (C2):**
  - Falta medirlo con el instalador real y en una PC lenta.
  - Unos 80 servicios se cargan al iniciar.
- **El chat (C3):**
  - `ChatSession` sigue en unas 1 900 líneas.
  - Faltan la cola con reintentos y sacar el estado a un store.
  - No se probaron a mano `/commit`, `/indexar`, `/fases` ni `/compactar`.
- **Ctrl+K (C4):**
  - Compara por líneas enteras.
  - No deja corregir la instrucción.
  - Solo se probó con una respuesta fija.
- **Listas largas (C5):** la búsqueda, el historial de chats y el panel de Git no están virtualizados.
- **Simplificar (C7):** módulos que se activan aparte y una caja de mensaje con solo 3 controles.
- **Textos (C9):** siguen repartidos en 25 módulos. Falta un solo `t()` con inglés por defecto, y sin eso no se pueden añadir idiomas.

---

### 2.6. Seguridad y distribución

- **Servidor del celular (D1):** sigue en HTTP sin cifrar sobre `0.0.0.0`. Necesita un diseño aparte (TLS fijado al emparejar o solo túnel).
- **Firma de binarios (D2):**
  - Faltan la firma de Windows y la notarización de Apple. Cuestan dinero.
  - La llave pública de minisign no está en los instaladores y `SHA256SUMS` no está firmado.
  - Sin firma, Smart App Control bloquea la app y sus programas auxiliares.
- **`runAsNode` (D3):** sigue abierto. Para cerrarlo hay que pasar OpenSCAD, quitar fondo y el puente de Godot a `utilityProcess`.
- **Configuración firmada (D8):**
  - Falta separar la llave de licencias de la de configuración.
  - Falta publicar el `app-config.json` nuevo.
  - Las apps anteriores al 2026-11-17 no lo aceptarán.
  - El descarte por número de secuencia no se probó contra el servidor real.
- **Otros riesgos (D9):**
  - El navegador de la IA usa cookies reales.
  - FFmpeg se baja sin un SHA-256 fijo.
- **Informes de seguridad:** el último sigue dando 0/100, y la bajada de hallazgos de un día a otro fue porque se dejó de escanear `vendor/`, no por arreglos.

  Siguen abiertos:
  - Una llave de Google en `.md/notas/api.md`.
  - Un secreto en `apps/desktop/google-oauth.local.json`.
  - 73 avisos de dependencias (zod, undici, vite y otras).
  - Los puertos 139 y 445 abiertos en el equipo.
  - Sacar los informes del repositorio.

- **Respaldo:** hay que respaldar `~/.omni-signing/catalog.key`.

---

### 2.7. Calidad y proceso

- **Prueba de punta a punta (E4):** no usa el instalador y no corre en Linux ni macOS.
- **Flujo nocturno (E5):** todavía no se ha ejecutado en GitHub.
- **Historial de git (E6):** sigue difícil de leer.
- **CHANGELOG (E7):** falta. También generar los números de versión en CI y borrar los paquetes vacíos.
- **Pruebas inestables:**
  - Los renders de FFmpeg con muchos clips en runners de 4 núcleos.
  - `watch.test.ts`.
  - La prueba de la rampa, que se salta en Windows.
- **macOS:** el arreglo de la firma ad-hoc y el de `aformat` no se probaron en una Mac real.

---

### 2.8. Cuentas y servidor (lo haces tú)

- Crear el proyecto de Supabase y correr `account-schema.sql`.
- Poner en Vercel las variables `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ADMIN_TOKEN` y `LICENSE_PRIVATE_KEY`, y desplegar.
- Elegir un servicio de correo para verificar cuentas y para "olvidé mi contraseña".
- Probar todo contra el Supabase real.
- `packages/server` sigue vacío. Sin servidor no pueden empezar la nube (Fase 9) ni los equipos (Fase 11).

---

### 2.9. Funciones nuevas que aún no se empiezan

De `README-LO-QUE-FALTA.md`. Entre paréntesis, la estimación del plan.

| Fase | Tema                                 | Qué incluye                                                                                                                                                                                                                                                   |
| ---- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.5  | Llegar desde otro editor             | Importar ajustes, atajos, tema y extensiones de VS Code, Cursor, Windsurf y JetBrains; mapas de atajos (VS Code, JetBrains, Sublime, Vim); leer `.windsurfrules`, `.kiro/steering`, `GEMINI.md`                                                               |
| 5    | Crear apps desde un prompt (4–6 sem) | Asistente "Nueva app"; backend con un clic (Supabase, Firebase o local); pagos (Stripe, Mercado Pago, PayPal); editar la app comentando sobre la vista previa; revisión de seguridad antes de publicar; publicar en Fly.io, Render o Railway; QR para Expo Go |
| 6    | Revisión y terminal (2–3 sem)        | Bot de revisión de PR con botón "Arreglar"; "explicar y arreglar" en la terminal; pasar lenguaje normal a comandos; generar pruebas; cobertura en el margen; profiler con gráfica de llamas                                                                   |
| 8    | Desarrollo remoto (4–6 sem)          | SSH, dev containers y WSL                                                                                                                                                                                                                                     |
| 9    | Nube (4–6 sem)                       | Agentes en la nube; disparadores por eventos (issue, PR, webhook, correo); tablero en el teléfono con avisos push; versión web; compartir artefactos por enlace                                                                                               |
| 10   | Chat y modelos locales (2–3 sem)     | Ramas del chat; artefactos en panel lateral; biblioteca de prompts; medidor de contexto y costo; gestor de modelos locales; flujos visuales; ajuste fino con LoRA; Excel, Word y PowerPoint                                                                   |
| 11   | Equipos y empresa (6–8 sem)          | Organizaciones con roles; licencia por asiento; panel de gasto; políticas; auditoría; SSO; compartir sesiones y editar entre varias personas                                                                                                                  |
| 12   | Lanzamiento (continuo)               | Más idiomas; telemetría opcional y anónima; página de comparación; firma de binarios                                                                                                                                                                          |

**Pendientes dentro de funciones ya entregadas:**

- **Modelo "Auto":** no se puede elegir como modelo por defecto de la app.
- **Juez local y `/meta`:** no existen en la CLI.
- **`web_fetch`:** no lee PDFs.
- **Zinarix como servidor MCP:**
  - El instalador no pone `omni` en el PATH.
  - No expone recursos ni prompts.
  - HTTP va sin OAuth.
- **MCP Apps:** sin pantalla completa ni permisos de cámara y micrófono, y la interfaz se pierde al reabrir el chat.
- **Tienda de plugins:**
  - El catálogo en línea solo existirá cuando llegue a `main`.
  - Los hooks `.sh` no corren en Windows.
  - La CLI no tiene tienda.
- **Agentes externos (ACP):** falta `session/load` y no instala paquetes `uvx`.
- **Wiki automática:** con modelos chicos a veces inventa cosas.

---

### 2.10. Herramientas creativas

- **Diseño:** fuentes de internet, varias páginas, girar al transformar y unir o restar figuras.
- **Video:**
  - Zoom que sigue los clics (necesita un módulo nativo) y en grabaciones de una sola ventana.
  - Medidores con ecualizador y compresor reales.
  - Editar la rampa sobre la línea de tiempo.
  - Grabar menos cuadros cuando la pantalla está quieta.
  - Nodos de color.
- **Juegos:** al renombrar un nodo no se actualizan las rutas que se arman al ejecutar.
- **3D:**
  - Ver el `.blend` en vivo dentro de Zinarix.
  - Rebanar con la línea de comandos de Bambu Studio.

---

### 2.11. Decisiones que te tocan a ti

- **F1:** quedarse con la app propia o pasar a VSCodium. El estudio recomienda la propia y borrar los scripts `code:*` y `codium:*`.
- **F2:** presentar el producto como "editor de código con IA" y dejar lo demás como módulos opcionales.
- **F3:** consultar a un abogado sobre la GPL-3.0 con las tiendas de apps, y unificar el nombre del titular, que aparece escrito de dos formas.
- **Pagos:** decidir si pagar la firma de binarios, saldo de IA para las pruebas y Apple Developer. Hoy no se paga nada, y eso bloquea buena parte de las secciones 2.2.5 y 2.6.

---

### 2.12. Documentos desactualizados

Conviene corregir esto para que no confunda a nadie:

- **`README-LO-QUE-FALTA.md`:**
  - La Fase 0 tiene sus 8 casillas abiertas, pero varias ya se hicieron: mapa del repo, modelo de embeddings incluido, banco de 36 tareas, varias carpetas raíz, `apply_patch`, `settings.json` editable, atajos con `when` y gramáticas TextMate.
  - Su tabla de la sección 2 sigue marcando ❌ en orquestación, contexto, voz y MCP, que ya están hechos.
- **`README-ESTUDIO.md`:**
  - Dice que `format:check` falla en 399 archivos, pero se formateó el 2026-11-23.
  - Pide 30 a 50 tareas para el banco, pero ya hay 36.
  - Su tabla marca las fases 4 y 5 como "Pendiente", aunque llevan avance.
- **`rediseno/README.md`:** la cabecera dice "Fases 1 a 5 verificadas; 6 y 7 en curso". En realidad la 6 está completa y la Fase 5 nunca tuvo una pasada de verificación en la app.
- **`rediseno/INVESTIGACION.md`:** sigue preguntando por axe-core y por la 0.7.0, que ya se aprobaron el 2026-11-25.
- **`README.md` de la raíz:** la parte en inglés dice "Phase 1 complete".
- **Informe de hardware `2026-11-30-0222.md`:** dice "12 bien", pero solo lista 10.
- **`packages/ui` y `packages/server`:** sus README dicen "pendiente" y los dos paquetes están vacíos.
