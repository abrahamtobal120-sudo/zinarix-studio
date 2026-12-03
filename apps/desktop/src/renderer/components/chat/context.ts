import type { AgentKitView, ChatContext } from '../../../shared/api';
import {
  collectionSuggestions,
  folderSuggestions,
  mentionedFolders,
} from '../../../shared/collections';
import type { CollectionEntry } from '../../../shared/collections';
import {
  MENTION_KINDS,
  agentSuggestions,
  formatProblems,
  mentionSource,
  mentionWord,
  moduleSuggestions,
  parseMentions,
  stripMentions,
} from '../../../shared/mentions';
import type { MentionKind, MentionModule, SluggedAgent } from '../../../shared/mentions';
import {
  promptHint,
  promptSlash,
  resourceSuggestions,
  splitResourceArg,
} from '../../../shared/mcpContext';
import type { McpPromptView, McpResourceView } from '../../../shared/mcpContext';
import type { ResourceWatch } from './mcpWatch';
import { errText } from '../../errText';
import { t } from '../../i18n';
import { monaco } from '../../monaco';
import { api, getEditor, getState, toast } from '../../store';
import { currentProblems } from '../Problems';
import { activeTerminalId, terminalContext, terminalIdByNumber } from '../Terminal';
import {
  MENTION_HINT,
  findSlash,
  mentionedFiles,
  slashCommands,
  slashName,
  type Suggest,
} from './helpers';

/**
 * What travels with a message besides its text (the open file, the "@" mentions) and the
 * "/" and "@" menu of the message box. No React state here: ChatSession passes what it has.
 */

/** The file open in the editor (and its selection) as context of the next message. */
export const currentFileContext = (): ChatContext[] => {
  const ed = getEditor();
  const model = ed?.getModel();
  const path = getState().active;
  if (!ed || !model || !path) return [];
  const sel = ed.getSelection();
  const selected = sel && !sel.isEmpty() ? model.getValueInRange(sel) : '';
  const out: ChatContext[] = [];
  if (selected)
    out.push({
      source: `selection:${path}:${sel!.startLineNumber}-${sel!.endLineNumber}`,
      content: selected,
    });
  const value = model.getValue();
  if (value.length < 200_000) out.push({ source: `file:${path}`, content: value });
  return out;
};

/**
 * Reads the files mentioned with "@" so they travel as context. `watch` (4.1b) keeps the MCP
 * resources read, subscribed, so their changes reach the chat.
 */
export const mentionContext = async (
  prompt: string,
  files: string[],
  watch?: ResourceWatch,
): Promise<ChatContext[]> => {
  const out: ChatContext[] = [];
  // Fase 8: @git, @terminal, @problems, @web and @docs. A mention that cannot be filled
  // (no terminal, page down, unknown docs) stays as plain text and a toast says why.
  const question = stripMentions(prompt) || prompt;
  let docsUsed = 0;
  for (const m of parseMentions(prompt)) {
    const source = mentionSource(m);
    try {
      if (m.kind === 'git' || m.kind === 'web') {
        const content = await api().ai.mention(m.kind, m.arg ?? null);
        if (content.trim()) out.push({ source, content });
      } else if (m.kind === 'terminal') {
        const tid = m.arg ? terminalIdByNumber(Number(m.arg)) : activeTerminalId();
        const ctx = tid === null ? null : terminalContext(tid, 'session');
        if (ctx) out.push(ctx);
        else toast(t('termNone'));
      } else if (m.kind === 'problems') {
        const sev = (v: monaco.MarkerSeverity) =>
          v >= monaco.MarkerSeverity.Error
            ? 'error'
            : v >= monaco.MarkerSeverity.Warning
              ? 'warning'
              : 'info';
        const text = formatProblems(
          currentProblems().map((p) => ({ ...p, severity: sev(p.severity) })),
          m.arg?.toLowerCase() === 'errors' ? 'errors' : 'all',
        );
        out.push({ source, content: text || '(no problems)' });
      } else if (m.kind === 'mapa' || m.kind === 'wiki') {
        // 2.1c: the project map or a page of the project wiki, read in main.
        const content = await api().knowledge.mention(m.kind, m.arg ?? null);
        if (content.trim()) out.push({ source, content });
      } else if (m.kind === 'coleccion' && m.arg) {
        // 2.3: a context collection of .zinarix/collections, put together in main.
        const content = await api().collections.mention('coleccion', m.arg, question);
        if (content.trim()) out.push({ source, content });
      } else if (m.kind === 'mcp' && m.arg) {
        // 4.1b: a resource of an MCP server, read (and watched for changes) in main.
        const r = splitResourceArg(m.arg);
        if (r) {
          const already = watch?.has(r.server, r.uri) ?? true;
          const got = await api().mcp.readResource(r.server, r.uri, !already);
          out.push({ source, content: got.text });
          if (got.watched) watch?.add(r.server, r.uri);
          else watch?.fresh(r.server, r.uri);
        }
      } else if (m.kind === 'docs' && docsUsed < 4) {
        // "@docs:name" searches that documentation; bare "@docs" searches all of it.
        docsUsed++;
        const hits = await api().knowledge.searchDocs(question, m.arg);
        if (hits.length)
          out.push({
            source,
            content: hits
              .map((h) => `## ${h.title ?? ''}\n${h.source}\n\n${h.text}`)
              .join('\n\n---\n\n'),
          });
      }
    } catch (e) {
      // unknown name / unreachable: the mention stays as plain text (the agent can still look)
      if (m.kind !== 'docs') toast(`@${source}: ${errText(e)}`);
    }
  }
  // 2.3: "@src/api/" — the folder's files, within a size limit (main says what was left out).
  for (const dir of mentionedFolders(prompt, files)) {
    try {
      const content = await api().collections.mention('carpeta', dir, question);
      out.push({ source: `folder:${dir}`, content });
    } catch (e) {
      toast(`@${dir}/: ${errText(e)}`);
    }
  }
  for (const path of mentionedFiles(prompt, files)) {
    try {
      const f = await api().workspace.readFile(path);
      if (!f.binary && !f.tooLarge && f.content.length < 400_000)
        out.push({ source: `file:${path}`, content: f.content });
    } catch {
      // unreadable: the mention stays as plain text
    }
  }
  return out;
};

