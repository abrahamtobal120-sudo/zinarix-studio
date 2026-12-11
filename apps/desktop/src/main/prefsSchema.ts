import { z } from 'zod';
import { DEFAULT_PREFS, type Prefs } from '../shared/api.js';

/**
 * Validation of the preferences, kept apart from main.ts so a test can run it without
 * Electron. main.ts checks the patch of 'app:setPrefs' with it, and 0B.2 turns the same
 * shape into the JSON schema of the editable settings.json (validation, hover and
 * completion in Monaco) and reads that file back.
 */

/** Same rule as helper.ts (a local Ollama model name, "qwen2.5:1.5b"). */
const MODEL_NAME = /^[A-Za-z0-9][\w.\-/]{0,98}(:[\w.\-]{1,60})?$/;

/**
 * Rediseño F1.5.1: the accessibility and interface preferences (the 12 keys of
 * docs/rediseno, table 0.7).
 */
export const uiPrefsShape = {
  reduceMotion: z
    .enum(['system', 'on', 'off'])
    .describe('Menos movimiento: seguir al sistema ("system"), siempre ("on") o nunca ("off").'),
  fontScale: z
    .number()
    .int()
    .min(80)
    .max(200)
    .multipleOf(10)
    .describe('Tamaño del texto de la interfaz, en por ciento (80–200, de 10 en 10).'),
  colorVision: z
    .enum(['none', 'protan', 'deutan', 'tritan'])
    .describe('Colores de los estados (bien, peligro, diff) para un tipo de daltonismo.'),
  followSystemContrast: z
    .boolean()
    .describe('Usar el tema de alto contraste mientras el sistema lo pida.'),
  focusRing: z.enum(['normal', 'thick']).describe('Grosor del anillo de foco del teclado.'),
  largeTargets: z.boolean().describe('Zonas de clic más grandes (32 px en vez de 24 px).'),
  singleKeyShortcuts: z
    .boolean()
    .describe('Atajos de una sola tecla en los estudios (video, pintura, vectores, 3D).'),
  announce: z
    .enum(['off', 'brief', 'full'])
    .describe('Cuánto le cuenta la app al lector de pantalla.'),
  captionsDefault: z
    .boolean()
    .describe('Estudio de video: subtítulos encendidos de entrada al exportar.'),
  showVersionInStatusBar: z.boolean().describe('Mostrar la versión en la barra de estado.'),
  devMode: z.boolean().describe('Modo desarrollador.'),
  flags: z
    .record(z.string().max(40), z.boolean())
    .refine((f) => Object.keys(f).length <= 50, { message: 'too many flags' })
    .describe('Funciones experimentales: nombre → encendida.'),
} satisfies { [K in keyof Prefs]?: z.ZodType<Prefs[K]> };

/** The keys above, for the tests. */
export const UI_PREF_KEYS = Object.keys(uiPrefsShape) as (keyof typeof uiPrefsShape)[];

