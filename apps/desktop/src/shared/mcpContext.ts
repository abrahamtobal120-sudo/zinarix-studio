/**
 * Fase 4.1b — MCP resources, prompts and roots: the pure part shared by main and the chat.
 *
 * - A resource is mentioned in the chat as "@mcp:<server>:<uri>" (server = its name in
 *   mcp.json, made safe with the same rule as tool names).
 * - A prompt is a "/" command: "/<server>:<prompt> arg1 clave=valor".
 * - Roots (the folders of the window as file:// URIs) are answered by main/mcp.ts.
 */

/** A resource a server lists (resources/list). */
export interface McpResourceView {
  /** Safe server name, the one used in "@mcp:<server>:<uri>". */
  server: string;
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
  /** The server sends "updated" notices for it (resources.subscribe). */
  subscribable: boolean;
}

export interface McpPromptArg {
  name: string;
  description?: string;
  required?: boolean;
}

/** A prompt a server lists (prompts/list), shown as "/<server>:<command>". */
export interface McpPromptView {
  server: string;
  /** The prompt's real name (what prompts/get receives). */
  name: string;
  /** What is typed after "/<server>:" (the name made safe for a "/" command). */
  command: string;
  title?: string;
  description?: string;
  arguments: McpPromptArg[];
}

/** Safe for a mention or a "/" command (same rule as MCP tool names). */
export function safeName(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

/** "@mcp:<server>:<uri>" of a resource. */
export const resourceMention = (r: Pick<McpResourceView, 'server' | 'uri'>): string =>
  `@mcp:${r.server}:${r.uri}`;

/** The context source of a resource ("mcp:notas:docs://readme"). */
export const resourceSource = (server: string, uri: string): string => `mcp:${server}:${uri}`;

/** "notas:docs://readme" (the argument of an "@mcp:" mention) → server and URI. */
export function splitResourceArg(arg: string): { server: string; uri: string } | null {
  const m = /^([A-Za-z0-9_-]{1,64}):(\S{1,2000})$/.exec(arg);
  return m ? { server: m[1]!, uri: m[2]! } : null;
}

/** "/<server>:<command>" of a prompt. */
export const promptSlash = (p: Pick<McpPromptView, 'server' | 'command'>): string =>
  `${p.server}:${p.command}`;

/** How the "/" menu explains a prompt: its description and its arguments. */
export function promptHint(p: McpPromptView): string {
  const args = p.arguments.map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`)).join(' ');
  const about = (p.title || p.description || '').split('\n')[0]!.slice(0, 160);
  return [args, about].filter(Boolean).join(' · ');
}

/** Words of a "/" command's text: "a b" stays together, so does 'a b'. */
function words(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(\S+?=)?(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g)) {
    const v = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? m[4] ?? '');
    out.push(`${m[1] ?? ''}${v}`);
  }
  return out;
}

/**
 * The arguments of a prompt from what was typed after its "/" command:
 * "clave=valor" (or clave="con espacios") by name, the rest in the order the server lists
 * them; a prompt with a single argument takes the whole text. Missing required ones are an
 * error (the chat says how to use it).
 */
export function parsePromptArgs(
  text: string,
  defs: readonly McpPromptArg[],
): { args: Record<string, string> } | { missing: string[] } | { unknown: string[] } {
  const args: Record<string, string> = {};
  const rest = text.trim();
  if (defs.length === 1 && rest && !rest.startsWith(`${defs[0]!.name}=`)) {
    args[defs[0]!.name] = rest.replace(/^(["'])([\s\S]*)\1$/, '$2');
  } else if (rest) {
    const positional: string[] = [];
    const unknown: string[] = [];
    for (const w of words(rest)) {
      const kv = /^([A-Za-z0-9_.-]+)=([\s\S]*)$/.exec(w);
      if (kv && defs.some((d) => d.name === kv[1])) args[kv[1]!] = kv[2]!;
      else if (kv && defs.length) unknown.push(kv[1]!);
      else positional.push(w);
    }
    if (unknown.length) return { unknown };
    const free = defs.filter((d) => !(d.name in args));
    // more words than free arguments: the last one takes the rest
    free.forEach((d, i) => {
      if (i >= positional.length) return;
      args[d.name] = i === free.length - 1 ? positional.slice(i).join(' ') : positional[i]!;
    });
  }
  const missing = defs.filter((d) => d.required && !args[d.name]?.trim()).map((d) => d.name);
  return missing.length ? { missing } : { args };
}

/** How to call a prompt ("/notas:resumir <tema> [tono]"). */
export const promptUsage = (p: McpPromptView): string =>
  [`/${promptSlash(p)}`, ...p.arguments.map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`))]
    .join(' ')
    .trim();

