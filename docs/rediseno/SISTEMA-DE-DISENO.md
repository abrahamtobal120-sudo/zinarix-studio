# Sistema de diseño de Zinarix Studio

Esta guía explica con qué piezas se dibuja la interfaz de Zinarix: los tokens (los valores con nombre), los componentes de `ui/`, los tres estados de un panel, el movimiento, las capas de CSS y cómo se añade un tema.

Todo sale del código. Las rutas son relativas a `apps/desktop/` salvo que digan otra cosa.

## La regla de oro

**Ningún valor suelto.** Un color, un tamaño de letra, una sombra, una duración o un `z-index` alto siempre salen de un token de `src/renderer/ui/tokens.css`. Si falta uno, se añade ahí.

Las pruebas lo vigilan (`test/uiTokens.test.ts`). Ver [Lo que comprueban las pruebas](#lo-que-comprueban-las-pruebas).

## 1. Tokens

Todos viven en `src/renderer/ui/tokens.css`, dentro de `@layer tokens`. Los colores de los dos temas base (Oscuro y Claro) son los primeros bloques del archivo. Los demás temas cambian esos colores desde `src/renderer/themes.ts`.

### 1.1 Colores del tema

Son las variables que cambian con cada tema. Un tema propio **debe** poner todas las de `REQUIRED_VARS` (`src/renderer/themes.ts`).

| Token                                     | Para qué sirve                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `--bg`                                    | Fondo principal (editor, chat).                                                     |
| `--bg-2`, `--bg-3`, `--bg-4`              | Superficies más elevadas: paneles, tarjetas, campos.                                |
| `--activity`                              | Barra de actividad (la columna de iconos).                                          |
| `--border`                                | Bordes. Llega a 3:1 sobre `--bg`.                                                   |
| `--fg`                                    | Texto normal.                                                                       |
| `--fg-dim`                                | Texto secundario. Llega a 4,5:1 sobre todas las superficies.                        |
| `--fg-strong`                             | Títulos y texto que debe resaltar.                                                  |
| `--accent`, `--accent-hover`              | Relleno de acento (botón principal) y su estado al pasar el ratón.                  |
| `--accent-fg`                             | Texto sobre `--accent`.                                                             |
| `--accent-text`                           | El acento usado **como texto** (enlaces). No uses `--accent` para texto.            |
| `--focus`                                 | Color del anillo de foco.                                                           |
| `--sel`, `--hover`                        | Fila elegida y fila bajo el ratón.                                                  |
| `--status`, `--status-fg`                 | Barra de estado y su texto.                                                         |
| `--danger`, `--ok`, `--warn`, `--info`    | Colores de estado como texto: error, correcto, aviso, informativo.                  |
| `--code-bg`                               | Fondo de los bloques de código del chat.                                            |
| `--brand`, `--brand-1`, `--brand-2`       | Colores de marca.                                                                   |
| `--brand-grad`                            | Degradado de marca.                                                                 |
| `--scrim`, `--scrim-soft`                 | Velo detrás de un modal y velo sobre una zona de soltar.                            |
| `--diff-add`, `--diff-del`                | Tinte de líneas añadidas y quitadas.                                                |
| `--syn-comment` … `--syn-regexp`          | Colores del código en el chat (el editor usa los suyos de Monaco).                  |
| `--term-black` … `--term-bright-white`    | Los 16 colores ANSI de la terminal. Los lee `src/renderer/components/Terminal.tsx`. |
| `--term-selection`, `--term-scrollbar`, … | Selección y barra de desplazamiento de la terminal.                                 |
| `--cv-pd-*`, `--cv-t-*`                   | Colores de los modos de visión del color (`styles/25-color-vision.css`).            |
| `--wa`, `--wa-fg`                         | Verde de WhatsApp y su texto.                                                       |

Los colores principales de cada tema (de `src/renderer/ui/tokens.css` para Oscuro y Claro, y de `CUSTOM_THEMES` en `src/renderer/themes.ts` para el resto):

| Tema (id)                           | `--bg`    | `--fg`    | `--accent` | `--focus` | `--danger` | `--ok`    | `--warn`  |
| ----------------------------------- | --------- | --------- | ---------- | --------- | ---------- | --------- | --------- |
| Oscuro (`dark`)                     | `#1e1e1e` | `#d4d4d4` | `#2f6fdb`  | `#5b9bff` | `#f48284`  | `#83d6a0` | `#e0b341` |
| Claro (`light`)                     | `#ffffff` | `#262626` | `#1f5fd0`  | `#1f5fd0` | `#bc2b2b`  | `#2a712d` | `#796000` |
| Medianoche (`midnight`)             | `#0d1117` | `#c9d1d9` | `#238636`  | `#58a6ff` | `#fa7e78`  | `#3fb950` | `#d29922` |
| Drácula (`dracula`)                 | `#282a36` | `#f8f8f2` | `#bd93f9`  | `#bd93f9` | `#ff9b9b`  | `#50fa7b` | `#f1fa8c` |
| Monokai (`monokai`)                 | `#272822` | `#f8f8f2` | `#a6e22e`  | `#e6db74` | `#ff96ba`  | `#a6e22e` | `#e6db74` |
| Nord (`nord`)                       | `#2e3440` | `#d8dee9` | `#4b6c94`  | `#88c0d0` | `#efaaaf`  | `#abc496` | `#ebcb8b` |
| Solarized claro (`solarized-light`) | `#fdf6e3` | `#475b62` | `#1f6fa8`  | `#1e6fa8` | `#b4221e`  | `#4e6400` | `#795800` |
| GitHub claro (`github-light`)       | `#ffffff` | `#24292f` | `#1f883d`  | `#0969da` | `#cc212d`  | `#197934` | `#8f5f00` |
| Alto contraste oscuro (`hc-dark`)   | `#000000` | `#ffffff` | `#ffd400`  | `#00e5ff` | `#ffa3a3`  | `#6dff9c` | `#ffb86b` |
| Alto contraste claro (`hc-light`)   | `#ffffff` | `#000000` | `#0000c8`  | `#b5007f` | `#8f0000`  | `#004d14` | `#5c3600` |

### 1.2 Colores derivados y fijos

| Token                                                       | Para qué sirve                                                                |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `--gray-1` … `--gray-12`                                    | Escala de 12 grises, mezclada en OKLCH desde `--bg` y `--fg-strong`.          |
| `--accent-1` … `--accent-12`                                | Escala de 12 pasos del acento.                                                |
| `--sev-critical`, `--sev-high`, `--sev-medium`, `--sev-low` | Gravedad de un hallazgo en el centro de seguridad.                            |
| `--white`, `--black`                                        | Blanco y negro fijos.                                                         |
| `--on-color`                                                | Texto sobre un relleno saturado (insignias, avatares). Negro en `hc-dark`.    |
| `--paper`                                                   | Superficie blanca tipo papel (cuerpo de correos, marcos de diseño).           |
| `--success-solid`, `--danger-solid`, `--warn-solid`         | Rellenos sólidos con texto encima que pasa AA. `--on-warn-solid` es su texto. |
| `--star`, `--teal`, `--teal-2`                              | Favoritos y plan de IA.                                                       |
| `--dbg-breakpoint`, `--dbg-current`, …                      | Depurador (margen de Monaco).                                                 |
| `--vs-*`                                                    | Línea de tiempo de Video Studio (clips, cabezal, onda).                       |
| `--ring`, `--sel-soft`                                      | Halo de foco suave y selección suave.                                         |

### 1.3 Tamaños de letra

Son 8 tamaños para la interfaz y 2 de exhibición. Todos se multiplican por `--font-scale` (la opción **Tamaño del texto** de Accesibilidad dividida entre 100).

| Token            | Valor base | Uso                                     |
| ---------------- | ---------- | --------------------------------------- |
| `--text-2xs`     | 10 px      | Insignias y contadores.                 |
| `--text-xs`      | 11 px      | Etiquetas secundarias, barra de estado. |
| `--text-sm`      | 12 px      | Listas, campos, casi todos los paneles. |
| `--text-base`    | 13 px      | Texto normal.                           |
| `--text-md`      | 14 px      | Énfasis, títulos pequeños.              |
| `--text-lg`      | 16 px      | Títulos de panel.                       |
| `--text-xl`      | 20 px      | Títulos de diálogo.                     |
| `--text-2xl`     | 24 px      | Títulos de página.                      |
| `--text-display` | 32 px      | Números grandes.                        |
| `--text-hero`    | 40 px      | Iconos de estado vacío.                 |

Otros: `--leading-tight` (1,25), `--leading-normal` (1,45), `--font-ui` (Segoe UI Variable y familia del sistema) y `--font-mono` (Cascadia Code, SF Mono, Consolas…).

### 1.4 Espacios

Base de 4 px.

| Token         | Valor |
| ------------- | ----- |
| `--space-0-5` | 2 px  |
| `--space-1`   | 4 px  |
| `--space-1-5` | 6 px  |
| `--space-2`   | 8 px  |
| `--space-3`   | 12 px |
| `--space-4`   | 16 px |
| `--space-6`   | 24 px |
| `--space-8`   | 32 px |

### 1.5 Alturas, foco y objetivos

| Token            | Valor                                    | Nota                                                       |
| ---------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `--control-h`    | `max(--target-min, 28px × --font-scale)` | Alto de un control.                                        |
| `--control-h-sm` | `max(--target-min, 24px × --font-scale)` | Control pequeño.                                           |
| `--row-h`        | `max(--target-min, 26px × --font-scale)` | Fila de lista.                                             |
| `--target-min`   | 24 px                                    | 32 px con **Objetivos grandes** (`styles/26-targets.css`). |
| `--focus-width`  | 2 px                                     | 3 px con **Anillo de foco grueso** (`styles/02-app.css`).  |
| `--safe-top`     | `var(--titlebar-h)`                      | Borde superior que respeta todo lo que flota.              |

### 1.6 Radios

| Token           | Valor  |
| --------------- | ------ |
| `--radius-xs`   | 2 px   |
| `--radius-md`   | 3 px   |
| `--radius-lg`   | 4 px   |
| `--radius-full` | 9999px |

### 1.7 Elevación (sombras)

Las sombras toman su color de `--shadow-color` (más suave en Claro y transparente en alto contraste).

| Token           | Valor                            |
| --------------- | -------------------------------- |
| `--elevation-0` | sin sombra                       |
| `--elevation-1` | `0 1px 2px var(--shadow-color)`  |
| `--elevation-2` | `0 2px 8px var(--shadow-color)`  |
| `--elevation-3` | `0 4px 12px var(--shadow-color)` |
| `--elevation-4` | `0 6px 18px var(--shadow-color)` |

### 1.8 Movimiento

| Token               | Valor                              | Uso                                                              |
| ------------------- | ---------------------------------- | ---------------------------------------------------------------- |
| `--motion-micro`    | 80 ms                              | Pasar el ratón, pulsar, foco.                                    |
| `--motion-short`    | 140 ms                             | Menús, tooltips, avisos, pestañas.                               |
| `--motion-medium`   | 220 ms                             | Modales, paneles, cambiar de chat.                               |
| `--motion-long`     | 360 ms                             | Estudios a pantalla completa, desbloqueo del modo desarrollador. |
| `--ease-standard`   | `cubic-bezier(0.2, 0, 0, 1)`       | Cambios en el sitio.                                             |
| `--ease-enter`      | `cubic-bezier(0, 0, 0, 1)`         | Lo que aparece.                                                  |
| `--ease-exit`       | `cubic-bezier(0.3, 0, 1, 1)`       | Lo que se va (70 % de la duración de entrada).                   |
| `--ease-spring`     | `cubic-bezier(0.34, 1.4, 0.64, 1)` | Éxito, soltar, desbloquear.                                      |
| `--motion-distance` | 8 px                               | Cuánto viaja un elemento al entrar.                              |
| `--press-scale`     | 0,97                               | Controles pulsados.                                              |

`--duration-instant`, `--duration-fast`, `--duration-normal` y `--duration-slow` son nombres viejos de los cuatro primeros. Siguen funcionando.

### 1.9 Capas (`z-index`)

Dentro de un componente se puede usar de 1 a 10. Más arriba, siempre un nombre:

| Token                | Valor | Qué va ahí                               |
| -------------------- | ----- | ---------------------------------------- |
| `--z-dropdown`       | 20    | Menús pegados a un control.              |
| `--z-popover`        | 30    | Listas de sugerencias.                   |
| `--z-banner`         | 40    | Avisos de toda la app.                   |
| `--z-helper`         | 45    | Burbuja de ayuda.                        |
| `--z-overlay`        | 50    | Fondo de un modal.                       |
| `--z-toast`          | 60    | Avisos emergentes.                       |
| `--z-confirm`        | 70    | Confirmaciones, encima de otros modales. |
| `--z-studio`         | 80    | Video Studio a pantalla completa.        |
| `--z-studio-confirm` | 95    | Confirmaciones con Video Studio abierto. |
| `--z-studio-toast`   | 96    | Avisos con Video Studio abierto.         |
| `--z-menu`           | 100   | Menús contextuales.                      |
| `--z-drop`           | 200   | Capa de arrastrar y soltar.              |
| `--z-tooltip`        | 2000  | Tooltips.                                |

Video Studio tiene su propio grupo (`--z-vs-top`, `--z-vs-dialog`, `--z-vs-menu`, `--z-vs-playhead`…), porque `.vs-root` es su propio contexto de apilado.

### 1.10 Otros

- `--term-min-contrast`: contraste que xterm mantiene entre los colores de un programa y el fondo. 4,5 normal, 7 en alto contraste.
- `--id-fill-keep`: cuánto color del proveedor queda detrás de unas iniciales blancas. 100 % normal, 70 % en `hc-dark`.
- Clase `.tabular` (capa `utilities`): números que cambian en el sitio mantienen su ancho.

### 1.11 Tokens viejos

`--radius`, `--radius-sm`, `--shadow` y `--elev` siguen definidos para no romper nada, pero están marcados para borrar en F8.5.1. **No los uses:** la prueba "no legacy --radius, --radius-sm, --shadow or --elev in use" de `test/uiTokens.test.ts` falla si aparecen en un `var()`.

## 2. Componentes de `ui/`

Se importan todos desde `src/renderer/ui/index.ts`. Sus estilos están en la capa `components` y usan solo tokens. Menu, Dialog, Tooltip, Tabs, Popover y ContextMenu se apoyan en Radix Primitives.

Para verlos todos juntos, abre la galería: paleta de comandos → comando `dev.gallery` (está con la app sin empaquetar o con el modo desarrollador; `src/renderer/commands.ts`). La galería es `src/renderer/ui/Gallery.tsx` y los ejemplos de abajo salen de ahí.

### Botones

**`Button`** (`ui/Button.tsx`): cualquier acción con texto. Variantes `primary`, `secondary`, `ghost` y `danger`; tamaños `sm` y `md`. Con `loading` muestra que trabaja, con `pressed` funciona como interruptor.

```tsx
<Button variant="primary" onClick={save}>Guardar</Button>
<Button size="sm" start={<Icon name="plus" size={14} />}>Añadir</Button>
<Button loading>Cargando…</Button>
```

**`IconButton`** (`ui/Button.tsx`): un botón solo con icono. `label` es **obligatorio**: es su nombre para el lector y su tooltip.

```tsx
<IconButton icon={<Icon name="search" size={14} />} label="Buscar" shortcut="Ctrl+F" />
```

### Campos

**`Field`** + **`Input`** / **`Textarea`** (`ui/Input.tsx`): un campo con etiqueta, ayuda y error. `Field` une la etiqueta y los mensajes con el control.

```tsx
<Field label="Nombre" hint="Como se verá en la lista">
  <Input placeholder="Mi proyecto" />
</Field>
<Field label="Nombre" error="No puede estar vacío">
  <Input defaultValue="" />
</Field>
```

**`Select`** (`ui/Select.tsx`): el `<select>` nativo con el aspecto de los demás campos. Úsalo con más de 5 opciones.

```tsx
<Select
  value={v}
  onChange={(e) => setV(e.target.value)}
  options={[{ value: 'a', label: 'Opción A' }]}
/>
```

**`Checkbox`** (`ui/Checkbox.tsx`): marcar algo que se aplica al guardar o una opción de una lista.

**`Switch`** (`ui/Switch.tsx`): algo que se enciende o apaga **al momento**. Es un checkbox nativo con `role="switch"`.

```tsx
<Checkbox label="Incluir atajos" checked={on} onCheckedChange={setOn} />
<Switch label="Objetivos grandes" checked={on} onCheckedChange={setOn} />
```

**`SegmentedControl`** (`ui/SegmentedControl.tsx`): elegir una entre 2 y 5 opciones, todas a la vista. Es un `role="radiogroup"`. Con más opciones, usa `Select`.

```tsx
<SegmentedControl
  label="Vista"
  value={v}
  onValueChange={setV}
  options={[
    { value: 'list', label: 'Lista' },
    { value: 'grid', label: 'Cuadrícula' },
  ]}
/>
```

### Navegación

**`Tabs`** (`ui/Tabs.tsx`): pestañas con contenido. El botón de cerrar va al lado de la pestaña, nunca dentro del `role="tab"`.

```tsx
<Tabs
  label="Archivos"
  value={tab}
  onValueChange={setTab}
  closeLabel="Cerrar"
  items={[{ value: 'a', label: 'a.ts', closable: true, content: <p>…</p> }]}
/>
```

**`List`** + **`ListRow`** (`ui/ListRow.tsx`): listas de filas. `role="listbox"` (por defecto) cuando se elige una fila; `role="list"` cuando cada fila hace algo. La lista es una sola parada de Tab.

```tsx
<List aria-label="Archivos">
  <ListRow
    title="README.md"
    subtitle="raíz"
    selected={picked}
    onPress={open}
    actions={
      <IconButton size="sm" variant="ghost" icon={<Icon name="x" size={12} />} label="Quitar" />
    }
  />
</List>
```

### Capas flotantes

**`Tooltip`** y **`TooltipProvider`** (`ui/Tooltip.tsx`): un texto corto al pasar el ratón o al llegar con el teclado. `TooltipProvider` se monta una vez cerca de la raíz. Nunca pongas en un tooltip algo que haga falta para usar el control.

```tsx
<Tooltip content="Editar con IA" shortcut="Ctrl+K">
  <Button>Editar</Button>
</Tooltip>
```

**`Menu`** (`ui/Menu.tsx`): menú desplegable desde un botón. Filas normales, de marcar, de radio, separadores y submenús.

**`ContextMenu`** (`ui/ContextMenu.tsx`): los mismos `items`, con clic derecho, Shift+F10 o la tecla de menú.

```tsx
<Menu label="Más" items={items} trigger={<Button>Más</Button>} />
<ContextMenu label="Acciones" items={items}><div tabIndex={0}>…</div></ContextMenu>
```

**`Popover`** (`ui/Popover.tsx`): una ventanita pegada a un control, con contenido propio (un formulario corto, un detalle). `label` es su nombre para el lector.

```tsx
<Popover
  open={open}
  onOpenChange={setOpen}
  label="Servidor de lenguaje"
  trigger={<Button>Estado</Button>}
>
  …
</Popover>
```

**`Modal`** y **`modalOpen`** (`ui/Modal.tsx`): **el** modal de la app. Usa este para cualquier diálogo nuevo. Atrapa el foco, Esc cierra, el foco vuelve al cerrar. `role="alertdialog"` para una pregunta que interrumpe. `layer="studio"` dentro de Video Studio. `modalOpen()` dice si hay uno abierto.

```tsx
<Modal
  title="Exportar"
  description="Elige el formato"
  onClose={close}
  footer={<Button onClick={close}>Cerrar</Button>}
>
  …
</Modal>
```

**`Dialog`**, **`DialogClose`** y **`DialogDescription`** (`ui/Dialog.tsx`): diálogo sobre Radix con el mismo marcado que el viejo `ModalShell`. Sirve para migrar diálogos viejos con un cambio de nombre. Para algo nuevo, prefiere `Modal`.

### Avisos

**`pushToast`**, **`ToastViewport`**, **`dismissToast`**, **`clearToasts`**, **`useToasts`** y **`MAX_TOASTS`** (`ui/Toast.tsx`): avisos que no interrumpen. Tipos `info`, `ok` y `error`. Duran 4 s, 6 s con una acción, y los de error se quedan hasta cerrarlos. Se ven como máximo 3 (`MAX_TOASTS`).

```tsx
pushToast('Guardado', { kind: 'ok' });
pushToast('No se pudo guardar', { kind: 'error' });
```

**`CopyButton`**, **`SuccessCheck`**, **`useFlash`**, **`announceFeedback`** y **`FLASH_MS`** (`ui/Feedback.tsx`): la respuesta corta a una acción (copiado, hecho). `announceFeedback` lo dice también al lector.

```tsx
<CopyButton text={code} showLabel />
```

### Indicadores

**`Badge`** (`ui/Badge.tsx`): una etiqueta corta de estado. Tonos `neutral`, `info`, `ok`, `warn`, `danger` y `accent`. Ponle un icono: el estado no debe depender solo del color.

**`Kbd`** (`ui/Kbd.tsx`): un atajo dibujado tecla por tecla. En macOS muestra ⌘ ⇧ ⌥ y el lector oye los nombres.

**`Spinner`** (`ui/Spinner.tsx`): algo trabaja y no se sabe cuánto falta. Tamaños `sm`, `md` y `lg`.

**`ProgressBar`** (`ui/ProgressBar.tsx`): progreso con valor (`value` de 0 a 1) o sin valor (`value={null}`).

**`Skeleton`** (`ui/Skeleton.tsx`): la forma del contenido mientras carga. Variantes `text`, `row`, `card` y `avatar`.

```tsx
<Badge tone="ok" icon={<Icon name="check" size={12} />}>Listo</Badge>
<Kbd keys="Ctrl+Shift+P" />
<ProgressBar value={0.6} label="Exportando" />
<Skeleton lines={2} />
```

### Paneles

**`Panel`** (`ui/Panel.tsx`): un panel lateral o inferior: región con nombre, cabecera, barra opcional y cuerpo con desplazamiento.

**`PanelState`** (`ui/PanelState.tsx`): los tres estados de un panel sin contenido. Ver la sección 3.

**`EmptyState`** (`ui/EmptyState.tsx`): icono, título, una línea y una acción, centrados. `PanelState kind="empty"` lo usa por dentro.

```tsx
<Panel title="Problemas" actions={<IconButton … />}>…</Panel>
```

### Utilidad

**`portalContainer`** (`ui/portal.ts`): el contenedor común (`#ui-portal`) donde se montan menús, popovers y modales.

## 3. Los tres estados: cargando, vacío y error

Todo panel que carga datos pasa por estos estados. Se dibujan siempre con `PanelState` (`src/renderer/ui/PanelState.tsx`).

| Estado   | Cómo se ve                                                                           | Para el lector                          |
| -------- | ------------------------------------------------------------------------------------ | --------------------------------------- |
| Cargando | Filas de esqueleto (`Skeleton`), 3 por defecto.                                      | `role="status"` y el texto "Cargando…". |
| Vacío    | Icono, frase, ayuda y una acción.                                                    | Texto normal.                           |
| Error    | Triángulo con exclamación, mensaje, botón "Reintentar" y el detalle técnico plegado. | `role="alert"`.                         |

La receta:

```tsx
if (loading) return <PanelState kind="loading" />;
if (error)
  return (
    <PanelState
      kind="error"
      message="No se pudo leer la lista de contenedores."
      detail={String(error)}
      onRetry={reload}
    />
  );
if (items.length === 0)
  return (
    <PanelState
      kind="empty"
      icon={<Icon name="star" />}
      title="Aún no hay favoritos"
      hint="Pulsa la estrella de un archivo."
      action={<Button size="sm">Ver archivos</Button>}
    />
  );
return <List aria-label="Favoritos">…</List>;
```

Reglas:

1. **Un fallo nunca se dibuja como vacío.** Si algo falló, es `kind="error"`.
2. El mensaje dice qué falló con palabras simples. El error técnico va en `detail`.
3. Si el usuario puede hacer algo más (instalar una herramienta, por ejemplo), va en `action`, después de "Reintentar".
4. El icono de error es un dibujo propio, así el estado no depende solo del color.

## 4. Movimiento

### 4.1 Reglas

1. **Solo se anima `transform` y `opacity`.** Nada de `width`, `height`, `top`, `left`, `margin`, `padding`… Lo vigilan las pruebas "nothing animates layout (F5.5.1)" y "ui/motion.css (F5.1.1)" de `test/uiTokens.test.ts`.
2. **Toda duración sale de un token** (`var(--motion-*)` o `var(--duration-*)`). La prueba "every transition and animation takes its duration from var(--motion-\*)…" compara con una lista base en `test/fixtures/uiTokensBaseline.json`, que solo puede bajar.
3. Lo que aparece usa `--ease-enter`; lo que se va, `--ease-exit` y el 70 % del tiempo.
4. Con movimiento reducido no hay viajes ni rebotes. Queda, como mucho, un fundido corto.

### 4.2 Movimiento reducido y `data-motion`

- La opción **Reducir animaciones** de Accesibilidad tiene tres valores: Seguir al sistema, Siempre, Nunca (`reduceMotion` en `src/shared/api.ts`).
- `src/renderer/a11yPrefs.ts` (función `htmlAttrs`) escribe en `<html>` el atributo `data-motion="reduce"` o `data-motion="full"`.
- Antes de que lleguen las preferencias, `src/renderer/main.tsx` pone `data-motion` según el sistema, para que la primera pintura no anime de más.
- Las hojas de estilo **solo leen `data-motion`**, nunca `prefers-reduced-motion` directamente.
- `src/renderer/styles/20-a11y.css` corta casi todas las animaciones con `data-motion='reduce'`. Se libran los indicadores de carga (`.m-spin`, `.ui-spinner`, `.ui-progress-fill`) y lo que ya tiene su fundido corto.

### 4.3 Clases de `ui/motion.css`

`src/renderer/ui/motion.css` tiene 13 animaciones (`m-fade-in`, `m-fade-out`, `m-rise-in`, `m-drop-in`, `m-slide-in-left`, `m-slide-in-right`, `m-scale-in`, `m-scale-out`, `m-pop`, `m-shake`, `m-spin`, `m-pulse`, `m-shimmer`) y 5 clases listas: `.m-enter`, `.m-exit`, `.m-rise`, `.m-pop` y `.m-shake`. Cada clase trae su versión reducida (solo fundido).

### 4.4 Movimiento desde TypeScript

`src/renderer/motion.ts` lee los mismos tokens:

| Función                                  | Qué hace                                                                                           |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `motionMs('short')`                      | La duración de un token, en milisegundos.                                                          |
| `motionEase('enter')`                    | La curva de un token.                                                                              |
| `motionDistance()`                       | `--motion-distance` en píxeles.                                                                    |
| `reducedMotion()` / `useReducedMotion()` | Si `<html>` tiene `data-motion="reduce"` (el hook se actualiza al cambiar).                        |
| `animate(el, frames, opts)`              | `el.animate` con tokens. Con movimiento reducido, solo un fundido de `--motion-micro`.             |
| `usePresence(open, exitMs)`              | Mantiene montado un elemento mientras sale.                                                        |
| `measure` / `playFlip` / `flip`          | Animación FLIP (mover algo de su sitio viejo al nuevo con `transform`).                            |
| `withViewTransition(update)`             | View Transition si hay soporte, sin movimiento reducido y con el flag `viewTransitions` encendido. |

```ts
import { animate } from '../motion';
await animate(
  box,
  [
    { opacity: 0, transform: 'translateY(8px)' },
    { opacity: 1, transform: 'none' },
  ],
  {
    duration: 'medium',
    easing: 'enter',
  },
);
```

## 5. Capas de CSS (cascade layers)

El orden se declara una sola vez, en la primera línea útil de `src/renderer/ui/tokens.css`:

```css
@layer reset, tokens, base, components, features, utilities;
```

Una capa posterior gana a una anterior, sea cual sea la especificidad. Así una utilidad siempre gana a un componente.

| Capa         | Qué va ahí                                                     | Ejemplo                                       |
| ------------ | -------------------------------------------------------------- | --------------------------------------------- |
| `reset`      | El reinicio del navegador.                                     | `styles/00-reset.css`                         |
| `tokens`     | Las variables.                                                 | `ui/tokens.css`                               |
| `base`       | Elementos sueltos (`button`, `a`…) y el anillo de foco global. | `styles/01-base.css`, `styles/02-app.css`     |
| `components` | Los componentes de `ui/`.                                      | `ui/ui.css`, `ui/fields.css`, `ui/motion.css` |
| `features`   | Las pantallas de la app.                                       | `styles/06-chat.css`, `layout/layout.css`     |
| `utilities`  | Clases de una sola cosa.                                       | `.tabular` en `ui/tokens.css`                 |

Fuera de toda capa solo está `src/renderer/styles/overrides.css`: los retoques a Monaco y xterm, cuyo CSS no tiene capa.

Las reglas genéricas de elementos se escriben con `:where(:not([data-ui]))`, para no pisar a los componentes de `ui/` (por ejemplo `button:where(:not([data-ui]))` en `styles/02-app.css`).

### Lo que comprueban las pruebas

`test/uiTokens.test.ts` falla si:

| Prueba                                                                  | Qué no se permite                                                |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| no hex colors outside tokens.css and the theme blocks                   | Un color `#rrggbb` fuera de `ui/tokens.css`.                     |
| no rgb()/rgba() outside tokens.css and styles/overrides.css             | Un `rgb()` suelto.                                               |
| font sizes in px come from the type scale                               | `font-size: 13px`. Usa `var(--text-base)`.                       |
| z-index above 10 uses a named layer                                     | `z-index: 50`. Usa `var(--z-overlay)`.                           |
| every --text-\*, --z-\*, --space-\* and --elevation-\* used is defined  | Un token que no existe.                                          |
| the type scale stays small                                              | Más de 8 tamaños de interfaz y 2 de exhibición.                  |
| every size of the type scale follows --font-scale                       | Un tamaño que no crece con el texto.                             |
| the layer order is declared once, first thing in tokens.css             | Otro `@layer a, b, c;`.                                          |
| every renderer CSS file is inside a known layer                         | Un archivo CSS sin capa (salvo `styles/overrides.css`).          |
| overrides.css only touches what Monaco and xterm draw                   | Otros selectores en `overrides.css`.                             |
| no file in styles/ is longer than 1,200 lines                           | Archivos gigantes.                                               |
| no legacy --radius, --radius-sm, --shadow or --elev in use              | Los tokens viejos.                                               |
| every transition and animation takes its duration from var(--motion-\*) | Duraciones en `ms` o `s` sueltas (más allá de la lista base).    |
| nothing animates layout                                                 | Transiciones o `@keyframes` de propiedades de tamaño o posición. |

Además, `pnpm lint` (stylelint, regla `color-no-hex`) rechaza un color hex fuera de `ui/tokens.css`, según el comentario de cabecera de ese archivo.

## 6. Cómo añadir un tema

1. **El id.** Añádelo a `THEME_IDS` en `src/shared/api.ts`. De ahí sale el tipo `ThemeId`, y el proceso principal solo acepta ids de esa lista (`ai:setTheme` en `src/main/main.ts`).
2. **Los colores.** Añade una entrada a `CUSTOM_THEMES` en `src/renderer/themes.ts` con:
   - `label` (y `labelKey` si el nombre se traduce),
   - `dark: true` o `false` (decide si se apoya en el bloque Oscuro o Claro de `tokens.css`),
   - `vars` con **todas** las variables de `REQUIRED_VARS` (TypeScript no compila si falta una),
   - opcionales: `--on-color`, `--danger-solid`, `--accent-text`, `--shadow-color`… si el tema lo necesita.
3. **El editor (Monaco).** En la misma entrada: `editor` (colores de Monaco como `editor.background`), `rules` (colores de tokens de sintaxis) y, si hace falta, `monacoBase` (`vs`, `vs-dark`, `hc-black` o `hc-light`). `defineMonacoThemes()` registra el tema como `zs-<id>`.
4. **La terminal (xterm).** Los colores ANSI salen de los tokens `--term-*` de `ui/tokens.css`, que `components/Terminal.tsx` lee al pintar. Un tema hereda los del bloque Oscuro o Claro; si los tuyos no se leen bien sobre tu `--bg`, pon tus `--term-*` en `vars`.
5. **La barra de "Controlar la compu".** `BAR_LOOKS` en `src/main/computer/computerMode.ts` es un `Record<ThemeId, …>`: añade los colores de tu tema (TypeScript lo pide). Si es claro, añádelo también a `LIGHT_THEMES` en ese archivo.
6. **Importar desde otro editor (opcional).** `src/shared/importEditors.ts` traduce nombres de temas de VS Code a los nuestros.
7. **Comprueba el contraste.**
   - `test/themes.test.ts`: todas las variables requeridas, texto a 4,5:1 sobre todas las superficies (`--bg` … `--bg-4`, `--sel`, `--hover`), borde y foco a 3:1 sobre `--bg`, modos de visión del color, y 7:1 en los temas de alto contraste. Ojo: la prueba "covers the 10 themes" cuenta los temas; súbela a 11.
   - `scripts/ui-audit.mjs <carpeta> <tu-id>`: recorre las pantallas reales con tu tema y cuenta el texto bajo el contraste mínimo ("contrast"). Con `--min-contrast 7` exige 7:1. En `hc-dark` y `hc-light` también exige que cada control tenga línea ("unframed").
   - `scripts/visual-regression.mjs --themes <tu-id> --update` crea sus capturas de referencia.

`applyThemeColors(id)` (`src/renderer/themes.ts`) pinta el tema: pone `data-theme="dark|light"` en `<html>`, `data-contrast="high"` en los dos de alto contraste, escribe las `vars` en el estilo de `<html>` y cambia el tema de Monaco.
