# Lo que le falta a Zinarix Studio: investigación y plan por fases

Fecha: 2026-11-29.

## Cómo se hizo

1. **Inventario del código:** se revisó `apps/desktop/src` (main, renderer, shared), `packages/*`, `apps/cli`, `apps/remote-android`, `catalog/`, `website/` y `plataformas/`. También los planes que ya existen: `Docs/PLAN-FASES-FUNCIONES.md` y `Docs/README-ESTUDIO.md`.
2. **Funciones de la competencia** (changelogs y blogs oficiales de 2026) en tres grupos:
   - **Editores con IA:** Cursor, Windsurf, GitHub Copilot, Kiro, Trae, Google Antigravity, Zed, JetBrains (AI Assistant, Junie, Air), Augment, Amp, Warp, Void, Tabnine, Qodo.
   - **Agentes:** Claude Code, Codex, Gemini CLI, Copilot CLI, Aider, OpenCode, Devin, Jules, Factory.
   - **Apps que crean apps:** Replit, Lovable, Bolt, v0, Base44, Google AI Studio.
   - **Chats y apps de modelos:** ChatGPT, Claude, Open WebUI, LibreChat, LobeHub, Cherry Studio, Msty, AnythingLLM, Jan, LM Studio, TypingMind, Perplexity/Comet, Dia.
3. **Cruce:** cada función de la competencia se buscó en el código (grep). Solo entra aquí lo que **no existe** o está **a medias**. Lo que ya está anotado en los otros dos planes no se repite: se enlaza en la Fase 0.

> Aviso: en `apps/desktop/src/main/` se están moviendo archivos a subcarpetas (`cloud/`, `phone/`, `browser/`, `lsp/`…). Las rutas de este documento son las de hoy.

---

## 1. Lo que Zinarix ya tiene (y casi nadie más tiene junto)

Sirve para no rehacer nada y para saber en qué ya se gana:

- **Modelos:** 68 proveedores, modo 100 % local, enrutamiento con respaldo, presupuestos y costo por modelo.
- **Editor:** Tab con predicción de la siguiente edición, Ctrl+K con aceptar o rechazar cada bloque, LSP para 7 lenguajes, depurador DAP/CDP, pruebas, tareas, notebooks.
- **Agente:**
  - Modos preguntar, plan, agente, auto y acceso total.
  - Subagentes, skills, comandos `/`, hooks, reglas (AGENTS.md, CLAUDE.md, `.cursorrules`).
  - Puntos de restauración, diario de ejecución, sandbox del sistema.
  - Tareas en segundo plano en worktrees, "Modo Fases".
- **Fuera del editor:** navegador integrado, control de la computadora, modo diseño con selector de elementos, Docker, Git y GitHub.
- **Servicios conectados:** Vercel, Supabase, Google Cloud, Netlify, Cloudflare, Firebase, Stripe, Sentry, Figma, Linear y Jira, correo, bots de WhatsApp, Telegram y Discord, automatizaciones.
- **Estudios:** video, imagen, gráficos, 3D con Blender, CAD, impresoras 3D, SketchUp, Godot, Arduino/PlatformIO, Android.
- **Teléfono:** control remoto, app Android y apps completas para iPad y tableta.

**Conclusión:** Zinarix ya es más amplio que cualquier rival. Lo que le falta está en cinco frentes, que son los que hoy definen la competencia:

1. Orquestar muchos agentes desde un solo panel.
2. Agentes en la nube que siguen trabajando sin la PC.
3. Crear y publicar una app completa desde un prompt, con base de datos, login y pagos.
4. Ecosistema: MCP completo, tienda y estándares abiertos.
5. Equipos y empresa.

---

## 2. Tabla de lo que falta

Estado: ❌ no existe · 🟡 a medias. "Quién lo tiene" es solo un ejemplo de quién ya lo ofrece.