/** Every preference, in the order settings.json lists them. */
export const prefsShape = {
  uiZoom: z
    .number()
    .int()
    .min(50)
    .max(300)
    .describe('Tamaño de toda la interfaz, en por ciento (100 = tamaño real).'),
  fontSize: z.number().int().min(8).max(40).describe('Tamaño de letra del editor, en px.'),
  fontFamily: z.string().max(300).describe('Fuentes del editor, como en CSS (font-family).'),
  tabSize: z.number().int().min(1).max(16).describe('Espacios por tabulación.'),
  wordWrap: z.boolean().describe('Ajuste de línea: partir las líneas largas a lo ancho.'),
  minimap: z.boolean().describe('Minimapa a la derecha del editor.'),
  lineNumbers: z.boolean().describe('Números de línea.'),
  formatOnSave: z.boolean().describe('Dar formato al guardar.'),
  autoSave: z.boolean().describe('Guardar solo, un segundo después de escribir.'),
  inlineCompletions: z
    .boolean()
    .describe('Sugerencias de IA mientras escribes (texto gris; gasta tokens).'),
  projectRules: z.boolean().describe('Mandar .zinarix/rules.md (o AGENTS.md) al chat y al agente.'),
  progressNotes: z
    .boolean()
    .describe(
      'Avance de la IA: mientras trabaja, el modelo más barato escribe en el chat qué va haciendo.',
    ),
  keybindings: z
    .record(z.string().max(100), z.string().max(60))
    .describe('Atajos propios: id del comando → atajo ("Ctrl+Shift+G").'),
  lsp: z
    .boolean()
    .describe(
      'Servidores de lenguaje (Python, Go, Rust…): ir a la definición, renombrar, errores.',
    ),
  lspCommands: z
    .record(z.string().max(64), z.string().max(2000))
    .describe(
      'Id de lenguaje de Monaco → comando de su servidor de lenguaje (reemplaza el que trae).',
    ),
  nextEdit: z
    .boolean()
    .describe('Predecir la siguiente edición (Tab salta ahí); va junto con inlineCompletions.'),
  autoImport: z.boolean().describe('Agregar los imports que faltan al aceptar una sugerencia.'),
  autoDefault: z
    .boolean()
    .describe(
      '«Auto» es el modelo predeterminado: elige el modelo de cada turno en los chats sin modelo propio.',
    ),
  helperBubble: z.boolean().describe('Botón redondo «Ayuda de Varen» en la esquina.'),
  helperModel: z
    .string()
    .regex(MODEL_NAME)
    .describe('Modelo local de Ollama del asistente de ayuda ("qwen2.5:1.5b").'),
  windowEffects: z
    .boolean()
    .describe(
      'Mica (Windows 11) o transparencia (macOS) detrás de la barra de título y la lateral.',
    ),
  taskParallel: z
    .number()
    .int()
    .min(1)
    .max(8)
    .describe('Tareas en segundo plano a la vez (1–8; las demás esperan en la cola).'),
  criticAgent: z
    .boolean()
    .describe(
      'Revisar antes de terminar en los modos agente y auto: un segundo modelo lee el plan y el diff y lista problemas (en acceso total siempre).',
    ),
  criticModel: z
    .string()
    .max(200)
    .regex(/^$|^[^/\s]+\/\S+$/)
    .describe(
      'Modelo revisor ("proveedor/modelo"); vacío = uno más barato o de otra marca, elegido solo.',
    ),
  riskJudge: z
    .boolean()
    .describe(
      'En modo auto, un modelo local pequeño decide los comandos que las reglas no saben clasificar (si duda o falla, pregunta).',
    ),
  riskJudgeModel: z
    .string()
    .max(200)
    .regex(/^$|^[^/\s]+\/\S+$/)
    .describe('Modelo local que decide ("proveedor/modelo"); vacío = el más pequeño que haya.'),
  voiceBackend: z
    .enum(['auto', 'openai', 'gemini', 'local'])
    .describe(
      'Hablar con el agente: "auto" (OpenAI Realtime, luego Gemini Live, luego whisper + el modelo del chat + la voz del sistema), o uno fijo.',
    ),
  voiceOpenaiModel: z
    .string()
    .max(100)
    .regex(/^[\w.\-]*$/)
    .describe('Modelo de OpenAI Realtime para hablar; vacío = gpt-realtime.'),
  voiceGeminiModel: z
    .string()
    .max(100)
    .regex(/^[\w.\-/]*$/)
    .describe('Modelo de Gemini Live para hablar; vacío = el de siempre.'),
  audioSummaryModel: z
    .string()
    .max(200)
    .regex(/^$|^[^/\s]+\/\S+$/)
    .describe(
      'Escuchar el resumen: modelo que escribe el texto ("proveedor/modelo"); vacío = uno local o el más barato.',
    ),
  mcpSamplingModel: z
    .string()
    .max(200)
    .regex(/^$|^[^/\s]+\/\S+$/)
    .describe(
      'MCP: modelo que contesta cuando un servidor pide una respuesta de IA (sampling); vacío = el que sugiere el servidor, uno local o el más barato.',
    ),
  mcpSamplingBudget: z
    .number()
    .min(0)
    .max(100)
    .describe(
      'MCP: US$ que cada servidor puede gastar al día en respuestas de IA (los modelos locales son gratis).',
    ),
  mcpSamplingMaxTokens: z
    .number()
    .int()
    .min(16)
    .max(32000)
    .describe('MCP: tokens máximos de cada respuesta de IA que pide un servidor.'),
  mcpToolSearch: z
    .enum(['auto', 'on', 'off'])
    .describe(
      'MCP: el agente busca las herramientas MCP (find_mcp_tools) en vez de recibirlas todas: "auto" cuando son muchas, "on" siempre, "off" nunca.',
    ),
  mcpServer: z
    .boolean()
    .describe(
      'Exponer Varen por MCP: otros agentes (Claude Code, Cursor, Codex…) usan sus herramientas con "omni mcp"; lo que cambia algo se aprueba en el tablero Agentes.',
    ),
  mcpServerHttp: z
    .boolean()
    .describe(
      'Exponer Varen por MCP también por HTTP local (http://127.0.0.1:<mcpHttpPort>/mcp) con un token; necesita "mcpServer".',
    ),
  mcpHttpPort: z
    .number()
    .int()
    .min(1024)
    .max(65535)
    .describe('Puerto del servidor MCP de Varen por HTTP local.'),
  mcpServeTools: z
    .object({
      on: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(500),
      off: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(500),
    })
    .describe(
      'Lista blanca de "Exponer Varen por MCP": "on" son herramientas opcionales que se agregan y "off" las de siempre que se quitan.',
    ),
  acpAgents: z
    .array(
      z
        .object({
          id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
          name: z.string().max(60).optional(),
          command: z.string().min(1).max(400),
          args: z.array(z.string().max(1000)).max(40).optional(),
          env: z
            .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(4000))
            .optional(),
        })
        .strict(),
    )
    .max(50)
    .describe(
      'Agentes externos por ACP (Agent Client Protocol) que se agregan a Claude Code, Codex, Gemini CLI, Junie y OpenCode, o el comando de uno de ellos: id, name, command, args y env.',
    ),
  ...uiPrefsShape,
} satisfies { [K in keyof Prefs]: z.ZodType<Prefs[K]> };