/** What the "/" and "@" menu lists: the project's commands, skills, files and docs names. */
export interface SuggestSource {
  commands: AgentKitView['commands'];
  skills: AgentKitView['skills'];
  files: string[];
  docNames: string[];
  /** Asks for the names of the indexed documentation (they arrive for the next keystroke). */
  loadDocs: () => void;
  /** Fase 1.2b: the other agent sessions ("@backend-de-pagos"), this chat left out. */
  agents?: SluggedAgent[];
  /** Asks the board for them again (they arrive for the next keystroke). */
  loadAgents?: () => void;
  /** 2.1c: the project's modules for "@wiki:" and "@mapa:" (from the project map). */
  modules?: MentionModule[];
  /** Asks for them (they arrive for the next keystroke). */
  loadModules?: () => void;
  /** 2.3: the project's context collections for "@colección:". */
  collections?: CollectionEntry[];
  /** Asks for them (they arrive for the next keystroke). */
  loadCollections?: () => void;
  /** 2.3: the project's folders (from `files`), for "@carpeta/". */
  folders?: string[];
  /** 4.1b: the resources of the connected MCP servers, for "@mcp:". */
  mcpResources?: McpResourceView[];
  /** 4.1b: their prompts, for "/<server>:<prompt>". */
  mcpPrompts?: McpPromptView[];
  /** Asks for both (they arrive for the next keystroke). */
  loadMcp?: () => void;
}

const foldAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** The "/" or "@" menu for the text left of the caret, or null when there is none. */
export function suggestFor(value: string, caret: number, src: SuggestSource): Suggest | null {
  const left = value.slice(0, caret);
  const slash = /^\/(\S*)$/.exec(left);
  if (slash) {
    const q = slash[1]!.toLowerCase();
    const items = slashCommands()
      .filter((c) => c.name.startsWith(q) || c.en.startsWith(q))
      .map((c) => {
        // Typed in the other language: keep suggesting the name being typed.
        const name = slashName(c).startsWith(q)
          ? slashName(c)
          : c.name.startsWith(q)
            ? c.name
            : c.en;
        return { id: name, label: `/${name}`, hint: c.hint };
      });
    for (const c of src.commands)
      if (c.name.startsWith(q) && !findSlash(c.name))
        items.push({
          id: c.name,
          label: `/${c.name}`,
          hint: `${c.argumentHint ? `${c.argumentHint} · ` : ''}${c.description || t('slashCustom')}`,
        });
    for (const k of src.skills)
      if (
        k.name.startsWith(q) &&
        !findSlash(k.name) &&
        !src.commands.some((c) => c.name === k.name)
      )
        items.push({
          id: k.name,
          label: `/${k.name}`,
          hint: `${t('slashSkill')} · ${k.description}`,
        });
    // 4.1b: the prompts of the MCP servers, "/<server>:<prompt>".
    src.loadMcp?.();
    for (const p of src.mcpPrompts ?? []) {
      const name = promptSlash(p);
      if (!name.toLowerCase().startsWith(q) && !p.command.toLowerCase().startsWith(q)) continue;
      items.push({
        id: name,
        label: `/${name}`,
        hint: `${t('slashMcpPrompt')}${promptHint(p) ? ` · ${promptHint(p)}` : ''}`,
      });
    }
    return items.length ? { kind: 'slash', from: 0, to: caret, items, index: 0 } : null;
  }
  const at = /(^|\s)@([^\s@]*)$/.exec(left);
  if (at) {
    const q = at[2]!.toLowerCase();
    const from = caret - at[2]!.length - 1;
    // "@docs:" — the names of the indexed documentation.
    if (q.startsWith('docs:')) {
      const dq = q.slice(5);
      const items = src.docNames
        .filter((n) => n.toLowerCase().startsWith(dq))
        .slice(0, 12)
        .map((n) => ({ id: `docs:${n}`, label: `@docs:${n}`, special: true }));
      if (!src.docNames.length) src.loadDocs();
      return items.length ? { kind: 'file', from, to: caret, items, index: 0 } : null;
    }
    // 2.3: "@colección:" — the collections of .zinarix/collections.
    const col = /^(?:colecci[oó]n|collection):(.*)$/.exec(q);
    if (col) {
      src.loadCollections?.();
      const items = collectionSuggestions(col[1]!, src.collections ?? []).map((c) => ({
        id: `colección:${c.slug}`,
        label: `@colección:${c.slug}`,
        hint: c.description?.split('\n')[0] || t('mentionCollectionItems', { n: c.items.length }),
        special: true,
      }));
      return items.length ? { kind: 'file', from, to: caret, items, index: 0 } : null;
    }
    // 4.1b: "@mcp:" — the resources of the connected MCP servers.
    if (q.startsWith('mcp:')) {
      src.loadMcp?.();
      const items = resourceSuggestions(at[2]!.slice(4), src.mcpResources ?? []).map((r) => ({
        id: `mcp:${r.server}:${r.uri}`,
        label: `@mcp:${r.server}:${r.uri}`,
        hint: [r.title || (r.name !== r.uri ? r.name : ''), r.description?.split('\n')[0]]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 160),
        special: true,
      }));
      return items.length ? { kind: 'file', from, to: caret, items, index: 0 } : null;
    }
    // 2.1c: "@wiki:" and "@mapa:" — the modules of the project map.
    const mod = /^(wiki|mapa):(.*)$/.exec(q);
    if (mod) {
      src.loadModules?.();
      const kind = mod[1]!;
      const items = moduleSuggestions(mod[2]!, src.modules ?? [], 12).map((m) => ({
        id: `${kind}:${m.arg}`,
        label: `@${kind}:${m.arg}`,
        hint:
          m.summary ?? t(m.kind === 'test' ? 'mentionModuleTest' : 'mentionModule', { n: m.files }),
        special: true,
      }));
      return items.length ? { kind: 'file', from, to: caret, items, index: 0 } : null;
    }
    // Fase 8: the special mentions first, then the files.
    const fq = foldAccents(q);
    const specials: Suggest['items'] = MENTION_KINDS.filter((k) =>
      foldAccents(mentionWord(k)).startsWith(fq),
    ).map((k: MentionKind) => ({
      id: mentionWord(k),
      label: `@${mentionWord(k)}`,
      hint: t(MENTION_HINT[k]),
      insert:
        k === 'web' || k === 'docs' || k === 'wiki' || k === 'coleccion' || k === 'mcp'
          ? `@${mentionWord(k)}:`
          : undefined,
      special: true,
    }));
    if (q && 'coleccion'.startsWith(fq)) src.loadCollections?.();
    if (q && 'mcp'.startsWith(q)) src.loadMcp?.();
    // 2.3: folders ("@src/api/") once something is typed.
    for (const d of folderSuggestions(q, src.folders ?? [], 3))
      specials.push({
        id: `${d}/`,
        label: `${d.slice(d.lastIndexOf('/') + 1)}/`,
        hint: d.includes('/')
          ? `${t('mentionFolder')} · ${d.slice(0, d.lastIndexOf('/'))}`
          : t('mentionFolder'),
      });
    if (q === '' || 'docs'.startsWith(q)) src.loadDocs();
    if (q && ('wiki'.startsWith(q) || 'mapa'.startsWith(q))) src.loadModules?.();
    // Fase 1.2b: the other agents (chats, tasks, automations), after the special mentions.
    if (q === '') src.loadAgents?.();
    const agents = agentSuggestions(q, src.agents ?? [], 4).map((a) => ({
      id: a.slug,
      label: `@${a.slug}`,
      hint: [
        t(
          a.kind === 'task'
            ? 'mentionAgent_task'
            : a.kind === 'automation'
              ? 'mentionAgent_automation'
              : 'mentionAgent_chat',
        ),
        a.name,
        t(a.active ? 'mentionAgentBusy' : 'mentionAgentIdle'),
      ].join(' · '),
      special: true,
    }));
    specials.push(...agents);
    const scored = src.files
      .map((f) => {
        const lower = f.toLowerCase();
        const name = lower.slice(lower.lastIndexOf('/') + 1);
        const score = !q
          ? 1
          : name.startsWith(q)
            ? 3
            : name.includes(q)
              ? 2
              : lower.includes(q)
                ? 1
                : 0;
        return { f, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.f.length - b.f.length)
      .slice(0, 12);
    const items = [
      ...specials,
      ...scored.slice(0, 12 - Math.min(specials.length, 5)).map(({ f }) => ({
        id: f,
        label: f.slice(f.lastIndexOf('/') + 1),
        hint: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '',
      })),
    ];
    return items.length ? { kind: 'file', from, to: caret, items, index: 0 } : null;
  }
  return null;
}