| #   | Función                                                                        | Estado | Quién lo tiene                                            | Fase |
| --- | ------------------------------------------------------------------------------ | ------ | --------------------------------------------------------- | ---- |
| 1   | Panel central de agentes (tablero con todos los agentes, locales y de nube)    | ❌     | Cursor 3, Windsurf 2.0, Copilot, Antigravity, Claude Code | 1    |
| 2   | Agentes que se mandan mensajes entre sí                                        | ❌     | Claude Code, Devin                                        | 1    |
| 3   | Varios modelos resuelven lo mismo y un "juez" junta lo mejor                   | 🟡     | Copilot (Synthesize), Cursor (best-of-N)                  | 1    |
| 4   | Agente crítico que revisa el plan y el código antes de terminar                | ❌     | Copilot CLI (rubber duck), Amp (Oracle)                   | 1    |
| 5   | Elegir modelo en automático según la tarea                                     | 🟡     | Cursor Auto, Replit, Factory, Bolt                        | 1    |
| 6   | Aprobación automática con clasificador de riesgo                               | 🟡     | Claude Code (auto mode), Codex                            | 1    |
| 7   | Modo "hasta cumplir la meta" (`/goal`, hasta que pasen las pruebas)            | 🟡     | Claude Code, Copilot `--autopilot`                        | 1    |
| 8   | Mapa del código y wiki automática del repo                                     | ❌     | Windsurf Codemaps, Devin DeepWiki                         | 2    |
| 9   | Diagramas (Mermaid) en el chat y en la vista previa de Markdown                | ❌     | Claude, Cursor, Copilot                                   | 2    |
| 10  | Colecciones de contexto que se comparten ("Spaces")                            | ❌     | Copilot Spaces, Windsurf Spaces                           | 2    |
| 11  | Memoria que se ordena sola                                                     | 🟡     | Devin, Lovable, Claude                                    | 2    |
| 12  | Búsqueda por internet con API (no solo abrir Google)                           | 🟡     | Cursor, Windsurf, Perplexity                              | 2    |
| 13  | Dictado por voz en el escritorio                                               | ❌     | Cursor, Copilot, Codex, Warp                              | 3    |
| 14  | Conversación por voz en tiempo real con el agente                              | ❌     | Cursor (nov 2026), ChatGPT                                | 3    |
| 15  | MCP con OAuth, recursos, prompts y elicitación                                 | 🟡     | Todos los grandes                                         | 4    |
| 16  | Zinarix como servidor MCP (otros agentes usan sus herramientas)                | ❌     | Lovable, Augment, Qodo                                    | 4    |
| 17  | Tienda de MCP, plugins y skills con instalación de un clic                     | ❌     | Cursor, Copilot, Claude Code, Gemini CLI                  | 4    |
| 18  | Alojar agentes externos por ACP                                                | 🟡     | Zed, JetBrains Air, Copilot Agent Host                    | 4    |
| 19  | Importar ajustes y atajos de VS Code, Cursor y JetBrains                       | ❌     | Cursor, Windsurf, Trae                                    | 4    |
| 20  | Crear una app completa desde un prompt (plantillas full-stack)                 | ❌     | Lovable, Bolt, v0, Replit, Base44                         | 5    |
| 21  | Base de datos, login y archivos conectados solos a la app creada               | 🟡     | Lovable Cloud, Bolt Cloud, Replit                         | 5    |
| 22  | Escaneo de seguridad que bloquea la publicación, SBOM                          | 🟡     | Lovable, Replit, Bolt                                     | 5    |
| 23  | Comentarios pegados sobre la vista previa                                      | ❌     | Lovable, Codex, Antigravity                               | 5    |
| 24  | Publicar en Fly.io, Render o Railway                                           | ❌     | Replit, Jules (Render)                                    | 5    |
| 25  | Bot de revisión de PR hospedado (GitHub App) con auto-arreglo                  | 🟡     | Cursor BugBot, Copilot, Devin Review, Qodo                | 6    |
| 26  | IA en la terminal: explicar el error y sugerir el comando                      | ❌     | Warp, Copilot, Cursor                                     | 6    |
| 27  | Generar pruebas con un flujo propio (no solo `/pruebas`)                       | 🟡     | Qodo, Copilot, JetBrains                                  | 6    |
| 28  | Profiler (CPU y memoria)                                                       | ❌     | JetBrains, VS Code (extensiones)                          | 6    |
| 29  | Modo Vim                                                                       | ❌     | Todos los editores                                        | 7    |
| 30  | Emmet                                                                          | ❌     | VS Code, Cursor, Windsurf                                 | 7    |
| 31  | Visor y editor de CSV en tabla                                                 | ❌     | VS Code (extensiones), JetBrains                          | 7    |
| 32  | Historial local de cada archivo (no solo los puntos del agente)                | ❌     | VS Code (Timeline), JetBrains                             | 7    |
| 33  | Refactorizaciones (extraer función, mover símbolo) con code actions            | 🟡     | JetBrains, VS Code                                        | 7    |
| 34  | Cliente de base de datos general (Postgres, MySQL, SQLite)                     | 🟡     | JetBrains DataGrip, extensiones de VS Code                | 7    |
| 35  | Cliente REST con interfaz (tipo Postman)                                       | 🟡     | JetBrains HTTP client, Thunder Client                     | 7    |
| 36  | Desarrollo remoto por SSH                                                      | ❌     | Cursor, VS Code, Zed, JetBrains                           | 8    |
| 37  | Dev containers                                                                 | ❌     | VS Code, Cursor, JetBrains                                | 8    |
| 38  | WSL como carpeta de trabajo (no solo como terminal)                            | 🟡     | VS Code, Cursor                                           | 8    |
| 39  | Agentes en la nube que abren PR solos (con VM)                                 | 🟡     | Cursor, Copilot, Devin, Jules, Codex                      | 9    |
| 40  | Agentes que se disparan por eventos (issue nuevo, error en Sentry, webhook)    | 🟡     | Cursor Automations, Claude Code Routines, Jules           | 9    |
| 41  | Seguir la misma sesión en PC, teléfono y web                                   | 🟡     | Claude Code, Codex, OpenCode, Cursor                      | 9    |
| 42  | Páginas o artefactos vivos compartibles por enlace                             | ❌     | Claude (artifacts), ChatGPT Sites, Cursor Canvases        | 9    |
| 43  | Notificaciones push al teléfono cuando termina o pide permiso                  | 🟡     | Claude Code, Devin, Cursor                                | 9    |
| 44  | Ramas en el chat (versiones de una respuesta) y artefactos HTML/SVG en el chat | 🟡     | Jan, LibreChat, Claude                                    | 10   |
| 45  | Gestor de modelos locales (descargar, ver si caben en tu PC, cuantización)     | 🟡     | LM Studio, Jan, Msty                                      | 10   |
| 46  | Biblioteca de prompts y personas                                               | ❌     | Msty, LobeHub, TypingMind                                 | 10   |
| 47  | Flujos visuales sin código                                                     | ❌     | AnythingLLM, Msty, n8n                                    | 10   |
| 48  | Complementos de Excel, Word y PowerPoint                                       | ❌     | Claude, ChatGPT                                           | 10   |
| 49  | Espacios de equipo, SSO, panel de gasto y políticas                            | ❌     | Cursor, Copilot, Windsurf, JetBrains Air                  | 11   |
| 50  | Compartir una sesión o un chat por enlace con permisos                         | ❌     | Amp, Devin, Claude                                        | 11   |
| 51  | Edición en vivo entre varias personas                                          | ❌     | Zed, Bolt, Replit                                         | 11   |
| 52  | Más idiomas (hoy solo español e inglés)                                        | 🟡     | Todos                                                     | 12   |
| 53  | Telemetría opcional y anónima (para saber qué falla)                           | ❌     | Todos                                                     | 12   |

