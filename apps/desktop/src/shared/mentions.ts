/**
 * Fase 8 — context mentions in the chat besides "@file": @git, @terminal, @problems, @web and
 * @docs. Fase 2.1c adds @mapa (the project map) and @wiki:modulo (a page of the project wiki).
 * Fase 2.3 adds @colección:nombre (a context collection, .zinarix/collections); "@carpeta/"
 * mentions are in shared/collections.ts. Fase 4.1b adds @mcp:<server>:<uri> (a resource of an
 * MCP server; shared/mcpContext.ts).
 * Pure parsing and formatting; the chat (renderer) and main fill in the content.
 */

import type { BoardCard } from './agentsBoard.js';
import type { MapModuleKind, ProjectMap } from './projectMap.js';
import { WIKI_ROOT_PAGE, wikiPageNames } from './wiki.js';

export type MentionKind =
  'git' | 'terminal' | 'problems' | 'web' | 'docs' | 'mapa' | 'wiki' | 'coleccion' | 'mcp';

export interface Mention {
  kind: MentionKind;
  /**
   * "@git:abc123" → "abc123"; "@terminal:2" → "2"; "@web:https://…" → the URL; "@docs:react";
   * "@mapa:src/api" → the module to look at closely; "@wiki:src/api" → the module of the page.
   */
  arg?: string;
}

/** The special mentions, in the order the "@" menu offers them. */
export const MENTION_KINDS: MentionKind[] = [
  'git',
  'terminal',
  'problems',
  'web',
  'docs',
  'mapa',
  'wiki',
  'coleccion',
  'mcp',
];

/** How a kind is written in the chat (the menu shows "@colección", with its accent). */
export const mentionWord = (k: MentionKind): string => (k === 'coleccion' ? 'colección' : k);

const ARG_OK: Record<MentionKind, RegExp> = {
  // a commit hash, HEAD~n, or "staged"
  git: /^(?:[0-9a-f]{4,40}|HEAD(?:~\d{1,3})?|staged)$/i,
  terminal: /^\d{1,2}$/,
  problems: /^(?:errors|all)$/i,
  web: /^https?:\/\/\S+$/i,
  docs: /^[\w.-]{1,80}$/,
  // a module of the project map: its folder ("apps/desktop/src/main"), its wiki page name
  // ("apps-desktop-src-main") or the last part of its folder ("main")
  mapa: /^[\w.@/-]{1,200}$/,
  wiki: /^[\w.@/-]{1,200}$/,
  // 2.3: a collection by its file name or its name ("pagos", "Pagos", "login-y-registro")
  coleccion: /^[\p{L}\p{N}_.-]{1,80}$/u,
  // 4.1b: "<server>:<uri>" (the server's name as in tool names, then the resource's URI)
  mcp: /^[A-Za-z0-9_-]{1,64}:\S{1,2000}$/,
};

/** "@colección", "@coleccion" and "@collection" are the same mention. */
const KIND_RE = 'git|terminal|problems|web|docs|mapa|wiki|colecci[oó]n|collection|mcp';
const kindOf = (word: string): MentionKind => {
  const w = word.toLowerCase();
  return /^colecci|^collection$/.test(w) ? 'coleccion' : (w as MentionKind);
};

/**
 * Special mentions in a prompt ("@git", "@git:HEAD~1", "@terminal:2", "@problems",
 * "@web:https://…", "@docs:name"). A mention must start the text or follow whitespace; an
 * argument that is not valid for its kind makes the whole mention plain text. Duplicates
 * collapse; at most 8.
 */