/** Most text a resource or a prompt puts in the chat (the rest is cut, saying so). */
export const MAX_MCP_TEXT = 200_000;

const cut = (s: string, max: number): string =>
  s.length > max ? `${s.slice(0, max)}\n[… ${s.length - max} more characters cut]` : s;

const TEXTUAL =
  /^(?:text\/|application\/(?:json|xml|yaml|x-yaml|javascript|toml|sql)|.*\+(?:json|xml))/i;

/** A content item of resources/read (or an embedded resource of a prompt) as text. */
function itemText(c: {
  uri?: unknown;
  mimeType?: unknown;
  text?: unknown;
  blob?: unknown;
}): string {
  const mime = typeof c.mimeType === 'string' ? c.mimeType : '';
  if (typeof c.text === 'string') return c.text;
  if (typeof c.blob === 'string') {
    const bytes =
      Math.floor((c.blob.length * 3) / 4) - (/==$/.test(c.blob) ? 2 : /=$/.test(c.blob) ? 1 : 0);
    if (mime && TEXTUAL.test(mime)) {
      try {
        const bin = atob(c.blob);
        return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
      } catch {
        // not base64: said below
      }
    }
    return `[binary content${mime ? ` (${mime})` : ''}, about ${bytes} bytes, not shown]`;
  }
  return '';
}

/** What resources/read returned, as the text the chat or the agent gets. */
export function resourceText(result: unknown, max = MAX_MCP_TEXT): string {
  const contents = (result as { contents?: unknown } | null)?.contents;
  if (!Array.isArray(contents) || !contents.length) return '(empty resource)';
  const parts = contents
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => {
      const body = itemText(c);
      return contents.length > 1 && typeof c.uri === 'string' ? `## ${c.uri}\n\n${body}` : body;
    });
  return cut(parts.join('\n\n'), max);
}

interface PromptMessage {
  role?: unknown;
  content?: unknown;
}

/** One content block of a prompt message as text (images and audio are named only). */
function blockText(b: unknown): string {
  if (!b || typeof b !== 'object') return '';
  const c = b as Record<string, unknown>;
  if (c.type === 'text' && typeof c.text === 'string') return c.text;
  if (c.type === 'resource' && c.resource && typeof c.resource === 'object') {
    const r = c.resource as Record<string, unknown>;
    return `${typeof r.uri === 'string' ? `[${r.uri}]\n` : ''}${itemText(r)}`;
  }
  if (c.type === 'resource_link' && typeof c.uri === 'string')
    return `[resource: ${c.uri}${typeof c.name === 'string' ? ` · ${c.name}` : ''}]`;
  if (c.type === 'image' || c.type === 'audio')
    return `[${c.type}${typeof c.mimeType === 'string' ? ` ${c.mimeType}` : ''} not included]`;
  return '';
}

/**
 * What prompts/get returned, as the message the chat sends. A single user message is sent as
 * it is; several (or an assistant one) keep their roles so the model reads the conversation.
 */
export function promptText(result: unknown, max = MAX_MCP_TEXT): string {
  const msgs = (result as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(msgs) || !msgs.length) return '';
  const list = (msgs as PromptMessage[]).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    text: (Array.isArray(m.content) ? m.content : [m.content]).map(blockText).join('\n\n').trim(),
  }));
  const text =
    list.length === 1 && list[0]!.role === 'user'
      ? list[0]!.text
      : list.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}:\n${m.text}`).join('\n\n');
  return cut(text, max);
}

/** "@mcp:" suggestions: resources whose URI, name or title has what was typed. */
export function resourceSuggestions(
  query: string,
  list: readonly McpResourceView[],
  max = 12,
): McpResourceView[] {
  const q = query.toLowerCase();
  const score = (r: McpResourceView): number => {
    if (!q) return 1;
    const full = `${r.server}:${r.uri}`.toLowerCase();
    if (full.startsWith(q) || r.uri.toLowerCase().startsWith(q)) return 4;
    const name = (r.title || r.name).toLowerCase();
    if (name.startsWith(q)) return 3;
    if (name.includes(q)) return 2;
    return full.includes(q) ? 1 : 0;
  };
  return list
    .map((r) => ({ r, s: score(r) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.r.uri.length - b.r.uri.length)
    .slice(0, max)
    .map((x) => x.r);
}