export const PREF_KEYS = Object.keys(prefsShape) as (keyof Prefs)[];

/** What 'app:setPrefs' accepts: any subset of the preferences. */
export const prefsPatch = z.object(prefsShape).partial();

/** settings.json: the same subset, with no unknown keys (a typo must not pass in silence). */
const settingsFile = z.strictObject(prefsShape).partial();

/** Id of the schema, for the editor's JSON language. */
export const SETTINGS_SCHEMA_URI = 'zinarix://schemas/settings.json';

/**
 * JSON schema (draft-07, what Monaco's JSON language reads) of settings.json: types, ranges,
 * choices and a description per key for the hover, plus the default value that completion
 * inserts.
 */
export function settingsJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(settingsFile, { target: 'draft-7', unrepresentable: 'any' });
  const props = (schema as { properties?: Record<string, Record<string, unknown>> }).properties;
  for (const key of PREF_KEYS) {
    const p = props?.[key];
    if (!p) continue;
    p.default = DEFAULT_PREFS[key];
    // Zod writes Number.MAX_SAFE_INTEGER as the top of a plain .int(): noise in the hover.
    if (p.maximum === Number.MAX_SAFE_INTEGER) delete p.maximum;
    if (p.minimum === Number.MIN_SAFE_INTEGER) delete p.minimum;
  }
  // Comments and trailing commas are fine in this file (parseSettingsJson accepts them), and
  // only in this one: Monaco's JSON language reads these two from the schema.
  return {
    ...schema,
    title: 'Varen Studio settings.json',
    allowComments: true,
    allowTrailingCommas: true,
  };
}

/** The text of settings.json for these preferences: every key, in the order above. */
export function settingsJsonText(prefs: Prefs): string {
  const out: Record<string, unknown> = {};
  for (const key of PREF_KEYS) out[key] = prefs[key] ?? DEFAULT_PREFS[key];
  return `${JSON.stringify(out, null, 2)}\n`;
}

const spanish = z.locales.es();

export type SettingsParse = { ok: true; prefs: Prefs } | { ok: false; errors: string[] };

/**
 * Reads the text of settings.json (comments and trailing commas allowed, as in VS Code). A
 * key left out goes back to its default, so the result is the whole set of preferences.
 */
export function parseSettingsJson(text: string): SettingsParse {
  let data: unknown;
  try {
    data = JSON.parse(stripJsonc(text).trim() || '{}');
  } catch (e) {
    return { ok: false, errors: [`JSON: ${(e as Error).message}`] };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    return { ok: false, errors: ['settings.json debe ser un objeto { … }'] };
  // Spanish messages for this file only (main's other validations keep their own).
  const r = settingsFile.safeParse(data, { error: spanish.localeError });
  if (!r.success)
    return {
      ok: false,
      errors: r.error.issues.map((i) => {
        const where = i.path.length ? i.path.join('.') : '';
        if (i.code === 'unrecognized_keys')
          return `Ajuste desconocido: ${i.keys.map((k) => `"${k}"`).join(', ')}`;
        return where ? `"${where}": ${i.message}` : i.message;
      }),
    };
  const prefs = { ...DEFAULT_PREFS } as Record<string, unknown>;
  for (const [k, v] of Object.entries(r.data)) if (v !== undefined) prefs[k] = v;
  return { ok: true, prefs: prefs as unknown as Prefs };
}

/** Removes // and /* *\/ comments and trailing commas, leaving strings alone. */
export function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      const start = i++;
      while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      out += text.slice(start, ++i);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === ',') {
      // A comma followed only by blanks / comments and a closing bracket is dropped.
      let j = i + 1;
      for (;;) {
        while (j < n && /\s/.test(text[j]!)) j++;
        if (text[j] === '/' && text[j + 1] === '/') {
          while (j < n && text[j] !== '\n') j++;
        } else if (text[j] === '/' && text[j + 1] === '*') {
          const end = text.indexOf('*/', j + 2);
          j = end < 0 ? n : end + 2;
        } else break;
      }
      if (text[j] !== '}' && text[j] !== ']') out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