export function parseMentions(prompt: string): Mention[] {
  const out: Mention[] = [];
  const seen = new Set<string>();
  for (const m of prompt.matchAll(
    new RegExp(String.raw`(^|\s)@(${KIND_RE})(?::(\S+))?(?=$|\s|[,.;!?)])`, 'giu'),
  )) {
    const kind = kindOf(m[2]!);
    // a collection (and an MCP resource) is always named ("@colección" alone is plain text)
    if ((kind === 'coleccion' || kind === 'mcp') && m[3] === undefined) continue;
    let arg = m[3];
    if (arg !== undefined) {
      // trailing punctuation belongs to the sentence ("see @web:https://x.dev/a.")
      arg = arg.replace(/[.,;:!?)]+$/, '');
      if (!ARG_OK[kind].test(arg)) continue;
    }
    const key = `${kind}:${arg ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(arg === undefined ? { kind } : { kind, arg });
    if (out.length >= 8) break;
  }
  return out;
}

/** The prompt with the special mentions removed (what is left is the question). */
export function stripMentions(prompt: string): string {
  return prompt
    .replace(new RegExp(String.raw`(^|\s)@(?:${KIND_RE})(?::\S+)?(?=$|\s)`, 'giu'), '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Chat context source of a mention ("git", "git:HEAD~1", "problems"…). */
export function mentionSource(m: Mention): string {
  return m.arg ? `${m.kind}:${m.arg}` : m.kind;
}

/*
 * Fase 2.1c: "@mapa:modulo" and "@wiki:modulo" name a module of the project map. People type
 * its folder, its wiki page or just the end of the folder; this finds which one they meant.
 */

export type ModuleMatch =
  | { id: string }
  /** Nothing matched exactly: the closest modules (empty when nothing looks alike). */
  | { id?: undefined; candidates: string[] };

/**
 * The module a mention names, among `ids` (the map's module ids, "." for the root). In order:
 * the folder itself, its wiki page ("apps-desktop-src-main", ".md" optional), "_root"/"." for
 * the root, then a unique folder ending in the words typed ("main", "src/main"), then a unique
 * folder containing them. Case and leading "./" or trailing "/" do not matter.
 */
export function matchModule(query: string, ids: readonly string[]): ModuleMatch {
  const q = query
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.md$/i, '')
    .toLowerCase();
  if (!ids.length) return { candidates: [] };
  if (!q || q === '.' || q === WIKI_ROOT_PAGE || q === 'root' || q === 'raiz' || q === 'raíz')
    return ids.includes('.') ? { id: '.' } : { candidates: [] };
  const exact = ids.find((id) => id.toLowerCase() === q);
  if (exact) return { id: exact };
  for (const [id, page] of wikiPageNames(ids)) if (page.slice(0, -3) === q) return { id };
  const lower = ids.map((id) => [id, id.toLowerCase()] as const);
  const ending = lower.filter(([, l]) => l.endsWith(`/${q}`)).map(([id]) => id);
  if (ending.length === 1) return { id: ending[0]! };
  const containing = lower.filter(([, l]) => l.includes(q)).map(([id]) => id);
  if (!ending.length && containing.length === 1) return { id: containing[0]! };
  const close = (ending.length ? ending : containing).sort(
    (a, b) => a.length - b.length || a.localeCompare(b),
  );
  return { candidates: close.slice(0, 8) };
}

/** How a module is written after "@wiki:" / "@mapa:" (the root has no folder: "_root"). */
export const moduleMentionArg = (id: string): string => (id === '.' ? WIKI_ROOT_PAGE : id);

/** A module the "@wiki:" / "@mapa:" menu offers. */
export interface MentionModule {
  /** Its folder ("." for the root). */
  id: string;
  /** What goes after "@wiki:" ("_root" for the root). */
  arg: string;
  kind: MapModuleKind;
  files: number;
  /** First sentence of its AI summary, when the map has one. */
  summary?: string;
}

/** The map's modules for the menu, in the map's order (most important first, tests last). */
export function mentionModules(map: Pick<ProjectMap, 'modules'>): MentionModule[] {
  return map.modules.map((m) => {
    const summary = m.summary?.split(/(?<=[.!?])\s/)[0]?.trim();
    return {
      id: m.id,
      arg: moduleMentionArg(m.id),
      kind: m.kind,
      files: m.files.length,
      ...(summary ? { summary } : {}),
    };
  });
}

/**
 * The modules for "@wiki:<query>": folder starting with the query first, then a part of the
 * folder starting with it, then containing it (the map's order inside each group). At most
 * `max`; an empty query lists the first ones.
 */
export function moduleSuggestions(
  query: string,
  modules: readonly MentionModule[],
  max = 12,
): MentionModule[] {
  const q = query.trim().toLowerCase().replace(/\\/g, '/');
  if (!q) return modules.slice(0, max);
  const scored = modules
    .map((m) => {
      const a = m.arg.toLowerCase();
      const score = a.startsWith(q)
        ? 3
        : a.split(/[/._-]/).some((part) => part.startsWith(q))
          ? 2
          : a.includes(q)
            ? 1
            : 0;
      return { m, score };
    })
    .filter((x) => x.score > 0);
  return scored
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
    .map((x) => x.m);
}

export interface ProblemLike {
  path: string;
  line: number;
  column: number;
  message: string;
  /** 'error' | 'warning' | 'info' */
  severity: 'error' | 'warning' | 'info';
  source?: string;
  code?: string;
}

/**
 * The Problems list as text for the model: errors first, grouped by file, at most `max`
 * entries and `maxChars` characters. "errors" keeps only errors.
 */
export function formatProblems(
  problems: ProblemLike[],
  only: 'all' | 'errors' = 'all',
  max = 120,
  maxChars = 20_000,
): string {
  const rank = { error: 0, warning: 1, info: 2 } as const;
  const list = problems
    .filter((p) => only === 'all' || p.severity === 'error')
    .sort(
      (a, b) =>
        rank[a.severity] - rank[b.severity] || a.path.localeCompare(b.path) || a.line - b.line,
    );
  if (!list.length) return '';
  const shown = list.slice(0, max);
  const lines = shown.map((p) => {
    const tag = [p.source, p.code].filter(Boolean).join(' ');
    return `${p.path}:${p.line}:${p.column} ${p.severity}${tag ? ` [${tag}]` : ''}: ${p.message.replace(/\s+/g, ' ').trim()}`;
  });
  const counts = (['error', 'warning', 'info'] as const)
    .map((s) => [s, list.filter((p) => p.severity === s).length] as const)
    .filter(([, n]) => n)
    .map(([s, n]) => `${n} ${s}${n === 1 ? '' : 's'}`)
    .join(', ');
  let text = `${counts}\n${lines.join('\n')}`;
  if (list.length > shown.length) text += `\n… ${list.length - shown.length} more`;
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…` : text;
}

