# Accesibilidad de Zinarix Studio

Esta guía dice qué hace Zinarix para que se pueda usar con teclado, con lector de pantalla, con texto grande o con poca visión del color. También dice **cómo se comprueba** cada cosa y qué falta.

Las rutas son relativas a `apps/desktop/` salvo que digan otra cosa.

## 1. Criterios de WCAG 2.2 y cómo se comprueban

"Prueba" es una prueba automática que corre con `pnpm test`. "Auditoría" es un script que abre la app de verdad (ver la sección 2).

| Criterio                                         | Nivel | Qué hace Zinarix                                                                                                                                           | Cómo se comprueba                                                                                                                                                              |
| ------------------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.1.1 Contenido no textual                       | A     | Todo `<svg>` es decoración (`aria-hidden`) o tiene nombre. Toda `<img>` tiene `alt`. El Panel de Edición pide texto alternativo.                           | Pruebas `test/ui/a11yNames.test.ts`, `test/ui/imageAlt.test.tsx` y `test/ui/a11yStatic.test.tsx`. Auditoría: "svg" e "img" en 0.                                               |
| 1.3.1 Información y relaciones                   | A     | Las tablas de datos tienen `<caption>` y `<th scope>`. Pestañas, opciones y menús tienen el rol de su contenedor. Las gráficas tienen un resumen en texto. | `test/ui/tablesCharts.test.tsx` (todas las tablas, **sin excepciones**) y las comprobaciones de roles de `test/ui/a11yStatic.test.tsx`. axe.                                   |
| 1.4.1 Uso del color                              | A     | Los estados llevan icono además de color (`ui/PanelState.tsx`, `ui/Badge.tsx`). Hay modos para daltonismo.                                                 | `test/themes.test.ts` ("color vision modes"): los colores de correcto y error se separan al menos 0,15 en luminancia.                                                          |
| 1.4.3 Contraste mínimo                           | AA    | Texto a 4,5:1 o más en los 10 temas, sobre todas las superficies.                                                                                          | `test/themes.test.ts` ("contrast in every theme"). Auditoría: "contrast" en 0. axe (`color-contrast`).                                                                         |
| 1.4.4 Cambiar el tamaño del texto                | AA    | **Tamaño del texto** del 80 % al 200 %, también en el editor y la terminal.                                                                                | `test/ui/fontScale.test.ts`. Auditoría con `--font-scale 200`: nada cortado, fuera de la ventana ni encimado.                                                                  |
| 1.4.6 Contraste mejorado                         | AAA   | Los temas `hc-dark` y `hc-light` llevan todo el texto a 7:1 (también Monaco y xterm).                                                                      | `test/themes.test.ts` ("high contrast themes"). Auditoría con `--min-contrast 7`.                                                                                              |
| 1.4.11 Contraste no textual                      | AA    | Borde y foco a 3:1 sobre el fondo. En alto contraste cada control tiene su línea.                                                                          | `test/themes.test.ts`. Auditoría: "unframed" en los temas de alto contraste e "invisible" con `--forced-colors`.                                                               |
| 1.4.12 Espaciado del texto                       | AA    | La interfaz aguanta el espaciado de WCAG sin cortar texto.                                                                                                 | Auditoría con `--text-spacing`.                                                                                                                                                |
| 1.4.13 Contenido al pasar el ratón o con el foco | AA    | Un tooltip se cierra solo con Esc y se va al perder el foco.                                                                                               | `test/ui/tooltip.test.tsx`. `scripts/keyboard-walk.mjs` cierra con Esc el tooltip antes que el diálogo.                                                                        |
| 2.1.1 Teclado                                    | A     | Todo lo que se hace con clic se hace con teclado. Los arrastres tienen teclas.                                                                             | Regla de ESLint (`eslint.config.js` en la raíz) y su prueba `test/ui/a11yStatic.test.tsx`. `test/ui/a11y.test.tsx` para cada componente de `ui/`. `scripts/keyboard-walk.mjs`. |
| 2.1.2 Sin trampas para el foco                   | A     | Fuera de un diálogo, Tab nunca se queda dando vueltas.                                                                                                     | `scripts/keyboard-walk.mjs` (ningún bucle de menos de 5 elementos fuera de un diálogo). `test/ui/videoCoverBehind.test.tsx`.                                                   |
| 2.1.4 Atajos de una sola tecla                   | A     | Las letras sueltas solo actúan con el foco en su editor, y se pueden apagar o cambiar.                                                                     | `test/ui/singleKeys.test.tsx`.                                                                                                                                                 |
| 2.3.3 Animación por interacción                  | AAA   | **Reducir animaciones** quita viajes y rebotes.                                                                                                            | `test/a11yPrefs.test.ts`, `test/motion.test.ts`, `test/uiTokens.test.ts` (cada clase de `ui/motion.css` tiene su versión reducida) y las pruebas `*Motion*` de `test/ui/`.     |
| 2.4.1 Evitar bloques                             | A     | Enlaces "Saltar al editor" y "Saltar al chat". F6 y Shift+F6 entre zonas.                                                                                  | `test/layout.test.ts` ("regions").                                                                                                                                             |
| 2.4.3 Orden del foco                             | A     | Ningún `tabIndex` positivo.                                                                                                                                | Escaneo de `test/ui/a11yStatic.test.tsx`. `scripts/keyboard-walk.mjs`.                                                                                                         |
| 2.4.7 Foco visible                               | AA    | Un anillo de foco global en la capa `base`.                                                                                                                | `test/ui/focusVisible.test.ts`. `scripts/keyboard-walk.mjs` mira en cada paso que haya contorno o sombra.                                                                      |
| 2.4.11 Foco no oculto (mínimo)                   | AA    | Avisos, banners y el botón de ayuda se apartan si el foco queda debajo (`src/renderer/focusUnobscured.ts`).                                                | `test/ui/focusVisible.test.ts`. `scripts/keyboard-walk.mjs` comprueba que nada tape el elemento enfocado.                                                                      |
| 2.5.5 Tamaño del objetivo (mejorado)             | AAA   | Con **Objetivos grandes**, todo mide 32 px o más.                                                                                                          | Auditoría con `--large-targets`.                                                                                                                                               |
| 2.5.7 Movimientos de arrastre                    | AA    | Puntos de curva, rampas, visor y clips se mueven con flechas (`arrowStep` en `src/renderer/a11y.ts`).                                                      | `test/ui/a11yStatic.test.tsx` y `test/ui/videoTimelineKeys.test.tsx`.                                                                                                          |
| 2.5.8 Tamaño del objetivo (mínimo)               | AA    | Botones y filas de 24 px o más (`--target-min`).                                                                                                           | `test/ui/targets.test.ts`. Auditoría: "small" en 0.                                                                                                                            |
| 3.3.2 Etiquetas o instrucciones                  | A     | Los campos usan `Field`, que une etiqueta, ayuda y error al control (`ui/Input.tsx`).                                                                      | `test/ui/a11y.test.tsx`. axe.                                                                                                                                                  |
| 4.1.2 Nombre, función, valor                     | A     | Todo control tiene nombre y el rol correcto.                                                                                                               | `test/ui/a11y.test.tsx`, `test/ui/a11yNames.test.ts`. Auditoría: "unnamed" y "titleOnly" en 0. axe.                                                                            |
| 4.1.3 Mensajes de estado                         | AA    | Un anunciador central dice los cambios sin mover el foco (sección 6).                                                                                      | `test/announce.test.ts`.                                                                                                                                                       |