**Tampoco lo tiene nadie** (oportunidad de ser los primeros): ajustar un modelo local con los datos del usuario (fine-tuning con LoRA). Ninguno de los rivales revisados lo ofrece.

---

## 3. Orden y criterio

Prioridad = (impacto para el usuario × cuántos rivales ya lo tienen) ÷ esfuerzo.

| Fase | Tema                              | Esfuerzo    | Impacto  | Por qué en este orden                                                     |
| ---- | --------------------------------- | ----------- | -------- | ------------------------------------------------------------------------- |
| 0    | Terminar lo ya planeado           | 2–3 semanas | Alto     | Ya está diseñado; mucho es base para lo demás (repo map, caché).          |
| 1    | Orquestación de agentes           | 3–4 semanas | Muy alto | Hoy es lo que define a un editor con IA. Ya existen tareas y worktrees.   |
| 2    | Contexto y conocimiento           | 2–3 semanas | Alto     | Hace que el agente acierte más y gaste menos.                             |
| 3    | Voz                               | 1–2 semanas | Medio    | Rápido: whisper ya está en el proyecto (`main/transcribe.ts`).            |
| 4    | MCP completo y ecosistema         | 3–4 semanas | Alto     | Sin OAuth no funcionan muchos MCP de hoy.                                 |
| 5    | Crear apps desde un prompt        | 4–6 semanas | Muy alto | El público de Lovable y Bolt es enorme; ya hay Supabase, Vercel y diseño. |
| 6    | Revisión, calidad y terminal      | 2–3 semanas | Medio    | Ya existen la revisión local y la GitHub Action.                          |
| 7    | Editor clásico                    | 2–3 semanas | Medio    | Lo esperan quienes vienen de VS Code (Vim y Emmet son rápidos).           |
| 8    | Desarrollo remoto                 | 4–6 semanas | Alto     | Difícil pero muy pedido por profesionales.                                |
| 9    | Nube y "siempre encendido"        | 4–6 semanas | Alto     | Necesita servidor (`packages/server` está vacío).                         |
| 10   | Chat y modelos locales            | 2–3 semanas | Medio    | Pule la parte de "app de chat".                                           |
| 11   | Equipos y empresa                 | 6–8 semanas | Alto ($) | Es lo que paga el plan Pro de equipos; depende de la Fase 9.              |
| 12   | Idiomas, telemetría y lanzamiento | Continuo    | Medio    | Para crecer fuera de México y medir.                                      |

---

## Fase 0: terminar lo que ya está planeado (2–3 semanas)

No se repite aquí: está en los otros planes. Lo más importante por ser base de las fases nuevas:

- [ ] **Repo map e indexado en segundo plano con un modelo de embeddings local incluido** (README-ESTUDIO A8). Es base de la Fase 2.
- [ ] **Caché de prompts para OpenAI, Gemini, Bedrock y Vertex** (README-ESTUDIO A1). Abarata las fases 1 y 9.
- [ ] **Diagnósticos de TS/JS para el agente** y herramientas `go_to_definition`, `find_references`, `rename_symbol` (README-ESTUDIO A4).
- [ ] **`apply_patch`** (A5) y **un solo ciclo de agente para escritorio y CLI** (A7). Lo necesita la Fase 9.
- [ ] **MCP: reanudar sesiones de agentes CLI** (A11). La parte de OAuth se detalla en la Fase 4.
- [ ] **Más de 2 grupos de editor** (B1), **`settings.json` editable y atajos con `when`** (B5), **gramáticas TextMate** (B6), **multi-root** (B7).
- [ ] **Benchmark de 30–50 tareas** (A10), para medir si las fases nuevas mejoran al agente.
- [ ] Pendientes de `PLAN-FASES-FUNCIONES.md`: imagen (1B–1D), ipywidgets y Plotly (2A), avatares (4D), pruebas en hardware real (5A–5B), Unity y Unreal (6), CadQuery y Bambu (7).

---

## Fase 1: orquestación de agentes (3–4 semanas)

Meta: ver y dirigir a todos los agentes desde un solo lugar, como Cursor 3, Windsurf 2.0 o Antigravity.

**Base que ya existe:** `main/tasks.ts` (tareas en worktrees con cola, límites y rebase), `TasksPanel.tsx`, subagentes en `shared/agentKit.ts`, `delegate_to_ai`, `shared/agentModes.ts`, `main/runJournal.ts`.

### 1.1 Panel central de agentes

- [ ] Vista nueva "Agentes" (pestaña o ventana propia, Ctrl+Shift+A) con un tablero de columnas: _En cola · Trabajando · Esperando permiso · Listo para revisar · Terminado · Falló_.
- [ ] Cada tarjeta muestra:
  - el modelo, la rama o worktree y el tiempo;
  - el costo hasta ahora y el último paso;
  - botones Pausar, Detener, Abrir chat, Ver diff y Unir (merge).