/*
 * Fase 1.2b: "@nombre-del-agente" in the chat mentions another agent session (a chat tab, a
 * background task, an automation of the Agentes board). Pure: the chat lists the agents and
 * main delivers the message to their inbox (main/agentInbox.ts).
 */

/** An agent the "@" menu offers (from the board cards with a conversation). */
export interface MentionAgent {
  /** Its conversation id (the key of its inbox). */
  id: string;
  /** The name on the board (tab title, task title). */
  name: string;
  /** chat, task, automation… */
  kind?: string;
  /** Working now (reads at its next step) or idle (reads at its next turn). */
  active?: boolean;
}

/** The board cards that can get a message: chats, tasks and automations with a conversation. */
export function mentionAgentsFromBoard(
  cards: readonly Pick<BoardCard, 'id' | 'kind' | 'title' | 'state' | 'conversationId'>[],
  /** The card of the chat being typed in (`chat:<window>:<tab>`): not offered. */
  selfCard?: string,
): MentionAgent[] {
  const out: MentionAgent[] = [];
  for (const c of cards) {
    if (c.id === selfCard || !c.conversationId) continue;
    if (c.kind !== 'chat' && c.kind !== 'task' && c.kind !== 'automation') continue;
    out.push({
      id: c.conversationId,
      name: c.title,
      kind: c.kind,
      active: c.state === 'working' || c.state === 'waiting',
    });
  }
  return out;
}

/** An agent with the "@slug" that names it in the chat. */
export interface SluggedAgent extends MentionAgent {
  slug: string;
}

/** Longest slug ("@" + up to 40 letters, digits and dashes). */
export const MAX_AGENT_SLUG = 40;

/**
 * "Backend de pagos" → "backend-de-pagos": lower case, no accents, any other character a
 * dash. Empty names (or only symbols) become "agente".
 */
export function agentSlug(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_AGENT_SLUG)
    .replace(/-+$/, '');
  return s || 'agente';
}