Lo de este cuadro está comprobado por máquinas. **Ninguna persona con lector de pantalla lo ha probado todavía**: ver la sección 8.

## 2. Herramientas que abren la app

Todas están en `scripts/` y necesitan la app compilada.

### `ui-audit.mjs`

Recorre las pantallas principales y cuenta defectos que se pueden medir: texto cortado, botones sin nombre, imágenes rotas, menús fuera de la ventana, contraste bajo, texto de menos de 10,5 px ("tiny") y objetivos de menos de 24 px ("small"). Guarda una captura por pantalla.

```
node scripts/ui-audit.mjs <carpeta> [tema...] [opciones]
```

| Opción             | Qué hace                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `--font-scale 200` | Pone el **Tamaño del texto** antes de recorrer.                                           |
| `--size 1280x800`  | Cambia el tamaño de la ventana.                                                           |
| `--text-spacing`   | Fuerza el espaciado de WCAG 1.4.12.                                                       |
| `--large-targets`  | Enciende **Objetivos grandes**: todo debe medir 32 px.                                    |
| `--min-contrast 7` | Contraste que debe alcanzar el texto (4,5 por defecto).                                   |
| `--forced-colors`  | Imita un tema de contraste de Windows y cuenta los controles que no se ven ("invisible"). |
| `--axe`            | Pasa también axe-core en cada pantalla y escribe `axe.json`.                              |
| `--freeze`         | Capturas repetibles: sin movimiento, sin cursor y con reloj fijo.                         |