- [ ] Entran los chats en pestañas, las tareas de `tasks.ts`, los subagentes, las automatizaciones y (en la Fase 9) los agentes de la nube.
- [ ] Filtro por proyecto o ventana, y un contador de aprobaciones pendientes en la barra de estado.
- [ ] Permisos: aprobar desde el tablero sin abrir el chat (la misma regla de `approvalPolicy.ts`).
- [ ] Pruebas: `test/agentsBoard.test.ts` (estados y transiciones) y prueba con Playwright con 3 tareas a la vez.

### 1.2 Mensajes entre agentes

- [ ] Herramienta `agent_message(to, text)` y una bandeja por agente. Un agente puede preguntar a otro ("¿ya terminaste la API?") o avisarle ("cambié el tipo `User`").
- [ ] `@nombre-del-agente` en el chat para mencionar otra sesión.
- [ ] Límite de mensajes por minuto, para que no entren en bucle.

### 1.3 Mejor de N y juez

- [ ] "Resolver con varios modelos": la misma tarea a 2–4 modelos, cada uno en su worktree (reusar `tasks.ts`).
- [ ] Un modelo "juez" compara los diffs, las pruebas y el costo, y propone el ganador o una mezcla. El usuario elige.
- [ ] Vista con los diffs lado a lado y una tabla (pruebas que pasan, archivos tocados, costo, tiempo).

### 1.4 Agente crítico

- [ ] Ajuste "Revisar antes de terminar": un segundo modelo (más barato o de otra marca) lee el plan y el diff final y lista problemas. El agente principal los corrige o explica por qué no.
- [ ] Se puede activar por modo (siempre en "acceso total", opcional en "agente").

### 1.5 Modelo automático

- [ ] Opción "Auto" en el selector de modelo. Elige por tipo de tarea (pregunta corta, edición pequeña, refactor grande, visión), por presupuesto y por los proveedores conectados.
- [ ] Reglas editables y un registro de por qué eligió cada modelo. Se apoya en `packages/core/src/omni.ts` (roles y respaldo).
- [ ] Usar el benchmark (Fase 0) para calibrar.

### 1.6 Aprobación automática inteligente

- [ ] Clasificador de riesgo para el modo "auto". Comandos de solo lectura y ediciones dentro del proyecto pasan solos. Borrar archivos, `git push --force`, red hacia fuera y archivos del sistema siempre preguntan.
- [ ] Primero con reglas (lista de patrones); después, opcional, un modelo local pequeño.
- [ ] Reglas que miran los parámetros de la herramienta (por ejemplo `run_command` con `npm test` sí, con `rm -rf` no).

### 1.7 Modo "hasta cumplir la meta"

- [ ] Comando `/meta <condición>` (por ejemplo "que pasen `pnpm test` y `pnpm lint`"). El agente repite trabajo → verificación → corrección hasta cumplirla, o hasta el límite de vueltas, costo o tiempo.
- [ ] Botón "Hasta que pasen las pruebas" en el chat (idea de README-ESTUDIO §6) que usa el panel de pruebas (`main/testing.ts`).

---

## Fase 2: contexto y conocimiento (2–3 semanas)

Meta: que el agente entienda proyectos grandes y que el usuario también.

**Base:** `main/knowledge.ts`, `SemanticSearch.tsx`, `shared/mentions.ts`, `@Docs`.

### 2.1 Mapa del código y wiki del repo

- [ ] "Mapa del proyecto": módulos, quién llama a quién, puntos de entrada y flujos principales, generado con el repo map (Fase 0) y un resumen de la IA por carpeta.
- [ ] Wiki automática en `.zinarix/wiki/*.md` (una página por módulo), que se actualiza cuando cambian los archivos (en segundo plano, con un modelo barato o local).
- [ ] Se puede mencionar en el chat: `@mapa` y `@wiki:modulo`.
- [ ] Vista interactiva (grafo con clic para abrir el archivo).

### 2.2 Diagramas

