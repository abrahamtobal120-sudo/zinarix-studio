# Banco de tareas del agente

Mide qué tan bien resuelve tareas reales el agente de Zinarix (`omni agent`), con cualquier
modelo conectado. Sirve para saber si un cambio en el motor del agente mejora o empeora, y lo
usan las fases que lo piden (calibrar el modelo «Auto», evaluar un plugin con y sin él).

## Uso

```bash
pnpm build                                        # el banco usa apps/cli/dist
pnpm evals:check                                  # comprueba las tareas, sin usar ningún modelo
pnpm evals --list                                 # las 36 tareas con su categoría
pnpm evals --model ollama/qwen2.5-coder:7b        # corre todas con ese modelo (gratis, local)
pnpm evals --model openai/gpt-5-mini --task 03,12 --runs 3 --label antes-de-A5
pnpm evals --model ollama/qwen2.5-coder:7b --category python,typescript
```

Opciones: `--task` (prefijos separados por coma), `--category` (categorías separadas por
coma), `--runs` (repeticiones), `--max-steps` (pasos por tarea, 25 por omisión), `--timeout`
(segundos por tarea, 600), `--keep` (no borra las carpetas de trabajo) y `--label` (nombre del
archivo de resultados).

Imprime una tabla por tarea (resuelta o no, pasos, herramientas y errores, tokens, costo y
tiempo) y otra por categoría, y guarda el reporte en `evals/results/<fecha>-<etiqueta>.json`:

- `summary`: modelo, tareas, aciertos y porcentaje, tokens, costo en dólares (`null` si el
  proveedor no da precio), segundos, pasos, errores de herramientas y tiempos agotados;
- `summary.byCategory`: lo mismo por categoría;
- `summary.byTask`: cuántas corridas de cada tarea pasaron (con `--runs` muestra las tareas
  que a veces pasan y a veces no);
- `rows`: una fila por corrida, con el motivo del fallo (`checkDetail`, `error`).

Correr el banco con un modelo de pago cuesta dinero: cada tarea es una sesión completa del
agente. Con `qwen2.5-coder:7b` en una PC sin GPU cada tarea tarda unos 6 minutos.

## Calibrar el modelo «Auto»

`evals/compare-auto.mjs` corre cada tarea dos veces, con `omni agent -m auto` (Auto elige el
modelo con las reglas de tu configuración) y con un modelo fijo, y compara por tarea y por tipo
de tarea (pregunta corta, edición, refactor grande):

```bash
node evals/compare-auto.mjs --fixed openai/gpt-5-mini --dry          # qué elegiría Auto, gratis
node evals/compare-auto.mjs --fixed ollama/qwen2.5-coder:7b --task 01,04,11,29
node evals/compare-auto.mjs --from auto.json fijo.json               # dos reportes de run.mjs
```

Acepta las mismas opciones que `run.mjs` (`--task`, `--category`, `--runs`, `--max-steps`,
`--timeout`, `--keep`, `--label`) y `--lang es|en`. Imprime una tabla por tarea (qué modelo
eligió Auto, quién resolvió, costo y tiempo), otra por tipo de tarea y las sugerencias: subir un
nivel donde Auto pierde tareas que el modelo fijo resuelve (o fijar ese modelo si ya estaba en el
más capaz) y bajar uno donde el fijo resuelve lo mismo por menos del 80 % del costo. Termina con
el `omni config set autoRules '…'` que las aplica (o se cambian en Ajustes → Modelo Auto) y guarda
`evals/results/<fecha>-auto-vs-<modelo>.json`.

## Evaluar un plugin (con y sin él)

`evals/compare-plugin.mjs` corre cada tarea dos veces con el mismo modelo, sin el plugin y con
él, y compara por tarea: cuáles ayudó a resolver, cuáles empeoró y cuánto cambian los tokens de
entrada, el costo y el tiempo:

```bash
node evals/compare-plugin.mjs --plugin ruta/al/plugin --model ollama/qwen2.5-coder:7b --task 01,29
node evals/compare-plugin.mjs --from sin.json con.json      # dos reportes de run.mjs
pnpm evals --model ollama/qwen2.5-coder:7b --plugin ruta/al/plugin   # solo con el plugin
```

Acepta las mismas opciones que `run.mjs` y `--lang es|en`. Termina con un veredicto (MEJORA,
EMPEORA o IGUAL) y guarda `evals/results/<fecha>-plugin-<nombre>-<modelo>.json`. Ajustes →
Plugins (botón «Revisión» de cada plugin) da este comando listo para copiar.