Siempre falla con "small" o, en los temas de alto contraste, con "unframed". Con `--font-scale`, `--size` o `--text-spacing` también falla con "clipped", "outside" u "overlap".

### `a11y-axe.mjs` (nuevo)

Corre `ui-audit.mjs --axe` en los temas Oscuro y Claro. axe-core revisa **cada pantalla de la auditoría** con las reglas `wcag2a`, `wcag2aa`, `wcag21aa` y `wcag22aa`. Copia el resultado a `docs/rediseno/base/axe.json` (el archivo aparece después de la primera corrida) y falla si hay una violación "serious" o "critical".

```
node scripts/a11y-axe.mjs [carpeta] [tema...]
```

Corre en cada CI de Windows: paso "Accessibility with axe (Windows)" de `.github/workflows/ci.yml` (en la raíz).

### `keyboard-walk.mjs` (nuevo)

Usa la app **solo con teclado**. Hace seis recorridos: abrir un archivo desde la paleta, escribir y guardar, mandar un mensaje al chat, cambiar el tema en Ajustes, preparar un archivo en Git, y abrir y cerrar tres diálogos. En cada paso exige que el elemento enfocado se vea, tenga anillo de foco y nada lo tape. Al final da la vuelta entera con Tab: el foco nunca puede caer en `<body>` ni quedar atrapado.

```
cd apps/desktop && node scripts/keyboard-walk.mjs
```

### `visual-regression.mjs` (nuevo)

Toma las pantallas de la auditoría (con `--freeze`) en cuatro temas (`dark`, `light`, `hc-dark`, `hc-light`) a 1440×900 y las compara píxel a píxel con las de `docs/rediseno/capturas/`. Esa carpeta todavía no existe: la crea la primera corrida con `--update`. Falla si una pantalla cambia en más del 0,5 % de sus píxeles. Así un cambio de CSS no rompe el contraste o el foco sin que nadie lo vea.

```
node scripts/visual-regression.mjs            # comparar
node scripts/visual-regression.mjs --update   # guardar nuevas referencias
```

## 3. El panel de Accesibilidad

**Ajustes → Accesibilidad** (`src/renderer/components/settings/AccessibilitySection.tsx`, textos en `components/settings/a11yStrings.ts`). Cada cambio se aplica al momento y se guarda. Las preferencias están en `src/shared/api.ts` (`Prefs` y `DEFAULT_PREFS`); `src/renderer/a11yPrefs.ts` las escribe en `<html>` y `src/renderer/a11ySettings.ts` tiene la lógica del panel.