- [ ] Mostrar bloques ` ```mermaid ` como diagrama en el chat y en la vista previa de Markdown (mermaid.js, sin internet).
- [ ] Herramienta `diagram(type, source)`: arquitectura, secuencia, base de datos (ER) y diagramas de clases desde el código.
- [ ] Exportar a SVG o PNG (reusar `svg_export`).

### 2.3 Colecciones de contexto

- [ ] "Colecciones": un grupo con nombre de archivos, carpetas, páginas de @Docs, notas y enlaces (por ejemplo "Pagos", "Login").
- [ ] Se agrega al chat con `@colección:Pagos`. Se guarda en `.zinarix/collections/` para compartirlo por git.
- [ ] Mención de carpetas completas (`@carpeta/`) con límite de tamaño.

### 2.4 Memoria que se ordena sola

- [ ] Tarea nocturna, o al cerrar, que junta memorias repetidas, borra las viejas o contradictorias y propone cambios. El usuario aprueba en una lista.
- [ ] Categorías (preferencias, proyecto, personas, herramientas) y una pantalla para editarlas.
- [ ] Ajuste de temas sensibles que no se guardan nunca.

### 2.5 Búsqueda en internet de verdad

- [ ] Herramienta `web_search(query)` con proveedor elegible: Brave Search, Tavily, Exa, SearXNG propio (gratis) o el buscador del proveedor de IA (Perplexity, Gemini con grounding, OpenAI web search).
- [ ] Resultados con fuentes. `web_fetch(url)` lee la página como texto sin abrir el navegador visible.
- [ ] En modo 100 % local queda apagada o solo con SearXNG.

### 2.6 Búsqueda en todo el historial

- [ ] Buscar en todos los chats pasados (texto y por significado), con filtros por proyecto, modelo y fecha.
- [ ] "Retomar desde aquí": abrir un chat viejo en el punto encontrado.

---

## Fase 3: voz (1–2 semanas)

**Base:** `main/transcribe.ts` (whisper.cpp local y proveedores), `main/localVoice.ts`, voz del sistema ya usada en video, dictado del teléfono en `main/phone/phonePage.ts`.

### 3.1 Dictado en el escritorio

- [ ] Botón 🎤 en la caja de mensaje y atajo (mantener Ctrl+Espacio). Graba, transcribe con whisper local (gratis) o con el proveedor, y pone el texto en la caja.
- [ ] Dictado también en el editor (comentarios y Ctrl+K por voz).
- [ ] Palabras del proyecto (nombres de funciones y archivos) como pista para que escriba bien los términos técnicos.

### 3.2 Conversación por voz en tiempo real

- [ ] Modo "Hablar con el agente": voz de ida y vuelta con OpenAI Realtime o Gemini Live. Sin esas cuentas: whisper local + modelo de texto + voz del sistema.
- [ ] El agente cuenta su avance en voz alta ("ya cambié 3 archivos, ¿corro las pruebas?") y el usuario aprueba diciendo "sí".
- [ ] Interrumpir hablando. Indicador claro de micrófono abierto. Nunca se graba sin el botón activo.

### 3.3 Resúmenes en audio

- [ ] "Escuchar el resumen" de una tarea larga o del día (con `generate_speech` o la voz gratis del sistema).

---

## Fase 4: MCP completo y ecosistema (3–4 semanas)

**Base:** `main/mcp.ts` (stdio y HTTP, solo encabezados fijos), `McpSettings.tsx`, `providers/adapters/cli-agent.ts`, extensiones de Open VSX en `main/extensions/*`.

### 4.1 MCP completo

- [ ] **OAuth 2.1 con PKCE** para servidores MCP remotos (descubrimiento del servidor de autorización, registro dinámico de clientes, renovar tokens). Tokens en el llavero del sistema.
- [ ] **Recursos** (`resources/list`, `read`, suscripciones), **prompts** (aparecen como comandos `/`), **elicitación** (el servidor pide un dato y se muestra un formulario), **sampling** (con permiso y presupuesto) y **roots**.
- [ ] **MCP Apps** (interfaces que trae el servidor), mostradas en un iframe aislado.
- [ ] Carga diferida: buscar herramientas sin cargar todas (como `use_tools` en `main/toolGroups.ts`).
- [ ] Permiso por herramienta MCP: permitir, preguntar o bloquear.

### 4.2 Zinarix como servidor MCP

- [ ] `omni mcp` o un ajuste "Exponer Zinarix por MCP" (stdio y HTTP local con token). Claude Code, Cursor, Codex u otros agentes usan las herramientas de Zinarix: navegador, video, CAD, Godot, Blender, Docker, búsqueda semántica, correo.
- [ ] Cada herramienta pasa por la misma política de aprobación. Lista blanca de qué se expone.

### 4.3 Tienda de MCP, plugins y skills

- [ ] Formato de **plugin** de Zinarix: carpeta o .zip con skills, comandos, hooks, subagentes y servidores MCP. Compatible con el formato de plugins de Claude Code y con los _Powers_ de Kiro donde se pueda.
- [ ] **Tienda** dentro de la app: catálogo firmado (como `catalog/providers.json`), búsqueda, instalar con un clic, pedir los datos al instalar (claves) y actualizar.
- [ ] Escaneo de seguridad del plugin antes de instalarlo (permisos que pide, comandos que corre, red).
- [ ] "Costo de contexto" de cada skill y plugin (cuántos tokens agrega).
- [ ] Evaluar un plugin contra el benchmark, con y sin él.

### 4.4 Alojar agentes externos (ACP)

- [ ] Soporte de **Agent Client Protocol** (Zed) para correr Claude Code, Codex, Gemini CLI, Junie, OpenCode y otros dentro de Zinarix, con su diff, sus permisos y el panel de agentes (Fase 1). Hoy `cli-agent.ts` los maneja por la terminal; ACP da edición y permisos propios.
- [ ] Registro de agentes ACP para instalarlos desde la tienda.

### 4.5 Llegar desde otro editor sin perder nada

- [ ] **Importar de VS Code, Cursor, Windsurf y JetBrains:** ajustes, atajos (keymap), tema, fragmentos y lista de extensiones (instalar las que existan en Open VSX).
- [ ] Mapas de atajos listos: "VS Code", "JetBrains", "Sublime", "Vim".
- [ ] Leer también `.windsurfrules`, `.kiro/steering/*.md`, `GEMINI.md` y `.github/instructions/*.instructions.md` (hoy `shared/rules.ts` no los lee).

---

## Fase 5: crear y publicar apps desde un prompt (4–6 semanas)

Meta: competir con Lovable, Bolt, v0 y Replit, pero en el escritorio y con cualquier modelo.

**Base:** modo diseño (`main/design/*`), vista previa en vivo (`design/live.ts`), Supabase, Vercel, Netlify, Cloudflare, Firebase, Stripe (modo prueba), Expo EAS, centro de seguridad (`main/security.ts`).

### 5.1 Plantillas full-stack

- [ ] Asistente "Nueva app": eliges el tipo (página, tienda, panel, SaaS con login, app móvil Expo, API) y escribes la idea. Se crea el proyecto con la pila elegida (Next.js, Vite + React, Astro, SvelteKit, Expo) y se abre la vista previa.
- [ ] Herramienta `app_new(template, folder, idea)`, como `game_new`.
- [ ] Plantillas probadas que compilan sin internet (con caché de dependencias), en español e inglés.

### 5.2 Backend que se conecta solo

- [ ] Un clic: crear el proyecto de Supabase (o Firebase), las tablas desde el modelo de datos que propone la IA, la seguridad por filas (RLS), el login (correo, Google, GitHub) y el almacenamiento de archivos.
- [ ] Variables y secretos en `.env` local y en Vercel o Netlify, sin mostrar valores.
- [ ] Migraciones como archivos del proyecto. Base de prueba y base de producción separadas.
- [ ] Opción 100 % local: SQLite o Postgres en Docker (reusar el panel de Docker).

### 5.3 Pagos y servicios

- [ ] Pagos de punta a punta: productos y precios en Stripe, checkout, webhooks y página de cuenta. Añadir **Mercado Pago** y **PayPal**, que piden mucho en Latinoamérica.
- [ ] Correo transaccional (Resend o SMTP), analítica (Plausible o Umami) y formularios.

### 5.4 Editar la app sin código

- [ ] **Comentarios pegados en la vista previa:** clic en cualquier parte, escribes "más grande" o "cambia el color" y la IA lo hace. Varios comentarios se mandan juntos.
- [ ] **Sistema de diseño:** colores, tipografías y componentes del proyecto en un panel; cambiar uno actualiza toda la app.
- [ ] Pantalla del teléfono y la tableta en la vista previa (tamaños rápidos).

### 5.5 Publicar seguro

- [ ] **Revisión de seguridad antes de publicar** (reusar `security.ts`): secretos expuestos, RLS apagada, dependencias vulnerables (osv.dev), encabezados. Los hallazgos críticos bloquean la publicación hasta corregirlos o aceptarlos por escrito.
- [ ] **SBOM** (lista de componentes) en CycloneDX o SPDX.
- [ ] Publicar también en **Fly.io, Render y Railway**, y dominio propio con verificación DNS guiada.
- [ ] Después de publicar: revisar la URL en el navegador integrado y avisar si hay errores en la consola.

### 5.6 Vista móvil

- [ ] Para plantillas Expo: código QR para Expo Go y vista en el emulador (reusar `main/mobile/*`). Subir a TestFlight y Play Store ya está en `integrations/stores.ts`.

---

## Fase 6: revisión, calidad y terminal (2–3 semanas)

**Base:** `main/review.ts`, `CodeReview.tsx`, `main/watch.ts`, `.github/actions/zinarix-review` y `zinarix-agent`, `agent-fix.yml`, `main/testing.ts`.

### 6.1 Bot de revisión de PR

- [ ] **Zinarix Review como GitHub App** instalable (además de la Action): revisa cada PR, comenta en líneas y resume.
- [ ] "Arreglar" en cada comentario: lanza un agente (local, o en la nube con la Fase 9) que sube el arreglo a la rama.
- [ ] Marca como resueltos los comentarios ya corregidos.
- [ ] Reglas del equipo en `.zinarix/review.md`. Aprender de los comentarios aceptados o rechazados.
- [ ] También GitLab y Bitbucket.

### 6.2 IA en la terminal

- [ ] Cuando un comando falla: botón "Explicar y arreglar" con la salida ya adjunta.
- [ ] Escribir en lenguaje normal en la terminal (`# lista los puertos abiertos`): la IA propone el comando y no se ejecuta hasta que el usuario presiona Enter.
- [ ] Autocompletado de comandos con historial y la IA (como Warp).
- [ ] Agente que maneja programas interactivos (REPL, `npm init`, prompts) en la terminal real.

### 6.3 Pruebas

- [ ] "Generar pruebas" desde el panel de pruebas o con clic derecho en una función. Detecta el framework (Vitest, Jest, pytest, Go test, JUnit), escribe las pruebas, las corre y las corrige hasta que pasen.
- [ ] Cobertura en el margen del editor (líneas cubiertas y no cubiertas).
- [ ] Pruebas de punta a punta (end-to-end): la IA usa el navegador integrado para probar la app y graba un video o capturas como prueba (como Antigravity y Cursor).

### 6.4 Profiler

- [ ] Perfil de CPU y memoria para Node (CDP, ya hay cliente en `main/debug/*`) y Python (py-spy). Gráfica de llamas, y "¿por qué es lento?" que manda el perfil a la IA.

---

## Fase 7: editor clásico (2–3 semanas)

### 7.1 Rápidos (1–3 días cada uno)

- [ ] **Modo Vim** (`monaco-vim`), con ajuste y la línea de estado de Vim.
- [ ] **Emmet** para HTML, JSX y CSS (`emmet-monaco-es`).
- [ ] **Visor de CSV y TSV** en tabla: ordenar, filtrar y editar celdas. Abrir también Excel y Parquet como solo lectura. "Preguntar a la IA sobre estos datos".
- [ ] **Vista previa de Markdown** con Mermaid (Fase 2.2) y desplazamiento sincronizado.

### 7.2 Historial local

- [ ] Guardar una copia de cada archivo al guardarlo (límite por tamaño y días) en `.zinarix/history` o en la carpeta de datos de la app.
- [ ] Panel "Historial" del archivo: comparar con cualquier versión y restaurarla. Juntar con los puntos del agente y los commits de git en una sola línea de tiempo.

### 7.3 Refactorizaciones

- [ ] Mostrar las _code actions_ del LSP (bombilla): extraer función o variable, ordenar imports, implementar interfaz, arreglos rápidos. Hoy solo está renombrar.
- [ ] Refactors con IA en varios archivos con vista previa: "mover a otro archivo", "convertir a async", "cambiar la firma y arreglar todas las llamadas".

### 7.4 Bases de datos y APIs

- [ ] **Panel de bases de datos** general: Postgres, MySQL, SQLite, SQL Server, Mongo y Redis. Lista de tablas, ver y editar filas, ejecutar SQL con autocompletado, exportar. Contraseñas en el llavero. La IA escribe la consulta desde lenguaje normal.
- [ ] **Cliente REST con interfaz:** colecciones, entornos, historial, importar Postman, OpenAPI y `.http`, y generar el código de la petición. El motor ya existe en `integrations/openapi.ts`.

---

## Fase 8: desarrollo remoto (4–6 semanas)

### 8.1 SSH remoto

- [ ] Abrir una carpeta en otra máquina por SSH (`ssh2`, con llaves del agente SSH o de `~/.ssh/config`).
- [ ] Explorador, editor y terminal sobre la conexión. El agente ejecuta herramientas en la máquina remota (un pequeño servidor auxiliar se instala allá, como hace VS Code Remote).
- [ ] Reenvío de puertos para ver la app remota en el navegador integrado.

### 8.2 Dev containers

- [ ] Leer `.devcontainer/devcontainer.json`, construir o levantar el contenedor (reusar el panel de Docker) y trabajar dentro: terminal, LSP y el agente.
- [ ] Botón "Reabrir en contenedor". Plantillas de devcontainer por lenguaje.
- [ ] Ventaja de seguridad: el modo "acceso total" puede correr dentro del contenedor.

### 8.3 WSL

- [ ] Abrir carpetas de WSL como espacio de trabajo (rutas `\\wsl$`, LSP y herramientas dentro de WSL), no solo como terminal.

---

## Fase 9: nube y "siempre encendido" (4–6 semanas)

**Base:** `packages/server` (vacío), `main/automations.ts`, `main/phone/*` (túnel y emparejamiento), GitHub Actions del agente, `website/api` en Vercel y Supabase.

### 9.1 Agentes en la nube

- [ ] **Primera versión sin servidor propio:** usar los runners de GitHub Actions del usuario (`zinarix-agent` ya existe). Desde Zinarix: "Mandar esta tarea a la nube", que crea el workflow, lo sigue en vivo en el panel de agentes y trae el PR.
- [ ] **Segunda versión:** `packages/server` con una VM o contenedor por tarea, en la nube del propio usuario (Google Cloud Run, Fly.io o un VPS por SSH, usando la Fase 8), y control del navegador dentro de la VM para probar.
- [ ] Pasar una sesión de la PC a la nube y de regreso, con el contexto.

### 9.2 Disparadores por eventos

- [ ] Automatizaciones con disparadores además del horario:
  - issue nuevo o con etiqueta;
  - PR abierto o comentario `@zinarix`;
  - error nuevo en Sentry;
  - despliegue fallido en Vercel;
  - webhook genérico;
  - correo con cierto asunto.
- [ ] Bandeja de resultados en el panel de agentes, con límite de gasto por automatización.
- [ ] Recordatorios que se pone el propio agente ("revisar el despliegue en 30 min").

### 9.3 Seguir desde cualquier lugar

- [ ] La app del teléfono muestra el panel de agentes: aprobar, ver diffs y unir.
- [ ] **Notificaciones push** cuando un agente termina, falla o pide permiso, también con la app del teléfono cerrada (pendiente de 5C en el otro plan).
- [ ] Versión web ligera del panel de agentes (por el túnel ya existente).

### 9.4 Artefactos compartibles

- [ ] Una respuesta del chat (HTML, gráfica, documento, demo) se publica como página por enlace: en Vercel o Netlify del usuario, o en su Supabase, con caducidad y contraseña opcionales.
- [ ] Recorridos generados por el agente: resumen, capturas y video de la prueba, listos para mandar.

---

## Fase 10: chat y modelos locales (2–3 semanas)

### 10.1 Mejoras del chat

- [ ] **Ramas:** editar un mensaje viejo o regenerar crea una rama, con flechas ‹ 1/3 › para moverse entre versiones. Hoy se puede regenerar, pero no hay árbol de versiones.
- [ ] **Artefactos en el chat:** HTML, SVG, React y gráficas en un panel lateral aislado, con "editar", "abrir en el navegador" y "guardar en el proyecto".
- [ ] **Biblioteca de prompts y personas** (globales y por proyecto) con variables `{{archivo}}` y una galería de ejemplos.
- [ ] Medidor de contexto y costo en vivo en la caja de mensaje (idea de README-ESTUDIO §6).

### 10.2 Gestor de modelos locales

- [ ] Pantalla "Modelos locales": buscar en Ollama y Hugging Face (GGUF), descargar con progreso, y ver si caben en la PC (RAM y VRAM detectadas, cuantización, velocidad estimada).
- [ ] Borrar, actualizar y fijar el modelo por defecto. "Recomendado para tu PC" para chat, código, Tab y embeddings.
- [ ] Usar un modelo de otra PC de la casa como si fuera local (como LM Link), por la red o el túnel.

### 10.3 Flujos visuales

- [ ] Editor de flujos sin código (nodos: disparador → IA → herramienta → condición → acción) que se guardan como automatizaciones (Fase 9.2).

### 10.4 Ajustar un modelo con tus datos

- [ ] "Ajustar un modelo": LoRA local con Unsloth o MLX, o en la nube con OpenAI, Together o Vertex, con los datos del proyecto o del chat. Ninguno de los rivales revisados lo tiene: puede ser un punto diferenciador.

### 10.5 Oficina

- [ ] Abrir y editar Excel, Word y PowerPoint con la IA dentro de Zinarix (leer, cambiar y generar). Después, complementos para Office.

---

## Fase 11: equipos y empresa (6–8 semanas)

Depende de la Fase 9 (servidor) y de las cuentas de Zinarix (`main/zinarixAccount.ts`, `website/api`).

### 11.1 Equipos

- [ ] Organización con miembros y roles (dueño, admin, miembro). Invitación por correo, con verificación de correo y cambio de contraseña (pendiente en README-ESTUDIO).
- [ ] Reglas, skills, plugins, colecciones y MCP compartidos por el equipo.
- [ ] Licencia de equipo en el plan Pro (asientos).

### 11.2 Administración

- [ ] Panel web de gasto por persona y por proveedor, límites por persona, y modelos y proveedores permitidos.
- [ ] Políticas centrales que la app aplica:
  - modo 100 % local obligatorio;
  - plugins permitidos o bloqueados;
  - "nunca acceso total";
  - archivos excluidos de la IA.
- [ ] Registro de auditoría (quién aprobó qué comando y qué cambió el agente).
- [ ] SSO (Google Workspace, Microsoft Entra, SAML u OIDC) y SCIM más adelante.

### 11.3 Compartir y colaborar

- [ ] Compartir un chat o una sesión de agente por enlace (solo lectura o con permiso para continuar).
- [ ] **Edición en vivo entre varias personas** (Yjs/CRDT sobre el túnel o el servidor), con cursores, seguir a otra persona y chat del equipo. Es lo más caro: dejarlo al final de esta fase.

---

## Fase 12: idiomas, telemetría y lanzamiento (continuo)

- [ ] **Idiomas:** primero portugués (Brasil), luego francés, alemán, japonés, chino e hindi. Requiere terminar C9 (un solo `t()`).
- [ ] **Telemetría opcional y anónima** (apagada por defecto, se pregunta al instalar): errores y qué funciones se usan, sin código ni texto. Sirve para decidir el orden de las fases.
- [ ] **Página de comparación** en el sitio: Zinarix frente a Cursor, Windsurf, Copilot, Lovable y LM Studio, con esta tabla.
- [ ] **Firma de binarios** (README-ESTUDIO D2): sin ella, Windows bloquea la app y eso frena todo lo demás.

---

## 4. Calendario sugerido

| Mes | Fases         | Resultado visible para el usuario                                                |
| --- | ------------- | -------------------------------------------------------------------------------- |
| 1   | 0 + 3 + 7.1   | Dictado por voz, Vim, Emmet, CSV, repo map, caché de prompts                     |
| 2   | 1             | Panel de agentes, varios modelos con juez, crítico, modo "hasta cumplir la meta" |
| 3   | 2 + 4.1 + 4.5 | Mapa del código, diagramas, búsqueda web, MCP con OAuth, importar de VS Code     |
| 4–5 | 5             | "Nueva app" desde un prompt con login, base de datos, pagos y publicación segura |
| 6   | 4.2–4.4 + 6   | Zinarix como MCP, tienda de plugins, ACP, bot de PR, IA en la terminal           |
| 7–8 | 8 + 9.1–9.2   | SSH, dev containers, agentes en la nube y por eventos                            |
| 9   | 9.3–9.4 + 10  | Panel en el teléfono, artefactos compartibles, ramas del chat, modelos locales   |
| 10+ | 11 + 12       | Equipos, administración, colaboración en vivo, más idiomas                       |

## 5. Cómo marcar el avance

Igual que en `PLAN-FASES-FUNCIONES.md`: `[ ]` pendiente, `[~]` a medias, `[x]` hecho con la fecha, el código y la prueba (`test/*.test.ts` y Playwright en la app real). Antes de empezar una subfase, buscar en el código otra vez: varias sesiones trabajan en el repo a la vez y algo de esto puede aparecer entre tanto.

## 6. Fuentes principales

- **Cursor:** cursor.com/changelog, cursor.com/blog/cursor-3, cursor.com/blog/bugbot-autofix
- **Windsurf y Devin:** devin.ai/blog/windsurf-2-0, cognition.ai/blog/codemaps, docs.devin.ai/release-notes
- **Copilot:** github.blog/changelog (Universe 2026), code.visualstudio.com/blogs/2026/02/26/long-distance-nes
- **Kiro:** kiro.dev/docs
- **Antigravity:** developers.googleblog.com (Antigravity)
- **Zed:** zed.dev/ai/agent
- **JetBrains:** blog.jetbrains.com/ai/2026/10/air-in-ides-eap
- **Augment:** augmentcode.com/changelog
- **Warp:** warp.dev/newsroom (Oz)
- **Claude Code:** code.claude.com/docs/en/whats-new
- **Codex:** openai.com/index/codex-for-almost-everything
- **Gemini CLI:** geminicli.com/docs/changelogs
- **Replit:** docs.replit.com/updates
- **Lovable:** docs.lovable.dev/changelog
- **Bolt:** support.bolt.new/release-notes
- **v0:** vercel.com/blog/introducing-the-new-v0
- **Base44:** docs.base44.com/changelog
- **Open WebUI:** releasebot.io/updates/open-webui
- **LibreChat:** librechat.ai/blog
- **LobeHub:** lobehub.com/blog
- **Msty:** msty.ai/changelog
- **AnythingLLM:** docs.anythingllm.com
- **Jan:** jan.ai/changelog
- **LM Studio:** lmstudio.ai/changelog

> Los datos de la competencia vienen sobre todo de los blogs y changelogs de cada empresa. Lo que ellas dicen de velocidad o calidad no se comprobó.
