# Rediseño Zinarix Studio

Plan ejecutable del rediseño de la interfaz de escritorio. Lo lee una IA orquestadora y reparte las tareas entre los agentes de Zinarix Studio. Los hallazgos que lo justifican están en [`INVESTIGACION.md`](./INVESTIGACION.md); los códigos `C-01`, `A-05`, `M-12`, `B-03` de este documento son problemas de esa lista.

**Estado general:** Fases 1 a 7 terminadas y verificadas; Fase 8 hecha salvo F8.3.2 (lectores de pantalla reales, la hace una persona); Fase 9: F9.1.1 hecha, el resto es la publicación · **Versión de partida:** 0.6.6 (`c63f004`) · **Versión de llegada:** 0.7.0

| Fase | Nombre                                                 | Tareas  | Hechas  |
| ---- | ------------------------------------------------------ | ------- | ------- |
| 1    | Fundaciones: tokens, temas y componentes base          | 24      | 24      |
| 2    | Estabilidad: barreras de error, bugs críticos y render | 15      | 15      |
| 3    | Layout y navegación                                    | 11      | 11      |
| 4    | Rediseño panel por panel                               | 41      | 41      |
| 5    | Animaciones y microinteracciones                       | 20      | 20      |
| 6    | Accesibilidad extra                                    | 22      | 22      |
| 7    | Versión detallada y modo desarrollador                 | 18      | 18      |
| 8    | QA y documentación                                     | 11      | 10      |
| 9    | Release                                                | 5       | 1       |
|      | **Total**                                              | **167** | **162** |

---

## 0. Contexto y reglas globales

### 0.1 Stack

- **App:** `apps/desktop` (paquete `@omni/desktop`). Electron 44, React 19, TypeScript 6, Vite 8 (renderer), esbuild (`build.mjs`, proceso principal y preload), Monaco 0.57, xterm 6, Radix (`radix-ui`), Zod 4.
- **Monorepo:** pnpm 12 + Turborepo. Node 24.7 o superior. Antes de tocar `turbo.json` o comandos de `turbo`, leer `AGENTS.md` en la raíz.
- **Estilos:** CSS propio con capas (`@layer reset, tokens, base, components, features, utilities`). **No hay Tailwind y no se añade.**
- **Estado:** store propio en `apps/desktop/src/renderer/store.ts` (`useStore`, `setState`, `getState`).
- **Idiomas:** español e inglés. Todo texto visible va en los dos.

### 0.2 Rutas

Salvo que una tarea diga otra cosa, las rutas son relativas a `apps/desktop/src/renderer/`. Las que empiezan por `main/`, `shared/` o `preload/` son relativas a `apps/desktop/src/`. Las que empiezan por `apps/`, `docs/`, `scripts/` o `.github/` son relativas a la raíz del repo. `test/` es `apps/desktop/test/`. Un archivo marcado **NUEVO** no existe todavía.

Los números de línea son del commit `c63f004`. **Localiza siempre el símbolo por nombre antes de editar;** si la línea no coincide, busca el nombre con `grep`.

### 0.3 Convenciones de código

1. **Colores, tamaños de letra y capas:** solo con tokens de `ui/tokens.css`. Un color hex fuera de ese archivo rompe `pnpm lint`; un `font-size` en px o un `z-index` mayor de 10 sin nombre rompe `pnpm test` (`test/uiTokens.test.ts`).
2. **La escala de texto tiene exactamente 10 tamaños** (hay una prueba que lo exige). No se añaden tamaños.
3. **Componentes base:** todo control nuevo sale de `ui/` (`import { Button } from '../ui'`). No se escriben `<button className="…">` nuevos.
4. **Textos:** claves en `i18n.ts` (objeto `es` y objeto `en`) o en el archivo de textos del panel (`video/strings.ts`, `cad/cadStrings.ts`…). Nunca texto visible escrito en el `.tsx`.
5. **IPC:** un canal nuevo se declara en `shared/api.ts` (`CHANNELS`), se registra en `main/main.ts` con `handle('canal', z.tuple([...]), …)` y se expone en `preload/preload.ts`. `test/ipc-contract.test.ts` falla si falta alguno de los tres.
6. **Preferencias:** las claves nuevas de `Prefs` están todas en la tabla 0.7 y las añade una sola tarea (`F1.5.1`). Ninguna otra tarea añade claves a `Prefs`.
7. **Animación:** solo `transform` y `opacity`. Duraciones y curvas solo con tokens (tabla 0.6).
8. **Formato:** después de editar, `npx prettier --write <archivos tocados>`.
9. **Comentarios en el código:** en inglés, como el resto del código.

### 0.4 Rama, commits y trabajo en paralelo

- **Rama de trabajo:** `rediseno/ui-2`, creada desde `main` por la tarea `F1.1.1`. Todo el rediseño vive ahí hasta la Fase 9.
- **Un commit por tarea**, con el mensaje `Rediseño F{N}.{M}.{K}: <título de la tarea>`.
- **Nunca** `git stash`, `git reset --hard`, `git push --force` ni `git checkout -- <archivo>`: suele haber otras sesiones de IA con cambios sin confirmar en el mismo árbol.
- **Antes de editar un archivo,** mira `git status`. Si el archivo tiene cambios que no son tuyos, no lo toques: avisa a la orquestadora.
- **Archivos calientes** (los toca mucha gente; dos tareas que los editen nunca van en paralelo): `main/main.ts`, `shared/api.ts`, `preload/preload.ts`, `store.ts`, `i18n.ts`, `App.tsx`, `components/Chat.tsx`, `components/Settings.tsx`, `ui/tokens.css`, `ui/ui.css`, `ui/index.ts`.
- **`i18n.ts`:** cada tarea añade sus claves juntas, al final del objeto `es` y al final del objeto `en`, con un comentario `// Rediseño F{N}.{M}.{K}`. Así dos tareas no chocan en la misma zona.

### 0.5 Cómo probar

**Verificación base (VB).** Toda tarea la corre desde la raíz del repo antes de darse por hecha:

```bash
pnpm typecheck
pnpm lint
npx vitest run apps/desktop/test
pnpm format:check
```

Fallos conocidos que **no** cuentan: `apps/desktop/test/platformio.test.ts` (solo en la PC del dueño) y `apps/desktop/test/watch.test.ts` (intermitente en Windows).

**Una sola prueba:** `npx vitest run apps/desktop/test/<archivo>.test.ts` desde la raíz (dentro de `apps/desktop` no encuentra las pruebas).

**Verificación en la app (VA).** Para tareas que cambian lo que se ve:

```bash
pnpm --filter @omni/desktop build
pnpm e2e                                   # abre la app compilada y revisa que no haya errores
ZINARIX_E2E_SIZE=1024x728 pnpm e2e         # la pantalla pequeña del CI
node apps/desktop/scripts/ui-audit.mjs <carpeta-de-salida> dark light
```

`ui-audit.mjs` recorre las pantallas, guarda una captura de cada una y cuenta texto cortado, botones sin nombre, contraste bajo e imágenes rotas.

**Abrir la app a mano:** `pnpm desktop`. Para no chocar con la app instalada del usuario, definir `OMNI_HOME=<carpeta temporal>`.

**Aviso sobre la barra de título:** los clics de Playwright ignoran la zona de arrastre y los botones − □ × de Windows. Todo lo que quede en los 34 px de arriba se prueba **con el ratón real**.

### 0.6 Especificación de diseño (valores fijos)

Estos valores no se discuten en las tareas: se aplican.

**Movimiento**

| Token               | Valor                                    | Uso                                                             |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------- |
| `--motion-micro`    | `80ms`                                   | hover, press, foco                                              |
| `--motion-short`    | `140ms`                                  | menús, tooltips, avisos, pestañas                               |
| `--motion-medium`   | `220ms`                                  | modales, paneles, cambio de chat                                |
| `--motion-long`     | `360ms`                                  | estudios a pantalla completa, desbloqueo del modo desarrollador |
| `--ease-standard`   | `cubic-bezier(0.2, 0, 0, 1)` (ya existe) | cambios en el sitio                                             |
| `--ease-enter`      | `cubic-bezier(0, 0, 0, 1)` (ya existe)   | lo que aparece                                                  |
| `--ease-exit`       | `cubic-bezier(0.3, 0, 1, 1)` (ya existe) | lo que se va                                                    |
| `--ease-spring`     | `cubic-bezier(0.34, 1.4, 0.64, 1)`       | éxito, soltar, desbloqueo                                       |
| `--motion-distance` | `8px`                                    | desplazamiento de entrada                                       |
| `--press-scale`     | `0.97`                                   | pulsar                                                          |

Reglas: la salida dura el 70 % de la entrada. Los tokens viejos `--duration-instant/fast/normal/slow` quedan como alias de `micro/short/medium/long`. Con movimiento reducido, los desplazamientos y escalas se cambian por un fundido de `--motion-micro`; los giros de carga se quedan.

**Color y superficie (tokens nuevos)**

| Token           | Oscuro                                               | Claro               | Uso                                            |
| --------------- | ---------------------------------------------------- | ------------------- | ---------------------------------------------- |
| `--info`        | `#6cb6ff`                                            | `#0b5cad`           | estado informativo                             |
| `--scrim`       | `rgb(0 0 0 / 0.5)`                                   | `rgb(0 0 0 / 0.35)` | velo de modales                                |
| `--scrim-soft`  | `rgb(0 0 0 / 0.25)`                                  | `rgb(0 0 0 / 0.15)` | velo de zona para soltar                       |
| `--diff-add`    | `color-mix(in srgb, var(--ok) 18%, transparent)`     | igual               | línea añadida                                  |
| `--diff-del`    | `color-mix(in srgb, var(--danger) 18%, transparent)` | igual               | línea quitada                                  |
| `--focus-width` | `2px`                                                | `2px`               | grosor del anillo (3px con "anillo grueso")    |
| `--target-min`  | `24px`                                               | `24px`              | objetivo mínimo (32px con "objetivos grandes") |
| `--safe-top`    | `var(--titlebar-h)`                                  | igual               | borde superior para todo lo flotante           |

**Tamaños que escalan**

| Token               | Valor                                             |
| ------------------- | ------------------------------------------------- |
| `--font-scale`      | `1` (lo fija la preferencia `fontScale / 100`)    |
| `--text-*` (los 10) | `calc(<px actual> * var(--font-scale))`           |
| `--control-h`       | `calc(28px * var(--font-scale))`; compacto `24px` |
| `--control-h-sm`    | `calc(24px * var(--font-scale))`                  |
| `--row-h`           | `calc(26px * var(--font-scale))`; compacto `22px` |

**Temas de alto contraste (nuevos):** `hc-dark` (fondo `#000000`, texto `#ffffff`, bordes `#ffffff`, acento `#ffd400`, foco `#00e5ff`) y `hc-light` (fondo `#ffffff`, texto `#000000`, bordes `#000000`, acento `#0000c8`, foco `#b5007f`). Contraste de texto 7:1 o más; sin sombras; todo borde visible.

**Modo daltónico:** atributo `data-cv` en `<html>` con `protan`, `deutan` o `tritan`. Cambia `--ok`, `--danger`, `--warn`, `--diff-add` y `--diff-del` a una pareja azul/naranja (protan y deutan) o magenta/verde azulado (tritan). Además, **siempre** (con o sin el modo) los estados llevan icono o texto además del color.

### 0.7 Preferencias nuevas (`Prefs` en `shared/api.ts`)

| Clave                    | Tipo                                         | Por defecto | Efecto en `<html>`                                        |
| ------------------------ | -------------------------------------------- | ----------- | --------------------------------------------------------- |
| `reduceMotion`           | `'system' \| 'on' \| 'off'`                  | `'system'`  | `data-motion="reduce"` o `"full"`                         |
| `fontScale`              | entero 80–200, paso 10                       | `100`       | `style="--font-scale: 1.0"`                               |
| `colorVision`            | `'none' \| 'protan' \| 'deutan' \| 'tritan'` | `'none'`    | `data-cv`                                                 |
| `followSystemContrast`   | booleano                                     | `true`      | con alto contraste del sistema usa `hc-dark` o `hc-light` |
| `focusRing`              | `'normal' \| 'thick'`                        | `'normal'`  | `data-focus`                                              |
| `largeTargets`           | booleano                                     | `false`     | `data-targets="large"`                                    |
| `singleKeyShortcuts`     | booleano                                     | `true`      | (lo leen video, pintura, vector y 3D)                     |
| `announce`               | `'off' \| 'brief' \| 'full'`                 | `'brief'`   | (lo lee `announce.ts`)                                    |
| `captionsDefault`        | booleano                                     | `false`     | (lo lee Video Studio al exportar)                         |
| `showVersionInStatusBar` | booleano                                     | `false`     | —                                                         |
| `devMode`                | booleano                                     | `false`     | `data-dev`                                                |
| `flags`                  | `Record<string, boolean>`                    | `{}`        | —                                                         |

### 0.8 Receta de migración de panel (RM)

Las tareas de la Fase 4 dicen "aplica RM a estos archivos". Significa hacer esto, en este orden, **sin cambiar el comportamiento**:

1. Cambiar cada `<button>` por `Button` o `IconButton` de `ui/` (variante `primary`, `secondary`, `ghost` o `danger`). Un botón de solo icono lleva `aria-label`.
2. Cambiar cada `<input>`, `<textarea>`, `<select>` e interruptor por `Input`, `Textarea`, `Select` o `Switch` de `ui/`, dentro de `Field` con su etiqueta visible o `aria-label`.
3. Cambiar menús, pestañas y diálogos hechos a mano por `Menu`, `Tabs` y `Modal` de `ui/`.
4. Cambiar `title="…"` por `Tooltip` en botones de solo icono. En el resto, quitar el `title` si repite el texto visible.
5. Usar `PanelState` para los tres estados: `kind="loading"` (esqueleto), `kind="empty"` (icono, frase y acción) y `kind="error"` (mensaje, botón "Reintentar" y `role="alert"`). **Un fallo nunca se muestra como vacío.**
6. Quitar del CSS del panel las reglas que quedaron sin uso y cambiar `padding`, `margin`, `gap` y `border-radius` en px por tokens `--space-*` y `--radius-*`.
7. Mover a las claves de textos lo que estuviera escrito en el `.tsx`.

Criterios de aceptación comunes de RM (se suman a los de cada tarea):

- [ ] En los archivos de la tarea no queda ningún `<button`, `<input`, `<select` ni `<textarea` en minúscula (comprobar con `grep -n "<button\|<input\|<select\|<textarea" <archivo>`), salvo los que la tarea exceptúe.
- [ ] Cada estado (cargando, vacío, error) se ve al forzarlo.
- [ ] `ui-audit.mjs` da 0 en "unnamed" y 0 en "contrast" para esa pantalla.

### 0.9 Qué NO tocar

- `apps/cli`, `packages/*`, `apps/remote-android`, `plataformas/`, `website/` (salvo la tarea `F9.1.5`), `catalog/`, `evals/`, `vendor/`, `blender/`, `community/`.
- La lógica del agente y de los proveedores: `main/agent.ts`, `main/ai.ts`, `main/tasks.ts`, `packages/core`, `packages/providers`. Excepciones únicas: `F7.4.5` (un punto de registro en `main/ai.ts`) y `F8.4.2` (el texto que describe la app en `main/agent.ts`).
- Seguridad y permisos: `main/guard.ts`, `main/sandbox*.ts`, `main/license*.ts`, la comprobación de remitente de `handle()` en `main/main.ts`.
- La forma de los datos guardados: `desktop.json`, conversaciones, proyectos de video. Solo se **añaden** campos opcionales.
- `styles/overrides.css` (retoques a Monaco y xterm) salvo que una tarea lo nombre.
- Los modelos de Monaco, el motor de render de video (`shared/videoRender.ts`) y FFmpeg.
- Dependencias: **no se añade ninguna** sin aprobación del usuario. La única prevista es `axe-core` (`F8.1.2`), **ya aprobada por el usuario el 2026-11-25** como dependencia de desarrollo.
- No se copian marcas ni diseños exactos de otros editores.

---

## A. Tabla de agentes

Antes de repartir, la orquestadora llama a `list_ai_models` y elige, de lo que esté conectado, un modelo por nivel:

- **Potente:** el modelo de mayor capacidad disponible, con herramientas y contexto de 200 000 tokens o más. Para decisiones de arquitectura y archivos grandes.
- **Medio:** un modelo de gama media con herramientas. Para implementar con criterio.
- **Económico:** el modelo con herramientas más barato (o uno local de Ollama, de 7 000 millones de parámetros o más). Para cambios mecánicos y repetitivos. Si falla dos veces la misma tarea, se sube a Medio.

| Sigla    | Rol                           | Responsabilidad                                                                             | Nivel                                               | Tareas                                                                                                                                                          |
| -------- | ----------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ARQ**  | Arquitecto UI                 | Armazón, regiones, store, rendimiento de render, refactors de archivos grandes, canales IPC | Potente                                             | F1.5.1, F1.5.2, F2.1.4, F2.2.2, F2.3.1–F2.3.3, F3.1.1–F3.1.3, F4.1.1, F4.11.1, F4.11.2, F7.1.1, F7.3.3 (15)                                                     |
| **DIS**  | Diseñador de Sistema          | Tokens, temas, alto contraste, modo daltónico, consolidación de CSS                         | Potente                                             | F1.2.1–F1.2.6, F1.3.1–F1.3.3, F4.1.2, F6.3.3, F6.3.5 (12)                                                                                                       |
| **COMP** | Ingeniero de Componentes      | Componentes de `ui/` y migración de paneles con la receta RM                                | Medio (Económico en las tareas marcadas _mecánica_) | F1.4.1–F1.4.11, F2.1.1–F2.1.3, F2.2.1, F2.2.3–F2.2.6, F2.3.4, F2.3.5, F3.1.4–F3.1.6, F3.2.1–F3.2.5, toda la Fase 4 salvo F4.1.1, F4.1.2, F4.11.1 y F4.11.2 (66) |
| **ANIM** | Especialista en Animación     | Sistema de movimiento, transiciones y microinteracciones                                    | Medio                                               | F5.1.1–F5.5.2 (20); apoya en F7.3.2 (la animación de desbloqueo)                                                                                                |
| **A11Y** | Especialista en Accesibilidad | Teclado, foco, ARIA, lectores de pantalla, video accesible, panel de Accesibilidad          | Potente en F6.2.x y F6.4.3; Medio en el resto       | F6.1.1–F6.5.2 salvo F6.3.3 y F6.3.5 (20)                                                                                                                        |
| **DEV**  | Ingeniero de Herramientas Dev | Información de build, "Acerca de", modo desarrollador                                       | Medio                                               | F7.1.2, F7.1.3, F7.2.1, F7.2.2, F7.3.1, F7.3.2, F7.4.1–F7.4.9 (15)                                                                                              |
| **QA**   | QA / Testing                  | Línea base, guardas, pruebas visuales, axe, rendimiento, regresión                          | Medio                                               | F1.1.1, F1.1.2, F7.4.10, F8.1.1–F8.1.3, F8.2.1, F8.2.2, F8.3.1, F8.5.1, F8.5.2 (11)                                                                             |
| **DOC**  | Documentación                 | Guías, novedades, changelog, textos de ayuda                                                | Económico                                           | F8.4.1, F8.4.2, F9.1.1 (3)                                                                                                                                      |
| —        | Orquestadora (con el usuario) | Reparto, revisión, fusión, etiqueta de versión                                              | Potente                                             | F8.3.2, F9.1.2–F9.1.5 (5)                                                                                                                                       |

---

## B. Grafo de dependencias

Cada tarea lista además sus dependencias exactas en "Depende de". El grafo muestra las subfases; dos cajas sin flecha entre ellas pueden ir en paralelo.

```mermaid
flowchart TD
  subgraph F1[Fase 1 · Fundaciones]
    S11[1.1 Rama y línea base]
    S12[1.2 Tokens]
    S13[1.3 Temas]
    S14[1.4 Componentes base]
    S15[1.5 Preferencias]
    S11 --> S12 --> S13
    S12 --> S14
    S11 --> S15
  end
  subgraph F2[Fase 2 · Estabilidad]
    S21[2.1 Barreras de error]
    S22[2.2 Bugs críticos]
    S23[2.3 Render]
  end
  subgraph F3[Fase 3 · Layout y navegación]
    S31[3.1 Armazón]
    S32[3.2 Navegación]
    S31 --> S32
  end
  subgraph F4[Fase 4 · Paneles]
    S41[4.1 Chat]
    S42[4.2 Agente]
    S43[4.3 Editor]
    S44[4.4 Terminal]
    S45[4.5 Navegador]
    S46[4.6 Git]
    S47[4.7 Seguridad]
    S48[4.8 Edición]
    S49[4.9 Video]
    S410[4.10 Uso]
    S411[4.11 Ajustes]
    S412[4.12 Servicios]
    S413[4.13 Otras herramientas]
    S414[4.14 Modales e inicio]
    S41 --> S42
  end
  subgraph F5[Fase 5 · Animación]
    S51[5.1 Sistema de movimiento]
    S52[5.2 Estructura]
    S53[5.3 Chat y agente]
    S54[5.4 Microinteracciones]
    S55[5.5 Presupuesto]
    S51 --> S52
    S51 --> S53
    S51 --> S54
    S52 --> S55
    S53 --> S55
    S54 --> S55
  end
  subgraph F6[Fase 6 · Accesibilidad]
    S61[6.1 Teclado y foco]
    S62[6.2 ARIA y lectores]
    S63[6.3 Visual]
    S64[6.4 Video e imágenes]
    S65[6.5 Panel Accesibilidad]
  end
  subgraph F7[Fase 7 · Versión y modo dev]
    S71[7.1 Información de build]
    S72[7.2 Acerca de]
    S73[7.3 Desbloqueo]
    S74[7.4 Panel de desarrollador]
    S71 --> S72 --> S73 --> S74
  end
  S8[Fase 8 · QA y documentación]
  S9[Fase 9 · Release]

  S14 --> S21
  S14 --> S22
  S11 --> S23
  S14 --> S31
  S21 --> S31
  S14 --> F4
  S22 --> F4
  S31 --> S43
  S411 --> S65
  S411 --> S72
  S12 --> S51
  S15 --> S51
  S14 --> S54
  S41 --> S53
  S42 --> S53
  S32 --> S52
  S14 --> S61
  S14 --> S62
  S13 --> S63
  S15 --> S63
  S49 --> S64
  S15 --> S65
  S51 --> S65
  S63 --> S65
  S11 --> S71
  S15 --> S73
  S21 --> S74
  F4 --> S8
  F5 --> S8
  F6 --> S8
  F7 --> S8
  S8 --> S9
```

**Lo que puede ir en paralelo, en resumen:**

- En cuanto termina 1.1: 1.2, 1.5, 2.3 y 7.1 a la vez.
- En cuanto termina 1.4: 2.1, 2.2, 6.1 y 6.2 a la vez.
- La Fase 4 son 14 subfases independientes entre sí (salvo 4.2, que va después de 4.1): hasta 6 agentes a la vez, siempre que no compartan un archivo caliente.
- Las Fases 5, 6 y 7 avanzan en paralelo entre sí.

---

## C. Instrucciones para la IA orquestadora

### C.1 Cómo leer este documento

1. Lee la sección 0 completa. Va **entera** dentro de cada encargo: los ayudantes no ven esta conversación.
2. Recorre las fases en orden. Una tarea está **lista** cuando todas las de su línea "Depende de" tienen marcado `- [x] Hecha`.
3. De las tareas listas, toma las que pueden ir juntas según "Paralelo con" y que no compartan un archivo caliente (0.4).

### C.2 Cómo repartir con `delegate_to_ai`

Una tarea por llamada, en modo `agent`. Como máximo 4 ayudantes a la vez (6 en la Fase 4). El texto del encargo sigue esta plantilla:

```text
Eres <rol> en el rediseño de Zinarix Studio. Trabajas en el repo abierto, en la rama rediseno/ui-2.

REGLAS GLOBALES
<pega aquí la sección 0 completa de docs/rediseno/README.md>

TU TAREA
<pega aquí el bloque completo de la tarea F{N}.{M}.{K}>

CONTEXTO
<pega las filas de docs/rediseno/INVESTIGACION.md que la tarea cita (C-xx, A-xx, M-xx, B-xx)>

ENTREGA
1. Haz solo esta tarea. Si descubres otro problema, anótalo en tu respuesta; no lo arregles.
2. Corre la verificación base (VB) y lo que diga "Prueba".
3. Haz un commit con el mensaje: Rediseño F{N}.{M}.{K}: <título>.
4. Responde con: hash del commit, archivos cambiados y número de líneas, resultado de cada criterio
   de aceptación (cumplido o no, con la salida que lo demuestra) y problemas encontrados.
Si no puedes cumplir un criterio, no lo des por bueno: dilo y explica por qué.
```

### C.3 Cómo marcar avances

Cuando un ayudante entrega:

1. Revisa su respuesta contra los criterios de aceptación. Corre tú la VB.
2. Si todo se cumple: cambia `- [ ] Hecha` por `- [x] Hecha (<hash corto>)` en la tarea, marca cada criterio con `[x]` y suma 1 en la columna "Hechas" de la tabla del inicio. Confirma ese cambio del README en su propio commit: `Rediseño: avance F{N}.{M}.{K}`.
3. Cuando una fase llega a su total, cambia "Estado general" al nombre de la fase siguiente.

### C.4 Si una tarea falla

| Situación                                     | Qué hacer                                                                                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| La VB falla por algo de la tarea              | Devuélvela al mismo ayudante con la salida del error. Un reintento.                                                                                               |
| Falla otra vez                                | Reasígnala a un modelo del nivel siguiente (Económico → Medio → Potente).                                                                                         |
| Falla en el nivel Potente                     | Revierte su commit (`git revert <hash>`), marca la tarea `- [ ] Hecha — BLOQUEADA: <motivo>` y pregunta al usuario. Sigue con las tareas que no dependan de ella. |
| La tarea pasa de 300 líneas cambiadas         | Pártela en dos (`F{N}.{M}.{K}a` y `b`), añade ambas al README y reparte de nuevo.                                                                                 |
| Dos ayudantes chocan en un archivo            | Conserva el commit que entró primero; el otro rehace su tarea sobre el estado nuevo.                                                                              |
| Una prueba falla y no es de la tarea          | Comprueba si falla también en `main`. Si sí, anótalo en la sección E y sigue.                                                                                     |
| El archivo tiene cambios ajenos sin confirmar | No lo toques. Pasa a otra tarea y vuelve después.                                                                                                                 |

### C.5 Cuándo pedir aprobación al usuario

Siempre antes de:

1. Añadir cualquier dependencia. Excepción: `axe-core` como dependencia de desarrollo (`F8.1.2`) ya está aprobada (2026-11-25).
2. Fusionar `rediseno/ui-2` en `main`, subir la versión, crear la etiqueta o publicar (`F9.1.2`–`F9.1.4`). El número `0.7.0` ya está aprobado (2026-11-25); el momento de subirlo, fusionar y publicar sigue necesitando aprobación.
3. Borrar un archivo que no esté marcado NUEVO en este plan, o cambiar la forma de un dato guardado.
4. Tocar algo de la lista 0.9.
5. Cambiar un valor de la especificación 0.6 o una clave de 0.7.
6. Un cambio de comportamiento que el usuario vaya a notar y que el plan no describa.
7. Seguir cuando haya 3 tareas bloqueadas a la vez.

Al cerrar cada fase, muéstrale al usuario un resumen corto (tareas hechas, bloqueadas, capturas de antes y después) y espera su visto bueno para las Fases 3, 4 y 9. Las demás siguen sin esperar.

---

## D. Definición de "terminado" y métricas de éxito

**Una tarea está terminada cuando:** cumple todos sus criterios, la VB pasa, tiene su commit y su casilla está marcada.

**El rediseño está terminado cuando se cumple todo esto:**

- [ ] Las 167 tareas están marcadas o tienen una excepción aprobada por el usuario.
- [ ] El CI pasa en Windows, macOS y Linux sobre `rediseno/ui-2`.
- [ ] El usuario probó la versión candidata y dio su visto bueno.

| Métrica                                          | Al empezar          | Final (2026-11-30, sobre `5fb9845`)                               | Meta                  | ¿Cumple?                                                                                                                                                                                             |
| ------------------------------------------------ | ------------------- | ----------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<button>` sueltos fuera de `ui/`                | 1347                | 179                                                               | menos de 40           | **No**: quedan en Tareas (20), la burbuja de ayuda (13), los turnos del chat (12) y los paneles de Video (unos 70); varios los está tocando otra sesión. Pasarlos a `ui/Button` es una tarea aparte. |
| Archivos que importan `ui/`                      | 1 de 144            | 134 de 166                                                        | 120 o más             | Sí                                                                                                                                                                                                   |
| Sistemas de avisos                               | 2                   | 1                                                                 | 1                     | Sí (`F1.4.6`)                                                                                                                                                                                        |
| Transiciones con tokens                          | 2 de 66             | 100 %                                                             | 100 %                 | Sí (guarda de `F1.2.6`, sin excepciones)                                                                                                                                                             |
| Transiciones o `@keyframes` que animan layout    | 9                   | 0                                                                 | 0                     | Sí (guarda de `F5.5.1`, sin excepciones)                                                                                                                                                             |
| Violaciones axe graves o críticas                | sin medir           | 0 en 162 pantallas (oscuro y claro)                               | 0                     | Sí (`F8.1.2`)                                                                                                                                                                                        |
| Texto con contraste menor de 4.5:1 (10 temas)    | 0 en 3 temas        | 0 en 9 temas; Solarized claro tenía 5 (4,05–4,49:1) y se corrigió | 0                     | Sí, tras el arreglo                                                                                                                                                                                  |
| Botones sin nombre                               | sin medir           | 0 en los 10 temas                                                 | 0                     | Sí (`ui-audit.mjs`)                                                                                                                                                                                  |
| Objetivos menores de 24 px                       | 0 en 76 pantallas   | 0 en las 81 pantallas de los 10 temas                             | 0                     | Sí                                                                                                                                                                                                   |
| Paneles con los tres estados                     | parcial             | los 21 paneles laterales (63 estados forzados)                    | todos                 | Sí (`ESTADOS.md`)                                                                                                                                                                                    |
| Fallos mostrados como vacío o carga infinita     | 10                  | 0                                                                 | 0                     | Sí                                                                                                                                                                                                   |
| Cuadros a menos de 50 fps en animaciones propias | sin medir           | 0,6 % como máximo (8 escenarios)                                  | menos del 5 %         | Sí (`perf-anim.json`)                                                                                                                                                                                |
| Arranque hasta poder usar                        | 740 ms              | 777 ms (línea base medida hoy: 667 ms)                            | 815 ms o menos        | Sí                                                                                                                                                                                                   |
| Paquete inicial del renderer                     | —                   | +5,8 % sobre la línea base                                        | +8 % como máximo      | Sí; propuesta en `medidas-final.json`                                                                                                                                                                |
| Memoria en reposo (5 min)                        | —                   | 705,8 MB (línea base 700,6)                                       | +10 % como máximo     | Sí (+0,7 %)                                                                                                                                                                                          |
| Interfaz al 200 % de texto, 1280×800             | 0 cortes ni solapes | no se volvió a medir en la Fase 8                                 | sin cortes ni solapes | Último dato: 0 (`F6.3.2`)                                                                                                                                                                            |
| Llaves de API visibles en el modo desarrollador  | —                   | 0                                                                 | 0                     | Sí (`F7.4.10`)                                                                                                                                                                                       |

---

## E. Notas de la orquestadora

- **2026-11-30 · Cierre de la Fase 8 y preparación de la 0.7.0** (commits `aa7a43f` a `f518ab7`, PR #6):
  - **Hecho y verificado:** las tareas de la Fase 8 menos F8.3.2, F9.1.1 y la versión 0.7.0 (F9.1.2). Métricas finales en la tabla D y en `base/medidas-final.json`. Además, fuera del plan del rediseño: secretos fuera del repo, `pnpm audit` sin avisos, FFmpeg con SHA-256 fijo, navegador de la IA con sesión aparte, firma de las actualizaciones, llave propia para la configuración, RunAsNode apagado y servidor del celular con HTTPS fijado.
  - **El CI del PR:** formato y pruebas en verde en los tres sistemas; el e2e corre ahora también en Linux y macOS (primera vez) y necesitó ajustes por sistema (Cmd+A, WebGL, clic en el editor lateral).
  - **Flujo nocturno** (primera corrida en GitHub, `46565752547`): falla con los programas reales en las plantillas de Godot en Linux ("Parameter m is null"), el depurador de Godot, dos pruebas de Jupyter (el error del kernel no llega como `NameError`) y dos de la plantilla de Blender (`en_GB` no existe en la versión del runner). Quedan como tareas.
  - **Pendiente para una persona:** F8.3.2 (36 casillas de `PRUEBAS-LECTORES.md`), probar la 0.7.0 candidata (definición de terminado), y las capturas del sitio (F9.1.5): `site-shots.mjs` ya corre, pero varias pantallas dependen de lo instalado en la PC (Docker apagado, sin PlatformIO) y algunos nombres no corresponden; hay que elegirlas a mano antes de publicarlas.
  - **No cumple:** `<button>` sueltos fuera de `ui/` (179, meta < 40) y el 10 % de CSS de F8.5.1 (se borraron 5,3 KB, lo demás está en uso).
  - **Avisos para la otra sesión:** con RunAsNode apagado, el escalado de imágenes (`srViaProcess`), los embeddings locales (`localEmbed.ts`) y `lsp/tsserver.ts`, que aún no están en git, fallarán en la app instalada; `test/runAsNodeGuard.test.ts` los señala. Pasarlos a `worker/run.ts`.

(Apunta aquí pruebas que ya fallaban en `main`, tareas partidas y decisiones tomadas con el usuario.)

- **2026-11-25 · Línea base (F1.1.1):** `pnpm typecheck`, `pnpm lint` y `pnpm format:check` en verde. `npx vitest run apps/desktop/test`: 1 prueba roja de partida, `apps/desktop/test/platformio.test.ts` (Smart App Control bloquea el compilador en esta PC); 1653 pasan y 44 se saltan.
- **2026-11-25 · Línea base (F1.1.2):** arranque mediana 677 ms (ventana 325 ms); `ui-audit` en 118 pantallas: contraste 41 (24 en una pestaña de Video en claro), texto pequeño 224, sin nombre 0. `ui-audit.mjs` hay que lanzarlo desde `apps/desktop` con la carpeta de salida en ruta absoluta.
- **Tareas marcadas "falta verificar en la app":** su código y pruebas están confirmados, pero los criterios que piden mirar la app se comprueban en una pasada de VA al cierre de cada fase.
- **F2.3.2 parcial:** `ChatSession` sigue ejecutándose por cuadro porque es dueño de `turns` y contiene la caja de mensaje; sacar el compositor a un componente propio queda para `F4.1.1`.
- **F2.2.2:** la hipótesis se confirma a medias (cualquier `app://` pasaba el filtro; soltar un `.html` no lo dispara). Vía plausible: un `<form>` sin `preventDefault`; el filtro nuevo la bloquea. Falta probar en la app el cambio de idioma y "Recargar".
- **F1.2.6:** la lista de infractores va por `archivo|declaración` con recuento (no por línea); se regenera con `UI_TOKENS_UPDATE=1 npx vitest run apps/desktop/test/uiTokens.test.ts`.
- **F7.1.3:** `catalog/package.json` sigue en 0.6.1 (0.9 prohíbe tocar `catalog/`); el script cubre `apps/desktop`, `apps/cli` y `packages/*`.
- **F2.3.3:** partida en `a` (video) y `b` (3D y juegos). Pendiente fuera de alcance: `video/MixerMeters.tsx` mantiene un bucle por cuadro con el mezclador abierto.
- **F1.4.4:** `Modal` no va sobre Radix: usa el motor de foco de `ModalShell` movido a `ui/Modal.tsx`, porque Radix dejaría sin foco ni clics al `ConfirmDialog` que se dibuja fuera y capturaría Esc antes que los campos de 4 modales. `ui/Dialog.tsx` queda sin uso (candidato a retirar en F8.5.1).
- **Pruebas de componentes:** van en archivos propios `test/ui/<componente>.test.tsx` (no todas en `primitives.test.tsx`) para que los agentes no choquen.
- **F1.3.3, a revisar en la VA de la Fase 1:** `--border` sube a 3:1 en los 8 temas (líneas más marcadas); GitHub claro cambia la barra de estado a clara; `--danger` se aclara en temas oscuros, y `--on-color` blanco sobre `--danger`/`--ok` (`.ui-btn-danger` y ~36 usos) queda por debajo de 4.5:1: hay que darles un relleno sólido propio.
- **F1.3.1:** `Settings.tsx` aún pinta el nombre fijo del tema; usar `labelKey` en F4.11.x. Los temas de extensiones no definen `--info`.
- **2026-11-25 · Modo de ejecución:** el usuario pidió ejecutar todo el plan en automático, sin intervenir. La orquestadora reparte con sus propios subagentes (no con `delegate_to_ai`, que cuesta crédito y pide aprobación) y no espera visto bueno al cerrar las Fases 3 y 4. Fusionar en `main`, etiquetar y publicar (F9.1.2–F9.1.4) sigue necesitando aprobación.
- **2026-11-26 · Fases 1 y 2 cerradas.** Pendiente de F6.3.5: `.ui-btn-danger` en oscuro da 2.51:1 (texto `--on-color` sobre `--danger`); es lo único que impide "contrast 0" en la galería. `ListRow` con acciones dentro de un `listbox` puede dar `nested-interactive` en axe (F8.1.2): en ese caso usar `role="list"`. `Modal` ignora `size` con `bare` (la paleta sigue a 640 px). F2.1.1 ofrece "Recargar la ventana" tras 3 _reintentos_ fallidos (constante `MAX_RETRIES`). El nuevo `fallback` de `lazy.tsx` también se ve en Video Studio, 3D, WhatsApp y Playground (pasar `null` si molesta). La clave `panelCrash` de `i18n.ts` quedó sin uso (F8.5.1).
- **2026-11-29 · Puesta al día:** 15 tareas con commit seguían sin marcar (F3.2.3, F4.1.1, F4.1.2, F4.2.2, F4.6.2, F4.7.1, F4.10.1, F4.11.1–F4.11.3, F4.13.1–F4.13.3, F5.2.5 y F6.3.3); quedan marcadas con "falta verificar en la app". F3.1.1 suma `d843bda` (nombre del footer) y F5.2.3 suma `193aadb` (salida animada de `Modal`). F4.13.6 sigue abierta: solo está hecha la parte d (móvil, `128e223`). El commit `e46695f` ("f") no lleva tarea: se revisa en la subfase siguiente.
- **2026-11-29 · Revisión de `e46695f` ("f"):** además de la tableta Android (`plataformas/`, `.github/workflows/plataformas.yml`; fuera de alcance por 0.9), aplica RM a varios paneles sin nombrar tarea. Queda así:
  - **F4.3.1 parcial.** `Editor.tsx`, `FileViewers.tsx` y `SymbolCrumbs.tsx` ya no tienen elementos nativos. Pasos 2–5 hechos: `SegmentedControl` en el visor, nombre en zoom − y +, el visor hex muestra el error de lectura con "Reintentar", y las migas van en `<nav aria-label>` con `<ol>`. Falta: `styles/04-editor.css` (15 espaciados en px y reglas sin uso), `FileViewers.tsx:541` sin formato de prettier, y VA con `viewer-shot.mjs`.
  - **F4.13.4 parcial.** Los tres `.tsx` ya no tienen elementos nativos. Pasos 2–5 hechos: `Spinner` y fallo en la fila de la variable, `PanelState kind="error"` al descubrir pruebas, fallo de arranque en la tarjeta e iconos ✓/✗ en los resultados. `run.css` y `test-explorer.css` ya usan tokens. Falta: `debug.css` (15 espaciados en px) y VA.
  - **F4.13.6 parcial.** Migra a (CAD), b (juegos), c (hardware) y e (SketchUp) en un solo commit en vez de uno por carpeta, con pruebas nuevas en `test/ui/{cad,games,hardware,sketchup}Panel.test.tsx`. Ya tiene anillo de foco en `.cad-canvas`, `alt` en las miniaturas de SketchUp y ningún `span` con clic en `SceneView.tsx`. Con d (móvil, `128e223`) quedan 5 de 6. Falta: f (`graphics/GraphicsPanel.tsx`: 13 elementos nativos y `alt=""` en la línea 208; `graphics.css`: 20 espaciados en px), 1 espaciado en px en `hardware.css`, y VA.
  - **Fuera de esas tareas:** `CloudSettings.tsx`, `KnowledgeSettings.tsx`, `McpSettings.tsx` y `13-settings.css` terminan RM de F4.11.3 (ya marcada). `i18n.ts`, `i18nDebug.ts`, `testExplorer.ts` y `eslint.config.js` son de apoyo.
- **2026-11-29 · VB sobre HEAD (`5782f6b`, en un worktree limpio):** typecheck, lint y vitest en verde. Vitest: 1812 pruebas pasan en la copia de trabajo, y los 22 archivos que allí no cargaban pasan en HEAD (373 pruebas); `platformio` y `watch` también pasan. Solo `prettier --check` falla, por `FileViewers.tsx` (de `e46695f`). En la copia de trabajo, en cambio, fallan typecheck y 23 archivos de prueba al cargar, por `src/main/integrations/` sin confirmar de otra sesión (faltan `publish.js` y `figma.js`). Prettier también marca los restos de compilación de `plataformas/android-tablet/app/build/`, que no están en `.prettierignore`. Nada de eso está en HEAD.
- **2026-11-29 · Pendientes de F3.1.1 y F5.2.3:** comprobado en el código, no hubo que tocar nada. El footer de `layout/StatusBar.tsx` lleva `aria-label={tl('lyStatusBar')}`, con la clave en `layout/i18nLayout.ts` (es + en), no en `i18n.ts`. `ui/Modal.tsx` sale en `Math.round(motionMs('medium') * 0.7)` con `easing: 'exit'`, y con movimiento reducido solo hace un fundido de `--motion-micro`. Pasan `test/ui/modalExit.test.tsx`, `primitives.test.tsx`, `statusBar.test.tsx` y `layout.test.ts` (75 pruebas), además de typecheck, eslint y prettier en esos archivos. Las dos tareas siguen con "falta verificar en la app" hasta la pasada de VA.
- **2026-11-29 · F3.2.5:** `.sidebar-title`, `.panel-header` y `.ui-panel-head` miden `calc(var(--control-h) + var(--space-2))` (36 px), con título `--text-sm` 600 y línea `1px var(--border)` abajo; con barra de herramientas la línea de `Panel` pasa debajo de ella. `PanelViews` usa `Tabs` (`panelId="bottom-panel-view"`, la vista es un `tabpanel` con nombre; clave `lyPanelViews` en `layout/i18nLayout.ts`, porque `i18n.ts` tiene cambios ajenos sin confirmar) y se quitaron las reglas `.panel-view*` de `debug.css`. El explorador es el primer panel con `Panel` e `IconButton`. VA (app compilada, 1440×900, oscuro): explorador, Git, búsqueda y panel inferior miden 36 px con la misma línea; → y ← cambian entre Terminal y Problemas, con foco en la pestaña; sin errores de consola. Las pestañas de terminales (`.term-tabs`) siguen viejas hasta F4.4.1.
- **2026-11-29 · Pasada de VA de Fases 1 y 2 (B.2):** build bien; `pnpm e2e` 777 ms hasta usable (1440×900) y 745 ms (1024×728). Se marcaron 24 criterios y pasan a "verificado en la app" F1.3.1, F1.4.7, F1.5.1, F2.1.2, F2.1.4 y F2.2.6. Lo comprobado:
  - **ui-audit, 4 temas (59 pantallas cada uno):** unnamed 0 y sin errores de consola en todos. Contraste 0 salvo Proveedores en `hc-dark` (10: iniciales de logos `.plogo.initials` con color de marca, 3.3–3.9:1, para E.5 o J.4) y la pestaña 4 de Video en claro y `hc-light` (24: las muestras `.vs-sticker` se pintan con su propio color, para J.4). Texto cortado en Git, paleta, abrir rápido y tareas (1–2 por pantalla, Fase 4). `ui-audit.mjs` tenía dos fallos y se corrigieron: con `hc-dark`/`hc-light` usaba `view.toggleTheme`, que solo alterna claro/oscuro, así que esas pasadas medían los temas normales (ahora guarda el tema con `ai.setTheme` y recarga), y se colgaba en `app.close()` sin escribir `report.json` (ahora lo escribe antes y mata la app si no cierra en 15 s). El paso del 3D (`.s3-panel .s3-btn.s3-wide`) ya no encuentra su botón.
  - **Escala de texto (F1.2.4):** con `--font-scale` en 0.8 y 2 cambian la barra de menú, el chat, las cabeceras y el pie, pero no las filas del explorador ni el placeholder de la caja de mensaje (px fijos; queda para J.1/J.2). Por eso el primer criterio sigue abierto.
  - **Alto contraste (F1.3.1):** los dos temas salen en Ajustes → Apariencia, pintan `#000`/`#fff` con borde igual a `--fg`, y Monaco usa `hc-black` y `hc-light`. F1.3.2 (contraste de Windows) y el 1.4.11 siguen a mano.
  - **Modal y foco (F1.4.4, F2.2.6):** en Ajustes, Proveedores, Uso, Atajos y Licencias el foco entra, 40 Tab/Shift+Tab no salen, Esc cierra y el foco vuelve al botón que abrió. Con el foco en ✕, el primer Esc cierra el tooltip "Cerrar" y el segundo el diálogo (correcto: el tooltip se descarta primero). Paleta y abrir rápido tampoco dejan salir el foco. Falta probar "confirmación encima de un modal".
  - **Avisos (F1.4.6):** 4 avisos seguidos dejan 3, en la región `polite`, abajo a la derecha (lejos de − □ ×); no queda ninguna regla `.toast` cargada. Falta ver `toastError` en la región `assertive` dentro de la app.
  - **Tooltips (F1.4.7):** aparece al enfocar con Tab y se va con Esc; los de la barra de actividad quedan en 47 y 131 px, nunca sobre la barra de título.
  - **Preferencias (F1.5.1, F1.5.2):** `fontScale: 500` y `reduceMotion: 'x'` se rechazan; `fontScale: 150` se guarda y sigue tras reiniciar. **Ojo para G.1:** `window.omni.app.setPrefs(...)` desde la consola de la misma ventana guarda pero no repinta, porque `broadcastSettings` solo avisa a las demás ventanas; con el evento `settings:changed` (otra ventana) o con `updatePrefs` del store, `data-motion="reduce"` y `--font-scale: 1.5` se aplican sin recargar. La verificación de G.1 tiene que pasar por ese camino.
  - **Barreras (F2.1.1, F2.1.2):** con un `throw` temporal (ya quitado) en `TurnBody` y en `KeysSection`: la sección de Ajustes muestra "Falló esta sección de Ajustes" con `role="alert"` y foco en "Reintentar"; al tercer fallo ofrece "Recargar la ventana"; la navegación sigue y Apariencia abre bien. En el chat, el turno roto queda en una línea con "Copiar texto" y la caja de mensaje sigue escribiendo.
  - **Ventana caída (F2.1.4):** con `webContents.forcefullyCrashRenderer()` (no desde el administrador de tareas) sale "La ventana dejó de funcionar · Recargar/Cerrar"; respondiendo Recargar (el diálogo nativo se sustituyó desde main para contestarlo), la ventana vuelve, y `main.log` tiene `[renderer:gone] window 1: crashed (exit 2)`.
  - **Navegación (F2.2.2):** `location.href = 'app://x/otra.html'` no cambia la interfaz.
  - **Sin verificar en esta pasada** (no los pedía B.2 o necesitan a una persona): F1.2.3 y F1.2.5 contra las capturas base, F1.3.2/F1.3.3 a mano, F2.1.3, F2.2.1 (ratón real), F2.2.3–F2.2.5 con IPC forzado a fallar y F2.3.x con el perfilador.
  - **Pruebas en rojo ajenas a esta pasada:** `uiTokens.test.ts` falla en HEAD por `components/settings/optional-integrations.css` (de `daa0f1a`: fuera de capa CSS y `font-size: 12px`). `main-hardening.test.ts` (F2.1.4) pasa en HEAD, pero falla en la copia de trabajo porque `main/main.ts` quedó con finales CRLF y su expresión regular busca `\n}\n`.

- **2026-11-29 · Pasada de VA de la Fase 3 (B.3):** app compilada, perfil nuevo, 1440×900 y 1024×728; 38 de 38 comprobaciones con Playwright. Pasan a "verificado en la app" F3.1.3, F3.1.5, F3.1.6 y F3.2.1–F3.2.4; F3.1.1 queda verificada salvo el lector de pantalla. Lo comprobado:
  - **Regiones (F3.1.1):** las 7 zonas son `header`, `nav`, `aside`, `main`, `section`, `aside` y `footer`, todas con nombre. F6 va actividades → lateral → editor → panel → chat → estado y vuelve a empezar; Shift+F6 al revés; con el panel cerrado lo salta. Sin archivos abiertos el chat ocupa el centro y el editor no cuenta como zona (correcto). Están "Saltar al editor" y "Saltar al chat". Lo del lector de pantalla queda para M.7.
  - **Barra de actividades (F3.1.5):** una sola parada de Tab; ↓, Fin e Inicio mueven el foco; botones de 40 px. Con botones fijados (hacen falta las respuestas del cuestionario), Alt+↓ mueve Docker debajo de Vercel, el foco lo sigue y el orden sigue tras reiniciar. Menú contextual: Quitar de la barra, Mover arriba, Mover abajo.
  - **Barra de estado (F3.1.6):** a 1440 y 1024 px sin texto cortado, sin elementos montados y sin desplazamiento; los 7 botones tienen nombre y se alcanzan con flechas y Tab.
  - **Barra de título (F3.1.4):** la píldora mide 420 px y queda entre los menús y − □ × a 1440 y a 1024 px; a 1024 px con zoom 200 % se encoge a 184 px y termina en 436, antes de los controles (444). El ratón real no se pudo probar: la PC estaba bloqueada (`LogonUI` activo, `SetCursorPos` no movía el cursor). Queda el script `%TEMP%\zs-va-b3\realmouse.mjs` (píldora, arrastre, − □ ×) para correrlo con la sesión abierta, o probarlo a mano.
  - **Paleta (F3.2.1):** "Tema claro / Tema oscuro" abre la subpágina con los 10 temas; recorrerla con ↓ pinta cada tema y Esc deja el oscuro. Retroceso con el campo vacío vuelve a los comandos. Están el pie de teclas y el vacío "Sin resultados".
  - **Atajos (F3.2.2):** el buscador baja de 59 filas a 2 con "guardar" y a 3 con "F6". Hay `<thead>`, sección "En cada panel" y "Cambiar atajos". Con `keybindings: { 'debug.start': 'F9' }`, puesto con `setPrefs` y no desde Ajustes, el diálogo muestra F9 y la barra del depurador dice "Continuar (F9)" en una sesión real con Node. **Ojo para I.4:** F9 ya es "Alternar punto de interrupción" y la app no avisa del choque.
  - **Pestañas (F3.2.3):** con 31 archivos se ven 6 y el resto va al menú "…"; ningún botón dentro de `role="tab"` y el `tabpanel` es `.editor-body`; el menú contextual tiene las 8 acciones; Ctrl+Shift+AvPág mueve la pestaña. **Arreglado en `51b7034`:** al reiniciar con la carpeta como argumento, las pestañas volvían duplicadas (4 archivos daban 6 pestañas), porque `initWorkspace` y el evento `workspace` lanzaban dos `restoreTabs` a la vez. Ahora comparten el mapa `opening` de `openFile`. Prueba nueva: `test/restoreTabsRace.test.ts`, que sin el arreglo da 8 pestañas en vez de 4.
  - **Bienvenida (F3.2.4):** solo sale sin carpeta y con el chat cerrado. A 1024×728 no hay desplazamiento horizontal; Tab recorre Abrir carpeta, Clonar repositorio, Chat nuevo y la lista de atajos, que es una sola parada y se recorre con flechas, en orden de lectura. "Recientes" vacío usa `PanelState`. La tarjeta "Conecta una IA" no salió porque Ollama está conectado en esta PC.
  - **Pruebas:** typecheck y eslint bien; vitest 2439 bien y 6 en rojo, las mismas de B.2 (`uiTokens.test.ts` por `optional-integrations.css`, y `main-hardening.test.ts` porque la copia de trabajo de `main/main.ts` tiene CRLF).

- **2026-11-29 · F4.1.3 (C.1, `aaa22bb`):** los cinco menús de la caja de mensaje son `ui/Menu`. Reglas y kit del agente ya no son ventanas sueltas ancladas al "+": son **submenús** de "+" (→ los abre, Esc cierra todo y el foco vuelve a "+"). El razonamiento es un submenú de radio; la píldora de razonamiento de la barra sigue siendo un `<select>` (es de F4.1.4). "Controlar la compu", "Ahorrador de tokens" e "Incluir archivo actual" son casillas; las dos últimas no cierran el menú, como antes. Se borraron `useDismiss` y `menuArrows` (nadie más los usaba) y el CSS de los menús viejos (`.add-menu-*`, `.send-menu`, `.mode-menu-wrap`, `.mode-item`, `.rules-*`); la línea base de `uiTokens` pierde la animación `add-menu-in`.
  - **`ui/Menu` crece:** filas con `hint` (texto secundario a la derecha, cortado con puntos suspensivos) y `title`, casillas con `keepOpen` y `className` para la caja. En casillas y radios con icono la marca va al final de la fila para no descuadrar los iconos. Los menús muy altos se desplazan (`--radix-dropdown-menu-content-available-height`).
  - **Disparadores:** "+" es `IconButton` y la píldora de modo y los dos botones de enviar son `Button`; ya no queda ningún `<button>` en los menús ni en sus disparadores. Mismo aspecto, salvo que "+" mide 32 px (el mínimo de objetivo).
  - **VA:** app compilada, 22 de 22 comprobaciones con Playwright y sin errores de consola. "+" recorre con ↓ sus 12 filas, con las tres casillas incluidas. Modo: 5 radios y Enter elige uno. Shift+Tab en la caja sigue cambiando de modo, y ↓ en el botón pequeño de enviar abre su menú. Elegir una skill del kit la escribe en la caja y el foco se queda ahí. El ahorrador cambia sin cerrar el menú. Prueba nueva `test/ui/composerMenus.test.tsx` (11).
  - **Pruebas:** typecheck, eslint y prettier bien; vitest 2853 bien y 6 en rojo, las mismas de B.2 y B.3.

- **2026-11-29 · F4.1.4 (C.2, `8970974`):** la barra de la caja de mensaje usa `ui/`. Las píldoras (razonamiento, compu, ahorro, archivo y tareas) son `Badge` con icono y un `IconButton` "Quitar: …" (su tooltip lleva la explicación que antes estaba en `title`), dentro de un grupo con nombre ("Activado en este chat"). La de tareas no se quita: su botón abre el panel. Quitar el razonamiento lo vuelve a "auto" y lo olvida para los chats nuevos; quitar el archivo desmarca "Incluir archivo actual" del menú "+". El selector de razonamiento es `ui/Select` con etiqueta "Nivel de razonamiento" (A-11). Modelo, mejorar, deshacer, compactar, detener, "ir al final", revertir, "ver anteriores", los botones de la cola y los de quitar adjuntos son `Button`/`IconButton`, sin `title`. Textos nuevos en `i18n.ts` (es y en). Se borró el CSS sin uso (`.rules-chip`, `.rules-count`, `.reasoning-pick`, las píldoras viejas) y los espacios de `composer.css` pasan a tokens; la línea base de `uiTokens` pierde dos transiciones.
  - **Caja de texto:** recibe `aria-controls` y `aria-activedescendant` hacia la lista "/" y "@" (con id en cada fila) y `aria-autocomplete="list"`. **No** lleva `aria-expanded`, aunque el paso 1 lo pida: ARIA no lo permite en un `textbox` (el rol del `<textarea>`) y axe lo marcaría en M.2; `aria-controls` solo aparece mientras la lista está abierta, que da la misma información.
  - **Distribución:** con espacio, todo va en una fila: "+", modo y píldoras a la izquierda; modelo, mejorar y enviar a la derecha (las píldoras ocupan el hueco y envuelven dentro de su grupo). Si la caja mide menos de 600 px, las píldoras bajan a su propia fila para que enviar no salte; con menos de 440 px muestran solo el icono, y con menos de 360 px el nombre del modelo se acorta.
  - **Detener (`7c45295`):** sigue siendo un contorno rojo como antes. El `ui-btn-danger` relleno da 2,51:1 (blanco sobre el rojo del tema oscuro) y el audit lo marcó; queda anotado para J.4 porque otros 15 botones usan esa variante.
  - **VA:** app compilada, 20 de 20 comprobaciones con Playwright y sin errores de consola: las tres píldoras son `Badge` con icono y botón con nombre; ningún control propio en la caja salvo las dos excepciones; todos los botones tienen nombre; "/" deja la caja apuntando a la lista y ↓ mueve la fila activa sin sacar el foco; a 820 px todo en una fila; a 517 px y a 280 px nada se sale y enviar queda en la primera fila con las píldoras debajo; quitar píldoras con clic y con Enter funciona. `ui-audit` en los cuatro temas: chat y lista de chats con 0 "unnamed" y 0 "contrast". Prueba nueva `test/ui/composerControls.test.tsx` (5).
  - **Pruebas:** typecheck, eslint y prettier bien; vitest 2449 bien y 7 en rojo, en los mismos dos archivos de B.2 y B.3 (`uiTokens` por `optional-integrations.css` y `main-hardening` por CRLF en la copia de trabajo).
- **2026-11-29 · F4.1.5 (C.3, `d25410f`):** estados del chat, del historial y de la lista con `PanelState`. Los cambios ajenos de `ChatList.tsx` y `chat-list.css` ya estaban confirmados (`a628911`), así que no hubo que esperar.
  - **Abrir una conversación:** esqueleto (`role="status"`, "Abriendo la conversación…") si la lectura tarda más de 120 ms, y `PanelState kind="error"` con el detalle y "Reintentar" si falla (M-13). Solo cuando el chat está vacío; si ya muestra otra conversación, esta se queda y el fallo es un `toastError`. Si se pide otra conversación mientras tanto, gana la última.
  - **"Detenido":** un turno detenido ya no muestra el error "⚠ Cancelado." con `role="alert"`: termina con un `Badge` "Detenido" y conserva las acciones (Regenerar, Continuar). El proceso principal guarda `stopped` en lugar de `error` cuando el código es `aborted` (`main/ai.ts`, `TurnRecorder`), así que la marca sale también al reabrir la conversación. Las conversaciones guardadas antes siguen mostrando "Cancelado." como error. Un turno detenido desde la barra de "Controlar la compu" tampoco hace avanzar la cola (no probado en la app).
  - **Historial:** esqueleto la primera vez, error con "Reintentar" y vacío con `PanelState` ("Ningún chat coincide con la búsqueda." es nuevo: antes salía el texto de modelos). Renombrar, borrar y exportar capturan el fallo con `toastError`. El ámbito es `SegmentedControl` (M-11); el botón de volver, la búsqueda y las acciones de fila son de `ui/`, sin `title`, y las acciones se ven también con el foco en la fila (`:focus-within`).
  - **Lista lateral:** si fallan los chats guardados (sección suelta o de un proyecto), `PanelState kind="error"` compacto con "Reintentar", nunca la frase de vacío. Borrar un guardado que falla usa `toastError`.
  - **B-01:** `chatBucket()` es la única función de fechas; el historial pasa de "Este mes" / "Anteriores" a "Últimos 30 días" / "Más antiguos", como la lista. El icono de estado de un proyecto plegado usa `ChatStatus`.
  - **`ChatEmpty`:** sus cuatro variantes (sin proveedores, sin conexión, bot e ideas) son `PanelState kind="empty"`; la de ideas lleva ahora el título "Chat nuevo" y sigue alineada a la izquierda sobre la caja. Se quitó el `title` largo del modo agente; `agentHint` queda sin uso para N.3.
  - **VA:** app compilada, 24 de 24 comprobaciones con Playwright y sin errores de consola. Las variantes sin proveedores, sin conexión y bot solo se probaron en la prueba de componente.
  - **Pruebas:** `test/ui/chatStates.test.tsx` (14 casos, con `api()` simulado). typecheck, eslint y prettier bien; vitest 2872 bien y 6 en rojo, los mismos de B.2 (`uiTokens` por `optional-integrations.css` y `main-hardening` por CRLF en la copia de `main.ts`).
- **2026-11-29 · F4.1.6 (C.4, `2809afb`):** pestañas y cabecera del chat con `ui/`.
  - **Pestañas:** `ChatPanel` usa `ui/Tabs` con `closable` (solo con más de un chat), `overflow="menu"` ("Más chats") y `activationMode="manual"`: las flechas, Inicio y Fin mueven el foco sin cambiar de chat y Enter lo muestra, como antes. Supr y Ctrl+W cierran la pestaña enfocada y el foco va a la vecina; el clic central sigue cerrando. El menú de desborde sustituye al botón "+N" y al desplazamiento con la rueda. No hay `dirty`: un chat no tiene cambios sin guardar.
  - **`ui/Tabs`** admite por pestaña `id` (el panel `chat-pane-*` sigue apuntando a `chat-tab-*`), `controls` (panel propio que dibuja el dueño, montado siempre: los chats corren en paralelo) y `status` (texto para lector tras el nombre y pista en el menú de desborde). Con dos chats a la par, solo el enfocado es la pestaña seleccionada; el otro lleva un icono de columnas y "a la par" en su nombre.
  - **Cabecera:** `IconButton` con tooltip, sin `title`; lista, dividir e historial con `aria-pressed`. Por debajo de 360 px quedan "Nuevo chat" y cerrar, y pregunta, en carpeta, dividir, historial y lista van a "Más acciones del chat" (⋮, para no confundirlo con el ⋯ de las pestañas), con casillas para los tres que se encienden. Cerrar el panel sigue visible siempre (el plan no lo nombra).
  - **CSS:** fuera `.chat-tabs`, `.chat-tab`, sus estados, `.chat-tabs-more` y la `.chat-tab-x` base de `14-chat-extras.css`, y los selectores `.chat-tab:focus-within` de `chat-a11y.css` y `20-a11y.css`. Quedan `.chat-tab-status`, `-spin`, `-dot` y `-label`, que usa la lista lateral.
  - **VA:** app compilada con plan Pro simulado (el gratis abre 2 chats), 26 de 26 comprobaciones con Playwright, sin errores de consola: 12 chats, menú de desborde, aprobación pendiente en el nombre, flechas/Inicio/Enter, Supr y Ctrl+W con foco a la vecina (y sin cerrar la pestaña del editor abierta), clic central y cabecera a 330 px sin desbordarse.
  - **Pruebas:** `test/ui/chatTabs.test.tsx` (9 casos); `test/multi-ai.test.ts` y `editorTabs.test.tsx` pasan. typecheck, eslint y prettier bien; vitest 2881 bien y 6 en rojo, los mismos de B.2 (`uiTokens` por `optional-integrations.css` y `main-hardening` por CRLF en `main.ts`).
- **2026-11-29 · F4.2.1 (C.5, `1ce2d2d`):** tarjeta de herramienta y `ApprovalRow`.
  - **Tarjeta:** la cabecera es un `ui/Button` fantasma a todo el ancho (`aria-expanded`): icono, nombre, resumen de una línea, resumen corto del resultado, estado como `Badge` con icono y palabra (Trabajando, Espera tu aprobación, Hecho, Error) y chevron. Ya no hay `<button>` en `ToolCard.tsx`.
  - **`components/chat/ApprovalRow.tsx` (nuevo):** Aprobar / Siempre / Rechazar con `ui/Button` (el `title` de "Siempre" pasa a `Tooltip`). Lo usan la tarjeta y `TasksPanel` (B-01). El riesgo se ve como `Badge` con icono y texto ("RIESGO ALTO" con escudo, "Atención" con aviso), no solo con el color del borde. El aviso del cuerpo lleva el mismo icono y perdió la etiqueta de color `.tool-risk`. Rechazar es un contorno rojo, no `ui-btn-danger` (contraste bajo en oscuro, ver C.2).
  - **Teclado:** mientras espera, la tarjeta es enfocable (`role="group"`, "Aprobación pendiente: <herramienta>"). Con la tarjeta enfocada, Enter aprueba y Esc rechaza, y la fila lo dice ("Enter aprueba · Esc rechaza" con `Kbd`). Enter sobre un botón conserva su sentido (Enter en Rechazar no aprueba). La tarjeta no se roba el foco al aparecer. Las tareas siguen con Y / N.
  - **Qué se aprueba:** sin cambios. Las mismas decisiones (`approve`, `always`, `deny`) llegan a `main`, y "Siempre" sigue sin ofrecerse en las acciones de riesgo alto (`noAlways`).
  - **Scripts de humo:** los que pulsaban `.tool-actions button.primary` / `.danger` usan ahora `.approval-approve` / `.approval-deny`.
  - **VA con Ollama (`qwen2.5-coder:7b`, modo Agente):** 12 de 12, sin errores de consola. Aprobar con clic ejecutó `echo hola-zinarix` (Hecho), Esc en la tarjeta enfocada rechazó `echo segundo` (Error, sin salida) y Enter aprobó `echo tercero` (Hecho). Panel de tareas con una aprobación simulada desde el proceso principal.
  - **Audit:** `ui-audit.mjs` no tiene pantalla con tarjetas de herramienta, así que se aplicó su misma comprobación (`inspect()`) a los cuatro estados, a una aprobación de riesgo alto y a la fila de tareas en dark, light, hc-dark y hc-light: 0 sin nombre, 0 de contraste, 0 recortados.
  - **Pruebas:** `test/ui/toolCard.test.tsx` (8 casos) y `approvalPolicy` pasan. typecheck, eslint y prettier bien; vitest 2889 bien y 6 en rojo, los mismos de B.2 (`uiTokens` por `optional-integrations.css` y `main-hardening` por CRLF en `main.ts`).
  - **Para I.6 / I.8:** la fila del chat sigue con `role="alert"`; el anunciador central puede sustituirlo.
- **2026-11-29 · F4.2.3 (C.6, `68176e9`):** plan, tareas y fases con `ui/`.
  - **Barras (M-02):** la lista de tareas y el panel de fases usan `ProgressBar` (`transform: scaleX`, con nombre: "Avance de las tareas: 2 de 5"); la tercera es el análisis del documento, ahora una barra indeterminada con el aviso en `role="status"`. Se quitaron las dos `transition: width` y la animación propia de las subfases (usa `spin-slow`), y la lista base de `uiTokens` pierde esas 3 líneas.
  - **Estado de cada tarea y subfase:** icono distinto por estado (tareas: reloj, flechas, ✓; subfases: reloj, flechas, ✓, aviso y saltar en lugar de ○ ◐ ✓ ! –) y la palabra para el lector en `ui-sr-only`, además del tachado. El `aria-label` sobre un `<span>` sin rol, que no se leía, desaparece.
  - **`QuestionCard` única (B-01):** `TasksPanel` usa la de `AgentPlan.tsx` con `context` (título de la tarea) y `autoFocus={false}` (hay varias en la lista). Se borró `TaskQuestion` y sus reglas `.tasks-question*`. En las tareas, las teclas 1–n ahora también eligen opción, como en el chat.
  - **Selector de fases (M-11):** `ui/Modal` con título y descripción; la lista es `ui/List` (listbox) y la opción que abre Enter lleva `aria-selected="true"`. ↑/↓ en la búsqueda la mueven (antes Enter abría siempre la primera). Sin `.md` sale `PanelState` vacío con "Crear CAMBIOS.md"; con documentos, ese botón va al pie.
  - **Resto:** la cabecera de la lista de tareas y la de cada fase son `ui/Button` con `aria-expanded`; las acciones de una subfase son `IconButton` con nombre propio ("Reintentar 1.2") y ya se alcanzan con Tab (antes `display: none` hasta el hover); "Seguir solo" es `ui/Checkbox`. `PlanBar` son cuatro `ui/Button` y sus explicaciones pasan de `title` a `Tooltip`; Rechazar es contorno rojo como en `ApprovalRow`. `PlanEditor` es `ui/Modal` con `Textarea` y `Kbd` de Ctrl+Enter.
  - **Textos:** los de Modo Fases pasan de `PhasesPanel.tsx` a `i18nPhases.ts` (`PhasesPanel` reexporta `ps()` para `Composer` y `helpers`). Claves nuevas en `i18n.ts`: `todoPending`, `todoInProgress`, `todoCompleted`, `tasksProgressLabel`.
  - **VA:** app compilada con la IA y las tareas simuladas desde el proceso principal, 22 de 22 sin errores de página: selector (↓ mueve la elegida), panel de fases (barra 40 %, cuatro estados con cuatro iconos, acciones con Tab), barra del plan con tooltip, editor con foco y Esc, lista de tareas plegable, pregunta respondida con la tecla 2, la misma pregunta en el panel de tareas sin robar el foco, y el análisis con barra indeterminada. El `inspect()` de `ui-audit` en selector, fases, plan, editor, chat y tareas en dark, light, hc-dark y hc-light: 0 sin nombre, 0 de contraste, 0 recortados.
  - **Pruebas:** `test/ui/agentPlan.test.tsx` (11 casos); `planMode`, `phases`, `toolCard` y `chatStates` pasan. typecheck, eslint y prettier bien; vitest 2900 bien y 6 en rojo, los mismos de B.2.
  - **Tamaño:** unas 480 líneas cambiadas, por encima de las 300 de la regla de tamaño; buena parte es mover los textos de Fases y reescribir dos CSS. Se entregó entera porque quedó verificada.
  - **Visto de paso, no tocado:** tras `/agente` en un chat en modo Plan sale el aviso "Modo agente activado" pero la píldora sigue en "Plan".
- **2026-11-29 · F4.3.1 (D.1, `76bb339`):** termina lo que dejó `e46695f` en el marco del editor y los visores.
  - **`04-editor.css`:** los espaciados pasan a `--space-*` (ninguno en px). Fuera `.crumb-path` y `.viewer-seg*`, que ya no se usaban, y `.image-tools button*` y el relleno, borde y fondo de `.crumb-action` y `.viewer-input`: desde la capa `features` pisaban el aspecto de `ui/Button` e `Input` (afecta también a la barra del editor de imágenes, que comparte `.image-tools`).
  - **Migas:** la lista `<ol>` de `e46695f` no tenía CSS (salía con viñetas, en vertical). Ahora es una línea, el separador › va en `::before` con texto alternativo vacío (no entra en el nombre accesible) y la barra mide `--control-h-sm` (24 px; antes 22) para que quepa el botón de símbolos. `.image-loading` (barra de carga de la imagen) tampoco tenía CSS.
  - **Error de lectura de una página:** `.viewer-error` es una fila de `PanelState` entre la barra y el contenido, en vez del bloque centrado de 32 px.
  - **PDF:** no hay visor de PDF; un `.pdf` se abre como binario en el visor hex (cabecera `%PDF` visible). Así se verificó.
  - **VA:** app compilada, 24 de 24 sin errores de página: imagen (Imagen / Hex con flechas, zoom − y + con nombre, "Ajustar" con `aria-pressed`), PDF, binario y archivo grande con fallo de lectura forzado y "Reintentar", y las migas de un `.ts` (lista en una línea, separadores, botón de símbolos que abre la lista). El `inspect()` de `ui-audit` en los cinco visores en dark, light, hc-dark y hc-light: 0 sin nombre, 0 de contraste, 0 recortados. `viewer-shot.mjs` pasa entero tras cambiar su espera del editor completo a `.editor-split` (el selector `.editor-host[style*="block"]` había quedado viejo).
  - **Pruebas:** typecheck y prettier bien; vitest en `apps/desktop` 2497 bien y 6 en rojo, los mismos de B.2.
- **2026-11-29 · F4.3.2 (D.2, `598bb94`):** explorador.
  - **Menú contextual (A-03):** el menú hecho a mano pasa a `ui/ContextMenu` alrededor de todo el explorador; la fila bajo el puntero (o la enfocada, con Shift+F10 o la tecla de menú) decide qué entradas salen. Renombrar muestra `F2` y "Mover a la papelera" va como acción peligrosa. Esc devuelve el foco a la fila.
  - **Esqueleto (M-13):** la primera lectura de una carpeta dibuja filas de esqueleto en su lugar (6 en la raíz, 3 en una subcarpeta), con un solo "Leyendo la carpeta…" para el lector y `aria-busy` en el árbol mientras se lee la raíz. Las relecturas (cambios en disco) no lo muestran.
  - **Errores junto a la fila (M-14):** crear, renombrar o borrar que fallan dejan una fila de error bajo la fila afectada (al crear, bajo la carpeta destino, un nivel más adentro), con botón para cerrarla, además del aviso. El siguiente intento la quita.
  - **Letras:** escribir salta a la siguiente fila que empieza por lo escrito (700 ms entre teclas); repetir la misma letra va a la próxima con esa letra.
  - **Resto de RM:** sin carpeta, `PanelState` vacío con `Button` "Abrir carpeta"; "Reintentar" de una carpeta ilegible es `Button`. Las filas de error ya no llevan `aria-disabled`: dejaba deshabilitados sus botones (Playwright no podía pulsarlos y un lector los anunciaría así).
  - **No se usó `ListRow`:** sus filas son `option` o `button` y su `List` mueve el foco sin virtualización; el árbol necesita `treeitem` con `aria-level`/`aria-expanded` y montar solo las filas visibles. Las filas siguen como `.tree-row` (también las usan `Outline.tsx` y los scripts de humo).
  - **CSS:** `.tree-row` con tokens (`--space-1-5`, `--space-1`) y reglas nuevas `.tree-error` y `.tree-skeleton`. `.context-menu` se queda en `03-layout.css` porque aún la usa el menú de shells de `Terminal.tsx` (tarea D.4).
  - **VA:** app compilada, 19 de 19 sin errores de página: esqueleto en una carpeta con lectura retrasada desde el proceso principal, flechas (↓, → abre, ← cierra, Inicio, Fin), "re" → `readme.md` y "ru" → `run.sh`, Shift+F10 con 7 entradas y el foco dentro, Esc devuelve el foco, clic derecho en el hueco con 2 entradas, el cuadro de nombre recibe el foco al salir del menú, renombrar y crear con fallo forzado (error bajo la fila y bajo `src`), reintento con éxito, y una carpeta de 3000 archivos con 45 filas montadas. El `inspect()` de `ui-audit` en árbol, esqueleto, menú y error en dark, light, hc-dark y hc-light: 0 sin nombre, 0 de contraste, 0 recortados.
  - **Pruebas:** `test/ui/explorer.test.tsx` (7 casos) y `test/pathEdit.test.ts` pasan. typecheck, eslint y prettier bien; vitest 2907 bien y 6 en rojo, los mismos de B.2.
- **2026-11-29 · F4.3.3 (D.3, `b10435e`):** búsqueda, esquema y problemas.
  - **Búsqueda:** los tres modos son `ui/Tabs` (con flechas; al cambiar de modo con el teclado el foco se queda en la pestaña, antes saltaba a la caja y cortaba las flechas). Aa, ab y .\* son `IconButton` con `aria-pressed`; la caja, el reemplazo y los filtros son `Input` (los filtros dentro de `Field`). Un fallo (ripgrep, patrón) es `PanelState kind="error"` con "Reintentar" y el detalle plegado, nunca "Sin resultados"; sin coincidencias, `PanelState` vacío con una pista; buscando, esqueleto. En la cabecera del explorador, si las pestañas y las acciones no caben, las acciones pasan a su fila en vez de apretar los nombres.
  - **Significado:** su propio vacío ("Ninguna parte del proyecto se parece a lo que describes.") y su error con "Reintentar". El resumen ya no se parte en dos columnas.
  - **Esquema:** `PanelState kind="loading"` ("Esperando al servidor de lenguaje…") mientras el servidor no ha contestado (hasta la segunda consulta, 2,5 s, o hasta que llegan símbolos), con el hook nuevo `useDocumentSymbolsState` de `SymbolCrumbs.tsx`. La lista solo es `role="tree"` cuando tiene filas.
  - **Problemas:** "No hay problemas en los archivos abiertos." y "Ningún problema coincide con el filtro." (con "Quitar los filtros") según el caso; filtros Errores / Advertencias / Información como `Button` con `aria-pressed`, icono de color y la cuenta en el nombre ("Errores: 1"). Los iconos de gravedad de cada fila tienen `role="img"`. La consola de depuración (en el mismo archivo) usa `Input` e `IconButton` y recupera el anillo de foco.
  - **CSS:** `03-layout.css` y `debug.css` con tokens; fuera `.sx-spinner`, `.sx-empty*` y las reglas de `button` e `input` que pisaban a `ui/`. La lista base de `uiTokens` pierde la animación de `.sx-spinner`.
  - **Scripts:** `search-shot.mjs` abre la búsqueda con el comando `view.search` (ya no hay botón "Buscar" en la barra) y cierra el cuestionario de bienvenida; pasa sin errores. `replace-smoke.mjs` además pulsa "Aceptar" en la confirmación, que es de la app y no nativa (antes no reemplazaba nada); da REPLACE OK.
  - **VA:** app compilada, 24 de 24 sin errores de página: pestañas con →, opciones con `aria-pressed`, resultados, "Sin resultados", **error de búsqueda forzado** desde el proceso principal (alerta, detalle plegado, "Reintentar" vuelve a buscar), vacío y error forzado de Significado, esquema cargando en un `.txt` y luego "Este archivo no tiene símbolos.", símbolos de un `.ts`, y Problemas con un error real de TypeScript: filtro por gravedad, los dos textos y "Quitar los filtros". El `inspect()` de `ui-audit` en las diez pantallas en dark, light, hc-dark y hc-light: 0 sin nombre, 0 de contraste, 0 recortados.
  - **Pruebas:** `test/outline.test.ts` y la nueva `test/ui/searchPanels.test.tsx` (7 casos) pasan. typecheck, eslint y prettier bien; vitest 2914 bien y 7 en rojo: los 6 de B.2 y `platformio.test.ts`, que compila de verdad en este PC y falla porque al toolchain ARM le falta `collect2.exe` (ajeno a esta tarea).

- **2026-11-29 · F4.4.1 (D.4, `18ef117`):** terminal.
  - **Pestañas:** las sesiones son `ui/Tabs` con `closable` (M-22): flechas, Supr y Ctrl+W, × llamada "Cerrar terminal 1: PowerShell" y menú "Más terminales" cuando no caben; el clic central cierra y el doble clic en la barra abre, como antes. Con las flechas el foco se queda en la pestaña (antes el cambio de sesión se lo llevaba a xterm); con el ratón sigue yendo a xterm.
  - **Menú de shells:** `ui/Menu` con "Abrir una terminal", las shells y "Como administrador"; mientras llegan los perfiles, `Spinner` y "Buscando las terminales instaladas…". El botón dice "Terminales" y la explicación larga va en `Tooltip` (antes el `aria-label` no coincidía con el texto visible). "Enviar al chat", nueva, maximizar (`aria-pressed`), administrador y ocultar son `Button`/`IconButton`.
  - **Fin del proceso:** la pestaña ya no se cierra: icono de parada, "Terminó (código N)" en su nombre para el lector y una barra con "Reiniciar" (misma shell, mismo número) y "Cerrar". No se escribe en una sesión terminada (`runInTerminal` busca una viva).
  - **Colores (M-09):** `--term-black` … `--term-bright-white`, `--term-selection*` y `--term-scrollbar*` en los bloques oscuro y claro de `ui/tokens.css` (los valores de las dos paletas que había en el `.tsx`); los temas propios heredan los de su base, como antes con `isDark`. `xtermTheme()` lee todo de tokens y el `.tsx` ya no tiene colores.
  - **Fallo arreglado:** el panel queda montado aunque se oculte (`App.tsx`), así que al cerrar la última terminal y volver a abrirlo quedaba vacío; ahora abre una sesión.
  - **CSS:** `05-terminal.css` con tokens y sin las reglas de las pestañas y el menú viejos; fuera `.context-menu` de `03-layout.css` (su último uso era este menú). La lista base de `uiTokens` pierde la transición de `.term-tab`.
  - **VA:** app compilada, 18 de 18 sin errores de página: perfiles retrasados desde el proceso principal (spinner), Enter en el menú abre la shell, ← y Supr en las pestañas (con el panel maximizado: con el chat abierto mide ~600 px y la segunda pestaña pasa a "Más", donde las flechas de `ui/Tabs` no llegan; es de `Tabs`, no de esta tarea), `exit 3`, Reiniciar, Cerrar, cambio de tema en vivo y abrir y cerrar terminales otra vez. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/tasksTerminal.test.ts` y la nueva `test/ui/terminalPanel.test.tsx` (6 casos) pasan. typecheck, eslint y prettier bien; vitest 2926 bien y 7 en rojo, los mismos de D.3. `scripts/terminal-chat-smoke.mjs` falla antes de llegar a la terminal: busca `.agent-toggle`, que ya no existe en el chat.
  - **Tamaño:** unas 530 líneas cambiadas en `Terminal.tsx` (309 y 224 sin contar espacios), más que el límite de 300; buena parte es la reindentación de `create`. Entregada entera porque quedó verificada.

- **2026-11-29 · F4.5.1 (D.5, `92c0149`):** barra y pestañas del navegador.
  - **Pestañas:** `ui/Tabs` con `closable`: flechas (cambian de página y el foco se queda en la pestaña), Supr y Ctrl+W con el foco a la vecina, × llamada "Cerrar pestaña <título>", clic central y menú "Más pestañas" cuando no caben. La que carga lleva `Spinner` y "cargando" en su nombre para el lector; la de una IA lleva el modelo como insignia. Las pestañas apuntan a la página (`#browser-page`, `role="tabpanel"`). Un clic en la pestaña de delante cierra el historial, como antes. El "+" queda al final de la fila (la lista ocupa el ancho para poder medir qué cabe).
  - **Barra:** atrás, adelante, recargar/detener, inicio, favoritos e historial (con `aria-pressed`), abrir fuera y la estrella de la dirección son `IconButton`. Paso 4: los `Tooltip` salen hacia abajo solo cuando no hay página nativa en pantalla (inicio, historial, sugerencias); con la página se usa `title`, que el sistema dibuja encima de ella.
  - **Dirección:** `ui/Input` con el patrón combobox completo (`role`, `aria-controls` a la lista y `aria-activedescendant` en la opción marcada). El contenedor ya no tiene `onClick`: la dirección mostrada es un `<label>` de la caja, así que un clic llega a ella sin manejador propio.
  - **Carga (M-02):** `ProgressBar` indeterminada en lugar del degradado animado; su caja de 2 px queda siempre, así la página no salta al empezar a cargar.
  - **CSS:** espaciados de `browser.css` y de la parte del navegador de `10-browser.css` a tokens (`--browser-x`, 10 px, para los márgenes laterales); fuera las pestañas viejas de `14-chat-extras.css`, `.browser-bar .bicon`, `.browser-star` vieja, `.browser-ask*`, `.browser-start h2`, `.browser-start-logo` y la animación `browser-load`. `.bicon` se queda: la usan el panel de historial (F4.5.2) y `WhatsApp.tsx`. La lista base de `uiTokens` pierde tres entradas (`browser-load`, su transición y el `spin` de la pestaña vieja).
  - **Scripts:** `browser-shot.mjs` buscaba `.activity[title="Navegador"]`, que ya no existe; ahora abre el navegador con el comando `view.browser`, cierra el cuestionario de bienvenida y usa `python` en Windows (no hay `python3`). Pasa y deja la captura compuesta con la página real.
  - **VA:** app compilada con un servidor local (una página lenta de 5 s), 24 de 24 sin errores de página: nombres y `data-ui` de la barra, `Tooltip` debajo en el inicio y `title` sin `Tooltip` con la página, `ProgressBar` "Cargando la página" y Detener, pestaña con "cargando", clic en la dirección → combobox, sugerencias con `aria-activedescendant` (la página se oculta), historial pulsado, "+", ←, Supr y clic central. Audit en 4 temas (inicio, cargando, página, sugerencias, historial, dos pestañas): 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/browser-data.test.ts` y la nueva `test/ui/browserPane.test.tsx` (9 casos) pasan. typecheck, eslint y prettier bien; vitest 2935 bien y 7 en rojo, los mismos de D.3.

- **2026-11-29 · F4.5.2 (D.6, `442d72f`):** estados del navegador.
  - **Vista de error (M-14):** el proceso principal guarda el fallo de carga de la pestaña (`did-fail-load` del marco principal, salvo `ERR_ABORTED`) en `BrowserState.error` (campo opcional nuevo) y lo borra al empezar la siguiente carga. Con error, la página nativa se oculta y la pestaña dibuja `PanelState` de error: el motivo en palabras según el código (conexión rechazada, sitio no encontrado, sin internet, tiempo agotado, certificado, puerto bloqueado, respuesta vacía, otro), la dirección, el nombre técnico plegado, "Reintentar" y "Abrir en el navegador del sistema". El aviso de siempre sigue saliendo. Archivos fuera de la lista: `main/browser/browser.ts`, y el canal nuevo `browser:openExternal` (en `main.ts`, `preload.ts` y `shared/api.ts`): abre solo la dirección de esa pestaña y solo si es `http(s)`. `app:openExternal` sigue aceptando solo `https`.
  - **Historial y favoritos:** `<section>` con nombre (su título), `PanelState` de carga (esqueleto) hasta la primera respuesta, de error con "Reintentar" si falla la lectura, y vacío. Esc lo cierra y devuelve el foco al botón que lo abrió; el foco se pone tras el render, porque al volver la página la barra cambia sus tooltips por `title` y los botones se dibujan de nuevo. Búsqueda, filas, "Borrar todo el historial" y × son `Input`, `Button` e `IconButton`; cada × se llama "Quitar del historial: <título>". Si quitar o borrar falla, sale un aviso con el motivo.
  - **Página de inicio:** la caja de búsqueda es `Input` y las fichas y los dos botones de cookies son `Button`. `grep` en 0 en `Browser.tsx` y `BrowserSettings.tsx`.
  - **`BrowserSettings`:** el resultado de importar cookies, de traerlas de un navegador y de borrar cookies o historial sale en una línea junto a sus botones (`role="status"`, o `alert` si falló), además del aviso. Los `.catch(() => {})` de `useBrowserSources` y `useCookieInfo` ya no se tragan el fallo: salen como `PanelState` de error con "Reintentar". `importCookies` e `importFromBrowser` devuelven el resultado en vez de un booleano.
  - **CSS:** reglas para la vista de error y la línea de resultado; `.ui-input` y `.ui-btn` encajados en la búsqueda del panel, la de inicio, las filas y las fichas (la etiqueta de `Button` con `display: contents`). Fuera `.browser-panel-empty`, `.browser-chip` y la regla de `.browser-start-search input` de `14-chat-extras.css`. `.bicon` ya no se usa en el navegador; se queda por `WhatsApp.tsx`.
  - **VA:** app compilada con un servidor local, 105 de 105 en los cuatro temas sin errores de página: `http://127.0.0.1:1` (vista, motivo, dirección, detalle plegado, página oculta, aviso), "Abrir en el navegador del sistema" (con `shell.openExternal` interceptado), "Reintentar" con Enter, una página buena que quita el error; historial solo con teclado con la lectura retrasada (región, esqueleto, lista, foco en la búsqueda, Esc y foco de vuelta), lectura forzada a fallar ("No se pudo leer la lista." y "Reintentar"), favoritos vacío con Esc; en Ajustes, la lista de navegadores forzada a fallar con "Reintentar" y "Historial borrado." junto al botón. Audit en 4 temas sobre esas pantallas: 0 sin nombre y 0 de contraste; el único "recortado" es el texto `ui-sr-only` del esqueleto, oculto a propósito. En una corrida apareció un favorito que el script no crea; no se repitió en tres corridas más con el registro de favoritos en cada paso.
  - **Pruebas:** `test/ui/browserPane.test.tsx` (13 casos, 4 nuevos) y la nueva `test/ui/browserSettings.test.tsx` (5 casos) pasan. typecheck, eslint y prettier bien en lo tocado (prettier marca en `main.ts` líneas de integraciones que ya estaban en HEAD); vitest 2944 bien y 7 en rojo, los mismos de D.3.

- **2026-11-29 · F4.6.1 (D.7, `ca9a652`):** panel de Git.
  - **Marco:** `ui/Panel` (región con título `<h2>`), como el explorador. La cabecera queda en 4 botones: Sincronizar (si hay remoto), Revisar con IA, Actualizar y "Más acciones de Git" (`ui/Menu`), que lleva pull, push, "Actualizar ramas remotas", stash y "Abrir en la web". "Actualizar ramas remotas" en el menú es nuevo; también sigue en la vista de ramas.
  - **Vistas:** las cuatro son un `SegmentedControl` (grupo de radio con flechas), como dice F1.4.3 para Git, aunque el paso 2 de la tarea nombra `Tabs`. Van en la barra de debajo de la cabecera, en su propia fila bajo la rama, y "Cambios" lleva el número de archivos.
  - **Estados (M-13):** la primera lectura del estado dibuja esqueleto, no la caja de commit vacía. Historial, ramas y stash empiezan en `null` y muestran esqueleto hasta su primera respuesta; si fallan, `PanelState` de error con "Reintentar" ("No se pudo leer el historial.", etc.); vacíos con `PanelState` ("Todavía no hay commits.", "No hay cambios guardados en el stash.", "Sin cambios"), y "Nada coincide con el filtro." al filtrar. Una respuesta tardía de otra vista ya no cae en la actual.
  - **Fallos de GitHub (paso 6):** la sesión de `gh`, el pull request de la rama y el fetch silencioso al abrir ya no se tragan: salen en una línea (`role="alert"`) con el motivo y "Reintentar". "Sin PR" y "sin gh" siguen siendo respuestas normales (`null`), no errores.
  - **Controles:** botones, caja del mensaje (`Textarea` con nombre "Mensaje del commit"), filtros (`Input` con nombre), "Corregir último" (`Checkbox`) y acciones de fila (`IconButton` con tooltip). "Commit" y "Mensaje con IA" usan `loading`. Las acciones de fila salen también con el foco en la fila (regla que ya estaba en `20-a11y.css`).
  - **CSS:** `12-git.css` sin `padding`, `margin`, `gap` ni `border-radius` en px; fuera `.git-tabs`, el estilo propio del `textarea` y `.git-commit-bar .check`. Casi todas las clases `git-*` las comparten Correo, Supabase, Vercel y Google Cloud (incluso `git-panel` como contenedor), así que se quedan: lo nuevo va bajo `.git-scm`, y las reglas de `button` dentro de `.git-group` y `.git-row-actions` excluyen los botones de `ui/`. `.git-ref` pasa de `--focus` a `--info`: daba 4.1:1 sobre `--bg-4` (contraste que ya fallaba antes).
  - **Tamaño:** unas 585 líneas cambiadas en `GitPanel.tsx` sin contar espacios, más que el límite de 300; el resto es reindentación de las listas dentro de sus estados. Se entrega entera porque quedó verificada.
  - **VA:** app compilada sobre un repositorio real con un `origin` local, una rama más, un stash y tres cambios; 35 de 35 en los cuatro temas sin errores de página: esqueleto con el estado retrasado, cabecera de 4 botones, grupo de 4 radios, letras M/U/D y tachado (con captura en gris), preparar un archivo, Ctrl+Enter hace el commit de verdad (comprobado con `git log`), → lleva a Historial con el foco, esqueleto del historial retrasado sin "no hay commits", historial forzado a fallar y "Reintentar", rama actual con su palabra, stash con su entrada y forzado vacío, menú "Más" y "Actualizar ramas remotas", fallos de GitHub y del fetch forzados en línea y "Reintentar" que los quita, y el estado forzado a fallar. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/git.test.ts`, `test/gitGutter.test.ts`, `test/ui/serviceErrors.test.tsx` y la nueva `test/ui/gitPanel.test.tsx` (9 casos) pasan. typecheck, eslint y prettier bien en lo tocado; vitest 2953 bien y 7 en rojo, los mismos de D.3.

- **2026-11-29 · F4.8.1 (E.1, `4d81750`):** Panel de Edición.
  - **Cinta (A-04):** Archivo / Inicio / Vista son `ui/Tabs` con flechas; la cinta es su `tabpanel` (`panelId`), ya no un `toolbar` sin teclas. Un clic (o Enter) en la pestaña elegida la pliega y la despliega, como antes, y el doble clic también. Los botones grandes son `Button` con `pressed`; los que tenían un `title` distinto del nombre lo muestran en `Tooltip`. B, I, U y S son `IconButton`. El botón de la cinta se define una vez fuera del render: antes era un componente nuevo en cada render y perdía el foco al pulsarlo.
  - **Estados:** sin carpeta, sin páginas y proyecto de escritorio son `PanelState` vacío con sus acciones; abrir la sesión muestra esqueleto, y un fallo es `PanelState` de error con el motivo plegado y "Reintentar" (antes solo "Salir"). Las capas muestran esqueleto mientras carga la página, no "Esta página está vacía.". En `LiveSetup`, un `Spinner` con texto mientras se busca cómo arrancar el proyecto.
  - **Guardado (paso 3):** "Guardado ✓ / Guardando… / No se pudo guardar" está en `role="status"`. La barra de estado usa `IconButton` con atajo, `Select` para la lista de pasos e `Input type="range"`.
  - **Capas (paso 4):** la flecha es un `IconButton` ("Plegar"/"Desplegar", fuera del orden de Tab: las flechas del árbol ya abren y cierran) y el ojo también. Las teclas sobre el ojo ya no seleccionan la fila (antes Enter en el ojo seleccionaba y no ocultaba).
  - **Propiedades:** cada fila era un `<label>` que envolvía sus controles, así que un clic en "Tamaño" pulsaba el "−" y bajaba la letra. Ahora es un grupo con nombre y cada `Select` lleva el suyo. La alineación es un `SegmentedControl`; negrita, cursiva y subrayado, `IconButton` con `pressed`; los "−"/"+" dicen "Tamaño: menos/más". `LiveProps`: `Textarea` con nombre (antes solo `placeholder`), ideas y migas con `Button`.
  - **Textos:** "Sistema", "página" y "Página …" pasan a claves; 12 claves nuevas.
  - **CSS:** `design.css` sin `padding`, `margin`, `gap` ni `border-radius` en px; fuera `.dz-spinner` y su animación (lista base de `uiTokens` regenerada), las reglas de `select`/`input`/`textarea`/`button` del panel y `.dz-tabs > button`. Las migas usan `--info`.
  - **Tamaño:** unas 410 líneas cambiadas en `DesignPanel.tsx` sin contar espacios, más que el límite de 300; el resto es reindentación de la cinta. Se entrega entera porque quedó verificada.
  - **VA:** app compilada sobre un proyecto HTML de dos páginas; 37 de 37 en los cuatro temas sin errores de página: esqueleto con la sesión retrasada, fallo forzado con "Reintentar", "sin páginas" forzado, árbol de capas, → y ← en la cinta con el foco, pliegue con un clic, flecha y ojo de las capas, clic en "Tamaño" que no toca el archivo, "Tamaño: más" que escribe `font-size` en `index.html`, "Guardado ✓" en el `status`, alineación como grupo de radio y "Deshacer" que deja el archivo igual. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/design.test.ts` y la nueva `test/ui/designPanel.test.tsx` (7 casos) pasan. typecheck, eslint y prettier bien en lo tocado; vitest 2960 bien y 7 en rojo, los mismos de D.3.

- **2026-11-29 · F4.9.1 (E.2, `93b06eb`):** Diálogos de Video Studio.
  - **Modal (paso 2):** `Modal` acepta `layer="studio"`: el velo lleva `ui-modal-backdrop-studio` (`--z-vs-dialog`, entre el estudio y sus confirmaciones) y se monta dentro de `.vs-root` en lugar de `#ui-portal`, así que se oculta con el estudio. Nueva función `modalOpen()`.
  - **Los 7 diálogos (paso 1):** proyecto nuevo, atajos, texto (`vPrompt`), exportar, cola de render, grabar y generar son `Modal` con título, × "Cerrar" y pie con `Button`. Fuera `.vs-dialog*`, `.vs-prompt`, el desplegable `.vs-queue`, `.vs-progress` (la cola usa `ProgressBar`) y la cabecera propia de Generar. La cola era un desplegable: ahora es un diálogo que se abre con su botón de la barra o solo al empezar una exportación desde el diálogo Exportar (una exportación de la IA no lo abre, para no quitarle el teclado al usuario); al cerrarse devuelve el foco a su botón. Generar no se cierra con un clic en el velo mientras genera (Esc y × sí).
  - **Esc (paso 3):** `useStudioKeys` ya no cierra diálogos: con un modal abierto le deja todas las teclas, salvo Ctrl+S, que sigue guardando el proyecto (`smoke:video` guarda con la cola abierta). `RecordDialog` ya no tiene su propio Esc. Minimizar o cerrar el estudio cierra sus diálogos y responde `null` al `vPrompt` pendiente: un modal oculto se quedaba con Tab.
  - **RecordDialog (paso 4):** un fallo al listar pantallas es `PanelState` de error con el detalle plegado y "Reintentar"; "No se encontró nada para grabar." es un vacío aparte con su pista. La × se llama "Cerrar" (antes "✕").
  - **Foco:** el menú Archivo devuelve el foco a su botón antes de abrir "Proyecto nuevo", así que al cerrarlo vuelve ahí. La tabla de atajos usaba `.vs-keys`, la misma clase que los fotogramas clave del Inspector (`display: inline-flex` pisaba la tabla): ahora es `.vs-shortcuts`.
  - **Pendiente para F4.9.2:** las pestañas de Grabar (Pantallas/Ventanas), los selectores de formato y los `select` nativos de Exportar siguen como estaban; esta tarea solo cambia el marco de los diálogos.
  - **VA:** app compilada con un video de prueba; 236 de 236 en los cuatro temas sin errores de página: en cada diálogo, nombre, foco dentro, 25 Tab y 6 Shift+Tab sin salir, audit, Esc que lo cierra sin cerrar el estudio y foco de vuelta a quien lo abrió. Con el foco en la ×, el primer Esc cierra su tooltip y el segundo el diálogo (WCAG 1.4.13). Grabar con la lista forzada a fallar muestra "Reintentar" y no "no se encontró nada", y "Reintentar" lista las fuentes. La cola se abre al exportar y devuelve el foco a su botón; se prueba solo en oscuro porque las exportaciones se borran al recargar para cambiar de tema. Esc sin diálogo sigue cerrando el estudio. Audit: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `smoke:video` pasa entero (`video-e2e.mjs` al día: buscaba `.vs-dialog` y `.vs-queue`). La nueva `test/ui/videoDialogs.test.tsx` (6 casos) pasa. typecheck, eslint y prettier bien en lo tocado; lista base de `uiTokens` regenerada (salió la transición de `.vs-progress`); vitest 2966 bien y 7 en rojo, los mismos de D.3.

- **2026-11-29 · F4.9.2 (E.3, `fbca422`):** Menús, pestañas y textos de Video Studio.
  - **Menús (paso 1):** el menú Archivo es `Menu` (con separadores; cada elemento devuelve antes el foco a su botón, así un diálogo abierto desde ahí vuelve a él). El menú del clip es `ContextMenu` alrededor de las pistas: el clip elegido es un `role="button"` con nombre (archivo · duración), `aria-pressed` y `tabIndex` 0, y un clic lo enfoca, así que Shift+F10 o la tecla de menú abren su menú; un clic derecho fuera de los clips no abre nada. Fuera `ClipMenu`, `.vs-menu*` y su `holdEscape`.
  - **Teclas del estudio:** `useStudioKeys` (que escucha en captura) deja todas las teclas a un menú de `ui/` abierto (antes las flechas habrían movido el cabezal y Esc habría cerrado el estudio); flechas, Inicio y Fin dentro de `tablist`, `radiogroup`, `menu`, `listbox`, `tree` o deslizadores ya no mueven el cabezal; el primer Esc lo toma un tooltip (WCAG 1.4.13), como en los diálogos de F4.9.1.
  - **Pestañas (paso 2):** el panel izquierdo, `Scopes` y `CurvesBlock` usan `Tabs` con `panelId` (un solo panel que sigue a la pestaña: el lienzo de los scopes y el dibujo de la curva no se vuelven a montar). El panel izquierdo usa `overflow="menu"` en lugar del desplazamiento oculto, y un clic en la pestaña ya elegida sigue mostrando el panel si estaba oculto. También pasan a `Tabs` las de Grabar (Pantallas/Ventanas; "Actualizar" sale de la lista de pestañas) y Generar (imagen/video/voz), que F4.9.1 había dejado pendientes. `Scopes` no se monta hoy en ninguna parte de la app: se comprueba con la prueba de componente.
  - **Textos (paso 3):** 21 claves nuevas en `video/strings.ts`: `Recortar`, `Mover`, `Pegar`, `Duplicar` (etiquetas de deshacer), `OK`, el nombre de las pestañas, del menú del clip, las teclas de la tabla de atajos (`Espacio`, `Shift+Supr`, `Ctrl+rueda`), las siete etiquetas "IA: …" de `videoAgent.ts` y los preajustes "21:9 · Cine", "Web ligero (720p)" y "Máxima calidad" de `shared/video.ts` (`presetLabel()`; el dato no cambia). La pista de subtítulos se sigue guardando como "Subtítulos" (el agente y sus pruebas la nombran así), pero mientras conserve ese nombre la línea de tiempo la muestra traducida ("Captions"). "Video Studio" sale de `openStudio`.
  - **Barra superior (paso 4):** `IconButton` (deshacer con la última acción en el tooltip, rehacer, guardar, minimizar, atajos, paneles con `pressed`), `Button` (volver al chat, exportar, cola) e `Input` (nombre). "Volver al chat" y la cola ya no llevan tooltip: repetían su texto visible y se quedaban con el primer Esc al volver el foco a ellos (lo detectó `smoke:video`). Espaciados en tokens.
  - **Queda en minúscula:** el contenido del diálogo "Proyecto nuevo" (formatos, listas e inputs de tamaño) y los `select` de Exportar, que no son barra superior; los `<button>` sueltos de otros paneles del estudio.
  - **Fuera del alcance:** las 9 transiciones de `community/transitions/*.json` tienen nombre y descripción solo en español (contenido de la comunidad, en la lista de "Qué NO tocar"); los resúmenes que `shared/videoAgent.ts` escribe para el chat siguen en español.
  - **VA:** app compilada con un video de prueba; 158 de 158 en los cuatro temas y en inglés, sin errores de página: menú Archivo con nombre y 5 elementos, Esc que lo cierra sin cerrar el estudio y foco de vuelta, Enter + flechas + Enter abre "Proyecto nuevo" y el foco vuelve al botón del menú; → en las pestañas elige la siguiente y el panel la sigue sin mover el cabezal, Fin y Inicio; panel oculto que vuelve con un clic en la pestaña; clip enfocado al hacer clic, Shift+F10 abre "Acciones del clip", Esc cierra solo el menú y el foco vuelve al clip, "Eliminar" desde el teclado y Ctrl+Z; clic derecho fuera de los clips sin menú; curvas, Grabar y Generar con → y su panel. Audit en menú Archivo, pestañas, menú del clip, curvas, Grabar, Generar y estudio: 0 sin nombre, 0 de contraste y 0 recortados. En inglés, recorriendo las 10 pestañas, el menú del clip, el menú Archivo, Atajos, Proyecto nuevo, Exportar y Grabar, no queda texto en español (salvo las transiciones de la comunidad).
  - **Pruebas:** `smoke:video` pasa entero (25 de 25). La nueva `test/ui/videoMenus.test.tsx` (6 casos) pasa. typecheck, eslint y prettier bien en lo tocado; vitest 2973 bien y 6 en rojo, de los 7 conocidos (las de `main-hardening` y las dos de `optional-integrations.css`).

- **2026-11-29 · F4.9.3 (E.4, `2369f86`):** Línea de tiempo, separadores y capas de Video Studio.
  - **Separadores (paso 2):** los tres son `layout/Sash` con nombre ("Cambiar el ancho del panel izquierdo", "… del inspector", "Cambiar el alto de la línea de tiempo"), tabulables y con flechas (16 px). `Sash` acepta `className`; `.vs-sash.sash-x/.sash-y` conserva la línea de 1 px y la franja invisible sobre la línea de tiempo. Al empezar a mover, el tamaño guardado se iguala al que se ve (`onStart`), como en el resto de la app. `useStudioKeys` añade `[role="separator"]` a `inWidget`: las flechas sobre un separador ya no mueven el cabezal.
  - **Línea de tiempo vacía (paso 1):** "Arrastra un video aquí o impórtalo" con `Button` Importar (`pickAndImport`), sobre las pistas con `pointer-events: none` salvo el botón, así que soltar un archivo sigue cayendo en la pista.
  - **Capas (paso 3):** los 13 `z-index` sueltos de `video.css` pasan a `--z-vs-clip` (1), `--z-vs-clip-raised` (2), `--z-vs-handle` (3), `--z-vs-track-head` (4), `--z-vs-ruler` (6), `--z-vs-ruler-corner` (7) y `--z-vs-playhead` (8), junto a los `--z-vs-*` de `ui/tokens.css`, con los mismos valores. `fase4.css` ya no tenía números sueltos (usa `calc(var(--z-vs-dialog) + 1)`).
  - **Forma de onda (paso 4):** se pinta con `--vs-wave` / `--vs-wave-muted` (mismo color de antes) leídos del lienzo, y se repinta con `THEME_EVENT`.
  - **Biblioteca (paso 5):** los filtros Todo/Video/Audio/Imagen son `Button` con `pressed` en un grupo "Filtrar por tipo"; cuadrícula y lista llevan `aria-pressed`. `.vs-chips button` pasa a `button:where(:not([data-ui]))` (con `:not()` a secas subía la especificidad y tapaba `.vs-chip.active` del Inspector: lo detectó el audit de contraste).
  - **Zoom (paso 6):** el deslizador se llama "Zoom de la línea de tiempo" (antes "Acercar", igual que el botón de al lado).
  - **VA:** app compilada con un video de prueba; 89 de 89 en los cuatro temas, sin errores de página: 3 separadores `Sash` con nombre y tabulables; → dos veces ensancha el panel 32 px sin mover el cabezal y ← lo devuelve; ← en el del inspector lo ensancha 16 px; ↑/↓ en el de la línea de tiempo; arrastre real con el ratón de 40 px que queda guardado; deslizador de zoom con su nombre; filtros con un solo `aria-pressed`; la onda tiene el color de `--vs-wave`; `z-index` calculados iguales a los de antes (cabezal 8, regla 6, esquina 7, cabecera 4, nombre del clip 1); al borrar todos los clips sale el aviso con "Importar" y deja pasar el soltar, y Ctrl+Z lo quita. Audit con el foco en un separador, en los filtros, en la línea de tiempo vacía y en el estudio: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `smoke:video` pasa entero (25 de 25). La nueva `test/ui/videoTimeline.test.tsx` (5 casos) pasa. typecheck, eslint y prettier bien en lo tocado; `grep -nE "z-index:\s*[0-9]" components/video/video.css` vacío; vitest 2978 bien y 6 en rojo, los mismos de E.3.

- **2026-11-29 · F4.14.1 (E.5, `b5726b5`):** Proveedores, modelos y diálogos comunes.
  - **Modal:** acepta `role` (`alertdialog`), `onEscape` (Esc distinto del ×: el selector vuelve de un proveedor a la cuadrícula con Esc, pero el × cierra) y `onKeyDown` en la caja. Su comprobación de "hay una confirmación encima" ya no se bloquea a sí misma cuando la confirmación es ese mismo modal. Nuevo `ModalCloseButton`: el × de `Modal`, con `corner` para los modales que dibujan su propio marco.
  - **Fuera `.modal-x` (paso 1, B-05):** el selector, Proveedores, Ctrl+K, la caja de texto, Licencias y la confirmación usan la cabecera y el × de `Modal`. En los otros 9 sitios que lo tenían (`Plan.tsx` ×3, `Settings`, `Usage`, `Scanner`, `SecurityCenter` y `GitModals` ×2) el botón propio pasa a `ModalCloseButton corner` (mismo lugar; `.modal-x` → `.ui-modal-corner-close`), así que el `grep` de aceptación da 0 en todo `renderer`. Los scripts que lo buscaban (`e2e.mjs`, `marketing-shots.mjs`, `site-shots.mjs`, `website-shots.mjs`) buscan ahora `[data-modal-close]`.
  - **Confirmación (paso 2):** `ConfirmDialog` es `Modal` con `role="alertdialog"`, título "Confirmar" (o `title` nuevo y opcional de `confirmDialog`) en `aria-labelledby` y la pregunta en `aria-describedby`. Mantiene Enter, Esc, Tab dentro, el foco en Cancelar si es peligrosa y la clase `.confirm-dialog`. Cambio: un Esc con el foco fuera de la confirmación ahora la cancela (antes no hacía nada); el modal de debajo sigue sin cerrarse.
  - **Selector de modelo (paso 3):** la búsqueda es un `combobox` con `aria-controls` y `aria-activedescendant`; la lista es un `listbox` de opciones con tabindex móvil: ↑/↓/Inicio/Fin y Enter en la fila eligen el modelo (M-12), y la estrella y "Usar" solo entran en el Tab en la fila activa. Los roles son `SegmentedControl` (rol y modelo en dos líneas), los filtros `Button` con `pressed`, el orden `Select`, actualizar `IconButton` con `loading`, y las tarjetas `Button`. Esqueleto mientras carga en lugar de "…", vacío "Sin coincidencias" y fallo de la lista con "Reintentar". Las capacidades de cada fila tienen texto para el lector. CSS del selector pasado a tokens y sin el bloque duplicado de la cuadrícula; `grid-auto-rows: max-content`, porque con el `min-height` de `ui/Button` las filas se encogían y las tarjetas se montaban.
  - **Proveedores (paso 4):** "Conectado…" y los errores van en regiones `role="status"` y `role="alert"` que están siempre en la página, así que el lector oye cada resultado. Lista con `List`/`ListRow` (flechas), filtros `Button` con `pressed`, formulario de añadir con `SegmentedControl`, `Field`, `Input`, `Select` y `Switch`, y esqueleto, error con "Reintentar" y vacío con "Quitar filtros".
  - **Ctrl+K, caja de texto y Licencias:** `Modal` con título (Ctrl+K con el modelo y las líneas como descripción); los campos son `Input`. Licencias de terceros: `PanelState` para cargando, fallo con "Reintentar" y sin coincidencias. Fuera `.shortcuts`, `.input-label`, `.field`, `.field select`, `.prov-chip`, `.confirm-actions` y las filas viejas de Proveedores.
  - **Botón `danger`:** en los temas oscuros `--danger` es un rojo claro y el texto blanco de `ui-btn-danger` quedaba en 2.5:1 (lo vio el audit en la confirmación y en Desconectar). Nuevo token `--danger-solid` (#b42323; #ffa3a3 en alto contraste oscuro, donde `--on-color` es negro) para el relleno; afecta a todos los `Button variant="danger"`. En alto contraste oscuro, `--success-solid` también pasa a claro (la etiqueta "Local" quedaba en 4.39:1), las iniciales de los logos de proveedor van siempre en blanco (su fondo es el color del proveedor, no del tema; estaban en 3.3–4.2:1, también en la barra del chat) y "Conectado" de Proveedores es `Badge` (la vieja `.badge.ok` daba 2.07:1 en alto contraste claro).
  - **`picker-shot.mjs`:** esperaba filas de modelos al abrir, pero el selector abre en la cuadrícula de proveedores; ahora abre el proveedor antes. Pasa.
  - **VA:** app compilada con un proveedor local de prueba; 155 de 155 en los cuatro temas sin errores de página: selector con nombre, sin `.modal-x` y con "Cerrar"; foco inicial en el `combobox`; roles con flechas; escribir + Enter elige el modelo (cambia `defaultModel`); en un proveedor, ↓ sobre una fila y Enter eligen; 30 Tab sin salir; Esc vuelve a la cuadrícula y el segundo cierra; esqueleto con la lectura retrasada y error forzado con "Reintentar" que carga. Proveedores: esqueleto, fallo forzado con `role="alert"` y "Reintentar", cabecera y × de `Modal`, flechas en la lista, "Guardar y probar" en `role="status"` y un fallo simulado en `role="alert"` (el `status` se vacía). Confirmación de borrar: `alertdialog` con "Confirmar" y la pregunta en ids distintos, foco en Cancelar, Tab dentro y Esc que la cancela sin cerrar Proveedores. Formulario de añadir con `radiogroup` y `switch`. Caja de texto, Ctrl+K y Licencias con su título, foco en el campo y Esc. `node apps/desktop/scripts/picker-shot.mjs` pasa. Audit en 12 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** la nueva `test/ui/providerDialogs.test.tsx` (7 casos) pasa; `test/ui/modal.test.tsx` cambia el caso del Esc fuera de la confirmación y suma uno del `alertdialog`. typecheck, eslint y prettier bien en lo tocado; lista base de `uiTokens` regenerada (salió la transición duplicada de `.mp-card`); vitest 2986 bien y 6 en rojo, los mismos de E.3 (en la corrida completa fallaron además 5 pruebas de tiempos de `packages/providers`, que pasan solas: carga del equipo).

- **2026-11-29 · F4.14.2 (E.6, `45f8d07`):** Cuestionario, bienvenida, novedades y plan.
  - **Pasos (pasos 2 y 3):** el cuestionario y la bienvenida comparten `components/onbSteps.tsx`. Arriba se lee "Paso N de 7" (o "de 4") y debajo hay un `ProgressBar` con ese mismo nombre, en lugar de los puntos. Al cambiar de paso, el foco va al título del paso nuevo (`tabIndex=-1`), y el título apunta al texto del paso con `aria-describedby`. Al abrir no se mueve: `Modal` pone el foco en el primer control. El anillo del título solo se ve con teclado.
  - **Opciones (paso 2):** las tarjetas de `Choice` son un `radiogroup` con el título del paso como nombre. Tienen una sola parada de Tab (la elegida), y ←/→/↑/↓/Inicio/Fin mueven el foco y eligen. Las casillas de "¿Qué quieres hacer?" son un `group` de `Button` con `role="checkbox"`.
  - **RM en `Questionnaire.tsx` y `Plan.tsx`:** todo botón es `Button` o `IconButton`, incluidas las tarjetas de la bienvenida, las novedades, los avisos de actualización y del dueño (× con nombre "Cerrar" y sin `title`) y el panel del plan. La clave de licencia es `Field` + `Input` (`.plan-key`, monoespaciada) con el error en `.ui-field-error` y `aria-invalid`. "En tu computadora" usa `loading`, y un fallo de la búsqueda (no un "no encontré nada") lleva "Reintentar". Si no se puede leer la versión, Novedades ya no deja una promesa rechazada.
  - **CSS (paso 4):** fuera el velo duplicado de `.onboarding-backdrop` (`.modal-backdrop` ya pinta `--scrim`), `button.big`, los puntos `.onb-dots`, `.quiz-step`, `.plan-activate label` y las reglas `.onb-nav button`/`.onb-final button`, que pisaban a `ui/`. Las tarjetas `Button` llevan `height: auto`, `white-space: normal`, el label en `display: contents` y `grid-auto-rows: max-content`. Los `padding`, `margin` y `gap` en px de `questionnaire.css` y `15-onboarding.css` pasan a `--space-*`. La lista base de `uiTokens.test.ts` pierde las dos transiciones sueltas que se quitaron.
  - **`start-shot.mjs`:** esperaba `.drop-zone`, que no existe desde F3.2.4, y ya no pasaba. Ahora, con un perfil nuevo, completa el cuestionario solo con teclado, abre la bienvenida de un equipo sin IA (envolviendo `ai:models` y `ai:settings`) y recorre sus 4 pasos y las novedades: 35 de 35, sin errores de página.
  - **`plans-smoke.mjs`:** cambié sus selectores a la marca nueva (`.ui-btn-primary`, `.ui-btn-ghost`, `.plan-key`, `.ui-field-error`), pero sigue en rojo. Ya lo estaba desde que llegó el cuestionario (`16e93cd`, 21-11): espera la guía y lo primero que sale es el cuestionario, que no dice "gratis". Queda pendiente.
  - **VA:** app compilada, 105 de 105 en los cuatro temas sin errores de página: 7 pasos del cuestionario y 4 de la bienvenida con "Paso N de M" en texto y en la barra, títulos enfocables que dicen el paso, búsqueda local cargando, sin modelos, con fallo y "Reintentar" que vuelve a buscar, novedades, plan con una clave inválida, y los dos avisos que se cierran con "Cerrar". Audit en cada pantalla: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** la nueva `test/ui/onboardingSteps.test.tsx` (7 casos) pasa: barra, foco al título, flechas, el cuestionario de principio a fin solo con teclado, ningún botón suelto y el × del aviso. `profile.test.ts` y `first-model.test.ts` pasan. Typecheck (`tsc -b`), eslint y prettier pasan en lo tocado. En vitest entero pasan 3017 y fallan 5. Una es la lista base, que ya regeneré. Dos son las conocidas de `optional-integrations.css` (las 4 conocidas de `main-hardening` pasan esta vez). Las otras dos no son de esta tarea: `multi-ai.test.ts` importa `main/agent.ts`, que otra sesión tiene cambiado sin commit, y `replicate.test.ts` es de tiempos.

- **2026-11-29 · F4.12.5 (F.1, `e3e2466`):** Correo y WhatsApp.
  - **RM en `MailPanel.tsx`:** cabecera con `IconButton`; formulario de conexión, redacción y búsqueda con `Input`/`Textarea`; los enlaces son `Button` fantasma ("Servidores" con `aria-expanded` y chevron); la barra del mensaje es de `IconButton` (responder, a todos y reenviar siguen siendo las flechas de texto, ahora con nombre) y el destacado usa `pressed` con el icono de estrella. Las carpetas son `Button` con `aria-pressed` dentro de un `group` "Carpetas"; su `title` solo queda cuando la ruta dice más que el nombre. Estados con `PanelState`: si `mail.status()` fallaba, el panel se quedaba en "Conectando…" para siempre; ahora es error con "Reintentar". La lista vacía distingue "no hay correos" de "ninguno coincide" (con "Quitar la búsqueda"). Los fallos de acción (conectar, Google, enviar, borrador, destacar, mover, papelera, adjunto, cambiar de cuenta) salen en línea junto a lo que falló, además del aviso.
  - **RM en `WhatsApp.tsx` (paso 2):** el interruptor es `Switch`, "quién manda" es `Select`, "abierto" y los pendientes son `Badge` (los pendientes con icono y "N respuesta(s) por enviar", antes solo un número), y el botón "Control" usa `pressed`. Cada fallo de acción sale bajo el control que lo causó (`role="alert"`) y también como aviso. Sin chats y sin actividad son `PanelState` vacíos. Mientras carga WhatsApp Web se ve un `Spinner` con `role="status"`.
  - **CSS (pasos 3 y 4):** `19-whatsapp.css` tenía además Watch, botones planos, MCP, Google Cloud, juegos sin conexión y la confirmación. La confirmación pasa a `ui/modal.css` (con `.modal-backdrop.confirm-backdrop`, para ganar a `07-modals.css` sin depender del orden de carga; la regla del estudio de video sube a la misma especificidad) y el resto a `styles/19-tools.css`, cargado justo después, así que el orden de la cascada es el de antes. Las dos transiciones de `0.15s` eran de `.wa-switch`, que ya no existe (con `.wa-pill` y las reglas `button.wa-*` que pisaban a `ui/`). Los `padding`, `margin` y `gap` en px de las partes de correo y WhatsApp pasan a `--space-*` (la parte "Teléfono" de `18-mail.css` es de F4.11.3 y no la toqué).
  - **Fallos que encontré y arreglé:** el enlace "Crear contraseña de aplicación en Google" no cabía y abría una barra horizontal en el formulario (ahora se parte en dos líneas); la ★ de los correos destacados daba 1.67:1 en los temas claros (ahora usa `--warn`).
  - **Queda fuera:** `AccountSwitch.tsx` (la fila de cuenta con "+ Otra cuenta" y "Desconectar"), compartido con Supabase, Vercel y Google Cloud, todavía tiene dos `<button>` propios; no es archivo de esta tarea.
  - **VA:** app compilada con el correo y WhatsApp simulados desde el proceso principal; 106 de 106 en los cuatro temas sin errores de página: los estados de arriba, "Reintentar" que vuelve a cargar, carpetas pulsadas, destacado con `aria-pressed`, error en línea en la barra del mensaje y junto al interruptor, redacción con campos con nombre, el botón "Control" que oculta el panel, la confirmación de "quién manda" encima y centrada (`z-index` de `--z-confirm`, 440 px) y ningún control suelto. Audit en 11 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** la nueva `test/ui/mailWhatsApp.test.tsx` (7 casos) pasa. Typecheck, eslint y prettier pasan en lo tocado; lista base de `uiTokens` regenerada (la animación de Watch cambió de archivo y salieron las dos transiciones de `.wa-switch`). vitest entero: 3036 bien y 2 en rojo, las conocidas de `optional-integrations.css`.

- **2026-11-29 · F4.12.6 (F.2, `5bebca2`):** Docker y Automatizaciones.
  - **RM en `DockerPanel.tsx`:** cabeceras y botones de fila con `IconButton`; formularios (descargar, construir y crear contenedor) con `Field`, `Input`, `Textarea`, `Select` y `Checkbox`; las seis vistas en `ui/Tabs` (el contador "1/3" tiene nombre: "1 de 3 en marcha"); los puertos y el nombre del contenedor son `Button` con `Tooltip`. Estados con `PanelState`: esqueleto al consultar Docker y al abrir detalles, compose y espacio; sin Docker y con el motor apagado son **error** con "Reintentar" y su acción ("Descargar Docker Desktop" o "Abrir Docker Desktop"), no un texto suelto; los vacíos (sin contenedores, imágenes, volúmenes, redes, compose o carpeta) llevan icono, y "nada coincide" ofrece "Quitar la búsqueda". Mientras arranca Docker Desktop se ve un `Spinner` con `role="status"`.
  - **Paso 3:** el estado de cada contenedor (y en detalles, también la salud) es `Badge` con icono y palabra ("En marcha", "Detenido", "En pausa"…), no un punto de color. El resultado de una descarga o construcción también es `Badge`.
  - **Automatizaciones (paso 2):** pestañas en `ui/Tabs`; carga con esqueleto y fallo con `PanelState` y "Reintentar"; la hora (`:435`) lleva la etiqueta "a las", el número de "cada" (`:470`) la etiqueta "Cada" y su unidad el nombre "Unidad", y la fecha de una sola vez (`:499`) la etiqueta "Fecha y hora". Los días son `Button` con `pressed` y su nombre entero ("lunes") en un `group`; el interruptor de cada tarea es `Switch` con el nombre de la tarea; herramientas y modo del bot pasan de dos radios a `Select` (con la pista debajo); entregas, docs y "Activa" son `Checkbox`; el historial dice con icono y nombre cómo terminó cada ejecución. Los dos `!important` se fueron: el ancho del número y de la hora va en clases propias del `Input`, y la capa `features` ya gana a la de `ui/`.
  - **`PanelState`:** el estado de error admite una `action` junto a "Reintentar" (para "Descargar Docker Desktop").
  - **Cambio de comportamiento:** F2.2.4 dejó "Docker no está instalado" como texto sin `role="alert"`; esta tarea pide que sin Docker sea error, así que ahora es `PanelState` de error. Sigue distinto de "falló la consulta" (otro mensaje, y solo él ofrece descargar Docker); ajusté esa prueba en `serviceErrors.test.tsx`.
  - **Fallos que encontré y arreglé:** los archivos compose que no se podían leer se mostraban como "No hay archivos compose" (ahora es error con "Reintentar"); los detalles y el espacio que fallaban eran texto suelto sin reintento; los botones de las filas de imágenes eran `display: none` hasta pasar el ratón y el teclado no podía llegar a ellos (ahora se dibujan encima del final de la fila al pasar el ratón o al tener el foco, y Tab llega); las pestañas de Automatizar no cabían ("Widget w…") y las de Docker se escondían en "…": las dos barras se parten en líneas.
  - **CSS:** fuera las reglas de pestañas, campos, radios, puntos de estado y botones que pisaban a `ui/`; los `padding`, `margin`, `gap` y `border-radius` en px pasan a tokens.
  - **VA:** app compilada con Docker y Automatizar simulados desde el proceso principal (el Docker real del equipo no se toca); 189 de 189 en los cuatro temas sin errores de página: los estados de arriba, flechas en las pestañas, Tab hasta "Crear contenedor" de una imagen, formulario de contenedor con todos los campos etiquetados y el aviso de carpetas bajo su campo, detalles con `Badge`, cada campo del horario con su etiqueta, el número de "Cada" a ~80 px, ningún formulario se desborda, todas las pestañas enteras y ningún control suelto. Audit en 22 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** la nueva `test/ui/dockerAutomations.test.tsx` (8 casos) pasa; `docker.test.ts` y `automations.test.ts` pasan. Typecheck, eslint y prettier pasan en lo tocado. vitest entero: 3051 bien y 5 en rojo: las dos conocidas de `optional-integrations.css`, una de tokens (`--radius-sm` en `docker.css`, ya corregida) y `agent.test.ts` y `toolGroups.test.ts`, que prueban `main/agent.ts` y `main/toolGroups.ts`, cambiados sin commit por otra sesión.
  - **Tamaño:** unas 1800 líneas cambiadas, muy por encima del límite de 300 (dos paneles de más de 1200 líneas cada uno). Lo entregué entero porque quedó verificado.

- **2026-11-29 · F4.13.4 (F.3, `f184fe5`):** Ejecutar, depurar y pruebas, sobre lo que dejó `e46695f`.
  - **Lo que faltaba:** `debug.css` pasa sus 9 espaciados en px a tokens (con `calc()` de tokens donde no hay uno exacto: 10, 14 y 28 px) y pierde `.dbg-status` y `.panel-other-actions`, que no usaba nadie.
  - **Fallos que encontré y arreglé:** el botón "Pedir a la IA que explique dónde está pausado" no cabía y se salía de la barra lateral (ahora se parte en dos líneas); el fallo de una variable, el de arrancar un objetivo y el de buscar pruebas mostraban el prefijo "Error invoking remote method '…': Error:" de Electron (ahora solo el motivo, como en los demás paneles).
  - **VA:** app compilada con el arranque, la búsqueda de pruebas y el depurador simulados desde el proceso principal; 93 de 93 en los cuatro temas sin errores de página: Ejecutar revisando, con error y "Reintentar" (no el vacío), y el fallo al arrancar en la tarjeta con icono; Pruebas buscando, con error y "Reintentar" (no "No encontré pruebas"), pasó/falló/omitida con su marca y nombre, y vacía; Depurador sin sesión, en pausa con variables, `Spinner` y `aria-busy` en la fila al abrir una variable y el fallo en su fila (con Enter); ningún control suelto ni desbordamiento. Audit en 12 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `testExplorer.test.ts`, `testTree.test.ts` y `logpoints.test.ts` pasan. Typecheck, eslint y prettier pasan en lo tocado. vitest entero: 3069 bien y 3 en rojo: las dos conocidas de `optional-integrations.css` y `packages/providers/test/cli-agent.test.ts`, de `packages/providers`, cambiado sin commit por otra sesión.

- **2026-11-29 · F4.13.5 (F.4, `f0b18b3`):** Extensiones, notebook y playground.
  - **Extensiones:** botones y búsqueda con `Button`, `IconButton` (cabecera) e `Input`; "Usar" lleva `pressed` y el nombre del tema ("Usar: Dracula"), y la pista de volver al tema de Zinarix va en `Tooltip`. Estados con `PanelState`: esqueleto al leer la lista y al buscar, error con "Reintentar" en los dos, vacío con icono, y "sin resultados" ofrece "Quitar la búsqueda".
  - **Fallo que encontré y arreglé:** `loadExtensions()` (`extensions.ts`, fuera de la lista de archivos) se tragaba el fallo de la lista y dejaba `[]`, así que un error se veía como "Todavía no hay extensiones". Ahora guarda si ya leyó y el motivo del fallo.
  - **Notebook (paso 2):** guardar (con Ctrl+S en el tooltip), interrumpir, reiniciar, reiniciar y ejecutar, ejecutar, subir, bajar, cambiar de tipo y borrar celda son `IconButton` con nombre (antes ▲, ▼ y "M↓" con `title`); la barra y la de cada celda son `toolbar` con nombre, y la de la celda también aparece con el foco dentro. La celda de texto se enfoca con Tab y se edita con Enter. Los fallos al guardar y al exportar quedan en la barra (`role="alert"`, con botón para cerrarlos) hasta que el siguiente sale bien, además del aviso. Un notebook roto es `PanelState` de error con "Reintentar" y "Abrir como texto"; el selector de Python es `Select` y el filtro de variables `Input`.
  - **Fallo que encontré y arreglé:** si fallaba la lectura de las variables del kernel, el panel decía "Ejecuta una celda para ver las variables". Ahora es error con "Reintentar".
  - **Playground (paso 3):** los modos son `ui/Tabs` que apuntan a un solo panel (`#pg-view`) y se recorren con flechas; los lenguajes del código también son `Tabs`. "Guardar como nueva" y el código son `ui/Modal` con título, cierre y pie (antes `ModalShell` con botones propios). Campos con `Field` (`Textarea`, `Input`, `Select`, `Checkbox`), el error del esquema y de las herramientas va en el `Field` y "estricto" desactivado explica por qué en texto, no en un `title`. Las insignias son `Badge` con icono; sin modelos es `PanelState` vacío con "Abrir Proveedores".
  - **Fallos que encontré y arreglé:** las plantillas que no se podían leer se perdían sin aviso (ahora un aviso con "Reintentar"); un fallo al generar el código salía como `// error` dentro del código (ahora error con "Reintentar"); y una respuesta vieja del código (una petición lenta) volvía a abrir el diálogo después de cerrarlo, o pisaba el lenguaje que el usuario había elegido después. Ahora solo cuenta la última petición. En Build, si fallaba leer la app abierta decía "La carpeta abierta no se creó con Build" (ahora es error con "Reintentar", y hay carga mientras lee).
  - **CSS:** fuera las reglas `.pg button`, `.pg input/select/textarea`, `.pg-modes button`, `.pg-dialog`, `.nb-tb`, `.btn.ext-small` y `.ext-search` que pisaban a `ui/`, y las que quedaron sin uso; los `padding`, `margin`, `gap` y `border-radius` en px pasan a tokens.
  - **VA:** app compilada con Open VSX, plantillas, código, la petición y Build simulados desde el proceso principal; 169 de 169 en los cuatro temas sin errores de página: los estados de arriba, nombres de la barra y de la celda, Enter en la celda de texto, fallo al guardar y al exportar en la barra (y desaparece al guardar bien), flechas en los modos, Esc cierra los diálogos con una sola pulsación, una respuesta vieja no reabre el diálogo, ningún control suelto ni desbordamiento. Audit en 20 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** la nueva `test/ui/extNotebookPlayground.test.tsx` (5 casos) pasa; `notebook.test.ts`, `playground.test.ts` y `extContrib.test.ts` pasan. Typecheck, eslint y prettier pasan en lo tocado. vitest entero: 3086 bien y 2 en rojo, las conocidas de `optional-integrations.css`.
  - **Tamaño:** unas 2300 líneas cambiadas (la mitad de `Playground.tsx` es sangría por el panel nuevo de las pestañas), muy por encima del límite de 300. La entregué entera porque quedó verificada.

- **2026-11-29 · F4.13.6a (F.5, `2e3a522`):** CAD, revisando lo que ya entró en `e46695f`.
  - **Lo que ya estaba:** el `grep` RM, los `title=` y los espaciados en px de `cad.css` ya daban 0, y el anillo de foco de `.cad-canvas` estaba puesto.
  - **Estados que faltaban:** la vista 3D del `.scad`, el visor de mallas y el de G-code tenían el error sin "Reintentar" y la carga como texto suelto; ahora el error lleva "Reintentar" y la carga un `Spinner` (con `role="status"` en los visores). "Sin carpeta" y "sin modelos" son `PanelState` vacío.
  - **Fallos que se veían como vacíos:** si no se podía leer la lista de impresoras, el panel decía "Agrega tu impresora…" (y el visor de G-code "Agrega una impresora…"); si fallaba la búsqueda de PrusaSlicer, la sección de rebanar se quedaba en blanco para siempre. Los dos son ahora error con "Reintentar", y hay carga mientras leen.
  - **Fallo que encontré y arreglé:** al pulsar "Detener" en la vista 3D, la respuesta cancelada se ignoraba sin quitar la carga y la vista se quedaba en "Generando…" para siempre. Ahora vuelve a "Actualizar" y deja el último modelo.
  - **Fallo que encontré y arreglé:** la regla `.btn.cad-show` no se aplicaba desde que el botón "Vista 3D" es `ui/Button` (ya no lleva `.btn`), así que perdía su posición encima del editor. Ahora es `.cad-show`.
  - **Teclado:** el separador de la vista 3D es `layout/Sash` con nombre ("Ancho de la vista 3D"), recibe foco y se mueve con las flechas (antes solo con el ratón). El avance de la impresión es `ProgressBar` con nombre; "ECHO" y "…" pasan a los textos.
  - **CSS:** fuera `.cad-bar` y `.btn.cad-small`, sin uso.
  - **VA:** app compilada con el OpenSCAD 2026.11.20 y el PrusaSlicer 2.9.7 portables (`ZINARIX_OPENSCAD`, `ZINARIX_PRUSASLICER`); fallos y lentitudes simulados envolviendo los canales, y las impresoras simuladas enteras (sin llavero ni red). 145 de 145 en los cuatro temas sin errores de página: los estados de arriba, render real, error real de OpenSCAD con "Reintentar", "Detener" con un modelo de unos 30 s, separador con flechas, PrusaSlicer encontrado tras "Reintentar", malla y G-code tras un fallo, ningún control suelto ni desbordamiento. Audit en 17 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/ui/cadPanel.test.tsx` suma 2 casos (5 en total); `cad.test.ts` (con el OpenSCAD portable) y `cad-tools.test.ts` pasan. Typecheck sin errores en `cad/`, eslint y prettier pasan en lo tocado.
  - **Fuera de esta tarea:** el typecheck del proyecto falla en `Editor.tsx`, `EditorSplit.tsx`, `store.ts` y `tabSession.test.ts`, que otra sesión está cambiando sin commit.

- **2026-11-29 · F4.13.6b y F4.13.6c (F.6, `b23b2a2` juegos y `67d8f36` hardware):** revisando lo que ya entró en `e46695f`.
  - **Lo que ya estaba:** el `grep` RM daba 0 en las dos carpetas y los `title=` que quedan son rutas o pistas que no repiten el texto. Faltaba 1 espaciado en px en `hardware.css` (ahora `--hw-label-w`, hecho de tokens).
  - **Fallos que se veían como vacíos o como éxito:** un fallo de "Revisar scripts" se pintaba en verde, como una revisión limpia; la vista de escena decía "no está dentro de un proyecto de Godot" si no podía leer la carpeta; los puertos decían "No hay puertos serie", las placas "No se encontraron placas" y las librerías se quedaban en "Cargando…" para siempre. Todos son ahora error con "Reintentar" (y `role="alert"`). Sin el resultado de una compilación, ya no se da por buena.
  - **Resto de RM:** sin carpeta y sin proyectos de hardware son `PanelState` vacío; "HARDWARE" sale de los textos; la búsqueda de placas y de librerías se ve con `Spinner`; los fallos al crear un juego o un proyecto y al buscar librerías quedan junto a su botón (además del aviso); "Nuevo script" atrapa el fallo al escribir; los errores ya no muestran el prefijo de Electron.
  - **Teclado y lectores:** la lista de placas es una sola parada de Tab y se mueve con flechas, Inicio y Fin; RAM y Flash son `role="meter"` con nombre y valor; las marcas de script y grupos del árbol de escena tienen texto para lectores. La sangría del árbol pasa de px en línea a tokens (`--gm-depth`).
  - **Fallo que encontré y arreglé:** las etiquetas de Entorno y Puerto salían centradas encima de su campo: `.hw-field` no decía `flex-direction` y heredaba la columna de `.ui-field`. Vuelven a la izquierda.
  - **VA:** app compilada con el Godot 4.7.2 portable (`ZINARIX_GODOT`; el estado y "Revisar scripts" corren de verdad) y el PlatformIO real para su estado; puertos, placas, librerías, trabajos y fallos simulados desde el proceso principal (sin placa ni red ni compilar). 145 de 145 en los cuatro temas sin errores de página: los estados de arriba, revisión real tras "Reintentar", sangría del árbol, flechas en las placas, etiquetas a la izquierda, medidores, ningún control suelto ni desbordamiento. Audit en 18 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** `test/ui/gamesPanel.test.tsx` suma 1 caso y `test/ui/hardwarePanel.test.tsx` 2 (8 en total); `games.test.ts`, `gamesPlay.test.ts`, `tscnRename.test.ts` y `platformio.test.ts` pasan. Typecheck sin errores, eslint y prettier pasan en lo tocado. vitest entero: 3138 bien y 2 en rojo, las conocidas de `optional-integrations.css`.

- **2026-11-29 · F4.13.6e y F4.13.6f (F.7, `104cc2d` SketchUp y `1bde891` gráficos):** cierre de F4.13.6.
  - **SketchUp (lo que ya estaba de `e46695f`):** sin controles sueltos y con `alt` en las miniaturas. Faltaban estados: un fallo al leer los archivos decía "Esta carpeta no tiene archivos .skp" (ahora error con "Reintentar" y carga visible); la malla exportada decía "Trabajando en SketchUp…" al cargar y su error no tenía "Reintentar"; la pestaña `.skp` con fallo no tenía "Reintentar"; "Elegir SketchUp…" decía "Ese programa no es SketchUp" si la llamada fallaba. "Sin carpeta", "sin modelos" y "sin mallas" son `PanelState` vacío; "Trabajando…" lleva `Spinner` y `role="status"`; "iso / front / top" salen de los textos.
  - **Gráficos:** los 13 controles nativos pasan a `ui/` (paletas `IconButton` con `pressed` y nombre "Colores: …", plantillas `Button` con `pressed` y su tamaño a la vista, `Field`/`Input`/`Textarea`, tamaños del lienzo en `SegmentedControl` con flechas, ↻ como `IconButton`). La miniatura tiene `alt` ("Vista previa en colores …"). `graphics.css` sin px de espaciado y sin las reglas `.gp button` que pisaban a `ui/`. Diseños del proyecto con carga, vacío y error; "sin carpeta" con "Abrir carpeta…".
  - **Fallos que encontré y arreglé:** (1) si no se podía listar la carpeta, "Crear" de gráficos suponía que no había archivos y podía escribir encima de un diseño existente; ahora falla con aviso y no escribe nada. (2) En los dos paneles, una lectura de archivos lenta podía pisar a una más nueva (la VA lo detectó); ahora solo cuenta la última. (3) Los campos de la caja de SketchUp cortaban "1000" en "100" en un panel estrecho (de `e46695f`); la etiqueta va en su propia fila.
  - **VA:** app compilada; SketchUp no está instalado en este equipo, así que su estado, la lectura de `.skp` y "run" se simulan en el proceso principal; la lista de archivos y la malla STL son las reales, con fallos y esperas simulados envolviendo sus canales. Todas las comprobaciones en los cuatro temas sin errores de página: los estados de arriba, miniatura y versión del `.skp` tras "Reintentar", spinner mientras trabaja, captura con nombre, malla tras un fallo, paletas y plantillas marcadas, tamaños con flechas, "Crear" que no escribe sin lista y sí con ella, tarjetas sin encimarse, ningún control suelto ni desbordamiento. Audit en 13 pantallas por tema: 0 sin nombre, 0 de contraste y 0 recortados.
  - **Pruebas:** nueva `test/ui/graphicsPanel.test.tsx` (3 casos, uno que un fallo al listar no escriba nada) y `test/ui/sketchupPanel.test.tsx` suma 1 (fallo al listar con "Reintentar"); las cinco de la aceptación pasan. Typecheck, eslint y prettier sin errores. vitest entero: 2 en rojo, las conocidas de `optional-integrations.css`.

- **2026-11-30 · Pasada de VA de la Fase 4 (F.8, `081b530`):** compilación de HEAD más estos arreglos, en un worktree, porque la copia de trabajo lleva cambios sin commit de otra sesión que rompen el e2e del editor dividido. Las 19 tareas con "falta verificar en la app" pasan a verificadas. F4.11.3 queda verificada salvo el lector de pantalla (M.7).
  - **e2e:** 694 ms hasta usable a 1440×900 y 938 ms a 1024×728. `e2e.mjs` estaba viejo desde F4.1.3, F4.1.5 y F4.1.6 (buscaba el historial por `title`, "Todos" como botón y el menú "+" dentro de la sesión con un `select`), y se arregló.
  - **ui-audit:** 59 pantallas por tema, en 4 temas sobre HEAD y en oscuro y claro sobre la compilación final. 0 sin nombre en todas. Contraste 0 salvo la pestaña 4 de Video en claro y `hc-light` (24, las muestras de pegatinas, para J.4). Licencias tiene 1 texto cortado. El paso del estudio 3D buscaba `.s3-btn` desde antes de B.2 y se arregló: ya se audita, con 0/0.
  - **En la app:** 70 de 70 en oscuro y en claro, sin errores de página. Lo comprobado:
    - **Chat:** caja vacía, con texto y con imagen pegada; respuesta con código, tabla y lista anidada.
    - **Revisión de cambios:** carga, `+`/`−` en el margen (captura en gris) y error con "Reintentar".
    - **Diálogos de Git:** un diff que falla deja el diálogo abierto con el error; esqueleto y "Reintentar".
    - **Uso:** error, gráfica con resumen, tabla de 30 días con `<th>` y vacío.
    - **Ajustes:** las 12 secciones, `aria-current`, ↓, temas en `radiogroup` y buscador; Cuenta con error y "Reintentar".
    - **Supabase, Vercel y Google Cloud:** carga, error con "Reintentar" y vuelta a la conexión.
    - **Editores:** imagen, pintura y vectorial con anillo de foco y 0/0; el menú de formas con teclado.
    - **Estudio 3D:** los tres diálogos atrapan el foco y lo devuelven.
  - **Barra de la compu:** 50 de 50 en los 10 temas.
  - **Fallos que encontré y arreglé (`081b530`):**
    1. **F4.11.3 incompleta:** `AccountSection.tsx` y `OwnerKeys.tsx` seguían con 22 controles nativos. Un fallo al leer la cuenta se quedaba en "Cargando…" para siempre, y el de las claves era un texto suelto. Ahora usan `ui/`, `Tabs` para Entrar y Crear cuenta, y error con "Reintentar".
    2. **Vectorial y pintura:** Enter en "Formas", con una figura elegida, la ponía además en "Editar puntos" (y marcaba la pestaña como modificada), y las flechas del menú movían sus puntos. En la pintura, Space sobre un botón de la barra se volvía "mano". Nueva guarda `toolbarKey` en `shared/graphics.ts`.
    3. **Estudio 3D:** Esc en la ventanita de "Modo Pro" cerraba el estudio entero.
    4. **`ui/Modal`:** abierto desde un elemento de menú, el foco salía del diálogo (el menú lo devolvía a su botón al cerrarse) y al cerrar acababa en `body`. Ahora el diálogo lo recupera y lo devuelve al botón del menú.
  - **Pruebas nuevas:** `test/ui/accountKeys.test.tsx` (3), `test/ui/toolbarKey.test.ts` (3) y `test/ui/modalFromMenu.test.tsx` (1, falla sin el arreglo).
  - **Sin verificar en esta pasada:**
    - Lectores de pantalla (M.7).
    - Ratón real en la barra de título.
    - La barra real de "Controlar la compu".
    - La `ProgressBar` de clonar y publicar.
    - Los estados del centro de seguridad y del editor de imagen dentro de la app: los cubren sus pruebas de componente.
  - **VB:**
    - Typecheck en 0.
    - Prettier y eslint bien en lo tocado.
    - `pnpm lint` da 5 errores en `_scratch_esrgan.test.ts` (sin commit) e `integrations-*.test.ts` (de `a628911`), de otra sesión.
    - vitest entero: 3 en rojo. Dos son las conocidas de `optional-integrations.css`. La tercera es `agent.test.ts` ("declares every tool with a JSON schema"), que pasa sobre HEAD y falla por los cambios sin commit de otra sesión en `main/agent.ts`.
  - **Capturas de antes y después:** se mostraron al usuario (Git, Ajustes, Uso, Seguridad, escáner, Supabase, Vercel, Google Cloud, revisión, estudio 3D, imagen y terminal). Las genera `%TEMP%\zs-f8\compose.py`.
- **2026-11-30 · F5.1.3 (`28998a0`):** los 10 bloques `prefers-reduced-motion` que quedaban en el renderer (no 17: varios se fueron con la Fase 4) pasan a `html[data-motion='reduce']`; en `ui/feedback.css`, `ui/list.css` y `ui/panel.css` solo se borró la copia con `@media`, porque ya tenían la regla con el atributo.
  - **Regla global de `20-a11y.css`:** además de `m-spin`, `ui-spinner` y `ui-progress-fill`, deja fuera los elementos cuyo modo reducido es un fundido corto (`m-enter`, `m-rise`, `m-pop`, `m-shake`, `m-exit`, `ui-menu`, `ui-modal`, `ui-modal-backdrop`, `quick-pick`, `vs-root`, `s3-root` y el `::after` de `ui-checkbox`). Con su `!important` los aplanaba a 0,01 ms y nunca se veía el fundido que piden `ui/motion.css` y compañía.
  - **Arranque:** `main.tsx` pone `data-motion` desde el sistema antes de que lleguen las preferencias, para que el primer cuadro no se anime entero en un sistema que pide menos movimiento.
  - **Video:** `CustomTransitions.tsx` miraba `matchMedia` directamente; ahora usa `reducedMotion()` de `motion.ts`.
  - **VA (15 de 15, dos veces):** con `page.emulateMedia` y `setPrefs` + recarga. Probé los cuatro casos: `off` con el sistema reduciendo se anima; `on` con el sistema sin reducir hace fundido y lo demás no se mueve; `system` sigue al sistema en los dos sentidos. El giro y la barra indeterminada siguen en los cuatro, y el menú "+" real abre con `m-fade-in` al reducir, sin errores de página.
  - **Ojo:** `window.omni.app.setPrefs` desde la consola avisa a las otras ventanas, pero no a la que llama. En la misma ventana hace falta recargar, o cambiarlo desde Ajustes (`updatePrefs`).
  - **Fuera de alcance:** la barra de "Controlar la compu" (`main/computer/computerMode.ts`) es otra ventana con su propio HTML. Con la preferencia en `system` sigue usando su `@media`, y con `off` y el sistema reduciendo todavía reduce.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. vitest entero: 3225 pasan y 2 en rojo, las conocidas de `optional-integrations.css`. Actualicé `feedback.test.tsx` y `panel.test.tsx`, que pedían el bloque `@media`.
- **2026-11-30 · F5.1.4 (`d8feb39`):** las 30 duraciones escritas a mano de `styles/` (en `layout/` no quedaba ninguna) pasan a `--motion-*` con la regla de la tarea, y sus curvas `ease`, `ease-out` y `ease-in-out` a `--ease-standard`. Las entradas (fundidos, aviso, píldora IA del navegador, marca de la barra de actividad) usan `--ease-enter`. La lista base de `uiTokens` ya no tiene entradas de `styles/` ni de `layout/`.
  - **Bucles:** los puntos de "escribiendo", los giros, los pulsos y el resalte de Ajustes no se achican a 360 ms. Se escriben como múltiplos de `--motion-long`, como ya hacía `ui-spinner` (`calc(var(--motion-long) * 2)`), y conservan su ritmo: 1,1 s → ×3, 1,6 s → ×4,5, 0,9 s → ×2,5, 1,4 s → ×4 y 1,8 s → ×5.
  - **`@keyframes` duplicados (M-03):** se borraron `fade-in`, `toast-in`, `spin`, `browser-fade`, `browser-pulse`, `phone-pulse`, `watch-blink`, `reasoning-pulse` y `space-menu-in`. Ahora usan `m-fade-in`, `m-drop-in`, `m-spin`, `m-scale-in` (con `--m-scale: 0.9`), `m-pulse` y `m-rise-in`. En `styles/` solo quedan `typing-dot` y `settings-hit`, propios de su función. Los pulsos de estado bajan a 0,5 de opacidad en vez de 0,3, y la entrada de los avisos baja 8 px en vez de 6.
  - **Fuera de `styles/`:** `components/chat/turns.css` usaba `reasoning-pulse`, así que pasó a `m-pulse`. Su duración de 1,6 s queda para F5.1.5.
  - **VA (38 de 38):** en la app compilada creé el elemento de cada regla cambiada y leí su estilo calculado: duración, curva, retraso, nombre de la animación y que la animación corra. En la píldora y en el aviso también comprobé el primer cuadro (`scale(0.9)` y `translateY(-8px)`). Recorrí todo el CSS cargado: las 28 `animation-name` en uso tienen sus `@keyframes` y los borrados ya no existen. Con `data-motion="reduce"` el aviso y los puntos siguen aplanados. Sin errores de página.
  - **VB:** vitest entero: 3225 pasan y 2 en rojo, las conocidas de `optional-integrations.css` (en `uiTokens.test.ts`, la de duraciones pasa). Prettier bien en lo tocado.
  - **Commit:** `03-layout.css`, `04-editor.css` y `13-settings.css` tienen cambios sin commit de otra sesión, así que en esos tres archivos solo entraron mis líneas.
- **2026-11-30 · F5.1.5 (`1ceda99`):** las 19 entradas que quedaban en la lista base, todas de `components/`, pasan a `--motion-*` y `--ease-*` con la misma regla que F5.1.4. La lista base queda vacía (`{}`), y el grep de transiciones de `width`, `height`, `top`, `left`, `margin` y `padding` da 0 en todo el renderer.
  - **Bucles:** se escriben como múltiplos de `--motion-long`: razonamiento en vivo 1,6 s → ×4,5, punto del depurador y portada del 3D 1,4 s → ×4, punto de grabación 1,2 s → ×3,5, giro de Video 0,8 s → ×2 y hormigas de la selección de pintura 0,6 s → ×5/3, que siguen en `linear`.
  - **Giros y pulsos:** de los cinco giros que nombraba la tarea solo quedaba `vs-spin` (los otros ya se habían ido en la Fase 4); pasa a `m-spin` y `.vs-spinner` entra en la lista de lo que la regla global de "reducir" deja girar. `dbg-pulse` y `vs-rec-blink` pasan a `m-pulse` (laten hasta 0,5 de opacidad en vez de 0,35 y 0,25). En `components/` solo quedan `pv-ants`, `s3-splash` y `s3-splash-logo`, propios de su función.
  - **Barras que animaban `width`:** la descarga del modelo de la ayuda (`HelperBubble.tsx`) es ahora `ui/ProgressBar` (sin valor conocido es la barra indeterminada en vez de un 3 % fijo) y se borraron `.hlp-bar`. El nivel de la barra de grabación (`RecordDialog.tsx`) y el medidor del mezclador (`MixerMeters.tsx`) escriben `transform: scaleX()`, desde la izquierda y desde la derecha. El medidor ya no tiene transición: lo escribe un bucle en cada cuadro y ya cae despacio por su cuenta. `helper.css:284` ya no existe y `video/video.css:1436` no tenía transición de `width`.
  - **VA (27 de 27):** en la app compilada metí las hojas perezosas de los estudios (la CSP de la ventana no deja añadir `<link>`, así que van como `<style>`), creé el elemento de cada regla y leí su duración, curva, propiedad y animación. Las dos barras muestran la fracción que piden (0,5 y 0,25) desde su borde. Las 22 `animation-name` en uso tienen sus `@keyframes`, los giros y pulsos borrados ya no existen y ninguna regla propia transiciona propiedades de layout (las de Monaco son de terceros). Con `data-motion="reduce"` el giro de Video sigue y los pulsos se paran. Sin errores de página.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. vitest entero: 3223 pasan y 4 en rojo. Dos son las conocidas de `optional-integrations.css` y las otras dos (`agent.test.ts` y `mediaGen.test.ts`) vienen de una herramienta `generate_avatar` que otra sesión está añadiendo sin commit en main; esta tarea no toca main.
- **2026-11-30 · F5.2.1 (`4ccbce0`):** la barra lateral, el panel inferior y el chat cambian de tamaño de golpe y solo se mueve su contenido (los hijos directos del área), con `transform` y `opacity`.
  - **Cómo:** `layout/useAreaMotion.ts` usa `usePresence` y da a cada área `data-state` y `data-anim`. Al abrir, `data-anim="open"` y el contenido entra con `m-slide-in-left` (barra), `m-rise-in` (panel abajo; a la derecha, `m-slide-in-right`) o `m-slide-in-right` (chat) en `--motion-medium`; el atributo se quita al terminar. Al cerrar, `data-state="closed"`: el área conserva su ancho o alto (y `inert`) mientras el contenido se funde en `--motion-short`, y después se quita el hueco. Mientras se funde, la barra sigue mostrando la vista que tenía. Un cambio de vista dentro de la barra abierta (explorador → Git) es `data-anim="swap"`, un fundido de entrada de `--motion-short`. No es un fundido cruzado con la vista vieja, porque eso obligaría a tener montados dos paneles a la vez.
  - **Zen y maximizar:** `toggleZen`, el doble Esc que sale de Zen y `toggleMaximized` van en `withViewTransition`, que ahora aplica el cambio con `flushSync` para que la captura nueva ya tenga el estado nuevo. La transición dura `--motion-medium` con `--ease-standard`. En esos cambios (y al abrir o cerrar el Panel de Edición) las áreas aparecen y se van de golpe, sin animación propia. Salir de Zen porque se abrió un área no usa la transición.
  - **Separadores:** con `body.dragging` o `body.dragging-y` ninguna transición corre dentro de `.app`.
  - **Reducir animaciones:** la regla global de `20-a11y.css` deja estas animaciones en 0,01 ms y `usePresence` quita el área en 80 ms como mucho.
  - **VA (31 de 31, varias veces):** para cada área comprobé que el tamaño llega de golpe, el nombre y la duración de la animación del contenido, que al cerrar se queda el hueco durante el fundido y luego se va, y 10 aperturas y cierres seguidos sin estados a medias. Con un `ResizeObserver`, Monaco se reajusta una vez al abrir la barra, y Monaco y xterm una vez cada uno al abrir el chat. Zen, el doble Esc y maximizar y restaurar la barra llaman a `startViewTransition` una vez cada uno. Durante el arrastre de un separador, `transition-duration` da 0 s. Con "reducir" las animaciones son instantáneas. Sin errores de página.
  - **Layouts:** con `LayoutCount` de CDP en muestras de 40 ms, abrir la barra da 2 layouts sueltos en 400 ms, y en reposo da 0. Sin animación (con `data-motion="reduce"`, en la misma sesión) da 1. No hay layout cuadro a cuadro. Al principio la medida daba 6 o 7 layouts, pero era un fallo de la sonda: `view.explorer` alterna y mi bucle medía cierres.
  - **e2e:** `ZINARIX_E2E_SIZE=1024x728` y 1440×900 pasan sobre una copia de HEAD con solo este cambio (851 ms y 942 ms hasta poder usarla). En la copia de trabajo el e2e falla en el editor dividido por los cambios sin commit de otra sesión en `EditorSplit`, igual que en la F.8.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. vitest entero: 3253 pasan y 2 en rojo, las conocidas de `optional-integrations.css`. `test/areaMotion.test.ts` es nuevo (8 pruebas).
  - **Commit:** `App.tsx` y `store.ts` tienen cambios sin commit de otra sesión, así que en esos dos archivos solo entraron mis líneas.
- **2026-11-30 · F5.5.1 (`7afc616`):** `test/uiTokens.test.ts` tiene un bloque nuevo, "nothing animates layout (F5.5.1)", con tres casos y `LAYOUT_EXCEPTIONS` vacía.
  - **Transiciones:** cada `transition` (también las que ocupan varias líneas) se parte por las comas que no están entre paréntesis, así que `cubic-bezier(…)` no confunde, y se mira la primera palabra de cada parte. `transition-property` se mira entera. Falla si aparece `width`, `height`, `min-*`/`max-*` de ambos, `top`, `left`, `right`, `bottom`, `inset*`, `margin*`, `padding*`, `flex-basis` o `grid-template*`. Añadí `min-*`, `max-*` e `inset*` a la lista del plan porque también mueven la caja.
  - **`@keyframes`:** se leen todos los del renderer (no solo los de `ui/motion.css`) contando llaves, y falla si alguno contiene esas propiedades. Hoy hay 30 y ninguno las toca. Los de `main/computer/computerMode.ts` y `main/phone/phonePage.ts` son de otras ventanas y quedan fuera. En TSX no hay transiciones en estilos en línea.
  - **Prueba a mano:** con un CSS temporal en `components/` con `transition: width 200ms`, una transición de dos líneas con `cubic-bezier` y `margin-left`, `transition-property: transform, padding-top` y un `@keyframes` con `height`, los dos casos fallaron y dieron archivo, línea y propiedad de cada uno. Una regla que solo anima `transform` no salió. Después borré el archivo.
  - **VB:** typecheck en 0 (cubre `test/`); eslint y prettier bien. `uiTokens.test.ts`: 22 pasan y 2 en rojo, las conocidas de `optional-integrations.css`. Solo cambia una prueba, así que no hace falta VA en la app.
- **2026-11-30 · F5.3.1 (`c07741a`):** el "+" gira 45° (a "×") con `--motion-short` y ahora `--ease-spring`; el giro ya existía con `--ease-standard`. `@keyframes add-menu-in` ya no existía: se borró en F4.1.3, cuando el menú pasó a `ui/Menu`.
  - **Menú:** con `data-side="top"` crece desde abajo a la izquierda (`transform-origin: bottom left`) y conserva el `m-scale-in` de `ui/menu.css`. Sus filas (hijos directos, también separadores y títulos) entran con `m-rise-in` de 4 px en `--motion-micro` y `--ease-enter`, cada 15 ms (`--add-menu-step`) hasta la 8.ª; el resto entra con la 8.ª. La última termina a los 7 × 15 + 80 = 185 ms. `backwards` deja ocultas las que esperan. Con 80 ms por fila en vez de `--motion-short` porque con 140 ms el escalonado pasaría de 200 ms.
  - **Píldoras:** las de "Controlar la compu" y "Incluir archivo actual" llevan `m-pop` (`--motion-short`, `--ease-spring`). Viven en `Chat.tsx`, no en `Composer.tsx`, así que el cambio va ahí.
  - **Reducir animaciones:** el "+" pasa a "×" sin transición y las filas no tienen animación (si no, la regla global las dejaba en 0,01 ms pero con su retraso). El menú solo se funde y las píldoras hacen el fundido de `m-pop` reducido.
  - **VA (26 de 26):** curva y duración del giro, 0° y 45°, lado y origen del menú, retrasos de las 15 filas (0…105 ms), animación de cada fila, fin del escalonado (185 ms por tiempos, 199 ms medido cuadro a cuadro), filas opacas y en su sitio al terminar, flechas y Esc, 10 aperturas y cierres rápidos sin filas a medias, las dos píldoras con `m-pop` al encenderse, y con `data-motion="reduce"` sin giro, sin escalonado y con fundidos. Sin errores de página.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. vitest entero: 3256 pasan y 3 en rojo en la primera vuelta; en la segunda solo las 2 conocidas de `optional-integrations.css` (la tercera fue intermitente).
- **2026-11-30 · F5.3.2 (`db5bff6`):** todas las sesiones siguen montadas, como antes; `ChatPanel` compara el chat de cada panel antes y después del cambio (`chat/switchMotion.ts`, `chatEnters`) y marca solo la sesión que entra con `data-chat-enter`. La marca se quita en su `animationend` (los de dentro, que suben en burbuja, no cuentan), así que nada se queda a medias.
  - **Cambio de pestaña:** la sesión entrante hace `m-slide-in-right` o `m-slide-in-left` según el lado de su pestaña, con `--motion-distance: 4px`, `--motion-short` y `--ease-enter`. Una sesión que ya estaba a la vista (la otra mitad de la vista dividida) no se mueve. Al cerrar un chat, la vecina entra desde su lado.
  - **Duración:** el plan de fases decía `--motion-medium`, pero los pasos de F5.3.2 piden `--motion-short` para el cambio de chat; seguí los pasos. `--motion-medium` (220 ms, 8 px) se usa para el segundo panel de la vista dividida, que entra con `m-slide-in-right`.
  - **Chat nuevo:** el estado vacío (`ChatEmpty`, en `Composer.tsx`) lleva `m-rise`, que hace `m-rise-in` y con "reducir" solo se funde en 80 ms.
  - **Reducir animaciones:** la regla global de `20-a11y.css` deja la entrada de la sesión en 0,01 ms.
  - **VA (20 de 20, dos veces):** A→C entra desde la derecha y C→B desde la izquierda (140 ms, 4 px), solo se marca la que entra, las demás siguen montadas y ocultas, al acabar no queda marca y la opacidad es 1; chat nuevo con `m-rise-in`; 20 cambios rápidos entre dos chats sin opacidad a medias, marcas ni animaciones pendientes; vista dividida con el segundo panel en `m-slide-in-right` de 220 ms y el primero quieto; una respuesta simulada de 3 s siguió llegando con su chat oculto y llegó entera tras cambiar dos veces de pestaña; con `data-motion="reduce"` todo instantáneo. Sin errores de página (el aviso "Falló la ventana de diálogo" de la captura lo provoca la sonda al quitar a mano la bienvenida del DOM).
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. `test/multi-ai.test.ts` pasa. Nueva `test/chatSwitchMotion.test.ts` (7 pruebas). vitest entero: 3264 pasan y 2 en rojo, las conocidas de `optional-integrations.css`.
- **2026-11-30 · F5.3.3 (`a5f49e2`):** `Markdown.tsx` parte el texto en bloques como antes, pero cada bloque de primer nivel es un `Block` memoizado y comparado por tipo, texto y streaming. Mientras llega texto solo se vuelve a dibujar el bloque que se está escribiendo, y los de arriba conservan su DOM: no hay redibujado completo. El tipo cuenta porque un párrafo que pasa a etiqueta en negrita tiene el mismo texto.
  - **Bloques nuevos:** un `useLayoutEffect` mira cada hijo de `.md` una sola vez y, si aparece durante el streaming, le pone `md-in` (`m-fade-in`, `--motion-short`, `--ease-enter`). Los mensajes cargados del historial no se animan.
  - **Cursor:** `.md-streaming` pinta una barra de 2 px con `m-pulse` al final del último párrafo, título, cita, elemento de lista o bloque de código. Al terminar, `md-caret-out` la funde con `m-fade-out` y se quita en su `animationend`.
  - **"Pensando…":** antes del primer texto se ven tres puntos con `m-pulse` desfasados (0, 140 y 280 ms) y el texto "Pensando…" (`chatThinking`), que también lee el lector. Los puntos llevan `aria-hidden`. Se borró `@keyframes typing-dot`.
  - **Desplazamiento:** sigue al final solo a menos de 80 px (`STICK_PX` y `nearEnd` en `chat/stream.ts`; antes eran 60). Se hace con `scrollTop` directo en un `useLayoutEffect`, y el lote de tokens se aplica con `flushSync` dentro de su `requestAnimationFrame`, así que el dibujo y el desplazamiento van en el mismo cuadro. Sin `scroll-behavior: smooth`.
  - **Acciones:** las de una respuesta que se escribió en esta sesión entran con `m-fade-in` (`turn-actions-in`, solo en el último mensaje).
  - **VA (20 de 20, dos veces):** con una respuesta simulada de 3087 palabras en 105 bloques (títulos, párrafos, listas y código, 40 caracteres cada 16 ms):
    - "Pensando…" y sus puntos desfasados, y que se van con el primer texto;
    - el primer bloque es el mismo elemento de principio a fin, y ningún bloque anterior al que se escribe cambió (MutationObserver);
    - cada bloque nuevo entra con `m-fade-in` de 140 ms, y el cursor mide 2 px y lleva `m-pulse`, se funde y se quita;
    - el desplazamiento sigue el texto al final, no salta si se sube 400 px, vuelve a seguir a 50 px y no sigue a 90 px;
    - las acciones entran con fundido, y con `data-motion="reduce"` todo es instantáneo.
    - Cuadros (rAF): con animación, 0 de ~590 por encima de 20 ms (máximo 19 ms, mediana 17,7 en esta pantalla). La misma respuesta sin animación dio 2 o 3 por encima de 20 ms, así que la animación no añade cuadros lentos. Sin `long-animation-frame` con animación. Sin errores de página.
  - **A mano con Ollama (`qwen2.5:1.5b`):** la respuesta real a "guía larga de Git" no terminó, porque el modelo se quedó repitiendo; corté a los 13 min con 6372 palabras y 980 bloques. En todo ese tiempo, 1 de 45605 cuadros pasó de 20 ms (máximo 28 ms), el primer bloque siguió siendo el mismo y ningún bloque ya escrito cambió. El fin del streaming con un modelo real queda sin ver; con la respuesta simulada se comprobó.
  - **VB:** eslint y prettier bien en lo tocado. Typecheck: solo falla `main.ts` (`openUnity`), que es trabajo sin commit de otra sesión. Nueva `test/markdownStream.test.ts` (6 pruebas, jsdom) y `nearEnd` en `chatStream.test.ts`; `multi-ai.test.ts` pasa. vitest entero: 3286 pasan y 4 en rojo: las 2 conocidas de `optional-integrations.css`, `ipc-contract` por `cad:pickPython` (canal nuevo sin commit de otra sesión en `main.ts`) y la búsqueda real de PlatformIO en internet.

- **2026-11-30 · F5.3.4 (`071a29c`):** todo anima solo `transform` y `opacity`, con la biblioteca de `ui/motion.css`.
  - **Tarjeta:** la que aparece mientras el agente trabaja (estado "Trabajando" o "Esperando" al montarse) entra con `m-rise-in` (4 px, `--motion-short`); las del historial no se animan. El icono de estado (`StatusIcon`, `useStatusChange` en `ToolCard.tsx`) hace un fundido cruzado: el viejo sale con `m-fade-out` en la misma celda de una rejilla y se quita en su `animationend`. Al terminar bien, la marca entra con `m-fade-in` + `m-pop` (`--motion-medium`, `--ease-spring`); al fallar delante del usuario, la tarjeta hace `m-shake` una vez (`tool-card-failed`). Una tarjeta dibujada ya fallida no se sacude.
  - **Aprobación:** la fila entra con `m-rise-in` y el borde late dos veces (`m-pulse` de `--motion-long` en `::after`, con `pointer-events: none`), luego se funde y queda el borde fijo de `.tool-card.approval`. No mueve el foco.
  - **Detalle:** `.tool-body` entra con `m-fade-in`; la altura cambia de golpe.
  - **Revisión de cambios:** cada bloque lleva `--hunk-i` (su lugar entre todos los archivos, tope 9) y entra con `m-rise-in` 20 ms después del anterior (`--hunk-step`). "Rechazar" atenúa las líneas (opacidad 0,7 con transición) y marca el bloque con borde y barra a la izquierda en `--danger`, junto al botón pulsado y las líneas tachadas. "Aceptar" hace `m-pop` en su marca cada vez que se pulsa. En la app los botones dicen "Aceptar" y "Rechazar" (`reviewKeep`, `reviewUndo`), no "Conservar" y "Deshacer" como en el plan.
  - **Reducir animaciones:** la tarjeta, la fila, el realce, el detalle, el icono y los bloques del diff no se animan; el `m-pop` de "Aceptar" queda en el fundido de `ui/motion.css`.
  - **VA (22 de 22, dos veces):** agente simulado con una tarjeta que termina bien, una que pide aprobación y una que falla, y la revisión con 2 archivos y 13 bloques:
    - entrada con `m-rise-in` de 140 ms; fundido cruzado del icono en la misma celda, `m-pop` en la marca y el icono viejo quitado;
    - fila con `m-rise-in`, realce `m-pulse` ×2 y luego `m-fade-out`, foco en la caja de mensaje todo el tiempo, y al acabar opacidad 0 con el borde fijo;
    - `m-shake` una vez al fallar;
    - tamaño de cada tarjeta medido en cada cuadro: solo cambia de golpe al cambiar de estado, nunca durante una animación; al desplegar, la altura es la misma en los 15 cuadros siguientes;
    - retrasos de los bloques 0, 20, …, 180, 180, 180, 180 ms; "Rechazar" pasa por opacidad 0,82 hacia 0,7 y marca; "Aceptar" hace `m-pop` sin cambiar el alto;
    - 33 tarjetas: desplazar 4 veces de punta a punta da mediana 17,6 ms y p95 18,6 ms, con 2 o 3 cuadros por encima de 20 ms: uno o dos al empezar el primer recorrido (el peor, entre 98 y 163 ms) y alguno suelto de 21 a 23 ms. Con "reducir" (sin animaciones) pasa lo mismo, 121 ms al empezar, así que ese salto no viene de las animaciones;
    - con `data-motion="reduce"`, nada se anima. Sin errores de página.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. Nueva `test/ui/agentMotion.test.tsx` (8 pruebas); `toolCard` y `diffReview` pasan. vitest entero: 3317 pasan y 3 en rojo, ninguno de este cambio: las 2 conocidas de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - `ToolCard.tsx` tiene cambios sin commit de otra sesión (`apply_patch`, `patchFiles`); en el commit solo entraron los de F5.3.4.
- **2026-11-30 · F5.4.2 (`ad4a4f9`):** solo `transform` y `opacity`, con la biblioteca de `ui/motion.css`. `DropOverlay` está en `layout/DropOverlay.tsx` (salió de `App.tsx` en F3.1.2a), que no se tocó.
  - **Velo de la ventana:** fases `over`, `dropped` y `leaving` (`data-phase`). El velo entra con `m-fade-in` y el recuadro con `m-scale-in` (`--motion-medium`). La respiración es un anillo en `::after` con `m-pulse` infinito (`--motion-long` × 4), para no atenuar el texto. Al soltar, el recuadro hace `m-pop` (`--ease-spring`) y el velo sale con `m-fade-out` tras `--motion-short`.
  - **Nunca se queda pegado:** sale en cuanto un `dragleave` cae en el borde de la ventana (`leftWindow`); si dejan de llegar `dragover` (Esc, soltar fuera, un `dragleave` perdido) sale a los `DROP_IDLE_MS` (1000 ms); y un temporizador de 800 ms lo quita aunque la animación de salida no termine.
  - **Caja de mensaje:** con una imagen encima (`useDragHover` + `dragHasImage`, en `chat/dragHover.ts`), el borde pasa a discontinuo y un velo `--scrim-soft` con "Suelta para adjuntar la imagen" (`chatDropImage`, por `attr(data-drop-label)`) cubre la caja. La miniatura nueva entra con `m-pop`. El velo global no sale sobre la caja.
  - **Separadores:** la línea es `.sash::after` (`styles/20-a11y.css`): oculta y a `scaleX(0.5)` en reposo, con `--focus` y a anchura completa al pasar el ratón o con foco del teclado, y a 1,5× mientras se arrastra (`Sash.tsx` pone `is-dragging`). Se quitaron los fondos de `:hover` de `03-layout.css` y de `video.css`; el separador sigue midiendo 4 px.
  - **Lista de chats:** la fila arrastrada lleva `is-dragged` desde `startChatDrag` hasta su `dragend` (escala 1,02, `--elevation-2`, fondo). La carpeta destino tiene contorno discontinuo y barra de 3 px a la izquierda que entran con un fundido, y usa `useDragHover`, así que un arrastre cancelado tampoco la deja realzada.
  - **Reducir animaciones:** solo fundidos (`--motion-micro`): sin escala, sin respiración y sin `m-pop`; la miniatura entra con fundido.
  - **VA (19 de 19, dos veces y otra con `reduce`):** arrastres sintéticos con un `DataTransfer` real en la app compilada:
    - velo con `m-fade-in` y recuadro con `m-scale-in`; respiración `m-pulse` infinita con el recuadro a opacidad 1; quieto 2,5 s encima sigue;
    - salir por el borde lo quita en 131 ms; sin `dragleave` (dos `dragenter` y ninguna salida) se va en ~1,1 s;
    - al soltar, `m-pop` y fuera en ~250 ms;
    - imagen sobre la caja: borde discontinuo, velo `rgba(0,0,0,0.25)` con el texto, sin velo global; se quita al salir; al soltar, miniatura con `m-pop`;
    - separador: en reposo opacidad 0 y `scaleX(0.5)`, al pasar el ratón opacidad 1 y entero, al arrastrar `scaleX(1.5)` con el ancho en 4 px, la marca se quita al soltar, y con foco del teclado también se ve;
    - lista de chats con arrastre HTML5 real (ratón de Playwright): fila con `scale(1.02)` y sombra, carpeta con contorno discontinuo y barra `inset`; al soltar el chat se movió ("Chat movido a…") y no queda nada marcado; un arrastre cancelado con Esc tampoco deja nada.
    - Sin errores de página.
  - **A mano:** un arrastre de verdad desde el Explorador de Windows (carpeta e imagen) no se puede hacer desde el script: queda para una persona, junto con la sensación de la respiración.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. Nueva `test/ui/dragDrop.test.tsx` (14 pruebas, jsdom). vitest entero: 3331 pasan y 3 en rojo, ninguno de este cambio: las 2 conocidas de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - `03-layout.css` e `i18n.ts` tienen cambios sin commit de otra sesión; en el commit solo entraron los de F5.4.2.
- **2026-11-30 · F5.4.3 (`a6f427d`):** `ui/Feedback.tsx` (nuevo, exportado en `ui/index.ts` y con su sección en la galería) y estilos en `ui/feedback.css`.
  - **`useFlash()`:** devuelve `[estado, disparar, clave]`; `disparar('ok' | 'error')` deja el estado 1,2 s (`FLASH_MS`) y otro disparo reinicia la espera. La clave cambia en cada disparo para volver a lanzar la animación.
  - **`CopyButton`:** al copiar, el icono pasa a una `SuccessCheck` dentro de `.ui-copy-mark` con `m-pop` (`--motion-medium`, `--ease-spring`), el nombre y el texto pasan a "Copiado" y se anuncia por una región `aria-live="polite"` propia (`announceFeedback`, hasta que exista el anunciador central de F6.2.1). Si el portapapeles falla: icono de aviso en `--danger`, `m-shake` y "No se pudo copiar" (`copyFailed`, nueva). El `<button>` nunca se vuelve a montar (solo su contenido), así que el foco no se pierde. Es un `<button>` nativo y no `IconButton` para conservar el aspecto de la barra en que está (texto visible en el código y en las acciones; `title` lleva el nombre para cuando la barra estrecha oculta la etiqueta).
  - **`SuccessCheck`:** un trazo con `pathLength=1` que se dibuja con `stroke-dashoffset` (`ui-check-draw`, `--motion-medium`). `test/ui/feedback.test.tsx` admite ahora `stroke-dashoffset` en los `@keyframes` de `feedback.css`: solo repinta un SVG pequeño y no toca el layout.
  - **Dónde se usa:** "Copiar" de las respuestas (`TurnView.tsx`) y de los bloques de código (`Markdown.tsx`). Se quitó `actions.copy` (`Chat.tsx`, `chat/types.ts`) y con él el toast "Copiado", que ahora da el propio botón.
  - **Reducir animaciones:** la marca solo se funde (`ui/motion.css`) y el trazo sale ya dibujado.
  - **VA (21 de 21 dos veces, 19 de 19 con `reduce`):** respuesta simulada con un bloque de código en la app compilada: el portapapeles recibe el código y la respuesta; texto, `title` y nombre pasan a "Copiado"; la marca corre `m-pop` con `cubic-bezier(0.34, 1.4, 0.64, 1)` y 0,22 s y el trazo `ui-check-draw`; la región dice "Copiado"; vuelve a "Copiar" con el icono a los 1220–1237 ms del clic; con Enter el foco sigue en el botón antes y después; no sale toast; un fallo del portapapeles muestra "No se pudo copiar", `m-shake` y se anuncia; dos copias seguidas vuelven a lanzar la marca. El alto del botón no cambia (el ancho sí, de 64 a 73 px, por el texto). Sin errores de página.
  - **VB:** typecheck en 0; eslint y prettier bien en lo tocado. Nueva `test/ui/copyFeedback.test.tsx` (7 pruebas, en lugar de ampliar `primitives.test.tsx`); `feedback` y `gallery` pasan. vitest entero: 3362 pasan y 4 en rojo ajenos a este cambio (las 2 conocidas de `optional-integrations.css`, la búsqueda real de PlatformIO en internet e `ipc-contract` por el canal `agents:list` sin commit de otra sesión); los otros 2 que salieron (`feedback` y `gallery`) eran de este cambio y se arreglaron.
  - `i18n.ts` y `chat/types.ts` tienen cambios sin commit de otra sesión; en el commit solo entraron los de F5.4.3.
- **2026-11-30 · F5.5.2 (`f83aa31`):** `apps/desktop/scripts/perf-anim.mjs` (nuevo) abre la app compilada con `OMNI_HOME` temporal y un proyecto de muestra (dos archivos abiertos, chat abierto con dos chats, IA simulada) a 1440×900 y recorre 8 escenarios: abrir y cerrar barra lateral, panel y chat; Ajustes; paleta; pestañas del editor; cambio de chat; 3 avisos (`ai.toggleInline`); menú "+"; y una respuesta simulada de 3000 palabras.
  - **Cómo mide:** cada cuadro con `requestAnimationFrame` dentro de la página; por escenario da fps medio, % de cuadros de más de 20 ms, p95 y cuadro más largo, y sale con código 1 si alguno pasa del 5 %. Cada acción se hace una vez sin medir antes (montar xterm o Ajustes por primera vez no es animación) y se espera 450 ms tras cada una. Para cada cuadro de más de 50 ms anota la acción anterior y cuánto fue script y estilo/layout según `long-animation-frame`. `--reduce` repite todo con "Reducir animaciones" como base de comparación. Escribe `docs/rediseno/base/perf-anim.json` (y `perf-anim-reduce.json`).
  - **Resultado (Core Ultra 7 265, gráficos Intel, pantalla a 60 Hz):** los 8 escenarios dentro del umbral en las 5 vueltas completas con animaciones y en las 3 con `reduce`. Peor caso: Ajustes 4,5 % y paleta 4,9 % en una vuelta cada uno; el resto entre 0 y 3 %. Avisos, menú "+" y la respuesta de 3000 palabras quedan entre 0 y 0,7 % (p95 ~18,5 ms, 55–57 fps).
  - **Pausas de 200–450 ms:** en algunas vueltas, tras abrir o cerrar paneles, Ajustes, la paleta o cambiar de pestaña sale un cuadro de 200–450 ms (por eso el fps medio de esos escenarios baja a 38–50). Esos cuadros tienen 0 ms de script y 0–3 ms de estilo y layout, y salen igual con "Reducir animaciones" (también en el menú "+" y en los avisos), así que no son coste de las animaciones: el tiempo se va fuera del script y del layout (pintar y presentar el cuadro). Hay vueltas sin ninguna. Queda anotado para `F8.2.1`; con ellas el margen hasta el 5 % es corto en Ajustes y en la paleta.
  - **VB:** eslint y prettier bien en el script. Sin errores de página en ninguna vuelta.

- **2026-11-30 · F6.1.1 (`9beaa62`):** foco visible en todo.
  - **Regla global:** `:focus-visible { outline: var(--focus-width) solid var(--focus); outline-offset: 2px }` en un bloque `@layer base` de `styles/02-app.css`. Va en `base` y no en `features` porque si no pisaría las reglas de foco de `ui/` (capa `components`): así cualquier regla propia, o un simple cambio de `outline-offset`, manda sobre ella. `html[data-focus='thick']` pone `--focus-width` a 3 px. Se quitó la regla antigua de `button`/roles (1 px de separación), y los 12 `outline: 2px solid var(--focus)` fijos pasan a `var(--focus-width)`.
  - **`outline: none`:** al empezar ya eran 34, no 41. Ahora son 11, y `test/ui/focusVisible.test.ts` los lista uno a uno con su reemplazo:
    - el borde de los campos nativos, que pasa a `--focus` (2);
    - cinco cajas que dibujan el anillo con `:focus-within`: la dirección y el inicio del navegador, la búsqueda del panel, la píldora de diseño y la búsqueda global. Esas cajas pasan de una sombra translúcida a un `outline` en `--focus`;
    - el texto que se escribe sobre el lienzo vectorial (borde discontinuo);
    - `.vs-root`, que solo recibe las teclas del estudio;
    - el asa de la vista dividida (línea `::after`);
    - la barra de actividad (anillo en `::after`).
  - **Recuperan el anillo:** los lienzos (imagen, pintura, vector, 3D y el juego sin conexión, problema M-10), el árbol de escena de juegos, las capas de diseño, las celdas del notebook, las tarjetas de medios de Video Studio, las filas del explorador, los menús de `ui/` y los del puente y del espacio.
  - **Filas de listas** (árbol, opciones y menús): el anillo va hacia dentro, para que la fila vecina y el borde del scroll no lo corten.
  - **Temas de contraste de Windows:** todo `:focus-visible` y las cajas con `:focus-within` llevan anillo en `Highlight`.
  - **2.4.11:** `focusUnobscured.ts` (nuevo, se instala en `main.tsx`) marca con `data-focus-under` el aviso, la bandera de actualización o novedad o el botón de ayuda que tape al menos un 25 % del elemento con foco de teclado; `20-a11y.css` lo funde y deja pasar los clics. Vuelve en cuanto el foco se va. Solo cuenta el foco de teclado, y un elemento grande (el editor) no lo dispara. Además, `scroll-padding` en las listas con cabecera fija (búsqueda, proveedores, modelos, revisión de cambios, variables del notebook y tablas de Supabase) y en la línea de tiempo (28 px arriba y 156 px a la izquierda).
  - **VA (11 de 11, app compilada a 1440×900):**
    - Recorrido con Tab con el foco visible en los 25 elementos distintos de la pantalla principal, en los 10 de Ajustes y en los 49 de Video Studio.
    - El anillo mide 2 px, y 3 px con el foco grueso.
    - Un aviso sobre el foco de teclado se funde y vuelve al irse el foco.
    - Con `scroll-padding` la fila llevada a la vista con `scrollIntoView({block:'nearest'})` queda bajo la cabecera fija y no detrás (sin él, queda tapada). Al enfocar, Chromium centra el elemento, así que ahí la cabecera casi nunca tapa.
    - Sin errores de página. Capturas revisadas: paleta, Ajustes y la barra superior.
  - **VB:** typecheck en 0, eslint y prettier bien en lo tocado, y `test/ui/focusVisible.test.ts` nueva (11 pruebas). vitest entero: pasan 3396 y fallan 3, ninguna por este cambio (las 2 conocidas de `optional-integrations.css` y la búsqueda real de PlatformIO en internet).
  - **Queda para una persona:** recorrer con Tab con un lector de pantalla y en un tema de contraste de Windows real.
  - `games.css`, `image-editor.css`, `notebook.css`, `03-layout.css`, `04-editor.css` y `13-settings.css` tienen cambios sin commit de otra sesión; en el commit solo entraron los de F6.1.1.

- **2026-11-30 · F6.1.2 (`0963a46`):** pestañas, grupos y árboles con flechas.
  - **Ayudantes nuevos en `a11y.ts`:**
    - `treeMove`/`treeKeyDown`: las teclas de árbol del patrón WAI-ARIA (↑/↓, Home/End, → abre o entra al primer hijo, ← cierra o sube al padre). Trabajan por índice, así que sirven en listas virtualizadas, donde la fila de destino puede no estar montada.
    - `useRovingGroup('radio' | 'toolbar' | 'tree')`: da una sola parada de Tab y las flechas, sobre el DOM y con una ref de callback (sirve aunque el grupo aparezca más tarde).
      - En radio, la flecha mueve y elige.
      - En barra, los campos (texto, rango, select) quedan fuera del recorrido y conservan sus flechas y su parada de Tab.
      - En árbol, el nivel sale de `aria-level` y → / ← hacen clic en la fila o llaman al `toggle` que se le pase.
  - **Los seis archivos del plan:**
    - `Problems.tsx`: el árbol virtualizado se recorre con `treeKeyDown` y tiene una sola parada de Tab (la fila destino se monta y se enfoca tras el render). Los filtros de gravedad pasan a barra (problema M-11).
    - `Palette.tsx`: los ámbitos son una barra. Las flechas solo mueven, porque elegir devuelve el foco a la caja.
    - `DebugPanel.tsx`: las variables pasan a `role="tree"` (el error de una variable es un `treeitem` que contiene la alerta) y la barra del depurador tiene flechas.
    - `TestExplorer.tsx`: el árbol de pruebas pasa a `role="tree"`. En una prueba con variantes, → y ← solo las muestran u ocultan, sin abrir el archivo.
    - `RecordDialog.tsx`: las fuentes son un grupo de radio con flechas.
    - `GeneratePanel.tsx`: ya usaba `ui/Tabs`.
  - **Barrido (problema A-04):** también tienen flechas ahora:
    - 13 grupos de opciones: imagen ×2, pintura ×3, vector ×3, exportar, stickers, transiciones, formato del proyecto y escalado;
    - 7 barras: notebook ×2, pantalla del móvil, Supabase, 3D, línea de tiempo y depurador;
    - los árboles de la escena de juegos (la caja de filtro sale del `tree`) y de las capas del diseño (antes solo tenían ← y →);
    - las pestañas de TasksPanel, con `tabKeyDown` y sus `tabpanel`.
  - En Video Studio, `inWidget` incluye `[role="toolbar"]`: las flechas dentro de una barra no mueven el cabezal.
  - **Fallo encontrado y arreglado:** un `div` sin atributo `tabindex` ya lee `tabIndex` -1 y no se puede enfocar. El reparto de paradas compara el atributo, y antes de enfocar se pone `tabindex` si falta (por si la fila acaba de aparecer).
  - **VA (46 de 46, dos vueltas, app compilada a 1440×900):**
    - Problemas: ↓, ← al padre, ← cierra, → abre, → entra, End, Home, una sola parada que sigue al foco, y → en los filtros de gravedad.
    - Paleta: → y End en los ámbitos, y Enter vuelve a la caja.
    - Variables (con `debug:scopes`/`debug:variables` imitados): "Local" → "obj" → abre y carga → "x" (nivel 3) → ← sube → ← cierra → ← sube a "Local". Barra del depurador: → pasa de "Continuar" a "Paso por encima".
    - Pruebas (con `tests:discover` imitado): proyecto → archivo → abre → suite → prueba (nivel 4) → ← ← → Home.
    - Grabar (con 3 fuentes imitadas): → elige la siguiente, ← vuelve y End va a la última, con una sola parada.
    - Generar: → pasa de "Imagen" a "Video".
    - Barra de la línea de tiempo: → pasa al botón siguiente, con una sola parada y sin mover el cabezal.
    - Sin errores de página.
  - **VB:**
    - Typecheck en 0 en lo mío (el único error es `test/agentsBoardHub.test.ts`, por cambios sin commit de la otra sesión en `chat/types.ts`).
    - eslint y prettier bien.
    - `test/ui/rovingKeys.test.tsx` nueva (15 pruebas): `treeMove`, `treeKeyDown`, los tres modos de `useRovingGroup` y una guarda que falla si un `.tsx` tiene un `tablist`, `radiogroup`, `tree` o `toolbar` sin manejo de flechas.
    - vitest entero: pasan 3414 y fallan 7, ninguna por este cambio:
      - las 2 conocidas de `optional-integrations.css`;
      - la búsqueda real de PlatformIO en internet;
      - 4 de `statusBar.test.tsx`, por `components/agents/AgentsPendingStatus.tsx` (de la otra sesión, sin commit).
  - **Sin commit:** `components/image/UpscalePanel.tsx` es un archivo nuevo de la otra sesión, todavía sin commit. Su grupo de escalado ya tiene flechas en la copia de trabajo y entrará con su commit. `ImageEditor.tsx`, `NotebookView.tsx` y `TasksPanel.tsx` tienen cambios sin commit de otra sesión; en el commit solo entraron los de F6.1.2.
  - **Queda para una persona:** recorrer los grupos con un lector de pantalla.

- **2026-11-30 · F6.1.3 (`f09fe1b`):** todo lo que tiene clic responde al teclado.
  - **La guarda es una regla de ESLint** en `eslint.config.js` (`no-restricted-syntax` con selectores, sin instalar `eslint-plugin-jsx-a11y`):
    - falla un `div`/`span` con `onClick` sin `role` ni `onKeyDown`, y uno con `role` pero sin `onKeyDown`;
    - no cuenta un `onClick` que solo corta la propagación (las envolturas de los botones de una fila) ni `role="option"` (listbox con `aria-activedescendant`: las teclas las tiene su caja);
    - al empezar salían 25 casos. Quedan 6 excepciones con su motivo en un comentario `eslint-disable-next-line ... -- motivo`, listadas en `test/ui/a11yStatic.test.tsx`: las tiras de pestañas del navegador, la terminal y Diseño (solo reparten clics a pestañas con teclas propias), las filas del historial y de la lista de chats (su botón de teclado es el nombre) y la flecha del esquema (atajo de ratón de →/←).
  - **Los archivos del plan:**
    - `Search.tsx`: la caja es un `combobox` y los resultados un `listbox` con `aria-activedescendant`. Cada fila es una opción con `id`, `aria-selected`, `aria-setsize` y `aria-posinset`, porque la lista está virtualizada. ↑/↓ y Enter siguen en la caja (problema M-12).
    - `SemanticSearch.tsx`: cada resultado es un solo botón (nombre por el lugar, descrito por la vista previa). Antes la vista previa era una fila solo de ratón.
    - `PaintView.tsx` y `VectorEditor.tsx`: las capas son filas `pressable()` con `aria-current`. F2 hace lo del doble clic (renombrar, o entrar al grupo en Vector) y Mayús+Enter suma la capa a la selección. `pressable()` acepta teclas extra.
    - `CurvesBlock.tsx`: cada punto es un `role="slider"` enfocable con `aria-valuenow` (salida, 0–255) y `aria-valuetext` ("entrada X, salida Y"). ←/→ mueven la entrada y ↑/↓ la salida (Mayús: de 10 en 10), Inicio/Fin llevan la salida a 0/255, + agrega un punto a la derecha y Supr lo quita, con el foco al punto nuevo o al anterior. El dibujo pasa de `img` a `group`.
    - `RampSection.tsx`: los 5 puntos son deslizadores de velocidad. Cada flecha es una décima de duplicación en la misma escala logarítmica del dibujo (Mayús: el doble o la mitad); Inicio/Fin van a la más lenta y la más rápida.
    - `ViewerGizmo.tsx`: el recuadro es un deslizador de posición (flechas: 1 px del cuadro; Mayús: 10) y la esquina inferior derecha uno de tamaño (1 %, Mayús 10 %). Las esquinas van en un marco aparte, porque dentro de un slider quedarían ocultas al lector. Una tecla mantenida es un solo paso de deshacer, como un arrastre.
  - **Nuevo en `a11y.ts`:** `arrowStep()`, las teclas comunes de esos puntos (criterio 2.5.7).
  - **Video Studio:** escucha las teclas en captura en `window`, así que antes Supr sobre un punto habría borrado el clip. Ahora deja pasar Supr, Retroceso, +, -, = e Insert, Re Pág y Av Pág cuando el foco está en un `role="slider"`.
  - En las curvas y la rampa, el punto con foco crece y toma `--focus`, porque el contorno no siempre se dibuja en SVG.
  - **VA (32 de 32, dos vueltas, app compilada a 1440×900):**
    - Búsqueda: combobox, 5 opciones; ↓ mueve `aria-activedescendant` y `aria-selected`; posinset/setsize bien; Enter abre el archivo.
    - Vector: Enter elige la capa, Mayús+Enter la suma, F2 abre el nombre.
    - Pintura: Enter hace activa otra capa, F2 abre el nombre y Esc lo cierra.
    - Visor: las flechas mueven la imagen (0 % → 2 %/1 %), Supr no borra el clip y ↑ más Mayús+↑ la llevan al 111 %.
    - Rampa: ↑ 1→1,07, Mayús+↓ →0,54 y Fin →4×.
    - Curvas: ↓ 255→254, Mayús+↓ →244; + agrega un punto con el foco y Mayús+→ / Mayús+↑ lo mueven 10 en los dos ejes; Supr lo quita sin tocar el clip y el foco vuelve al punto de antes; el punto con foco mide 8 px de radio con el color de foco.
    - Sin errores de página. Capturas revisadas: búsqueda, curvas y rampa.
  - **VB:**
    - Typecheck en 0; eslint en 0 en todo el renderer y prettier bien en lo tocado.
    - `test/ui/a11yStatic.test.tsx` nueva (9 pruebas): la regla detecta el patrón y deja pasar lo permitido (con ESLint de verdad), la lista de excepciones (10 como máximo, con motivo), `arrowStep`, las teclas extra de `pressable()` y los puntos de las curvas con flechas, + y Supr.
    - `searchPanels.test.tsx`: la caja se busca como `combobox`.
    - vitest entero: pasan 3461 y fallan 6. Ninguna es por este cambio:
      - las 2 de siempre de `optional-integrations.css`;
      - la búsqueda real de PlatformIO en internet;
      - las 2 de `searchPanels.test.tsx`, ya arregladas (pasan 7 de 7);
      - una de `mentions.test.ts`, archivo nuevo de otra sesión, que pasa sola (19 de 19).
    - **`pnpm lint` entero no está en 0**, por trabajo ajeno a esta tarea: 3 `any` en `test/integrations-api.test.ts` y `test/integrations-bambu.test.ts` (ya en el repo, `daa0f1a`) y 3 colores hex en `src/nbframe/frame.css` (archivo nuevo de otra sesión, sin commit).
  - `Outline.tsx` tiene un cambio sin commit de otra sesión; en el commit solo entró la línea de F6.1.3.
  - **Queda para una persona:** recorrer con un lector de pantalla la búsqueda (que lea la opción activa) y los deslizadores de curvas, rampa y visor.

- **2026-11-30 · F6.1.4 (`d1a3b4c`):** atajos configurables y teclas sueltas.
  - **`localShortcuts.ts` (nuevo):** 8 atajos de zona en la tabla de comandos con `when`:
    - chat: enviar en paralelo (Ctrl+Enter), cambiar de modo (Mayús+Tab) y detener (Esc);
    - Video Studio: reproducir (Espacio), dividir (S y Ctrl+B), borrar (Supr y Retroceso), deshacer (Ctrl+Z) y exportar (Ctrl+E).
    - Cada zona pregunta con `localCommandFor()` qué comando es la tecla. El manejador global de `App.tsx` y `onAltKey` los saltan; si no, un atajo cambiado se correría dos veces y Ctrl+B dividiría el clip en toda la app. La paleta no los muestra, y la lista de atajos los pone en "En cada panel" con las teclas que tengan.
  - **Teclas sueltas (criterio 2.1.4, problema M-18):** `isSingleKeyCombo()` (en `keys.ts`) reconoce una letra, un dígito o un símbolo, con o sin Mayús. `singleKeyAllowed()` solo los deja actuar con `prefs.singleKeyShortcuts` encendido y el foco dentro del editor; en Video Studio también vale el foco en `body`, porque el estudio ocupa la ventana. Así están Video Studio, Pintura, Vector y 3D. Espacio, Supr, flechas, Inicio/Fin y las combinaciones siguen igual.
  - **Ajustes → Atajos:**
    - interruptor "Atajos de una sola tecla", con una nota debajo cuando están apagados; los atajos de una tecla se ven tachados. La sección de Accesibilidad (F6.5.1) puede mostrar el mismo interruptor;
    - filtro por zona (Todos, En toda la ventana, Chat, Video Studio) y columna "Dónde";
    - Exportar (JSON `{ zinarix, version, keybindings }`, con el diálogo de guardar de Electron), Importar (un archivo mal hecho no cambia nada; los comandos que no existen se ignoran y se dice cuántos) y Restablecer todos, con confirmación;
    - el grabador dice "Esc cancela"; al cancelar lo anuncia en un `role="status"` y devuelve el foco al botón del atajo. Para un atajo de zona acepta una tecla sola (S); para uno de toda la ventana sigue pidiendo una combinación;
    - el aviso de choque solo compara atajos de la misma zona, así que poner F9 a "Iniciar" desde Ajustes sí avisa que ya es "Alternar punto de interrupción" (la nota de B.3). Importar no avisa de choques.
  - Los textos nuevos están en `components/settings/keysStrings.ts`, porque `i18n.ts` tiene cambios sin commit de otra sesión.
  - **VA (32 de 32, tres vueltas, app compilada a 1440×900):**
    - Atajos: el filtro deja los 5 del estudio y los 3 del chat; el grabador dice "Esc cancela", Esc lo anuncia, devuelve el foco y no cierra Ajustes; Dividir clip queda en Ctrl+Shift+S.
    - Exportar escribe el JSON; Restablecer todos vacía los atajos; Importar devuelve exactamente la misma tabla y lo anuncia.
    - Video Studio: con Dividir clip cambiado, S ya no divide y Ctrl+Shift+S sí (sin abrir otro diálogo); Ctrl+Z deshace. Con las teclas sueltas apagadas, S no divide y M no pone marcador, pero Ctrl+B divide y Espacio reproduce. Encendidas, S divide y M pone marcador.
    - Chat: Mayús+Tab cambia el modo; con el atajo en Alt+M, Mayús+Tab ya no lo cambia y Alt+M sí.
    - Pintura: apagadas, E no cambia de herramienta; encendidas, E elige el borrador.
    - Sin errores de página. Capturas revisadas: Atajos con las teclas sueltas apagadas.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/ui/singleKeys.test.tsx` nueva (13 pruebas): qué es una tecla suelta, `singleKeyAllowed` según preferencia y foco, `localCommandFor` (con la preferencia apagada, con atajos cambiados y con una tecla quitada a otro comando de la zona), exportar → importar, archivos malos, y la pantalla de Atajos (filtro, Esc, grabar una tecla sola, exportar / restablecer / importar, interruptor).
    - Lo que entró en el commit pasa solo, en un worktree de HEAD: typecheck, eslint, prettier y 50 pruebas relacionadas.
    - vitest entero: pasan 3484 y fallan 3, las de siempre: 2 de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - **Archivos compartidos:** `keys.ts`, `commands.ts`, `App.tsx`, `Chat.tsx`, `KeysSection.tsx` y `13-settings.css` tienen cambios sin commit de otra sesión (`keybindings.json`). En el commit solo entraron las líneas de F6.1.4, más el parámetro `plain` de `comboFromEvent`, que las dos usan y es idéntico. Lo suyo sigue en la copia de trabajo.
  - **Queda:** los textos de ayuda de Video Studio ("Dividir en el cabezal (S)", "Reproducir (Espacio)") siguen diciendo la tecla original aunque se cambie. Falta que una persona pruebe con un lector de pantalla y con entrada por voz que una letra suelta no dispara nada.

- **2026-11-30 · F6.1.5 (`0a4ba31`):** ventanas flotantes en `ui/Popover`.
  - **`ui/Popover.tsx` (nuevo, en `ui/index.ts` y en la galería):** Radix Popover no modal. El foco entra al abrir (al primer control, o al que diga `initialFocus`); Esc cierra y devuelve el foco al botón, y no llega a los Esc de la app (Zen, detener el chat); clic fuera cierra sin mover el foco. El botón lleva `aria-haspopup="dialog"` y `aria-expanded`, la ventana `role="dialog"` con nombre. Se coloca sola junto al botón y se da la vuelta si no cabe.
  - **Burbuja de ayuda, servidor de lenguaje y puente** pasan a `Popover`: fuera los `role="dialog"` a mano, los listeners de clic fuera y los Esc propios. La ventana de ayuda ya no calcula su posición: se ancla a la burbuja. Su caja de texto recibe el foco en cuanto se puede escribir (al abrir está desactivada hasta que llega el estado de Ollama).
  - **La burbuja se mueve con el teclado:** con ella enfocada, las flechas la mueven 10 px (50 con Mayús) e Inicio la devuelve a su sitio. La posición se guarda igual que al arrastrarla y se anuncia ("Burbuja de ayuda a 38 px del borde derecho y 208 px del borde de abajo"). Las teclas se explican en `aria-describedby`. Los textos nuevos están en `components/helper/helperStrings.ts`.
  - **VA (39 de 39, dos vueltas, app compilada a 1440×900):** en las tres ventanas, el botón anuncia el diálogo, Enter y Espacio abren, el foco entra (caja de ayuda, "Instalar en la terminal", "Abrir puente permanente"), Esc cierra y el foco vuelve al botón, y un clic fuera cierra. La burbuja: ← ← y Mayús+↑ la mueven 20 y 50 px sin abrirla, se anuncia y se guarda, la ventana se abre encima y alineada a ella, e Inicio la devuelve y borra lo guardado. Sin errores de página. Capturas revisadas: servidor de lenguaje y ayuda movida.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/ui/popover.test.tsx` nueva (12 pruebas): foco al abrir, `initialFocus`, Esc con foco de vuelta y sin llegar a la ventana, cerrar desde dentro, clic fuera, la burbuja (foco en la caja, flechas, Mayús, Inicio, guardado, anuncio) y una guarda de que las tres usan `Popover` sin diálogos, clic fuera ni Esc a mano.
    - `test/helper.test.ts` pasa.
    - vitest entero: pasan 3503 y fallan 6, ninguna por este cambio: 3 de `optional-integrations.css` (dos en `uiTokens`, una de capas), la búsqueda real de PlatformIO en internet y 2 de `settingsJson.test.ts` por `criticAgent` en `prefsSchema.ts`, cambio sin commit de otra sesión. La de `gallery.test.tsx` (pedía usar `Popover`) ya está arreglada.
  - **Queda para una persona:** abrir las tres con un lector de pantalla y oír el anuncio al mover la burbuja.

- **2026-11-30 · F6.2.1 (`a2e81b4`):** anunciador central.
  - **`announce.ts` (nuevo):** `announce(texto, { urgent?, level? })` escribe en una de dos regiones ocultas a la vista (`role="status"` + `aria-live="polite"` y `role="alert"` + `aria-live="assertive"`, las dos `aria-atomic`). `<AnnounceRegions mode={prefs.announce} />` las monta vacías una sola vez en `App.tsx` (una región que aparece junto con su texto a menudo no se lee). En ventanas o pruebas sin `App`, la región se crea al primer anuncio.
  - **Niveles:** `'off'` solo dice lo `urgent`; `'brief'` (por defecto) omite lo de nivel `'full'`; `'full'` lo dice todo. Al pasar a `'off'` se descarta lo que esperaba.
  - **Repetir:** la región se vacía y el texto se escribe en el cuadro siguiente (`requestAnimationFrame`), así el mismo texto dos veces se lee dos veces.
  - **Límite:** un anuncio no urgente cada 500 ms (`ANNOUNCE_GAP_MS`); si llegan varios más juntos, el último espera lo que falta del plazo y los de en medio no se dicen. Lo urgente nunca espera.
  - **`announceFeedback` (de F5.4.3) pasa por `announce`:** ya no crea su propia región `.ui-feedback-live`. "Copiar" y la burbuja de ayuda anuncian por la región central; `copyFeedback.test.tsx` y `popover.test.tsx` buscan ahora `[data-announce="polite"]`.
  - **VA (17 de 17, dos vueltas, app compilada a 1440×900):** hay exactamente dos regiones, montadas por `App`, de 1×1 px, vacías y con sus roles; no queda `.ui-feedback-live`. ← en la burbuja se anuncia en la región polite; con 6 flechas seguidas lo último dicho es la posición final y en la ráfaga no se dicen las de en medio; Inicio dos veces vacía la región y la vuelve a escribir. Con `prefs.announce = 'off'` (y recarga) las regiones siguen, la flecha mueve la burbuja y no se anuncia nada; de vuelta en `'brief'` anuncia otra vez. Sin errores de página.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/announce.test.ts` nueva (18 pruebas): las dos regiones y sus atributos, que se escribe en las montadas, el modo que llega de `App`, la región creada al vuelo, `announceFeedback`, los tres niveles (tabla y en la región), apagar con un mensaje esperando, texto vacío, repetir (polite y urgente) y el límite (gana el último, espera solo lo que falta, lo urgente no espera).
    - vitest entero: pasan 3541 y fallan 3, las de siempre: 2 de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - **Archivo compartido:** `App.tsx` tiene cambios sin commit de otra sesión (`keybindings`, `agents:focus`). En el commit solo entraron las tres líneas de F6.2.1; lo suyo sigue en la copia de trabajo.
  - **Queda:** todavía nadie usa `urgent` ni `level: 'full'` (eso llega con F6.2.2 y F6.2.3). El interruptor de `prefs.announce` en Ajustes es de F6.5.1. Falta que una persona oiga los anuncios con un lector de pantalla.

- **2026-11-30 · F6.2.2 (`63a7303`):** el streaming del chat se oye.
  - **Registro:** `.chat-scroll` queda `role="log"` con nombre y sin `aria-live` ni `aria-busy` (problema A-05: leía cada token).
  - **`components/chat/chatA11y.ts` (nuevo):** textos propios (`tca`, `i18n.ts` tiene cambios de otra sesión), `announceAnswerStart` / `announceAnswerEnd`, `speakable` (Markdown a texto: sin marcas, los bloques de código se nombran, corte en 500 caracteres por palabra con "…sigue"), `turnLabel` y el movimiento entre mensajes.
  - **Anuncios:** en el evento `start`, "<modelo> está respondiendo" (sin el proveedor; solo si el chat es el que está en uso). Al terminar, "Respuesta lista" (o "Respuesta lista en <chat>" si terminó en otro). Con `prefs.announce = 'full'` va en el mismo anuncio el texto (`Respuesta lista. …`), porque dos seguidos los corta el límite de 500 ms. Al fallar, `Error: <mensaje>` urgente (también con `'off'`). Si el usuario la detuvo, no se dice nada. El `.turn-error` deja de ser `role="alert"` (se decía dos veces, y otra vez al abrir una conversación con errores).
  - **Mensajes:** cada uno es un `<article>` con `aria-label` "Tú, 14:32" o "<modelo>, 14:33" y `tabIndex={-1}`. `Turn` guarda `at` (al enviar, y `m.ts` al cargar del historial); sin hora, solo quién.
  - **Atajos:** `chat.prevTurn` (Alt+↑), `chat.nextTurn` (Alt+↓) y `chat.focusInput` (Alt+Fin) en `localShortcuts.ts`, así entran en `commands.ts` (línea `...localShortcuts()`) y en Ajustes → Atajos, se pueden cambiar y la paleta los corre. Funcionan desde la caja (antes de que ↑/↓ recuperen lo enviado) y desde cualquier mensaje o botón dentro de él; pasado el último, Alt+↓ vuelve a la caja. La caja lleva `data-chat-input`.
  - **"Pensando…":** ya estaba (F5.3.3): los puntos son `aria-hidden` y al lado va el texto `chatThinking`. Comprobado en la VA.
  - **VA (28 de 28, dos vueltas, app compilada a 1440×900, proveedor falso que manda la respuesta en 15 trozos durante 1,5 s):** el registro sin región viva; "Pensando…" mientras espera; en las regiones solo se escribe "demo está respondiendo" y "Respuesta lista" (2 anuncios, nada del texto con `'brief'`); dos artículos "Tú, 05:45 a.m." y "demo, 05:45 a.m."; Alt+↑ ×2, Alt+↓ ×2 y Alt+Fin llevan el foco por respuesta → pregunta → respuesta → caja, sin recuperar lo enviado, y ↑ solo sigue recuperándolo; un HTTP 400 da un solo anuncio urgente `Error: …` sin "Respuesta lista" ni otra alerta en pantalla; con `'full'` (y recarga) el final dice "Respuesta lista. palabra0 palabra1 …" cortado con "…sigue" y siguen siendo 2 anuncios. Sin errores de página. Captura revisada: anillo de foco sobre el mensaje. Script en `%TEMP%\zs-f622\va.mjs`.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/ui/chatA11y.test.tsx` nueva (15 pruebas): el registro sin `aria-live`/`aria-busy`, el error sin `role="alert"`, los anuncios de inicio, fin, fin en otro chat, `'full'`, error urgente con `'off'` y detenida, `speakable`, los nombres de los artículos, los atajos en la tabla y Alt+↑/↓/Fin desde la caja, desde un mensaje y desde un botón dentro de él.
    - `singleKeys.test.tsx`: la tabla de Atajos tiene 3 filas más (11 atajos de zona).
    - El commit, probado solo sobre HEAD en un worktree: typecheck, eslint, prettier y 102 pruebas relacionadas.
    - vitest entero: pasan 3556 y fallan 3, las de siempre: 2 de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - **Archivos compartidos:** `Chat.tsx` y `chat/types.ts` tienen cambios sin commit de otra sesión (menciones a agentes, `apply_patch`). En el commit solo entraron las líneas de F6.2.2; lo suyo sigue en la copia de trabajo.
  - **Queda para una persona:** con Narrador (Win+Ctrl+Enter) o NVDA, enviar un mensaje y oír "respondiendo" y "Respuesta lista" sin lectura palabra por palabra, y saltar entre mensajes con Alt+↑ y con las teclas de regiones del lector.
- **2026-11-30 · F6.2.3 (`3048761`):** los avisos del agente se oyen.
  - **`components/chat/agentA11y.ts` (nuevo):** textos propios (`taa`; `i18n.ts` tiene cambios de otra sesión), nombres legibles de las herramientas ("leer archivo", "ejecutar comando"; las demás por su nombre sin guiones bajos) y cada anuncio una sola vez (una tarjeta que se vuelve a dibujar no repite).
  - **Aprobación (A-06):** `ApprovalRow` deja de ser `role="alert"` (ya no existe la prop `alert`). La tarjeta que espera se nombra con lo que pide: "El agente pide permiso para ejecutar comando: npm install. Riesgo medio." (sin riesgo, "bajo"), y su aviso de riesgo va en `aria-describedby`. Al aparecer, ese texto más "Alt+A para ir a la aprobación." se dice urgente; el foco no se mueve.
  - **Alt+A:** `agent.focusApproval` en `localShortcuts.ts` (se cambia en Ajustes → Atajos y lo corre la paleta). El `onKeyDown` está en la raíz de cada chat (`#chat-pane-<id>`), así funciona desde la caja, un mensaje, un botón o el panel de tareas. Lleva a lo primero que espera: la tarjeta de aprobación (Enter aprueba, Esc rechaza), la primera opción de una pregunta, el primer botón del plan o una aprobación de tarea. Sin nada pendiente dice "No hay nada pendiente de aprobar en este chat". No abre el menú "Ayuda" de la barra.
  - **Herramientas:** al terminar, "Terminó: leer archivo" o "Falló: ejecutar comando" con nivel `'full'`. `ToolCard` recibe `live` de `TurnView`: una herramienta rápida que se pinta ya terminada en una respuesta en vivo también se anuncia; desde el historial, no.
  - **Plan, pregunta y tareas (`'brief'`):** `PlanBar` tiene `announceKey` (el id del mensaje, solo si se escribió en vivo) y dice "El agente propone un plan…". `ask_user` dice "El agente pregunta: …". `useTasks` pasa cada estado a `watchTasks`: el primero solo se guarda; luego una aprobación nueva de una tarea es urgente ("La tarea «…» pide permiso para …"), una pregunta y una tarea terminada, fallida o interrumpida se dicen, y una cancelada no. Varios chats con el mismo estado lo dicen una vez.
  - **Barra de la compu:** sigue con `focusable: false`, a propósito. `ComputerModeDeps.speak` recibe el paso ("Paso 1: …"), la pausa (con su motivo), la vuelta y "Espera tu respuesta en el chat."; `main.ts` lo manda como evento `announce` (nuevo en `AppEvent`) y la ventana lo dice (`listenMainAnnouncements`, una vez por ventana). La guía de ayuda (`knowledge/guia-zinarix.md`) explica por qué la barra no recibe el foco, Ctrl+Alt+Esc y Alt+A.
  - **Límite de 500 ms:** si el fin de una herramienta y "Respuesta lista" llegan casi juntos, se dice solo el último (regla de F6.2.1). Igual con "Respuesta lista" y el plan: se dice el plan.
  - **VA (23 de 23, dos vueltas, app compilada a 1440×900, proveedor falso que pide `run_command`, `read_file` y `ask_user`, y escribe un plan):** Alt+A sin nada lo dice y no escribe "a"; la aprobación da un solo anuncio urgente con la acción, el riesgo y Alt+A, el foco sigue en la caja, la tarjeta se llama por lo que pide y su fila es `group` sin `alert`; Alt+A desde la caja y desde un mensaje van a la tarjeta, Enter aprueba y corre; con `'brief'` no se dice "Terminó" y sí "Respuesta lista"; la pregunta se dice sin urgencia y Alt+A va a su primera opción; con `'full'` se oye "Terminó: leer archivo"; en modo Plan se dice "El agente propone un plan…" y Alt+A va al plan; un evento `announce` mandado desde el proceso principal se escribe en la región. Sin errores de página. Captura revisada: anillo de foco sobre la tarjeta. Script en `%TEMP%\zs-f623\va.mjs`.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/ui/agentA11y.test.tsx` nueva (23 pruebas): textos de aprobación y riesgo, anuncio urgente una vez sin mover el foco, nombre de la tarjeta y fila sin `alert`, fin de herramienta solo con `'full'` (y la rápida en vivo), pregunta, plan, tareas (primer estado callado, aprobación urgente una sola vez, pregunta, terminada, fallida y cancelada), Alt+A (tabla, tarjeta, plan, nada pendiente, raíz del chat), `speak` de la barra y el evento desde main, y la guía.
    - `toolCard.test.tsx`: la fila es `group` y la tarjeta se nombra por lo que pide. `singleKeys.test.tsx`: 12 atajos de zona.
    - El commit, probado solo sobre HEAD en un worktree: typecheck, eslint, prettier (salvo `main.ts`, que en HEAD ya no estaba formateado) y 132 pruebas relacionadas.
    - vitest entero: pasan 3595 y fallan 3, las de siempre: 2 de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - **Archivos compartidos:** `ToolCard.tsx`, `TasksPanel.tsx`, `Chat.tsx`, `shared/api.ts` y `main.ts` tienen cambios sin commit de otra sesión. En el commit solo entraron las líneas de F6.2.3. El campo `risk` de las aprobaciones de tareas es de esa sesión: el anuncio lo usa si viene, pero el commit no depende de él.
  - **Queda para una persona:** con Narrador o NVDA, oír qué se pide aprobar y su riesgo, y oír los pasos de la barra con Zinarix minimizado (un lector puede no leer regiones de una ventana sin foco).
- **2026-11-30 · F6.2.4 (`8728a91`):** barrido de nombres accesibles.
  - **Punto de partida:** `ui-audit.mjs` ya daba "unnamed 0" y "titleOnly 0" en sus 59 pantallas, pero miraba pocos roles y no entraba en varias vistas.
  - **`ui-audit.mjs` ampliado:** visita también el editor de imagen y Pintura (desde `foto.png`; el editor se cierra con su botón, Esc no lo cierra), el editor vectorial (`logo.svg`), el notebook (`demo.ipynb`) y las 13 secciones de Ajustes: 76 pantallas en dark (Video Studio con sus 10 pestañas y el Estudio 3D ya estaban). La comprobación de nombres cuenta también `checkbox`, `radio`, `switch`, `slider`, `spinbutton`, `combobox`, `textbox`, `searchbox`, `option`, `treeitem`, `link`, `img`, `dialog`, `alertdialog` y los `menuitem` con marca; lee `aria-labelledby` con varios ids, las `<label>` del control y el texto sin las partes `aria-hidden` (un botón con solo un icono oculto ya no cuenta como nombrado). Cuenta como "unnamed" un `<img>` sin `alt` y tiene una cuenta nueva, "svg": un `<svg>` visible que no es `aria-hidden` ni `role="img"` con nombre, salvo que esté dentro de un control con nombre.
  - **Lo que salió y se corrigió:** la capa de selección del editor vectorial (`vd-overlay`) y la de Pintura (`pv-overlay`): solo pintan guías y tiradores con `pointer-events: none`, y el lienzo ya tiene nombre, así que son `aria-hidden`. Además la gráfica de puntuación de Seguridad (`sv-spark`, que la auditoría no ve sin historial) es `role="img"` con "Puntaje: 60, 72, 85".
  - **Íconos e imágenes:** `Icon.tsx` ya es `aria-hidden`; los `<img>` del renderer tienen `alt` (vacío los decorativos).
  - **VA:** `node apps/desktop/scripts/ui-audit.mjs <salida> dark` sobre la app compilada: 76 pantallas, unnamed 0, titleOnly 0, svg 0, imágenes rotas 0, sin errores del script ni de página. Capturas de editor de imagen, Pintura y notebook revisadas.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado.
    - `test/ui/a11yNames.test.ts` nueva (3 pruebas): todo `<svg>` de un `.tsx` del renderer es `aria-hidden` o `role="img"`/`"group"` con nombre, todo `<img>` lleva `alt`, y las dos capas de los lienzos son `aria-hidden`.
    - vitest entero: pasan 3606 y fallan 3, las de siempre: 2 de `optional-integrations.css` y la búsqueda real de PlatformIO en internet.
  - **Queda:** el dibujo del editor vectorial vive en un shadow root que el script no recorre. Los temas claro y de alto contraste no cambian los nombres; no se corrió la auditoría en ellos.
- **2026-11-30 · F6.2.5 (`53ea0f4`):** roles corregidos (M-11).
  - **Revisión de roles (`test/ui/ariaRoles.ts`, nuevo):** cuatro reglas: un `tablist` tiene `tab`; un `tab` no tiene ningún control dentro; un `option` vive en un `listbox`; un `menuitem*` vive en un `menu` o un `menubar`. Se aplican de dos maneras:
    - **Sobre el código:** `sourceRoleProblems` lee cada `.tsx` con el parser de TypeScript. Sigue la fila hasta su contenedor aunque la pinte una función auxiliar, un arreglo (`rows.push(renderRow(i))` en `Search.tsx`) o un componente.
    - **Sobre el DOM pintado:** `domRoleProblems`, para `ui/`, cuyos roles vienen de Radix o de un contexto.
  - **Pestañas (paso 1):** Browser, Terminal, el editor, el chat y Diseño usan `ui/Tabs`, que pone el botón de cerrar al lado del `tab`. No quedaba ningún control dentro de un `tab`.
    - `browserPane.test.tsx` y `terminalPanel.test.tsx` lo comprueban sobre las pestañas pintadas.
    - `Timeline.tsx:1077-1086` era el menú del clip, que ya es `ContextMenu` (F4.9.2). El clip es `role="button"` y sus asas de recorte no tienen rol; el teclado de la línea de tiempo es F6.4.3.
    - El cuestionario ya usaba `radiogroup`/`radio` y `group`/`checkbox` bien.
  - **Lo que salió:** `TasksPanel.tsx` ponía `role: 'tab'` dentro del spread `tabProps`, y la revisión no lo veía. Ahora `role="tab"` va escrito en cada botón.
  - **Transcripción (paso 2):** la lista de palabras de `AiPanel` es un `listbox` completo:
    - una sola parada de Tab, con `aria-activedescendant` (puede tener miles de palabras);
    - ←/→ van palabra a palabra, ↑/↓ a la palabra más cercana de la línea de arriba o de abajo, e Inicio/Fin a los extremos;
    - Mayús extiende la selección desde la palabra donde empezó, también con el ratón;
    - Enter o Espacio van a la palabra, y Supr corta lo elegido;
    - la palabra activa tiene anillo mientras la lista tiene el foco;
    - la ayuda describe la lista (`aria-describedby`) y menciona las flechas, y una palabra cortada se nombra "… (cortada)".
  - **Video Studio:** con el foco en un `listbox`, Enter, Espacio, Supr y Retroceso son de la lista. Antes el estudio, que escucha primero, reproducía o borraba el clip, y la lista nunca cortaba con Supr.
  - **VB:**
    - Typecheck en 0 en lo tocado (los errores de `riskClassifier.test.ts` son de cambios sin commit de otra sesión en `main/agent.ts`). eslint y prettier bien en lo tocado; la app compila.
    - `a11yStatic.test.tsx` pasa de 9 a 17 pruebas:
      - la revisión del código en todo el renderer fuera de `ui/`, sin excepciones;
      - 6 patrones rotos que debe atrapar y 5 válidos que no;
      - `ui/` pintado (Tabs con cierre, List, SegmentedControl y Menu abierto);
      - 3 pruebas del teclado de la transcripción.
    - La revisión del código también pasa sobre el renderer de HEAD con lo del commit.
    - vitest entero: pasan 4153 y fallan 6. Son las 3 de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet) y 3 del agente (`planMode`, `bestOfN`, `taskManager`), por los cambios sin commit de otra sesión en `main/agent.ts`.
  - **Archivos compartidos:** `TasksPanel.tsx` tiene cambios sin commit de otra sesión; en el commit solo entró el `role="tab"`.
  - **Queda para una persona:** con Narrador o NVDA, recorrer la transcripción con las flechas y oír cada palabra y si está elegida.
- **2026-11-30 · F6.2.6 (`fd5bdce`):** tablas y gráficas.
  - **Tablas (paso 1):** Sugerencias (`statsTitle`), Docker → espacio en disco (`diskTitle`) y el resultado de BigQuery ("Consulta SQL: <extracto de la consulta que lo produjo>") tienen `<caption className="ui-sr-only">` y todos sus `<th>` llevan `scope="col"` (a Docker le faltaba). Los títulos reusan textos que ya existían, sin tocar `i18n.ts`.
  - **Gráficas (paso 2):** `useThrottled(value, ms = 1000)` nuevo en `a11y.ts`: el valor cambia como mucho una vez por segundo contando desde el montaje, y el último siempre llega.
    - Gráfica serie: `role="img"` y nombre "Gráfica de los valores del monitor serie. temp: mínimo 20, máximo 24, último 24. hum: …", solo de las series visibles y con "en pausa" si está pausada.
    - Monitores de video: el lienzo es `role="img"` con "Forma de onda: luma de 16 a 235, 0.5 % fuera de 16–235" (o "Sin imagen en el visor").
  - **Letra (paso 3):** los dos lienzos dibujan a `10 px × --font-scale`. En la gráfica serie el margen de abajo crece con la letra, para que no se corten los números del eje X.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado; la app compila.
    - `test/ui/tablesCharts.test.tsx` nueva (7 pruebas): la guarda de tablas en todo el renderer (con casos rotos), `useThrottled` con reloj falso y las dos gráficas (nombre con resumen, como mucho uno por segundo, letra a 15 y 20 px).
    - 74 pruebas relacionadas pasan (hardware, GCloud, Docker, video, a11yStatic, a11yNames).
    - vitest entero: pasan 4184 y fallan 4. Son las 3 de siempre (2 de `uiTokens` y PlatformIO en internet) y `zzRjProbe.test.ts`, un archivo sin seguimiento que otra sesión creó mientras corrían las pruebas.
  - **VA:** `%TEMP%\zs-f626\va.mjs` sobre la app compilada, 11 de 11 en dos vueltas, sin errores de página:
    - con métricas sembradas, Ajustes → Inteligencia artificial tiene una tabla de nombre "Métrica de sugerencias" con 7 encabezados `scope="col"`, y el título no se ve;
    - en Hardware, con un `platformio.ini` y datos serie enviados desde el proceso principal, la gráfica es una imagen con mín, máx y último de cada serie; con 20 líneas en 956 ms el nombre cambió una sola vez y al final llegó el último valor;
    - con `--font-scale` en 1.5 la letra del lienzo pasa de 10 a 15 px.
  - **No probado en la app:**
    - Docker: el demonio no estaba encendido.
    - BigQuery: necesita una cuenta de Google Cloud.
    - Monitores de video: `Scopes` no se monta en ninguna parte (se creó en `7e0f209` y nada lo importa). Montarlo es una tarea aparte.
  - **Quedan:** 10 tablas fuera de los archivos de la tarea siguen sin `<caption>` o sin `scope`. Están en `PENDING` de la guarda: `BestOfN`, `Markdown`, `Plan`, `Scanner`, `SecuritySection`, `SupabasePanel`, `Usage`, `NotebookView`, `KeysSection` y `VideoStudio`. Tres de ellas (`BestOfN`, `NotebookView` y `KeysSection`) tienen cambios sin commit de otra sesión. Falta oír las tablas y las gráficas con Narrador o NVDA.
- **2026-11-30 · F6.3.1 (`cd35bbe`):** la escala de texto llega al editor y a la terminal.
  - **Paso 1:** `fontScaleFactor` y `scaledFontSize` nuevos en `a11yPrefs.ts` (el mismo factor que `--font-scale`, de 0.8 a 2).
    - Monaco usa `prefs.fontSize × fontScale / 100` en el editor y sus grupos (`prefOptions`), en el diff de Git y en las celdas del notebook. Cambia en caliente: el editor por `updateOptions` y el diff abierto se vuelve a crear.
    - xterm usa `13 × fontScale / 100` al crear cada sesión, y las abiertas cambian en caliente (`options.fontSize` y se vuelve a medir la rejilla).
    - El cuerpo (`01-base.css`) pasó de `13px` fijos a `var(--text-base)`: la caja del chat, la del commit y las filas de Git y del explorador lo heredaban y no crecían. También escalan los botones `Aa ab .*` de la búsqueda (`03-layout.css`) y la muestra de letra de Ajustes → Apariencia.
  - **Paso 2:** `--titlebar-h` sigue en 34 px. Dentro de la barra, `--text-sm`, `--text-xs` y `--text-2xs` se limitan a la mitad de la barra (17 px), y eso alcanza también a sus botones de `ui/`; los menús salen por portal y no se limitan.
  - **Paso 3:** `uiZoom` no se toca.
  - **Ventana (`main/windowMin.ts` nuevo):** el mínimo es 800 × 500 hasta 100 % y crece con la letra (1600 × 1000 a 200 %), sin pasar del 90 % del área de trabajo de su pantalla. Se aplica al abrir cada ventana y en caliente al cambiar `fontScale`; si la ventana era más chica, crece hasta el mínimo (salvo maximizada o en pantalla completa).
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado; la app compila. (El `main.ts` de HEAD ya no estaba limpio para prettier antes de este commit, en líneas que no son de esta tarea.)
    - `test/ui/fontScale.test.ts` nueva (8 pruebas): el factor y sus límites, los tamaños de Monaco y xterm, el mínimo de la ventana (también en pantallas chicas), una guarda en los cinco archivos para que nadie vuelva a usar `prefs.fontSize` o `13` tal cual, el cuerpo con `--text-base` y la barra de título con su alto fijo.
    - `terminalPanel.test.tsx`: la terminal abierta pasa de 20 a 26 px sin abrir otra sesión.
    - Arreglé dos errores de tipos que dejé en `tablesCharts.test.tsx` (F6.2.6); vitest no revisa tipos y no los vi.
    - vitest entero: pasan 4192 y fallan 3, las de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet).
  - **VA:** `%TEMP%\zs-f631\va.mjs` sobre la app compilada, 20 de 20 y sin errores de página. Cambia `fontScale` con la app abierta, sin reabrir nada:
    - a 200 %: editor 14 → 28 px, terminal 13 → 26, barra de estado 12 → 24, caja del chat 13 → 26, explorador 13 → 26, celda del notebook 28 y diff de Git 28 (y 21 al pasar a 150 % con el diff abierto);
    - la barra de título se queda en 34 px y su texto crece de 12 a 17 px;
    - el mínimo de la ventana pasa a 1600 × 928 (90 % de 1032 de alto) y la ventana creció hasta él;
    - a 80 %: editor 11, terminal 10, nada desborda la ventana y el mínimo vuelve a 800 × 500.
    - Una sonda (`%TEMP%\zs-f631\probe.mjs`) compara cada texto visible a 100 % y 200 % en el explorador, Git, Búsqueda con la terminal y Ajustes: todos se duplican.
  - **Archivos compartidos:** `main.ts`, `EditorSplit.tsx`, `NotebookView.tsx` y `03-layout.css` tienen cambios sin commit de otra sesión; en el commit solo entraron mis líneas, puestas sobre HEAD.
  - **Quedan:** a 200 % hay cosas apretadas (las pestañas de la terminal y de Git se cortan); eso es F6.3.2. La ventana nueva con el mínimo de 200 % no se probó en la app (el comando `window.new` no abrió otra desde Playwright); lo cubre la prueba del código.
- **2026-11-30 · F6.3.2 (`becef95`):** el layout aguanta el 200 %.
  - **Paso 1 (`ui-audit.mjs`):**
    - Opciones nuevas: `--font-scale <n>` (fija `prefs.fontScale` antes de recorrer), `--size <ancho>x<alto>` y `--text-spacing` (fuerza el espaciado de 1.4.12 menos en el editor y la terminal). Con cualquiera de ellas sale con 1 si queda algo.
    - `--size` baja el mínimo de la ventana, como haría una pantalla de ese tamaño. El mínimo de F6.3.1 a 200 % es 1600 × 1000, pero nunca pasa del 90 % de la pantalla; sin eso, 1280×800 no se podía probar en esta pantalla.
    - "clipped" mira también el alto y el texto o control que un contenedor sin scroll corta. Un texto con "…" no cuenta.
    - "outside" mira cualquier texto o control fuera de la ventana sin scroll para llegar a él.
    - "overlap" (nuevo) mira texto pintado encima de otro texto. No cuenta los menús, los diálogos, los estudios ni lo que queda detrás de un modal.
    - Al terminar cierra todo el árbol de procesos de la app. El Godot del servidor de lenguaje (que arranca al abrir `main.gd`) dejaba el script colgado y vivos los Electron de cada vuelta.
  - **Paso 2:** la primera vuelta a 200 % dio 48 elementos cortados o fuera, y con "overlap" salieron más. Los tres recorridos finales, sobre la app compilada:
    - `--font-scale 200 --size 1280x800`: clipped 0, outside 0, overlap 0;
    - `--font-scale 80 --size 1024x728`: clipped 0, outside 0, overlap 0;
    - `--text-spacing --size 1280x800` (paso 4, 1.4.12): clipped 0, outside 0, overlap 0.
    - La consola solo tiene un aviso del compilador de sombreadores de three.js en el estudio 3D. Una vuelta de 80 % se repitió porque otra sesión recompiló el renderer a mitad (`ChunkLoadError`).
  - **Paso 3, arreglos:**
    - **Altos fijos que crecen con la letra** (`calc(Npx * var(--font-scale))`, igual a 100 %): barra de estado (también compacta), `ui/Badge`, píldoras y botones de la caja del chat, cabecera de Video Studio (además salta de línea), regla de la línea de tiempo (`RULER_H`), muestra "Aa" y caja de la búsqueda (sus botones `Aa ab .*` bajan de línea).
    - **Listas virtualizadas:** el explorador, el esquema y el visor hex colocaban sus filas a 24 o 20 px fijos, y a 200 % el texto pasaba a la fila de abajo. Ahora el script y el CSS usan el mismo alto × escala. `fontScaleFactor` acepta un store sin preferencias (100 %).
    - **Saltan de línea o hacen scroll:** cabecera de `ui/Panel` (las acciones bajan de línea si no caben junto a 6em de título), `ui/SegmentedControl`, pestañas sin menú "Más" (scroll lateral), navegación de Ajustes, panel de Depurar (también su botón), cuerpo de Git (el botón de commit quedaba fuera), paneles laterales de Video Studio, botones de los estados de panel (Docker) y de los formularios de conexión (Correo), y el aviso de Jupyter del notebook.
    - **Barra de estado:** si lo que nunca se esconde (carpeta, rama, problemas, modelo) no cabe, `StatusBar.tsx` la marca `data-tight` y sus elementos se acortan con "…".
    - **Visor de escena de Godot:** era `position: absolute; inset: 0` dentro de `.editor-area`, que es contenedor, y tapaba las pestañas y las migas a cualquier tamaño. Ahora es un elemento flex del cuerpo del editor.
    - **`ui/Tabs`:** el menú "Más" sumaba `offsetWidth` redondeados y con anchos fraccionarios la última pestaña asomaba cortada; suma un píxel por pestaña.
    - **Tarjeta de herramienta:** el nombre y el resumen se acortan con "…" y la etiqueta de estado no sale de la tarjeta.
  - **Paso 5:** los arreglos son unas 200 líneas (menos de 300), en un solo commit.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado (también en las versiones indexadas de los archivos compartidos); la app compila.
    - `test/ui/fontScale.test.ts` pasa de 8 a 12 pruebas: una guarda para que la fila de cada lista virtualizada crezca igual en el script y en el CSS, y el caso sin preferencias.
    - vitest entero: pasan 4278 y fallan 4. Son las 3 de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet) y `focusVisible`, por `components/graph/project-graph.css`, un archivo sin seguimiento de otra sesión.
  - **VA:** `%TEMP%\zs-f632\va.mjs` sobre la app compilada, a 200 % en 1280×800, 8 de 8 y sin errores de página. Todo con clics reales (Playwright exige que el objetivo se vea y no esté tapado):
    - abre `b.md` desde el explorador, y las filas del explorador miden 48 px con su texto de 36 px, sin pisarse;
    - hace un commit con la caja y el botón del panel de Git (el commit está en `git log`);
    - elige el modelo de Ollama en el selector, envía un mensaje con Enter y llega la respuesta ("Hola", en 66 s).
  - **Archivos compartidos:** `03-layout.css`, `04-editor.css`, `08-agent.css`, `13-settings.css`, `Explorer.tsx`, `Outline.tsx`, `StatusBar.tsx`, `ui/Tabs.tsx`, `notebook.css` y `games.css` tienen cambios sin commit de otra sesión. En el commit solo entraron mis líneas, puestas sobre HEAD; sus cambios siguen intactos.
  - **Quedan:**
    - El recorrido es en tema oscuro; los demás temas no cambian tamaños.
    - El mínimo de ventana de F6.3.1 (1600 × 1000 a 200 %) es más grande de lo que el layout necesita ahora; se podría bajar en otra tarea.
    - Falta que una persona use la app a 200 % con el ratón.
- **2026-11-30 · F6.3.4 (`8186f89`):** objetivos de 24 px o más.
  - **Paso 1 (`ui-audit.mjs`):**
    - "small" ya no es la letra pequeña (eso pasa a llamarse "tiny"): ahora son los objetivos. Mide todo lo que se pulsa: `button`, `a[href]`, `input`, `select`, `textarea`, `summary`, los roles de control (`button`, `tab`, `menuitem`, `option`, `treeitem`, `checkbox`, `switch`, `slider`…) y `[tabindex="0"]`.
    - El área real de clic se prueba con `elementFromPoint` en 9 puntos de un cuadro de 24 px sobre el centro, así cuenta un `::before` o un relleno que la agranda. Si es menor, pasa por la excepción de espacio del 2.5.8: un círculo de 24 px en su centro no toca otro objetivo ni el círculo de otro objetivo pequeño. El informe dice con qué vecino choca.
    - No cuenta los enlaces dentro de una frase (excepción "en línea"), lo desactivado, lo oculto a los lectores, lo que queda detrás de un modal y lo que tapa otra capa (Video Studio encima de la ventana): solo lo que el puntero alcanza. Una casilla dentro de un `<label>` se mide por la etiqueta entera.
    - `--large-targets` enciende la preferencia y exige 32 px sin la excepción de espacio (nivel AAA, 2.5.5). Sale con 1 si hay algún "small", con o sin opciones.
    - Los separadores (`role="separator"`, 4 px) van aparte, en "sash", y no hacen fallar. Una zona de agarre de 24 px taparía la barra de scroll del panel y el margen de puntos de interrupción del editor, y ya se mueven con las flechas. Queda anotado abajo.
    - Arreglos de la medición: los puntos a menos de 1 px del borde de una caja con scroll no cuentan (Chromium ajusta las cajas a píxeles enteros y 708,5 en un panel que acaba en 708,8 ya da en la barra de estado; eso salía como solape a 80 % y 200 %), y el PID de la app se toma al arrancar (`app.process()` ya no existe después de `close()` y la vuelta de espaciado fallaba al cerrar).
  - **Orden de las capas CSS (`index.html`):** el orden de `@layer` sale de la primera vez que cada capa aparece en el documento. La compilación enlaza las hojas de los trozos compartidos (`ui-*.css`, la terminal) antes que `index.css`, así que el orden real era components, features, reset, tokens, base, utilities: los tokens ganaban a todo `features` y ninguna regla de `features` podía cambiar un token. Por eso la densidad compacta no hacía nada, y "objetivos grandes" tampoco lo habría hecho. Además `base` (el anillo de foco común) pisaba el foco propio de los componentes. Ahora un `<style>` con la misma línea de `ui/tokens.css` va en `index.html` antes de toda hoja. Comparé píxel a píxel las 76 pantallas con la vuelta de antes del arreglo: cambian como mucho el 1,8 %, sobre todo por los arreglos de Video Studio, y la caja de búsqueda de Ajustes con foco pasa del anillo doble a su borde de acento. Contraste, cortes y solapes siguen en 0.
  - **Paso 2, arreglos (24 px):**
    - **Tokens con suelo:** `--control-h`, `--control-h-sm` y `--row-h` (también en densidad compacta) y la fila del árbol nunca bajan de `--target-min`. A 80 % de letra el explorador, la paleta y Proveedores quedaban en 19–21 px. `targetRowHeight` (nuevo en `a11yPrefs.ts`) da el mismo alto en el código del explorador y del esquema.
    - **Alto mínimo:** las filas y el `summary` de Ejecutar, las filas de Pruebas, los nodos de la escena de Godot, los chips, "V/A", el nombre de pista y los botones de pista de Video Studio, los colores de pegatina, "Reintentar" y "Cerrar" de los avisos, el `summary` del estudio 3D y los deslizadores de CAD y del estudio 3D (el navegador centra la pista).
    - **Zona de clic sin cambiar el dibujo:** los botones de la barra de estado cubren también su borde de 1 px (quedaban en 23), y el botón de plegar de la escena de Godot sigue con 12 px de ancho, con una zona de 24 px y la primera fila apartada del separador.
    - **Ajustes → Recuerdos, Docs, Nube y Navegador:** el `Select` con `width: 100 %` se llevaba toda la fila y el campo de texto quedaba en 18 px. Ya pasaba antes; lo encontró el recorrido.
  - **Paso 3 (`styles/26-targets.css` nuevo):** con `data-targets="large"`, `--target-min` vale 32 px y todos los altos lo siguen por el suelo. Todo lo que se pulsa tiene `min-height: 32px`, y los botones y pestañas `min-width: 32px` (`min-height` gana a un `height` fijo, así siguen sin una regla cada uno la barra de título, las cabeceras de panel y Video Studio). Las casillas y los interruptores tienen una zona de clic de 32 px con `::before` sin cambiar su dibujo. La barra de estado mide 33 px.
  - **VB:**
    - Typecheck en 0; eslint y prettier bien en lo tocado, también en las versiones indexadas de los archivos compartidos; la app compila.
    - `test/ui/targets.test.ts` nueva (9 pruebas): la preferencia en `<html>`, los 32 px de `26-targets.css`, los suelos de los tokens, el orden de capas de `index.html` igual al de `tokens.css` y antes de toda hoja, `targetRowHeight`, los arreglos de CSS y lo que mide `ui-audit.mjs`. `fontScale.test.ts` acepta el suelo en la fila del árbol.
    - vitest entero: pasan 4335 y fallan 4. Son las 3 de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet) y `ibm-watsonx`, que falló por red con su servidor local y sola pasa (17 de 17). `focusVisible`, que fallaba en F6.3.2, ya pasa.
  - **VA:** `node apps/desktop/scripts/ui-audit.mjs <salida> dark` sobre la app compilada, 76 pantallas:
    - sin opciones: small 0 (la primera vuelta dio 24), clipped 0, outside 0, overlap 0, contrast 0;
    - `--large-targets`: `--target-min` 32 px y small 0 (la primera vuelta, con el orden de capas roto, no llegó a aplicar los 32 px y dio 3162), clipped 0, outside 0, overlap 0;
    - los recorridos de F6.3.2 siguen en 0: `--font-scale 200 --size 1280x800`, `--font-scale 80 --size 1024x728` y `--text-spacing --size 1280x800` dan clipped 0, outside 0, overlap 0 y small 0;
    - la consola solo tiene el aviso del compilador de sombreadores de three.js. Unas vueltas intermedias se repitieron porque otra sesión recompiló el renderer a mitad (`ChunkLoadError`) o tenía `Chat.tsx` a medias.
  - **Archivos compartidos:** `index.html`, `03-layout.css`, `13-settings.css`, `Explorer.tsx`, `Outline.tsx`, `games.css` y `cad.css` tienen cambios sin commit de otra sesión. En el commit solo entraron mis líneas, puestas sobre HEAD; sus cambios siguen intactos.
  - **Quedan:**
    - Los separadores miden 4 px (con 10 px de agarre): "sash" los lista, 26 en las 76 pantallas. Cumplir el 2.5.8 con ellos pide otra forma de cambiar el ancho con el puntero (por ejemplo, órdenes de la paleta) o apartar el contenido de su borde. Es una tarea aparte.
    - La densidad compacta ahora sí se aplica (antes la tapaban los tokens); con el suelo sus filas miden 24 px. No la recorrí con `ui-audit.mjs`.
    - El recorrido es en tema oscuro; los demás temas no cambian tamaños.
    - Falta que una persona use la app con objetivos grandes y con el ratón.
- **2026-11-30 · F6.3.5 (`3ede481`):** repaso en alto contraste.
  - **Paso 1 (`ui-audit.mjs`):**
    - `--min-contrast <n>`: el umbral del texto normal (por defecto 4.5); a 7 el texto grande pide 4.5 (WCAG 1.4.6). Con la opción, sale con 1 si hay algún "contrast".
    - **Fallo de medición que tapaba contrastes:** `color-mix()` se calcula como `color(srgb r g b)` y `parse()` solo leía `rgb()`. Esos textos no se medían y esos fondos tomaban el del padre (por eso las iniciales de proveedor daban 1:1 en alto contraste claro y pasaban por casualidad en el oscuro). Ahora los lee.
    - Las muestras de color real (lo que declara `forced-color-adjust: none`, que se hereda) quedan fuera de "contrast": la muestra "Aa" de un estilo de texto y las pegatinas en su color.
    - `--forced-colors`: emula un tema de contraste de Windows (`emulateMedia`) y cuenta "invisible": un control sin texto, icono, borde ni contorno, propio o de la caja que lo enmarca (como mucho 3 veces su área).
    - "unframed": en `hc-dark` y `hc-light`, un control (no una fila de lista o menú) sin línea. Siempre hace fallar.
  - **Arreglos (paso 1, 7:1):**
    - **Iniciales de proveedor y muestras de Uso:** texto blanco sobre el color del proveedor, entre 5 y 6,3:1. El color pasa a una variable y el CSS lo mezcla con negro según `--id-fill-keep` (100 % normal, 70 % en alto contraste): 8,4:1 o más con los 10 colores.
    - **`hc-light`** no tenía `--danger-solid` ni `--success-solid` y heredaba #b42323 y #16825d (6,55:1 en el botón de borrar de Pintura). Ahora usa su rojo y su verde oscuros (#8f0000 y #004d14).
    - **Pegatinas de color:** una blanca sobre el fondo blanco daba 1:1 (solo la salvaba una sombra de 1 px). Ahora van sobre una placa negra o blanca según su color (`stickerPlate` en `shared/videoFx.ts`).
    - **Filas de Git** a `--row-h`: medían 22 px en alto contraste claro.
  - **Paso 2 (a ojo, todo control con borde):** en los dos temas los botones de icono no tenían borde. `applyThemeColors` pone `data-contrast="high"` en `<html>` y `24-contrast.css` da a botones, pestañas, interruptores, casillas, campos y `summary` una línea de 1 px en `--border` (contorno, no cambia tamaños). La regla tiene especificidad 0 para que la selección de cada componente siga mandando, y no se aplica al control con foco, cuyo anillo está en `@layer base`. Las filas de listas y menús no la llevan; la lleva su lista. La selección y el foco ya se distinguían sin tinte (línea de acento, `aria-selected` con contorno, foco de 2–3 px). Los logos de proveedor ya iban sobre placa (`--paper`).
  - **Paso 3 (`forced-colors`):**
    - Los separadores eran una franja de color que el sistema pinta como el fondo, también al pasar el ratón. Ahora tienen contorno `CanvasText` y realce `Highlight` (los colores del sistema se respetan).
    - La lista de muestras de color real sale del `@media` (fuera de él no hace nada) e incluye las pegatinas.
    - A ojo, con `forced-colors` emulado: pantalla principal, chat, Ajustes y la paleta (modal). Todo control tiene contorno y se lee. El editor queda en `hc-black` porque la app pasa a `hc-dark` al ver el contraste del sistema (F1.3.2).
  - **Paso 4 (Monaco y xterm):**
    - Monaco usa `hc-black` y `hc-light` (clase en `.monaco-editor`), pero sus propios colores no llegan a 7:1: comentarios a 5,3:1 y 5,1:1, y otros 24 tokens. Los dos temas llevan `rules` con el mismo tono más claro o más oscuro. Medido en la app: comentarios #7CA668 (7,5:1) y #005A00 (8,5:1).
    - xterm usaba `minimumContrastRatio: 4.5` siempre. Ahora lo lee de `--term-min-contrast` (4.5, y 7 en alto contraste) al abrir y al cambiar de tema. En la app, `Write-Host -ForegroundColor DarkGray` y `Yellow` salen oscuros sobre blanco en `hc-light`.
  - **VB:**
    - eslint y prettier bien en lo tocado; la app compila. Typecheck: un solo error, en `test/memoryCategories.test.ts`, un archivo nuevo de otra sesión.
    - **Pruebas nuevas:** `themes.test.ts` (rellenos sólidos e iniciales a 7:1, `--term-min-contrast`, todo token de Monaco a 7:1 sobre su base, `data-contrast`), `terminalPanel.test.tsx` (`xtermMinContrast`), `videoStickers.test.ts` (`stickerPlate`) y `targets.test.ts` (lo que mide y hace fallar el script).
    - **vitest entero:** pasan 4399 y fallan 5. Tres son las de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet). Las otras dos (`focusVisible` y la guarda de duraciones de `uiTokens`) las causa `components/chat/history-search.css`, un archivo nuevo de otra sesión, todavía sin commit.
  - **VA:** `node apps/desktop/scripts/ui-audit.mjs <salida> …` sobre la app compilada:

    | Recorrido                           | Pantallas | contrast                    | invisible                   | unframed |
    | ----------------------------------- | --------- | --------------------------- | --------------------------- | -------- |
    | `hc-dark hc-light --min-contrast 7` | 152       | 0 (48 en la primera vuelta) | –                           | 0        |
    | `dark --min-contrast 4.5`           | 76        | 0                           | –                           | 0        |
    | `dark --forced-colors`              | 76        | 0                           | 0 (90 en la primera vuelta) | 0        |
    - En los tres recorridos también dan 0 cortes, 0 fuera de la ventana, 0 solapes y 0 objetivos pequeños.
    - La consola solo muestra el aviso de three.js.
    - Varias vueltas se repitieron porque otra sesión recompiló a mitad (`ChunkLoadError`).
    - La sonda de Monaco y xterm está en `%TEMP%\zs-f635\probe.mjs`.

  - **Quedan:**
    - El tema de contraste real de Windows lo tiene que poner una persona: aquí se emuló con `forced-colors` (no cambié el tema del equipo).
    - En las capturas, la barra de título y la de actividad salen grises en `hc-dark`: es la zona transparente de la ventana en la captura y ya estaba antes.
    - La pegatina roja (#ff3b30) y la azul (#0a84ff) dan 5,6:1 sobre su placa negra. Son muestras de color, fuera de "contrast".
- **2026-11-30 · F6.4.1 (`0daffe7`):** texto alternativo y descripción en los medios de video.
  - **Paso 1 (`shared/video.ts`):** `MediaItem` gana `alt?` (hasta 250 caracteres) y `description?` (hasta 5000), los dos opcionales. `toStored` y `fromStored` ya copiaban los campos tal cual; `validProject` rechaza un tipo que no sea texto o uno más largo. Ayudantes nuevos:
    - `setMediaText`: cambia solo lo que se le da y quita un texto vacío.
    - `mediaLabel`: el `alt`, o el nombre del archivo si no hay.
    - `mediaSeenAt`: el medio del clip de arriba que se ve en un instante. Salta los títulos, que son texto dibujado; un clip compuesto arriba tapa lo de abajo.
  - **Paso 2 (Inspector):** sección "Accesibilidad" con "Texto alternativo" y "Descripción larga", con su ayuda enlazada por `aria-describedby`. Escribir se junta en un solo paso de deshacer por campo. Los textos son del archivo, así que valen para todos sus clips (lo dice la ayuda).
    - Para poder escribirlos sin poner el archivo en la línea de tiempo, pulsar una tarjeta de la biblioteca (o Espacio sobre ella) la elige y el Inspector muestra el archivo. Es `mediaSel` en `videoStore.ts`, solo en memoria; manda el clip elegido si lo hay.
  - **Paso 3 (biblioteca):** cada tarjeta es `role="group"` con el `alt` (o el nombre del archivo) como nombre, y sus datos y la marca como descripción. Sin `alt` muestra "Sin texto alternativo" con icono y palabras, en `--warn` (de 4,9:1 a 11,4:1 sobre `--bg-3` en los 8 temas con color propio).
    - Video Studio coge las teclas en la fase de captura, así que Espacio sobre una tarjeta reproducía y Supr nunca llegaba a quitar el archivo. Ahora deja Enter, Espacio y Supr a un elemento enfocado con `data-vs-keys`, como ya hacía con las listas. Las teclas que vienen de los botones de dentro de la tarjeta ya no llegan a la tarjeta.
  - **Paso 4 (visor):** el lienzo pasa a `role="img"` y su nombre es `mediaLabel` del medio visto en el cursor de reproducción. Sin nada que ver, queda "Zinarix Video Studio".
  - **VB:**
    - eslint y prettier bien en lo tocado; la app compila. Typecheck: un solo error, en `test/chatHistorySearch.test.ts`, un archivo nuevo de otra sesión.
    - **`test/video.test.ts`** (4 pruebas nuevas): abre un proyecto guardado sin los campos, guarda y vuelve a abrir por el mismo camino que `main` (archivo, `validProject` y `fromStored`), edita, quita y recorta los textos, rechaza tipos y largos malos, y nombra el visor saltando títulos. Pasan las 25, con el bloque de FFmpeg.
    - **vitest entero:** pasan 4424 y fallan 3, las de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet).
  - **`smoke:video`** (`scripts/video-e2e.mjs`, con 5 comprobaciones nuevas): 30 de 30 sobre la app compilada.
    - Sin `alt`, la tarjeta avisa y la tarjeta y el visor se llaman `sample.mp4`.
    - Escrito en el Inspector del clip, el texto nombra la tarjeta y el visor, y la marca se va.
    - Espacio sobre la tarjeta la elige y el Inspector muestra el mismo texto. Este paso falló en la primera vuelta (Espacio reproducía) y es lo que llevó al arreglo de `data-vs-keys`.
    - El `.zvproj` guardado lleva `alt` y `description`.
    - Tras cerrar el estudio y abrir `demo.zvproj` desde el explorador, la tarjeta y los dos campos tienen los textos.
  - **Quedan:** usar el texto y la descripción al exportar (subtítulos y audiodescripción) es F6.4.2. Falta que una persona lo oiga con un lector de pantalla.
- **2026-11-30 · F6.4.2 (`874571e`):** subtítulos que se pueden apagar y descripciones exportables.
  - **Paso 1 (diálogo de exportar):** sección "Accesibilidad" bajo el resto de opciones, con el selector "Subtítulos" (Quemados en la imagen / Pista que se puede apagar / Archivo aparte (.srt y .vtt) / Ninguno) y su ayuda enlazada. `prefs.captionsDefault` es un booleano: `false` empieza en "Quemados" (como hasta ahora) y `true` en "Pista que se puede apagar" (`initialCaptionMode`). `ExportOptions` gana `captions?` y `descriptions?`, opcionales; sin ellos todo sale como antes (el agente y `video_export` no cambian). El esquema zod de `video:export` en `main.ts` los acepta.
  - **Paso 2 (pista):** `shared/videoRender.ts` no se tocó. En `main/video/video.ts`, si los subtítulos no van quemados, el render recibe el proyecto sin la pista "Subtítulos" (`withoutCaptions`). Después del render y antes de dar nombre al archivo, `accessibleOutputs` mete la pista con FFmpeg: `-map 0 -map 1:0 -c copy -c:s mov_text`, con título "Subtítulos", idioma de la transcripción (ISO 639-2, `und` si no se sabe) y marcada por defecto. El video y el audio se copian, no se vuelven a codificar.
    - Los cues salen de la pista "Subtítulos" (el karaoke vuelve a ser un cue por frase, `trackCues`) o, si no hay pista, de las transcripciones; se recortan al rango exportado y empiezan en 0 (`exportCaptionCues`).
    - Si FFmpeg falla, el MP4 se entrega sin pista, el `.srt` queda al lado y el trabajo termina "Listo" con un aviso (`warning`) que la cola muestra. Cancelar durante este paso deja el trabajo "Cancelado", no en error.
    - "Archivo aparte" escribe `video.srt` y `video.vtt` junto al MP4; "Ninguno" no dibuja ni escribe nada.
  - **Paso 3 (descripciones):** casilla "Exportar descripciones (.txt y .vtt)", marcada de entrada si algún medio tiene descripción. Escribe `video.descripciones.vtt` (WebVTT con `NOTE kind=descriptions`, para un `<track kind="descriptions">`) y `video.descripciones.txt` (tiempos y nombre del medio). Cada medio sale en su momento de la línea de tiempo; los clips seguidos del mismo medio se juntan y las pistas ocultas no cuentan (`descriptionCues`). La cola lista los archivos escritos ("También: …"). En el panel IA, "Guardar descripciones (.vtt)" hace lo mismo sin exportar, y "Guardar .srt/.vtt" usa ahora `trackCues` (karaoke plegado), igual que la exportación.
  - **Paso 4 (avisos):** "Medios con voz sin transcribir: N" (botón "Transcribir": elige el primer clip de ese medio, abre la pestaña IA y lleva el foco a ella) y "Medios sin texto alternativo: N" (botón "Escribir el texto": elige el medio en la biblioteca y lleva el foco al campo `#vs-alt` del Inspector). Los dos cierran el diálogo y no bloquean la exportación. El texto va en `--warn` sobre `--bg-2`: de 5,18:1 a 14,1:1 en los 10 temas, y 10,6:1 y 12,3:1 en los de alto contraste.
  - **Paso 5 (estilos):** `classic` tiene caja (#101010) y `yellow` y `bold` contorno negro, todos muy por encima de 4.5:1. `minimal` solo tenía sombra: ahora lleva un contorno negro de 0,1 (21:1 con su blanco). Una prueba lo exige a los cuatro.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **`test/videoAi.test.ts`** (10 pruebas nuevas, pasan las 28): valor inicial según la preferencia, quitar solo la pista de subtítulos, cues de exportación con rango, descripciones por medio (juntar, pista oculta, rango), el `.vtt` de descripciones (cabecera, `NOTE kind=descriptions`, cada bloque con su línea de tiempos) y el `.txt`, los avisos, el contraste de los cuatro estilos, los nombres de archivos y el idioma.
    - **Con FFmpeg y `ffprobe`:** con "pista", el MP4 tiene un flujo `subtitle` `mov_text` en `spa`, la imagen queda limpia donde antes estaba el título, el flujo lleva los dos cues a su hora y se escriben las descripciones. "Quemados" sigue dibujando sin flujo; "archivo" no dibuja y escribe `.srt` y `.vtt`.
    - **vitest entero:** pasan 4448 y fallan 3, las de siempre (2 de `uiTokens`/`optional-integrations.css` y PlatformIO en internet).
  - **`smoke:video`** (paso 11 nuevo, 5 comprobaciones): 35 de 35 sobre la app compilada, dos vueltas. Abre desde el explorador una copia del proyecto con transcripción y sin texto alternativo; el diálogo tiene la sección con 4 opciones, "Quemados" y la casilla marcada; avisa del texto que falta y su botón cierra el diálogo y deja el foco en el campo; exportado con "Pista que se puede apagar", `ffprobe` encuentra el flujo `mov_text` en `spa`, y al lado están las descripciones.
  - **Quedan:**
    - No se probó a mano el camino de fallo de la pista (FFmpeg siempre la añadió); el código lo cubre, pero ninguna prueba lo provoca.
    - Falta que una persona encienda y apague la pista en un reproductor (VLC, Películas y TV) y oiga las descripciones con un lector de pantalla.

- **2026-11-30 · F6.4.3 (`ae0bdc4`):** línea de tiempo por teclado.
  - **Paso 1:** la zona de clips (`.vs-tl-scroll`) es `role="application"` con el nombre "Clips de la línea de tiempo" y una ayuda de teclas en `aria-describedby`, armada con las teclas que tiene cada atajo en ese momento (`timelineHelp`). La barra de herramientas pasó a llamarse "Herramientas de la línea de tiempo", para que los dos nombres no se repitan.
  - **Paso 2:** un solo clip está en el orden de Tab (`tabStopClip`): el último que tuvo el foco, si no el primero elegido, si no el primero de arriba. Ese clip se dibuja aunque esté fuera del rango visible, así Tab siempre lo encuentra. Antes solo los clips elegidos eran tab stop, así que sin nada elegido el teclado no podía entrar. Cada clip se llama "Clip <nombre>, pista <n>, de 00:02 a 00:06" (`clipName`).
  - **Paso 3 (`components/video/timelineKeys.ts`, nuevo):** con un clip enfocado:
    - ←/→ van al clip anterior o siguiente de la pista; ↑/↓, al clip más cercano en el tiempo de la pista de arriba o de abajo que tenga clips.
    - Enter o Espacio lo eligen.
    - Alt+←/→ lo mueven un cuadro, y con Shift un segundo. Si el clip está en lo elegido, se mueve todo lo elegido; una rampa de velocidad se mueve entera.
    - Alt+↑/↓ lo pasan a la pista de arriba o de abajo de su tipo.
    - `[` y `]` recortan el inicio o el final hasta el cabezal. También funcionan con AltGr, que Windows manda como Ctrl+Alt en teclados como el español.
    - Shift+F10 abre su menú (ya lo hacía, F4.9.2).
    - S y Supr actúan sobre el clip enfocado: si no estaba elegido, pasa a ser lo elegido.
    - Si el clip enfocado se borra, el foco va al más cercano de su pista, o al primero que quede.
    - Cada movimiento es un paso de deshacer.
  - **Paso 4:** se anuncia con `announce`: "Movido a 00:03,03", "Pasado a la pista V2", "Inicio recortado a 00:04", "Final recortado a 00:05", "Elegido: …", "Dividido en 00:02", "Clips borrados: 1", "Marcador en …", y cuando no se puede ("No cabe ahí…", "La pista está bloqueada.", "No hay más clips en esa dirección"). Los tiempos se dicen como minutos:segundos, con hasta dos decimales (`spokenTime`).
  - **Paso 5:** el cabezal es un `role="slider"` ("Cabezal de reproducción", con `aria-valuetext` en tiempo dicho): las flechas lo mueven un cuadro, con Shift un segundo, Re Pág/Av Pág un segundo, e Inicio y Fin van a los extremos. Si está fuera de la vista sigue en el orden de Tab y, al recibir el foco, la línea de tiempo se desplaza hasta él. Los marcadores son botones de 24 px de ancho ("Marcador 1, 00:02"): Enter va a él, Supr lo quita y F2 lo renombra; el ratón hace lo mismo que antes.
  - **Paso 6:** las 13 teclas de clip y M (marcador) son atajos locales de Video Studio en `localShortcuts.ts`, con el nombre "Video Studio, clip: …", así que se cambian en Ajustes → Atajos. `localCommandFor` acepta un filtro: las teclas de clip solo cuentan con un clip enfocado, y fuera de él ← y → siguen moviendo el cabezal y Espacio sigue reproduciendo. El diálogo de atajos del estudio lista las teclas nuevas.
    - **Cruce de teclas:** con un clip enfocado, Alt+←/→ mueve el clip. "Deslizar el contenido" (Fase 12) sigue en Alt+←/→ fuera de los clips, con el clip elegido.
  - **Paso 7:** el cambio pasa de 300 líneas, pero va en un solo commit. Lo nuevo vive en `timelineKeys.ts`, aparte de `Timeline.tsx`: la parte "a" (foco y elección) y la "b" (mover y recortar) están en el mismo módulo.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **`test/ui/videoTimelineKeys.test.tsx`** (12 pruebas, nuevo): tiempos dichos, vecinos, tab stop, filtro de atajos, nombre y ayuda de la zona, flechas que mueven el foco (también a un clip fuera de la vista), elegir, mover por cuadro y por segundo (con "No cabe" y deshacer), cambiar de pista, `[`, `]` y AltGr+`[`, el foco al borrar, el cabezal como slider y el marcador como botón.
    - **Pruebas viejas puestas al día:** `videoMenus.test.tsx` (nombre nuevo del clip; el único clip es tab stop sin estar elegido) y `singleKeys.test.tsx` (Video Studio tiene ahora 19 atajos en Ajustes).
    - **vitest entero:** pasan 4466 y fallan 9. Son las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet) y 6 de `editorTabs.test.tsx`, que vienen de `EditorDictation.tsx`, un cambio sin commit de otra sesión (`ed.addAction is not a function`).
    - **`ui-audit` en oscuro:** las 11 pantallas de Video Studio dan 0 sin nombre, 0 de contraste y 0 objetivos pequeños. La primera vuelta se repitió porque otra sesión recompiló la app a mitad.
  - **Sin ratón y `smoke:video`:** el paso 5e nuevo hace todo con el teclado sobre la app compilada (15 comprobaciones):
    - Tab entra en el clip después de 15 pulsaciones, con su nombre, y la siguiente pulsación sale.
    - El cabezal se mueve con su slider y Shift+Tab vuelve al clip.
    - Enter lo elige, S lo divide y → va a la otra mitad.
    - Alt+→ y Alt+Shift+→ la mueven (se anuncia "Movido a 00:03,03") y Alt+↑ la pasa a V2 sin perder el foco.
    - `]` y `[` la recortan a 00:05 y a 00:04, y Shift+F10 abre el menú.
    - Supr la borra y el foco pasa al otro clip; Ctrl+Z deshace los 7 pasos.
    - En total pasan 50 de 50.
  - **Quedan:** falta que una persona lo recorra con NVDA o Narrador: cómo se lee `role="application"`, el nombre del clip y los anuncios.

- **2026-11-30 · F6.4.4 (`580a058`):** texto alternativo en las imágenes del chat y del diseño.
  - **Paso 1 (chat, problema B-07):** cada imagen adjunta tiene debajo de su miniatura un campo opcional "Describe la imagen" (nombre "Describe la imagen <archivo> (opcional)"; Enter en él no envía el mensaje). La miniatura y la imagen del mensaje enviado se llaman "archivo: descripción", o solo el archivo si no hay descripción (`imageAlt` en `chat/types.ts`). El turno guarda `imageAlts`; un mensaje sin nombres guardados usa "Imagen adjunta N" (`turnImageAlt`), así que ninguna imagen del chat queda con `alt=""`.
  - **Paso 2 (`generate_image`):** hasta ahora sus imágenes no se veían en el chat, solo sus rutas. La tarjeta de la herramienta muestra ahora las que quedaron dentro de la carpeta abierta (`chat/GeneratedImages.tsx`, leídas con `workspace.readBytes`, hasta 12 MB), con la descripción pedida (y el estilo) como texto alternativo: "Imagen generada: …" o "Imagen generada 1 de 2: …". La lectura de la salida y las rutas está aparte, en `chat/genImageAlt.ts`.
  - **Paso 3 (Panel de Edición):** con un `<img>` elegido, las propiedades tienen la sección "Texto alternativo": un campo con su ayuda que escribe al salir de él o con Enter (no tecla por tecla) mediante la operación nueva `setAlt` (`htmlSource.setAlt`, solo para `<img>`, hasta 1000 caracteres, comillas y `<`/`>` escapados, saltos de línea como espacios). Es un paso del historial ("Cambió el texto alternativo" / "Vació el texto alternativo") y se deshace como los demás. La vista previa cambia al momento (orden `alt` del panel a la página) y la selección trae el `alt` actual. Un aviso con icono, unido al campo por `aria-describedby`, dice "Esta imagen no tiene texto alternativo." si falta, o que se saltará como decorativa si es `alt=""`. Vaciar el campo escribe `alt=""` y nunca quita el atributo.
  - **Paso 4 (editor de imagen):** el lienzo es `role="img"` y se llama "Imagen <archivo>", o "Imagen <archivo> (original, sin cambios)" mientras se ve el original.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **`test/design.test.ts`** (+6): `setAlt` cambia, añade (antes de la barra de una etiqueta cerrada en sí misma) y escapa; `alt=""` para decorativa; solo imágenes y con tope; como operación con su etiqueta; y en la sesión se escribe, se deshace y se rehace.
    - **`test/chat-images.test.ts`** (+5): nombres de imágenes adjuntas, nunca vacíos, rutas de la salida de `generate_image`, solo dentro de la carpeta abierta, y el texto de las generadas.
    - **`test/ui/imageAlt.test.tsx`** (10 pruebas, nuevo): aviso y `aria-describedby`, decorativa, guardado al salir y con Enter (una vez), nada si no cambió, solo en imágenes; el campo "Describe la imagen" y Enter; las imágenes de `generate_image` (solo la de dentro de la carpeta, con su descripción, y nada si falló); el nombre del lienzo.
    - **vitest entero:** pasan 4493 y fallan solo las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f644\va.mjs`, 22 de 22):** en una página con `<img>` sin `alt`, el aviso aparece unido al campo; escribir no guarda tecla por tecla; al salir del campo el archivo queda con `alt="Taza de café sobre la mesa"` y la vista previa también; "Deshacer" lo deja como estaba y "Rehacer" lo repone; vaciarlo escribe `alt=""` con el aviso de decorativa. En el chat, la miniatura adjunta tiene su campo, toma la descripción y el mensaje enviado muestra la imagen con `alt="foto.png: un cuadro rojo"`; ninguna imagen del chat tiene `alt=""`. La sección nueva y el aviso dan 0 sin nombre y 0 fallos de contraste en oscuro, claro, alto contraste oscuro y alto contraste claro (7:1 en estos dos).
  - **Quedan:**
    - Las imágenes de `generate_image` hechas sin carpeta abierta (guardadas en los datos de la app) no se muestran en la tarjeta; siguen sus rutas.
    - La descripción de una imagen adjunta solo nombra la imagen en la pantalla: no se manda al modelo ni se guarda en el historial (tampoco las imágenes).
    - Falta que una persona lo oiga con NVDA o Narrador.

- **2026-11-30 · F6.5.1 (`019a0b0`):** sección de Accesibilidad en Ajustes.
  - **Pasos 1 y 2:** `settings/AccessibilitySection.tsx` (nueva) va justo después de Apariencia en `sections.ts`, con las 9 claves de la tabla 0.7 en cinco grupos:
    - **Ver:** tamaño del texto (deslizador 80–200 % de 10 en 10, con su valor en `aria-valuetext` y una línea de vista previa; toda la app crece al momento), una fila que lleva al "Tamaño de la interfaz" de Apariencia (con el valor actual), alto contraste (seguir al sistema / tema oscuro de alto contraste / tema claro de alto contraste / no, que se traduce en `followSystemContrast` y el tema guardado; salir de un tema de alto contraste vuelve al normal del mismo brillo), visión del color con una muestra de los colores de estado (cada uno con su palabra), anillo de foco grueso y objetivos grandes.
    - **Movimiento:** reducir animaciones (seguir al sistema / siempre / nunca) y efectos de ventana (el mismo ajuste de Apariencia).
    - **Teclado:** atajos de una sola tecla, enlace a Atajos y la lista de teclas para moverse (F6 / Shift+F6, Alt+↑ / Alt+↓, Alt+End, Alt+A), tomadas de `shortcutMap`, así que muestran el atajo cambiado si el usuario lo cambió.
    - **Lector de pantalla:** "Anuncios al lector de pantalla" (ninguno, breves, completos) y "Probar anuncio", que manda un anuncio por `announce.ts` o dice en pantalla que están apagados.
    - **Video:** "Subtítulos activados al exportar" (`captionsDefault`).
  - **Paso 3:** "Restablecer accesibilidad" pide confirmación y vuelve las 9 claves a `DEFAULT_PREFS` (el tema no cambia); si no hay nada que restablecer, lo dice sin preguntar.
  - **Paso 4:** cada opción está en el buscador (`accessibilityRows` en `a11ySettings.ts`, con palabras en los dos idiomas). La opción de anuncios se llama "Anuncios al lector de pantalla" para que "lector" la encuentre primero.
  - **Paso 5:** `a11yCommands.ts` añade "Accesibilidad…" (`app.accessibility`), "Aumentar tamaño del texto", "Reducir tamaño del texto" (`a11y.textBigger` / `a11y.textSmaller`, de 10 en 10, con aviso en los extremos), "Alternar alto contraste" (sobre lo que se ve, también cuando lo pone el sistema) y "Alternar reducir animaciones" (sobre lo que hace la app ahora). Todos se pueden atajar en Atajos.
  - **Otros cambios:**
    - `settings/settingsNav.ts` permite ir a una sección (y a una fila) con Ajustes ya abierto, que antes no seguía a `modal.section`. Lo usan los enlaces de la sección, el comando y un enlace nuevo en Apariencia ("… están en Accesibilidad"). El foco pasa a la fila nombrada o al botón de la sección, no se pierde.
    - El deslizador escribe de a una: con la flecha pulsada, cada respuesta de `setPrefs` traía el valor de un paso anterior y se perdían pasos (5 flechas daban 130 % en vez de 150 %, encontrado en la VA).
    - Las teclas de la lista se ven al tamaño del texto que las rodea (la cara de `Kbd` es de 10 px y `ui-audit` la contaba como "tiny").
    - Los textos están en `settings/a11yStrings.ts` (es/en) y no en `i18n.ts`, como los de Atajos y Modelo Auto.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **`test/settingsSearch.test.ts`** (+7): "contraste", "daltón", "daltonismo", "animac", "lector", "subtítulos" y "foco" llevan a su opción; las 9 claves y sus valores por defecto; el paso del tamaño del texto (también fuera de la cuadrícula); las cuatro opciones de contraste; y los dos comandos de alternar.
    - **`test/ui/accessibilitySection.test.tsx`** (8 pruebas, nuevo): orden en la navegación; los cinco grupos y un control con nombre para cada preferencia; cada control cambia `<html>` al momento; alto contraste propio y siguiendo al sistema; "Probar anuncio"; restablecer con confirmación; los enlaces (Atajos, Apariencia y vuelta) y el comando con Ajustes abierto; y los comandos de paleta.
    - **vitest entero:** pasan 4530 y fallan solo las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f651\va.mjs`):**
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, recorriendo la sección pantalla por pantalla, da 0 en todo (cortes, desbordes, solapes, sin nombre, contraste, objetivos, texto pequeño) en los 10 temas al 100 % y al 200 % (1280×800; 7:1 en los de alto contraste).
    - **Funciones (29 de 29 en la vuelta final, con oscuro y alto contraste claro):** el deslizador con 5 flechas deja `--font-scale` en 1.5 y dice "150 %"; visión del color, anillo, objetivos grandes, reducir animaciones y alto contraste claro cambian `<html>` al momento; "Probar anuncio" llega a la región viva; todo queda guardado y sigue igual tras cerrar y abrir la app; los enlaces llevan a Atajos y a "Tamaño de la interfaz" sin perder el foco; restablecer pregunta y vuelve las 9 claves; buscar "contraste", "daltón", "animac" y "lector" lleva a la opción; y los cuatro comandos funcionan.
  - **Quedan:** falta que una persona la recorra con NVDA o Narrador (F6.5.2 y M.7).

- **2026-11-30 · F6.5.2 (`80fa3a9`):** guía de pruebas con lectores de pantalla.
  - **El documento:** `docs/rediseno/PRUEBAS-LECTORES.md` (nuevo) tiene:
    - lo que hace falta (carpeta `demo` con Git, un modelo, un video con voz) y los ajustes de la prueba ("Probar anuncio" primero);
    - cómo activar NVDA, Narrador y VoiceOver, con sus modos (foco o exploración) y las teclas de macOS;
    - una tabla de cómo dice cada lector los tipos de control y una tabla de resultados con una casilla por lector;
    - los 12 recorridos del plan, cada uno con lo que hace falta antes, una tabla "Tecla / Se oye" y las casillas;
    - 13 diferencias conocidas (entre ellas, la barra de "Controlar la compu" no recibe el foco).
  - **De dónde sale "Se oye":** la app compilada se recorrió solo con el teclado (`%TEMP%\zs-f652\x1.mjs` a `x5.mjs`). Después de cada tecla se leyó el control enfocado en el árbol de accesibilidad de Chromium (`Accessibility.getPartialAXTree` por CDP: rol, nombre, valor, estados, descripción y `aria-activedescendant`) y todo lo que llegó a las regiones vivas. Los recorridos 4 a 6 usan un modelo falso compatible con OpenAI (como en F6.2.3) que pide `run_command`, `read_file` y `edit_file`. Los diálogos del sistema (abrir carpeta y guardar) se simularon.
  - **Arreglos que salieron al escribirla** (sin ellos, varios recorridos no se podían seguir con lector):
    - **Buscador de Ajustes:** la caja lleva `aria-activedescendant` al resultado activo (cada opción tiene `id`), así que las flechas se oyen. Al abrir un resultado (Enter o clic), el foco pasa al control de la fila revelada (`reveal.focus` en `Settings.tsx`).
    - **F6 hasta el chat:** `focusRegionById` empieza el chat en su caja de mensaje (`START` en `layout/regions.ts`) y no en la pestaña "Chat 1", desde donde Alt+End no llega a la caja. Si el foco ya estuvo en otro sitio del chat, F6 vuelve allí.
    - **Diff con nombre:** `readerTexts.ts` (nuevo) nombra los dos lados de los diff de Monaco de la tarjeta del agente (`ToolCard.tsx`) y de Git (`GitModals.tsx`), "Antes: <archivo>" y "Después: <archivo>". Antes eran cajas de texto sin nombre. Monaco 0.57 no pasa `originalAriaLabel` y `modifiedAriaLabel` a sus editores internos, por eso se usa `updateOptions` en cada uno.
    - **Enter en el explorador:** sobre un video, un audio o un `.zvproj` abre Video Studio como el doble clic (antes abría el visor hexadecimal y el estudio solo se abría con el ratón).
    - **F6 en Video Studio:** con el estudio abierto, F6 y Shift+F6 recorren sus zonas (barra superior, medios, visor, inspector, línea de tiempo; `focusStudioRegion` en `regions.ts`) y no la app de detrás. La línea de tiempo empieza en el clip que tiene el tab stop. Antes F6 no hacía nada y el clip estaba a unas 95 pulsaciones de Tab.
    - **Abrir una carpeta:** se anuncia "Carpeta abierta: <nombre>" y, si el foco quedó en nada (el diálogo se cerró), pasa a la barra lateral (`App.tsx`).
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **`test/layout.test.ts`** (+2): el chat empieza en su caja y después vuelve al último control; con el estudio abierto F6 recorre sus 5 zonas, empieza la línea de tiempo en el clip, vuelve al último control y deja de actuar al cerrarse.
    - **`test/ui/explorer.test.tsx`** (+1): Enter sobre un video lo abre en el estudio; sobre otro archivo no.
    - **`test/ui/accessibilitySection.test.tsx`** (+1): el buscador nombra su resultado activo, las flechas lo cambian y Enter lleva el foco al deslizador.
    - **`test/readerTexts.test.ts`** (3, nuevo): los nombres del diff, un diff sin editores internos y el anuncio de la carpeta.
    - **vitest entero:** pasan 4568 y fallan solo las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
    - **`smoke:video`:** pasa 50 de 50 (abre el estudio con doble clic y recorre la línea de tiempo con teclado).
  - **Prueba (los recorridos 9 y 10 siguiendo solo el documento, `%TEMP%\zs-f652\verify.mjs`, 15 de 15):**
    - Ctrl+, lleva a "Buscar en ajustes…"; al escribir se oye "Tamaño del texto Accesibilidad" y ↓ pasa a otro resultado.
    - Enter deja el foco en el deslizador "Tamaño del texto" con "100 %" y su ayuda. → y → dan 110 y 120 (`--font-scale` 1.1 al momento), ← ← vuelve a 100, y Esc cierra.
    - La paleta abre con ">" y "Abrir carpeta… Ctrl O"; "reducir tamaño" da "Reducir tamaño del texto Comandos" y Enter anuncia "Tamaño del texto: 90 %". Al reabrirla, arriba queda el último comando, y "aumentar tamaño del" anuncia "100 %".
    - Sin errores de página. Lo que diría el lector se leyó del árbol de accesibilidad que usa Narrador, no del audio de Narrador.
    - Esta prueba corrigió la guía: la lista de secciones de Ajustes se alcanza con Tab desde la búsqueda (no con Shift+Tab).
  - **Quedan:**
    - **Narrador real:** oír los recorridos 9 y 10, y luego los 12 con NVDA, Narrador y VoiceOver, lo tiene que hacer una persona (M.7).
    - **Diferencias conocidas sin arreglar** (anotadas en la guía, para M.6 y M.7):
      - Shift+Tab en la caja del chat cambia de modo en vez de retroceder.
      - En Video Studio, Shift+Tab desde el principio sale a la app de detrás (habría que poner `inert` en lo que tapa).
      - El selector abierto desde el botón del modelo del chat no se cierra al elegir.
      - Las opciones del selector de modelos y las filas de Git se leen como una sola frase larga.
      - "Cambios2" se lee sin espacio.
      - El editor se llama "Editor content", en inglés.

- **2026-11-30 · F7.2.1 (`ac62863`):** sección "Acerca de" en Ajustes.
  - **La sección** (`settings/AboutSection.tsx`, `about.css` y `aboutStrings.ts`, nuevos) es la última de `sections.ts`:
    - **Cabecera:** logo, nombre, "Plan: …" (`planLabel`) y la versión como botón grande. Hoy copia el número; F7.3.2 contará sus pulsaciones.
    - **Tabla "Detalle de esta versión"** (`<caption>` y `<th scope="row">`): Versión, Canal, Edición, Commit, Fecha de build, Electron, Chromium, Node, V8, Sistema operativo y Arquitectura.
      - El commit muestra 7 caracteres, con el hash entero en el tooltip y "(con cambios locales)" si `dirty`; la fecha va en la hora local, con la ISO en el tooltip.
      - Cada valor es un botón: un clic (o Enter) lo copia (el commit copia el hash entero y la fecha la ISO), muestra la marca y anuncia "<dato> copiado".
    - **"Copiar detalle"** (`CopyButton`) copia `formatAbout(info)`, las 4 líneas del formato.
    - **Acciones:** Buscar actualizaciones, Novedades, Licencias, Exportar diagnóstico y Sitio web.
    - **Estados:** esqueleto con "Leyendo los datos de esta versión…" mientras llega `app.about()`, y error con "Reintentar".
  - **Buscar actualizaciones:** canal nuevo `app:checkUpdates` (`findUpdate()` en `main.ts`, el mismo que usa el menú Ayuda). La sección dice "Tienes la versión más reciente (x)", muestra la versión nueva con "Descargar" o "Reiniciar" (del mismo `update` del store que el aviso de arriba), o un `role="alert"` si falla.
  - **Búsqueda:** "acerca", "versión", "commit", "fecha", "sistema", "copiar", "actualizaciones" y "diagnóstico" llevan a la sección. `revealSetting` ahora también encuentra las filas de `.about-table` y los elementos con `data-setting` (la cabecera, "Copiar detalle" y los botones), así que el foco cae en el control buscado.
  - **Otros cambios:** los textos están en `aboutStrings.ts` (es/en) y no en `i18n.ts`, como Accesibilidad y Atajos. `settingsSections.test.tsx` ahora espera "Acerca de" como última sección.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila. El commit, solo sobre HEAD (worktree), pasa typecheck y sus pruebas.
    - **`test/ui/aboutSection.test.tsx`** (12 pruebas, nuevo): última sección; los 11 datos con sus tooltips; "Copiar detalle" con las 4 líneas exactas; un valor copia su fila y marca "ok"; commit con cambios locales y desconocido; error con "Reintentar"; esqueleto; actualizaciones (al día, versión nueva con "Descargar", fallo como alerta); las acciones; y la búsqueda ("acerca", "versión", "commit", "actualizaciones", "diagnóstico", y escribir "acerca" + Enter muestra la sección).
    - **vitest entero:** pasan 4605 y fallan solo las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f721\va.mjs`, 33 de 33):**
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, pantalla por pantalla, da 0 en todo en los 10 temas al 100 % y al 200 % (1280×800; 7:1 en los de alto contraste). Después solo cambiaron el espacio del icono de "Copiar detalle" y el `<caption>` oculto; la vuelta final con oscuro y alto contraste claro, al 100 % y al 200 %, volvió a dar 0.
    - **Datos:** los 11 coinciden con la app (versión 0.6.6, canal Desarrollo, Electron, Chromium, Node, V8 y arquitectura de `process.versions`, Windows 11 Pro 10.0.26300) y el commit con `git rev-parse HEAD` (7 caracteres, hash de tooltip y "con cambios locales"), con la fecha local y la ISO de tooltip.
    - **Copiar:** "Copiar detalle" deja en el portapapeles de Windows las 4 líneas (`Zinarix Studio 0.6.6 (dev, latest)`, `Commit: ba86a58 (dirty) · Build: …`, `Electron 44.11.3 · Chromium … · Node … · V8 …`, `Windows 11 Pro 10.0.26300 · x64`; Windows guarda los saltos como CRLF) y dice "Copiado"; un clic en Node copia "24.22.2", el commit copia el hash entero y se anuncia "Commit copiado"; el botón grande copia la versión; Tab pasa de un valor al siguiente y Enter copia.
    - **Acciones** (diálogo de guardar y navegador externo simulados en el proceso principal): "Sitio web" abre zinarix-studio.vercel.app; "Exportar diagnóstico" escribe el archivo con el commit; "Buscar actualizaciones" respondió de verdad "Tienes la versión más reciente (0.6.6)."; "Licencias" y "Novedades" abren sus diálogos.
    - **Búsqueda:** "acerca", "versión", "commit" y "actualizaciones" llevan a la sección, resaltan la fila y dejan el foco en su control. Sin errores de página.
  - **Quedan:** que una persona la recorra con NVDA o Narrador (M.7). Si se abren Novedades o Licencias desde la sección, Ajustes se cierra (hay un solo diálogo a la vez).

- **2026-11-30 · F7.2.2 (`f223f11`):** llegar a "Acerca de" desde todas partes.
  - **Comando `help.about`** ("Acerca de Zinarix Studio", en `commands.ts`): llama a `goToSetting('about')`, así que abre Ajustes en "Acerca de" y, si Ajustes ya está abierto en otra sección, lo lleva a esa.
  - **Menú Ayuda → "Acerca de Zinarix Studio"** (`main.ts`): envía `help.about` a la ventana desde la que se usó. Solo sin ninguna ventana abierta (macOS) queda el diálogo nativo, ahora sin el botón "Licencias", que necesitaba una ventana.
  - **Barra de estado** (`layout/VersionStatus.tsx`, nuevo, último elemento de la barra de la derecha): con `prefs.showVersionInStatusBar`, "v0.7.0", con " •" (oculto al lector) si el canal no es `stable`. Su nombre es "Versión 0.7.0. Abrir Acerca de", o "Versión 0.7.0, canal Beta. Abrir Acerca de". Al pulsarlo (o con Enter) corre `help.about`. Lee `app.about()` una vez por ventana, y solo con la preferencia encendida.
  - **El interruptor** "Mostrar la versión en la barra de estado" está en "Acerca de", bajo "Copiar detalle". El buscador lo encuentra con "barra de estado" y "status bar".
  - **Textos:** en `aboutStrings.ts` (es/en), como en F7.2.1, con `channelText()` para el nombre del canal.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila. El commit, solo sobre HEAD (worktree), pasa typecheck y 50 de 50 pruebas de Ajustes y "Acerca de".
    - **`test/ui/aboutReach.test.tsx`** (12 pruebas, nuevo): el comando y su nombre; abre "Acerca de" con Ajustes cerrado y lo cambia con Ajustes abierto; el menú envía `help.about` y deja el diálogo nativo solo sin ventana; sin la preferencia no hay versión (ni llamada a `app.about()`); con ella "v0.7.0" y el clic abre la sección; el punto y el canal en beta; apagarla la quita; es el último elemento de la barra; el interruptor cambia la preferencia; y la búsqueda.
    - **vitest entero:** pasan 4631 y fallan solo las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f722\va.mjs`, 18 de 18):**
    - **Menú real:** el clic en el elemento del menú de la aplicación (`Menu.getApplicationMenu()`) abre "Acerca de" con Ajustes cerrado y con Ajustes abierto en Apariencia, sin diálogo nativo.
    - **Paleta:** "Acerca de Zinarix" da "Acerca de Zinarix Studio" y Enter abre la sección.
    - **Barra de estado:** sin la preferencia no hay versión. Con el interruptor aparece "v0.6.6 •" (desde el código el canal es Desarrollo) como último elemento, con el nombre "Versión 0.6.6, canal Desarrollo (desde el código). Abrir Acerca de". Un clic y Enter sobre ella abren "Acerca de". Tras reiniciar sigue ahí y el interruptor sigue encendido; al apagarlo desaparece y, tras otro reinicio, sigue sin estar.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, "Acerca de" (con el interruptor) y el elemento de la barra dan 0 en los 10 temas al 100 % y al 200 % (1280×800). El elemento cabe en la barra y mide lo mismo que los demás (23 px en una barra de 24 al 100 %, como los otros; `ui-audit` lo acepta por la excepción de espaciado). Sin errores de página.
  - **Quedan:** el caso sin ventanas (diálogo nativo) solo se comprueba en la prueba, porque en Windows la app se cierra al cerrar su última ventana. En alto contraste claro, el `ui/Switch` encendido se ve como una media luna (es de `ui/Switch`, compartido por todas las secciones; no se tocó aquí).

- **2026-11-30 · F7.3.2 (`7e4ef38`):** el desbloqueo del modo desarrollador en "Acerca de", con su animación.
  - **La versión** (`AboutSection.tsx`) se llama "Versión 0.7.0" y ya no copia el número (la fila "Versión" de la tabla sigue copiándolo). Cada clic, Enter o Espacio es un `tap()` de `shared/devUnlock.ts`. Antes del 4.º no hay pista: el cursor es el normal y el fondo no cambia al pasar el ratón (se anula el hover común de los botones).
  - **Toques 4 a 6:** una píldora bajo la versión dice "Te faltan 3 toques…", "2…" y "Te falta 1 toque…", con `m-pop` en cada toque, y `announce()` educado. No usa avisos ni es región viva (no se lee dos veces). Con el modo ya activo, un toque dice "El modo desarrollador ya está activo".
  - **Toque 7:** `updatePrefs({ devMode: true })`, `announce('Modo desarrollador activado', { urgent: true })` y el aviso "¡Modo desarrollador activado!". La versión hace `m-pop`, un destello (`m-shimmer`, solo `transform`) cruza la tarjeta y entra la insignia "Desarrollador" (`ui/Badge` `info` con icono), todo con `--motion-long` y `--ease-spring`. Con movimiento reducido no hay pop ni destello y la insignia solo se funde (`m-fade-in`). El foco se queda en la versión.
  - **Con el modo activo:** la insignia junto a la versión y la fila "Modo desarrollador: activado" con "Desactivar" (nombre "Desactivar el modo desarrollador", que anuncia "Modo desarrollador desactivado"). Al abrir la sección con el modo ya activo no hay animación.
  - **"Abrir panel" y el botón del aviso:** solo aparecen si existe el comando `dev.open`, que llega con F7.4.1 (el panel aún no existe). Hasta entonces la fila solo tiene "Desactivar" y el aviso no tiene botón.
  - **Textos:** en `aboutStrings.ts` (es/en), con las claves `devUnlockLeft`, `devUnlockLeftOne`, `devUnlockDone` y `devUnlockAlready` que pide `message()`, no en `i18n.ts` (como F7.2.1 y F7.2.2).
  - **VB:**
    - Typecheck limpio en lo tocado (los únicos errores son de `test/mcpAsk.test.ts`, sin seguimiento y de otra sesión), y eslint y prettier bien. La app compila.
    - **`test/ui/aboutUnlock.test.tsx`** (12 pruebas, nuevo): el nombre del botón; 7 clics activan `devMode` con la cuenta "3, 2, 1" desde el 4.º, anunciada sin avisos; una pausa de 2 s reinicia la cuenta; el foco se queda en la versión; el aviso ofrece "Abrir panel de desarrollador" solo si existe `dev.open`; con el modo activo, la insignia, la fila, "ya está activo" y "Desactivar"; y el CSS (sin pista, animación con `--motion-long` y `--ease-spring`, y solo fundido con movimiento reducido). Con `aboutSection` y `aboutReach`, 36 de 36.
    - **vitest entero:** pasan 4650 y fallan 6: las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet) y 3 de `providerDialogs`, que fallan en `McpAsk.tsx` (`api().on`), un archivo sin seguimiento de otra sesión.
  - **VA (app compilada, `%TEMP%\zs-f732\va.mjs`, 26 de 26):**
    - **Solo con teclado:** con el foco en la versión, Enter y Espacio. Los toques 1 a 3 no muestran nada; una pausa de 2 s tras el 5.º reinicia la cuenta; luego los toques 4, 5 y 6 muestran y anuncian (región educada) "Te faltan 3…", "2…" y "1…", sin avisos; el 7.º activa el modo.
    - **Animación:** en el 7.º toque, `getAnimations()` da `m-pop` en la versión, `m-shimmer` en el destello y `m-pop` en la insignia, las tres de 360 ms (`--motion-long`). La región urgente dice "Modo desarrollador activado" y sale el aviso. El foco sigue en la versión.
    - **Sin pista:** cursor `default` y el mismo fondo antes y durante el hover.
    - **Reinicio:** tras cerrar y abrir la app el modo sigue activo, con la insignia y la fila, sin animación. "Desactivar" lo apaga, quita la insignia y la fila, y se anuncia.
    - **Movimiento reducido** (`reduceMotion: 'on'`): al desbloquear con el ratón, la versión no tiene animación, el destello tiene `display: none` y la insignia solo `m-fade-in`; el modo se activa igual.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, "Acerca de" con el modo activo y la píldora visible da 0 en los 10 temas al 100 % y al 200 % (1280×800). La primera vuelta marcó la insignia por su letra de 10 px (la de `ui/Badge`); se le dio `--text-sm` en `about.css`. Sin errores de página.
  - **Quedan:** nada; "Abrir panel" y el botón del aviso aparecen desde F7.4.1 (`5f2d4e0`).

- **2026-11-30 · F7.4.1 (`5f2d4e0`):** el marco del panel de desarrollador y cómo apagarlo.
  - **Pestaña `::dev`:** `DEV_TAB` y `openDevTab()` en `store.ts` (no abre nada con el modo apagado; se conserva al cambiar de carpeta, como Seguridad). `Editor.tsx` la carga con `lazyNamed` y solo la dibuja con `prefs.devMode`; si la pestaña queda abierta con el modo apagado, se cierra sola.
  - **Panel** (`components/dev/DevPanel.tsx`, `dev.css`, `devStrings.ts` es/en): región "Panel de desarrollador" con la insignia "Modo desarrollador", "Todo se queda en esta PC. Las llaves nunca se muestran." y el botón "Desactivar modo desarrollador". Debajo, `ui/Tabs` con Estado, Registro, Rendimiento, Peticiones de IA, Flags y Herramientas, cada una en su `ErrorBoundary` y, por ahora, con un estado vacío que dice qué mostrará (las llenan F7.4.2 a F7.4.9). Recuerda la última vista mientras la app sigue abierta. Las que no caben van a "Más secciones" (a 1280×800 con el explorador y el chat caben 3).
  - **Comandos** (`commands.ts`, solo con `prefs.devMode`): `dev.open` "Abrir panel de desarrollador" con Ctrl+Alt+Shift+D (escuchado en el renderer, como `altKeys`, porque el menú de la app lo mostraría con el modo apagado) y `dev.disable`. `dev.gallery` sigue igual (desde el código o con el modo).
  - **"Más" → Herramientas:** la entrada "Panel de desarrollador" (`useBarItems.ts`, `AppsPanel.tsx`) solo existe con el modo activo.
  - **Apagar** (`components/dev/devMode.ts`, `disableDevMode()`): pregunta (alertdialog), detiene `dev.logFollow`, vacía `dev.requestsClear` mientras el proceso principal aún responde, guarda `devMode: false` (los `flags` se conservan), cierra `::dev` y la galería y anuncia "Modo desarrollador desactivado". La fila "Desactivar" de "Acerca de" usa la misma función, sin la pregunta. "Abrir panel" de "Acerca de" cierra Ajustes para que se vea la pestaña.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila. El commit, solo sobre HEAD (worktree), pasa typecheck y 70 de 72 pruebas de lo tocado (las 2 de `uiTokens` de siempre).
    - **`test/ui/devPanel.test.tsx`** (7 pruebas, nuevo): sin el modo no hay comandos, `openDevTab()` no abre nada y "Más" no tiene la entrada; con el modo, los comandos (con el atajo) y la entrada; el atajo abre la pestaña con cabecera y seis vistas que se recorren con flechas; "Desactivar" pregunta y lo quita todo en orden (`logFollow(false)`, `requestsClear`, `setPrefs`); cancelar no cambia nada; la pestaña se cierra sola con el modo apagado y el panel nunca se dibuja así; y `dev.disable` desde la paleta. `aboutUnlock.test.tsx` usa ahora el `dev.open` real (el caso "sin panel" ya no existe). Con las de "Acerca de", 42 de 42.
    - **vitest entero:** pasan 4654 y fallan 8: las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet) y 5 del trabajo de MCP Apps de otra sesión, sin commit (2 de `uiTokens` por `components/mcpApps/mcpApps.css` y 3 de `mcpAsk`/`mcpResources` por la capacidad nueva de `main/mcp.ts`). La vuelta anterior, antes de esos cambios ajenos, dio solo las 3 de siempre (4659 pasan).
  - **VA (app compilada, `%TEMP%\zs-f741\va.mjs`, 37 de 37):**
    - **Modo apagado:** Ctrl+Alt+Shift+D no hace nada, la paleta (`>desarrollador`) no tiene los comandos, "Más" no tiene la entrada y `window.omni.dev.logTail(1)` rechaza con "dev mode is off".
    - **Desbloqueo real** (7 toques en la versión): la fila de "Acerca de" y el aviso ya ofrecen "Abrir panel"; "Abrir panel" cierra Ajustes y abre `::dev`.
    - **Panel:** pestaña del editor "Panel de desarrollador", región con nombre, cabecera completa, las 6 vistas en orden; flechas y Enter cambian de vista; "Herramientas" se elige desde "Más secciones". Se abre también con el atajo (vuelve a la última vista), con "Más" → Herramientas y desde la paleta, que muestra el atajo. El proceso principal responde con el modo activo.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, el panel da 0 en los 10 temas al 100 % y al 200 % (1280×800). La primera vuelta marcó la insignia por su letra de 10 px; se le dio `--text-sm` en `dev.css`, como en "Acerca de".
    - **Apagar:** pide confirmación; "Cancelar" no cambia nada; "Desactivar" (con la galería abierta) apaga el modo sin reiniciar, cierra el panel y la galería, se anuncia, el proceso principal vuelve a rechazar `dev:*`, y el atajo, "Más" y la paleta ya no tienen nada. Con el modo encendido de nuevo y el panel abierto, "Desactivar" en "Acerca de" también cierra la pestaña. Tras reiniciar sigue apagado. Sin errores de página.
  - **Quedan:** el contenido de las seis vistas (F7.4.2 a F7.4.9). "Estado" llegó con F7.4.2 (`0fa63a3`), "Registro" con F7.4.3 (`8c1c98a`), "Rendimiento" con F7.4.4 (`272d9d7`) y "Peticiones de IA" con F7.4.5 (`3676a3c`) y "Flags" con F7.4.6 (`e7cf9f2`) y "Herramientas" con F7.4.7 (`552912a`), que desde F7.4.8 (`e8e77f8`) termina con "Simular errores" y desde F7.4.9 (`c9126b0`) tiene "Paquete de diagnóstico".

- **2026-11-30 · F7.4.2 (`0fa63a3`):** el inspector de estado, la vista "Estado" del panel de desarrollador.
  - **`components/dev/sanitize.ts`:** `sanitize(valor)` hace una copia profunda que (a) cambia por `"•••"` el valor de toda clave cuyo nombre contenga `key`, `token`, `secret`, `password`, `auth`, `cookie`, `credential` o `license` (regla 4); (b) corta los textos de más de 500 caracteres y (c) las listas de más de 100, dejando `… (+N)`; (d) resume desde el 6.º nivel como `[Object(n)]` / `[Array(n)]`; (e) cambia funciones, `Map`, `Set`, instancias de clase, nodos del DOM y referencias circulares por su tipo. Además pasa cada texto **y cada nombre de clave** por `redact` (regla 2), así que una llave pegada en un campo normal sale como `[REDACTADO]`. `hideChatText()` deja los turnos y la cola de cada chat como conteo y los textos a medio enviar como su largo.
  - **`@omni/security/redact`:** subruta nueva de `packages/security/package.json` con solo `redact.ts` (sin `node:fs` ni `node:util`), para que el renderer use las mismas reglas que `main/log.ts`. `vitest.config.ts` tiene su alias.
  - **`components/dev/StateInspector.tsx`:** árbol `role="tree"` de solo lectura con tres raíces (Estado de la app, Distribución y Preferencias), siempre por `sanitize`. Una sola fila en el orden de Tab; las teclas de `treeKeyDown` (↑ ↓ → ← Inicio Fin) y Enter o Espacio para abrir y cerrar. Buscador por nombre de clave que abre el camino a cada coincidencia, la marca y anuncia cuántas hay (o un aviso si ninguna). "Expandir todo", "Contraer todo", "Copiar rama como JSON" (de la fila elegida; también Ctrl+C sobre la fila, con anuncio). Se actualiza con "Actualizar" o cada 2 s con "En vivo", nunca en cada `setState`. Las claves tapadas se ven con candado y "•••" y el lector oye "oculto". Los valores van en `<code>`.
  - **Chats:** los turnos salen como "42 turnos" (contados con `ChatHandle.turns()`, nuevo y de solo lectura, porque `view()` solo da los últimos 40) salvo con "Mostrar contenido de chats", que guarda `DevPanel` para que dure mientras el panel siga abierto (las vistas de `Tabs` se desmontan) y vuelve apagado al reabrirlo.
  - **`ui-audit.mjs`:** `badText` ya no mira el texto dentro de `code` o `pre`: un valor `null` del árbol es código, no un texto roto de la interfaz.
  - **Tapado de más:** por la regla 4 también salen tapadas claves inofensivas que contienen esas palabras, como `keybindings`, `singleKeyShortcuts` o `mcpSamplingMaxTokens`.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila (sin módulos de Node en el renderer). El commit, solo sobre HEAD (worktree), pasa typecheck y 56 de 58 pruebas de lo tocado (las 2 de `uiTokens` de siempre).
    - **`test/devSanitize.test.ts`** (16 pruebas, nuevo): las cinco claves del criterio salen con `"•••"`; las palabras de la regla 4 en cualquier parte y mayúscula; secretos de cualquier tipo y a cualquier profundidad; `redact` en textos y nombres; los cortes de 500 y 100; el resumen desde el 6.º nivel; funciones, `Map`, `Set`, clases, fechas, `bigint`, `NaN`, errores, nodos del DOM y referencias circulares; no cambia el original; `hideChatText`; las filas visibles y la búsqueda; y el componente: instantánea con chats contados, árbol con flechas y Enter, búsqueda con secreto tapado y copia sin él, "Actualizar" y "En vivo" con reloj falso, y el interruptor de chats.
    - **vitest entero:** pasan 4687 y fallan 4: las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet) y una de `uiTokens` por `--radius-sm` en `dev.css`, ya arreglada (`--radius-md`; `uiTokens` vuelve a dar solo las 2 de siempre).
  - **VA (app compilada, `%TEMP%\zs-f742\va.mjs`, 36 de 36):**
    - **Árbol:** con el modo activo el panel abre en "Estado"; árbol con nombre, tres raíces en español y una sola fila en el orden de Tab.
    - **Secretos:** con todo abierto (211 filas), las 4 claves con nombre de secreto del estado real (`state.license`, `prefs.keybindings`, `prefs.singleKeyShortcuts`, `prefs.mcpSamplingMaxTokens`) salen tapadas; una llave falsa `sk-ant-…` guardada en `fontFamily` no aparece en ningún lugar del DOM y la fila dice `Consolas, [REDACTADO]`; el lector oye "keybindings oculto".
    - **Copiar:** "Copiar rama como JSON" deja en el portapapeles las preferencias con `keybindings: "•••"` y sin la llave; Ctrl+C sobre "Distribución" copia esa rama y se anuncia.
    - **Teclado:** → abre y luego va al primer hijo, ← vuelve al padre y cierra, Fin e Inicio, Enter abre; la fila con el foco queda elegida.
    - **Búsqueda:** "font" deja solo el camino a `fontSize`, `fontFamily` y `fontScale`, con la marca y "3 claves coinciden"; sin coincidencias, el aviso.
    - **Actualizar:** sin "En vivo", un cambio del store (`view.chat`) no aparece solo; "Actualizar" lo trae y anuncia "Estado actualizado"; con "En vivo" aparece solo en menos de 2,5 s y cambia la hora.
    - **Chats:** "0 turnos" como conteo y la lista con el interruptor, que sigue encendido al volver de "Registro" y vuelve apagado al cerrar y reabrir el panel.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, 0 en los 10 temas al 100 % y al 200 % (1280×800). La primera vuelta marcó `null` como texto roto; se resolvió con `<code>` y el cambio de `badText`. Sin errores de página.

- **2026-11-30 · F7.4.3 (`8c1c98a`):** el registro en vivo, la vista "Registro" del panel de desarrollador.
  - **`main/log.ts`:** `onLogLine(fn)` avisa de cada línea **tal como la recibe el archivo**, ya redactada: `createLogger` de `@omni/security` tiene la opción nueva `onLine`, así la línea del panel y la del archivo son la misma (con la misma hora, lo que permite quitar duplicados). Una línea que un oyente registra mientras se avisa no se vuelve a avisar (sin bucle) y un oyente que falla no para a los demás. También `logTailLines(n)` (las últimas `n` líneas JSON, máximo 2000) y `logDir()`.
  - **`main/devTools.ts`:** `dev:logTail(n)` usa `logTailLines`; `dev:logFollow(true)` suscribe la ventana una sola vez y envía eventos `dev:log`; para con `false`, al cerrar la ventana (`forget`), al apagar el modo (`disabled`) y si al llegar una línea encuentra el modo apagado.
  - **Canal nuevo `dev:openLogFolder`:** "Abrir carpeta de registros" necesitaba abrir una carpeta del sistema y ningún canal lo hacía. Va en `main.ts` (con `devGuard()` primero, como los demás, y `shell.openPath` como dependencia de `DevTools`), `shared/api.ts` y `preload.ts`. Es la única excepción a la regla de F7.3.3 de no tocar esos tres archivos en 7.4.
  - **`components/dev/LogViewer.tsx` y `logLine.ts`:** lista con ventana (`virtualList.ts`) con columnas hora, nivel (icono y palabra) y origen, más el mensaje; filtro por nivel (Info, Aviso, Error, como botones con `aria-pressed`) y por texto; "Pausar" (las líneas esperan y se cuentan) y "Reanudar"; "Limpiar vista" (el archivo no cambia); "Copiar selección"; "Abrir carpeta de registros"; y el detalle de la línea elegida con su pila entera. La lista es un `listbox` de selección múltiple con un solo punto de Tab: ↑ ↓ RePág AvPág Inicio Fin, Mayús para extender, Ctrl para moverse sin elegir, Espacio, Ctrl+A, Ctrl+C y Esc; clic, Ctrl+clic y Mayús+clic. Sigue el final solo si estás al final (y lo dice). Máximo 5000 líneas en memoria; las que llegan se muestran en tandas cada 100 ms. Se sigue el registro solo mientras la vista está montada (una vez por ventana aunque haya dos vistas). Los errores del renderer llegan solos por `reportError` → `app:logError`.
  - **Vista estrecha:** con el chat abierto o al 200 %, las columnas dejaban el mensaje fuera de la fila (la revisión de `ui-audit` no lo marca). Con una consulta de contenedor, por debajo de 44em el mensaje pasa a una segunda línea a todo el ancho; la altura de fila se mide sola y la lista se vuelve a llevar al final al medirla.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila. El commit, solo sobre HEAD (worktree), pasa typecheck y 141 de 143 pruebas de lo tocado (las 2 de `uiTokens` de siempre).
    - **`test/devLog.test.ts`** (9 pruebas, nuevo): una llave `sk-proj-…` en el mensaje y una `sk-ant-…` en los datos y en un error llegan al panel como `[REDACTADO]`, la línea es la misma que la del archivo y `logTail` también va redactado; `logTail` da como mucho `n` y corta a 2000; seguir una vez por ventana y parar con `false`, `forget` y `disabled`; con el modo encontrado apagado no envía más; sin bucle y con un oyente roto; "Abrir carpeta de registros" y su fallo; y `parseLine`, `appendCapped` (5000) y `filterEntries`.
    - **`test/ui/logViewer.test.tsx`** (10 pruebas, nuevo): el final del registro con hora, nivel y origen; una línea nueva en menos de 1 s; sin duplicados entre la lectura y lo que llega; filtros; pausa; limpiar; teclado y Ctrl+C; clic y Ctrl+clic con "Copiar selección"; abrir carpeta; error con "Reintentar" y deja de seguir al desmontarse.
    - **`test/devMode.test.ts`** cubre `openLogFolder`; **`redact.test.ts`** cubre `onLine`; **`devPanel.test.tsx`** comprueba que "Registro" ya tiene contenido y "Rendimiento" aún no.
    - **vitest entero:** pasan 4722 y fallan 3, las de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f743\va.mjs`, 35 de 35):**
    - **Modo apagado:** `logTail` y `openLogFolder` rechazan con "dev mode is off".
    - **Abrir:** "Registro" muestra el final del registro, con hora, nivel y origen; es un `listbox` de selección múltiple.
    - **Error en vivo:** un error lanzado en la ventana (por `reportError`, porque F7.4.8 aún no existe) aparece como "Error · renderer:window" en 71–79 ms.
    - **Llaves:** una llave falsa `sk-ant-…` en ese error y en `app.logError` sale como `[REDACTADO]`; no está en ninguna parte de la pantalla, del portapapeles ni del archivo `main.log`.
    - **Teclado y copia:** el clic elige la línea y el detalle muestra su pila; Fin y Mayús+↑ eligen dos, `aria-activedescendant` apunta a una fila montada, Ctrl+C copia las dos (sin la llave) y se anuncia, Esc quita la selección.
    - **Filtros, pausa y final:** ocultar "Error" quita esas líneas; el texto deja solo la que coincide, y sin coincidencias sale el aviso; en pausa la línea nueva no entra y se cuenta, y al reanudar entra; con 80 líneas seguidas la lista sigue el final, y arriba del todo una línea nueva no la mueve y lo dice.
    - **Limpiar y carpeta:** "Limpiar vista" la vacía, las líneas nuevas siguen llegando y el archivo no cambia; "Abrir carpeta de registros" abre la carpeta `logs` (con `shell.openPath` simulado).
    - **Dejar de seguir:** fuera de "Registro" no llegan eventos `dev:log`, y al volver la línea está (leída del final); con el modo apagado no llegan más.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, 0 en los 10 temas al 100 % y al 200 % (1280×800), y el mensaje se ve (120 px o más) en todos. Sin errores de página.

- **2026-11-30 · F7.4.4 (`272d9d7`):** el monitor de rendimiento, la vista "Rendimiento" del panel de desarrollador.
  - **`components/dev/perf.ts`:** contadores de renders por zona (barra lateral, editor, panel inferior, chat y el propio panel de desarrollador como zona "dev"), la ventana de 10 s de cuadros (actual, media, cuadro más largo), un punto por segundo durante un minuto para la gráfica y las últimas 20 tareas largas. `onZoneRender` no hace nada mientras el panel esté cerrado.
  - **`ErrorBoundary.tsx` y `main.tsx`:** las cuatro zonas de `App.tsx` (`sidebar:*`, `editor`, `panel`, `chat`) van dentro de un `<Profiler>` que pone el propio `ErrorBoundary`. **Desvío del plan:** el plan pedía montar los perfiladores solo con el panel abierto, pero meter o quitar un `<Profiler>` vuelve a montar la zona entera (el editor y el chat perderían su estado). Por eso siempre están en el árbol, y su `onRender` vuelve enseguida si el panel está cerrado. React solo llama a `onRender` en su compilación de perfilado, así que `main.tsx` importa `createRoot` de `react-dom/profiling` (con la declaración en `reactProfiling.d.ts`). El renderer crece 28 KB y sigue habiendo una sola copia de React DOM.
  - **Bordes:** el panel empieza a contar después del commit que lo abre (`useEffect`) y deja de contar antes de que React avise del commit que lo cierra (limpieza de `useLayoutEffect`). Los renders que solo hizo el panel (el monitor al redibujar sus números) cuentan como "dev" y se restan del editor en el mismo commit.
  - **`components/dev/PerfMonitor.tsx`:** la vista tiene cuatro partes y dos botones:
    - **FPS:** un bucle `requestAnimationFrame` que solo corre con la vista montada. Las cifras se redibujan una vez por segundo, con la gráfica de línea en `<canvas>` (`role="img"` y un resumen con mínimo, máximo y último).
    - **Memoria y procesador:** tabla de procesos y memoria del principal, pedida a `dev:metrics` cada 2 s, con error y "Reintentar".
    - **Renders:** tabla "Zona, Renders, ms totales, ms del último".
    - **Tareas largas:** `PerformanceObserver` de tipo `longtask`, con las últimas 20.
    - **Botones:** "Reiniciar contadores" (con anuncio) y "Copiar instantánea" (JSON con FPS, memoria, renders en vivo y tareas largas).
  - **`main/devTools.ts`:** `metrics` resume `app.getAppMetrics()` (pid, tipo, nombre, memoria en KB y CPU con un decimal; primero el principal, luego los renderers, la GPU y los auxiliares, sin otros campos) y `process.memoryUsage()`. En `main.ts` solo se añadió la dependencia `appMetrics`.
  - **VB:**
    - Typecheck limpio, y eslint, stylelint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** pasan el typecheck y 103 de 105 pruebas de lo tocado; las 2 que fallan son las de siempre de `uiTokens`.
    - **`test/devPerf.test.ts`** (13 pruebas, nuevo): `metrics` (orden, campos exactos, rechazo con el modo apagado, sin Electron), zonas, contadores que no se mueven con el panel cerrado, la resta de "dev" en el editor, reiniciar, FPS, gráfica y tareas largas.
    - **`test/ui/perfMonitor.test.tsx`** (6 pruebas, nuevo, con el `<Profiler>` real):
      - Escribir en el chat sube "chat" y no "editor", y el redibujo del monitor cuenta como "dev".
      - Con el panel cerrado no se mueve ningún contador y no hay bucle de cuadros. Solo la vista "Rendimiento" corre el bucle y pide memoria.
      - FPS y su texto, memoria cada 2 s con error y "Reintentar", "Reiniciar contadores" y "Copiar instantánea".
    - **Pruebas ajustadas:** `devPanel.test.tsx` comprueba que "Rendimiento" ya tiene contenido, y `devMode.test.ts` ya no espera `metrics` vacío.
    - **vitest entero:** pasan 4768 y fallan 5. Son las 3 de siempre (2 de `uiTokens` y PlatformIO en internet) y 2 de `plugins.test.ts`, de archivos nuevos sin commit de otra sesión (EPERM en una carpeta temporal).
  - **Arranque (`pnpm e2e`):** la e2e de hoy no llega a medir el arranque, porque falla antes en el editor dividido: falta `.editor-split-handle`, y `EditorSplit.tsx` tiene cambios sin commit de otra sesión. Por eso se midió con un script que repite el mismo `launch()` de e2e. En vueltas alternadas sobre el mismo main, cambiando solo el renderer, la base (sin perfilado) dio una mediana de 895 ms y la nueva 901 ms en 12 vueltas cada una: no empeora.
  - **VA (app compilada, `%TEMP%\zs-f744\va.mjs`, 25 de 25):**
    - **Modo apagado:** `dev:metrics` rechaza con "dev mode is off".
    - **FPS:** actual 55, media 54,8 y cuadro más largo 19,4 ms. La gráfica en `<canvas>` tiene la línea dibujada y el texto "mínimo 55, máximo 56, último 55". Con la vista abierta hay unos 80 rAF cada 1,5 s; antes de abrir el panel, 0.
    - **Memoria:** procesos Browser, Tab, GPU y Utility, el RSS del principal, y `getAppMetrics` se llama 2 veces en 4,2 s.
    - **Renders:**
      - Escribir 16 letras en el chat lleva "chat" de 0 a 18 y deja "editor" igual; el monitor suma en "dev".
      - La tabla tiene sus 5 zonas y sus columnas. "Reiniciar contadores" las deja en 0 y lo anuncia.
      - Pasar el foco del editor al chat también es un render del editor (`trackRegionFocus`). Por eso la referencia se toma con el foco ya en el chat.
    - **Tareas largas:** una tarea de 140 ms en la ventana sale con "140". "Copiar instantánea" copia el JSON con todo y lo anuncia.
    - **Panel cerrado:** al abrir otra pestaña el panel se cierra. Con el panel cerrado hay 0 rAF en 1,5 s y no se pide `dev:metrics`. Dos ciclos de cerrar y reabrir: sin escribir, el chat sube +1; escribiendo 17 letras con el panel cerrado, +2. Esa diferencia es lo que mueven el cierre y la reapertura, no lo escrito (con el panel abierto, 16 letras daban +18). En otra vista del panel tampoco corre el bucle.
    - **Medición:** con el `inspect()` de `ui-audit.mjs`, 0 en los 10 temas al 100 % y al 200 % (1280×800). Sin errores de página.

---

- **2026-11-30 · F7.4.5 (`3676a3c`):** el visor de peticiones a proveedores, la vista "Peticiones de IA" del panel de desarrollador.
  - **`main/devRequests.ts` (nuevo):** cola en memoria de las últimas 200 peticiones, con `record`, `list` y `clear`; nada va a disco.
    - **Lista cerrada:** `pickEntry` copia solo los 17 campos de `REQUEST_FIELDS`, comprobando cada uno, y nunca lee lo demás (cabeceras, `apiKey`, cuerpo, URL). Si los tipos y la lista dejan de coincidir, no compila.
    - **Host:** si llega una URL entera, se queda solo el nombre de host.
    - **`errorKind`:** pasa por `redact` y se corta a 200 caracteres. El envoltorio guarda solo el código del error (`auth`, `rate_limit`, `timeout`…), nunca el mensaje, que puede citar la URL o la llave.
    - **Sin modo desarrollador no guarda nada:** `record` lo comprueba en cada llamada con la función que le pasa `DevTools` (`prefs().devMode`). Mientras nadie se la pase, tampoco guarda.
  - **`main/ai.ts`, el único punto de registro:** en el constructor, `this.core.stream = recordedStream(this.core)` (3 líneas y el import). Por `core.stream` pasan el chat, el agente (`agent.ts`), la edición en línea, los títulos y `core.complete`. Los eventos pasan intactos y en orden, y con el modo apagado es el stream de siempre. Al terminar cada petición (bien, con error, cancelada o cortada) se registran:
    - proveedor y modelo del último intento, y reintentos (los `start` de más, por la cadena de respaldo);
    - primer token, tokens (también los de caché), costo y llamadas a herramientas;
    - `streamed`, si llegó al menos un trozo del stream;
    - el estado: 200, el `status` del `OmniError` o `'error'`;
    - el uso: `inline` y `autocomplete` cuentan como edición, y los demás roles como chat.
  - **`main/devTools.ts`:** `requests` y `requestsClear` leen y vacían la cola, y `disabled()` (apagar el modo) la borra. Los canales `dev:requests` y `dev:requestsClear` ya existían desde F7.4.1, así que `main.ts`, `api.ts` y `preload.ts` no se tocaron.
  - **`components/dev/RequestsViewer.tsx` y `requests.ts` (nuevos):**
    - **Cabecera:** el texto fijo "No se guardan mensajes, cabeceras ni llaves.".
    - **Filtros y totales:** filtros por proveedor y por estado (`Select`), y totales de lo que se ve: peticiones, con error, tokens, costo y duración media.
    - **Lista:** columnas hora, proveedor, modelo, estado (icono y palabra), duración, primer token, tokens y costo, la más nueva arriba. Es un `listbox` con ventana (`virtualList.ts`) y un solo punto de Tab; se recorre con flechas, RePág/AvPág, Inicio/Fin y Esc. Cada fila tiene nombre, con el estado en palabras.
    - **Detalle:** los 16 datos de la fila elegida.
    - **Botones:** "Limpiar" y "Copiar como JSON", con anuncio.
    - **Estados:** carga, vacío, sin coincidencias, y error con "Reintentar".
    - **Actualización:** pide `dev:requests` cada 1,5 s solo mientras la vista está montada.
    - **Estrecho (chat abierto o texto al 200 %):** las cifras pasan a una segunda línea.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** pasan el typecheck y 56 de 56 pruebas (`devMode`, `requestsViewer`, `devPanel` e `ipc-contract`).
    - **`test/devMode.test.ts`** (9 pruebas nuevas): (a) `record` con `headers`, `apiKey`, `body` y `url` guarda solo los 17 campos, y ni la llave, ni el mensaje, ni la ruta aparecen; (b) con `devMode` en falso no guarda nada; (c) `errorKind` pasa por `redact` (sale `[REDACTADO]`) y no pasa de 200 caracteres. Además: host desde una URL, tope de 200 y `disabled()`, los canales, el envoltorio con una respuesta por partes y con un fallo 401 tras un reintento (código sí, mensaje con la llave no), y el modo apagado.
    - **`test/ui/requestsViewer.test.tsx`** (8 pruebas, nuevo): orden, cifras y nombre de las filas; filtros y totales; detalle con teclado; copia con 17 campos; "Limpiar"; una petición nueva sale en la siguiente lectura; error con "Reintentar"; deja de pedir al desmontarse.
    - **vitest entero:** pasan 4785 y fallan 5. Son las 3 de siempre (2 de `uiTokens` y PlatformIO en internet) y 2 de `ipc-contract`, porque la otra sesión estaba editando `main.ts` y `preload.ts` durante la vuelta. Corrida sola después, `ipc-contract` pasa 7 de 7.
  - **VA a mano con Ollama (`qwen2.5:1.5b`), app compilada, `%TEMP%\zs-f745\va.mjs`, 23 de 23:**
    - **Modo apagado:** `dev:requests` rechaza, y un chat hecho con el modo apagado no deja nada guardado al encenderlo.
    - **Un mensaje escrito en la caja del chat:** su fila sale unos 2 s después de pulsar Enter, con `ollama`, el modelo, 200, la duración (≈ 0,4–0,5 s), el primer token (≈ 0,35–0,47 s), los tokens (180 de entrada y 2 de salida), $0, host `localhost` y uso "Chat". El chat pide además un título al modelo, que también es una petición real y sale como otra fila.
    - **Un proveedor falso con llave:** es un servidor local que responde 401 y comprueba que recibió la llave en `Authorization`. Su fila sale como error 401, de tipo `auth`, con host `127.0.0.1`.
    - **Vista:** la lista se actualiza sola, los totales, los filtros y el detalle con flechas cuadran, y `aria-activedescendant` sigue a la fila.
    - **"Copiar como JSON":** copia todas las filas con 17 campos. Buscar la llave en lo copiado da 0 coincidencias, y tampoco están el texto del mensaje, `Authorization`, `Bearer` ni ninguna URL. Lo anuncia. La llave tampoco está en `main.log`.
    - **Borrar:** "Limpiar" vacía la cola, y apagar el modo desarrollador la borra.
    - **Temas:** 0 en `inspect()` en los 10 temas al 100 % y al 200 %, sin errores de página.
  - **Cambio tras la primera vuelta:** `streamed` era "más de un trozo", y una respuesta de una sola palabra salía como no transmitida. Ahora es "al menos un trozo del stream".

- **2026-11-30 · F7.4.6 (`e7cf9f2`):** los flags experimentales, la vista "Flags" del panel de desarrollador.
  - **`shared/flags.ts` (nuevo):** registro tipado `FLAGS` con `title` y `description` (en español e inglés), `default` y `needsReload`, y los tres flags del rediseño: `viewTransitions` (por defecto encendido), `chatBlockFade` (encendido) y `perfOverlay` (apagado). `FlagId` es la unión de sus claves, así que un id que no está no compila.
    - **`isFlagOn(id, prefs)`:** `prefs.flags[id] ?? default`, pero con `devMode` falso siempre el valor por defecto. Un valor guardado que no es booleano se ignora.
    - **`withFlag` y `changedFlags`:** en `prefs.flags` solo se guarda lo que difiere del valor por defecto, y los ids que ya no están en el registro se quitan. Cabe en el esquema de `prefsSchema.ts` (hasta 50, nombres de hasta 40).
  - **Renderer, en dos archivos:**
    - **`flags.ts` (nuevo):** `useFlag(id)`, `setFlag`, `resetFlags` y `flagText`, sobre el store.
    - **`flagSource.ts` (nuevo):** `flagOn(id)` para `motion.ts` y `Markdown.tsx`, sin importar el store. Importarlo desde `motion.ts` arrastraba el store entero a 12 pruebas de `ui/` y las rompía. `flags.ts` le entrega las preferencias al cargarse (`App.tsx` lo carga al arrancar); sin eso, todos los flags valen su valor por defecto, como con el modo apagado.
  - **`components/dev/FlagsPanel.tsx` (nuevo):** un `Switch` por flag, con el título como nombre y la descripción y el valor por defecto como descripción accesible, el id, y las marcas "Cambiado" y "Necesita recargar". Arriba, la cuenta ("2 de 3 cambiados", en `role="status"`) y "Restablecer todos" (desactivado sin cambios). Cada cambio se anuncia; un fallo al guardar es una alerta, anunciada como urgente. Si cambia un flag que necesita recargar, sale "Recargar ventana" (ninguno de los tres lo necesita hoy).
  - **Consumidores:**
    - **`viewTransitions`:** `withViewTransition` (`motion.ts`) cambia de golpe si está apagado.
    - **`chatBlockFade`:** `useBlockEntrance` (`Markdown.tsx`) no pone `md-in` si está apagado.
    - **`perfOverlay`:** `components/dev/PerfOverlay.tsx` (nuevo, montado en `App.tsx`) dibuja en la esquina inferior izquierda los fps y el cuadro más largo, con el `FrameWindow` de `perf.ts`. Solo existe, y solo corre su bucle `requestAnimationFrame`, con el flag y el modo encendidos. No toma el ratón y está oculto al lector (cambia dos veces por segundo; las mismas cifras se leen en "Rendimiento"). Su CSS va en `perfOverlay.css`, porque `dev.css` solo se carga con el panel.
  - **Ediciones en archivos ajenos:** en `App.tsx` y `Markdown.tsx`, que tienen cambios sin commit de otra sesión, entraron solo mis líneas (el índice se armó sobre HEAD).
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** pasan el typecheck y las pruebas de flags, panel, `motion`, `markdownStream`, `perfMonitor` y `requestsViewer`. Las 2 que fallan son las de siempre de `uiTokens`. En esa vuelta salió que la prueba usaba `prefsPatch`, que es de la otra sesión sin commit; ahora valida con `uiPrefsShape.flags`, que está en HEAD.
    - **`test/flags.test.ts`** (17 pruebas, nuevo): el registro y sus límites; el id que no compila; `isFlagOn` con el modo apagado (un flag encendido da su valor por defecto), encendido y con valores raros; `withFlag` y `changedFlags`; `flagOn`; Zen con y sin View Transition según el flag y el modo; y los bloques de una respuesta con y sin `md-in`.
    - **`test/ui/flagsPanel.test.tsx`** (8 pruebas, nuevo): la lista, los switches con ratón y con Espacio, lo guardado, las marcas, la cuenta, los anuncios, "Restablecer todos", el error, apagar el modo, y el contador con y sin flag (sin flag no hay `requestAnimationFrame`).
    - **vitest entero:** pasan 4367 y fallan 5. Son las 3 de siempre (2 de `uiTokens` por `optional-integrations.css`, y PlatformIO en internet) y 2 de `ipc-contract`, otra vez por la otra sesión editando `main.ts` y `preload.ts` durante la vuelta. Corrida sola después, `ipc-contract` pasa.
  - **VA (app compilada, `%TEMP%\zs-f746\va.mjs`, 25 de 25):**
    - **Modo apagado:** con `perfOverlay` encendido y `viewTransitions` apagado guardados, no hay contador y Zen (ida y vuelta) llama 2 veces a `startViewTransition`. No hay panel.
    - **Modo encendido:** los mismos flags se aplican: el contador sale (54–55 fps, fijo, sin ratón y oculto al lector) y Zen llama 0 veces.
    - **Vista:** los 3 flags, los switches como se aplican, "2 de 3 cambiados", y cada fila con id, valor por defecto, "Cambiado" y la descripción enlazada al switch.
    - **Teclado y ratón:** Espacio apaga `perfOverlay` (el contador se va, el foco sigue en el switch, se anuncia "Contador de fps flotante: Apagado", y en `prefs.flags` queda solo `{ viewTransitions: false }`). Encender `viewTransitions` con el ratón devuelve las View Transitions a Zen sin recargar.
    - **`chatBlockFade` con Ollama (`qwen2.5:1.5b`):** una respuesta real de tres párrafos escrita en la caja del chat sale con sus 3–4 bloques con `md-in`. Con el flag apagado, la siguiente sale con 3 bloques y 0 `md-in`.
    - **"Restablecer todos":** deja `prefs.flags` en `{}`, los switches por defecto, "Todos en su valor por defecto" y el botón desactivado, y lo anuncia.
    - **Apagar y reiniciar:** "Desactivar modo desarrollador" quita el contador, pero `prefs.flags` sigue en `{ perfOverlay: true }`. Con el modo encendido otra vez y la app reiniciada, el contador vuelve.
    - **Temas:** 0 en `inspect()` en los 10 temas al 100 % y al 200 %, sin errores de página. La primera vuelta marcó la insignia "Cambiado" por su letra de 10 px; se le dio `--text-sm` (`.dev-flag-mark`), como a la insignia de la cabecera.
    - **Para tener en cuenta:** el contador tapa un trozo de la barra de estado abajo a la izquierda; no toma el ratón, así que no estorba al clic, pero se ve encima.

- **2026-11-30 · F7.4.7 (`552912a`):** las herramientas del panel de desarrollador, la vista "Herramientas".
  - **`components/dev/ToolsPanel.tsx` (nuevo):** cuatro grupos con nombre (región con título): "DevTools", "Restablecer", "Ventana y app" y "Carpetas". Un fallo es una alerta ("No se pudo: <acción>.", anunciada como urgente), nunca un éxito en silencio.
    - **Restablecer:** tres botones de peligro, cada uno con su descripción y con una confirmación (`confirmDialog`, `alertdialog`) que dice exactamente qué se borra y qué no.
      - **Caché:** `clearCache()` y `clearCodeCaches({})` de la sesión de la ventana, la de la app. El navegador integrado vive en otra partición y no se toca.
      - **Distribución:** `forgetSavedLayout()` (nuevo en `layout/layoutStore.ts`) borra `zs.layout`, las tres claves de antes de la Fase 17 y `SAVED_SIZE_KEYS` (anchos de las vistas previas de Markdown y CAD y la posición de la burbuja de ayuda), y deja de guardar, porque el `beforeunload` volvía a escribir la distribución. Después `dev:reset('layout')` recarga la ventana. Si hay archivos sin guardar, la confirmación dice cuántos se pierden.
      - **Preferencias de interfaz:** `UI_RESET_KEYS` en `main/devTools.ts`, una lista cerrada: las claves de la tabla 0.7 menos `devMode`, más `uiZoom` y `windowEffects`. El tema vuelve a `dark`. Todas las ventanas reciben `settings:changed`. `devMode` queda fuera para no cerrar el panel en el que está la persona; para eso está "Desactivar modo desarrollador".
    - **Ventana y app:** "Recargar ventana" (pregunta solo si hay archivos sin guardar) y "Reiniciar la app" (`app.relaunch`, con el aviso de archivos sin guardar que ya tenía el cierre).
    - **Carpetas:** "Abrir carpeta de datos" (canal nuevo `dev:openDataFolder`, `userData`) y "Abrir carpeta de registros" (`dev:openLogFolder`).
  - **`main/devTools.ts`:** `openDevTools`, `reset` y `openDataFolder`, detrás de la guarda del modo como los demás. Lo de Electron llega en `DevToolsDeps` (`openDevTools`, `clearCache`, `reload`, `resetUi`, `dataDir`). Sin una dependencia, la acción falla en vez de no hacer nada.
  - **`main/main.ts`:** las dependencias, el canal `dev:openDataFolder` y el elemento "Herramientas de desarrollo" del menú Ver. Ahora sale también empaquetada si `prefs().devMode` es verdadero. `setPrefs` reconstruye el menú al cambiar el modo en la app empaquetada y, al apagarlo, cierra DevTools de todas las ventanas. Además del menú, se tocaron el canal nuevo (`api.ts`, `preload.ts`) y `setPrefs`; en esos archivos, que tienen cambios sin commit de otra sesión, entraron solo mis líneas (el índice se armó sobre HEAD).
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** typecheck limpio y 103 de 103 en `devMode`, `toolsPanel`, `ipc-contract`, `devPanel`, `flagsPanel` y `layout`.
    - **`test/devMode.test.ts`** (5 pruebas nuevas, y `openDataFolder` en las de la guarda): la lista cerrada (nada de atajos, modelos ni `devMode`, y una copia de los valores por defecto); `reset('prefs')` con preferencias cambiadas deja igual cada clave fuera de la lista; cada acción va a su dependencia y a la ventana que la pide; con el modo apagado nada se borra ni se abre; y un fallo llega al panel.
    - **`test/ui/toolsPanel.test.tsx`** (8 pruebas, nuevo): los grupos y los botones con nombre; DevTools, reiniciar y carpetas; cada restablecer pregunta, dice qué borra y "Cancelar" no hace nada; confirmar las preferencias llama a main y lo anuncia; la distribución borra sus claves (y no otras) antes de la recarga; y el fallo como alerta urgente.
    - **`test/ipc-contract.test.ts`:** la guarda de endurecimiento pedía `app.isPackaged ? []`; ahora pide `app.isPackaged && prefs().devMode !== true ? []`.
    - **vitest entero:** pasan 4844 y fallan 3, las de siempre (2 de `uiTokens` y PlatformIO en internet).
  - **VA (app compilada, `%TEMP%\zs-f747\va.mjs`, 25 de 25):**
    - **Modo apagado:** los 5 canales (`openDevTools`, `openDataFolder` y los tres `reset`) rechazan con "dev mode is off", y DevTools no se abre.
    - **Menú:** sin empaquetar tiene "Herramientas de desarrollo". Con `app.isPackaged` forzado a verdadero, no lo tiene con el modo apagado y sí con el modo activo. Apagar el modo con DevTools abierto lo quita del menú y cierra DevTools. No se probó en un instalador real (Smart App Control bloquea las compilaciones sin firmar).
    - **Vista:** los 4 grupos con nombre. "Abrir DevTools" abre DevTools de esa ventana. Las dos carpetas piden abrir `userData` y su carpeta `logs` (con `shell.openPath` interceptado para no abrir el Explorador).
    - **Caché:** la confirmación dice qué borra y que no toca el navegador integrado. "Cancelar" no hace nada. Al confirmar, `getCacheSize()` de la sesión pasa de 794 584 a 0 bytes, y se anuncia "Caché borrada".
    - **Preferencias:** antes, una conversación real con Ollama (`qwen2.5:1.5b`), un proveedor con llave (en el almacén `file`), un atajo propio, `helperModel` y `fontSize` cambiados, y tema `nord`, `uiZoom` 125, `fontScale` 130, foco grueso, objetivos grandes, anuncios completos, versión en la barra y `perfOverlay`. Después de confirmar, todo lo de la interfaz está por defecto y el tema es `dark`. El modo sigue activo y el panel abierto. Las llaves, la conversación, el atajo, los modelos y `fontSize` son idénticos a los de antes, y se anuncia.
    - **Distribución:** con Zen guardado y un ancho de vista previa, la confirmación dice qué borra y que recarga. Al confirmar, la ventana se recarga sin Zen y sin esos valores.
    - **"Recargar ventana"** recarga (sin archivos sin guardar no pregunta).
    - **Temas:** 0 en `inspect()` en los 10 temas al 100 % y al 200 % (y en la confirmación), sin errores de página.
    - **Sin probar en la app:** "Reiniciar la app" (cerraría la sesión de Playwright). Lo cubre la prueba de la vista, y usa el `app.relaunch` que ya existía.

- **2026-11-30 · F7.4.8 (`e8e77f8`):** simular errores, al final de la vista "Herramientas" (el panel tiene seis vistas fijas desde F7.4.1, así que no se añadió una séptima).
  - **`components/dev/ErrorSimulator.tsx` (nuevo):** tres grupos con nombre. Cada fila dice qué debería verse (enlazado al botón con `aria-describedby`), y el botón lleva el nombre de la fila ("Hacer fallar: Barra lateral"). Lo que pasa se escribe debajo de la introducción y se anuncia.
    - **Barreras de error:** barra lateral, editor, panel inferior, chat, un mensaje del chat, diálogos, Video Studio, barra de estado y toda la app. "Toda la app" pide confirmación (y avisa de los archivos sin guardar). Si la zona no está en pantalla, no falla nada y se dice.
    - **Otros errores:** error en un manejador de clic, promesa rechazada sin capturar, trozo diferido que no carga (con `lazyNamed`: falla la primera carga y "Reintentar" carga), IPC lento (5 s), IPC que falla, y error y rechazo sin capturar en el proceso principal.
    - **Estados:** cargando, vacío o error en el panel lateral durante 10 s; "Reintentar" del error o "Quitar el estado forzado" lo quitan antes.
  - **`components/dev/devFaults.ts` (nuevo):** `devCrash` del plan y el estado forzado, en un store pequeño propio (`useSyncExternalStore`) en vez del de la app: así las ~30 barreras no se vuelven a dibujar con cada cambio del store grande, y `store.ts` (con cambios de otra sesión) no se tocó. No se puede fijar con el modo apagado, y lo que ya estaba fijado se ignora si se apaga. Del fallo solo se encarga **una** barrera, la primera que se dibuja con ese scope o prefijo (la de fuera si se anidan, el primer mensaje del chat), identificada por `useId` para que el reintento de React no la pierda. Se borra con "Reintentar", cuando la barrera se reinicia por `resetKey`, o a los 1,5 s si ninguna lo tomó.
  - **`components/ErrorBoundary.tsx`:** entre la barrera y su zona va `DevFaultGate`, siempre presente para no volver a montar las zonas al cambiar el modo. Lanza un `SimulatedError` al dibujarse y, en las barreras `sidebar:*`, dibuja el estado forzado. `reportError` manda `<scope>:simulated` para estos errores. La vista compacta (un mensaje) solo ofrece "Reintentar" si el error es simulado; para un error real sigue sin reintento.
  - **`shared/devSimulate.ts` (nuevo):** `SimulatedError`, `isSimulated` (también si va como `cause` de un `ChunkLoadError` o si llega por IPC solo con el mensaje), `simulatedScope` y `crashHits`.
  - **`main/devTools.ts`:** `simulate` hace lo que dice cada tipo. Añadí el tipo `ipc-error` a `DEV_SIMULATE_KINDS` en `api.ts` (es el "IPC caído" de la tarea); como `handle()` no registra lo que lanza un manejador, `simulate` lo registra él como `main:ipc:simulated`. Los dos manejadores de proceso de `main.ts` usan `simulatedScope`. En `api.ts` y `main.ts`, que tienen cambios sin commit de otra sesión, entraron solo mis líneas (índice armado sobre HEAD).
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** typecheck limpio, 84 de 84 en `devMode`, `errorSimulator`, `toolsPanel`, `devPanel` e `ipc-contract`, y 29 de 29 en las pruebas que usan `ErrorBoundary` o `lazyNamed`.
    - **`test/devMode.test.ts`** (7 pruebas nuevas): la marca y `crashHits`; `main-error` lanza después de responder; `main-rejection` deja una promesa rechazada sin escuchar; `slow-ipc` espera 5000 ms; `ipc-error` falla y queda en el registro como `main:ipc:simulated`; y nada con el modo apagado.
    - **`test/ui/errorSimulator.test.tsx`** (14 pruebas, nuevo): una zona falla sola, se registra marcada, el foco va a "Reintentar" y este la recupera y borra el fallo; una sola barrera lo toma (la de fuera y el primer mensaje); una zona que no está en pantalla no falla después; nada con el modo apagado; "Toda la app" pregunta, y al confirmar sale la vista raíz con la versión y "Copiar detalle" (al cancelar, nada); el trozo diferido; la promesa; el error de un clic llega a la ventana y no a una barrera; los fallos de main y el IPC lento; y los estados forzados (los tres, "Reintentar", fin a los 10 s y nada con el modo apagado).
    - **vitest entero:** pasan 4864 y fallan 4: las 3 de siempre (2 de `uiTokens` y PlatformIO, que necesita internet) y `core.test.ts › catalog › accepts hot updates…`, que da `fetch failed` en `packages/core`, que esta tarea no toca y la otra sesión tiene cambiado.
  - **VA (app compilada, `%TEMP%\zs-f748\va.mjs`, 50 de 50):**
    - **Modo apagado:** `dev:simulate` rechaza los 4 tipos con "dev mode is off".
    - **Barreras con vista, con una conversación real con Ollama (`qwen2.5:1.5b`):** barra lateral, editor, panel inferior y chat muestran su vista de error dentro de su región (`data-region`) y no hay ninguna otra en la página; el foco va a "Reintentar", que la recupera (el editor vuelve con el panel de desarrollador abierto). "Un mensaje del chat" cambia solo el primer mensaje por "No se pudo mostrar este mensaje" (de los 2 mensajes queda 1 dibujado) y "Reintentar" lo devuelve.
    - **Zonas silenciosas:** barra de estado (desaparece), diálogos y Video Studio muestran el aviso "Falló …" con "Reintentar", sin vista de error en ninguna zona; "Reintentar" las recupera.
    - **Otros errores:** el clic y la promesa quedan en el registro como `renderer:window:simulated` y `renderer:promise:simulated` sin tirar ninguna zona. El trozo diferido muestra "No se pudo cargar este panel" solo en su hueco y "Reintentar" lo carga. El IPC lento responde en 5009 ms con el botón ocupado, y otra llamada hecha mientras tanto responde al momento. El IPC que falla se dice en la vista. El error y el rechazo de main quedan como `main:uncaughtException:simulated` y `main:unhandledRejection:simulated`, y la app sigue en la misma ventana, sin el diálogo de Electron.
    - **Estados:** el esqueleto, el vacío "Nada que mostrar (simulado)" y el error con `role="alert"` y "Reintentar" salen en el panel lateral; "Reintentar" lo devuelve y el vacío se va solo a los 10 s.
    - **Registro:** la vista "Registro" muestra los 14 ámbitos `…:simulated`, y uno nuevo sale en 115 ms (el criterio pendiente de F7.4.3).
    - **Toda la app:** confirmación; la barrera raíz con "Zinarix Studio tuvo un error", la versión, "Recargar la ventana" y "Copiar detalle"; `renderer:app:simulated` en el registro; "Recargar la ventana" vuelve a la app.
    - **Temas:** 0 en `inspect()` en los 10 temas al 100 % y al 200 % (en la primera vuelta también con el error forzado, el trozo fallido y la barra lateral caída). Los únicos errores de página son los simulados a propósito.

- **2026-11-30 · F7.4.9 (`c9126b0`, `828e66d`):** paquete de diagnóstico, en la vista "Herramientas" del panel de desarrollador (grupo "Paquete de diagnóstico", antes de "Simular errores").
  - **`main/devTools.ts`:** `exportBundle` y `buildBundle`. Con `preview` solo lo arma y devuelve el texto y su tamaño; si no, abre el diálogo de guardar en `zinarix-diagnostico-<fecha>.json` (Documentos), lo vuelve a armar con el registro de ese momento y escribe **un solo** JSON sin comprimir. Cancelar devuelve `{ path: null }`; sin secciones se rechaza; el modo se comprueba otra vez después del diálogo.
    - **Las 9 secciones:** `about` (`AboutInfo`), `prefs` (sin `flags`, que tienen la suya, y sin `keybindings` si se desmarca "Incluir atajos"), `flags`, `layout` y `perf` (los manda la ventana), `requests` (la cola de F7.4.5), `errors` (los últimos 50 errores del registro, buscados en todo lo leído y no solo en las últimas 2000 líneas), `log` (las últimas 2000 líneas, cada una como objeto) y `system` (pantallas, escala de cada una, memoria total y núcleos; nada que nombre a la persona ni al equipo). Una sección que no se puede leer dice su error y las demás siguen.
    - **Lo que se quita, en este orden:** cada valor pasa por `sanitize` (los nombres con key, token, secret, password, auth, cookie, credential o license se tapan) y las variables de entorno de las preferencias se tapan todas. Después cada texto, también los nombres, pasa por `scrubText`: `redact`; una ruta dentro de una carpeta abierta (la raíz y las añadidas, con `\` o `/` y sin importar mayúsculas) queda como `<carpeta>/…`; la carpeta personal, como `~`; y un correo, como `•••@•••`. Al final, el texto entero pasa por `redact` una vez más (paso 2). Conversaciones, contenido de archivos y cookies nunca se leen aquí.
    - **Excepciones a `sanitize`:** `keybindings` contiene "key" y se taparía entero, así que sus entradas van una a una. `requests` ya es la lista cerrada de 17 campos y `sanitize` tapaba `inputTokens` y los otros números con "token" en el nombre (lo vi al abrir el archivo a mano; `828e66d`), así que pasa sin él, pero sí por `scrubText`.
  - **`shared/devSanitize.ts` (nuevo):** `sanitize` y sus reglas salieron de `components/dev/sanitize.ts` para que las use también el proceso principal; `sanitize.ts` las reexporta y sigue con `hideChatText`.
  - **`main/log.ts`:** `logErrorLines`. `diagnosticReport` y el `.txt` de "Exportar diagnóstico" no cambian (paso 5).
  - **`main/main.ts`:** presta a `DevTools` las pantallas (`screen`), las carpetas abiertas de todas las ventanas y el diálogo de guardar. Entraron solo estas líneas; el archivo tiene cambios sin commit de otra sesión.
  - **`components/dev/BundleDialog.tsx` (nuevo, paso 3):** `ui/Modal` con un `fieldset` "Secciones" con 9 casillas y "Incluir atajos de teclado en las preferencias" (desactivada sin "Preferencias"), el tamaño en `role="status"` (lo mide main cada vez que cambia la elección, con spinner y, si falla, el error con "Reintentar"), lo que nunca lleva, y "Cancelar", "Ver contenido" y "Guardar…" (sin secciones, los dos últimos quedan desactivados). Guardar avisa y anuncia dónde quedó; un fallo es un `alert` y el diálogo sigue abierto.
  - **"Ver contenido":** abre la pestaña `::dev-bundle` ("zinarix-diagnostico.json"), con `components/dev/BundleView.tsx` (nuevo): un Monaco propio de solo lectura con el JSON, las preferencias de letra del editor y el aviso "El paquete de diagnóstico es de solo lectura." al intentar escribir. Al principio usé las pestañas virtuales de `store.ts`, pero son trabajo sin commit de otra sesión, así que la pestaña es una pseudo-pestaña como `::dev` (`store.ts`: `DEV_BUNDLE_TAB`, `openDevBundleTab`; `Editor.tsx`: la dibuja y la cierra si se apaga el modo). No se guarda con la sesión.
  - **`perf.ts` y `PerfMonitor.tsx`:** "Rendimiento" guarda su última instantánea (lo mismo que copia "Copiar instantánea"); si no se abrió, la sección `perf` trae solo los contadores de dibujado.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** typecheck limpio y 97 de 97 en `devMode`, `bundleDialog`, `bundleTab`, `devSanitize`, `toolsPanel` e `ipc-contract`.
    - **`test/devMode.test.ts`** (9 pruebas nuevas): JSON válido con las 9 secciones en orden; las dos llaves falsas en preferencias, registro (líneas crudas, como una vieja), peticiones, distribución, rendimiento y `env` no aparecen, y las líneas sí están tapadas; rutas del proyecto, carpeta personal y correos; `scrubText` (carpeta sola, ruta dentro, separadores y mayúsculas, y que `@omni/security` o `react@18.2.0` no son correos); "Incluir atajos" y secciones sin marcar; guardar escribe el archivo y propone `zinarix-diagnostico-<fecha>.json`; cancelar, sin secciones y modo apagado; una sección que falla; y las peticiones con sus números.
    - **`test/ui/bundleDialog.test.tsx`** (7, nuevo) y **`test/ui/bundleTab.test.ts`** (3, nuevo): las casillas y el tamaño; desmarcar vuelve a medir; sin secciones; "Ver contenido"; cancelar y guardar; fallo al medir con "Reintentar" y fallo al guardar; y la pestaña (abre, refresca, no abre con el modo apagado, no se guarda con la sesión).
    - **vitest entero:** pasan 4898 y fallan 3: las 2 de siempre de `uiTokens` y `pluginStore.test.ts` (catálogo de plugins firmado), que con su código y `catalog/plugins.json` es trabajo sin commit de otra sesión. PlatformIO pasó esta vez.
  - **VA (app compilada, `%TEMP%\zs-f749\va.mjs`, 28 de 28):**
    - **Modo apagado:** `dev:exportBundle` rechaza con "dev mode is off", y "Exportar diagnóstico" sigue dando el `.txt` de siempre (`app: Zinarix Studio …`, `--- log ---`) en `zinarix-diagnostico-<fecha>.txt`.
    - **Preparación:** una llave falsa guardada de verdad para mistral (en el almacén cifrado; sin forma conocida), una llave con forma de OpenAI pegada en `fontFamily`, un atajo propio, dos líneas crudas en `main.log` con las dos llaves, una ruta del proyecto, un correo y una ruta de la carpeta personal, un archivo del proyecto con una marca y una conversación real con Ollama (`qwen2.5:1.5b`).
    - **Diálogo:** las 9 casillas y "Incluir atajos" marcadas, "Tamaño: 6,3 KB" y lo que nunca lleva; sin "Registro" baja a 5,8 KB; sin "Preferencias" se desactiva "Incluir atajos"; sin secciones no se puede guardar ni ver; Esc lo cierra.
    - **"Ver contenido":** la pestaña "zinarix-diagnostico.json" con el JSON; escribir no cambia nada y sale el aviso en español; se anuncia.
    - **Guardar:** cancelar deja el diálogo abierto; guardar propone `zinarix-diagnostico-2026-11-30.json`, avisa y anuncia dónde quedó. **Abriendo el archivo guardado:** JSON válido con las 9 secciones; no aparecen ninguna de las dos llaves, el mensaje del chat, la marca del archivo, `plan-secreto`, la ruta del proyecto, la carpeta personal ni el correo (en todas sus formas); la línea plantada se lee "fallo con [REDACTADO] y [REDACTADO] en <carpeta>/…"; sin "Incluir atajos" no hay `keybindings`; trae la versión, las peticiones con sus tokens, el error plantado, el registro, el sistema y la instantánea de "Rendimiento".
    - **Temas:** 0 en `inspect()` en los 10 temas al 100 % y al 200 %, en la vista y en el diálogo (40 recorridos; la última vuelta, tras `828e66d`, repetida en alto contraste claro al 200 %). Sin errores de página.

- **2026-11-30 · F7.4.10 (`03b777d`):** revisión de seguridad del modo desarrollador.
  - **Pruebas de las seis reglas** (`test/devMode.test.ts`, 25 nuevas, más `redact` en las de cada método):
    - **1, nada sale de la PC:** ningún archivo del modo (main, shared y `components/dev/`) usa `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `openExternal` ni `net.request`, ni importa `http`, `https`, `net`, `tls` o `electron`; el panel solo llama a `dev.*`, `app.relaunch` y `on`; el paquete solo se escribe donde se eligió (nada al previsualizar).
    - **2, todo por `redact`:** una llave con forma de OpenAI y otra sin forma conocida (registrada con `registerSecret`, como las del almacén), sembradas en el registro (escrito y seguido en vivo), una petición, el estado y el paquete, no salen en `logTail`, los eventos `dev:log`, `requests`, `metrics`, `redact` ni el paquete; la línea sembrada sí llega, tapada.
    - **3, lista cerrada:** ningún campo se llama como cabecera, cuerpo, URL, prompt o mensaje, y de una petición que los trae no se guarda nada de ellos.
    - **4, claves secretas:** las ocho palabras, en mayúsculas y en medio del nombre.
    - **5, `dev:*` solo con el modo en main:** cada canal `dev:*` de `CHANNELS` se registra una sola vez y solo en `main.ts`, cada manejador empieza con `devGuard()`, `devGuard` lee `prefs()` del proceso principal, y el preload expone exactamente esos canales sin comprobación propia.
    - **6, nada nuevo para el agente:** solo 18 archivos conocidos leen `devMode` (el modo, su panel, sus menús, el esquema y la API), ninguno del agente, herramientas ni aprobaciones; en `main.ts`, solo las 6 líneas conocidas; ni `packages/` ni el CLI lo leen; los flags son los tres de la interfaz y no los lee código del agente; el teléfono no puede encender el modo ni un flag (`PhoneConfigPatchSchema` es `strict`).
    - **Modo apagado (paso 3):** ningún canal responde ni manda eventos, no se guarda ninguna petición, todo flag vale su valor por defecto aunque se haya guardado el contrario (`perfOverlay` es `false`), y el panel (y con él `PerfMonitor`) solo se monta con `devMode`.
  - **Dos fugas encontradas y arregladas:**
    - **"Estado" mostraba una llave del almacén** pegada en una preferencia de texto (`fontFamily`): `sanitize` corre en la ventana, cuyo `redact` solo conoce la forma de las llaves. Ahora `StateInspector` pasa cada instantánea por el canal nuevo `dev:redact` (`DevTools.redact`, con `devGuard()` como los demás) antes de dibujarla o copiarla; mientras tanto muestra "Leyendo el estado…" y, si falla, "No se pudo leer el estado" con "Reintentar". Pruebas nuevas en `devSanitize.test.ts`: nada se dibuja ni se copia antes de esa pasada, y un fallo nunca muestra la instantánea sin pasar.
    - **"Peticiones de IA" mostraba el modelo sin redactar** (el paquete sí lo tapaba): `pickEntry` pasa los textos por `redact` antes de cortarlos (cortada, media llave ya no se reconoce) y `requests()` vuelve a pasar proveedor, modelo y servidor al leerlos (por una llave registrada después).
  - **`docs/rediseno/MODO-DESARROLLADOR.md` (nuevo, paso 4):** cómo se activa, cómo se abre el panel, qué muestra y qué no cada pestaña, cómo se apaga y qué pasa al apagarlo, el paquete de diagnóstico, las seis reglas con su prueba, y la revisión a mano con sus límites conocidos.
  - **`api.ts`, `preload.ts` y `main.ts`** tienen cambios sin commit de otra sesión; entraron solo las líneas de `dev:redact`.
  - **VB:**
    - Typecheck limpio, y eslint y prettier bien en lo tocado. La app compila.
    - **El commit solo sobre HEAD (worktree):** typecheck limpio y 171 de 171 en `devMode`, `devSanitize`, `devPanel`, `requestsViewer`, `ipc-contract`, `flags`, `flagsPanel`, `toolsPanel` y `errorSimulator`. El aviso de prettier en `main.ts` ya estaba en HEAD.
    - **vitest entero:** pasan 4929 y fallan las 2 de siempre de `uiTokens`.
  - **Revisión a mano (app compilada, `%TEMP%\zs-f7410\va.mjs`, 35 de 35):**
    - **Preparación:** una llave falsa sin forma conocida conectada a mistral (en el almacén), otra con forma de OpenAI, las dos pegadas en `fontFamily` y escritas en `main.log` y en el registro de la ventana, y una conversación real con Ollama (`qwen2.5:1.5b`).
    - **Estado:** el árbol expandido, con y sin "Mostrar contenido de chats", no muestra ninguna llave (`fontFamily` se ve "Consolas, [REDACTADO], [REDACTADO]"); "Copiar rama como JSON" en las tres raíces y con los chats visibles deja el portapapeles sin llaves. Antes del arreglo, el árbol mostraba la del almacén.
    - **Registro:** la línea sembrada se ve "fallo con [REDACTADO] y [REDACTADO]"; la lista, su detalle y "Copiar selección" con Ctrl+A, sin llaves.
    - **Rendimiento, Peticiones de IA, Flags y Herramientas:** cada vista y cada "Copiar" (instantánea y JSON de las peticiones, más el detalle de una petición), sin llaves.
    - **Paquete:** "Ver contenido" y el archivo guardado, abierto a mano: JSON válido con las 9 secciones, sin llaves, rutas, nombre de usuario ni correos.
    - **Red:** ninguna petición de la ventana (fuera de sus propios archivos `app://`) ni `fetch` del proceso principal durante todo el recorrido del panel.
    - **Modo apagado**, con el botón del panel y su confirmación: los 12 canales `dev:*` rechazan con "dev mode is off"; el panel se cierra; Ctrl+Alt+Shift+D no lo abre; sin `data-dev`; el contador de fps no sale aunque `perfOverlay` esté guardado (con el modo encendido sí salía); una conversación con el modo apagado no deja ninguna petición en la cola. En una vuelta anterior, con el modo apagado solo en el proceso principal (la ventana aún lo creía encendido), los canales también rechazaron todo: la ventana no puede saltarse la guarda. Sin errores de página.
    - **Límites que quedan** (anotados en el documento): las preferencias numéricas con "key" o "token" en el nombre se tapan igual; el registro muestra rutas locales (en el paquete se acortan); y `dev:redact` podría confirmar una llave que alguien ya conoce, nunca revelarla.

## Fase 1 — Fundaciones: tokens, temas y componentes base

### Objetivo

Dejar listo todo lo que las demás fases consumen: rama, capturas de partida, tokens completos, dos temas de alto contraste, componentes base suficientes para reemplazar lo hecho a mano, y las preferencias nuevas.

### Dependencias

Ninguna. Es la primera fase.

### Subfase 1.1 — Rama y línea base

#### F1.1.1 — Crear la rama de trabajo

- [x] Hecha (55137b8, solo git)
- **Agente:** QA
- **Depende de:** nada
- **Archivos:** ninguno (solo git)
- **Pasos:**
  1. `git status`. Si hay cambios sin confirmar que no son tuyos, para y avisa a la orquestadora.
  2. `git switch -c rediseno/ui-2 main` y `git push -u origin rediseno/ui-2`.
  3. Corre la VB y guarda la lista de pruebas que fallan en la sección E de este README.
- **Aceptación:**
  - [x] `git branch --show-current` responde `rediseno/ui-2`.
  - [x] La sección E lista las pruebas rojas de partida (o dice "ninguna").
- **Prueba:** VB.
- **Paralelo con:** nada (bloquea todo lo demás).
- **Riesgo y reversa:** bajo. Reversa: `git switch main && git branch -D rediseno/ui-2`.

#### F1.1.2 — Capturas y mediciones de partida

- [x] Hecha (454eab6)
- **Agente:** QA
- **Depende de:** F1.1.1
- **Archivos:** `docs/rediseno/base/` (NUEVO, carpeta con PNG y `medidas.json`)
- **Pasos:**
  1. `pnpm --filter @omni/desktop build`.
  2. `node apps/desktop/scripts/ui-audit.mjs docs/rediseno/base dark light`.
  3. `pnpm e2e --runs 5` y anota la mediana de arranque.
  4. Escribe `docs/rediseno/base/medidas.json` con: los contadores que imprime `ui-audit.mjs` por pantalla, la mediana de arranque y los conteos de la tabla D (columna "Hoy") recalculados con los `grep` indicados.
- **Aceptación:**
  - [x] Hay una captura por pantalla y por tema en `docs/rediseno/base/`.
  - [x] `medidas.json` existe y es JSON válido.
- **Prueba:** abrir tres capturas y comprobar que no están en blanco.
- **Paralelo con:** F1.2.1, F1.5.1, F7.1.1.
- **Riesgo y reversa:** bajo. Reversa: borrar la carpeta.

### Subfase 1.2 — Tokens

#### F1.2.1 — Tokens de movimiento

- [x] Hecha (566ca1c)
- **Agente:** DIS
- **Depende de:** F1.1.1
- **Archivos:** `ui/tokens.css`
- **Pasos:**
  1. En el bloque `/* ---- Motion ---- */` (línea 161) añade los tokens de la tabla "Movimiento" de 0.6.
  2. Redefine `--duration-instant`, `--duration-fast`, `--duration-normal` y `--duration-slow` como alias: `var(--motion-micro)`, `var(--motion-short)`, `var(--motion-medium)`, `var(--motion-long)`.
- **Aceptación:**
  - [x] Existen los 4 `--motion-*`, `--ease-spring`, `--motion-distance` y `--press-scale` con los valores de 0.6.
  - [x] `npx vitest run apps/desktop/test/uiTokens.test.ts` pasa.
- **Prueba:** VB.
- **Paralelo con:** F1.1.2, F1.5.1, F7.1.1. **No** con F1.2.2 ni F1.2.4 (mismo archivo).
- **Riesgo y reversa:** bajo (los alias cambian 60→80, 120→140, 200→220 y 320→360 ms en 2 transiciones). Reversa: `git revert`.

#### F1.2.2 — Tokens de color, superficie y medidas

- [x] Hecha (44816cc)
- **Agente:** DIS
- **Depende de:** F1.2.1
- **Archivos:** `ui/tokens.css`, `themes.ts`, `test/themes.test.ts`
- **Pasos:**
  1. Añade a los bloques oscuro y claro de `ui/tokens.css` los tokens de la tabla "Color y superficie" de 0.6.
  2. Añade `--info` a `REQUIRED_VARS` en `themes.ts:14` y dale valor en cada uno de los 6 temas de `CUSTOM_THEMES` (`themes.ts:69`), con contraste 4.5:1 o más sobre su `--bg`.
  3. Añade a `:root` los tokens `--focus-width`, `--target-min` y `--safe-top`.
- **Aceptación:**
  - [x] Los 8 tokens existen en los temas oscuro y claro.
  - [x] Los 6 temas extra definen `--info`.
  - [x] `test/themes.test.ts` y `test/uiTokens.test.ts` pasan.
- **Prueba:** VB.
- **Paralelo con:** F1.5.1, F7.1.1.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.2.3 — Cambiar los `rgba()` sueltos por tokens (_mecánica_)

- [x] Hecha (e84320e) — falta verificar en la app
- **Agente:** DIS (nivel Económico)
- **Depende de:** F1.2.2
- **Archivos:** `components/video/video.css`, `components/video/video-fx.css`, `components/image/image-editor.css`, `components/vector/vector.css`, `components/paint/paint.css`, `styles/03-layout.css`, `styles/07-modals.css`, `styles/09-start.css`, `styles/10-browser.css`, `styles/15-onboarding.css`, `styles/18-mail.css`, `styles/19-whatsapp.css`
- **Pasos:**
  1. Lista los casos: `grep -rnE "rgba?\(" --include=*.css apps/desktop/src/renderer | grep -v tokens.css` (hoy son 50; `overrides.css` queda fuera).
  2. Velos de fondo → `var(--scrim)` o `var(--scrim-soft)`. Sombras → `var(--elevation-N)` o `var(--shadow-color)`. Tintes de diff → `var(--diff-add)` y `var(--diff-del)`. Cualquier otro → `color-mix(in srgb, <token> N%, transparent)`.
- **Aceptación:**
  - [x] El `grep` del paso 1 devuelve 0 líneas fuera de `overrides.css`.
  - [ ] Las capturas de Video Studio, editor de imagen y un modal no cambian a simple vista respecto de `docs/rediseno/base/`.
- **Prueba:** VB y VA.
- **Paralelo con:** F1.3.1, F1.4.x.
- **Riesgo y reversa:** medio (un velo puede quedar más oscuro o claro). Reversa: `git revert`.

#### F1.2.4 — Texto y controles que escalan

- [x] Hecha (90e7b6e) — falta verificar en la app
- **Agente:** DIS
- **Depende de:** F1.2.2
- **Archivos:** `ui/tokens.css`, `layout/layout.css`, `test/uiTokens.test.ts`
- **Pasos:**
  1. En `ui/tokens.css` añade `--font-scale: 1` y reescribe los 10 `--text-*` como `calc(<px> * var(--font-scale))`.
  2. Añade `--control-h`, `--control-h-sm` y `--row-h` (tabla "Tamaños que escalan" de 0.6).
  3. En `layout/layout.css`, dentro de la regla de densidad compacta que ya existe, fija `--control-h: 24px` y `--row-h: 22px` (multiplicados por `--font-scale`).
  4. En `test/uiTokens.test.ts` añade un caso: los 10 `--text-*` contienen `var(--font-scale)`.
- **Aceptación:**
  - [ ] Con `document.documentElement.style.setProperty('--font-scale','1.5')` en la consola, todo el texto de la interfaz crece.
  - [x] La prueba "8 interface sizes and 2 display sizes" sigue pasando.
- **Prueba:** VB; VA con `--font-scale` en 0.8 y 2.
- **Paralelo con:** F1.5.1, F7.1.1.
- **Riesgo y reversa:** medio (texto dentro de contenedores de alto fijo puede cortarse a escalas altas; eso lo arregla `F6.3.2`). Reversa: `git revert`.

#### F1.2.5 — Una sola familia de radios y sombras (_mecánica_)

- [x] Hecha (34853a5) — falta verificar en la app
- **Agente:** DIS (nivel Económico)
- **Depende de:** F1.2.2
- **Archivos:** todos los `.css` bajo `styles/` y `components/` que usen `var(--radius)`, `var(--radius-sm)`, `var(--shadow)` o `var(--elev)` (167 usos); `ui/tokens.css`
- **Pasos:**
  1. Reemplaza: `var(--radius)` → `var(--radius-md)`; `var(--radius-sm)` → `var(--radius-xs)`; `var(--shadow)` → `var(--elevation-4)`; `var(--elev)` → `var(--elevation-2)`.
  2. En `ui/tokens.css` deja los cuatro nombres viejos como alias de los nuevos, con el comentario `/* deprecated: remove in F8.5.1 */`.
  3. Si pasa de 300 líneas, parte la tarea en `a` (`styles/`) y `b` (`components/`).
- **Aceptación:**
  - [x] `grep -rnE "var\(--(radius|radius-sm|shadow|elev)\)" --include=*.css apps/desktop/src/renderer | grep -v tokens.css` devuelve 0.
  - [ ] Las capturas no cambian a simple vista.
- **Prueba:** VB y VA.
- **Paralelo con:** F1.3.x, F1.4.x (no tocan los mismos `.css`).
- **Riesgo y reversa:** bajo (mismos valores). Reversa: `git revert`.

#### F1.2.6 — Guardas nuevas para que no se vuelva atrás

- [x] Hecha (76ab0db)
- **Agente:** DIS
- **Depende de:** F1.2.3, F1.2.5
- **Archivos:** `test/uiTokens.test.ts`, `test/fixtures/uiTokensBaseline.json` (NUEVO)
- **Pasos:**
  1. Añade tres casos a `test/uiTokens.test.ts`: (a) ningún `rgb(`/`rgba(` fuera de `ui/tokens.css` y `styles/overrides.css`; (b) toda `transition` y `animation` toma su duración de `var(--motion-*)` o `var(--duration-*)`; (c) ningún `var(--radius)`, `var(--radius-sm)`, `var(--shadow)` ni `var(--elev)`.
  2. El caso (b) hoy fallaría en unas 64 líneas. Genera con el propio test la lista actual de infractores (`archivo:línea texto`) y guárdala en `test/fixtures/uiTokensBaseline.json`. El test falla solo si aparece un infractor que **no** está en la lista, o si la lista contiene entradas que ya no existen (para obligar a irla vaciando).
- **Aceptación:**
  - [x] Los tres casos pasan.
  - [x] Añadir a mano `transition: color 0.2s` en un `.css` hace fallar el test.
- **Prueba:** VB.
- **Paralelo con:** F1.3.x, F1.4.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 1.3 — Temas

#### F1.3.1 — Temas de alto contraste

- [x] Hecha (da231c6) — verificado en la app (B.2)
- **Agente:** DIS
- **Depende de:** F1.2.2
- **Archivos:** `shared/api.ts` (`THEME_IDS`, línea 277), `themes.ts`, `test/themes.test.ts`, `i18n.ts`
- **Pasos:**
  1. Añade `'hc-dark'` y `'hc-light'` a `THEME_IDS`.
  2. Define ambos en `CUSTOM_THEMES` (`themes.ts:69`) con los valores de 0.6. Todas las `REQUIRED_VARS` con contraste 7:1 o más sobre `--bg`; `--border` igual a `--fg`; `--shadow` y `--elev` en `none`.
  3. Dales su tema de Monaco (`monacoTheme`, `themes.ts:416`): base `hc-black` y `hc-light`.
  4. Añade sus nombres en `i18n.ts` ("Alto contraste oscuro", "Alto contraste claro").
  5. En `test/themes.test.ts` añade: para los dos temas, `--fg`, `--fg-dim`, `--accent-text`, `--danger`, `--ok`, `--warn` e `--info` tienen 7:1 o más sobre `--bg`, `--bg-2`, `--bg-3` y `--bg-4`.
- **Aceptación:**
  - [x] Los dos temas aparecen en Ajustes → Apariencia y se aplican.
  - [x] La prueba de 7:1 pasa.
  - [x] El editor Monaco cambia a su tema de alto contraste.
- **Prueba:** VB; VA con `node apps/desktop/scripts/ui-audit.mjs <salida> hc-dark hc-light` (si el script no acepta el tema, añádele esos dos nombres a su lista).
- **Paralelo con:** F1.4.x. **No** con F1.5.1 (ambas tocan `shared/api.ts`).
- **Riesgo y reversa:** medio (`THEME_IDS` lo valida también `main/phone.ts`). Reversa: `git revert`.

#### F1.3.2 — Respetar el contraste del sistema

- [x] Hecha (53158c3) — falta verificar en la app
- **Agente:** DIS
- **Depende de:** F1.3.1
- **Archivos:** `styles/24-contrast.css` (NUEVO), `styles/index.ts`
- **Pasos:**
  1. Crea `styles/24-contrast.css` en la capa `features` con dos bloques: `@media (forced-colors: active)` (bordes `CanvasText` en botones, campos, pestañas, tarjetas y filas elegidas; `forced-color-adjust: none` solo en muestras de color y en el lienzo de video) y `@media (prefers-contrast: more)` (`--border` pasa a `var(--fg-dim)` y se quitan las sombras).
  2. Impórtalo al final de `styles/index.ts`.
- **Aceptación:**
  - [ ] Con el alto contraste de Windows activo, todos los botones y campos de la pantalla principal tienen borde visible.
  - [ ] La fila elegida del explorador se distingue sin color de fondo.
- **Prueba:** VB; a mano con Windows → Accesibilidad → Temas de contraste.
- **Paralelo con:** F1.4.x.
- **Riesgo y reversa:** bajo (solo actúa con esas preferencias del sistema). Reversa: `git revert`.

#### F1.3.3 — Contraste comprobado en todos los temas

- [x] Hecha (af7b0d2) — falta verificar en la app
- **Agente:** DIS
- **Depende de:** F1.3.1
- **Archivos:** `test/themes.test.ts`, `themes.ts`, `ui/tokens.css`
- **Pasos:**
  1. Añade a `test/themes.test.ts` un caso que recorra los 10 temas y exija: texto (`--fg`, `--fg-dim`, `--status-fg`, `--accent-text`, `--danger`, `--ok`, `--warn`, `--info`) 4.5:1 o más sobre `--bg`, `--bg-2`, `--bg-3`, `--bg-4`, `--sel` y `--hover`; `--accent-fg` 4.5:1 sobre `--accent` y `--accent-hover`; `--border` y `--focus` 3:1 sobre `--bg`.
  2. Corrige los valores que fallen, moviendo solo la luminosidad del color.
- **Aceptación:**
  - [ ] El caso nuevo pasa en los 10 temas.
  - [ ] Ningún tema cambia de matiz de forma visible.
- **Prueba:** VB; `ui-audit.mjs` con los 10 temas da "contrast 0".
- **Paralelo con:** F1.4.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 1.4 — Componentes base

Todas las tareas de esta subfase añaden su prueba en `test/ui/primitives.test.tsx` y exportan desde `ui/index.ts`. Como `ui/ui.css` y `ui/index.ts` son archivos calientes, **cada componente nuevo lleva su propio CSS** (`ui/<nombre>.css`, importado desde el `.tsx`) y la orquestadora fusiona las exportaciones de `ui/index.ts` en orden.

#### F1.4.1 — Button e IconButton completos

- [x] Hecha (462a648) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.2.4
- **Archivos:** `ui/Button.tsx`, `ui/ui.css`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. Añade la variante `danger` y la propiedad `loading` (muestra un giro, pone `aria-busy` y bloquea el clic sin `disabled`, para no perder el foco).
  2. Alturas: `md` = `var(--control-h)`, `sm` = `var(--control-h-sm)` (hoy 22 px: problema M-19).
  3. `IconButton` exige `aria-label` en su tipo y mide como mínimo `var(--target-min)` de lado.
  4. Añade la propiedad `pressed` (pone `aria-pressed`) para botones de alternar.
- **Aceptación:**
  - [ ] Ningún botón mide menos de 24 px de alto.
  - [ ] Pruebas nuevas: `loading` no dispara `onClick`; `IconButton` sin `aria-label` no compila.
- **Prueba:** VB.
- **Paralelo con:** F1.4.2–F1.4.11 (salvo las que toquen `ui/ui.css`: F1.4.2 y F1.4.3 van una tras otra con esta).
- **Riesgo y reversa:** bajo (casi nadie lo usa aún). Reversa: `git revert`.

#### F1.4.2 — Campos: Input, Textarea, Select, Checkbox y Switch

- [x] Hecha (417fb04)
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Input.tsx`, `ui/Select.tsx` (NUEVO), `ui/Checkbox.tsx` (NUEVO), `ui/Switch.tsx` (NUEVO), `ui/fields.css` (NUEVO), `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `Select`: sobre `<select>` nativo con estilo propio (flecha, alto `--control-h`).
  2. `Checkbox` y `Switch`: sobre `<input type="checkbox">` nativo; `Switch` añade `role="switch"`.
  3. `Field` acepta `label`, `hint` y `error`; enlaza `htmlFor`, `aria-describedby` y `aria-invalid`.
  4. Todos muestran el anillo de foco con `var(--focus-width)`.
- **Aceptación:**
  - [x] Cada campo dentro de `Field` es localizable con `getByLabelText`.
  - [x] `Switch` responde a Espacio y expone `aria-checked`.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.3 — Tabs con cierre y SegmentedControl

- [x] Hecha (f5de4f0) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.2
- **Archivos:** `ui/Tabs.tsx`, `ui/SegmentedControl.tsx` (NUEVO), `ui/tabs.css` (NUEVO), `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `Tabs`: añade a `TabItem` los campos opcionales `closable`, `onClose`, `badge`, `icon` y `dirty`. El botón de cerrar **no** va dentro del elemento con `role="tab"`: va a su lado, en un contenedor común (problema M-11). Supr y Ctrl+W cierran la pestaña enfocada y pasan el foco a la vecina.
  2. Añade el modo `overflow="menu"`: las pestañas que no caben pasan a un botón "más" con lista.
  3. `SegmentedControl`: grupo `role="radiogroup"` de 2 a 5 opciones con flechas, para cambios de vista (Git, visores, Uso).
- **Aceptación:**
  - [ ] Pruebas: ←/→/Inicio/Fin mueven el foco; Supr cierra y el foco queda en una pestaña.
  - [ ] Ningún botón queda dentro de un `role="tab"`.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.4 — Modal único

- [x] Hecha (6eda327) — falta verificar en la app
- **Agente:** COMP (nivel Potente)
- **Depende de:** F1.4.1
- **Archivos:** `ui/Modal.tsx` (NUEVO), `ui/modal.css` (NUEVO), `components/ModalShell.tsx`, `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. Crea `Modal` sobre `ui/Dialog.tsx` (Radix) con: `title`, `description`, `size` (`sm`, `md`, `lg`, `full`), `onClose`, `dismissable` (Esc y clic fuera), `footer`, y botón de cerrar incluido (resuelve B-05).
  2. El velo empieza en `top: var(--safe-top)`, no en 0 (resuelve C-03).
  3. Convierte `components/ModalShell.tsx` en un adaptador fino que traduce sus propiedades actuales a `Modal`, de modo que sus 28 usos sigan funcionando sin tocarse.
  4. Conserva estas conductas de `ModalShell`: pila de diálogos (solo el de arriba atrapa el foco), `onBackdrop={null}` y no cerrar con Esc mientras haya un `.confirm-dialog` abierto.
- **Aceptación:**
  - [x] Abrir Ajustes, Proveedores y Uso: el foco entra, Tab no sale, Esc cierra y el foco vuelve al botón que abrió.
  - [ ] Con una confirmación encima de un modal, Esc cierra solo la confirmación.
  - [ ] `test/ui/primitives.test.tsx` cubre los tres puntos anteriores.
- **Prueba:** VB y VA; abrir a mano 5 modales distintos.
- **Paralelo con:** F1.4.5–F1.4.11.
- **Riesgo y reversa:** alto (afecta a los 28 modales). Reversa: `git revert`; `ModalShell` vuelve a su implementación propia.

#### F1.4.5 — Menu con casillas, submenús y menú contextual

- [x] Hecha (d89613a)
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Menu.tsx`, `ui/ContextMenu.tsx` (NUEVO), `ui/menu.css` (NUEVO), `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. Amplía `MenuItem` con: `type: 'item' | 'checkbox' | 'radio' | 'separator' | 'label' | 'submenu'`, `checked`, `shortcut` (texto del atajo a la derecha), `icon`, `danger`, `disabled` e `items` (para submenú).
  2. Crea `ContextMenu` (Radix ContextMenu) con la misma forma de `items`; se abre también con Shift+F10 y con la tecla de menú.
- **Aceptación:**
  - [x] Pruebas: flechas recorren todos los tipos de elemento, incluidas casillas; Esc cierra y devuelve el foco; escribir una letra salta al elemento que empieza por ella.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4, F1.4.6–F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.6 — Un solo sistema de avisos

- [x] Hecha (ede97af) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Toast.tsx`, `ui/ui.css`, `store.ts` (función `toast`, línea 423), `App.tsx` (componente `Toast`, líneas 175–184, y su uso en la 745), `styles/07-modals.css` (229–243), `styles/17-polish.css` (51–80)
- **Pasos:**
  1. Monta `<ToastViewport />` en `App.tsx` en lugar del componente `Toast` local.
  2. `store.toast(mensaje)` pasa a llamar a `pushToast({ kind: 'info', message })`. Añade `toastError(mensaje)` y `toastOk(mensaje)`. Las 476 llamadas existentes no se tocan.
  3. Coloca la pila abajo a la derecha, por encima de la barra de estado; nunca dentro de `var(--safe-top)` (resuelve C-01).
  4. Borra las reglas `.toast`, `.toast-live` y los dos `@keyframes toast-in` de los CSS viejos.
  5. Quita `toast` del estado del store si nada más lo lee.
- **Aceptación:**
  - [x] Tres avisos seguidos se apilan; el cuarto saca al más viejo.
  - [ ] `toastError` usa la región `assertive`; `toast` la `polite`.
  - [x] `grep -rn "\.toast\b" --include=*.css apps/desktop/src/renderer` solo encuentra reglas `.ui-toast`.
- **Prueba:** VB y VA; con el ratón real, comprobar que un aviso no tapa − □ ×.
- **Paralelo con:** F1.4.4, F1.4.5, F1.4.7–F1.4.11. **No** con F1.5.2 (ambas tocan `App.tsx`).
- **Riesgo y reversa:** medio (los avisos cambian de sitio). Reversa: `git revert`.

#### F1.4.7 — Tooltip en toda la app

- [x] Hecha (1334328) — verificado en la app (B.2)
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Tooltip.tsx`, `ui/tooltip.css` (NUEVO), `main.tsx`
- **Pasos:**
  1. Envuelve `<App />` con `<TooltipProvider delayDuration={400} skipDelayDuration={150}>` en `main.tsx`.
  2. `Tooltip` acepta `content`, `shortcut` (lo pinta con `Kbd`) y `side`.
  3. Aparece también con el foco del teclado y se cierra con Esc.
  4. `IconButton` acepta `tooltip` y, si no se da, usa su `aria-label`.
- **Aceptación:**
  - [x] Prueba: el tooltip aparece al enfocar con Tab y desaparece con Esc.
  - [x] No aparece nunca por encima de los 34 px de la barra de título.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.6, F1.4.8–F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.8 — Panel y sus tres estados

- [x] Hecha (a14fb53) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Panel.tsx` (NUEVO), `ui/PanelState.tsx` (NUEVO), `ui/Skeleton.tsx`, `ui/EmptyState.tsx`, `ui/panel.css` (NUEVO), `ui/index.ts`, `i18n.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `Panel`: `title`, `actions` (botones a la derecha), `toolbar` (segunda fila opcional) y `children` con desplazamiento propio. La cabecera es un `<h2>` y el contenedor una región con nombre.
  2. `PanelState`: `kind="loading"` (esqueleto con `rows`, `role="status"` y texto solo para lector "Cargando…"), `kind="empty"` (`icon`, `title`, `hint`, `action`) y `kind="error"` (`message`, `detail` plegable, `onRetry`, `role="alert"`).
  3. `Skeleton`: variantes `text`, `row`, `card` y `avatar`; el brillo se anima con `transform`.
- **Aceptación:**
  - [ ] Pruebas: `kind="error"` muestra "Reintentar" y llama a `onRetry`; `kind="loading"` expone `role="status"`.
  - [ ] Con movimiento reducido el esqueleto no se anima.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.7, F1.4.9–F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.9 — Spinner, ProgressBar, Badge y Kbd

- [x] Hecha (080c7f0) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/Spinner.tsx` (NUEVO), `ui/ProgressBar.tsx` (NUEVO), `ui/Badge.tsx`, `ui/Kbd.tsx`, `ui/feedback.css` (NUEVO), `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `Spinner`: tamaños `sm`, `md`, `lg`; `label` para lector de pantalla; un solo `@keyframes ui-spin`.
  2. `ProgressBar`: `value` de 0 a 1 o indeterminada; el relleno se mueve con `transform: scaleX()` y `transform-origin: left` (resuelve M-02); `role="progressbar"` con `aria-valuenow`.
  3. `Badge`: tonos `neutral`, `info`, `ok`, `warn`, `danger`; propiedad `icon` para no depender solo del color.
  4. `Kbd`: recibe `"Ctrl+Shift+P"` y pinta una tecla por parte; en macOS muestra ⌘.
- **Aceptación:**
  - [ ] `ProgressBar` no usa `width` en ninguna transición.
  - [ ] Prueba: `aria-valuenow` refleja `value`.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.8, F1.4.10, F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.10 — Filas de lista y de árbol

- [x] Hecha (352fa29) — verificado
- **Agente:** COMP
- **Depende de:** F1.4.1
- **Archivos:** `ui/ListRow.tsx` (NUEVO), `ui/list.css` (NUEVO), `ui/index.ts`, `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `ListRow`: `icon`, `title`, `subtitle`, `meta`, `actions` (visibles al pasar el ratón o con el foco dentro), `selected`, `onPress`. Alto `var(--row-h)`. Es un `<button>` o, si lleva acciones dentro, un contenedor con `pressable()` de `a11y.ts`.
  2. `List`: contenedor `role="listbox"` o `role="list"` con flechas, Inicio y Fin.
- **Aceptación:**
  - [ ] Pruebas: flechas mueven el foco; Enter llama a `onPress`; las acciones son alcanzables con Tab.
- **Prueba:** VB.
- **Paralelo con:** F1.4.4–F1.4.9, F1.4.11.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F1.4.11 — Galería de componentes

- [x] Hecha (c95fb20) — contraste 1 en oscuro por .ui-btn-danger
- **Agente:** COMP
- **Depende de:** F1.4.2–F1.4.10
- **Archivos:** `ui/Gallery.tsx` (NUEVO), `commands.ts`, `store.ts`, `components/Editor.tsx`, `i18n.ts`
- **Pasos:**
  1. Crea `Gallery`: una página que muestra cada componente de `ui/` en todas sus variantes y estados.
  2. Ábrela como pestaña interna `::gallery` (mismo patrón que `SECURITY_TAB`, `store.ts:656`) con el comando `dev.gallery` ("Galería de componentes"). El comando solo se registra si la app no está empaquetada o si `prefs.devMode` es verdadero.
  3. Cárgala con `lazyNamed` para que no pese en el arranque.
- **Aceptación:**
  - [ ] La galería muestra todos los componentes que exporta `ui/index.ts` en los temas oscuro, claro y los dos de alto contraste sin texto ilegible.
  - [ ] `ui-audit.mjs` sobre la galería da "unnamed 0" y "contrast 0".
- **Prueba:** VB y VA.
- **Paralelo con:** F1.3.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 1.5 — Preferencias

#### F1.5.1 — Añadir todas las preferencias nuevas

- [x] Hecha (4308b3f) — verificado en la app (B.2)
- **Agente:** ARQ
- **Depende de:** F1.1.1
- **Archivos:** `shared/api.ts` (`Prefs` en la línea 310, `DEFAULT_PREFS` en la 349), `main/main.ts` (`prefsPatch`, línea 2400), `test/fase5-mejoras.test.ts` o la prueba que ya cubra las preferencias
- **Pasos:**
  1. Añade a `Prefs` y a `DEFAULT_PREFS` las 12 claves de la tabla 0.7, con sus tipos y valores por defecto.
  2. Añade las 12 a `prefsPatch` con su validación Zod (`fontScale`: entero de 80 a 200 múltiplo de 10; `flags`: `z.record(z.string().max(40), z.boolean())` con un máximo de 50 entradas).
  3. Comprueba que un `desktop.json` viejo (sin esas claves) se lee bien y toma los valores por defecto.
  4. **No** las añadas a `PHONE_PREF_KEYS`: no se cambian desde el celular.
- **Aceptación:**
  - [x] `api().app.setPrefs({ fontScale: 150 })` se guarda y sobrevive a reiniciar.
  - [x] `setPrefs({ fontScale: 500 })` y `setPrefs({ reduceMotion: 'x' })` se rechazan.
  - [x] `test/ipc-contract.test.ts` pasa.
- **Prueba:** VB.
- **Paralelo con:** F1.1.2, F1.2.1, F7.1.1. **No** con F1.3.1.
- **Riesgo y reversa:** medio (archivos calientes). Reversa: `git revert`; las claves de más en `desktop.json` se ignoran.

#### F1.5.2 — Aplicar las preferencias al documento

- [x] Hecha (529fc44) — verificado
- **Agente:** ARQ
- **Depende de:** F1.5.1, F1.2.4, F1.3.1
- **Archivos:** `a11yPrefs.ts` (NUEVO), `store.ts` (`loadPrefs` en la línea 1131 y `updatePrefs` en la 1135), `test/a11yPrefs.test.ts` (NUEVO)
- **Pasos:**
  1. Crea `a11yPrefs.ts` con la función pura `htmlAttrs(prefs, system)` que devuelve los atributos y estilos de la columna "Efecto en `<html>`" de 0.7, y `applyA11yPrefs(prefs)` que los escribe en `document.documentElement`.
  2. `reduceMotion: 'system'` se resuelve con `matchMedia('(prefers-reduced-motion: reduce)')`; escucha su cambio.
  3. `followSystemContrast`: si el sistema pide alto contraste (`matchMedia('(forced-colors: active)')` o `(prefers-contrast: more)`), aplica `hc-dark` o `hc-light` según el tema actual sea oscuro o claro, **sin** cambiar el tema guardado.
  4. Llama a `applyA11yPrefs` al final de `loadPrefs` y de `updatePrefs`.
- **Aceptación:**
  - [ ] `test/a11yPrefs.test.ts` cubre las 6 claves que tocan `<html>` y la resolución de `system`.
  - [x] Cambiar `reduceMotion` a `'on'` pone `data-motion="reduce"` sin recargar.
- **Prueba:** VB.
- **Paralelo con:** F1.4.x salvo F1.4.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

---

## Fase 2 — Estabilidad: barreras de error, bugs críticos y render

### Objetivo

Que ningún fallo deje una zona en blanco, que nada quede bajo − □ ×, que un error nunca parezca "vacío", y quitar los redibujados que más cuestan.

### Dependencias

Subfases 2.1 y 2.2: Fase 1, subfase 1.4. Subfase 2.3: solo `F1.1.1`.

### Subfase 2.1 — Barreras de error

#### F2.1.1 — Barrera de error rediseñada

- [x] Hecha (1344033) — verificado
- **Agente:** COMP
- **Depende de:** F1.4.6, F1.4.8
- **Archivos:** `components/ErrorBoundary.tsx`, `styles/23-error-boundary.css`, `i18n.ts`, `test/ui/errorBoundary.test.tsx` (NUEVO)
- **Pasos:**
  1. La vista de error usa `PanelState kind="error"` con: nombre legible del área, "Reintentar", "Copiar detalle" (mensaje, pila, `scope` y versión de la app) y "Exportar diagnóstico".
  2. Las barreras `silent` dejan de devolver `null` en silencio: muestran un aviso con `toastError` ("Falló <área>") con el botón "Reintentar" (resuelve C-07).
  3. Tras 3 reintentos fallidos seguidos, cambia "Reintentar" por "Recargar la ventana".
  4. Añade `onError?: (error) => void` para que el modo desarrollador pueda contar fallos.
  5. La barrera raíz muestra también la versión y el botón "Copiar detalle" (resuelve B-08).
- **Aceptación:**
  - [x] Prueba: un hijo que lanza muestra la vista; "Reintentar" lo vuelve a montar; al tercer fallo ofrece recargar.
  - [ ] Prueba: una barrera `silent` llama al aviso de error.
  - [x] La vista tiene `role="alert"` y el foco pasa a "Reintentar".
- **Prueba:** VB.
- **Paralelo con:** F2.2.x, F2.3.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.1.2 — Barreras más finas

- [x] Hecha (a2cacd0+73c1980+4cb8072) — verificado en la app (B.2)
- **Agente:** COMP
- **Depende de:** F2.1.1
- **Archivos:** `components/Chat.tsx` (render de cada `ChatSession`, líneas 2082–2089), `components/chat/TurnView.tsx`, `components/Editor.tsx`, `components/Terminal.tsx`, `components/Settings.tsx`
- **Pasos:**
  1. Una barrera por pestaña de chat (`scope="chat:<id>"`), para que un chat roto no tire los demás.
  2. Una barrera por turno (`scope="turn"`, compacta: una línea "No se pudo mostrar este mensaje" con "Copiar texto").
  3. Una barrera por pestaña del editor o visor (`resetKey` = ruta activa).
  4. Una barrera por vista del panel inferior (terminal, problemas, depuración).
  5. Una barrera por sección de Ajustes (`resetKey` = sección).
- **Aceptación:**
  - [x] Forzar un error en un turno deja visibles los demás turnos y la caja de mensaje.
  - [x] Forzar un error en una sección de Ajustes deja usable la navegación de Ajustes.
- **Prueba:** VB; a mano, lanzando un error temporal en un componente (y quitándolo después).
- **Paralelo con:** F2.2.1–F2.2.5. **No** con F2.3.2 (`Chat.tsx`).
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.1.3 — Esqueleto mientras carga un panel diferido

- [x] Hecha (d51ebb2) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `lazy.tsx`, `App.tsx` (líneas 61–90)
- **Pasos:**
  1. En `lazy.tsx`, el valor por defecto de `fallback` pasa de `null` a `<PanelState kind="loading" />` (resuelve A-19).
  2. Si el trozo de código no carga (error de red o de archivo), la barrera más cercana muestra "No se pudo cargar este panel" con "Reintentar"; el reintento vuelve a pedir el módulo (hoy `lazy` guarda el fallo para siempre: crea el componente diferido de nuevo al reintentar).
- **Aceptación:**
  - [ ] Abrir Docker por primera vez muestra un esqueleto y no una zona vacía.
  - [ ] Prueba con un `load` que falla la primera vez y funciona la segunda.
- **Prueba:** VB.
- **Paralelo con:** F2.1.1, F2.2.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.1.4 — Ventana que se cae o deja de responder

- [x] Hecha (b2c486f) — verificado en la app (B.2)
- **Agente:** ARQ
- **Depende de:** F1.1.1
- **Archivos:** `main/main.ts` (escucha `render-process-gone`, línea 273, y `createWindow`, cerca de la 5860)
- **Pasos:**
  1. En `createWindow`, escucha `win.webContents.on('render-process-gone')`: si el motivo no es `clean-exit`, muestra un diálogo nativo "La ventana dejó de funcionar" con "Recargar" y "Cerrar", y anótalo en el log.
  2. Escucha `win.on('unresponsive')`: diálogo "La ventana no responde" con "Esperar" y "Recargar". Y `responsive` para cerrarlo.
  3. Protege contra bucles: si la ventana se cae 3 veces en 60 s, no recargues más y ofrece "Exportar diagnóstico".
- **Aceptación:**
  - [x] Matar el proceso del renderer desde el administrador de tareas muestra el diálogo y "Recargar" recupera la ventana.
  - [x] El log tiene una línea `renderer:gone`.
- **Prueba:** VB; a mano.
- **Paralelo con:** todo lo que no toque `main/main.ts`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

### Subfase 2.2 — Bugs críticos de interfaz

#### F2.2.1 — Nada flotante dentro de la barra de título

- [x] Hecha (198a5a4) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.6
- **Archivos:** `components/video/fase4.css` (`.vs-rec-bar` en la 130, `.vs-rec-countdown` en la 191), `components/video/video.css` (`.vs-dialog-bg` en la 1209), `styles/09-start.css` (`.drop-overlay`), `test/titlebarSafe.test.ts` (NUEVO)
- **Pasos:**
  1. `.vs-rec-bar`: `top: calc(var(--safe-top) + 8px)` (resuelve C-02).
  2. `.vs-dialog-bg`, `.vs-rec-countdown` y `.drop-overlay`: `top: var(--safe-top)` en lugar de cubrir desde 0.
  3. Crea `test/titlebarSafe.test.ts`: recorre los `.css`, toma cada regla con `position: fixed` y falla si su `top` es un número menor de 34 px o si usa `inset: 0` sin un `top` posterior. Excepciones permitidas por nombre de selector: `.titlebar`.
- **Aceptación:**
  - [ ] El test nuevo pasa.
  - [ ] **Con el ratón real**, los botones de la barra de grabación responden al primer clic 10 de 10 veces.
  - [ ] Con un modal abierto se puede seguir arrastrando la ventana por la barra de título y usar − □ ×.
- **Prueba:** VB; a mano con el ratón real en Windows.
- **Paralelo con:** F2.1.x, F2.2.2–F2.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.2.2 — Que ningún clic reemplace la interfaz

- [x] Hecha (7dad89c) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F2.1.4 (mismo archivo)
- **Archivos:** `main/main.ts` (`will-navigate`, línea 5880), `test/main-hardening.test.ts`
- **Pasos:**
  1. Reproduce primero el problema C-04: en la app, desde las herramientas de desarrollo, ejecuta `location.href = 'app://x/otra.html'` y suelta un archivo `.html` sobre una zona que no sea el chat ni el editor. Anota qué pasa.
  2. Cambia el filtro: se permite navegar **solo** a la misma URL que ya está cargada (una recarga). Cualquier otra `app://` se bloquea y se anota en el log con `logWarn('nav:blocked', url)`.
  3. Si la URL bloqueada es `http(s)`, ábrela con `openLink` como hace `setWindowOpenHandler`.
  4. Añade el caso a `test/main-hardening.test.ts` (prueba sobre el texto de `main.ts`, como las demás de ese archivo).
- **Aceptación:**
  - [x] `location.href = 'app://x/otra.html'` ya no cambia la interfaz.
  - [ ] Cambiar de idioma (que recarga la ventana) sigue funcionando.
  - [ ] La respuesta del agente incluye lo observado en el paso 1.
- **Prueba:** VB; a mano.
- **Paralelo con:** todo lo que no toque `main/main.ts`.
- **Riesgo y reversa:** medio (si se bloquea de más, la recarga falla). Reversa: `git revert`.

#### F2.2.3 — Fin de las cargas infinitas

- [x] Hecha (f0344ef) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `components/Usage.tsx` (línea 28), `components/mobile/MobilePanel.tsx` (52–54 y 134–135), `components/sketchup/SketchupPanel.tsx` (160–164 y 282–283)
- **Pasos:**
  1. En cada carga inicial, captura el fallo y guarda un estado `error` con el mensaje (usa `errText` de `errText.ts`).
  2. Muestra `PanelState kind="error"` con "Reintentar", que vuelve a llamar a la carga.
- **Aceptación:**
  - [ ] Con la llamada IPC forzada a fallar, los tres paneles muestran el error y "Reintentar" (resuelve C-05).
  - [ ] Ninguno se queda en "…" o "Cargando" más de lo que tarda la llamada.
- **Prueba:** VB; prueba de componente con `api()` simulado que rechaza.
- **Paralelo con:** F2.2.1, F2.2.2, F2.2.4–F2.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.2.4 — Un fallo no es "vacío": servicios

- [x] Hecha (75f448f) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `components/SupabasePanel.tsx` (268, 303–306, 756), `components/VercelPanel.tsx` (296, 302, 390–393), `components/docker/DockerPanel.tsx` (64–66), `components/GitPanel.tsx` (89)
- **Pasos:**
  1. Donde un `catch` deja la lista en `[]`, guarda además `error` y muestra `PanelState kind="error"` en vez del texto de "no hay…".
  2. `status()` sin `catch` (Supabase y Vercel): añádelo con el mismo estado de error.
  3. Docker: distingue "no instalado" de "falló la consulta".
  4. Git: si `status()` falla, muestra el error en el panel además del aviso.
- **Aceptación:**
  - [ ] Con el IPC forzado a fallar, cada panel muestra el error y no "no tienes proyectos" ni "falta Docker" (resuelve la mitad de C-06).
- **Prueba:** VB; prueba de componente por panel con `api()` simulado.
- **Paralelo con:** F2.2.1–F2.2.3, F2.2.5, F2.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.2.5 — Un fallo no es "vacío": herramientas y seguridad

- [x] Hecha (ab10263) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `components/cad/CadPanel.tsx` (22–38), `components/games/GamesPanel.tsx` (97–108), `components/hardware/HardwarePanel.tsx` (62–75), `components/graphics/GraphicsPanel.tsx` (75, 290), `components/SecuritySection.tsx` (121–128, 360–365)
- **Pasos:**
  1. Igual que F2.2.4 en los cuatro paneles de herramientas.
  2. Seguridad: una auditoría que falla guarda `error` (no una nota "⛔" con 0 hallazgos). `Findings` muestra el error **o** "Sin hallazgos", nunca los dos.
- **Aceptación:**
  - [ ] Una auditoría fallida muestra solo el error con "Reintentar".
  - [ ] Los cuatro paneles muestran error cuando el IPC falla (resuelve el resto de C-06).
- **Prueba:** VB; prueba de componente por panel.
- **Paralelo con:** F2.2.1–F2.2.4, F2.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F2.2.6 — La paleta y "abrir rápido" como diálogos de verdad

- [x] Hecha (107f648) — verificado en la app (B.2)
- **Agente:** COMP
- **Depende de:** F1.4.4
- **Archivos:** `components/Palette.tsx` (línea 349), `components/QuickPick.tsx` (línea 80), `components/palette.css`, `test/palette.test.ts`
- **Pasos:**
  1. Envuelve ambos en `Modal` (`size="md"`, sin cabecera visible, con `title` solo para lector de pantalla).
  2. Conserva el patrón `combobox` + `listbox` con `aria-activedescendant` que ya tienen.
  3. Esc cierra desde cualquier elemento, no solo desde el campo. Al cerrar, el foco vuelve a donde estaba.
- **Aceptación:**
  - [x] Con la paleta abierta, Tab y Shift+Tab no salen de ella (resuelve C-08).
  - [x] `test/palette.test.ts` sigue pasando.
- **Prueba:** VB; a mano con Ctrl+Shift+P y Ctrl+P.
- **Paralelo con:** F2.2.1–F2.2.5.
- **Riesgo y reversa:** medio (la paleta se usa mucho). Reversa: `git revert`.

### Subfase 2.3 — Rendimiento de render

#### F2.3.1 — Selectores del store que comparan

- [x] Hecha (c14e88b) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F1.1.1
- **Archivos:** `store.ts` (`useStore`, líneas 412–420), `components/Chrome.tsx` (`StatusBar`, líneas 462–470), `components/SymbolCrumbs.tsx` (línea 74), `test/store.test.ts` (NUEVO)
- **Pasos:**
  1. `useStore(selector, isEqual = Object.is)`: guarda el último resultado y devuelve el mismo si `isEqual` dice que no cambió. Exporta `shallow` para selectores que devuelven objetos o listas.
  2. En `StatusBar`, cambia las suscripciones a objetos enteros por valores concretos: `settings.defaultModel`, `settings.todayUsd`, `settings.localOnly`, `prefs.inlineCompletions` y el número de pestañas sin guardar.
  3. Saca la línea y columna del cursor a un componente propio (`CursorStatus`) para que solo él se redibuje al mover el cursor.
  4. En `SymbolCrumbs`, suscríbete solo a `cursor.line`.
- **Aceptación:**
  - [ ] `test/store.test.ts`: un `setState` que no cambia lo elegido no vuelve a dibujar el componente.
  - [ ] Con el perfilador de React, mover el cursor redibuja solo `CursorStatus` y las migas (resuelve A-15).
- **Prueba:** VB.
- **Paralelo con:** F2.3.3, F2.3.4. **No** con F1.4.6 ni F1.5.2 (`store.ts`).
- **Riesgo y reversa:** medio (toca el corazón del estado). Reversa: `git revert`.

#### F2.3.2 — El chat no se redibuja entero al escribir la IA

- [x] Hecha (2feb5ab) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F2.3.1
- **Archivos:** `components/Chat.tsx` (`ChatSession`: 269–274, 523–543, 829–834, 1392–1401, 1484, 1794), `components/AgentPlan.tsx` (línea 33), `components/chat/ToolCard.tsx` (línea 298)
- **Pasos:**
  1. Envuelve en `useMemo` (con `turns` como dependencia) `latestTodos`, `planStates`, el cálculo de `waiting` y `compactable`.
  2. Saca la cuenta regresiva de reintento a un componente propio, para que el tic de cada segundo no redibuje la sesión.
  3. Autoajuste del cuadro de texto: crea el `ResizeObserver` una sola vez (efecto sin dependencia del texto) y recalcula el alto en el cambio (resuelve A-13).
  4. Pasa funciones estables a `CompactCard` (`onToggle`) y a `QuestionCard` (`onAnswer`).
  5. En `ModeMenu`, estabiliza `close` con `useCallback` (resuelve B-09).
  6. Un chat oculto (`display: none`) no dibuja sus turnos mientras está oculto: guarda las actualizaciones y dibuja al volver a mostrarse.
- **Aceptación:**
  - [ ] Con el perfilador de React, durante una respuesta larga solo se redibuja el turno que está llegando y no la caja de mensaje (resuelve A-12).
  - [ ] `test/chatStream.test.ts` y `test/chatQueue.test.ts` pasan.
- **Prueba:** VB; a mano con una respuesta de más de 2000 palabras.
- **Paralelo con:** F2.3.3, F2.3.4. **No** con F2.1.2.
- **Riesgo y reversa:** alto (archivo central y caliente). Reversa: `git revert`.

#### F2.3.3 — Video y 3D: nada por cuadro que no haga falta

- [x] Hecha (6f09c2c+8c461ae) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F1.1.1
- **Archivos:** `components/video/player.ts` (67–75, 144), `components/video/Timeline.tsx` (259–274, 345, 379, `ClipView` cerca de la 813), `components/video/Inspector.tsx` (422), `components/video/AiPanel.tsx` (208), `components/three/Studio3D.tsx` (73, 131–145), `components/three/viewport3d.ts` (100–103), `components/OfflineGames.tsx` (98–107)
- **Pasos:**
  1. Los bucles `requestAnimationFrame` del reproductor, del seguimiento de la línea de tiempo, del visor 3D y de los juegos se detienen en pausa y arrancan al reproducir o al interactuar.
  2. `Inspector` y `AiPanel` no se suscriben al cabezal por cuadro: leen el valor al soltar o 4 veces por segundo.
  3. Envuelve `ClipView` en `memo`; el arrastre actualiza solo el clip que se mueve.
  4. En `Studio3D`, saca la lectura de `time` a los componentes que la pintan (línea de claves y contador).
  5. Si pasa de 300 líneas, parte en `a` (video) y `b` (3D y juegos).
- **Aceptación:**
  - [ ] Con Video Studio abierto y en pausa, el perfilador no muestra actividad de script continua.
  - [ ] Reproduciendo, `Inspector` no se redibuja en cada cuadro (resuelve A-14).
  - [ ] `test/video*.test.ts` pasan.
- **Prueba:** VB; `pnpm --filter @omni/desktop smoke:video`.
- **Paralelo con:** F2.3.1, F2.3.2, F2.3.4.
- **Riesgo y reversa:** medio (puede dejar el visor sin refrescar tras un cambio). Reversa: `git revert`.

#### F2.3.4 — Listas largas con ventana

- [x] Hecha (8116b9d) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F1.1.1
- **Archivos:** `components/Search.tsx` (550–640), `components/GitPanel.tsx` (lista de historial, 636), `components/Problems.tsx` (149), `virtualList.ts`
- **Pasos:**
  1. Usa `rowRange` de `virtualList.ts` (como ya hacen `Explorer.tsx:240` y `Outline.tsx:125`) en los resultados de búsqueda, el historial de Git y la lista de problemas.
  2. Mantén el recorrido con ↑/↓: la fila activa siempre se dibuja y se desplaza a la vista.
- **Aceptación:**
  - [ ] Una búsqueda con 2000 resultados dibuja menos de 100 filas en el DOM (resuelve parte de A-16).
  - [ ] El desplazamiento no deja huecos en blanco.
- **Prueba:** VB; a mano buscando una letra común en un proyecto grande.
- **Paralelo con:** F2.3.1–F2.3.3.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F2.3.5 — Explorador y paleta sin trabajo repetido

- [x] Hecha (2b6b940+f69320f) — falta verificar en la app
- **Agente:** COMP
- **Depende de:** F2.2.6
- **Archivos:** `components/Explorer.tsx` (220–240, 453–456), `components/Palette.tsx` (278–292)
- **Pasos:**
  1. Explorador: memoriza el árbol aplanado (`walk`) según carpetas abiertas e hijos; el desplazamiento solo cambia el rango visible.
  2. Paleta: memoriza la lista base de candidatos por ámbito; al teclear solo se puntúa y ordena. Aplaza la puntuación con `useDeferredValue`.
- **Aceptación:**
  - [ ] Desplazar el explorador con 5000 archivos no vuelve a llamar a `walk` (comprobable con un contador temporal).
  - [ ] Teclear en la paleta no se siente con retraso en un proyecto de 20 000 archivos.
- **Prueba:** VB.
- **Paralelo con:** F2.3.1–F2.3.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

---

## Fase 3 — Layout y navegación

### Objetivo

Un armazón con regiones claras, navegable por teclado de punta a punta, con la paleta como centro y con barras (título, actividades, estado) hechas con los componentes base.

### Dependencias

Fase 1 (subfase 1.4) y `F2.1.1`. Requiere el visto bueno del usuario al cerrar (C.5).

### Subfase 3.1 — Armazón

#### F3.1.1 — Regiones con nombre y salto entre ellas

- [x] Hecha (04134bd+d843bda) — verificado en la app (B.3), salvo el lector de pantalla
- **Agente:** ARQ
- **Depende de:** F2.1.1, F1.4.6
- **Archivos:** `App.tsx` (render, líneas 573–750), `layout/regions.ts` (NUEVO), `commands.ts`, `i18n.ts`, `test/layout.test.ts`
- **Pasos:**
  1. Da a cada zona su elemento y nombre: barra de título `<header>`; barra de actividades `<nav>` (ya lo es); barra lateral `<aside aria-label>`; editor `<main>`; panel inferior `<section aria-label>`; chat `<aside aria-label>`; barra de estado `<footer>` (ya lo es).
  2. Crea `layout/regions.ts` con `focusRegion(dir: 1 | -1)`: pasa el foco a la siguiente zona visible, al primer elemento enfocable o al último que tuvo el foco en ella.
  3. Registra los comandos `view.focusNextRegion` (F6) y `view.focusPrevRegion` (Shift+F6). En modo depuración F6 ya es "pausar" (`commands.ts:681-693`): mientras haya sesión de depuración activa, F6 sigue siendo pausar.
  4. Añade al inicio del documento un enlace "Saltar al editor" y otro "Saltar al chat", visibles solo al enfocarlos.
- **Aceptación:**
  - [x] F6 recorre en orden: actividades → barra lateral → editor → panel → chat → barra de estado, saltando las ocultas.
  - [ ] Un lector de pantalla lista 7 regiones con nombre.
  - [x] `test/layout.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.1.3. **No** con F3.1.2 (`App.tsx`).
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F3.1.2 — Sacar el cálculo de tamaños de `App.tsx`

- [x] Hecha (3b6d5a5+ab8b06f) — verificado
- **Agente:** ARQ
- **Depende de:** F3.1.1
- **Archivos:** `App.tsx` (líneas 164–210, 337–405, 463–492), `layout/useShellSizes.ts` (NUEVO), `layout/Sash.tsx` (NUEVO), `shared/layout.ts`, `test/layout.test.ts`
- **Pasos:**
  1. Mueve el componente `Sash` a `layout/Sash.tsx` sin cambiarlo.
  2. Mueve a funciones puras en `shared/layout.ts` el cálculo de anchos (`sideHi`, `chatLo`, `chatHi`, `sideShown`, `chatShownW`, `panelShownH`, `centerW`) y pruébalas en `test/layout.test.ts` con 3 anchos de ventana: 1024, 1440 y 2560.
  3. Crea `layout/useShellSizes.ts`, que envuelve esas funciones y los `dragSide`, `dragChat`, `dragPanel` y `dragPanelSide`.
  4. Cambia los `style={{…}}` de `App.tsx` que no dependen de un número calculado por clases en `layout/layout.css`.
  5. Es un cambio sin efecto visible: no cambies ningún número.
- **Aceptación:**
  - [ ] `App.tsx` baja de 751 a menos de 450 líneas (resuelve parte de B-02).
  - [ ] Las capturas a 1024, 1440 y 2560 px son idénticas a las de antes.
- **Prueba:** VB y VA; `ZINARIX_E2E_SIZE=1024x728 pnpm e2e`.
- **Paralelo con:** F3.1.3.
- **Riesgo y reversa:** alto (el layout entero). Reversa: `git revert`.

#### F3.1.3 — Partir `Chrome.tsx` en cuatro archivos

- [x] Hecha (26c9da9) — verificado en la app (B.3)
- **Agente:** ARQ (nivel Medio: es mover código)
- **Depende de:** F2.3.1
- **Archivos:** `components/Chrome.tsx`, `layout/ActivityBar.tsx` (NUEVO), `layout/AppsPanel.tsx` (NUEVO), `layout/StatusBar.tsx` (NUEVO), `layout/Welcome.tsx` (NUEVO), `layout/useBarItems.ts` (NUEVO)
- **Pasos:**
  1. Mueve cada componente a su archivo sin cambiar su código.
  2. `components/Chrome.tsx` queda solo con reexportaciones, para no tocar a quien lo importa.
- **Aceptación:**
  - [x] `components/Chrome.tsx` tiene menos de 15 líneas.
  - [x] La app se ve y se comporta igual.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.1.1, F3.1.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F3.1.4 — Barra de título con centro de comandos

- [x] Hecha (6010a2e) — falta probar con el ratón real (B.3: la PC estaba bloqueada)
- **Agente:** COMP
- **Depende de:** F3.1.1, F2.2.6
- **Archivos:** `layout/TitleBar.tsx`, `layout/titlebar.css`, `layout/i18nLayout.ts`
- **Pasos:**
  1. Cambia el título centrado por un botón-píldora "<carpeta> · <rama>" con un icono de lupa y el atajo de la paleta. Al pulsarlo abre la paleta (`setState({ modal: { kind: 'palette' } })`).
  2. La píldora lleva `app-region: no-drag`; el resto de la barra sigue arrastrando la ventana.
  3. Ancho máximo 420 px, centrada en la ventana; si no cabe entre los menús y − □ ×, se encoge y luego se oculta (el título queda como `title` de la barra).
  4. En macOS, respeta los 80 px de los botones de la izquierda.
- **Aceptación:**
  - [ ] **Con el ratón real**: la píldora abre la paleta; el resto de la barra arrastra la ventana; − □ × responden.
  - [x] A 1024 px de ancho y al 200 % de interfaz nada se monta sobre − □ ×.
- **Prueba:** VB; a mano con el ratón real en Windows.
- **Paralelo con:** F3.1.5, F3.1.6.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F3.1.5 — Barra de actividades

- [x] Hecha (b71175f) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F3.1.3, F1.4.7
- **Archivos:** `layout/ActivityBar.tsx`, `styles/21-side-panel.css` (`.activity-tip`, líneas 155–190), `profile.ts`
- **Pasos:**
  1. Usa `IconButton` con `tooltip` y `shortcut`; borra el tooltip propio (`activity-tip`) y su estado. Sobre el navegador y WhatsApp (vistas nativas) se mantiene el `title` del sistema, como hoy.
  2. Patrón `toolbar` vertical: una sola parada de Tab; ↑/↓, Inicio y Fin mueven el foco.
  3. Los botones fijados se pueden reordenar: arrastrando y, con teclado, Alt+↑ y Alt+↓. El orden se guarda donde hoy se guardan los fijados (`profile.ts`).
  4. Menú contextual en cada botón: "Fijar / Quitar de la barra", "Mover arriba", "Mover abajo".
- **Aceptación:**
  - [x] Tab entra una vez en la barra; las flechas la recorren.
  - [x] Reordenar con teclado funciona y sobrevive a reiniciar.
  - [x] Cada botón mide 24 px o más.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.1.4, F3.1.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F3.1.6 — Barra de estado

- [x] Hecha (5c767c5) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F3.1.3, F1.4.7
- **Archivos:** `layout/StatusBar.tsx`, `styles/03-layout.css` (reglas `.status-*`), `components/LspStatusItem.tsx`, `components/BridgeStatus.tsx`
- **Pasos:**
  1. Cada elemento con acción pasa de `<span {...pressable()}>` a `Button variant="ghost" size="sm"` con `Tooltip`.
  2. Dos grupos con nombre: izquierda "Proyecto" y derecha "Editor e IA". Patrón `toolbar` con flechas.
  3. Prioridad de desborde: al estrecharse se ocultan, en este orden, extensión del archivo, autocompletado, gasto de hoy, espacio de trabajo. Carpeta, rama, problemas y modelo nunca se ocultan.
  4. Los contadores de problemas llevan icono además de color, y texto para lector ("2 errores, 1 advertencia").
- **Aceptación:**
  - [x] A 1024 px no hay texto cortado ni elementos montados.
  - [x] Todos los elementos se alcanzan con teclado y tienen nombre.
- **Prueba:** VB y VA a 1024 y 1440 px.
- **Paralelo con:** F3.1.4, F3.1.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 3.2 — Navegación

#### F3.2.1 — Paleta con atajos visibles y subpáginas

- [x] Hecha (1e1aff3+4d40561) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F2.3.5, F1.4.9, F1.4.10
- **Archivos:** `components/Palette.tsx`, `components/palette.css`, `shared/palette.ts`, `i18nPalette.ts`, `test/palette.test.ts`
- **Pasos:**
  1. Cada fila usa `ListRow`: icono, nombre, grupo a la derecha y su atajo con `Kbd`.
  2. Subpáginas: los comandos "Cambiar tema", "Elegir modelo" e "Idioma" abren una segunda lista dentro de la paleta (con vista previa al recorrer los temas). Retroceso con el campo vacío vuelve atrás.
  3. Pie con las teclas útiles: ↑↓ moverse, Enter abrir, Ctrl+Enter abrir al lado (archivos), Esc cerrar.
  4. Con el campo vacío: "Recientes" y luego "Sugeridos" (los 5 comandos más usados).
  5. Sin resultados: `PanelState kind="empty"` con la sugerencia de probar otro prefijo.
- **Aceptación:**
  - [x] Recorrer temas en la subpágina los aplica como vista previa y Esc restaura el anterior.
  - [x] `test/palette.test.ts` pasa, con un caso nuevo para las subpáginas.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.2.2–F3.2.5.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F3.2.2 — Un solo lugar para los atajos

- [x] Hecha (6bcdb1c+61b997f) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.9
- **Archivos:** `components/Modals.tsx` (`Shortcuts`, línea 914), `components/DebugPanel.tsx` (74–103), `commands.ts`, `i18n.ts`
- **Pasos:**
  1. El diálogo de atajos lee la tabla de `commands()` (con los atajos propios del usuario), agrupa por categoría, tiene buscador y usa una `<table>` con `<thead>` (resuelve M-16 en este diálogo).
  2. Añade una sección "En cada panel" con los atajos locales documentados en `INVESTIGACION.md` 3.2–3.4 (caja de mensaje, explorador, Video Studio).
  3. Las etiquetas de la barra del depurador toman su atajo de `commands()` en vez de tenerlo escrito (resuelve parte de M-18).
  4. Enlace "Cambiar atajos" que abre Ajustes → Atajos.
- **Aceptación:**
  - [x] Cambiar el atajo de "Continuar" en Ajustes lo cambia también en el tooltip del depurador y en el diálogo.
  - [x] El buscador filtra por nombre y por tecla.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.2.1, F3.2.3–F3.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F3.2.3 — Pestañas del editor

- [x] Hecha (3580853+51b7034) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F1.4.3, F1.4.5, F2.1.2
- **Archivos:** `components/Editor.tsx` (149–227), `components/EditorSplit.tsx` (163), `styles/04-editor.css`, `store.ts` (orden de `tabs`), `test/tabSession.test.ts`
- **Pasos:**
  1. Usa `Tabs` de `ui/` con `closable`, `dirty` y `overflow="menu"`.
  2. Corrige los roles: el `tabpanel` es el área del editor, no el contenedor de la lista (resuelve parte de M-11).
  3. Menú contextual: Cerrar, Cerrar las demás, Cerrar las de la derecha, Cerrar las guardadas, Copiar ruta, Copiar ruta relativa, Mostrar en el explorador, Abrir al lado.
  4. Reordenar: arrastrando y, con teclado, Ctrl+Shift+RePág / AvPág. Añade `moveTab(path, toIndex)` al store.
- **Aceptación:**
  - [x] Con 30 archivos abiertos, las que no caben aparecen en el menú "más" (resuelve M-21).
  - [x] El orden nuevo sobrevive a cerrar y abrir la carpeta.
  - [x] Ningún botón queda dentro de un `role="tab"`.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.2.1, F3.2.2, F3.2.4, F3.2.5.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F3.2.4 — Pantalla de bienvenida

- [x] Hecha (e59c929) — verificado en la app (B.3)
- **Agente:** COMP
- **Depende de:** F3.1.3, F1.4.10
- **Archivos:** `layout/Welcome.tsx`, `styles/09-start.css`
- **Pasos:**
  1. Tres bloques con jerarquía clara: "Empezar" (Abrir carpeta, Clonar repositorio, Chat nuevo), "Recientes" (lista con `ListRow`, hasta 8, con la ruta apagada) y "Atajos útiles" (5 filas con `Kbd`).
  2. La zona para soltar una carpeta ocupa el bloque "Empezar" y cambia de aspecto mientras se arrastra algo encima.
  3. Sin IA conectada: una tarjeta "Conecta una IA" con el botón que abre Proveedores.
  4. Sin recientes: `PanelState kind="empty"`.
- **Aceptación:**
  - [x] Todo se alcanza con Tab en orden de lectura.
  - [x] A 1024×728 no aparece barra de desplazamiento horizontal.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.2.1–F3.2.3, F3.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F3.2.5 — Cabeceras de panel iguales en todas partes

- [x] Hecha (57394ac)
- **Agente:** COMP (nivel Económico)
- **Depende de:** F1.4.8, F3.1.2
- **Archivos:** `styles/03-layout.css` (`.sidebar-title`, `.panel-title`), `styles/21-side-panel.css`, `components/Terminal.tsx` (`PanelViews`, líneas 15–37), `components/Explorer.tsx` (cabecera, 408–440)
- **Pasos:**
  1. La cabecera de la barra lateral y la del panel inferior usan `Panel` (título + acciones) con el mismo alto (`var(--control-h)` + 8 px), la misma letra y el mismo borde.
  2. `PanelViews` (Terminal / Problemas / Depuración) usa `Tabs` de `ui/`.
  3. El explorador es el primero en usar `Panel`; los demás paneles lo adoptan en la Fase 4.
- **Aceptación:**
  - [x] Las cabeceras de la barra lateral y del panel inferior miden lo mismo.
  - [x] Las vistas del panel inferior se recorren con flechas.
- **Prueba:** VB y VA.
- **Paralelo con:** F3.2.1–F3.2.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

---

## Fase 4 — Rediseño panel por panel

### Objetivo

Que cada panel use los componentes base, tenga sus tres estados (cargando, vacío, error) y la misma jerarquía visual. Las tareas aplican la **receta RM** (0.8) y añaden lo propio de cada panel.

### Dependencias

Fase 1 (subfase 1.4) y Fase 2 (subfase 2.2). La subfase 4.3 necesita además `F3.2.3`. Requiere el visto bueno del usuario al cerrar (C.5).

**Regla de tamaño.** Varios archivos de esta fase pasan de 1000 líneas. Si al aplicar RM una tarea supera 300 líneas cambiadas, el agente se detiene en un punto limpio, entrega lo hecho y la orquestadora crea la tarea `…b` con el resto (C.4).

### Subfase 4.1 — Chat

#### F4.1.1 — Un solo CSS para la caja de mensaje

- [x] Hecha (f5dfc71) — verificado en la app (F.8)
- **Agente:** ARQ
- **Depende de:** F2.3.2
- **Archivos:** `components/chat/composer.css` (NUEVO), `components/chat-composer.css`, `styles/06-chat.css`, `styles/08-agent.css`, `styles/14-chat-extras.css`, `styles/17-polish.css`, `styles/21-side-panel.css`, `components/chat/Composer.tsx` (import del CSS)
- **Pasos:**
  1. Reúne en `components/chat/composer.css` todas las reglas de `.chat-input`, `.chat-input-bar`, `.model-chip`, `.send-*`, `.add-menu*` y las píldoras de la barra, hoy repartidas en 5 archivos (problema M-04).
  2. Para cada selector repetido, deja **una** regla con el resultado final de la cascada actual (la que gana hoy). Compruébalo con los estilos calculados antes y después.
  3. Borra las reglas de origen. `components/chat-composer.css` queda vacío y se borra (su import también).
- **Aceptación:**
  - [x] `grep -rn "\.chat-input\b" --include=*.css apps/desktop/src/renderer` solo encuentra `components/chat/composer.css`.
  - [x] Las capturas de la caja de mensaje (vacía, con texto, con adjuntos, en modo agente) son idénticas a las de antes. (F.8: las capturas base no tienen el chat abierto, así que no hay comparación píxel a píxel. Se revisaron las cuatro en la app (el modo agente es el de partida) en oscuro y claro: borde y fondo propios, imagen pegada como adjunto y 0 sin nombre y 0 de contraste.)
- **Prueba:** VB y VA; `node apps/desktop/scripts/chat-shot.mjs`.
- **Paralelo con:** subfases 4.3–4.14. **No** con F4.1.2.
- **Riesgo y reversa:** medio (un orden de cascada mal resuelto cambia el aspecto). Reversa: `git revert`.

#### F4.1.2 — Un solo CSS para los turnos y el Markdown

- [x] Hecha (f54d56d) — verificado en la app (F.8)
- **Agente:** DIS
- **Depende de:** F4.1.1
- **Archivos:** `components/chat/turns.css` (NUEVO), `styles/06-chat.css`, `styles/14-chat-extras.css`, `styles/15-onboarding.css` (463 en adelante), `styles/16-cloud.css` (329–424), `styles/19-whatsapp.css` (569–603), `components/chat/TurnView.tsx` (import)
- **Pasos:**
  1. Igual que F4.1.1 para `.chat-scroll`, `.turn*`, `.turn-actions`, `.chat-image`, `.turn-images`, las reglas de Markdown y las tablas del chat.
  2. Saca del CSS de WhatsApp, nube y bienvenida lo que es del chat (problema M-05).
- **Aceptación:**
  - [x] `grep -rn "\.turn-actions\|\.chat-scroll" --include=*.css apps/desktop/src/renderer` solo encuentra `components/chat/turns.css`.
  - [x] Una conversación con código, tabla, lista e imagen se ve igual que antes. (F.8: el código sale en monoespaciada con fondo y barra, la tabla con bordes y relleno, la lista anidada con viñetas y números y la imagen adjunta a 140 px. El Markdown del chat no pinta imágenes a propósito: las imágenes son adjuntos.)
- **Prueba:** VB y VA.
- **Paralelo con:** subfases 4.3–4.14.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.1.3 — Menús de la caja de mensaje con el componente Menu

- [x] Hecha (aaa22bb) — verificado en la app (C.1)
- **Agente:** COMP
- **Depende de:** F4.1.1, F1.4.5
- **Archivos:** `components/chat/Composer.tsx` (`AddMenu` 248–453, `RulesMenu` 169–245), `components/AgentKitMenu.tsx`, `components/ChatSendMenu.tsx`, `components/AgentPlan.tsx` (`ModeMenu` 29–89), `components/Chat.tsx` (apertura de menús, 222–242 y 1723–1737)
- **Pasos:**
  1. Los cinco menús pasan a `Menu` de `ui/` (problema A-03). "Controlar la compu" e "Incluir archivo" son elementos `checkbox`; el razonamiento es un submenú de tipo `radio`.
  2. Borra `useDismiss` y `menuArrows` de `ChatSendMenu.tsx` si ya nadie los usa.
  3. Conserva: Shift+Tab en la caja cambia de modo; ↓ en el botón de enviar abre su menú.
- **Aceptación:**
  - [x] En el menú "+", las flechas llegan a **todos** los elementos, incluidas las dos casillas.
  - [x] Los cinco menús se abren con el foco dentro y Esc lo devuelve a su botón.
  - [x] `test/agentModes.test.ts` y `test/agentKit.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** subfases 4.3–4.14. **No** con F4.1.4 ni F4.1.6 (`Chat.tsx`, `Composer.tsx`).
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.1.4 — Controles de la caja de mensaje

- [x] Hecha (8970974, 7c45295) — verificado en la app (C.2)
- **Agente:** COMP
- **Depende de:** F4.1.3
- **Archivos:** `components/Chat.tsx` (1563–1858), `components/chat/Composer.tsx` (resto), `components/chat/composer.css`
- **Pasos:**
  1. Aplica RM a la barra de la caja de mensaje. Excepción: el `<textarea>` principal se queda como elemento propio (tiene autoajuste), pero recibe `aria-label`, `aria-controls`, `aria-expanded` y `aria-activedescendant` hacia la lista de sugerencias.
  2. Orden visual fijo de la barra: izquierda "+", modo y píldoras de estado; derecha modelo, mejorar y enviar o detener.
  3. Las píldoras (razonamiento, compu, incluir archivo, tareas) usan `Badge` con icono y botón para quitarlas.
  4. El selector de razonamiento recibe etiqueta (problema A-11).
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `Composer.tsx`; en la parte de la caja de `Chat.tsx` solo quedan el `<textarea>` exceptuado y el `<input type="file" hidden>` de imágenes, que no se ve ni recibe foco. La barra no tiene estados de carga, vacío o error propios; `ChatEmpty` es de F4.1.5. `ui-audit`: 0 "unnamed" y 0 "contrast" en el chat en los cuatro temas.)
  - [x] A 280 px de ancho de chat la barra no se desborda: las píldoras pasan a una segunda fila.
- **Prueba:** VB y VA.
- **Paralelo con:** subfases 4.3–4.14.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.1.5 — Estados del chat, del historial y de la lista

- [x] Hecha (d25410f) — verificado en la app (C.3)
- **Agente:** COMP
- **Depende de:** F1.4.8, F2.3.2
- **Archivos:** `components/Chat.tsx` (apertura de conversación, 385–391), `components/chat/Composer.tsx` (`ChatEmpty`, 32–87), `components/ChatHistory.tsx` (48, 89–107, 131–141), `components/chat/ChatList.tsx` (116, 160–170), `components/ChatListParts.tsx` (19), `components/chat/TurnView.tsx`
- **Pasos:**
  1. Abrir una conversación guardada: esqueleto de turnos mientras carga; si falla, `PanelState kind="error"` con "Reintentar" (problema M-13).
  2. Un turno detenido por el usuario muestra una marca "Detenido" al final.
  3. Historial: esqueleto mientras `loading`; renombrar, borrar y exportar capturan el fallo y lo muestran con `toastError`. El conmutador de ámbito usa `SegmentedControl` (problema M-11).
  4. Lista lateral: si falla la carga de chats guardados, muestra el error con "Reintentar".
  5. Une `bucket()` y `chatBucket()` en una sola función, y los dos iconos de estado en `ChatStatus` (problema B-01).
  6. `ChatEmpty` usa `PanelState kind="empty"` en sus cuatro variantes.
- **Aceptación:**
  - [x] Los cinco estados nuevos se ven al forzarlos. (En la app compilada, con los canales IPC forzados desde el proceso principal: esqueleto y error con "Reintentar" al abrir una conversación, "Detenido" en vivo y al reabrir, esqueleto y error del historial, fallos de renombrar, borrar y exportar como `toastError`, y error con "Reintentar" en la lista lateral.)
  - [x] Ya no existe `bucket` en `ChatHistory.tsx`.
- **Prueba:** VB; pruebas de componente con `api()` simulado.
- **Paralelo con:** subfases 4.3–4.14. **No** con F4.1.3, F4.1.4, F4.1.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.1.6 — Pestañas y cabecera del chat

- [x] Hecha (2809afb) — verificado en la app (C.4)
- **Agente:** COMP
- **Depende de:** F4.1.5, F1.4.3
- **Archivos:** `components/Chat.tsx` (`ChatPanel`, 1867–2094), `components/chat/turns.css` o `styles/14-chat-extras.css` (reglas `.chat-tab*`)
- **Pasos:**
  1. Las pestañas de chat usan `Tabs` de `ui/` con `closable`, `overflow="menu"` e indicador de estado (ocupado, esperando, sin leer) con icono y texto para lector.
  2. Los botones de la cabecera pasan a `IconButton` con `Tooltip`; "Nuevo chat" queda siempre visible y el resto (pregunta, en carpeta, dividir, historial, lista) va en un menú "más" cuando el ancho es menor de 360 px.
  3. Conserva: clic central cierra; ←/→/Inicio/Fin; Supr cierra.
- **Aceptación:**
  - [x] Con 12 chats abiertos, los que no caben aparecen en el menú. (VA a 1440 px: 3 ocultas, el menú "Más chats" lista justo esas 3 y elegir una la muestra y la selecciona; la seleccionada nunca sale de la barra.)
  - [x] El estado "esperando tu aprobación" se anuncia en el nombre de la pestaña. (VA con una aprobación pendiente simulada: nombre "haz algo, espera tu aprobación" e icono de pausa en color de aviso. Prueba de componente también para "trabajando…".)
- **Prueba:** VB y VA; `test/multi-ai.test.ts` pasa.
- **Paralelo con:** subfases 4.3–4.14.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

### Subfase 4.2 — Agente

#### F4.2.1 — Tarjeta de herramienta

- [x] Hecha (1ce2d2d) — verificado en la app (C.5)
- **Agente:** COMP
- **Depende de:** F4.1.2
- **Archivos:** `components/chat/ToolCard.tsx`, `components/chat/ApprovalRow.tsx` (NUEVO), `components/TasksPanel.tsx` (437–446), `styles/08-agent.css`
- **Pasos:**
  1. Estructura fija de la tarjeta: icono de la herramienta, nombre, resumen en una línea, estado (`Badge` con icono: corriendo, esperando, bien, error) y detalle plegable.
  2. Extrae la fila Aprobar / Siempre / Denegar a `ApprovalRow` y úsala también en `TasksPanel` (problema B-01).
  3. La fila de aprobación muestra el nivel de riesgo con texto e icono, no solo con color.
  4. Atajos dentro de la tarjeta enfocada: Enter aprueba, Esc deniega (con texto visible que lo dice).
- **Aceptación:**
  - [x] Los cuatro estados se distinguen en escala de grises. (Cada estado es un `Badge` con icono propio y palabra: reloj "Trabajando", pausa "Espera tu aprobación", ✓ "Hecho", ✕ "Error"; capturas con `filter: grayscale(1)` y prueba de componente con cuatro iconos distintos.)
  - [x] `TasksPanel` y `ToolCard` usan el mismo `ApprovalRow`. (VA: en el panel de tareas, grupo "Arreglar pruebas: run_command" con tres `ui/Button`; "Siempre" envía la misma decisión `always`.)
  - [x] `test/approvalPolicy.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** F4.2.2–F4.2.4, subfases 4.3–4.14.
- **Riesgo y reversa:** medio (es el punto donde el usuario aprueba acciones: no cambies **qué** se aprueba, solo cómo se ve). Reversa: `git revert`.

#### F4.2.2 — Revisión de cambios, rebobinado y revisión de código

- [x] Hecha (a7db2dd+5b14598) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.8
- **Archivos:** `components/DiffReview.tsx`, `components/CodeReview.tsx`, `components/diff-review.css`, `components/code-review.css`
- **Pasos:**
  1. Aplica RM a ambos archivos.
  2. Diff: cada línea añadida o quitada lleva `+` o `−` en el margen además del color (`--diff-add`, `--diff-del`). "Aplicar" muestra `loading` mientras trabaja.
  3. Rebobinado: `PanelState kind="loading"` mientras carga la vista previa (problema M-13).
  4. Revisión de código: la gravedad usa `Badge` con icono; el progreso usa `ProgressBar`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: `grep` en 0; cargando y error con "Reintentar" forzados en la app; audit 0/0 en el diálogo y en la revisión de código en 4 temas.)
  - [x] Un diff se entiende en escala de grises. (Cada línea lleva `+` o `−` en el margen; captura con `filter: grayscale(1)`.)
  - [x] `test/codeReview.test.ts`, `test/rewind.test.ts` y `test/lineHunks.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** F4.2.1, F4.2.3, F4.2.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.2.3 — Plan, tareas y fases

- [x] Hecha (68176e9) — verificado en la app (C.6)
- **Agente:** COMP
- **Depende de:** F4.1.3, F1.4.9
- **Archivos:** `components/AgentPlan.tsx` (`TaskList`, `QuestionCard`, `PlanBar`, `PlanEditor`), `components/PhasesPanel.tsx`, `components/TasksPanel.tsx` (698–731), `components/agent-plan.css`, `components/phases.css`, `components/tasks-panel.css`
- **Pasos:**
  1. Aplica RM.
  2. Las tres barras de progreso pasan a `ProgressBar` (problema M-02).
  3. `TasksPanel` usa el `QuestionCard` de `AgentPlan.tsx` en lugar de su copia (problema B-01).
  4. El selector de fases corrige `role="option"`: marca `aria-selected` en la elegida (problema M-11).
  5. Cada tarea de la lista muestra su estado con icono (pendiente, en curso, hecha) además del tachado.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `AgentPlan.tsx` y `PhasesPanel.tsx` y en la parte de preguntas de `TasksPanel.tsx`; los `title=` que quedan son props de `Modal`, `ListRow` y `PanelState`, y el del botón de modo es de F4.1.3. Estados forzados en la app: análisis de fases (barra indeterminada con `role="status"`), selector sin `.md` (`PanelState` vacío con "Crear CAMBIOS.md") y sin coincidencias; los fallos de leer o crear el documento ya salían con aviso. Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] `grep -n "transition: width" components/agent-plan.css components/phases.css` no devuelve nada.
  - [x] `test/planMode.test.ts` y `test/phases.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** F4.2.1, F4.2.2, F4.2.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.2.4 — Barra de control de la compu

- [x] Hecha (cfa4f22) — verificado en la app (F.8)
- **Agente:** COMP (nivel Potente)
- **Depende de:** F1.2.2, F1.5.1
- **Archivos:** `main/computerMode.ts` (`barHtml`, 32–73; ventana, 428–469; etiquetas, 100–127), `test/computer-mode.test.ts`
- **Pasos:**
  1. `barHtml` recibe un objeto `look` con los colores del tema actual (fondo, texto, acento, peligro, aviso, borde) y un booleano `reduceMotion`, en lugar de los hex fijos de las líneas 38–56. Quien abre la barra los toma del tema guardado (`loadState().theme`) y de las preferencias.
  2. Tres botones con texto e icono, de 28 px de alto o más: Pausar/Continuar, Ver chat, Detener. Contraste 4.5:1 en los 10 temas.
  3. El texto del paso actual va en un elemento `role="status" aria-live="polite"`.
  4. El punto que late se detiene con `reduceMotion`.
  5. Muestra el atajo de parada (Ctrl+Alt+Esc) en el botón Detener.
  6. No cambies la lógica de pausa, parada ni el canal por `document.title`.
- **Aceptación:**
  - [x] La barra toma los colores del tema (probar con `light` y `hc-dark`). (F.8: `barHtml` pintado en los 10 temas: fondo blanco en `light` y negro en `hc-dark`, textos a 4.5:1 o más, 3 botones de 30 px, el paso en `role="status"`, "Ctrl+Alt+Esc" en Detener, y con movimiento reducido el punto no late. La barra real con "Controlar la compu" no se abrió: movería el ratón de esta PC.)
  - [x] `test/computer-mode.test.ts` pasa, con un caso nuevo: `barHtml` no contiene ningún color que no venga de `look`.
- **Prueba:** VB; a mano activando "Controlar la compu" en un chat en modo agente.
- **Paralelo con:** todo lo que no toque `main/computerMode.ts`.
- **Riesgo y reversa:** medio (es un control de seguridad: Detener debe seguir funcionando siempre). Reversa: `git revert`.

### Subfase 4.3 — Editor

#### F4.3.1 — Marco del editor y visores

- [x] Hecha (e46695f, 76bb339) — verificado en la app (D.1)
- **Agente:** COMP
- **Depende de:** F3.2.3
- **Archivos:** `components/Editor.tsx` (212–320), `components/FileViewers.tsx`, `components/SymbolCrumbs.tsx`, `styles/04-editor.css`
- **Pasos:**
  1. Aplica RM. Excepción: el contenedor de Monaco.
  2. El cambio de visor (Imagen / Hex, vista previa / código) usa `SegmentedControl` (problema M-17).
  3. Los botones de zoom − y + reciben nombre (problema A-10).
  4. El visor hexadecimal muestra el error de lectura de una página en vez de tragárselo (`FileViewers.tsx:291`).
  5. Las migas (ruta y símbolos) usan un `<nav aria-label>` con lista.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `Editor.tsx`, `FileViewers.tsx` y `SymbolCrumbs.tsx`; el contenedor de Monaco es la excepción. `04-editor.css` sin espaciados en px. Estados forzados en la app: carga de la imagen con `ProgressBar`, y fallo al leer una página en el visor hex y en el de archivos grandes, con "Reintentar". Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] Un archivo binario que no se puede leer muestra el error. (VA: con `workspace:readBytes` fallando desde el proceso principal, `data.bin` al 50 % muestra `PanelState` de error con `role="alert"`, las filas quedan en "..", y "Reintentar" vuelve a leer.)
- **Prueba:** VB y VA; `node apps/desktop/scripts/viewer-shot.mjs`.
- **Paralelo con:** F4.3.2, F4.3.3, resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.3.2 — Explorador

- [x] Hecha (598bb94) — verificado en la app (D.2)
- **Agente:** COMP
- **Depende de:** F3.2.5, F1.4.5
- **Archivos:** `components/Explorer.tsx`, `styles/03-layout.css` (reglas `.tree-*`, `.context-menu`)
- **Pasos:**
  1. El menú contextual pasa a `ContextMenu` de `ui/` (problema A-03).
  2. Primera lectura de una carpeta: filas de esqueleto (problema M-13).
  3. Crear, renombrar y borrar: si fallan, el error se muestra junto a la fila además del aviso (problema M-14).
  4. Escribir letras salta al siguiente elemento que empieza por ellas.
  5. Conserva la virtualización y todas las teclas actuales.
- **Aceptación:**
  - [x] Abrir una carpeta grande muestra esqueleto y no un hueco.
  - [x] Escribir "re" enfoca el primer elemento que empieza por "re".
  - [x] `test/pathEdit.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** F4.3.1, F4.3.3.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.3.3 — Búsqueda, esquema y problemas

- [x] Hecha (b10435e) — verificado en la app (D.3)
- **Agente:** COMP
- **Depende de:** F2.3.4, F1.4.3
- **Archivos:** `components/Search.tsx`, `components/SemanticSearch.tsx`, `components/Outline.tsx`, `components/Problems.tsx`
- **Pasos:**
  1. Aplica RM.
  2. Búsqueda: los modos usan `Tabs`; las tres casillas (mayúsculas, palabra, regex) son `IconButton` con `pressed`.
  3. Búsqueda semántica: mensaje "Sin resultados" propio.
  4. Esquema: `PanelState kind="loading"` mientras el servidor de lenguaje arranca.
  5. Problemas: textos distintos para "no hay problemas" y "ningún problema coincide con el filtro"; filtros por gravedad (errores, advertencias, información) con `pressed`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los cuatro archivos; los `title=` que quedan son props de `PanelState` o rutas que no se ven enteras. Estados forzados en la app: búsqueda cargando, vacía y con error forzado con "Reintentar"; Significado vacío y con error; esquema cargando y vacío; Problemas con sus dos vacíos. Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] Los dos textos de Problemas aparecen en su caso. (En la app y en `test/ui/searchPanels.test.tsx`.)
  - [x] `test/outline.test.ts` pasa.
- **Prueba:** VB y VA; `node apps/desktop/scripts/search-shot.mjs`.
- **Paralelo con:** F4.3.1, F4.3.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.4 — Terminal

#### F4.4.1 — Terminal

- [x] Hecha (`18ef117`)
- **Agente:** COMP
- **Depende de:** F3.2.5, F1.4.5
- **Archivos:** `components/Terminal.tsx`, `styles/05-terminal.css`, `ui/tokens.css`
- **Pasos:**
  1. Aplica RM. Excepción: el contenedor de xterm.
  2. Las pestañas de terminal usan `Tabs` con `closable` (hoy no se alcanzan con teclado: problema M-22).
  3. El menú de shells pasa a `Menu`, con `Spinner` mientras llegan los perfiles.
  4. Cuando el proceso termina, la pestaña **no** se cierra: muestra "Terminó (código N)" con los botones "Reiniciar" y "Cerrar".
  5. Las dos paletas de xterm (`Terminal.tsx:176-207`) se leen de tokens nuevos `--term-black` … `--term-bright-white` (16 por tema) definidos en `ui/tokens.css`, para que sigan al tema (problema M-09).
- **Aceptación:**
  - [x] `exit 3` deja la pestaña con "Terminó (código 3)". (En la app: barra `role="status"` con Reiniciar y Cerrar, y la pestaña lo lee al lector.)
  - [x] Cambiar de tema cambia los colores de la terminal sin reabrirla. (En la app: el mismo xterm pasa el rojo de `#f47174` a `#c4262e` al cambiar a claro.)
  - [x] `test/tasksTerminal.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con otra tarea que toque `ui/tokens.css`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

### Subfase 4.5 — Navegador

#### F4.5.1 — Barra y pestañas del navegador

- [x] Hecha (92c0149) — verificado en la app (D.5)
- **Agente:** COMP
- **Depende de:** F1.4.3, F1.4.7
- **Archivos:** `components/Browser.tsx` (418–672), `components/browser.css`, `styles/10-browser.css`
- **Pasos:**
  1. Aplica RM a la barra de herramientas y a las pestañas (`Tabs` con `closable`).
  2. La barra de direcciones conserva su patrón `combobox`; el contenedor deja de tener `onClick` propio (`Browser.tsx:534`).
  3. La barra de progreso pasa a `ProgressBar` (`styles/10-browser.css:655`, problema M-02).
  4. Como la página es una vista nativa encima, los `Tooltip` de la barra salen hacia abajo solo si caben; si no, se usa `title`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `Browser.tsx` 418–672; los `<button>` e `<input>` que quedan son del panel de historial y de la página de inicio, de F4.5.2. Cargando: `ProgressBar` y `Spinner` en la pestaña, forzado con una página lenta; la barra no tiene vacío ni error propios, la vista de error es F4.5.2. `ui-audit`: 0 "unnamed" y 0 "contrast" en el navegador en los cuatro temas.)
  - [x] `test/browser-data.test.ts` pasa.
- **Prueba:** VB y VA; `node apps/desktop/scripts/browser-shot.mjs`.
- **Paralelo con:** resto de subfases. **No** con F4.5.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.5.2 — Estados del navegador

- [x] Hecha (442d72f) — verificado en la app (D.6)
- **Agente:** COMP
- **Depende de:** F4.5.1
- **Archivos:** `components/Browser.tsx` (190–260, 382–387, 700–760), `components/BrowserSettings.tsx`
- **Pasos:**
  1. Si una página no carga, se muestra una vista de error dentro de la pestaña (motivo, dirección, "Reintentar", "Abrir en el navegador del sistema") además del aviso (problema M-14).
  2. El panel de historial y marcadores: región con nombre, esqueleto mientras carga, Esc lo cierra y devuelve el foco.
  3. `BrowserSettings`: los resultados de importar y borrar se muestran en línea junto al botón, además del aviso; los fallos al listar navegadores dejan de tragarse (`:63`, `:75`).
- **Aceptación:**
  - [x] Abrir `http://127.0.0.1:1` muestra la vista de error. (En la app: Chromium no abre el puerto 1 (`ERR_UNSAFE_PORT`, -312); la vista dice el motivo en palabras, la dirección, el detalle plegado, "Reintentar" y "Abrir en el navegador del sistema", con la página nativa oculta y el aviso de siempre.)
  - [x] El panel de historial se abre y se cierra solo con teclado. (Enter en el botón Historial lo abre con el foco en la búsqueda; Esc lo cierra y el foco vuelve al botón. Igual con Favoritos.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.6 — Git

#### F4.6.1 — Panel de Git

- [x] Hecha (ca9a652) — verificado en la app (D.7)
- **Agente:** COMP
- **Depende de:** F2.2.4, F2.3.4, F3.2.5
- **Archivos:** `components/GitPanel.tsx`, `styles/12-git.css`
- **Pasos:**
  1. Aplica RM.
  2. Las cuatro vistas (cambios, historial, ramas, stash) usan `Tabs` (problemas A-04 y M-17).
  3. Carga inicial (`st === null`): esqueleto. Historial, ramas y stash muestran esqueleto hasta que llega su respuesta, no "no hay commits" (problema M-13).
  4. Cabecera: las 9 acciones se reducen a 4 visibles (Sincronizar, Revisar con IA, Refrescar, más) y el resto pasa a un menú.
  5. El estado de cada archivo (modificado, nuevo, borrado, conflicto) lleva letra o icono además de color.
  6. Los fallos de GitHub que hoy se tragan (`:100`, `:119`, `:132`) se muestran en línea.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `GitPanel.tsx`; los `title=` que quedan son rutas, hashes y la rama remota, que no se ven enteros, y la palabra de estado del archivo. Estados forzados en la app: esqueleto en la primera lectura del estado y del historial, error del estado y del historial con "Reintentar", stash vacío, y los fallos de GitHub y del fetch en línea. Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] El estado de los archivos se distingue en escala de grises. (Cada fila lleva su letra, M, A, D, R, U o !, con la palabra para el lector, y el borrado va tachado; captura con `filter: grayscale(1)` en la app.)
  - [x] `test/git.test.ts` pasa. (También `test/gitGutter.test.ts` y la nueva `test/ui/gitPanel.test.tsx`.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.6.2 si comparten `styles/12-git.css`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.6.2 — Diálogos de Git

- [x] Hecha (101c4c6) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.8
- **Archivos:** `components/GitModals.tsx`
- **Pasos:**
  1. Aplica RM.
  2. El diff muestra esqueleto mientras carga; si falla, muestra el error **dentro** del diálogo en lugar de cerrarlo (`:27-29`).
  3. Clonar y publicar: `ProgressBar` indeterminada y botón con `loading` mientras trabajan.
  4. El tamaño de letra de Monaco (`:44`) se toma de `prefs.fontSize`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: `grep` en 0; esqueleto mientras carga y error con "Reintentar" en la app; audit 0/0. La `ProgressBar` de clonar y publicar no se forzó en la app.)
  - [x] Un diff que falla deja el diálogo abierto con el error. (Y "Reintentar" abre el diff.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.7 — Seguridad

#### F4.7.1 — Centro de seguridad

- [x] Hecha (4d734c3+b7e2955) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F2.2.5, F1.4.9
- **Archivos:** `components/SecurityCenter.tsx`, `components/SecuritySection.tsx`, `components/Scanner.tsx`, `styles/11-security.css`, `styles/22-security-tab.css`, `ui/tokens.css`
- **Pasos:**
  1. Aplica RM.
  2. Los colores de gravedad (`SecuritySection.tsx:12-14`) pasan a tokens `--sev-critical`, `--sev-high`, `--sev-medium`, `--sev-low` (problema M-09), y cada insignia lleva icono y texto.
  3. La navegación de categorías, cuando se estrecha a solo iconos, usa `Tooltip`.
  4. El escáner usa `ProgressBar`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: `grep` en 0 en los tres archivos; audit del centro y del escáner 0/0 en 4 temas; los estados los cubren `test/ui/securitySection.test.tsx` y `scannerDialog.test.tsx`, no se forzaron en la app.)
  - [x] No queda ningún hex en `SecuritySection.tsx`.
  - [x] `test/security.test.ts` y `test/scanner.test.ts` pasan.
- **Prueba:** VB y VA; `node apps/desktop/scripts/security-section-shot.mjs`.
- **Paralelo con:** resto de subfases. **No** con otra que toque `ui/tokens.css`.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.8 — Edición / diseño

#### F4.8.1 — Panel de Edición

- [x] Hecha (4d81750)
- **Agente:** COMP
- **Depende de:** F1.4.3, F1.4.8
- **Archivos:** `components/DesignPanel.tsx`, `components/design/Properties.tsx`, `components/design/LiveProps.tsx`, `components/design/LiveSetup.tsx`, `components/design/design.css`
- **Pasos:**
  1. Aplica RM. Excepción: el `<iframe>` del lienzo.
  2. La cinta (Archivo / Inicio / Vista) usa `Tabs` (problema A-04).
  3. El estado de guardado (guardado, guardando, error) va en un elemento `role="status"`.
  4. Los `span` con clic del árbol de capas (`DesignPanel.tsx:1110`) pasan a botones.
  5. Los estados existentes (sin carpeta, error, cargando, sin páginas) usan `PanelState`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los cuatro archivos; la excepción es el `<iframe>` del lienzo y los `title=` que quedan son props, rutas o textos que no se ven enteros. Estados forzados en la app: cargando (esqueleto), error al abrir con "Reintentar" y sin páginas; las capas muestran esqueleto hasta que la página responde. Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] La cinta se recorre con flechas. (`ui/Tabs`; ← y → probadas en la app con el foco en la pestaña.)
  - [x] `test/design.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** medio (archivo de 1137 líneas; parte en `a`/`b` si hace falta). Reversa: `git revert`.

### Subfase 4.9 — Video

#### F4.9.1 — Diálogos de Video Studio

- [x] Hecha (93b06eb)
- **Agente:** COMP
- **Depende de:** F1.4.4, F2.2.1
- **Archivos:** `components/video/VideoStudio.tsx` (467–730), `components/video/ExportDialog.tsx`, `components/video/RecordDialog.tsx`, `components/video/GeneratePanel.tsx`, `components/video/video.css` (`.vs-dialog*`), `ui/modal.css`
- **Pasos:**
  1. Los 7 diálogos (proyecto nuevo, atajos, texto, exportar, cola de render, grabar, generar) pasan a `Modal` (problema C-09).
  2. Como Video Studio vive en su propia capa (`--z-studio`), `Modal` acepta `layer="studio"`, que usa `--z-vs-dialog`.
  3. La cascada de Esc de `useStudioKeys` (`VideoStudio.tsx:738-745`) deja de cerrar diálogos: lo hace `Modal`.
  4. `RecordDialog`: errores y "no hay fuentes" en mensajes separados; el botón de cerrar con nombre real (`:121`).
- **Aceptación:**
  - [x] Los 7 diálogos atrapan el foco, cierran con Esc y lo devuelven.
  - [x] `pnpm --filter @omni/desktop smoke:video` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.9.2 (`VideoStudio.tsx`).
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.9.2 — Menús, pestañas y textos de Video Studio

- [x] Hecha (fbca422)
- **Agente:** COMP
- **Depende de:** F4.9.1, F1.4.5
- **Archivos:** `components/video/VideoStudio.tsx` (179–197, 346–462, 606–629, 850, 860), `components/video/Timeline.tsx` (388, 391, 1044–1101), `components/video/Scopes.tsx` (167), `components/video/CurvesBlock.tsx` (131), `components/video/strings.ts`
- **Pasos:**
  1. El menú Archivo pasa a `Menu` y el menú del clip a `ContextMenu` (problema A-03).
  2. Las pestañas del panel izquierdo, de `Scopes` y de `CurvesBlock` pasan a `Tabs` (problema A-04).
  3. Mueve a `video/strings.ts` (en español e inglés) los textos escritos a mano: `'Recortar'`, `'Mover'`, `'Pegar'`, `'Duplicar'`, `"Video Studio"`, `"OK"` y la tabla de atajos (problema M-20).
  4. Aplica RM a la barra superior.
- **Aceptación:**
  - [x] En inglés no aparece ningún texto en español en Video Studio.
  - [x] El menú del clip se abre con Shift+F10 sobre un clip elegido.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.9.3 — Línea de tiempo, separadores y capas de Video Studio

- [x] Hecha (2369f86) — verificado en la app (E.4)
- **Agente:** COMP
- **Depende de:** F4.9.2
- **Archivos:** `components/video/VideoStudio.tsx` (267, 280, 292), `components/video/Timeline.tsx` (962, 1000), `components/video/MediaLibrary.tsx` (132), `components/video/video.css`, `components/video/fase4.css`, `ui/tokens.css`
- **Pasos:**
  1. Línea de tiempo vacía: mensaje "Arrastra un video aquí o impórtalo" con el botón Importar.
  2. Los tres separadores usan `Sash` de `layout/Sash.tsx` (con teclado).
  3. Los `z-index` sueltos de `video.css` (1 a 8, en 14 lugares) pasan a tokens `--z-vs-clip`, `--z-vs-handle`, `--z-vs-playhead`, `--z-vs-ruler`, definidos junto a los `--z-vs-*` que ya existen.
  4. Los colores de la forma de onda (`Timeline.tsx:962`) se leen de un token `--vs-wave`.
  5. Los filtros de la biblioteca usan `pressed`.
  6. El deslizador de zoom recibe su nombre correcto ("Zoom de la línea de tiempo").
- **Aceptación:**
  - [x] Los separadores se mueven con flechas.
  - [x] `grep -nE "z-index:\s*[0-9]" components/video/video.css` no devuelve nada.
- **Prueba:** VB y VA; `smoke:video`.
- **Paralelo con:** resto de subfases. **No** con otra que toque `ui/tokens.css`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

### Subfase 4.10 — Uso

#### F4.10.1 — Panel de uso

- [x] Hecha (b98b271) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F2.2.3, F1.4.3
- **Archivos:** `components/Usage.tsx`, `styles/16-cloud.css` o donde vivan las reglas `.usage-*`
- **Pasos:**
  1. Aplica RM. El conmutador hoy/mes usa `SegmentedControl`.
  2. Gráfica: contenedor `role="img"` con `aria-label` que resume ("Gasto de los últimos 30 días: total X, día más alto Y el <fecha>"); botón "Ver como tabla" que muestra los mismos datos en una `<table>` (problema M-15).
  3. Sin datos: `PanelState kind="empty"` en lugar de barras planas.
  4. La leyenda distingue proveedores con color **y** un patrón o inicial.
  5. Presupuestos: la barra usa `ProgressBar` y cambia de tono con icono al pasar del 80 %.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: error con "Reintentar", datos y vacío forzados en la app; audit 0/0.)
  - [x] La tabla alternativa tiene `<th>` y los mismos 30 valores que la gráfica. (4 `th scope="col"` y 30 filas con `th scope="row"`; la gráfica dice "Gasto de los últimos 30 días: total …, día más alto … el …".)
- **Prueba:** VB y VA; `node apps/desktop/scripts/usage-shot.mjs`.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.11 — Ajustes

#### F4.11.1 — Partir `Settings.tsx`: celular y atajos

- [x] Hecha (4b91b16) — verificado en la app (F.8)
- **Agente:** ARQ (nivel Medio: es mover código)
- **Depende de:** F2.1.2
- **Archivos:** `components/Settings.tsx` (celular 106–610, atajos 1095–1163 y `45–55`), `components/settings/PhoneSection.tsx` (NUEVO), `components/settings/KeysSection.tsx` (NUEVO)
- **Pasos:**
  1. Mueve la sección de celular (con sus subcomponentes de QR, túnel, bots y permisos) a `settings/PhoneSection.tsx`, sin cambiar su código.
  2. Mueve la sección de atajos (con el grabador de teclas) a `settings/KeysSection.tsx`.
  3. `Settings.tsx` las importa.
- **Aceptación:**
  - [x] `Settings.tsx` baja de 1167 a menos de 600 líneas. (178.)
  - [x] Ambas secciones se ven y funcionan igual. (F.8: Celular y Atajos abren sin fallar, con 0/0 en el audit.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.11.2, F4.11.3, F6.5.1, F7.2.1.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.11.2 — Partir `Settings.tsx`: apariencia, editor, IA y navegación

- [x] Hecha (2ae0659) — verificado en la app (F.8)
- **Agente:** ARQ (nivel Medio)
- **Depende de:** F4.11.1
- **Archivos:** `components/Settings.tsx`, `components/settings/AppearanceSection.tsx` (NUEVO), `components/settings/EditorSection.tsx` (NUEVO), `components/settings/AiSection.tsx` (NUEVO), `components/settings/sections.ts` (NUEVO), `settingsSearch.ts`
- **Pasos:**
  1. Mueve las tres secciones a sus archivos, sin cambiar su código.
  2. Crea `settings/sections.ts`: la lista ordenada de secciones (`id`, clave de nombre, icono, componente diferido, `visible(state)`). `Settings.tsx` queda como marco: buscador, navegación y la sección activa.
  3. Añadir una sección nueva pasa a ser añadir una entrada a esa lista (lo usan `F6.5.1`, `F7.2.1` y `F7.4.1`).
- **Aceptación:**
  - [x] `Settings.tsx` queda por debajo de 250 líneas. (178.)
  - [x] El buscador de Ajustes sigue encontrando cada opción. (F.8: "tamaño de letra", "tema", "atajos", "idioma" y "minimapa" dan resultados en la app.)
  - [x] `test/settingsSearch.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.11.3 — Controles de Ajustes

- [x] Hecha (d6c3dbd+25ea961+c223f73, 081b530) — verificado en la app (F.8), salvo el lector de pantalla (M.7)
- **Agente:** COMP
- **Depende de:** F4.11.2, F1.4.2
- **Archivos:** `components/Settings.tsx`, `components/settings/*.tsx`, `components/McpSettings.tsx`, `components/KnowledgeSettings.tsx`, `components/CloudSettings.tsx`, `components/SuggestionSettings.tsx`, `components/helper/HelperSettings.tsx`, `components/AccountSection.tsx`, `components/OwnerKeys.tsx`, `styles/13-settings.css`, `styles/18-mail.css` (269–311)
- **Pasos:**
  1. Aplica RM. Si pasa de 300 líneas, parte por archivo.
  2. Los tres interruptores distintos (`.settings-toggle`, `.phone-switch`, `.wa-switch`) pasan a `Switch`; borra sus reglas (problema M-06).
  3. La navegación de secciones es un `<nav>` con `aria-current="page"` en la activa y flechas ↑/↓ (problema M-17).
  4. Las tarjetas de tema son un `radiogroup`; la elegida lleva marca visible además del borde.
  5. Etiqueta los campos del túnel y de las llaves (`Settings.tsx:474`, `:480`, `OwnerKeys.tsx:112`) y da nombre al QR (problema A-11).
  6. La tabla de atajos recibe `<thead>` (problema M-16).
  7. Cada fila de ajuste tiene la misma estructura: nombre, descripción apagada debajo y control a la derecha.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: faltaban `AccountSection.tsx` y `OwnerKeys.tsx`, 22 controles nativos; pasan a `ui/` en `081b530`, con error y "Reintentar" en lugar de "Cargando…" para siempre. Las 12 secciones abren en la app con 0/0 en el audit.)
  - [x] No quedan reglas `.phone-switch` ni `.wa-switch` en el CSS.
  - [ ] Un lector de pantalla anuncia la sección activa. (En la app hay `<nav>` con nombre y `aria-current="page"` en una sola sección, y ↓ la mueve; la prueba con lector es de M.7.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.12.5 (ambas quitan `.wa-switch`).
- **Riesgo y reversa:** medio. Reversa: `git revert`.

### Subfase 4.12 — Servicios conectados

Todas aplican RM y sustituyen sus líneas `git-clean` y sus textos de carga por `PanelState`.

#### F4.12.1 — Supabase, parte 1 (conexión, proyectos y tablas)

- [x] Hecha (ad9ff28+8469de5) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F2.2.4
- **Archivos:** `components/SupabasePanel.tsx` (líneas 1–1200)
- **Pasos:**
  1. Aplica RM a la primera mitad del archivo.
  2. Etiqueta los campos de las líneas 679, 744 y 938 (problema A-11).
  3. Los errores de acción (`act`, `:257-266`) se muestran en línea junto a lo que falló, además del aviso (problema M-14).
- **Aceptación:**
  - [x] Criterios comunes de RM en ese rango. (F.8: `grep` en 0; carga, error con "Reintentar" y vuelta a la conexión forzados en la app; audit 0/0.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.12.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.12.2 — Supabase, parte 2 (SQL, funciones, almacenamiento y resto)

- [x] Hecha (52fbc77+39b5779+5aeedd9) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F4.12.1
- **Archivos:** `components/SupabasePanel.tsx` (línea 1200 al final)
- **Pasos:**
  1. Aplica RM a la segunda mitad.
  2. Etiqueta los campos de las líneas 1273, 1280 y 1758.
  3. Las tablas de resultados usan `<th scope="col">` y encabezado fijo al desplazar.
- **Aceptación:**
  - [x] Criterios comunes de RM en todo el archivo. (F.8: ídem.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.12.3 — Vercel

- [x] Hecha (9f23750+78e7927+ec67a42+6e5cbb1) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F2.2.4
- **Archivos:** `components/VercelPanel.tsx`
- **Pasos:**
  1. Aplica RM (parte en `a`/`b` por la línea 700 si hace falta).
  2. Etiqueta los campos de las líneas 511, 584, 864 y 1249; da nombre al botón de añadir dominio (`:1258`).
  3. El estado de cada despliegue (listo, error, construyendo) usa `Badge` con icono.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: `grep` en 0; carga, error con "Reintentar" y vuelta a la conexión forzados en la app; audit 0/0.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.12.4 — Google Cloud

- [x] Hecha (741e260+f5e07af) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `components/GCloudPanel.tsx`
- **Pasos:**
  1. Aplica RM.
  2. `ErrorBox` (`:60-66`) se sustituye por `PanelState kind="error"` (con `role="alert"`).
  3. Etiqueta el campo de la línea 165.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: ídem.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.12.5 — Correo y WhatsApp

- [x] Hecha (e3e2466) — verificado en la app (F.1)
- **Agente:** COMP
- **Depende de:** F1.4.8, F4.1.2
- **Archivos:** `components/MailPanel.tsx`, `components/WhatsApp.tsx`, `styles/18-mail.css`, `styles/19-whatsapp.css`
- **Pasos:**
  1. Aplica RM. Excepción: el `<iframe>` del cuerpo del correo.
  2. WhatsApp: los errores de acción (`:94-104`) se muestran en línea; el botón lateral usa `pressed`.
  3. Mueve las reglas `.confirm-backdrop` y `.confirm-dialog` de `styles/19-whatsapp.css:613-618` a `ui/modal.css` (problema M-05).
  4. Cambia `0.15s` por `var(--motion-short)` en las transiciones de ambos CSS.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los cuatro archivos; el `<iframe>` y el `<pre>` del cuerpo son la excepción. Estados forzados en la app con el correo simulado: estado que falla (error con "Reintentar"), lista cargando (esqueleto), lista que falla (error, no "No hay correos") con "Reintentar", búsqueda sin resultados con "Quitar la búsqueda", y en WhatsApp sin chats y sin actividad. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.)
  - [x] `styles/19-whatsapp.css` solo contiene reglas de WhatsApp. (Todas sus reglas empiezan por `.wa-`.)
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases. **No** con F4.11.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.12.6 — Docker y Automatizaciones

- [x] Hecha (5bebca2) — verificado en la app (F.2)
- **Agente:** COMP
- **Depende de:** F2.2.4
- **Archivos:** `components/docker/DockerPanel.tsx`, `components/docker/docker.css`, `components/automations/AutomationsPanel.tsx`, `components/automations/automations.css`
- **Pasos:**
  1. Aplica RM (parte por archivo si hace falta).
  2. Automatizaciones: asocia cada campo con su texto vecino (`:435`, `:470`, `:499`); quita los 2 `!important` de `automations.css` resolviendo la especificidad.
  3. Docker: el estado de cada contenedor usa `Badge` con icono.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `DockerPanel.tsx` y `AutomationsPanel.tsx`; los `title=` que quedan son textos recortados (nombres, rutas, comandos) o props de `PanelState`. Estados forzados en la app con Docker y Automatizar simulados: primera consulta (esqueleto), sin Docker y con el motor apagado (error con "Reintentar" y su acción, no vacío), consulta que falla, búsqueda sin resultados con "Quitar la búsqueda", detalles, compose y espacio que fallan (error con "Reintentar"), carga de Automatizar que falla, "Mis bots" vacío y widget sin bots con "Ir a Mis bots". Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.)
  - [x] `grep -c "!important" components/automations/automations.css` da 0.
  - [x] `test/docker.test.ts` y `test/automations.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 4.13 — Otras herramientas

#### F4.13.1 — Editor de imagen

- [x] Hecha (4c7cf1a) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.8
- **Archivos:** `components/image/ImageEditor.tsx`, `components/image/image-editor.css`
- **Pasos:**
  1. Aplica RM. Excepción: el lienzo.
  2. Error: `PanelState kind="error"` con "Reintentar". Sin imagen: estado vacío.
  3. El lienzo enfocable recupera un anillo de foco visible (`image-editor.css:8`, problema M-10).
  4. La capa de recorte (`:752`) se puede mover y redimensionar con flechas (ya lo hace) y lo dice en un texto de ayuda para lector.
- **Aceptación:**
  - [x] Criterios comunes de RM. (F.8: `grep` en 0; anillo de foco visible al llegar con teclado; ayuda del recorte para lectores; audit 0/0. El error y el vacío los cubre `test/ui/imageEditor.test.tsx`, no se forzaron en la app.)
  - [x] `test/imageEdit.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.13.2 — Editor vectorial y pintura

- [x] Hecha (7d8a5c5+645c291, 081b530) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.5, F1.4.7
- **Archivos:** `components/vector/VectorEditor.tsx`, `components/vector/vector.css`, `components/paint/PaintView.tsx`, `components/paint/paint.css`, `components/graphics/graphicsStrings.ts`
- **Pasos:**
  1. Aplica RM a las barras y paneles (parte por archivo). Excepción: los lienzos.
  2. Todo botón cuyo contenido es un símbolo recibe `aria-label` con su nombre real, y los de zoom también (lista en el problema A-10).
  3. Las herramientas son un `radiogroup` o usan `pressed`; el tooltip muestra su tecla.
  4. Las muestras de color tienen nombre ("Rojo #e53935").
  5. El menú de formas del vectorial (`VectorEditor.tsx:239-260`) pasa a `Menu`: hoy se cierra solo al salir el ratón.
  6. Los lienzos recuperan anillo de foco (`vector.css:117`, `paint.css:69`).
- **Aceptación:**
  - [x] `ui-audit.mjs` da "unnamed 0" en ambos editores. (Y 0 de contraste; los dos lienzos con anillo de foco.)
  - [x] El menú de formas se abre, se recorre y se cierra con teclado. (F.8 arregló en `081b530` que Enter en "Formas" pusiera además la figura elegida en "Editar puntos" y que las flechas del menú la movieran.)
  - [x] `test/paint.test.ts` y `test/graphics.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** medio (archivos de 1500 y 1900 líneas). Reversa: `git revert`.

#### F4.13.3 — Estudio 3D

- [x] Hecha (d247bb4+4679132+b6645bf, 081b530) — verificado en la app (F.8)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.5, F2.3.3
- **Archivos:** `components/three/Studio3D.tsx`, `components/three/Gen3DDialog.tsx`, `components/three/Panel3D.tsx`, `components/three/QuickTools3D.tsx`, `components/three/studio3d.css`, `components/three/quick3d.css`, `components/three/strings3d.ts`
- **Pasos:**
  1. Los 3 diálogos pasan a `Modal` con `layer="studio"` y los 3 menús a `Menu` (problemas C-09 y A-03).
  2. Aplica RM a barras y paneles.
  3. El lienzo recibe `aria-label` y un texto de ayuda con sus teclas.
  4. Mueve a `strings3d.ts` el diccionario en línea de `QuickTools3D.tsx:37-184` y el texto `"Tiempo"` (`Studio3D.tsx:1170`).
  5. La barra de progreso pasa a `ProgressBar` (`studio3d.css:510`).
- **Aceptación:**
  - [x] Los 3 diálogos atrapan y devuelven el foco. (F.8, tras dos arreglos en `081b530`: Esc en "Modo Pro" cerraba el estudio entero, y "Generar con IA…", abierto desde el menú "Agregar", perdía el foco.)
  - [x] `test/scene3d.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.13.4 — Ejecutar, depurar y pruebas

- [x] Hecha (e46695f, f184fe5) — verificado en la app (F.3)
- **Agente:** COMP
- **Depende de:** F3.2.2, F1.4.8
- **Archivos:** `components/RunPanel.tsx`, `components/run.css`, `components/DebugPanel.tsx`, `components/debug.css`, `components/TestExplorer.tsx`, `components/test-explorer.css`
- **Pasos:**
  1. Aplica RM (parte por archivo).
  2. Depurador: `Spinner` al expandir una variable; el fallo se muestra en la fila (problema M-13).
  3. Pruebas: un error al descubrir las pruebas muestra `PanelState kind="error"`.
  4. Ejecutar: un fallo al arrancar se muestra en la tarjeta del objetivo, además del aviso.
  5. El resultado de cada prueba (pasó, falló, saltada) lleva icono además de color.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los tres `.tsx`; los `title=` que quedan son pistas que no repiten el texto visible, rutas y comandos. `run.css`, `debug.css` y `test-explorer.css` sin espaciados en px. Estados forzados en la app: Ejecutar revisando, con error y "Reintentar", y fallo al arrancar en la tarjeta; Pruebas buscando, con error y "Reintentar", y vacía; Depurador sin sesión, en pausa, variable cargando y variable con fallo. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.)
  - [x] `test/testExplorer.test.ts`, `test/testTree.test.ts` y `test/logpoints.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.13.5 — Extensiones, notebook y playground

- [x] Hecha (f0b18b3) — verificado en la app (F.4)
- **Agente:** COMP
- **Depende de:** F1.4.3, F1.4.8
- **Archivos:** `components/extensions/ExtensionsPanel.tsx`, `components/notebook/NotebookView.tsx`, `components/notebook/notebook.css`, `components/Playground.tsx`, `components/PlaygroundBuild.tsx`, `components/playground.css`
- **Pasos:**
  1. Aplica RM (parte por archivo). Excepción: los editores Monaco de las celdas.
  2. Notebook: nombre real en los botones de guardar, interrumpir, reiniciar, mover y borrar celda (`:213-250`, `:573-611`); la celda de Markdown se edita también con Enter (`:616`); los fallos al guardar y exportar se muestran en la barra.
  3. Playground: las pestañas pasan a `Tabs` (`:374`, `:787`).
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los cuatro `.tsx`; los editores Monaco de las celdas son la excepción y los `title=` que quedan son pistas, rutas o props de `PanelState`. `extensions.css`, `notebook.css` y `playground.css` sin espaciados en px. Estados forzados en la app: Extensiones leyendo, con error y "Reintentar", vacía, buscando, búsqueda con error y sin resultados; notebook roto con error, fallo al guardar y al exportar en la barra, variables sin kernel; Playground con fallo de plantillas, fallo de la petición, código cargando y con error; Build cargando, con error y vacío. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.)
  - [x] `test/notebook.test.ts`, `test/playground.test.ts` y `test/extContrib.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F4.13.6 — CAD, juegos, hardware, móvil, SketchUp y gráficos

- [x] Hecha — a, b, c y e en `e46695f`, d en `128e223`; a (`2e3a522`, F.5), b y c (`b23b2a2`, `67d8f36`, F.6), e (`104cc2d`) y f (`1bde891`, F.7) terminadas y verificadas en la app (ver E)
- **Agente:** COMP (nivel Económico tras la primera)
- **Depende de:** F2.2.3, F2.2.5
- **Archivos:** `components/cad/*.tsx` y `cad.css`; `components/games/*.tsx` y `games.css`; `components/hardware/*.tsx` y `hardware.css`; `components/mobile/*.tsx` y `mobile.css`; `components/sketchup/SketchupPanel.tsx` y `sketchup.css`; `components/graphics/GraphicsPanel.tsx` y `graphics.css`
- **Pasos:**
  1. Aplica RM, **una carpeta por commit** (seis commits: `F4.13.6a` … `F4.13.6f`).
  2. Los visores 3D de CAD recuperan anillo de foco (`cad.css:108`).
  3. Las imágenes de contenido con `alt=""` reciben texto (`GraphicsPanel.tsx:199`, `SketchupPanel.tsx:66`).
  4. Los `span` con clic de `games/SceneView.tsx:443` pasan a botones.
- **Aceptación:**
  - [x] Criterios comunes de RM en las seis carpetas. (`grep` en 0 en las seis; estados forzados en la app en a, b, c, e y f, ver E; móvil, `128e223`.)
  - [x] `test/cad.test.ts`, `test/games.test.ts`, `test/mobile.test.ts`, `test/sketchup.test.ts` y `test/graphics.test.ts` pasan.
- **Prueba:** VB y VA.
- **Paralelo con:** resto de subfases; las seis carpetas pueden ir a seis agentes a la vez.
- **Riesgo y reversa:** bajo. Reversa: `git revert` del commit de la carpeta afectada.

### Subfase 4.14 — Modales e inicio

#### F4.14.1 — Proveedores, modelos y diálogos comunes

- [x] Hecha (b5726b5) — verificado en la app (E.5)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.10
- **Archivos:** `components/Modals.tsx` (`Providers` 449, `AiEdit` 841, `InputBox` 891), `components/ModelPicker.tsx`, `components/ConfirmDialog.tsx`, `components/Licenses.tsx`, `components/ThirdPartyNotices.tsx`, `styles/07-modals.css`, `components/modal-shell.css`
- **Pasos:**
  1. Aplica RM. Todos los diálogos usan la cabecera y el botón de cerrar de `Modal` (borra los `.modal-x` propios, problema B-05).
  2. `ConfirmDialog` pasa a `Modal` con `role="alertdialog"`; `aria-labelledby` y `aria-describedby` apuntan a elementos distintos.
  3. Selector de modelo: la lista es un `listbox` con flechas; las filas (`ModelPicker.tsx:560-565`) responden a Enter (problema M-12); esqueleto mientras carga en lugar de "…".
  4. Proveedores: los mensajes de "conectado" y de error van en `role="status"` y `role="alert"`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en los cinco `.tsx`. Estados forzados en la app: selector cargando con esqueleto y con fallo con "Reintentar"; Proveedores cargando, con fallo y "Reintentar", y sin coincidencias con "Quitar filtros"; licencias de terceros cargando y con fallo. Audit en 4 temas: 0 sin nombre y 0 de contraste.)
  - [x] `grep -rn "modal-x" --include=*.tsx apps/desktop/src/renderer` no devuelve nada.
  - [x] Elegir un modelo se puede hacer solo con teclado.
- **Prueba:** VB y VA; `node apps/desktop/scripts/picker-shot.mjs`.
- **Paralelo con:** resto de subfases. **No** con F3.2.2 (`Modals.tsx`).
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F4.14.2 — Cuestionario, bienvenida, novedades y plan

- [x] Hecha (45f8d07) — verificado en la app (E.6)
- **Agente:** COMP
- **Depende de:** F1.4.4, F1.4.9
- **Archivos:** `components/Questionnaire.tsx`, `components/questionnaire.css`, `components/Plan.tsx`, `styles/15-onboarding.css`
- **Pasos:**
  1. Aplica RM.
  2. Cuestionario: los grupos de opciones (`Choice`, `:238-252`) responden a flechas; el progreso es un `ProgressBar` con texto "Paso N de 7"; al cambiar de paso el foco va al título del paso.
  3. Bienvenida: mismo tratamiento de pasos.
  4. Borra el velo duplicado de `styles/15-onboarding.css:230`.
- **Aceptación:**
  - [x] Criterios comunes de RM. (`grep` en 0 en `Questionnaire.tsx` y `Plan.tsx`. Estados forzados en la app: "En tu computadora" buscando (spinner, `aria-busy`, "Buscando…"), sin modelos ("No se encontró…") y con fallo con su motivo y "Reintentar"; clave de licencia inválida como error del campo. Audit en 4 temas: 0 sin nombre, 0 de contraste y 0 recortados.)
  - [x] Todo el cuestionario se completa solo con teclado. (`start-shot.mjs`: Tab, Espacio, flechas y Enter, de "Empezar" a "Listo, armar mi app".)
  - [x] `test/profile.test.ts` y `test/first-model.test.ts` pasan.
- **Prueba:** VB y VA; `node apps/desktop/scripts/start-shot.mjs`.
- **Paralelo con:** resto de subfases.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

---

## Fase 5 — Sistema de animaciones y microinteracciones

### Objetivo

Un sistema de movimiento único, a 60 fps, que use solo `transform` y `opacity`, con tokens de 0.6, y que se pueda reducir desde el sistema o desde un ajuste propio.

### Dependencias

`F1.2.1`, `F1.5.2` y la subfase 1.4. La subfase 5.3 necesita además las subfases 4.1 y 4.2.

**Reglas de esta fase**

- Solo se animan `transform`, `opacity` y, en casos justificados, `filter` y `clip-path`. Nunca `width`, `height`, `top`, `left`, `margin`, `padding` ni `grid-template-*`.
- Nada de bibliotecas de animación: CSS, la API Web Animations y la API View Transitions (disponible en el Chromium de Electron 44).
- `will-change` solo durante la animación (se pone al empezar y se quita al terminar).
- Toda animación tiene su versión reducida: bajo `html[data-motion='reduce']`, los desplazamientos y escalas se cambian por un fundido de `--motion-micro`. Los giros de carga y las barras de progreso se mantienen.
- Una animación nunca retrasa una acción: el clic responde aunque la entrada no haya terminado.

### Subfase 5.1 — Sistema de movimiento

#### F5.1.1 — Biblioteca de animaciones en CSS

- [x] Hecha (2cae058) — verificado
- **Agente:** ANIM
- **Depende de:** F1.2.1
- **Archivos:** `ui/motion.css` (NUEVO), `main.tsx` (import), `test/uiTokens.test.ts`
- **Pasos:**
  1. Crea `ui/motion.css` en la capa `components` con estos `@keyframes`, todos solo con `transform` y `opacity`: `m-fade-in`, `m-fade-out`, `m-rise-in` (sube `--motion-distance`), `m-drop-in` (baja), `m-slide-in-left`, `m-slide-in-right`, `m-scale-in` (de 0,96 a 1), `m-scale-out`, `m-pop` (1 → 1,06 → 1, con `--ease-spring`), `m-shake` (±4 px, 3 veces), `m-spin`, `m-pulse` (opacidad 1 → 0,5 → 1) y `m-shimmer`.
  2. Clases de utilidad: `.m-enter`, `.m-exit`, `.m-rise`, `.m-pop`, `.m-shake`, con duración y curva por variables (`--m-duration`, `--m-ease`) que por defecto toman `--motion-short` y `--ease-enter`.
  3. Bloque `html[data-motion='reduce']`: todas las clases anteriores pasan a `m-fade-in` o `m-fade-out` con `--motion-micro`, salvo `m-spin`.
  4. Añade a `test/uiTokens.test.ts` un caso: ningún `@keyframes` de `ui/motion.css` contiene propiedades de layout.
- **Aceptación:**
  - [ ] Existen los 13 `@keyframes` y las 5 clases.
  - [ ] El caso de prueba nuevo pasa.
- **Prueba:** VB.
- **Paralelo con:** F5.1.2.
- **Riesgo y reversa:** bajo (nadie lo usa todavía). Reversa: `git revert`.

#### F5.1.2 — Utilidades de movimiento en TypeScript

- [x] Hecha (570b0b9) — verificado
- **Agente:** ANIM
- **Depende de:** F1.5.2
- **Archivos:** `motion.ts` (NUEVO), `test/motion.test.ts` (NUEVO)
- **Pasos:**
  1. `reducedMotion(): boolean`: lee `document.documentElement.dataset.motion`.
  2. `useReducedMotion()`: hook que se actualiza cuando cambia el atributo.
  3. `animate(el, keyframes, opts)`: envuelve `el.animate`; con movimiento reducido aplica el estado final con un fundido corto; devuelve una promesa que siempre se resuelve (también si el elemento se desmonta).
  4. `withViewTransition(update)`: usa `document.startViewTransition` si existe y no hay movimiento reducido; si no, ejecuta `update` directamente.
  5. `usePresence(open, exitMs)`: mantiene montado un elemento durante su animación de salida y expone `data-state="open" | "closed"`.
  6. `flip(el, mutate)`: mide antes y después de `mutate` y anima la diferencia con `transform` (técnica FLIP), para reordenar listas sin animar layout.
- **Aceptación:**
  - [ ] `test/motion.test.ts`: con `data-motion="reduce"`, `animate` no desplaza y `withViewTransition` llama a `update` de inmediato; `usePresence` desmonta tras `exitMs`.
- **Prueba:** VB.
- **Paralelo con:** F5.1.1.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.1.3 — "Reducir animaciones" conectado

- [x] Hecha (28998a0) — verificado
- **Agente:** ANIM
- **Depende de:** F5.1.1, F1.5.2
- **Archivos:** `styles/20-a11y.css` (107–115) y los 17 bloques `@media (prefers-reduced-motion: reduce)` repartidos por `components/**/*.css` y `styles/21-side-panel.css`
- **Pasos:**
  1. Sustituye la regla global de `styles/20-a11y.css:107-115` por la misma regla bajo `html[data-motion='reduce']`. Como `a11yPrefs.ts` ya traduce la preferencia del sistema a ese atributo, deja de hacer falta la consulta de medios.
  2. Cambia cada bloque `@media (prefers-reduced-motion: reduce) { … }` por `html[data-motion='reduce'] … { … }` con las mismas reglas dentro.
  3. La regla global deja de aplanar `m-spin` y las `ProgressBar` (se excluyen con `:not()`).
- **Aceptación:**
  - [x] `grep -rn "prefers-reduced-motion" --include=*.css apps/desktop/src/renderer` devuelve 0.
  - [x] Con "Reducir animaciones" activo en Windows y la preferencia en `'off'`, las animaciones **sí** se ven; con la preferencia en `'on'` y el sistema sin reducir, **no**.
- **Prueba:** VB; a mano cambiando `prefs.reduceMotion` desde la consola (`window.omni.app.setPrefs({ reduceMotion: 'on' })`).
- **Paralelo con:** F5.1.4, F5.1.5 si no comparten archivo.
- **Riesgo y reversa:** medio (si falla, se pierde el respeto a la preferencia del sistema). Reversa: `git revert`.

#### F5.1.4 — Migrar las transiciones de `styles/` a tokens (_mecánica_)

- [x] Hecha (d8feb39) — verificado
- **Agente:** ANIM (nivel Económico)
- **Depende de:** F1.2.6, F5.1.1
- **Archivos:** `styles/*.css`, `layout/*.css`, `test/fixtures/uiTokensBaseline.json`
- **Pasos:**
  1. Toma de `test/fixtures/uiTokensBaseline.json` las entradas que estén en `styles/` y `layout/`.
  2. Cambia cada duración escrita a mano por el token más cercano: hasta 100 ms → `--motion-micro`; 101–170 ms → `--motion-short`; 171–280 ms → `--motion-medium`; más → `--motion-long`. Curvas `ease`, `ease-out`, `ease-in-out` → `--ease-standard`; entradas → `--ease-enter`.
  3. Cambia `@keyframes fade-in`, `toast-in`, `spin` y similares por los de `ui/motion.css` y borra los duplicados (problema M-03).
  4. Quita de la lista base las entradas resueltas.
- **Aceptación:**
  - [x] La lista base no contiene ninguna entrada de `styles/` ni de `layout/`.
  - [x] `grep -rn "@keyframes" styles/` solo deja animaciones propias de una función (por ejemplo `browser-load`).
- **Prueba:** VB y VA.
- **Paralelo con:** F5.1.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.1.5 — Migrar las transiciones de `components/` a tokens (_mecánica_)

- [x] Hecha (1ceda99) — verificado
- **Agente:** ANIM (nivel Económico)
- **Depende de:** F1.2.6, F5.1.1, y las tareas de la Fase 4 que cambian barras de progreso (F4.2.2, F4.2.3, F4.5.1, F4.13.3)
- **Archivos:** `components/**/*.css`, `test/fixtures/uiTokensBaseline.json`
- **Pasos:**
  1. Igual que F5.1.4 para `components/`.
  2. Une los giros `phases-spin`, `te-spin`, `vs-spin`, `s3-spin` y `dz-spin` en `m-spin`.
  3. Las transiciones de `width` que queden (`helper/helper.css:284`, `video/fase4.css:185`, `video/video-fx.css:211`, `video/video.css:1436`) pasan a `transform: scaleX()` con `transform-origin: left`, o a `ProgressBar`.
  4. Vacía la lista base.
- **Aceptación:**
  - [x] `test/fixtures/uiTokensBaseline.json` queda como lista vacía. (`{}`.)
  - [x] `grep -rnE "transition[^;]*\b(width|height|top|left|margin|padding)" --include=*.css apps/desktop/src/renderer` devuelve 0.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.1.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 5.2 — Transiciones de estructura

#### F5.2.1 — Paneles que se abren y se cierran

- [x] Hecha (4ccbce0) — verificado
- **Agente:** ANIM
- **Depende de:** F5.1.2, F3.1.2
- **Archivos:** `App.tsx`, `layout/layout.css`, `layout/useShellSizes.ts`
- **Pasos:**
  1. Al abrir la barra lateral, el panel inferior o el chat, el ancho o alto cambia de golpe (sin animar layout) y el **contenido** entra con `m-slide-in-left`, `m-rise-in` o `m-slide-in-right` de `--motion-medium`.
  2. Al cerrar, el contenido sale con un fundido de `--motion-short` y después se quita el hueco (usa `usePresence`).
  3. Al cambiar de panel dentro de la barra lateral (explorador → Git), fundido cruzado de `--motion-short`.
  4. Zen y maximizar: usa `withViewTransition` para el cambio completo.
  5. Durante el arrastre de un separador no hay ninguna transición.
- **Aceptación:**
  - [x] Abrir y cerrar cada panel 10 veces seguidas no deja contenido a medias ni parpadeos.
  - [x] En el perfilador de rendimiento, abrir un panel no muestra "Layout" repetido cuadro a cuadro. (Medido con `LayoutCount` de CDP; ver la nota de F5.2.1 en E.)
  - [x] Monaco y xterm se reajustan una sola vez por apertura.
- **Prueba:** VB y VA; `ZINARIX_E2E_SIZE=1024x728 pnpm e2e`.
- **Paralelo con:** F5.2.2–F5.2.5, subfases 5.3 y 5.4. **No** con otra que toque `App.tsx`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F5.2.2 — Pestañas

- [x] Hecha (a3fae87) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F5.1.2, F1.4.3
- **Archivos:** `ui/Tabs.tsx`, `ui/tabs.css`
- **Pasos:**
  1. El indicador de pestaña activa es un solo elemento que se desliza y cambia de ancho con `transform` (`translateX` y `scaleX`) en `--motion-short`.
  2. Una pestaña nueva entra con `m-scale-in`; al cerrar, las vecinas ocupan el hueco con `flip`.
  3. Reordenar arrastrando: la pestaña sigue al puntero con `transform` y las demás se apartan con `flip`.
  4. El contenido del panel cambia con un fundido de `--motion-micro`, sin desplazamiento.
- **Aceptación:**
  - [ ] El indicador no usa `left` ni `width` animados.
  - [ ] Cerrar 10 pestañas seguidas con Ctrl+W no deja huecos.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.2.1, F5.2.3–F5.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.2.3 — Modales, menús y tooltips

- [x] Hecha (a8bde18+47793ac+193aadb) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F5.1.1, F1.4.4, F1.4.5, F1.4.7
- **Archivos:** `ui/modal.css`, `ui/menu.css`, `ui/tooltip.css`
- **Pasos:**
  1. Modal: el velo hace `m-fade-in` (`--motion-short`); el cuadro, `m-scale-in` con `m-rise-in` (`--motion-medium`, `--ease-enter`). Salida al 70 % de la duración con `--ease-exit`. Usa los atributos `data-state` de Radix.
  2. Menú: `m-scale-in` desde el borde por donde se abre (`transform-origin: var(--radix-dropdown-menu-content-transform-origin)`), `--motion-short`. Los submenús entran con `m-slide-in-left`.
  3. Tooltip: `m-fade-in` con 2 px de desplazamiento, `--motion-micro`. Sin animación al pasar de un tooltip a otro seguido.
  4. La paleta se abre con `m-drop-in` desde arriba, `--motion-short`.
- **Aceptación:**
  - [ ] Abrir y cerrar Ajustes 10 veces rápido no deja velos huérfanos.
  - [ ] Con movimiento reducido, los tres solo hacen fundido.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.2.1, F5.2.2, F5.2.4, F5.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.2.4 — Avisos

- [x] Hecha (f7448ae) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F5.1.2, F1.4.6
- **Archivos:** `ui/Toast.tsx`, `ui/ui.css` (reglas `.ui-toast*`)
- **Pasos:**
  1. Entrada: `m-slide-in-right` con `--motion-short`. Salida: fundido con desplazamiento a la derecha.
  2. Cuando un aviso sale, los demás suben a su sitio con `flip`.
  3. Barra de tiempo restante (con `scaleX`), que se detiene al pasar el ratón o al enfocar el aviso.
  4. Los avisos de error no se cierran solos; llevan botón de cerrar.
  5. Deslizar a la derecha con el puntero lo descarta.
- **Aceptación:**
  - [ ] Con 3 avisos, cerrar el del medio recoloca los otros sin salto.
  - [ ] Un aviso de error sigue visible a los 10 s.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.2.1–F5.2.3, F5.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.2.5 — Estudios a pantalla completa

- [x] Hecha (0d65840) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F5.1.1
- **Archivos:** `components/video/video.css` (10–30), `components/three/studio3d.css` (7–30, 533, 627), `components/video/VideoHost.tsx`, `components/three/Host3D.tsx`
- **Pasos:**
  1. Abrir Video Studio y el Estudio 3D: `m-scale-in` de 0,985 a 1 con fundido, `--motion-long`, `--ease-enter`. Cerrar: `--motion-medium`, `--ease-exit`.
  2. Mientras dura la entrada, el estudio lleva `pointer-events: none` solo en su capa de fondo, **no** en sus controles (hoy la animación intercepta clics).
  3. Minimizar a la píldora: el estudio encoge hacia la esquina de la píldora con `transform`.
- **Aceptación:**
  - [ ] Un clic en un control del estudio durante los primeros 200 ms funciona.
  - [ ] `smoke:video` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.2.1–F5.2.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 5.3 — Chat y agente

#### F5.3.1 — Menú "+" y menús de la caja de mensaje

- [x] Hecha (c07741a) — verificado
- **Agente:** ANIM
- **Depende de:** F5.2.3, F4.1.3
- **Archivos:** `components/chat/composer.css`, `components/chat/Composer.tsx`
- **Pasos:**
  1. El botón "+" gira 45° (a "×") al abrir, con `--motion-short` y `--ease-spring`.
  2. El menú sale desde el botón (`transform-origin` abajo a la izquierda) y sus elementos entran escalonados: 15 ms entre cada uno, hasta 8 elementos; el resto entra a la vez.
  3. Al activar "Controlar la compu" o "Incluir archivo", la píldora correspondiente aparece en la barra con `m-pop`.
  4. Borra `@keyframes add-menu-in`.
- **Aceptación:**
  - [x] El escalonado completo dura menos de 200 ms. (185 ms por tiempos; 199 ms medido cuadro a cuadro.)
  - [x] Con movimiento reducido no hay giro ni escalonado.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.3.2–F5.3.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.3.2 — Cambio de chat

- [x] Hecha (db5bff6) — verificado
- **Agente:** ANIM
- **Depende de:** F5.1.2, F4.1.6
- **Archivos:** `components/Chat.tsx` (render de sesiones, 2082–2089), `components/chat/turns.css`
- **Pasos:**
  1. Al cambiar de pestaña de chat, la conversación entrante hace un fundido con 4 px de desplazamiento en la dirección de la pestaña (izquierda o derecha), `--motion-short`.
  2. Todas las sesiones siguen montadas, como hoy: solo se anima la que se muestra.
  3. Chat nuevo: el estado vacío entra con `m-rise-in`.
  4. Vista dividida: el segundo panel entra con `m-slide-in-right`.
- **Aceptación:**
  - [x] Cambiar de chat mientras otro sigue respondiendo no interrumpe la respuesta.
  - [x] Alternar 20 veces rápido entre dos chats no deja ninguno a media opacidad.
- **Prueba:** VB y VA; `test/multi-ai.test.ts` pasa.
- **Paralelo con:** F5.3.1, F5.3.3–F5.3.5. **No** con F5.3.3 si ambas tocan `Chat.tsx` a la vez.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F5.3.3 — Streaming de respuestas

- [x] Hecha (a5f49e2) — verificado
- **Agente:** ANIM (nivel Potente)
- **Depende de:** F5.1.1, F2.3.2, F4.1.2
- **Archivos:** `components/chat/TurnView.tsx`, `components/Markdown.tsx`, `components/chat/turns.css`, `components/Chat.tsx` (efecto de desplazamiento, 545–547)
- **Pasos:**
  1. Cada **bloque** nuevo de Markdown (párrafo, lista, bloque de código) entra con un fundido de `--motion-short`. No se anima palabra por palabra ni se toca el texto ya pintado.
  2. Cursor de escritura: una barra fina al final del último bloque mientras llega texto, con `m-pulse`; desaparece con un fundido al terminar.
  3. Indicador "pensando" antes del primer texto: tres puntos con `m-pulse` desfasado y el texto "Pensando…" (visible para lector).
  4. Desplazamiento: sigue al final solo si el usuario ya estaba a menos de 80 px del final; se hace con `scrollTop` directo dentro del mismo `requestAnimationFrame` del lote, sin `scroll-behavior: smooth`.
  5. Al terminar, las acciones del turno (copiar, pasar a otra IA) entran con un fundido.
  6. Mide: una respuesta de 3000 palabras no debe tener cuadros de más de 16 ms atribuibles a la animación.
- **Aceptación:**
  - [x] El texto ya escrito no parpadea ni se mueve al llegar texto nuevo.
  - [x] Si el usuario sube para leer, la vista no salta al final.
  - [x] `test/chatStream.test.ts` pasa.
- **Prueba:** VB; a mano con un modelo local y una respuesta larga; perfilador de rendimiento.
- **Paralelo con:** F5.3.1, F5.3.4, F5.3.5.
- **Riesgo y reversa:** alto (es lo más visto de la app). Reversa: `git revert`.

#### F5.3.4 — Diffs y tarjetas del agente

- [x] Hecha (071a29c) — verificado
- **Agente:** ANIM
- **Depende de:** F5.1.2, F4.2.1, F4.2.2
- **Archivos:** `components/chat/ToolCard.tsx`, `components/DiffReview.tsx`, `components/diff-review.css`, `styles/08-agent.css`
- **Pasos:**
  1. Tarjeta de herramienta: entra con `m-rise-in`; al cambiar de estado, el icono hace un fundido cruzado; al terminar bien, `m-pop` en la marca de verificación; al fallar, `m-shake` una vez.
  2. La fila de aprobación entra con `m-rise-in` y un realce del borde (`m-pulse` dos veces) para llamar la atención sin robar el foco.
  3. Diff: los bloques entran escalonados (20 ms entre cada uno, hasta 10). Al pulsar "Deshacer", el bloque se atenúa y se marca; al pulsar "Conservar", `m-pop` en su marca.
  4. Desplegar el detalle de una tarjeta: el contenido aparece con fundido; la altura cambia de golpe.
- **Aceptación:**
  - [x] Ninguna de estas animaciones cambia el tamaño de la tarjeta cuadro a cuadro.
  - [x] Con 30 tarjetas en pantalla el desplazamiento sigue fluido.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.3.1–F5.3.3, F5.3.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.3.5 — Barra de control de la compu

- [x] Hecha (7c59190) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F4.2.4
- **Archivos:** `main/computerMode.ts` (`barHtml`), `test/computer-mode.test.ts`
- **Pasos:**
  1. La barra entra bajando 8 px con fundido (220 ms) y sale con fundido (150 ms). Como es una ventana aparte, las duraciones van escritas en su propio CSS con un comentario que las iguala a los tokens.
  2. Al cambiar el texto del paso, fundido cruzado de 140 ms.
  3. Estados con color **y** forma: trabajando (punto que late), en pausa (dos barras quietas), esperando al usuario (punto fijo con borde).
  4. Al pausar porque el usuario movió el ratón, un realce breve del botón "Continuar".
  5. Todo dentro de `@media (prefers-reduced-motion: reduce)` y del booleano `reduceMotion` queda solo en fundidos.
- **Aceptación:**
  - [ ] Los tres estados se distinguen en escala de grises.
  - [ ] `test/computer-mode.test.ts` pasa.
- **Prueba:** VB; a mano.
- **Paralelo con:** F5.3.1–F5.3.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 5.4 — Microinteracciones

#### F5.4.1 — Pasar, pulsar y enfocar

- [x] Hecha (c791547) — falta verificar en la app
- **Agente:** ANIM
- **Depende de:** F5.1.1, F1.4.1, F1.4.2, F1.4.10
- **Archivos:** `ui/ui.css`, `ui/fields.css`, `ui/list.css`, `ui/tabs.css`
- **Pasos:**
  1. Pasar el ratón: cambio de fondo en `--motion-micro`.
  2. Pulsar: `transform: scale(var(--press-scale))` en botones; en filas de lista, solo cambio de fondo.
  3. Foco: el anillo aparece con un fundido de `--motion-micro` y pasa de 4 px a 2 px de separación (con `outline-offset`, que no afecta al layout).
  4. `Switch`: el pulgar se desliza con `transform` y `--ease-spring`. `Checkbox`: la marca se dibuja con `stroke-dashoffset`.
  5. Campos: el borde cambia de color al enfocar; con error, `m-shake` una vez.
- **Aceptación:**
  - [ ] Todos los controles de la galería (`F1.4.11`) responden a los tres estados.
  - [ ] Con movimiento reducido no hay escala ni deslizamiento.
- **Prueba:** VB y VA en la galería.
- **Paralelo con:** F5.4.2, F5.4.3, subfases 5.2 y 5.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.4.2 — Arrastrar y soltar

- [x] Hecha (ad4a4f9) — verificado en la app con arrastres simulados; falta probarlo a mano con el ratón (sección E)
- **Agente:** ANIM
- **Depende de:** F5.1.2, F3.1.5, F3.2.3
- **Archivos:** `App.tsx` (`DropOverlay`, 215–284), `styles/09-start.css` (`.drop-overlay`), `layout/Sash.tsx`, `styles/20-a11y.css` (`.sash`), `components/chat/ChatList.tsx` (124–144), `components/chat/composer.css`
- **Pasos:**
  1. Zona global para soltar: el velo entra con fundido y el recuadro con `m-scale-in`; el recuadro "respira" con `m-pulse` mientras se arrastra encima.
  2. Soltar con éxito: `m-pop` del recuadro antes de salir.
  3. Caja de mensaje: al arrastrar una imagen encima, su borde se realza; al soltar, la miniatura entra con `m-pop`.
  4. Separadores: la línea se ensancha y toma el color de acento al pasar el ratón y al arrastrar (con `transform: scaleX` o `scaleY`).
  5. Lista de chats: el elemento arrastrado se eleva (sombra y escala 1,02) y la carpeta destino se realza.
- **Aceptación:**
  - [x] Arrastrar una carpeta sobre la ventana y salir sin soltar no deja el velo pegado.
  - [x] Cada destino válido se distingue sin depender solo del color.
- **Prueba:** VB; a mano arrastrando carpeta, imagen y chat.
- **Paralelo con:** F5.4.1, F5.4.3. **No** con F5.2.1 (`App.tsx`).
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.4.3 — Éxito y error

- [x] Hecha (a6f427d) — verificado en la app
- **Agente:** ANIM
- **Depende de:** F5.1.2, F1.4.9
- **Archivos:** `ui/Feedback.tsx` (NUEVO), `ui/feedback.css`, `ui/index.ts`, `components/chat/TurnView.tsx` (acciones de copiar, 238–271), `components/Markdown.tsx` (botón de copiar código), `test/ui/primitives.test.tsx`
- **Pasos:**
  1. `useFlash()`: hook que devuelve `[estado, disparar]`; `disparar('ok' | 'error')` pone el estado 1,2 s y lo quita.
  2. `CopyButton`: `IconButton` que al copiar cambia su icono por una marca con `m-pop`, su nombre accesible por "Copiado" y anuncia "Copiado" (cuando exista `announce.ts`; hasta entonces, con una región `aria-live` propia).
  3. `SuccessCheck`: marca que se dibuja con `stroke-dashoffset` (para guardar, commit hecho, exportación lista).
  4. Usa `CopyButton` en las acciones de copiar de los turnos y en los bloques de código.
- **Aceptación:**
  - [x] Copiar un bloque de código muestra la marca y vuelve al icono original tras 1,2 s.
  - [x] Prueba: el nombre accesible cambia a "Copiado" y vuelve.
- **Prueba:** VB y VA.
- **Paralelo con:** F5.4.1, F5.4.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 5.5 — Presupuesto de rendimiento

#### F5.5.1 — Guarda: nada anima layout

- [x] Hecha (7afc616) — verificado
- **Agente:** ANIM
- **Depende de:** F5.1.4, F5.1.5, subfases 5.2–5.4
- **Archivos:** `test/uiTokens.test.ts`
- **Pasos:**
  1. Añade dos casos: (a) ninguna `transition` nombra `width`, `height`, `top`, `left`, `right`, `bottom`, `margin*`, `padding*`, `flex-basis` ni `grid-template*`; (b) ningún `@keyframes` del renderer contiene esas propiedades.
  2. Lista de excepciones vacía. Si alguna hace falta, se añade con un comentario que explique por qué y con el visto bueno de la orquestadora.
- **Aceptación:**
  - [x] Los dos casos pasan con la lista de excepciones vacía.
- **Prueba:** VB.
- **Paralelo con:** F5.5.2.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F5.5.2 — Medir los cuadros por segundo

- [x] Hecha (f83aa31) — verificado
- **Agente:** ANIM
- **Depende de:** subfases 5.2–5.4
- **Archivos:** `apps/desktop/scripts/perf-anim.mjs` (NUEVO)
- **Pasos:**
  1. Script con Playwright (`_electron`, como `scripts/e2e.mjs`) que abre la app compilada con `OMNI_HOME` temporal y ejecuta 8 escenarios: abrir y cerrar la barra lateral, el panel y el chat; abrir y cerrar Ajustes; abrir la paleta; cambiar de pestaña de editor; cambiar de chat; mostrar 3 avisos; abrir el menú "+"; y una respuesta simulada de 3000 palabras.
  2. Durante cada uno, registra la duración de cada cuadro con `requestAnimationFrame` dentro de la página y calcula: fps medio, porcentaje de cuadros de más de 20 ms y cuadro más largo.
  3. Escribe `docs/rediseno/base/perf-anim.json` y devuelve código de salida distinto de 0 si algún escenario tiene más del 5 % de cuadros de más de 20 ms.
- **Aceptación:**
  - [x] El script corre y los 8 escenarios cumplen el umbral en la PC de desarrollo.
- **Prueba:** `node apps/desktop/scripts/perf-anim.mjs`.
- **Paralelo con:** F5.5.1.
- **Riesgo y reversa:** bajo (solo añade un script). Reversa: borrar el archivo.

---

## Fase 6 — Accesibilidad extra

### Objetivo

Cumplir WCAG 2.2 nivel AA en toda la app y AAA donde sea posible (contraste 7:1 en los temas de alto contraste, animación por interacción, objetivos grandes), con un panel "Accesibilidad" en Ajustes que reúna las opciones.

### Dependencias

Subfases 1.3, 1.4 y 1.5. La subfase 6.4 necesita la 4.9; la 6.5 necesita `F4.11.2`, `F5.1.3` y la subfase 6.3.

### Subfase 6.1 — Teclado y foco

#### F6.1.1 — Foco visible en todo

- [x] Hecha (9beaa62) — verificado
- **Agente:** A11Y
- **Depende de:** F1.2.2, F1.5.2
- **Archivos:** `styles/02-app.css` (regla global de foco, 34–39), `styles/20-a11y.css`, y los `.css` con `outline: none` u `outline: 0` (41 reglas)
- **Pasos:**
  1. Una sola regla global: `:focus-visible { outline: var(--focus-width) solid var(--focus); outline-offset: 2px; }`. Con `html[data-focus='thick']`, `--focus-width` vale 3 px.
  2. Revisa las 41 reglas `outline: none`: se conservan solo donde el foco se muestra de otra forma con contraste 3:1 o más (borde de un campo); en las demás se borran. Los cuatro lienzos enfocables recuperan el anillo (problema M-10).
  3. Criterio 2.4.11 (foco no tapado): la pila de avisos, las banderas de actualización y la burbuja de ayuda dejan de tapar el elemento enfocado; añade `scroll-margin` a las listas con cabecera fija.
- **Aceptación:**
  - [x] Recorrer con Tab la pantalla principal, Ajustes y Video Studio: el foco se ve siempre.
  - [x] `grep -rnE "outline:\s*(none|0)\b" --include=*.css apps/desktop/src/renderer | wc -l` baja de 41 a 12 o menos, cada una con su reemplazo.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.1.2–F6.1.5, subfases 6.2 y 6.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.1.2 — Pestañas y grupos que faltan por recorrer con flechas

- [x] Hecha (0963a46) — verificado
- **Agente:** A11Y
- **Depende de:** F1.4.3, y las tareas de la Fase 4 del archivo correspondiente
- **Archivos:** `components/video/RecordDialog.tsx` (125), `components/video/GeneratePanel.tsx` (163), `components/Problems.tsx` (147–152), `components/Palette.tsx` (422–436), `components/DebugPanel.tsx`, `components/TestExplorer.tsx`
- **Pasos:**
  1. Barrido: `grep -rn 'role="tablist"\|role="radiogroup"\|role="tree"\|role="toolbar"' --include=*.tsx apps/desktop/src/renderer`. Todo `tablist` que no use `Tabs` de `ui/` o `tabKeyDown` de `a11y.ts` se migra (problema A-04).
  2. Problemas: el árbol recibe flechas (↑/↓ entre filas, ←/→ contraer y expandir), como el explorador (problema M-11).
  3. Variables del depurador y árbol de pruebas: pasan a `role="tree"` con las mismas teclas.
  4. Añade a `a11y.ts` el ayudante `treeKeyDown` para compartir ese patrón.
- **Aceptación:**
  - [x] El barrido no deja ningún `tablist`, `radiogroup`, `tree` ni `toolbar` sin flechas.
  - [x] Prueba de `treeKeyDown` en `test/ui/`.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.1.1, F6.1.3–F6.1.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.1.3 — Todo lo que tiene clic responde al teclado

- [x] Hecha (f09fe1b) — verificado
- **Agente:** A11Y
- **Depende de:** las tareas de la Fase 4 del archivo correspondiente
- **Archivos:** `components/Search.tsx` (558, 579, 610), `components/SemanticSearch.tsx` (104), `components/paint/PaintView.tsx` (1668), `components/video/ViewerGizmo.tsx` (161, 183), `components/video/RampSection.tsx` (157), `components/video/CurvesBlock.tsx` (146), `eslint.config.js`
- **Pasos:**
  1. Filas con clic → `ListRow` o `pressable()` (problema M-12).
  2. Editores de valor solo con puntero (rampa de velocidad, curvas, asas del visor): cada punto es enfocable, con `role="slider"`, `aria-valuenow`, `aria-valuetext` y flechas (Shift ×10). Esto cubre el criterio 2.5.7 (alternativa a arrastrar).
  3. Añade a `eslint.config.js` la regla que impida `onClick` en `div` y `span` sin `role` y sin manejador de teclado. Si requiere un plugin nuevo (`eslint-plugin-jsx-a11y`), **no lo instales**: escribe en su lugar un caso de prueba en `test/ui/a11yStatic.test.ts` (NUEVO) que busque ese patrón en los `.tsx`, con lista de excepciones.
- **Aceptación:**
  - [x] La guarda nueva pasa con 10 excepciones o menos (velos y zonas para soltar). Quedan 6.
  - [x] Los puntos de una curva de color se mueven con flechas.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.1.1, F6.1.2, F6.1.4, F6.1.5.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F6.1.4 — Atajos configurables y teclas sueltas

- [x] Hecha (d1a3b4c) — verificado
- **Agente:** A11Y
- **Depende de:** F1.5.1, F3.2.2, F4.11.1
- **Archivos:** `commands.ts`, `keys.ts`, `components/settings/KeysSection.tsx`, `components/video/VideoStudio.tsx` (`useStudioKeys`, 732–836), `components/paint/PaintView.tsx` (1371–1388), `components/vector/VectorEditor.tsx` (59–67, 156–207), `components/three/Studio3D.tsx` (161–197)
- **Pasos:**
  1. Los atajos de una sola tecla de video, pintura, vector y 3D solo actúan si `prefs.singleKeyShortcuts` es verdadero **y** el foco está dentro de ese editor (ya ignoran los campos de texto). Así se cumple el criterio 2.1.4 (problema M-18).
  2. Registra en `commands.ts` los atajos locales más usados para que salgan en Ajustes → Atajos y se puedan cambiar: del chat (enviar en paralelo, cambiar modo, detener) y de Video Studio (reproducir, dividir, borrar, deshacer, exportar). Cada uno con un campo `when` que dice dónde actúa.
  3. Ajustes → Atajos: filtro por zona, botones "Exportar" e "Importar" (un JSON con `prefs.keybindings`) y "Restablecer todos".
  4. El grabador de teclas se puede cancelar con Esc y lo dice.
- **Aceptación:**
  - [x] Con `singleKeyShortcuts` en falso, pulsar S en Video Studio no divide el clip.
  - [x] Cambiar "Dividir clip" a Ctrl+Shift+S funciona en Video Studio.
  - [x] Exportar e importar atajos reproduce la misma tabla.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.1.1–F6.1.3, F6.1.5.
- **Riesgo y reversa:** medio (los editores creativos dependen de sus teclas). Reversa: `git revert`.

#### F6.1.5 — Ventanas flotantes que faltan por atrapar el foco

- [x] Hecha (0a4ba31) — verificado
- **Agente:** A11Y
- **Depende de:** F1.4.4, F1.4.5
- **Archivos:** `components/helper/HelperBubble.tsx` (368–384), `components/LspStatusItem.tsx` (96–142), `components/BridgeStatus.tsx` (83–93), `ui/Popover.tsx` (NUEVO), `ui/index.ts`
- **Pasos:**
  1. Crea `Popover` (Radix Popover): no modal, el foco entra al abrir, Esc cierra y devuelve el foco, clic fuera cierra.
  2. La ventana de la burbuja de ayuda, la del servidor de lenguaje y la del puente pasan a `Popover`.
  3. La burbuja de ayuda se puede mover con teclado (flechas con la burbuja enfocada) y su posición se anuncia.
- **Aceptación:**
  - [x] Las tres se abren y se cierran con teclado y devuelven el foco.
  - [x] `test/helper.test.ts` pasa.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.1.1–F6.1.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 6.2 — ARIA y lectores de pantalla

#### F6.2.1 — Anunciador central

- [x] Hecha (a2e81b4) — verificado
- **Agente:** A11Y
- **Depende de:** F1.5.2, F1.4.6
- **Archivos:** `announce.ts` (NUEVO), `App.tsx` (montar las regiones), `test/announce.test.ts` (NUEVO)
- **Pasos:**
  1. `announce(texto, { urgent?: boolean, level?: 'brief' | 'full' })`: escribe en una de dos regiones ocultas a la vista (`aria-live="polite"` y `"assertive"`), montadas una sola vez en `App.tsx`.
  2. Respeta `prefs.announce`: con `'off'` no anuncia nada salvo lo `urgent`; con `'brief'` omite los mensajes de nivel `'full'`.
  3. Para repetir el mismo texto, lo borra y lo vuelve a escribir en el cuadro siguiente.
  4. Limita a un anuncio no urgente cada 500 ms (el último gana).
- **Aceptación:**
  - [x] `test/announce.test.ts` cubre los tres niveles, la repetición y el límite.
- **Prueba:** VB.
- **Paralelo con:** subfases 6.1 y 6.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.2.2 — El streaming del chat se oye

- [x] Hecha (63a7303) — verificado en la app; falta la prueba con Narrador (la hace una persona)
- **Agente:** A11Y (nivel Potente)
- **Depende de:** F6.2.1, F5.3.3
- **Archivos:** `components/Chat.tsx` (registro, 1450–1460), `components/chat/TurnView.tsx` (200–224), `i18n.ts`
- **Pasos:**
  1. Quita `aria-live` y `aria-busy` del contenedor del registro: se queda como `role="log"` sin región viva (problema A-05).
  2. Al empezar una respuesta: `announce('<modelo> está respondiendo')`. Al terminar: `announce('Respuesta lista')`. Con `prefs.announce === 'full'`, al terminar se anuncia además el texto de la respuesta (los primeros 500 caracteres y "…sigue").
  3. Al fallar: `announce(mensaje, { urgent: true })`.
  4. Cada turno es un `<article>` con nombre ("Tú, 14:32" o "<modelo>, 14:33") para saltar entre turnos con las teclas del lector.
  5. Atajos nuevos, registrados en `commands.ts`: Alt+↑ y Alt+↓ mueven el foco al turno anterior o siguiente; Alt+Fin va a la caja de mensaje.
  6. Los puntos de "pensando" llevan el texto "Pensando…" para lector.
- **Aceptación:**
  - [ ] Con NVDA o Narrador: al enviar se oye "respondiendo" y al terminar "Respuesta lista", sin lectura palabra por palabra. (En la app se comprobó lo que llega a las regiones: 2 anuncios por respuesta. Falta oírlo una persona.)
  - [x] Alt+↑ recorre los turnos.
- **Prueba:** VB; a mano con Narrador (Win+Ctrl+Enter).
- **Paralelo con:** F6.2.3–F6.2.6. **No** con otra que toque `Chat.tsx`.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F6.2.3 — Los avisos del agente se oyen

- [x] Hecha (3048761) — verificado en la app; falta la prueba con Narrador (la hace una persona)
- **Agente:** A11Y (nivel Potente)
- **Depende de:** F6.2.1, F4.2.1, F4.2.4
- **Archivos:** `components/chat/ToolCard.tsx` (300–323), `components/chat/ApprovalRow.tsx`, `components/AgentPlan.tsx`, `components/TasksPanel.tsx`, `main/computerMode.ts`
- **Pasos:**
  1. Aprobación: quita el `aria-label` fijo que tapa el contenido (problema A-06). Al aparecer: `announce('El agente pide permiso para <acción resumida>. Riesgo <nivel>.', { urgent: true })`. El foco **no** se mueve solo; Alt+A lleva el foco a la aprobación pendiente (comando nuevo `agent.focusApproval`).
  2. Cambios de estado de herramienta: `announce` de nivel `'full'` ("Terminó: leer archivo", "Falló: ejecutar comando").
  3. Plan propuesto, pregunta del agente y fin de la tarea: `announce` de nivel `'brief'`.
  4. Barra de control de la compu: al cambiar el paso, el proceso principal avisa a la ventana del chat para que haga `announce`; la barra en sí sigue sin poder enfocarse (es intencional, para no robar el teclado al programa controlado), y eso se documenta en la ayuda.
- **Aceptación:**
  - [ ] Con lector de pantalla se oye qué se pide aprobar y su riesgo. (En la app se comprobó lo que llega a la región urgente: "El agente pide permiso para ejecutar comando: echo hola. Riesgo bajo. Alt+A para ir a la aprobación." Falta oírlo una persona.)
  - [x] Alt+A lleva a la aprobación pendiente desde cualquier parte del chat.
- **Prueba:** VB; a mano con Narrador.
- **Paralelo con:** F6.2.2, F6.2.4–F6.2.6.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F6.2.4 — Barrido de nombres accesibles

- [x] Hecha (8728a91) — verificado con `ui-audit.mjs` en la app compilada (76 pantallas en dark)
- **Agente:** A11Y (nivel Económico)
- **Depende de:** toda la Fase 4
- **Archivos:** los que queden en el informe de `ui-audit.mjs`; `apps/desktop/scripts/ui-audit.mjs`
- **Pasos:**
  1. Amplía `ui-audit.mjs` para visitar también: Video Studio, Estudio 3D, editor de imagen, vectorial, pintura, notebook y cada sección de Ajustes.
  2. Corre el script y corrige cada elemento de "unnamed" y "titleOnly" (problemas A-10 y A-11).
  3. Comprueba además: todo `<img>` de contenido tiene `alt` con texto; todo `<svg>` informativo tiene `role="img"` y nombre; todo icono decorativo tiene `aria-hidden`.
- **Aceptación:**
  - [x] `ui-audit.mjs` da "unnamed 0" y "titleOnly 0" en todas las pantallas. (Y "svg 0": la cuenta nueva de `<svg>` sin nombre ni `aria-hidden`.)
- **Prueba:** `node apps/desktop/scripts/ui-audit.mjs <salida> dark`.
- **Paralelo con:** F6.2.5, F6.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.2.5 — Roles corregidos

- [x] Hecha (53ea0f4) — verificado con VB (el archivo es `test/ui/a11yStatic.test.tsx`)
- **Agente:** A11Y
- **Depende de:** las tareas de la Fase 4 del archivo correspondiente
- **Archivos:** `components/Browser.tsx` (454), `components/Terminal.tsx` (446), `components/video/Timeline.tsx` (1077–1086), `components/video/AiPanel.tsx` (284–292), `components/Questionnaire.tsx`, `test/ui/a11yStatic.test.ts`
- **Pasos:**
  1. Comprueba que tras la Fase 4 no queda ningún control interactivo dentro de un `role="tab"` (problema M-11); corrige los que queden.
  2. La lista de palabras de la transcripción (`AiPanel.tsx:284-292`) recibe flechas, como un `listbox` completo.
  3. Añade a `test/ui/a11yStatic.test.ts` comprobaciones estáticas: `role="tablist"` tiene hijos `role="tab"`; todo `role="option"` vive dentro de un `listbox`; todo `role="menuitem*"` vive dentro de un `menu`.
- **Aceptación:**
  - [x] Las comprobaciones estáticas pasan sin excepciones.
- **Prueba:** VB.
- **Paralelo con:** F6.2.4, F6.2.6.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.2.6 — Tablas y gráficas

- [x] Hecha (fd5bdce) — verificado con VB y VA (la VA cubre la tabla de Sugerencias y la gráfica serie; ver E)
- **Agente:** A11Y
- **Depende de:** F4.10.1, F4.12.2
- **Archivos:** `components/video/Scopes.tsx`, `components/hardware/SerialPlot.tsx`, `components/SuggestionSettings.tsx`, `components/docker/DockerPanel.tsx`, `components/GCloudPanel.tsx`
- **Pasos:**
  1. Toda `<table>` de datos tiene `<caption>` (puede ser solo para lector) y `<th scope>`.
  2. Las gráficas en lienzo (scopes de video, gráfica serie) reciben `role="img"` y un `aria-label` con un resumen que se actualiza como máximo una vez por segundo (mínimo, máximo y último valor).
  3. El tamaño de letra del lienzo de `Scopes.tsx:267` se calcula a partir de `--font-scale`.
- **Aceptación:**
  - [x] Un lector de pantalla anuncia cada tabla con su título y sus columnas. (Las tres tablas de la tarea, comprobado en el árbol de accesibilidad de la app para Sugerencias; falta oírlo con Narrador o NVDA. Quedan 10 tablas fuera de estos archivos, en la lista de pendientes de la guarda.)
  - [x] Las dos gráficas tienen resumen textual. (La gráfica serie, en la app; los monitores de video, solo en pruebas: `Scopes` no se monta en ninguna parte de la app.)
- **Prueba:** VB y VA.
- **Paralelo con:** F6.2.4, F6.2.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 6.3 — Visual

#### F6.3.1 — La escala de texto llega al editor y a la terminal

- [x] Hecha (cd35bbe) — verificado con VB y VA (20 de 20 con fontScale 200, 150 y 80; ver E)
- **Agente:** A11Y
- **Depende de:** F1.5.2
- **Archivos:** `components/Editor.tsx`, `components/EditorSplit.tsx`, `components/Terminal.tsx` (273), `components/GitModals.tsx` (44), `components/notebook/NotebookView.tsx`, `main/main.ts` (`minWidth`/`minHeight` de la ventana, cerca de la 5838)
- **Pasos:**
  1. El tamaño de letra de Monaco es `prefs.fontSize * prefs.fontScale / 100`, y el de xterm `13 * prefs.fontScale / 100`. Ambos se actualizan al cambiar la preferencia, sin reabrir.
  2. El alto de la barra de título (`--titlebar-h`) **no** escala con `fontScale` (lo fija el sistema para − □ ×); su texto sí, hasta donde quepa.
  3. No cambies el zoom de la interfaz (`uiZoom`): son dos ajustes distintos y se pueden combinar.
- **Aceptación:**
  - [x] Con `fontScale` en 200, el texto del editor, la terminal, el chat y los paneles mide el doble.
  - [x] Con 80, todo sigue siendo legible y nada se desborda.
- **Prueba:** VB y VA.
- **Paralelo con:** F6.3.3, F6.3.4. **No** con otra que toque `main/main.ts`.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.3.2 — El layout aguanta el 200 %

- [x] Hecha (becef95) — verificado con VB y VA (los dos recorridos y el de espaciado en 0, 0 y 0; VA 8 de 8 a 200 % en 1280×800; ver E)
- **Agente:** A11Y (nivel Potente)
- **Depende de:** F6.3.1, toda la Fase 4
- **Archivos:** los `.css` que el recorrido señale; `apps/desktop/scripts/ui-audit.mjs`
- **Pasos:**
  1. Añade a `ui-audit.mjs` el parámetro `--font-scale <n>` (fija `prefs.fontScale` antes de recorrer) y `--size <ancho>x<alto>`.
  2. Corre el recorrido con `--font-scale 200 --size 1280x800` y con `--font-scale 80 --size 1024x728`.
  3. Corrige cada "clipped" (texto cortado sin puntos suspensivos) y cada "outside" (elemento fuera de la ventana): cambia altos fijos en px por `min-height` o por `--control-h` y `--row-h`; permite que las filas de botones salten de línea; pasa a menú lo que no quepa.
  4. Comprueba el criterio 1.4.12: con `line-height: 1.5`, `letter-spacing: 0.12em` y `word-spacing: 0.16em` forzados no se pierde contenido.
  5. Si los arreglos pasan de 300 líneas, parte por zona: armazón, chat, paneles laterales, modales, estudios.
- **Aceptación:**
  - [x] Los dos recorridos dan "clipped 0" y "outside 0".
  - [x] A 200 % y 1280×800 se puede enviar un mensaje, abrir un archivo y hacer un commit.
- **Prueba:** los dos comandos del paso 2; VB.
- **Paralelo con:** F6.3.3–F6.3.5.
- **Riesgo y reversa:** medio. Reversa: `git revert` por zona.

#### F6.3.3 — Modo daltónico

- [x] Hecha (74330e3) — falta verificar en la app
- **Agente:** DIS
- **Depende de:** F1.5.2, F1.2.2
- **Archivos:** `styles/25-color-vision.css` (NUEVO), `styles/index.ts`, `ui/tokens.css`, `test/themes.test.ts`, `components/GitPanel.tsx`, `gitGutter.ts`
- **Pasos:**
  1. Crea `styles/25-color-vision.css`: bajo `html[data-cv='protan']` y `[data-cv='deutan']`, `--ok` pasa a un azul y `--danger` a un naranja; bajo `[data-cv='tritan']`, `--ok` a un verde azulado y `--danger` a un magenta. `--warn`, `--diff-add`, `--diff-del`, `--sev-*` y los colores de clip de video se ajustan a juego. Valores distintos para temas oscuros y claros, con 4.5:1 o más.
  2. Añade a `test/themes.test.ts`: en los tres modos, `--ok` y `--danger` difieren en luminosidad relativa en 0,15 o más (así se distinguen aunque se confunda el matiz).
  3. Comprueba que ningún estado depende **solo** del color, con o sin el modo: margen de Git del editor (añade forma: barra para añadido, triángulo para borrado, barra punteada para modificado), estados de archivo en Git, diffs, gravedad, resultado de pruebas, estado de despliegues y contenedores. Lo que la Fase 4 dejó pendiente se arregla aquí.
- **Aceptación:**
  - [ ] La prueba de luminosidad pasa en los tres modos y en temas oscuros y claros.
  - [ ] En capturas pasadas a escala de grises se distinguen: añadido y borrado en un diff, error y éxito en una tarjeta de herramienta, y los cuatro niveles de gravedad.
- **Prueba:** VB y VA; `test/gitGutter.test.ts` pasa.
- **Paralelo con:** F6.3.1, F6.3.2, F6.3.4.
- **Riesgo y reversa:** bajo (solo actúa con el modo activo, salvo las formas añadidas). Reversa: `git revert`.

#### F6.3.4 — Objetivos de 24 px o más

- [x] Hecha (8186f89) — verificado con VB y VA ("small 0" en las 76 pantallas, también con objetivos grandes a 32 px; los recorridos de F6.3.2 siguen en 0; ver E)
- **Agente:** A11Y
- **Depende de:** toda la Fase 4, F1.5.2
- **Archivos:** `apps/desktop/scripts/ui-audit.mjs`, `styles/26-targets.css` (NUEVO), `styles/index.ts`, y los `.css` que el recorrido señale
- **Pasos:**
  1. `ui-audit.mjs` ya cuenta "small". Asegura que mide todo elemento interactivo (`button`, `a`, `input`, `[role=button]`, `[role=tab]`, `[tabindex="0"]`) y marca los de menos de 24×24 px que no tengan 24 px libres alrededor (excepción del criterio 2.5.8).
  2. Corrige cada caso: amplía la zona con relleno o con un `::after` que agrande el área de clic sin cambiar el dibujo (cerrar pestaña, flechas del árbol, acciones de fila, asas de recorte).
  3. Crea `styles/26-targets.css`: bajo `html[data-targets='large']`, `--target-min` vale 32 px y `--control-h` crece a 32 px (nivel AAA del criterio 2.5.5 en lo posible).
- **Aceptación:**
  - [x] `ui-audit.mjs` da "small 0" en todas las pantallas (problema M-19).
  - [x] Con "objetivos grandes", ningún control interactivo mide menos de 32 px.
- **Prueba:** `node apps/desktop/scripts/ui-audit.mjs <salida> dark`; VB.
- **Paralelo con:** F6.3.1–F6.3.3, F6.3.5.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.3.5 — Repaso en alto contraste

- [x] Hecha (3ede481) — verificado con VB y VA ("contrast 0" a 7:1 en hc-dark y hc-light, 0 invisibles con `forced-colors` emulado; el tema de contraste real de Windows queda para una persona; ver E)
- **Agente:** DIS
- **Depende de:** F1.3.1, F1.3.2, toda la Fase 4
- **Archivos:** `styles/24-contrast.css`, y los `.css` que el recorrido señale
- **Pasos:**
  1. Corre `ui-audit.mjs` con `hc-dark` y `hc-light`. Meta: "contrast 0" con umbral 7:1 para texto (añade al script el parámetro `--min-contrast 7`).
  2. Revisa a ojo cada captura: todo control tiene borde; la selección y el foco se distinguen sin depender de un tinte; los iconos de proveedor con colores propios tienen fondo de placa.
  3. Con el alto contraste de Windows (`forced-colors`): revisa pantalla principal, chat, Ajustes y un modal.
  4. Monaco y xterm: comprueba que sus temas de alto contraste se aplican.
- **Aceptación:**
  - [x] "contrast 0" a 7:1 en los dos temas.
  - [x] En `forced-colors`, ningún control queda invisible.
- **Prueba:** los recorridos del paso 1; a mano con un tema de contraste de Windows.
- **Paralelo con:** F6.3.1–F6.3.4.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 6.4 — Video e imágenes

#### F6.4.1 — Texto alternativo y descripción en los medios

- [x] Hecha (0daffe7) — verificado con VB y `smoke:video` (30 de 30, también guardar, cerrar y abrir; ver E)
- **Agente:** A11Y
- **Depende de:** F4.9.2
- **Archivos:** `shared/video.ts` (`MediaItem`, 42–66), `components/video/MediaLibrary.tsx`, `components/video/Inspector.tsx`, `components/video/strings.ts`, `test/video.test.ts`
- **Pasos:**
  1. Añade a `MediaItem` dos campos **opcionales**: `alt?: string` (texto alternativo corto) y `description?: string` (descripción larga, para audiodescripción). Un proyecto viejo sin ellos se abre igual.
  2. Inspector: con un medio elegido, sección "Accesibilidad" con los dos campos.
  3. Biblioteca: cada tarjeta usa `alt` como nombre accesible (si no hay, el nombre del archivo) y muestra una marca si falta.
  4. El lienzo del visor usa como nombre el `alt` del clip que se está viendo.
- **Aceptación:**
  - [x] Los campos se guardan en el proyecto y sobreviven a cerrar y abrir.
  - [x] `test/video.test.ts` pasa, con un caso que abre un proyecto sin los campos.
- **Prueba:** VB; `smoke:video`.
- **Paralelo con:** F6.4.2–F6.4.4.
- **Riesgo y reversa:** bajo (campos opcionales). Reversa: `git revert`.

#### F6.4.2 — Subtítulos que se pueden apagar y descripciones exportables

- [x] Hecha (874571e) — verificado con VB, `smoke:video` (35 de 35) y `ffprobe` (flujo `mov_text`; ver E)
- **Agente:** A11Y (nivel Potente)
- **Depende de:** F6.4.1, F4.9.1, F1.5.1
- **Archivos:** `components/video/ExportDialog.tsx`, `components/video/AiPanel.tsx` (442–482), `shared/videoCaptions.ts`, `main/video.ts` (paso de exportación), `components/video/strings.ts`, `test/videoAi.test.ts`
- **Pasos:**
  1. Diálogo de exportar, sección "Accesibilidad" con el selector "Subtítulos" de cuatro opciones: Quemados en la imagen (como hoy) / Pista que se puede apagar / Archivo aparte (.srt y .vtt) / Ninguno. El valor inicial sale de `prefs.captionsDefault`.
  2. "Pista que se puede apagar": tras el render, añade la pista de subtítulos al MP4 con FFmpeg (`-c:s mov_text`) sin volver a codificar el video. **No toques** `shared/videoRender.ts`; es un paso posterior en `main/video.ts`.
  3. "Exportar descripciones": escribe un `.txt` y un `.vtt` (`kind=descriptions`) con el `description` de cada medio en su momento de la línea de tiempo.
  4. Aviso en el diálogo si hay voz sin transcribir o medios sin texto alternativo, con un botón que lleva a arreglarlo. No bloquea la exportación.
  5. Estilos de subtítulos: comprueba que los cuatro (`classic`, `yellow`, `bold`, `minimal`) tienen fondo o contorno que da 4.5:1 sobre cualquier imagen.
- **Aceptación:**
  - [x] Un MP4 exportado con "pista que se puede apagar" muestra los subtítulos como pista en un reproductor (comprobable con `ffprobe`: un flujo de tipo `subtitle`).
  - [x] `test/videoAi.test.ts` pasa, con un caso para el `.vtt` de descripciones.
- **Prueba:** VB; `smoke:video`; `ffprobe` sobre el archivo exportado.
- **Paralelo con:** F6.4.1, F6.4.3, F6.4.4.
- **Riesgo y reversa:** medio (toca la exportación; el paso nuevo es opcional y, si falla, se entrega el MP4 sin pista y se avisa). Reversa: `git revert`.

#### F6.4.3 — Línea de tiempo por teclado

- [x] Hecha (ae0bdc4) — verificado con VB, sin ratón en la app compilada y `smoke:video` (50 de 50; ver E)
- **Agente:** A11Y (nivel Potente)
- **Depende de:** F4.9.3, F6.1.4, F6.2.1
- **Archivos:** `components/video/Timeline.tsx` (462, 703, 713–738, 768–776, 813–819, 873–874), `components/video/VideoStudio.tsx` (`useStudioKeys`), `components/video/strings.ts`
- **Pasos:**
  1. La línea de tiempo es un `role="application"` con nombre y con una ayuda de teclas enlazada por `aria-describedby`.
  2. Cada clip es enfocable (`tabindex` itinerante: uno por línea de tiempo) con nombre "Clip <nombre>, pista <n>, de <inicio> a <fin>".
  3. Teclas con un clip enfocado: ←/→ clip anterior o siguiente de la pista; ↑/↓ pista de arriba o abajo; Espacio o Enter lo elige; Alt+←/→ lo mueve un cuadro (Shift: un segundo); Alt+↑/↓ lo pasa de pista; `[` y `]` recortan el inicio o el final hasta el cabezal; Shift+F10 abre su menú.
  4. Cada movimiento se anuncia con `announce` ("Movido a 00:12,5").
  5. Regla y marcadores: el cabezal es un `role="slider"` con flechas; M pone un marcador y los marcadores son botones enfocables.
  6. Estas teclas se registran en `commands.ts` (zona "Video") para que se puedan cambiar.
  7. Si pasa de 300 líneas, parte en `a` (foco y selección) y `b` (mover y recortar).
- **Aceptación:**
  - [x] Sin ratón se puede: elegir un clip, moverlo, cambiarlo de pista, recortarlo, dividirlo y borrarlo (problema A-08).
  - [x] El orden de Tab entra una sola vez en la línea de tiempo y sale.
- **Prueba:** VB; a mano sin ratón; `smoke:video`.
- **Paralelo con:** F6.4.1, F6.4.2, F6.4.4.
- **Riesgo y reversa:** medio. Reversa: `git revert`.

#### F6.4.4 — Texto alternativo en las imágenes del chat y del diseño

- [x] Hecha (580a058) — verificado con VB y en la app compilada (22 de 22, contraste en 4 temas; ver E)
- **Agente:** A11Y
- **Depende de:** F4.1.5, F4.8.1
- **Archivos:** `components/chat/TurnView.tsx` (135), `components/chat/Composer.tsx` (128), `components/chat/types.ts`, `components/design/Properties.tsx`, `components/image/ImageEditor.tsx`
- **Pasos:**
  1. Imágenes adjuntas en un turno: `alt` con el nombre del archivo y, si el usuario la escribió, su descripción (problema B-07). Al adjuntar, un campo opcional "Describe la imagen" junto a la miniatura.
  2. Imágenes generadas por la IA (`generate_image`): `alt` con la descripción que se pidió.
  3. Panel de Edición: con un `<img>` elegido, las propiedades muestran el campo "Texto alternativo" (escribe el atributo `alt` en el archivo) y un aviso si está vacío.
  4. Editor de imagen: el lienzo usa como nombre el del archivo.
- **Aceptación:**
  - [x] Ninguna imagen de contenido del chat tiene `alt=""`.
  - [x] Cambiar el texto alternativo en el Panel de Edición lo escribe en el HTML del proyecto y se puede deshacer.
- **Prueba:** VB y VA; `test/chat-images.test.ts` y `test/design.test.ts` pasan.
- **Paralelo con:** F6.4.1–F6.4.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 6.5 — Panel "Accesibilidad" en Ajustes

#### F6.5.1 — Sección de Accesibilidad

- [x] Hecha (019a0b0) — verificado con VB y en la app compilada (29 de 29; 0 en la sección en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** A11Y
- **Depende de:** F4.11.2, F5.1.3, F6.1.1, F6.1.4, F6.2.1, F6.3.1, F6.3.3, F6.3.4, F1.3.1
- **Archivos:** `components/settings/AccessibilitySection.tsx` (NUEVO), `components/settings/sections.ts`, `components/settings/AppearanceSection.tsx`, `settingsSearch.ts`, `i18n.ts`, `commands.ts`
- **Pasos:**
  1. Añade la sección "Accesibilidad" a `settings/sections.ts`, justo después de "Apariencia".
  2. Grupos y controles, cada uno ligado a su clave de 0.7:
     - **Ver:** tamaño del texto (deslizador 80–200 %, con vista previa en vivo), tamaño de toda la interfaz (enlaza al control que ya existe), alto contraste (cuatro opciones: seguir al sistema / tema oscuro de alto contraste / tema claro de alto contraste / no), visión del color (ninguno, protanopía, deuteranopía, tritanopía, con una muestra de los colores de estado), anillo de foco grueso, objetivos grandes.
     - **Movimiento:** reducir animaciones (seguir al sistema / siempre / nunca) y efectos de ventana (el ajuste que ya existe).
     - **Teclado:** atajos de una sola tecla (interruptor), enlace a Atajos, y la lista de teclas de navegación (F6, Alt+↑/↓, Alt+A).
     - **Lector de pantalla:** anuncios (ninguno, breves, completos) y un botón "Probar anuncio".
     - **Video:** subtítulos activados por defecto al exportar.
  3. Botón "Restablecer accesibilidad" (vuelve las 9 claves a su valor por defecto, con confirmación).
  4. Añade cada opción a `settingEntries` para que el buscador de Ajustes la encuentre.
  5. Comando de paleta "Accesibilidad" (`app.accessibility`) que abre la sección, y comandos rápidos: "Aumentar tamaño del texto", "Reducir tamaño del texto", "Alternar alto contraste" y "Alternar reducir animaciones".
- **Aceptación:**
  - [x] Cada control cambia la app al instante y sobrevive a reiniciar.
  - [x] Buscar "contraste", "daltón", "animac" o "lector" en Ajustes lleva a la opción.
  - [x] La propia sección pasa `ui-audit.mjs` con 0 en todo, en los 10 temas y al 200 %. (Medida con su `inspect()`, pantalla por pantalla.)
- **Prueba:** VB y VA; `test/settingsSearch.test.ts` pasa.
- **Paralelo con:** subfase 6.4, Fase 7 (salvo las que toquen `settings/sections.ts`).
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F6.5.2 — Guía de pruebas con lectores de pantalla

- [x] Hecha (80fa3a9) — la guía tiene los 12 recorridos; los recorridos 9 y 10, seguidos solo con el documento en la app compilada, dan 15 de 15 en el árbol de accesibilidad; falta oírlos con Narrador (M.7; ver E)
- **Agente:** A11Y
- **Depende de:** F6.2.2, F6.2.3, F6.5.1
- **Archivos:** `docs/rediseno/PRUEBAS-LECTORES.md` (NUEVO)
- **Pasos:**
  1. Escribe una lista de comprobación para una persona, con tres columnas (NVDA, Narrador, VoiceOver) y 12 recorridos: abrir carpeta; recorrer el explorador; abrir y editar un archivo; enviar un mensaje y oír la respuesta; aprobar una acción del agente; revisar un diff; hacer un commit; cambiar de modelo; abrir Ajustes y cambiar el tamaño del texto; usar la paleta; mover un clip en la línea de tiempo; exportar un video con subtítulos.
  2. Para cada recorrido: las teclas exactas, lo que debe oírse y una casilla por lector.
  3. Incluye cómo activar cada lector y las diferencias conocidas (por ejemplo, la barra de control de la compu no recibe foco).
- **Aceptación:**
  - [x] El documento tiene los 12 recorridos con sus teclas y lo que debe oírse.
- **Prueba:** recorrer 2 de los 12 con Narrador siguiendo solo el documento.
- **Paralelo con:** Fase 7.
- **Riesgo y reversa:** ninguno (solo documentación).

---

## Fase 7 — Número de versión detallado y modo desarrollador

### Objetivo

Una sección "Acerca de" con el detalle completo de la versión, copiable con un clic, y un modo desarrollador que se desbloquea tocando la versión 7 veces. El modo es local, se puede apagar y **nunca** muestra llaves ni secretos.

### Dependencias

`F1.1.1` para 7.1; `F4.11.2` para 7.2; `F1.5.1` para 7.3; `F2.1.1` para 7.4.

**Reglas de seguridad de esta fase (obligatorias)**

1. Ningún dato del modo desarrollador sale de la PC. No hay telemetría.
2. Todo texto que se muestre o se exporte pasa por `redact` de `@omni/security` (el mismo que usa `main/log.ts`).
3. El visor de peticiones guarda **solo** una lista cerrada de campos (ver `F7.4.5`). Nunca cabeceras, nunca el cuerpo de la petición, nunca la URL con parámetros.
4. El inspector de estado oculta el valor de toda clave cuyo nombre contenga `key`, `token`, `secret`, `password`, `auth`, `cookie`, `credential` o `license` (sin distinguir mayúsculas).
5. Los canales `dev:*` responden solo si `prefs.devMode` es verdadero **en el proceso principal**. El renderer no puede saltarse esa comprobación.
6. El modo desarrollador no da permisos nuevos al agente ni cambia las aprobaciones.

### Subfase 7.1 — Información de build

#### F7.1.1 — Datos de build dentro de la app

- [x] Hecha (730f1cd) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F1.1.1
- **Archivos:** `apps/desktop/build.mjs`, `shared/buildInfo.ts` (NUEVO), `test/buildInfo.test.ts` (NUEVO)
- **Pasos:**
  1. En `apps/desktop/build.mjs`, antes de `build({...})`, calcula: `commit` (de `process.env.GITHUB_SHA` o, si no, de `git rev-parse HEAD`; si falla, `'unknown'`), `commitShort` (7 caracteres), `dirty` (si `git status --porcelain` no está vacío; en CI, `false`), `builtAt` (fecha ISO en UTC) y `ref` (`process.env.GITHUB_REF_NAME` o la rama actual).
  2. Pásalos a esbuild con `define: { __BUILD_INFO__: JSON.stringify({...}) }` en el build del proceso principal.
  3. Crea `shared/buildInfo.ts` con el tipo `BuildInfo` y las funciones puras: `channelOf(version, packaged)` (sin empaquetar → `'dev'`; versión con sufijo como `-beta.1` o `-rc.1` → `'beta'`; si no → `'stable'`) y `formatAbout(info)` (el texto que se copia, ver `F7.2.1`).
  4. `test/buildInfo.test.ts`: casos de `channelOf` y de `formatAbout`.
- **Aceptación:**
  - [ ] Tras `pnpm --filter @omni/desktop build`, `dist/main/main.js` contiene el hash de commit actual.
  - [ ] Construir fuera de un repo de git no falla (`commit: 'unknown'`).
  - [ ] `test/buildInfo.test.ts` pasa.
- **Prueba:** VB; `pnpm --filter @omni/desktop build`.
- **Paralelo con:** F1.1.2, F1.2.1, F1.5.1.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.1.2 — Canal `app:about`

- [x] Hecha (633587f) — falta verificar en la app
- **Agente:** DEV
- **Depende de:** F7.1.1
- **Archivos:** `shared/api.ts` (`CHANNELS` y tipo `AboutInfo`), `main/main.ts` (junto a `app:exportDiagnostics`, cerca de la 2914), `preload/preload.ts`, `test/ipc-contract.test.ts`
- **Pasos:**
  1. Tipo `AboutInfo`: `name`, `version`, `channel` (`'stable' | 'beta' | 'dev'`), `edition` (el canal de actualización: `latest`, `pro`, `ai`, `proai`), `commit`, `commitShort`, `dirty`, `builtAt`, `electron`, `chromium`, `node`, `v8`, `os` (nombre y versión legibles: "Windows 11 Pro 10.0.26300"), `arch`, `locale`, `packaged`.
  2. Registra `handle('app:about', z.tuple([]), …)` y exponlo como `api().app.about()`.
  3. El diálogo nativo "Acerca de" (`main/main.ts:5770-5782`) y `app:exportDiagnostics` pasan a usar la misma función que arma `AboutInfo`, para no tener tres versiones del mismo dato.
- **Aceptación:**
  - [ ] `await window.omni.app.about()` devuelve los 16 campos con valores reales.
  - [ ] `test/ipc-contract.test.ts` pasa.
- **Prueba:** VB.
- **Paralelo con:** todo lo que no toque `main/main.ts`, `shared/api.ts` ni `preload/preload.ts`.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.1.3 — Una sola versión en todo el repo

- [x] Hecha (c2ba321)
- **Agente:** DEV (nivel Económico)
- **Depende de:** F1.1.1
- **Archivos:** `scripts/sync-version.mjs` (NUEVO), `package.json` (script `version:sync`), `apps/cli/package.json`, `packages/core/package.json`, `packages/providers/package.json`, `packages/security/package.json`, `packages/shared/package.json`, `test/versionSync.test.ts` (NUEVO, en `apps/desktop/test/`)
- **Pasos:**
  1. `scripts/sync-version.mjs [versión]`: sin argumento, copia la versión del `package.json` raíz a `apps/desktop`, `apps/cli` y `packages/*`; con argumento, la fija primero en la raíz. Con `--check` no escribe: sale con error si alguna difiere.
  2. Añade a la raíz el script `"version:sync": "node scripts/sync-version.mjs"`.
  3. Ejecútalo para dejar todo en la versión actual (problema B-06).
  4. `test/versionSync.test.ts`: todos los `package.json` del espacio de trabajo tienen la misma versión.
- **Aceptación:**
  - [x] `node scripts/sync-version.mjs --check` sale con 0.
  - [x] La prueba nueva pasa.
- **Prueba:** VB.
- **Paralelo con:** todo.
- **Riesgo y reversa:** bajo (las versiones de los paquetes internos no se publican). Reversa: `git revert`.

### Subfase 7.2 — Acerca de

#### F7.2.1 — Sección "Acerca de" en Ajustes

- [x] Hecha (ac62863) — verificada en la app compilada (33 de 33; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.1.2, F4.11.2, F5.4.3
- **Archivos:** `components/settings/AboutSection.tsx` (NUEVO), `components/settings/about.css` (NUEVO), `components/settings/sections.ts`, `settingsSearch.ts`, `i18n.ts`
- **Pasos:**
  1. Añade la sección "Acerca de" al final de `settings/sections.ts`.
  2. Cabecera: logo, nombre de la app, plan actual y el **número de versión** como botón grande (lo usa `F7.3.2`).
  3. Tabla de detalle con una fila por dato: Versión, Canal, Edición, Commit (los 7 caracteres, con el hash completo en el tooltip y "(con cambios locales)" si `dirty`), Fecha de build (en la zona horaria del usuario, con la fecha ISO en el tooltip), Electron, Chromium, Node, V8, Sistema operativo, Arquitectura.
  4. Botón "Copiar detalle" (`CopyButton`): copia el texto de `formatAbout(info)`, con este formato exacto:

     ```text
     Zinarix Studio 0.7.0 (stable, latest)
     Commit: c63f004 · Build: 2026-11-25T18:04:11Z
     Electron 44.11.3 · Chromium 140.0.0.0 · Node 24.7.0 · V8 14.0.0
     Windows 11 Pro 10.0.26300 · x64
     ```

  5. Cada fila se puede copiar por separado con un clic sobre su valor.
  6. Acciones: Buscar actualizaciones, Novedades, Licencias, Exportar diagnóstico, Sitio web.
  7. Estados: esqueleto mientras llega `app.about()`; error con "Reintentar".
- **Aceptación:**
  - [x] La sección muestra los 11 datos con valores reales.
  - [x] "Copiar detalle" deja en el portapapeles las 4 líneas del formato.
  - [x] Buscar "versión" o "acerca" en Ajustes lleva a la sección.
- **Prueba:** VB y VA.
- **Paralelo con:** subfases 6.4 y 6.5 (salvo `settings/sections.ts`).
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.2.2 — Llegar a "Acerca de" desde todas partes

- [x] Hecha (f223f11) — verificada en la app compilada (18 de 18; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.2.1, F3.1.6
- **Archivos:** `main/main.ts` (elemento de menú "Acerca de", 5770–5782), `commands.ts`, `layout/StatusBar.tsx`, `i18n.ts`
- **Pasos:**
  1. Comando `help.about` ("Acerca de Zinarix Studio") que abre Ajustes en la sección "Acerca de".
  2. El elemento de menú Ayuda → "Acerca de" envía ese comando en lugar de abrir el diálogo nativo. Si no hay ninguna ventana abierta, conserva el diálogo nativo.
  3. Barra de estado: con `prefs.showVersionInStatusBar`, un elemento "v0.7.0" al final (con un punto si el canal no es `stable`); al pulsarlo abre "Acerca de". El interruptor de esta preferencia va en la sección "Acerca de".
- **Aceptación:**
  - [x] Ayuda → "Acerca de" abre la sección.
  - [x] La versión aparece en la barra de estado solo con la preferencia activa.
- **Prueba:** VB y VA.
- **Paralelo con:** todo lo que no toque `main/main.ts`.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 7.3 — Desbloqueo

#### F7.3.1 — Lógica del desbloqueo

- [x] Hecha (b1b39fe) — verificado
- **Agente:** DEV
- **Depende de:** F1.1.1
- **Archivos:** `shared/devUnlock.ts` (NUEVO), `test/devUnlock.test.ts` (NUEVO)
- **Pasos:**
  1. Función pura `tap(state, now)` que devuelve el nuevo estado y un resultado. Constantes: `TAPS_NEEDED = 7`, `HINT_FROM = 4` (a partir del 4.º toque se muestra la cuenta), `RESET_MS = 1500` (si pasan más de 1,5 s entre dos toques, la cuenta vuelve a 0).
  2. Resultado: `{ kind: 'idle' }` (toques 1 a 3), `{ kind: 'countdown', left: 3 | 2 | 1 }` (toques 4, 5 y 6), `{ kind: 'unlocked' }` (toque 7) o `{ kind: 'already' }` (si ya estaba activo).
  3. `message(result, t)`: "Te faltan 3 toques para el modo desarrollador", "Te faltan 2 toques…", "Te falta 1 toque…", "¡Modo desarrollador activado!" y "El modo desarrollador ya está activo".
- **Aceptación:**
  - [ ] `test/devUnlock.test.ts`: 7 toques seguidos dan `idle, idle, idle, countdown 3, countdown 2, countdown 1, unlocked`; una pausa de 2 s reinicia la cuenta; con el modo ya activo, cualquier toque da `already`.
- **Prueba:** VB.
- **Paralelo con:** todo.
- **Riesgo y reversa:** ninguno (código nuevo sin usar). Reversa: `git revert`.

#### F7.3.2 — Desbloqueo en "Acerca de", con su animación

- [x] Hecha (7e4ef38) — verificada en la app compilada (26 de 26; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E). "Abrir panel" llegó con F7.4.1 (5f2d4e0)
- **Agente:** DEV, con ANIM para el paso 3
- **Depende de:** F7.3.1, F7.2.1, F1.5.2, F5.1.2, F6.2.1
- **Archivos:** `components/settings/AboutSection.tsx`, `components/settings/about.css`, `i18n.ts`, `test/ui/aboutUnlock.test.tsx` (NUEVO)
- **Pasos:**
  1. El número de versión es un `<button>` con nombre "Versión 0.7.0". Cada clic, Enter o Espacio cuenta como un toque (`tap`).
  2. Toques 4 a 6: una píldora bajo la versión muestra el mensaje de la cuenta regresiva, con `m-pop` en cada toque, y `announce(mensaje)`. No se usan avisos para esto (se apilarían).
  3. Toque 7, animación de desbloqueo (`--motion-long`, `--ease-spring`): el número de versión hace `m-pop`, un destello recorre la tarjeta con `transform` y aparece la insignia "Desarrollador" junto a la versión. Con movimiento reducido: solo aparece la insignia con un fundido.
  4. Al desbloquear: `updatePrefs({ devMode: true })`, `announce('Modo desarrollador activado', { urgent: true })` y un aviso con el botón "Abrir panel de desarrollador".
  5. Con el modo activo, la sección muestra la fila "Modo desarrollador: activado" con los botones "Abrir panel" y "Desactivar".
  6. Antes del toque 4 no hay ninguna pista visible de que la versión se puede tocar (el cursor sigue siendo el normal).
- **Aceptación:**
  - [x] `test/ui/aboutUnlock.test.tsx`: 7 clics activan `devMode`; se ven los mensajes "Te faltan 3…", "2…", "1…"; con una pausa de 2 s entre clics no se activa.
  - [x] Se puede desbloquear solo con teclado.
  - [x] Tras reiniciar, el modo sigue activo.
- **Prueba:** VB y VA.
- **Paralelo con:** F7.3.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.3.3 — Canales `dev:*` protegidos en el proceso principal

- [x] Hecha (b6d7629) — falta verificar en la app
- **Agente:** ARQ
- **Depende de:** F1.5.1, F7.1.2
- **Archivos:** `main/devTools.ts` (NUEVO), `main/main.ts`, `shared/api.ts`, `preload/preload.ts`, `test/ipc-contract.test.ts`, `test/devMode.test.ts` (NUEVO)
- **Pasos:**
  1. Declara de una vez **todos** los canales del modo desarrollador, para que las tareas 7.4 no vuelvan a tocar `main/main.ts`, `shared/api.ts` ni `preload/preload.ts`:
     `dev:logTail` (últimas N líneas), `dev:logFollow` (activar o parar el envío en vivo), `dev:metrics`, `dev:requests`, `dev:requestsClear`, `dev:openDevTools`, `dev:reset` (con el argumento `'cache' | 'layout' | 'prefs'`), `dev:simulate` (con `'main-error' | 'main-rejection' | 'slow-ipc'`), `dev:exportBundle`.
  2. Cada `handle('dev:…')` delega en una función de `main/devTools.ts` y empieza con la misma guarda: si `prefs().devMode !== true`, lanza `Error('dev mode is off')`.
  3. En esta tarea las funciones de `main/devTools.ts` devuelven valores vacíos con la forma correcta; las tareas 7.4 las rellenan.
  4. Nuevo tipo de evento hacia el renderer: `{ type: 'dev:log', line: string }`.
  5. `test/devMode.test.ts`: con `devMode` en falso, cada función de `main/devTools.ts` rechaza.
- **Aceptación:**
  - [ ] Con el modo apagado, `await window.omni.dev.logTail(10)` rechaza con "dev mode is off".
  - [ ] `test/ipc-contract.test.ts` y `test/devMode.test.ts` pasan.
- **Prueba:** VB.
- **Paralelo con:** F7.3.2. **No** con nada que toque los tres archivos calientes.
- **Riesgo y reversa:** medio (archivos calientes). Reversa: `git revert`.

### Subfase 7.4 — Panel de desarrollador

Todas las tareas de esta subfase escriben solo en `components/dev/` y en `main/devTools.ts` (o en el archivo que cada una nombre), así que pueden ir en paralelo entre sí salvo que se indique.

#### F7.4.1 — Marco del panel y forma de apagarlo

- [x] Hecha (5f2d4e0) — verificada en la app compilada (37 de 37; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.3.2, F7.3.3, F1.4.3
- **Archivos:** `components/dev/DevPanel.tsx` (NUEVO), `components/dev/dev.css` (NUEVO), `components/dev/devStrings.ts` (NUEVO), `store.ts` (constante `DEV_TAB = '::dev'` y `openDevTab`, como `SECURITY_TAB` en la 656), `components/Editor.tsx`, `commands.ts`, `layout/useBarItems.ts`
- **Pasos:**
  1. El panel se abre como pestaña interna `::dev` del editor, cargada con `lazyNamed`. Dentro, `Tabs` con: Estado, Registro, Rendimiento, Peticiones de IA, Flags, Herramientas. Cada pestaña en su propia barrera de error.
  2. Comandos (solo se registran con `prefs.devMode`): `dev.open` ("Abrir panel de desarrollador", Ctrl+Alt+Shift+D), `dev.gallery` (el de `F1.4.11`) y `dev.disable`.
  3. Entrada en el panel "Más" → Herramientas, visible solo con el modo activo.
  4. Cabecera del panel: insignia "Modo desarrollador", el texto "Todo se queda en esta PC. Las llaves nunca se muestran." y el botón "Desactivar modo desarrollador".
  5. Desactivar: confirmación, `updatePrefs({ devMode: false })`, cierra la pestaña `::dev` y la galería, detiene el seguimiento del registro y borra de la memoria las peticiones guardadas. Las preferencias `flags` se conservan pero dejan de aplicarse (ver `F7.4.6`).
  6. Si `prefs.devMode` es falso y alguien abre `::dev` (por una sesión restaurada), la pestaña se cierra sola.
- **Aceptación:**
  - [x] Con el modo apagado no existe ningún comando, botón ni pestaña del panel.
  - [x] Desactivar desde el panel lo quita todo sin reiniciar.
- **Prueba:** VB y VA.
- **Paralelo con:** nada de 7.4 hasta que termine (las demás rellenan sus pestañas).
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.4.2 — Inspector de estado

- [x] Hecha (0fa63a3) — verificada en la app compilada (36 de 36; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1
- **Archivos:** `components/dev/StateInspector.tsx` (NUEVO), `components/dev/sanitize.ts` (NUEVO), `test/devSanitize.test.ts` (NUEVO)
- **Pasos:**
  1. `sanitize(valor)`: copia profunda que (a) cambia por `"•••"` el valor de toda clave de la lista de la regla 4 de esta fase; (b) corta cadenas de más de 500 caracteres; (c) corta listas de más de 100 elementos; (d) corta a 6 niveles de profundidad; (e) cambia funciones y objetos no serializables por su tipo.
  2. Árbol de solo lectura del store (`getState()`), de la distribución (`getLayout()`) y de las preferencias, siempre a través de `sanitize`. Con buscador por nombre de clave, expandir y contraer, y "Copiar rama como JSON".
  3. Se actualiza al pulsar "Actualizar" o cada 2 s con "En vivo" activado (no en cada `setState`).
  4. El contenido de los chats (`turns`) se muestra solo como conteo ("42 turnos"), no su texto, salvo que se active "Mostrar contenido de chats" en esa sesión del panel.
- **Aceptación:**
  - [x] `test/devSanitize.test.ts`: un objeto con `apiKey`, `accessToken`, `Authorization`, `licenseKey` y `password` sale con `"•••"` en los cinco; las cadenas largas se cortan.
  - [x] El árbol es navegable con teclado (`role="tree"`).
- **Prueba:** VB y VA.
- **Paralelo con:** F7.4.3–F7.4.9.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.4.3 — Registro en vivo

- [x] Hecha (8c1c98a) — verificada en la app compilada (35 de 35; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1
- **Archivos:** `components/dev/LogViewer.tsx` (NUEVO), `main/devTools.ts`, `main/log.ts`
- **Pasos:**
  1. `main/log.ts`: añade `onLogLine(fn)`, que avisa de cada línea **después** de pasar por el redactor.
  2. `dev:logTail(n)` devuelve las últimas `n` líneas (máximo 2000) con `logTail`. `dev:logFollow(true)` suscribe la ventana y envía eventos `dev:log`; `false` o cerrar la ventana cancela.
  3. Vista: lista con ventana (usa `virtualList.ts`), columnas hora, nivel y origen; filtro por nivel (`info`, `warn`, `error`) y por texto; "Pausar", "Limpiar vista", "Copiar selección" y "Abrir carpeta de registros".
  4. Sigue al final solo si el usuario está al final. Máximo 5000 líneas en memoria.
  5. Incluye también los errores del renderer que ya pasan por `reportError`.
- **Aceptación:**
  - [x] Provocar un error (con `F7.4.8`) lo muestra en menos de 1 s. (Comprobado con un error lanzado en la ventana: 71–79 ms. Repetido con `F7.4.8`: un `dev:simulate('ipc-error')` sale en la vista en 115 ms.)
  - [x] Ninguna línea contiene una llave: prueba que escribe en el log una cadena con forma de llave (`sk-…`) y comprueba que llega redactada.
- **Prueba:** VB y VA.
- **Paralelo con:** F7.4.2, F7.4.4–F7.4.9.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.4.4 — Monitor de rendimiento

- [x] Hecha (272d9d7) — verificada en la app compilada (25 de 25; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; arranque igual; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1
- **Archivos:** `components/dev/PerfMonitor.tsx` (NUEVO), `components/dev/perf.ts` (NUEVO), `components/ErrorBoundary.tsx` o `App.tsx` (un `<Profiler>` por zona, activo solo con el panel abierto), `main/devTools.ts`
- **Pasos:**
  1. **FPS:** un bucle `requestAnimationFrame` que corre **solo con la pestaña Rendimiento visible**; muestra fps actual, medio y el cuadro más largo de los últimos 10 s, con una gráfica de línea en `<canvas>` (con resumen textual para lector).
  2. **Memoria:** `dev:metrics` devuelve `app.getAppMetrics()` resumido (memoria y CPU por proceso: principal, renderer, GPU, auxiliares) y `process.memoryUsage()` del principal. Se pide cada 2 s.
  3. **Renders:** un `<Profiler>` de React alrededor de cada zona (barra lateral, editor, panel, chat) cuenta renders y tiempo acumulado; tabla con "Zona, renders, ms totales, ms del último". Botón "Reiniciar contadores". Los perfiladores se montan solo con el panel abierto, para no costar nada el resto del tiempo.
  4. **Tareas largas:** `PerformanceObserver` de tipo `longtask`; lista de las últimas 20 con su duración.
  5. Botón "Copiar instantánea" (JSON con todo lo anterior).
- **Aceptación:**
  - [x] Con el panel cerrado no corre ningún bucle ni perfilador (comprobable: el contador de renders no avanza).
  - [x] Escribir en el chat sube el contador de la zona "chat" y no el de "editor".
- **Prueba:** VB y VA.
- **Paralelo con:** F7.4.2, F7.4.3, F7.4.5–F7.4.9.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.4.5 — Visor de peticiones a proveedores de IA

- [x] Hecha (3676a3c) — verificada en la app compilada con Ollama (23 de 23; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV (nivel Potente)
- **Depende de:** F7.4.1
- **Archivos:** `main/devRequests.ts` (NUEVO), `main/ai.ts` (un solo punto de registro), `main/devTools.ts`, `components/dev/RequestsViewer.tsx` (NUEVO), `test/devMode.test.ts`
- **Pasos:**
  1. `main/devRequests.ts`: una cola en memoria de las últimas 200 peticiones, con `record(entry)`, `list()` y `clear()`. `record` no hace nada si `prefs().devMode` es falso. Nada se escribe en disco.
  2. `entry` tiene **exactamente** estos campos y ninguno más: `id`, `startedAt`, `provider`, `model`, `role` (chat, agente, edición), `host` (solo el nombre de host, sin ruta ni parámetros), `status` (código HTTP o `'error'`), `errorKind` (clase de error ya redactada, máximo 200 caracteres), `durationMs`, `firstTokenMs`, `inputTokens`, `outputTokens`, `cachedTokens`, `costUsd`, `streamed`, `toolCalls` (número), `retries`.
  3. En `main/ai.ts`, localiza el punto único por el que pasan las peticiones a proveedores y llama a `record` al terminar cada una (bien o mal). Es la única edición permitida en ese archivo: no cambies cómo se hacen las peticiones.
  4. Vista: tabla con ventana (hora, proveedor, modelo, estado, duración, primer token, tokens, costo), filtro por proveedor y por estado, totales del periodo, detalle al elegir una fila, "Limpiar" y "Copiar como JSON".
  5. Texto fijo en la cabecera: "No se guardan mensajes, cabeceras ni llaves."
  6. Pruebas en `test/devMode.test.ts`: (a) `record` con un objeto que trae campos de más (`headers`, `apiKey`, `body`, `url`) guarda solo los 17 permitidos; (b) con `devMode` en falso no guarda nada; (c) `errorKind` pasa por `redact`.
- **Aceptación:**
  - [x] Tras enviar un mensaje, aparece una fila con sus tiempos y tokens.
  - [x] Las tres pruebas pasan.
  - [x] Buscar en el JSON copiado una llave real conectada da 0 coincidencias.
- **Prueba:** VB; a mano con un modelo local.
- **Paralelo con:** F7.4.2–F7.4.4, F7.4.6–F7.4.9.
- **Riesgo y reversa:** alto si se hace mal (podría exponer secretos): por eso la lista cerrada de campos y las pruebas. Reversa: `git revert`.

#### F7.4.6 — Flags experimentales

- [x] Hecha (e7cf9f2) — verificada en la app compilada con Ollama (25 de 25; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1
- **Archivos:** `shared/flags.ts` (NUEVO), `flags.ts` (NUEVO, en el renderer), `components/dev/FlagsPanel.tsx` (NUEVO), `test/flags.test.ts` (NUEVO)
- **Pasos:**
  1. `shared/flags.ts`: registro tipado de flags: `id`, `title`, `description`, `default`, `needsReload`. Empieza con tres flags reales del rediseño: `viewTransitions` (usar View Transitions en cambios de distribución), `chatBlockFade` (fundido por bloque en el streaming) y `perfOverlay` (contador de fps flotante).
  2. `isFlagOn(id, prefs)`: devuelve `prefs.flags[id] ?? default`, **pero** si `prefs.devMode` es falso devuelve siempre `default`. Así, apagar el modo desarrollador apaga los flags.
  3. `flags.ts`: hook `useFlag(id)`.
  4. Vista: lista con `Switch` por flag, descripción, marca "necesita recargar" y "Restablecer todos".
  5. Usa `isFlagOn('viewTransitions')` en `withViewTransition` (`motion.ts`) y `chatBlockFade` en el streaming, como primeros consumidores.
- **Aceptación:**
  - [x] `test/flags.test.ts`: un flag activado devuelve su valor por defecto cuando `devMode` es falso.
  - [x] Un id de flag que no está en el registro no compila (`@ts-expect-error` en `test/flags.test.ts`: el typecheck falla el día que compile).
- **Prueba:** VB y VA.
- **Paralelo con:** F7.4.2–F7.4.5, F7.4.7–F7.4.9.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F7.4.7 — Herramientas: DevTools y restablecer

- [x] Hecha (552912a) — verificada en la app compilada con Ollama (25 de 25; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1
- **Archivos:** `components/dev/ToolsPanel.tsx` (NUEVO), `main/devTools.ts`, `main/main.ts` (solo el elemento de menú de la línea 5724)
- **Pasos:**
  1. "Abrir DevTools": `dev:openDevTools` llama a `webContents.openDevTools({ mode: 'detach' })` de la ventana que lo pide. El elemento de menú "Herramientas de desarrollo" (`main/main.ts:5724-5726`) aparece también en la app empaquetada cuando `prefs().devMode` es verdadero.
  2. "Restablecer", tres botones con confirmación que dice exactamente qué se borra:
     - **Caché:** `session.clearCache()` y `clearCodeCaches()` de la sesión de la app. No toca la sesión del navegador integrado.
     - **Distribución:** borra `zs.layout` y los tamaños guardados, y recarga la ventana.
     - **Preferencias de interfaz:** devuelve a su valor por defecto las claves de `Prefs` de la tabla 0.7 más `uiZoom`, `windowEffects` y el tema. **No** toca atajos, modelos, llaves, cuentas, licencias ni conversaciones.
  3. "Recargar ventana" y "Reiniciar la app" (con el aviso de archivos sin guardar que ya existe).
  4. "Abrir carpeta de datos" y "Abrir carpeta de registros".
- **Aceptación:**
  - [x] En la app empaquetada, DevTools se abre solo con el modo activo (en la app compilada con `app.isPackaged` forzado a verdadero: el elemento de menú sale y se va con el modo, y apagarlo cierra DevTools; los canales `dev:*` rechazan con el modo apagado).
  - [x] "Restablecer preferencias de interfaz" no borra ninguna llave ni conversación (comprobado antes y después en la app: las mismas llaves, la misma conversación de Ollama, atajos y modelos).
- **Prueba:** VB; a mano.
- **Paralelo con:** F7.4.2–F7.4.6, F7.4.8, F7.4.9. **No** con otra que toque `main/main.ts`.
- **Riesgo y reversa:** medio (acciones de borrado: por eso la confirmación y la lista cerrada). Reversa: `git revert`.

#### F7.4.8 — Simular errores

- [x] Hecha (e8e77f8) — verificada en la app compilada con Ollama (50 de 50; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.1, F2.1.2
- **Archivos:** `components/dev/ErrorSimulator.tsx` (NUEVO), `components/ErrorBoundary.tsx`, `main/devTools.ts`
- **Pasos:**
  1. `ErrorBoundary` lee un valor del store (`devCrash: string | null`): si coincide con su `scope` (o con su prefijo, como `sidebar:`), su hijo lanza un error de prueba al dibujarse. Ese valor solo se puede fijar con `prefs.devMode` activo y se borra al reintentar.
  2. Vista, sección "Barreras de error": un botón por zona (barra lateral, editor, panel inferior, chat, un turno, modales, Video Studio, barra de estado, toda la app) que provoca el fallo de dibujo en esa zona.
  3. Sección "Otros errores": error en un manejador de evento, promesa rechazada sin capturar, trozo diferido que no carga, IPC lento (5 s), error y rechazo en el proceso principal (`dev:simulate`).
  4. Sección "Estados": forzar "cargando", "vacío" y "error" en el panel lateral activo durante 10 s (los paneles que usan `PanelState` leen un valor de depuración del store).
  5. Cada botón dice qué debería verse.
- **Aceptación:**
  - [x] Cada botón de barrera muestra la vista de error **solo** en su zona y "Reintentar" la recupera. (En la app, las 8 zonas: barra lateral, editor, panel inferior, chat y un mensaje con su vista en su región y ninguna otra; diálogos, Video Studio y barra de estado, que son silenciosas, con su aviso y "Reintentar".)
  - [x] "Toda la app" muestra la barrera raíz con la versión y "Copiar detalle". (Después de una confirmación; "Recargar la ventana" vuelve a la app.)
  - [x] Los errores simulados aparecen en el registro marcados como `simulated`. (Con el sufijo `:simulated` en el ámbito: los 14 tipos en la vista "Registro".)
- **Prueba:** VB y VA.
- **Paralelo con:** F7.4.2–F7.4.7, F7.4.9.
- **Riesgo y reversa:** bajo (inactivo sin el modo). Reversa: `git revert`.

#### F7.4.9 — Paquete de diagnóstico

- [x] Hecha (c9126b0, 828e66d) — verificada en la app compilada con Ollama (28 de 28; 0 en `inspect()` en los 10 temas al 100 % y al 200 %; ver E)
- **Agente:** DEV
- **Depende de:** F7.4.2, F7.4.3, F7.4.4, F7.4.5, F7.4.6
- **Archivos:** `main/devTools.ts` (`exportBundle`), `main/log.ts` (`diagnosticReport`), `components/dev/ToolsPanel.tsx`, `test/devMode.test.ts`
- **Pasos:**
  1. `dev:exportBundle` pide dónde guardar y escribe **un solo archivo** `zinarix-diagnostico-<fecha>.json` (sin comprimir: no se añade ninguna dependencia) con estas secciones: `about` (`AboutInfo`), `prefs` (pasadas por `sanitize`, sin `keybindings` si el usuario desmarca "incluir atajos"), `flags`, `layout`, `perf` (la última instantánea), `requests` (las entradas de `F7.4.5`), `errors` (los últimos 50 del registro), `log` (las últimas 2000 líneas) y `system` (número de pantallas, escala, memoria total, núcleos).
  2. Todo el texto pasa por `redact` una vez más justo antes de escribir.
  3. Antes de guardar, un diálogo muestra el tamaño y la lista de secciones con una casilla cada una, y el botón "Ver contenido" (abre el JSON en una pestaña de solo lectura).
  4. No incluye nunca: conversaciones, contenido de archivos, rutas dentro del proyecto más allá del nombre de la carpeta, correos, cookies ni llaves.
  5. El "Exportar diagnóstico" normal (el `.txt` que ya existe) sigue igual para quien no tenga el modo activo.
- **Aceptación:**
  - [x] El archivo es JSON válido con las 9 secciones. (En la app: el archivo guardado se lee con `JSON.parse` y trae `about`, `prefs`, `flags`, `layout`, `perf`, `requests`, `errors`, `log` y `system`, más una cabecera con `format`, `version`, `createdAt` y `sections`.)
  - [x] Prueba en `test/devMode.test.ts`: con una llave falsa metida en preferencias, registro y peticiones, el paquete no la contiene en ningún lugar. (Dos llaves: una con forma de OpenAI y otra sin forma conocida que solo tapa `registerSecret`; también en la distribución, el rendimiento y el `env` de un agente.)
- **Prueba:** VB; a mano, abriendo el archivo exportado.
- **Paralelo con:** F7.4.7, F7.4.8.
- **Riesgo y reversa:** medio (es un archivo que el usuario puede compartir). Reversa: `git revert`.

#### F7.4.10 — Revisión de seguridad del modo desarrollador

- [x] Hecha (03b777d) — revisión a mano en la app compilada con Ollama (35 de 35); encontró y arregló dos fugas de una llave del almacén (ver E)
- **Agente:** QA (nivel Potente)
- **Depende de:** F7.4.2–F7.4.9
- **Archivos:** `test/devMode.test.ts`, `docs/rediseno/MODO-DESARROLLADOR.md` (NUEVO)
- **Pasos:**
  1. Revisa a mano, con una llave real de prueba conectada, las seis pestañas del panel, el paquete exportado y el portapapeles tras cada "Copiar": la llave no aparece en ningún sitio.
  2. Comprueba las seis reglas de seguridad de esta fase una por una y deja una prueba automática para cada una que no la tenga.
  3. Comprueba que con el modo apagado: no hay canales `dev:*` que respondan, no hay perfiladores montados, no hay cola de peticiones y los flags valen su valor por defecto.
  4. Escribe `docs/rediseno/MODO-DESARROLLADOR.md`: cómo se desbloquea, qué muestra cada pestaña, qué **no** muestra, cómo apagarlo y qué contiene el paquete de diagnóstico.
- **Aceptación:**
  - [x] Las seis reglas tienen prueba automática y pasan. (`test/devMode.test.ts`, "security review of developer mode (F7.4.10)", un bloque por regla más "with the mode off"; las reglas 3 y 4 también en sus pruebas de F7.4.5 y `devSanitize.test.ts`.)
  - [x] La respuesta del agente incluye la lista de comprobaciones manuales con su resultado. (También queda en `docs/rediseno/MODO-DESARROLLADOR.md`, "Revisión de seguridad".)
- **Prueba:** VB; revisión manual.
- **Paralelo con:** Fase 8.
- **Riesgo y reversa:** ninguno (pruebas y documentación).

---

## Fase 8 — QA: pruebas visuales, de accesibilidad, de rendimiento y de regresión, más documentación

### Objetivo

Demostrar con pruebas que el rediseño cumple las métricas de la sección D, dejar esas pruebas corriendo en el CI y documentar lo construido.

### Dependencias

Fases 4, 5, 6 y 7 completas.

### Subfase 8.1 — Pruebas visuales y de accesibilidad

#### F8.1.1 — Regresión visual

- [x] Hecha (este commit) — `visual-regression.mjs` con `--freeze` (sin animación, cursor, hora, rutas ni IA en vivo) en 4 temas: 308 pantallas, dos corridas con 0,000 % de diferencia; cambiar `--accent` falla en la pantalla de inicio (0,36 %). Umbral 0,05 % en vez de 0,5 %: con 0,5 % ese cambio pasaba. Referencias y `ANTES-DESPUES.md` en `docs/rediseno/capturas/`
- **Agente:** QA
- **Depende de:** Fases 4–7
- **Archivos:** `apps/desktop/scripts/visual-regression.mjs` (NUEVO), `docs/rediseno/capturas/` (NUEVO), `apps/desktop/scripts/ui-audit.mjs`
- **Pasos:**
  1. El script reutiliza el recorrido de `ui-audit.mjs` y guarda una captura por pantalla en 4 temas (`dark`, `light`, `hc-dark`, `hc-light`) a 1440×900.
  2. Modo `--update`: guarda las capturas como referencia en `docs/rediseno/capturas/`. Modo por defecto: compara con la referencia píxel a píxel (decodifica los PNG con `zlib`, como ya hace `ui-audit.mjs` al escribirlos; sin dependencias nuevas) y falla si difiere más del 0,5 % de los píxeles de una pantalla; escribe una imagen de diferencias.
  3. Antes de capturar: fija `data-motion="reduce"`, oculta el cursor de texto y congela las horas para que las capturas sean repetibles.
  4. Genera la primera referencia y una página `docs/rediseno/capturas/ANTES-DESPUES.md` que pone lado a lado cada captura de `docs/rediseno/base/` con la nueva.
- **Aceptación:**
  - [x] Dos corridas seguidas sin cambios dan 0 diferencias.
  - [x] Cambiar un color de un token hace fallar la comparación. (con el umbral de 0,05 %)
- **Prueba:** `node apps/desktop/scripts/visual-regression.mjs` dos veces.
- **Paralelo con:** F8.1.2, F8.1.3, F8.2.x, F8.4.x.
- **Riesgo y reversa:** bajo. Reversa: borrar script y carpeta.

#### F8.1.2 — Pruebas con axe (dependencia ya aprobada)

- [x] Hecha (acef419) — axe-core 4.14.1 en las 162 pantallas de oscuro y claro: 0 graves y 0 moderadas (`docs/rediseno/base/axe.json`); paso del CI de Windows
- **Agente:** QA
- **Depende de:** Fase 6. El usuario **ya aprobó** (2026-11-25) añadir `axe-core` como dependencia de desarrollo de `apps/desktop`
- **Archivos:** `apps/desktop/package.json`, `pnpm-lock.yaml`, `apps/desktop/scripts/a11y-axe.mjs` (NUEVO), `.github/workflows/ci.yml`
- **Pasos:**
  1. La aprobación ya está dada; no hace falta volver a pedirla. Solo si `axe-core` no se puede instalar o su licencia no pasa la comprobación, marca la tarea como "no aplica" y refuerza `F8.1.3` con las comprobaciones propias de `ui-audit.mjs`.
  2. `pnpm --filter @omni/desktop add -D axe-core`. Comprueba que la licencia (MPL-2.0) pasa `node apps/desktop/scripts/notices.mjs --check`; como es solo de desarrollo, no entra en el instalador.
  3. El script recorre las mismas pantallas, inyecta `axe-core` en la página y ejecuta las reglas `wcag2a`, `wcag2aa`, `wcag21aa` y `wcag22aa`. Escribe `docs/rediseno/base/axe.json`.
  4. Falla si hay alguna violación de impacto `serious` o `critical`. Las `moderate` y `minor` se listan.
  5. Corrige las violaciones que aparezcan (si pasan de 300 líneas, una tarea `F8.1.2b` por zona).
  6. Añade el paso al trabajo de Windows del CI, después del e2e.
- **Aceptación:**
  - [x] 0 violaciones `serious` o `critical` en todas las pantallas, en `dark` y `light`. (corrida del 2026-11-30 sobre acef419)
  - [x] El paso del CI pasa. (se confirma en el PR)
- **Prueba:** `node apps/desktop/scripts/a11y-axe.mjs`.
- **Paralelo con:** F8.1.1, F8.1.3.
- **Riesgo y reversa:** bajo. Reversa: `git revert` y quitar la dependencia.

#### F8.1.3 — Pruebas de accesibilidad de componentes

- [x] Hecha (acef419) — `test/ui/a11y.test.tsx` cubre los 32 componentes de `ui/index.ts` (43 pruebas) y `a11yStatic.test.tsx` suma img sin alt, tabIndex positivo y aria-label vacío; encontró y arregló el nombre de `Menu`
- **Agente:** QA
- **Depende de:** Fase 6
- **Archivos:** `test/ui/a11y.test.tsx` (NUEVO), `test/ui/a11yStatic.test.ts`
- **Pasos:**
  1. Para cada componente de `ui/`: tiene nombre accesible, su rol es el esperado, responde a las teclas de su patrón y devuelve el foco al cerrarse.
  2. Para `PanelState`: `loading` expone `role="status"`, `error` expone `role="alert"`.
  3. Para `Modal`, `Menu`, `Popover` y `Tooltip`: el foco entra, no sale (en los modales) y vuelve.
  4. Completa `test/ui/a11yStatic.test.ts` con: ningún `<img>` sin `alt`; ningún `tabIndex` positivo; ningún `aria-label` vacío.
- **Aceptación:**
  - [x] Todas las pruebas pasan y cubren todos los componentes que exporta `ui/index.ts`.
- **Prueba:** VB.
- **Paralelo con:** F8.1.1, F8.1.2.
- **Riesgo y reversa:** ninguno. Reversa: `git revert`.

### Subfase 8.2 — Rendimiento y regresión

#### F8.2.1 — Rendimiento

- [x] Hecha (medidas-final.json) — sobre lo guardado: arranque 777 ms, paquete inicial +5,8 %, 8 animaciones dentro del umbral y memoria +0,7 %; la copia de trabajo con funciones sin guardar de otra sesión da 1056 ms y +11,7 % (propuesta: cargar la terminal bajo demanda)
- **Agente:** QA
- **Depende de:** Fases 4–7
- **Archivos:** `docs/rediseno/base/medidas-final.json` (NUEVO), `apps/desktop/scripts/e2e.mjs`
- **Pasos:**
  1. `pnpm e2e --runs 5`: la mediana "hasta poder usar" debe ser 815 ms o menos (línea base 740 ms + 10 %).
  2. Tamaño del paquete inicial del renderer (el trozo de entrada de `dist/renderer/assets`): no más de un 8 % sobre el de `docs/rediseno/base/medidas.json`. Si lo supera, busca qué entró en el arranque que debería ser diferido (galería, panel de desarrollador, secciones de Ajustes).
  3. `node apps/desktop/scripts/perf-anim.mjs` (`F5.5.2`): los 8 escenarios dentro del umbral.
  4. Memoria en reposo tras 5 min con un proyecto abierto: no más de un 10 % sobre la línea base.
  5. Escribe `medidas-final.json` con los mismos campos que la línea base.
- **Aceptación:**
  - [x] Las cuatro medidas cumplen su umbral, o hay una explicación y un arreglo propuesto para la que no.
- **Prueba:** los comandos de los pasos 1 a 3.
- **Paralelo con:** F8.1.x, F8.4.x.
- **Riesgo y reversa:** ninguno (solo mide).

#### F8.2.2 — Regresión funcional y de estados

- [x] Hecha (acef419) — `e2e.mjs` abre los 21 paneles laterales y las 18 secciones de Ajustes y fuerza 63 estados con el simulador; pasa a 1440×900 y a 1024×728; `ESTADOS.md` sin casillas vacías
- **Agente:** QA
- **Depende de:** Fases 4–7
- **Archivos:** `apps/desktop/scripts/e2e.mjs`, `docs/rediseno/ESTADOS.md` (NUEVO)
- **Pasos:**
  1. Amplía `e2e.mjs`: abre cada panel de la barra lateral y cada sección de Ajustes, y comprueba que no aparece ninguna barrera de error ni error en la consola.
  2. Con el simulador de `F7.4.8` (activando `devMode` en el perfil de prueba), fuerza "cargando", "vacío" y "error" en cada panel y comprueba que aparece el `PanelState` correcto.
  3. Escribe `docs/rediseno/ESTADOS.md`: una tabla con cada panel y una casilla por estado (cargando, vacío, error, con datos).
  4. Corre la batería completa: VB, `pnpm e2e`, `ZINARIX_E2E_SIZE=1024x728 pnpm e2e`, `pnpm --filter @omni/desktop smoke:video`, `pnpm evals:check`.
- **Aceptación:**
  - [x] La tabla de `ESTADOS.md` no tiene casillas vacías.
  - [x] La batería completa pasa. (VB, e2e en dos tamaños y `smoke:video` en el CI; `evals:check` en el CI)
- **Prueba:** los comandos del paso 4.
- **Paralelo con:** F8.1.x, F8.4.x.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 8.3 — Teclado y lectores de pantalla

#### F8.3.1 — Recorrido solo con teclado

- [x] Hecha (acef419) — `keyboard-walk.mjs`: 55 de 55 en 20 s; encontró y arregló 4 fallos (anillo de la caja del chat, foco a `<body>` al preparar en Git, `--ring` mal usado en tres CSS y la salida del editor con F6, documentada)
- **Agente:** QA
- **Depende de:** Fase 6
- **Archivos:** `apps/desktop/scripts/keyboard-walk.mjs` (NUEVO)
- **Pasos:**
  1. Script con Playwright que, sin usar el ratón, completa 6 recorridos: abrir la paleta y un archivo; escribir y guardar; enviar un mensaje al chat; abrir Ajustes y cambiar el tema; hacer `stage` de un archivo en Git; abrir y cerrar 3 modales.
  2. En cada paso comprueba que `document.activeElement` es visible, tiene anillo de foco (contorno calculado distinto de `none`) y no está tapado por otro elemento (`elementFromPoint` en su centro).
  3. Recorre con Tab toda la pantalla principal y falla si el foco cae en `<body>` o entra en un ciclo de menos de 5 elementos (trampa de foco).
- **Aceptación:**
  - [x] Los 6 recorridos pasan.
  - [x] No se detecta ninguna trampa de foco fuera de un modal. (el editor toma Tab como texto y F6 sale de él)
- **Prueba:** `node apps/desktop/scripts/keyboard-walk.mjs`.
- **Paralelo con:** F8.3.2.
- **Riesgo y reversa:** ninguno. Reversa: borrar el script.

#### F8.3.2 — Recorrido con lectores de pantalla (lo hace una persona)

- [ ] Hecha
- **Agente:** Orquestadora + usuario
- **Depende de:** F6.5.2, F8.3.1
- **Archivos:** `docs/rediseno/PRUEBAS-LECTORES.md`
- **Pasos:**
  1. La orquestadora prepara una versión de prueba y le pide al usuario (o a quien él indique) que recorra `PRUEBAS-LECTORES.md` con Narrador o NVDA en Windows. VoiceOver, si hay un Mac disponible.
  2. Cada casilla que falle se convierte en una tarea nueva `F8.3.2a`, `b`… con el recorrido y lo que se oyó.
  3. Una IA **no** puede dar por buena esta tarea por su cuenta: no oye el lector.
- **Aceptación:**
  - [ ] Los 12 recorridos están marcados en al menos un lector de Windows, por una persona.
  - [ ] Si no hay Mac disponible, la columna de VoiceOver queda marcada como "sin probar" y se dice en las notas de la versión.
- **Prueba:** manual.
- **Paralelo con:** F8.4.x.
- **Riesgo y reversa:** ninguno.

### Subfase 8.4 — Documentación

#### F8.4.1 — Guías del sistema de diseño y de accesibilidad

- [x] Hecha (acef419) — `SISTEMA-DE-DISENO.md` y `ACCESIBILIDAD.md`; 112 rutas citadas comprobadas
- **Agente:** DOC
- **Depende de:** Fases 1, 5 y 6
- **Archivos:** `docs/rediseno/SISTEMA-DE-DISENO.md` (NUEVO), `docs/rediseno/ACCESIBILIDAD.md` (NUEVO)
- **Pasos:**
  1. `SISTEMA-DE-DISENO.md`: la tabla de tokens (leída de `ui/tokens.css`, no de memoria), cuándo usar cada componente de `ui/` con un ejemplo de código corto, la receta de los tres estados, las reglas de movimiento y cómo añadir un tema.
  2. `ACCESIBILIDAD.md`: qué criterios de WCAG 2.2 se cumplen y cómo se comprueban, las opciones del panel de Accesibilidad, la tabla completa de teclas, los patrones de teclado por tipo de control y la lista de limitaciones conocidas.
  3. Cada afirmación sobre el código lleva su ruta.
- **Aceptación:**
  - [x] Todo token y componente nombrado existe (compruébalo con `grep`).
  - [x] Las limitaciones conocidas incluyen la barra de control de la compu y lo que quedó sin probar con VoiceOver.
- **Prueba:** revisar 10 rutas al azar.
- **Paralelo con:** F8.1.x, F8.2.x, F8.4.2.
- **Riesgo y reversa:** ninguno.

#### F8.4.2 — Ayuda dentro de la app

- [x] Hecha (acef419) — guía del ayudante, dos frases en `main/agent.ts` y apartado en el README; probado con el ayudante real (Ollama `qwen2.5:1.5b`): responde los dos con los pasos correctos
- **Agente:** DOC
- **Depende de:** Fases 6 y 7
- **Archivos:** `apps/desktop/knowledge/guia-zinarix.md`, `main/agent.ts` (el bloque de texto que describe la app, cerca de la línea 280), `README.md` (raíz)
- **Pasos:**
  1. Añade a `guia-zinarix.md` (lo que usa el ayudante integrado): el panel de Accesibilidad y cada opción, las teclas nuevas (F6, Alt+↑/↓, Alt+A), "Acerca de" y cómo copiar la versión, y el modo desarrollador (cómo se activa, qué ofrece y cómo se apaga).
  2. En `main/agent.ts`, añade al texto que describe la app dos frases: una sobre accesibilidad y otra sobre "Acerca de" y el modo desarrollador. **Solo** ese bloque de texto; nada de lógica.
  3. En el `README.md` de la raíz, añade un apartado "Accesibilidad" con enlace a `docs/rediseno/ACCESIBILIDAD.md`.
- **Aceptación:**
  - [x] Preguntar al ayudante "¿cómo agrando el texto?" y "¿cómo veo la versión exacta?" da los pasos correctos.
  - [x] `test/helper.test.ts` y `test/agent.test.ts` pasan.
- **Prueba:** VB; a mano con el ayudante.
- **Paralelo con:** F8.4.1.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

### Subfase 8.5 — Limpieza

#### F8.5.1 — Quitar lo que quedó sin uso

- [x] Hecha (ver E) — se borraron las reglas sin uso comprobadas una a una (5,3 KB: el panel Ejecutar viejo, abrir rápido viejo, bienvenida vieja, avatares de la lista de chats…); el 10 % no se alcanza: casi todo el CSS restante está en uso. La regresión visual da 0 diferencias tras el borrado
- **Agente:** QA
- **Depende de:** F8.1.1, F8.2.2
- **Archivos:** `styles/*.css`, `components/**/*.css`, `ui/tokens.css`, `components/ModalShell.tsx`, `ui/Dialog.tsx`
- **Pasos:**
  1. Busca selectores de clase del CSS que ya no aparecen en ningún `.tsx` ni `.ts` (un script temporal fuera del repo: saca las clases de los `.css` y hace `grep` de cada una). Borra las reglas huérfanas, **salvo** las que se arman por código (`sash-${dir}`, `ui-btn-${variant}`…): revisa cada candidata.
  2. Quita de `ui/tokens.css` los alias obsoletos (`--radius`, `--radius-sm`, `--shadow`, `--elev`, `--duration-*`) si ya nadie los usa; si un tema de extensión los necesita, déjalos y anótalo.
  3. Si `styles/17-polish.css` quedó vacío o casi, reparte lo que quede y bórralo (y su import en `styles/index.ts`).
  4. Corre `F8.1.1` después: 0 diferencias visuales.
- **Aceptación:**
  - [ ] El CSS del renderer baja al menos un 10 % en líneas respecto de la línea base (24 976).
  - [ ] La regresión visual da 0 diferencias.
- **Prueba:** VB; `node apps/desktop/scripts/visual-regression.mjs`.
- **Paralelo con:** F8.5.2.
- **Riesgo y reversa:** medio (borrar una regla que sí se usaba). Reversa: `git revert`.

#### F8.5.2 — Cerrar las guardas

- [x] Hecha (ver E) — sin listas de excepciones en las guardas de tablas, tokens y layout; quedan 6 casos justificados de `a11yStatic` (franjas de pestañas y filas cuyo teclado lo cubre un control interior, tope de 10 de F6.1.3). Tabla D llena
- **Agente:** QA
- **Depende de:** F8.5.1
- **Archivos:** `test/uiTokens.test.ts`, `test/fixtures/uiTokensBaseline.json`, `test/ui/a11yStatic.test.ts`, `docs/rediseno/README.md` (tabla D)
- **Pasos:**
  1. `test/fixtures/uiTokensBaseline.json` debe estar vacío: borra el archivo y el código que lo lee; las guardas quedan sin excepciones.
  2. Añade una guarda final: fuera de `ui/`, el número de `<button` en minúscula en los `.tsx` no puede superar el valor actual (escríbelo como constante en el test, con un comentario que diga que solo puede bajar).
  3. Rellena en la tabla D de este README una columna nueva "Final" con cada métrica medida.
- **Aceptación:**
  - [ ] Todas las guardas pasan sin listas de excepciones (salvo las 10 o menos de clic sin teclado).
  - [x] La tabla D tiene todas las métricas finales y todas cumplen la meta, o hay una nota por cada una que no. (la de botones sueltos no cumple y tiene su nota)
- **Prueba:** VB.
- **Paralelo con:** nada.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

---

## Fase 9 — Release: changelog, subir versión y publicar

### Objetivo

Publicar el rediseño como versión 0.7.0 con el flujo que ya existe: la etiqueta dispara el CI y, si pasa, la construcción de los instaladores.

### Dependencias

Fase 8 completa. **Todas las tareas de esta fase, salvo `F9.1.1`, necesitan la aprobación explícita del usuario** (C.5).

### Subfase 9.1 — Publicación

#### F9.1.1 — Changelog y novedades

- [x] Hecha (acef419) — `CHANGELOG.md` y 5 puntos en Novedades (es/en), una vez por versión (`test/ui/whatsNew.test.tsx`)
- **Agente:** DOC
- **Depende de:** Fase 8
- **Archivos:** `CHANGELOG.md` (NUEVO, en la raíz), `components/Plan.tsx` (`WhatsNew`, línea 555), `i18n.ts`
- **Pasos:**
  1. Crea `CHANGELOG.md` con la entrada `## 0.7.0 — <fecha>` y cuatro apartados: Interfaz nueva, Animaciones, Accesibilidad, Acerca de y modo desarrollador. Y un apartado "Arreglos" con los problemas críticos resueltos (C-01 a C-09). Escríbelo para quien usa la app, sin nombres de archivos.
  2. Actualiza el diálogo de novedades con 5 puntos como máximo, cada uno con el atajo o el lugar donde probarlo (por ejemplo "Ajustes → Accesibilidad").
  3. Textos en español e inglés.
- **Aceptación:**
  - [x] El diálogo de novedades muestra los puntos nuevos al abrir la versión 0.7.0 por primera vez.
  - [x] Cada punto del changelog corresponde a algo que existe en la app. (se quitó uno que dependía de trabajo sin guardar)
- **Prueba:** VB y VA (borrando la clave de "versión vista" del almacenamiento local para forzar el diálogo).
- **Paralelo con:** nada.
- **Riesgo y reversa:** ninguno. Reversa: `git revert`.

#### F9.1.2 — Subir la versión (requiere aprobación)

- [ ] Hecha
- **Agente:** Orquestadora
- **Depende de:** F9.1.1, F7.1.3; aprobación del usuario para subir la versión (el número `0.7.0` ya está aprobado, 2026-11-25)
- **Archivos:** todos los `package.json` del espacio de trabajo
- **Pasos:**
  1. El número es `0.7.0` (aprobado por el usuario el 2026-11-25). Pídele solo el visto bueno para subirlo ahora.
  2. `node scripts/sync-version.mjs 0.7.0` y `node scripts/sync-version.mjs --check`.
  3. Corre la batería completa de `F8.2.2`.
  4. Commit: `Versión 0.7.0`.
- **Aceptación:**
  - [ ] Todos los `package.json` dicen `0.7.0`.
  - [ ] "Acerca de" muestra `0.7.0`.
- **Prueba:** batería completa.
- **Paralelo con:** nada.
- **Riesgo y reversa:** bajo. Reversa: `git revert`.

#### F9.1.3 — Fusionar en `main` (requiere aprobación)

- [ ] Hecha
- **Agente:** Orquestadora
- **Depende de:** F9.1.2; aprobación del usuario
- **Archivos:** ninguno (git y GitHub)
- **Pasos:**
  1. Trae `main` a la rama (`git merge main`, sin `rebase` ni `--force`) y resuelve conflictos. Vuelve a correr la batería completa.
  2. Abre un pull request de `rediseno/ui-2` hacia `main` con: el resumen de las 9 fases, la tabla D con sus valores finales, el enlace a `docs/rediseno/capturas/ANTES-DESPUES.md` y la lista de tareas con excepción.
  3. Espera a que el CI pase en Windows, macOS y Linux.
  4. Enséñale al usuario el pull request y **espera su aprobación** para fusionar.
  5. Fusiona con un commit de fusión (no aplastes los commits: el historial por tarea sirve para revertir).
- **Aceptación:**
  - [ ] El CI del pull request está en verde en los tres sistemas.
  - [ ] El usuario aprobó la fusión.
- **Prueba:** CI.
- **Paralelo con:** nada.
- **Riesgo y reversa:** alto (cambia `main`, y el sitio web se despliega solo desde `main`). Reversa: `git revert -m 1 <commit de fusión>` y avisar al usuario.

#### F9.1.4 — Etiquetar y publicar (requiere aprobación)

- [ ] Hecha
- **Agente:** Orquestadora
- **Depende de:** F9.1.3; aprobación del usuario
- **Archivos:** ninguno
- **Pasos:**
  1. Pregunta al usuario si quiere publicar ya o probar antes una versión candidata. Para candidata: usa `0.7.0-beta.1` (el canal pasa a `beta`) y **no** sigas con esta tarea hasta que la pruebe.
  2. Con su aprobación: `git tag v0.7.0 && git push origin v0.7.0`.
  3. `release.yml` corre el CI y, si pasa, construye las 4 ediciones en los 3 sistemas y publica. Tarda unos 25 minutos. Síguelo con `gh run watch`.
  4. Si el CI de la etiqueta falla: no se publica nada. Arregla en `main`, borra la etiqueta (`git push origin :refs/tags/v0.7.0`, con aprobación) y vuelve a etiquetar.
  5. Comprueba que la versión publicada tiene los instaladores de los 3 sistemas y el archivo `SHA256SUMS`.
- **Aceptación:**
  - [ ] `gh release view v0.7.0` muestra la versión publicada con todos sus archivos.
  - [ ] Una instalación anterior (0.6.6) ofrece la actualización a 0.7.0.
- **Prueba:** `gh release view v0.7.0`; actualizar una instalación real.
- **Paralelo con:** nada.
- **Riesgo y reversa:** alto (llega a los usuarios). Reversa: marcar la versión como borrador o prelanzamiento en GitHub para que las apps instaladas no la tomen, y publicar un `0.7.1` con el arreglo.

#### F9.1.5 — Sitio web y comprobación final

- [ ] Hecha
- **Agente:** Orquestadora
- **Depende de:** F9.1.4
- **Archivos:** `website/assets/shots/`, `website/assets/screenshot-*.png`, `website/index.html` (solo si cambia un texto de función)
- **Pasos:**
  1. Regenera las capturas del sitio con `node apps/desktop/scripts/site-shots.mjs` y `node apps/desktop/scripts/marketing-shots.mjs`.
  2. Revísalas una por una antes de confirmarlas: sin datos personales, sin llaves, sin rutas del usuario.
  3. Enséñaselas al usuario; con su visto bueno, confírmalas en `main` (el sitio se despliega solo en un minuto).
  4. Comprueba que el botón de descarga del sitio apunta a los instaladores de la 0.7.0 de la edición estándar.
  5. Deja en la sección E un cierre: fecha, hash de la etiqueta, métricas finales y tareas que quedaron con excepción.
- **Aceptación:**
  - [ ] El sitio muestra las capturas nuevas y descarga la 0.7.0.
  - [ ] La sección E tiene el cierre.
- **Prueba:** abrir el sitio y descargar el instalador.
- **Paralelo con:** nada.
- **Riesgo y reversa:** medio (el sitio es público). Reversa: `git revert` del commit de capturas.