| Grupo              | Opción                               | Valores (por defecto en negrita)                                                       | Preferencia                      | Qué cambia en `<html>`            |
| ------------------ | ------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------- |
| Ver                | **Tamaño del texto**                 | 80 % … **100 %** … 200 %, de 10 en 10                                                  | `fontScale`                      | `--font-scale`                    |
| Ver                | **Tamaño de toda la interfaz**       | Lleva a **Apariencia** (zoom de toda la ventana)                                       | `uiZoom`                         | —                                 |
| Ver                | **Alto contraste**                   | **Seguir al sistema**, Tema oscuro de alto contraste, Tema claro de alto contraste, No | `followSystemContrast` y el tema | `data-contrast="high"`            |
| Ver                | **Visión del color**                 | **Ninguno**, Protanopía, Deuteranopía, Tritanopía                                      | `colorVision`                    | `data-cv`                         |
| Ver                | **Anillo de foco grueso**            | **No**, Sí                                                                             | `focusRing`                      | `data-focus="thick"`              |
| Ver                | **Objetivos grandes**                | **No**, Sí (32 px en vez de 24 px)                                                     | `largeTargets`                   | `data-targets="large"`            |
| Movimiento         | **Reducir animaciones**              | **Seguir al sistema**, Siempre, Nunca                                                  | `reduceMotion`                   | `data-motion="reduce"` o `"full"` |
| Teclado            | **Atajos de una sola tecla**         | **Sí**, No                                                                             | `singleKeyShortcuts`             | —                                 |
| Teclado            | **Atajos de teclado**                | Lleva a **Ajustes → Atajos**                                                           | —                                | —                                 |
| Teclado            | **Teclas para moverse**              | Lista F6 / Shift+F6, Alt+↑ / Alt+↓, Alt+End y Alt+A                                    | —                                | —                                 |
| Lector de pantalla | **Anuncios al lector de pantalla**   | Ninguno, **Breves**, Completos                                                         | `announce`                       | —                                 |
| Lector de pantalla | **Probar anuncio**                   | Manda un aviso de prueba                                                               | —                                | —                                 |
| Video              | **Subtítulos activados al exportar** | **No**, Sí                                                                             | `captionsDefault`                | —                                 |
| —                  | **Restablecer accesibilidad**        | Vuelve las 9 opciones a sus valores por defecto. El tema no cambia.                    | `A11Y_KEYS`                      | —                                 |

Con **Alto contraste → Seguir al sistema**, si Windows o macOS piden contraste alto, Zinarix pinta `hc-dark` o `hc-light` sin cambiar el tema guardado (`contrastTheme` en `src/renderer/a11yPrefs.ts`).

La paleta de comandos tiene además (`src/renderer/a11yCommands.ts`): "Accesibilidad…", "Aumentar tamaño del texto", "Reducir tamaño del texto", "Alternar alto contraste" y "Alternar reducir animaciones". Cada uno anuncia el resultado.

## 4. Tabla de teclas

En macOS, Ctrl es ⌘. Cualquier atajo se cambia en **Ajustes → Atajos**. La lista completa, con los cambios del usuario, está en **Ayuda → Atajos de teclado** (`src/renderer/components/ShortcutsDialog.tsx`).

### 4.1 Toda la ventana

Los marcados con "menú" son aceleradores del menú de la app (`src/main/main.ts`): funcionan desde cualquier sitio, también dentro del editor. El resto vive en `src/renderer/commands.ts`.