/**
 * Every agent but `self` with a unique slug: two agents called the same get "-2", "-3"… in
 * the order given (the board's order), so a mention always names one of them.
 */
export function slugAgents(agents: readonly MentionAgent[], self?: string | null): SluggedAgent[] {
  const used = new Map<string, number>();
  const out: SluggedAgent[] = [];
  const seen = new Set<string>();
  for (const a of agents) {
    if (!a.id || a.id === self || seen.has(a.id)) continue;
    seen.add(a.id);
    const base = agentSlug(a.name);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    out.push({ ...a, slug: n === 1 ? base : `${base}-${n}` });
  }
  return out;
}

/** The special mentions and anything else the chat reads after "@" are not agents. */
const RESERVED = new Set<string>(MENTION_KINDS);

/**
 * The agents for the "@" menu while the user types "@<query>": slug or name starting with
 * the query first, then containing it. At most `max`.
 */
export function agentSuggestions(
  query: string,
  agents: readonly SluggedAgent[],
  max = 6,
): SluggedAgent[] {
  const q = agentSlug(query.replace(/^@/, ''));
  const bare = !query.replace(/^@/, '').trim();
  const nameKey = (a: SluggedAgent) => agentSlug(a.name);
  const scored = agents
    .map((a) => {
      const score = bare
        ? 1
        : a.slug.startsWith(q)
          ? 3
          : nameKey(a)
                .split('-')
                .some((w) => w.startsWith(q))
            ? 2
            : a.slug.includes(q)
              ? 1
              : 0;
      return { a, score };
    })
    .filter((x) => x.score > 0 && !RESERVED.has(x.a.slug));
  // stable: same score keeps the board's order (active ones are listed first there)
  return scored
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
    .map((x) => x.a);
}

export interface AgentMentions {
  /** The agents mentioned, each once, in the order they appear. */
  agents: SluggedAgent[];
  /**
   * The message starts with the mentions ("@backend ¿ya terminaste?"): it is for those
   * agents, it goes to their inbox and this chat does not answer it.
   */
  direct: boolean;
  /** The message without the leading mentions (what the agents read when `direct`). */
  text: string;
}

const MENTION_RE = /(^|\s)@([a-z0-9][a-z0-9-]*)(?=$|\s|[,.;:!?)])/gi;

/**
 * The "@agent" mentions of a prompt. Only exact slugs of `agents` count (a file or an
 * unknown name stays plain text). When the prompt opens with one or more of them the
 * message is `direct`.
 */
export function parseAgentMentions(prompt: string, agents: readonly SluggedAgent[]): AgentMentions {
  const bySlug = new Map(agents.map((a) => [a.slug, a] as const));
  const found: SluggedAgent[] = [];
  for (const m of prompt.matchAll(MENTION_RE)) {
    const a = bySlug.get(m[2]!.toLowerCase());
    if (a && !found.includes(a)) found.push(a);
  }
  // Leading mentions: "@a @b, texto" / "@a: texto".
  let rest = prompt.trimStart();
  let leading = 0;
  for (;;) {
    const m = /^@([a-z0-9][a-z0-9-]*)(?=$|\s|[,;:])[,;:]?\s*/i.exec(rest);
    if (!m || !bySlug.has(m[1]!.toLowerCase())) break;
    leading++;
    rest = rest.slice(m[0].length);
  }
  const text = rest.trim();
  return { agents: found, direct: leading > 0 && !!text, text: leading ? text : prompt.trim() };
}

/**
 * Context for this chat's model when the prompt mentions agents in the middle ("revisa lo
 * que hizo @backend-de-pagos"): who they are and how to talk to them.
 */
export function agentMentionContext(agents: readonly SluggedAgent[]): string {
  if (!agents.length) return '';
  const lines = agents.map((a) => {
    const about = [a.kind, a.active ? 'working now' : 'idle'].filter(Boolean).join(', ');
    return `- @${a.slug} = "${a.name.replace(/"/g, "'")}" (${about})`;
  });
  return `The user mentioned other Zinarix agents (sessions on the Agentes board):
${lines.join('\n')}
To ask or tell them something use agent_message with to = the name in quotes (Agent mode). Their answers reach you inside <agent-messages>.`;
}