El plugin (los mismos formatos que la app: Zinarix, Claude Code, Kiro Power o una carpeta) se
pone en la copia de cada tarea **antes** de la foto inicial, así que no cuenta como cambio del
agente (`evals/plugin.mjs`): sus archivos en `__plugin/<nombre>/`, cada skill en
`.zinarix/skills/__<plugin>-<skill>/` y sus hooks en `.zinarix/settings.json` con
`${CLAUDE_PLUGIN_ROOT}` apuntando a esa copia, porque ahí es donde `omni agent` lee skills y
hooks. Sus subagentes, comandos «/» y servidores MCP no se evalúan (`omni agent` no los usa) y
el reporte lo dice.

## Cómo es una tarea

```
evals/tasks/<id>/
  task.json     título, categoría, prompt y opciones (ver abajo)
  repo/         el proyecto sobre el que trabaja el agente (se copia a una carpeta temporal)
  setup.mjs     opcional: genera en la copia las partes grandes (así git no las guarda)
  check.mjs     comprobación oculta: se copia solo cuando el agente terminó; código 0 = resuelta
  solution/     solución de referencia que se copia encima de repo/ (la usa `pnpm evals:check`)
  solution.mjs  o un script que la aplica (para archivos generados, o para borrar y mover)
```

Opciones de `task.json`:

| Campo          | Qué hace                                                                       |
| -------------- | ------------------------------------------------------------------------------ |
| `category`     | obligatoria; una de las de la tabla de abajo                                   |
| `approve`      | nivel de aprobación del agente: `full` (por omisión), `auto-edit`, `read-only` |
| `unchanged`    | `true`: la tarea falla si el agente cambió, creó o borró cualquier archivo     |
| `crlf`         | archivos que se pasan a fin de línea de Windows al preparar la tarea           |
| `requires`     | `python` o `typescript`: la tarea se salta si falta (en CI no puede faltar)    |
| `maxSteps`     | pasos para esta tarea (si no, `--max-steps`)                                   |
| `timeout`      | segundos para esta tarea, si necesita más que `--timeout`                      |
| `checkTimeout` | segundos para la comprobación (60 por omisión)                                 |

- El agente nunca ve `check.mjs`, `setup.mjs` ni la solución.
- La respuesta final del agente se guarda en `__answer__.txt` antes de la comprobación (para
  tareas de solo lectura).
- Las comprobaciones reciben `EVAL_PYTHON` (un Python 3 que funciona) y `EVAL_TSC` (el `tsc.js`
  del TypeScript de este repo) en su entorno. Los archivos que escriben (pruebas ocultas,
  sondas de tipos) empiezan con `__` y no cuentan como cambios del agente.
- Las tareas de pruebas corren su propia copia de las pruebas, para que el agente no gane
  debilitándolas.
- Las tareas no instalan nada: Node (que ejecuta `.ts` sin compilar) y, para las de Python,
  Python 3 con su biblioteca estándar.

`pnpm evals:check` exige que haya entre 30 y 50 tareas, que todas las categorías tengan al
menos una, que cada `task.json` sea válido y que cada tarea **falle** tal como viene y **pase**
con su solución. Corre en CI. `tests/evals.test.ts` prueba el corredor con un agente falso.

## Qué cubren las 36 tareas

| Categoría    | Tareas                | Qué mide                                                                                                             |
| ------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `bugfix`     | 01, 04, 08, 26–28, 36 | errores con la causa a la vista, asíncronos, caché con carrera, regex, zona horaria y rendimiento                    |
| `feature`    | 02, 09, 35            | escribir código desde una especificación                                                                             |
| `multi-file` | 07, 25, 30, 31        | cambios coordinados en código, configuración, documentación y changelog                                              |
| `refactor`   | 03, 23, 24, 33        | renombrar, quitar código muerto, extraer una función, mover un módulo                                                |
| `read-only`  | 11, 29                | responder siguiendo el código sin tocar nada                                                                         |
| `format`     | 12, 32                | respetar CRLF, tabuladores, UTF-8 con acentos y emoji                                                                |
| `cli`        | 05, 34                | ampliar programas de línea de comandos                                                                               |
| `tests`      | 06, 19, 20            | correr las pruebas del proyecto y arreglar el código, y escribir pruebas (se comprueban con mutantes)                |
| `typescript` | 13–15                 | tipos estrictos sin atajos (`any`, `!`, `@ts-ignore`), uniones y campos nuevos; pasa `tsc`                           |
| `python`     | 16–18                 | arreglar, implementar desde un docstring y hacer pasar `unittest`                                                    |
| `large`      | 10, 21, 22            | proyectos y archivos grandes que llenan el contexto (un log de 2 800 líneas, 60 módulos, un archivo de 2 300 líneas) |