| Teclas                     | Qué hace                                                                    | Dónde                                                    |
| -------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------- |
| Ctrl+Shift+P               | Paleta de comandos                                                          | menú                                                     |
| Ctrl+P                     | Apertura rápida de archivos                                                 | menú                                                     |
| Ctrl+Shift+O               | Ir a un símbolo                                                             | commands.ts                                              |
| Ctrl+O                     | Abrir carpeta                                                               | menú                                                     |
| Ctrl+N                     | Nuevo archivo                                                               | menú                                                     |
| Ctrl+Shift+N               | Nueva ventana                                                               | menú                                                     |
| Ctrl+S                     | Guardar                                                                     | menú                                                     |
| Ctrl+Alt+S                 | Guardar todo                                                                | menú                                                     |
| Ctrl+W                     | Cerrar pestaña                                                              | menú                                                     |
| Ctrl+Shift+W               | Cerrar ventana                                                              | menú                                                     |
| Ctrl+,                     | Ajustes                                                                     | menú                                                     |
| Ctrl+Alt+B                 | Dividir el editor a la derecha                                              | commands.ts                                              |
| Ctrl+Shift+E               | Abrir o cerrar el explorador                                                | menú                                                     |
| Ctrl+Shift+G               | Abrir o cerrar Git                                                          | menú                                                     |
| Ctrl+Shift+F               | Buscar en archivos                                                          | menú                                                     |
| Ctrl+Shift+D               | Panel de depuración                                                         | commands.ts                                              |
| Ctrl+Shift+M               | Problemas                                                                   | commands.ts                                              |
| F8                         | Problema siguiente                                                          | commands.ts                                              |
| Ctrl+\` (también Ctrl+J)   | Mostrar u ocultar la terminal                                               | menú                                                     |
| Ctrl+Shift+L               | Enviar la terminal al chat                                                  | menú                                                     |
| Ctrl+Alt+I                 | Mostrar u ocultar el chat                                                   | menú                                                     |
| Ctrl+Alt+N                 | Nuevo chat (en paralelo)                                                    | menú                                                     |
| Ctrl+Alt+D                 | Ver dos chats a la par                                                      | menú                                                     |
| Ctrl+Shift+A               | Agentes                                                                     | menú                                                     |
| Ctrl+K                     | Editar la selección con IA                                                  | menú                                                     |
| Ctrl+Alt+Space             | Dictar un comentario                                                        | menú                                                     |
| Ctrl+L                     | Preguntar sobre la selección                                                | menú                                                     |
| Ctrl+Alt+M                 | Elegir modelo                                                               | menú                                                     |
| Ctrl+Shift+V               | Zinarix Video Studio                                                        | menú                                                     |
| Ctrl+= (o Ctrl++)          | Agrandar todo                                                               | menú                                                     |
| Ctrl+-                     | Achicar todo                                                                | menú                                                     |
| Ctrl+0                     | Tamaño real                                                                 | menú                                                     |
| F6 / Shift+F6              | Zona siguiente / anterior                                                   | commands.ts                                              |
| F5                         | Empezar o continuar la depuración                                           | commands.ts                                              |
| Shift+F5                   | Detener la depuración                                                       | commands.ts                                              |
| Ctrl+Shift+F5              | Reiniciar la depuración                                                     | commands.ts                                              |
| F6 (con depuración activa) | Pausar                                                                      | commands.ts                                              |
| F9                         | Poner o quitar punto de interrupción                                        | commands.ts                                              |
| F10 / F11 / Shift+F11      | Paso por encima / dentro / fuera (en pausa)                                 | commands.ts                                              |
| Ctrl+Alt+Shift+D           | Panel de desarrollador (solo con el modo desarrollador)                     | commands.ts                                              |
| Ctrl+Alt+R                 | Detener la grabación de pantalla (mientras graba, desde cualquier programa) | `src/main/main.ts` (`REC_STOP_KEY`)                      |
| Ctrl+Alt+Esc               | Detener "Controlar la compu" (desde cualquier programa)                     | `src/main/computer/computerMode.ts` (`STOP_ACCELERATOR`) |

Además, el menú **Editar** trae Deshacer, Rehacer, Cortar, Copiar, Pegar y Seleccionar todo con sus teclas de siempre, y **Ver** trae Pantalla completa.

### 4.2 Teclas para moverse

Están en el panel de Accesibilidad. Las cuatro últimas son de la zona del chat (`src/renderer/localShortcuts.ts`).

| Teclas           | Qué hace                                      |
| ---------------- | --------------------------------------------- |
| F6 / Shift+F6    | Pasar a la zona siguiente o a la anterior     |
| Tab (al empezar) | Enlaces "Saltar al editor" y "Saltar al chat" |
| Alt+↑ / Alt+↓    | Mensaje anterior o siguiente del chat         |
| Alt+End          | Volver a la caja de mensaje                   |
| Alt+A            | Ir a la aprobación que espera el agente       |

### 4.3 Caja de mensaje del chat

`src/renderer/localShortcuts.ts` y la lista "Caja de mensaje" de `components/ShortcutsDialog.tsx`.

| Teclas      | Qué hace                                   |
| ----------- | ------------------------------------------ |
| Enter       | Enviar                                     |
| Shift+Enter | Salto de línea                             |
| Ctrl+Enter  | Enviar en paralelo                         |
| Shift+Tab   | Cambiar de modo (ver la nota)              |
| Esc         | Detener la respuesta o cerrar sugerencias  |
| ↑ / ↓       | Recorrer sugerencias o mensajes anteriores |

Nota: si llegaste a la caja con Tab o F6 y no escribiste nada, Shift+Tab sale de la caja como en el resto de la app (`components/chat/passThrough.ts`). Después de un clic o de escribir, cambia de modo.

### 4.4 Explorador

| Teclas    | Qué hace               |
| --------- | ---------------------- |
| ↑ / ↓     | Moverse entre archivos |
| ← / →     | Abrir o cerrar carpeta |
| Enter     | Abrir                  |
| F2        | Renombrar              |
| Delete    | Borrar                 |
| Shift+F10 | Menú contextual        |

### 4.5 Video Studio

Las letras sueltas solo funcionan con **Atajos de una sola tecla** encendido y el foco dentro del estudio (`singleKeyAllowed` en `src/renderer/localShortcuts.ts`).

| Teclas               | Qué hace                             |
| -------------------- | ------------------------------------ |
| Space                | Reproducir o pausar                  |
| ← / →                | Un cuadro (con Shift, diez)          |
| Home / End           | Ir al principio o al final           |
| J K L                | Atrás, parar, adelante               |
| S (o Ctrl+B)         | Dividir en el cursor                 |
| I / O                | Marcar entrada y salida              |
| M                    | Añadir marcador                      |
| + / -                | Acercar o alejar                     |
| Delete (o Backspace) | Borrar lo elegido                    |
| Ctrl+Z               | Deshacer                             |
| Ctrl+E               | Exportar                             |
| ?                    | Ver todas las teclas de Video Studio |

Con un clip de la línea de tiempo enfocado (`CLIP_KEYS` en `src/renderer/localShortcuts.ts`):

| Teclas                    | Qué hace                                       |
| ------------------------- | ---------------------------------------------- |
| ← / →                     | Clip anterior o siguiente de la pista          |
| ↑ / ↓                     | Pista de arriba o de abajo                     |
| Enter o Space             | Elegir el clip                                 |
| Alt+← / Alt+→             | Mover un cuadro antes o después                |
| Alt+Shift+← / Alt+Shift+→ | Mover un segundo antes o después               |
| Alt+↑ / Alt+↓             | Pasar el clip a la pista de arriba o abajo     |
| [ / ]                     | Recortar el inicio o el final hasta el cabezal |

## 5. Patrones de teclado por tipo de control

| Control                   | Teclas                                                                                                                                                                                           | Dónde está                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Zonas de la ventana       | F6 y Shift+F6 recorren barra de actividad, panel lateral, editor, panel inferior, chat y barra de estado. Vuelven a donde estaba el foco. La barra de título queda fuera: Alt llega a sus menús. | `REGION_ORDER` y `focusRegion` en `src/renderer/layout/regions.ts`.                            |
| Pestañas                  | ←/→ entre pestañas, Home/End a la primera o la última, Enter o Space la activa, Delete o Ctrl+W la cierra y el foco pasa a la vecina.                                                            | `tabKeyDown` en `src/renderer/a11y.ts`; `Tabs` en `ui/Tabs.tsx` (Radix).                       |
| Grupo de opciones (radio) | Una sola parada de Tab, que entra en la opción marcada. Las flechas mueven y eligen.                                                                                                             | `useRovingGroup('radio')` en `src/renderer/a11y.ts`; `SegmentedControl` (`role="radiogroup"`). |
| Barra de herramientas     | Una sola parada de Tab, que entra en el último botón usado. ←/→/Home/End se mueven. Un campo dentro guarda sus flechas.                                                                          | `useRovingGroup('toolbar')` en `src/renderer/a11y.ts`.                                         |
| Árbol                     | ↑/↓ fila de arriba o de abajo, Home/End primera o última, → abre o baja al primer hijo, ← cierra o sube al padre.                                                                                | `treeMove`, `treeKeyDown` y `useRovingGroup('tree')` en `src/renderer/a11y.ts`.                |
| Lista (listbox)           | Una sola parada de Tab. ↑/↓ entre filas, Home/End a los extremos. Tab pasa a las acciones de la fila y después sale.                                                                             | `List` y `ListRow` en `ui/ListRow.tsx`.                                                        |
| Menú                      | Flechas, Enter, Esc, escribir la primera letra para saltar, → abre un submenú. Al cerrar, el foco vuelve al botón.                                                                               | `Menu` en `ui/Menu.tsx` (Radix).                                                               |
| Menú contextual           | Se abre con clic derecho, Shift+F10 o la tecla de menú. Esc cierra y el foco vuelve.                                                                                                             | `ContextMenu` en `ui/ContextMenu.tsx`.                                                         |
| Deslizador                | **Tamaño del texto** es un `<input type="range">` nativo con `aria-valuetext` ("120 %"). Los puntos que se arrastran (curvas, rampas, visor) usan ←/→ ±1, ↑/↓ ±1, Re Pág/Av Pág ±10 y Shift ×10. | `components/settings/AccessibilitySection.tsx`; `arrowStep` en `src/renderer/a11y.ts`.         |
| Modal                     | El foco entra al primer control. Tab y Shift+Tab se quedan dentro. Esc cierra. Al cerrar, el foco vuelve a quien lo abrió. Con varios modales, solo responde el de arriba.                       | `Modal` en `ui/Modal.tsx`; `returnFocus` en `ui/focusReturn.ts`.                               |
| Popover                   | El foco entra a su primer control (o al que diga `initialFocus`). Esc cierra.                                                                                                                    | `Popover` en `ui/Popover.tsx`.                                                                 |
| Fila que se pulsa         | Una fila con botones propios que no puede ser `<button>`: Enter o Space la pulsan. Otras teclas, como F2, se pueden añadir.                                                                      | `pressable` en `src/renderer/a11y.ts`.                                                         |
| Video Studio              | Cubre toda la ventana: lo de detrás queda inerte, así Tab y Shift+Tab no salen del estudio.                                                                                                      | `coverBehind` en `src/renderer/coverBehind.ts`.                                                |

`test/ui/rovingKeys.test.tsx` comprueba que ningún grupo de este tipo quede sin flechas.

## 6. El anunciador para lectores de pantalla

Todo lo que la app quiere decir al lector **sin mover el foco** pasa por `announce()` (`src/renderer/announce.ts`).

- Hay dos regiones ocultas, montadas una vez en `App.tsx`: `[data-announce="polite"]` (`role="status"`) y `[data-announce="assertive"]` (`role="alert"`).
- La opción **Anuncios al lector de pantalla** (`prefs.announce`) decide cuánto se dice:
  - **Ninguno**: solo lo urgente.
  - **Breves**: avisos cortos.
  - **Completos**: también el texto de las respuestas.
- Lo urgente (`urgent: true`) interrumpe y se dice siempre.
- Como mucho un aviso no urgente cada 500 ms (`ANNOUNCE_GAP_MS`). Si llegan varios juntos, gana el último.
- El mismo texto dos veces se lee dos veces.

```ts
import { announce } from './announce';
announce('Archivo guardado.');
announce('El agente espera tu aprobación.', { urgent: true });
announce(textoDeLaRespuesta, { level: 'full' });
```

Lo comprueba `test/announce.test.ts`. El botón **Probar anuncio** del panel de Accesibilidad sirve para oírlo en tu lector.

## 7. Arreglado en la 0.7.0

Estas cosas fallaban en la guía de `docs/rediseno/PRUEBAS-LECTORES.md` y ya no:

- **Shift+Tab en la caja del chat ya sale de la caja** cuando el foco llegó con Tab o F6 y no se escribió nada (`src/renderer/components/chat/passThrough.ts`, prueba `test/ui/chatPassThrough.test.ts`).
- **Shift+Tab ya no sale de Video Studio:** lo que queda detrás es inerte (`src/renderer/coverBehind.ts`, prueba `test/ui/videoCoverBehind.test.tsx`).
- **Un tooltip ya no se abre cuando un diálogo devuelve el foco** (`src/renderer/ui/focusReturn.ts`, prueba `test/ui/focusReturn.test.tsx`). Por eso el selector de modelos ya no parece seguir abierto después de elegir.
- **Las opciones del selector de modelos y las filas de Git tienen nombres cortos.** Las cifras van como descripción (`src/renderer/components/ModelPicker.tsx` y `src/renderer/components/GitPanel.tsx`).
- **"Cambios, 2" tiene pausa** entre la palabra y el número (`src/renderer/components/GitPanel.tsx`).
- **El editor se llama "Editor de código: <ruta>"** en vez de "Editor content" (`editorAriaLabel` en `src/renderer/readerTexts.ts`).
- **Todas las tablas de datos tienen `<caption>` y `scope`**, sin excepciones (`test/ui/tablesCharts.test.tsx`).

## 8. Limitaciones conocidas

1. **La barra de "Controlar la compu" no recibe el foco.** Mientras la IA usa el ratón y el teclado, Zinarix se minimiza y una barra con el paso, **Pausar**, **Ver chat** y **Detener** queda encima. Esa ventana se crea con `focusable: false` (`src/main/computer/computerMode.ts`) para no robarle el teclado al programa que la IA está usando, así que no se alcanza con Tab. Para detener: **Ctrl+Alt+Esc** desde cualquier programa, o mover el ratón a la esquina de arriba a la izquierda.
2. **Nada se probó con VoiceOver.** No hay Mac disponible.
3. **Ninguna persona ha oído todavía los recorridos.** Las 36 casillas de `docs/rediseno/PRUEBAS-LECTORES.md` (12 recorridos × NVDA, Narrador y VoiceOver) siguen vacías. Lo de la sección 1 lo comprueban máquinas, no oídos.
4. **El editor (Monaco) necesita que el lector esté encendido antes de abrir Zinarix.** Monaco detecta al lector al arrancar. Si lo enciendes con Zinarix abierto, las flechas pueden no leer las líneas: cierra y abre Zinarix.
5. **El primer Tab de la app va a la burbuja de ayuda.** El segundo y el tercero son "Saltar al editor" y "Saltar al chat". Para moverse es mejor F6. (Diferencia 1 de `PRUEBAS-LECTORES.md`.)
6. **En la caja del chat, Shift+Tab sigue cambiando de modo** después de un clic o de escribir algo. Para salir: Tab, F6 o Alt+End. El atajo se puede cambiar en **Ajustes → Atajos** ("Chat: cambiar de modo").
7. **Los avisos pueden terminar con "Cerrar"**, el nombre del botón × del aviso (`closeLabel` en `src/renderer/ui/Toast.tsx`). Algunos lectores lo leen junto con el aviso.
8. **Ctrl+O, Ctrl+, , Ctrl+Shift+P, Ctrl+Shift+E y Ctrl+Shift+G son del menú de la app.** Funcionan desde cualquier sitio, también con el foco en el editor (`src/main/main.ts`).
9. **Ctrl+Shift+E y Ctrl+Shift+G abren y cierran.** Si el panel ya estaba abierto, la primera pulsación lo cierra (`view.explorer` y `view.git` en `src/renderer/commands.ts`).
10. **Durante una depuración, F6 pausa el programa en vez de cambiar de zona.** Shift+F6 sigue funcionando (`onRegionKey` en `src/renderer/commands.ts`).
