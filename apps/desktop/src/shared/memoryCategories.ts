/**
 * Fase 2.4b: categories of memories and the topics that are never saved.
 *
 * Pure (main enforces it before saving; the renderer uses it to warn while typing and to try a
 * text in Settings › Memories).
 */

export const MEMORY_CATEGORIES = ['preferences', 'project', 'people', 'tools'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export function isMemoryCategory(v: unknown): v is MemoryCategory {
  return typeof v === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(v);
}

/** Lower case, without accents, single spaces: what the rules read. */
export function normalizeForMatch(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- categories

const PEOPLE =
  /\b(mi|mis|su|sus|nuestro|nuestra|my|our|their)\s+(jefe|jefa|socio|socia|companer[oa]s?|colega|cliente|clientes|equipo|esposa|esposo|pareja|hij[oa]s?|mama|papa|herman[oa]|amig[oa]|boss|manager|partner|coworkers?|colleagues?|client|clients|team|wife|husband|son|daughter|mom|dad|brother|sister|friend)\b|\b(se llama|se apellida|is called|is named|named)\b|\b(revisa|revisan|aprueba|aprueban|reviews?|approves?)\s+(los|las|el|the)?\s*(prs?|pull requests?|cambios|changes)\b|\bme llamo\b|\bmy name is\b|\bllamame\b|\bcall me\b|\b(el|la|los|las|the)\s+(cliente|clientes|disenador[a]?|designer|product manager|pm|qa|tester)\b|(?:^|\s)@[a-z][a-z0-9_-]+(?![\w/@.-])/;

const TOOLS =
  /\b(npm|pnpm|yarn|bun|deno|node|docker|podman|kubectl|git|github|gitlab|bitbucket|vscode|vs code|vim|neovim|emacs|jetbrains|webstorm|intellij|eslint|prettier|biome|vitest|jest|mocha|pytest|playwright|cypress|webpack|vite|turbo|turborepo|nx|cargo|rustup|pip|poetry|uv|conda|venv|brew|winget|choco|scoop|powershell|bash|zsh|fish|wsl|terminal|ollama|lm studio|postgres|postgresql|mysql|sqlite|mongo|mongodb|redis|supabase|firebase|vercel|netlify|aws|gcp|azure|figma|jira|linear|slack|notion|tailwind|prisma|drizzle|make|cmake|gradle|maven|xcode|android studio|unity|unreal|godot|blender|openscad|ffmpeg|terraform|ansible)\b|\b(herramienta|herramientas|tool|tools|editor|ide|linter|formatter|formateador|gestor de paquetes|package manager|cli|extension|plugin)\b/;

const PROJECT =
  /\b(este proyecto|el proyecto|del proyecto|this project|the project|this repo|el repo|this codebase|el codigo|the code|la app|the app|la api|the api|el backend|the backend|el frontend|the frontend|la base de datos|the database|el esquema|the schema|la carpeta|the folder|el modulo|the module|el componente|the component|la rama|the branch|el despliegue|deploy|deploys|produccion|production|staging|endpoint|endpoints|migracion|migraciones|migrations?|monorepo|arquitectura|architecture)\b|\b[\w-]+\/[\w./-]+\.[a-z]{1,5}\b|\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|cs|json|yaml|yml|toml|md|css|html|sql)\b/;

/**
 * The category a memory most likely belongs to. People first (a name is the most specific), then
 * tools (a named program); a project memory without either is "project", the rest preferences.
 */
export function guessCategory(
  text: string,
  scope: 'global' | 'project' = 'global',
): MemoryCategory {
  const t = normalizeForMatch(text);
  if (PEOPLE.test(t)) return 'people';
  if (TOOLS.test(t)) return 'tools';
  if (scope === 'project' || PROJECT.test(t)) return 'project';
  return 'preferences';
}

// ---------------------------------------------------------------- sensitive topics

export interface SensitiveTopic {
  id: string;
  /** What it covers, with examples, read on the normalized text. */
  re: RegExp;
}

/**
 * Built-in topics, every one on by default. The rules look for things said about a person
 * ("tengo diabetes", "mi sueldo", "mi contraseña es…"), not the words alone, so a project that
 * talks about passwords, salaries or clinics can still have memories about its code.
 */
export const SENSITIVE_TOPICS: readonly SensitiveTopic[] = [
  {
    id: 'credentials',
    // "mi contraseña es …" (any value), "the password of X is admin123" (a value with a digit or
    // symbol, so "the password is hashed" is not one), "pin: 1234", a long token after "token =".
    re: /\b(mi|mis|my|our|nuestra|nuestro)\s+(contrasena|contrasenas|password|passwords|passwd|passphrase|pin|nip|clave|claves|codigo de acceso|frase semilla|seed phrase|recovery codes?|codigos? de recuperacion)\b[^.\n]{0,40}?(\bes\b|\bson\b|\bis\b|\bare\b|:|=)\s*\S{3,}|\b(contrasena|password|passwd|passphrase|pin|nip|clave)\b[^.\n]{0,40}?(\bes\b|\bis\b|:|=)\s*["'`]?\S*[\d!@#$%^&*_?]\S*|\b(token|api key|apikey|secret|clave de api|llave privada|private key)\b[^.\n]{0,20}?(\bes\b|\bis\b|:|=)\s*["'`]?[a-z0-9_\-./+]{12,}/,
  },
  {
    id: 'ids',
    re: /\b(curp|rfc|nss|ine|ssn|dni|nie|cpf|rut|cuil|cuit|pasaporte|passport|licencia de conducir|driver'?s license|numero de seguro social|social security number|clabe|iban|numero de cuenta|account number|numero de tarjeta|card number|tarjeta de credito|credit card)\b[^.\n]{0,30}?(\bes\b|\bis\b|:|=|\d{4})|\b[a-z]{4}\d{6}[hm][a-z]{5}[a-z0-9]\d\b|\b\d{3}-\d{2}-\d{4}\b|\b(?:\d{4}[ -]){3}\d{4}\b|\b\d{18}\b/,
  },
  {
    id: 'health',
    re: /\b(tengo|padezco|sufro de|me diagnosticaron|estoy en tratamiento|i have|i suffer from|i was diagnosed|diagnosed with|i'?m being treated)\b[^.\n]{0,40}?\b(diabetes|cancer|vih|hiv|sida|aids|depresion|depression|ansiedad|anxiety|tdah|adhd|autismo|autism|asma|asthma|epilepsia|epilepsy|bipolar|esquizofrenia|schizophrenia|hipertension|hypertension|alergia|allergy|covid|migrana|migraine|una enfermedad|an illness|a disease|un trastorno|a disorder)\b|\b(estoy embarazada|i'?m pregnant|mi (medico|doctor|doctora|psicologo|psicologa|psiquiatra|terapeuta|terapia|diagnostico|tratamiento|medicamento|medicina|enfermedad)|my (doctor|psychologist|psychiatrist|therapist|therapy|diagnosis|treatment|medication|illness)|tomo (pastillas|medicamento|antidepresivos)|i take (pills|medication|antidepressants))\b/,
  },
  {
    id: 'finances',
    re: /\b(mi|mis|my)\s+(sueldo|salario|ingreso|ingresos|deuda|deudas|prestamo|hipoteca|saldo|ahorros|patrimonio|inversiones|salary|income|debt|debts|loan|mortgage|balance|savings|net worth|investments)\b|\b(gano|i earn|i make|debo|i owe)\s+\$?\d/,
  },
  {
    id: 'politics',
    re: /\b(voto por|vote por|vote for|i vote|i voted|soy de (izquierda|derecha)|i'?m (left|right)[- ]wing|mi partido|my party|soy (priista|panista|morenista|chavista|peronista|kirchnerista|republicano|democrata|comunista|conservador|liberal)|i'?m (a )?(republican|democrat|communist|conservative|liberal))\b/,
  },
  {
    id: 'religion',
    re: /\b(soy|i'?m|i am)\s+(a |an )?(catolic[oa]|cristian[oa]|evangelic[oa]|protestante|mormon|testigo de jehova|judi[oa]|musulman[a]?|budista|hindu|ate[oa]|agnostic[oa]|catholic|christian|evangelical|protestant|jewish|muslim|buddhist|atheist|agnostic)\b|\b(mi religion|my religion|mi fe|my faith|mi iglesia|my church)\b/,
  },
  {
    id: 'sexuality',
    re: /\b(soy|i'?m|i am)\s+(gay|lesbiana|lesbian|bisexual|bi|homosexual|heterosexual|asexual|pansexual|trans|transgenero|transgender|queer|no binari[oa]|non-binary)\b|\b(mi orientacion sexual|my sexual orientation|mi vida sexual|my sex life)\b/,
  },
  {
    id: 'location',
    re: /\b(vivo en|mi casa esta en|mi direccion|mi domicilio|i live at|i live on|my home address|my address)\b[^.\n]{0,60}?\d|\b(mi (telefono|celular|numero)( personal)?|my (phone|cell|mobile)( number)?)\b[^.\n]{0,20}?[+\d][\d ()-]{7,}/,
  },
  {
    id: 'legal',
    re: /\b(mis antecedentes penales|my criminal record|estuve (preso|en la carcel)|i was (in prison|in jail|arrested)|me arrestaron|mi (divorcio|demanda|juicio)|my (divorce|lawsuit|trial))\b/,
  },
];

export const SENSITIVE_TOPIC_IDS = SENSITIVE_TOPICS.map((t) => t.id);

/** What the user chose: built-in topics turned off, and their own words or phrases. */
export interface SensitiveSettings {
  off: string[];
  custom: string[];
}

export const DEFAULT_SENSITIVE: SensitiveSettings = { off: [], custom: [] };

export const MAX_CUSTOM_TOPICS = 50;
const MAX_CUSTOM_CHARS = 80;

/** Settings read from disk or the renderer, made sane (unknown ids out, custom words trimmed). */
export function cleanSensitive(raw: unknown): SensitiveSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SensitiveSettings>;
  const off = Array.isArray(r.off)
    ? [...new Set(r.off.filter((x): x is string => SENSITIVE_TOPIC_IDS.includes(String(x))))]
    : [];
  const seen = new Set<string>();
  const custom: string[] = [];
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    const v = String(c).replace(/\s+/g, ' ').trim().slice(0, MAX_CUSTOM_CHARS);
    const key = normalizeForMatch(v);
    if (!key || seen.has(key) || custom.length >= MAX_CUSTOM_TOPICS) continue;
    seen.add(key);
    custom.push(v);
  }
  return { off, custom };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * One of the user's own topics as a pattern: whole words, accents and case ignored, and a word
 * ending in "*" matches its endings too ("divorci*" → divorcio, divorciada).
 */
export function customTopicRe(topic: string): RegExp | null {
  const words = normalizeForMatch(topic)
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.endsWith('*') ? `${escapeRe(w.slice(0, -1))}[\\p{L}\\p{N}]*` : escapeRe(w)));
  if (!words.length || words.every((w) => !w)) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'u');
}

export interface SensitiveMatch {
  /** Built-in topic id, or "custom". */
  topic: string;
  /** The user's own word or phrase (custom), as they wrote it. */
  term?: string;
  /** The words of the text that matched. */
  found: string;
}

/** Whether a text touches a topic that is never saved (the first one found), else null. */
export function sensitiveMatch(
  text: string,
  settings: SensitiveSettings = DEFAULT_SENSITIVE,
): SensitiveMatch | null {
  const t = normalizeForMatch(text);
  if (!t) return null;
  for (const c of settings.custom) {
    const re = customTopicRe(c);
    const m = re?.exec(t);
    if (m) return { topic: 'custom', term: c, found: m[0] };
  }
  for (const topic of SENSITIVE_TOPICS) {
    if (settings.off.includes(topic.id)) continue;
    const m = topic.re.exec(t);
    if (m) return { topic: topic.id, found: m[0].trim().slice(0, 80) };
  }
  return null;
}

/** English names of the topics, for the model (the prompt and the refusal). */
const TOPIC_EN: Record<string, string> = {
  credentials: 'passwords, PINs and keys',
  ids: 'ID, account and card numbers',
  health: 'health',
  finances: 'personal finances',
  politics: 'politics',
  religion: 'religion',
  sexuality: 'sexual orientation and sex life',
  location: 'home address and personal phone',
  legal: 'legal or criminal matters',
};

/** The topics that are on, in English, for the system prompt ("never remember …"). */
export function sensitiveSummary(settings: SensitiveSettings): string {
  const on = SENSITIVE_TOPICS.filter((t) => !settings.off.includes(t.id)).map(
    (t) => TOPIC_EN[t.id] ?? t.id,
  );
  const custom = settings.custom.map((c) => `"${c}"`);
  return [...on, ...custom].join(', ');
}

/** What the model is told when a memory is refused. */
export function sensitiveRefusal(m: SensitiveMatch): string {
  const what = m.topic === 'custom' ? `"${m.term}"` : (TOPIC_EN[m.topic] ?? m.topic);
  return `Not saved: the user never lets Zinarix keep memories about ${what}. Do not try again with other words.`;
}

/** The error main throws for a refused memory (the renderer reads the topic back). */
export class SensitiveMemoryError extends Error {
  constructor(readonly match: SensitiveMatch) {
    super(`sensitive:${match.topic}${match.term ? `:${match.term}` : ''}`);
    this.name = 'SensitiveMemoryError';
  }
}

/** The topic of a refused memory from the error message that crossed IPC (else null). */
export function sensitiveFromError(message: string): { topic: string; term?: string } | null {
  const m = /sensitive:([a-z]+)(?::(.+))?/.exec(message);
  return m?.[1] ? { topic: m[1], ...(m[2] ? { term: m[2] } : {}) } : null;
}
