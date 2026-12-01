import { useRovingGroup } from '../a11y';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ConversationView, ThemeId } from '../../shared/api';
import {
  bumpRecent,
  byLast,
  parseLine,
  parseQuery,
  prefixOf,
  previewer,
  rankItems,
  readRecent,
  recentKey,
  SUBPAGES,
  topUsed,
  type PalettePage,
  type PaletteRecent,
  type PaletteScope,
} from '../../shared/palette';
import { commands, runCommand } from '../commands';
import { confirmDialog } from '../confirm';
import { lang, setLang, t } from '../i18n';
import { tpal } from '../i18nPalette';
import { monaco } from '../monaco';
import {
  api,
  applyTheme,
  chooseModel,
  dirtyCount,
  getEditor,
  getState,
  newChat,
  openFile,
  openToSide,
  selectChat,
  setState,
  setTheme,
  toast,
  useStore,
} from '../store';
import { THEMES } from '../themes';
import { Button, Kbd, Modal, PanelState } from '../ui';
import { fileIcon } from './icons';
import { fuzzy } from './QuickPick';
import { fuzzyMarks } from './Search';
import './palette.css';

/**
 * Fase 19: one palette for files, commands, symbols, chats and lines. The first character
 * picks the list (see shared/palette.ts); what was picked lately comes first.
 */

interface Sources {
  files: string[] | null;
  symbols: Sym[] | null | 'loading';
  chats: ReturnType<typeof getState>['chats'];
  saved: ConversationView[];
}

type Models = ReturnType<typeof getState>['models'];

interface Row {
  /** Unique within the scope; also the key of its "used lately" entry. */
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  /** Its keyboard shortcut, drawn with Kbd. */
  keys?: string;
  group?: string;
  /** Header with the query empty, when it is not the group ("Recent", "Suggested"). */
  section?: string;
  /** Where its pick is recorded, when not the scope listed (a suggested command among files). */
  from?: { scope: PaletteScope; id: string };
  /** Opens a second list in the palette instead of running. */
  page?: PalettePage;
  /** In a second list: the one in use now. */
  current?: boolean;
  /** The theme previewed while the cursor is on it. */
  theme?: ThemeId;
  icon?: ReactNode;
  run: () => unknown;
  /** Ctrl+Enter: open to the side (files). */
  side?: () => unknown;
}

/** How many entries "Recent" and "Suggested" show with the query empty. */
const SHORT = 5;

const RECENT_KEY = 'zs.paletteRecent';

function loadRecent(): PaletteRecent {
  try {
    return readRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? 'null'));
  } catch {
    return {};
  }
}

function saveRecent(r: PaletteRecent): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(r));
  } catch {
    // storage full or off: the order just is not remembered
  }
}

const close = () => setState({ modal: null });

interface Sym {
  name: string;
  kind: number;
  container: string;
  line: number;
  column: number;
}

/** Symbols of the editor's file, from whatever provider Monaco has (TS worker, LSP…). */
async function fileSymbols(): Promise<Sym[] | null> {
  const ed = getEditor();
  const model = ed?.getModel();
  if (!ed || !model) return null;
  // Monaco registers this command (the outline uses it); the editor's command service is
  // the only way to reach it from the standalone API.
  const svc = (
    ed as unknown as {
      _commandService?: { executeCommand(id: string, ...args: unknown[]): Promise<unknown> };
    }
  )._commandService;
  let top: monaco.languages.DocumentSymbol[] = [];
  try {
    top = ((await svc?.executeCommand('_executeDocumentSymbolProvider', model.uri)) ??
      []) as monaco.languages.DocumentSymbol[];
  } catch {
    top = [];
  }
  const out: Sym[] = [];
  const walk = (list: monaco.languages.DocumentSymbol[], container: string) => {
    for (const s of list) {
      const r = s.selectionRange ?? s.range;
      out.push({
        name: s.name,
        kind: s.kind,
        container,
        line: r.startLineNumber,
        column: r.startColumn,
      });
      if (s.children?.length) walk(s.children, container ? `${container}.${s.name}` : s.name);
    }
  };
  walk(top, '');
  return out;
}

function kindName(kind: number): string {
  const name = (monaco.languages.SymbolKind as unknown as Record<number, string>)[kind];
  return name ? name.toLowerCase() : '';
}

function goTo(line: number, column: number): void {
  const ed = getEditor();
  if (!ed) return;
  ed.setPosition({ lineNumber: line, column });
  ed.revealPositionInCenter({ lineNumber: line, column });
  ed.focus();
}

function openSaved(c: ConversationView): void {
  const there = getState().chats.find((x) => x.conversationId === c.id);
  if (there) return selectChat(there.id);
  const root = getState().workspace?.root;
  newChat({
    conversationId: c.id,
    ...(c.project && c.project !== root ? { folder: c.project } : {}),
  });
}

/** What a scope lists before the query: built again only when its source changes. */
function baseRows(scope: PaletteScope, src: Sources): Row[] {
  const { files, symbols, chats, saved } = src;
  switch (scope) {
    case 'files':
      return (files ?? []).map((f) => ({
        id: f,
        label: f.split('/').pop()!,
        detail: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '',
        icon: fileIcon(f),
        group: tpal('palFiles'),
        run: () => openFile(f),
        side: () => openFile(f).then(() => openToSide(f)),
      }));
    case 'commands': {
      const all: Row[] = commands()
        // A shortcut of one area (F6.1.4) acts where the focus is: not from the palette.
        .filter((c) => c.id !== 'palette' && c.id !== 'quickOpen' && !c.when)
        .map((c) => ({
          id: c.id,
          label: c.label,
          keys: c.keys,
          group: /^(ai|chat)\./.test(c.id) ? tpal('palAi') : tpal('palCommands'),
          page: SUBPAGES[c.id],
          run: () => runCommand(c.id),
        }));
      const ai = tpal('palAi');
      return [...all.filter((r) => r.group !== ai), ...all.filter((r) => r.group === ai)];
    }
    case 'symbols':
      return Array.isArray(symbols)
        ? symbols.map((s, i) => ({
            id: `${i}:${s.name}`,
            label: s.name,
            detail: s.container,
            hint: kindName(s.kind),
            group: tpal('palSymbols'),
            run: () => goTo(s.line, s.column),
          }))
        : [];
    case 'chats': {
      const open = new Set(chats.map((c) => c.conversationId).filter(Boolean));
      return [
        ...chats.map((c, i) => ({
          id: `open:${c.id}`,
          label: c.title || t('chatTabN', { n: i + 1 }),
          detail: c.waiting
            ? tpal('palChatWaiting')
            : c.busy
              ? tpal('palChatBusy')
              : (c.folder ?? ''),
          group: tpal('palChatsOpen'),
          run: () => selectChat(c.id),
        })),
        ...saved
          .filter((c) => !open.has(c.id))
          .map((c) => ({
            id: `saved:${c.id}`,
            label: c.title,
            detail: c.project ?? '',
            hint: tpal('palMessages', { n: c.messageCount }),
            group: tpal('palChatsSaved'),
            run: () => openSaved(c),
          })),
      ];
    }
    case 'line':
      return [];
  }
}

/** The rows that depend on the query: models among the commands, the line to go to. */
function queryRows(base: Row[], scope: PaletteScope, text: string, models: Models): Row[] {
  if (scope === 'line') {
    const model = getEditor()?.getModel();
    if (!model) return [];
    const max = model.getLineCount();
    const at = parseLine(text);
    if (!at) return [];
    const line = Math.min(at.line, max);
    return [
      {
        id: 'line',
        label: tpal('palGoLine', { line, col: at.column }),
        detail: at.line > max ? tpal('palLineOut', { max }) : '',
        group: tpal('palLine'),
        run: () => goTo(line, at.column),
      },
    ];
  }
  if (scope !== 'commands' || !text) return base;
  const out = [...base];
  // Models only when searched: there can be hundreds.
  for (const m of models)
    if (m.kind === 'chat') {
      const ref = `${m.provider}/${m.id}`;
      out.push({
        id: `model:${ref}`,
        label: m.label ?? m.id,
        detail: `${m.provider} · ${tpal('palUseModel')}`,
        group: tpal('palModels'),
        run: () => chooseModel(ref),
      });
    }
  return out;
}

/** Scores the rows against the query and puts what was used lately first. */
function rankRows(rows: Row[], scope: PaletteScope, text: string, recent: PaletteRecent): Row[] {
  if (scope === 'line') return rows;
  // Chats keep their own order (the saved ones come back already filtered by main).
  if (scope === 'chats' && !text) return rows;
  const scored = rows.map((r) => ({
    item: r,
    key: recentKey(scope, r.id),
    score: text
      ? Math.max(fuzzy(text, r.label), fuzzy(text, `${r.detail ?? ''} ${r.group ?? ''}`) - 50)
      : 0,
  }));
  const ranked = rankItems(scored, recent, Date.now(), !text);
  return ranked.slice(0, scope === 'files' ? 100 : 300);
}

/**
 * The query empty, for files and commands: "Recent" (the latest picks), then "Suggested" (the
 * commands picked most), then the rest in their own order.
 */
function emptyRows(
  rows: Row[],
  scope: PaletteScope,
  recent: PaletteRecent,
  commandRows: () => Row[],
): Row[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const late = byLast(recent, scope)
    .filter((id) => byId.has(id))
    .slice(0, SHORT);
  const taken = new Set(late);
  const cmds = scope === 'commands' ? byId : new Map(commandRows().map((r) => [r.id, r]));
  const most = topUsed(recent, 'commands')
    .filter((id) => cmds.has(id) && !(scope === 'commands' && taken.has(id)))
    .slice(0, SHORT);
  if (scope === 'commands') for (const id of most) taken.add(id);
  const section = (r: Row, name: string): Row => ({ ...r, section: name });
  return [
    ...late.map((id) => section(byId.get(id)!, tpal('palRecent'))),
    ...most.map((id) => {
      const r = cmds.get(id)!;
      // Among files the command row needs its own key and records the pick as a command.
      const row: Row =
        scope === 'commands' ? r : { ...r, id: `cmd:${r.id}`, from: { scope: 'commands', id } };
      return section(row, tpal('palSuggested'));
    }),
    ...rows.filter((r) => !taken.has(r.id)).slice(0, scope === 'files' ? 100 : 300),
  ];
}

/** The second lists: themes (previewed), chat models and languages. */
function pageRows(
  page: PalettePage,
  models: Models,
  current: { theme: string; model: string | null },
): Row[] {
  const now = tpal('palCurrent');
  switch (page) {
    case 'theme':
      return (Object.keys(THEMES) as ThemeId[]).map((id) => {
        const th = THEMES[id];
        return {
          id,
          label: th.labelKey ? t(th.labelKey) : th.label,
          hint: id === current.theme ? now : undefined,
          current: id === current.theme,
          theme: id,
          run: () => setTheme(id),
        };
      });
    case 'model':
      return models
        .filter((m) => m.kind === 'chat')
        .map((m) => {
          const ref = `${m.provider}/${m.id}`;
          return {
            id: ref,
            label: m.label ?? m.id,
            detail: m.provider,
            hint: ref === current.model ? now : undefined,
            current: ref === current.model,
            run: () => chooseModel(ref),
          };
        });
    case 'language':
      return (['es', 'en'] as const).map((l) => ({
        id: l,
        label: tpal(l === 'es' ? 'palLangEs' : 'palLangEn'),
        hint: l === lang ? now : tpal('palReload'),
        current: l === lang,
        run: () => switchLanguage(l),
      }));
  }
}

/** Same as the "Language" command, but to the one picked. */
async function switchLanguage(next: 'es' | 'en'): Promise<void> {
  if (next === lang) return;
  const n = dirtyCount();
  if (n && !(await confirmDialog(t('languageUnsaved', { n }), { danger: true }))) return;
  setLang(next);
  location.reload();
}

/** How a scope's rows are listed: scored by the query, or "Recent" and "Suggested" without one. */
function arrange(
  rows: Row[],
  scope: PaletteScope,
  text: string,
  recent: PaletteRecent,
  commandRows: () => Row[],
): Row[] {
  return !text && (scope === 'files' || scope === 'commands')
    ? emptyRows(rows, scope, recent, commandRows)
    : rankRows(rows, scope, text, recent);
}

/** A second list filtered by the query, in its own order while the query is empty. */
function rankPage(rows: Row[], text: string): Row[] {
  if (!text) return rows;
  const scored = rows.map((r) => ({
    item: r,
    key: r.id,
    score: Math.max(fuzzy(text, r.label), fuzzy(text, r.detail ?? '') - 50),
  }));
  return rankItems(scored, {}, Date.now(), false);
}

const PAGE_TITLE: Record<PalettePage, Parameters<typeof tpal>[0]> = {
  theme: 'palPageTheme',
  model: 'palPageModel',
  language: 'palPageLanguage',
};

export function Palette({ initial = '' }: { initial?: string }) {
  // The scope buttons: one Tab stop, ←/→ between them (they stay out of the input's arrows).
  const scopeKeys = useRovingGroup('toolbar');
  const [query, setQuery] = useState(initial);
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState<PalettePage | null>(null);
  const [recent, setRecent] = useState(loadRecent);
  const [files, setFiles] = useState<string[] | null>(null);
  const [symbols, setSymbols] = useState<Sym[] | null | 'loading'>('loading');
  const [saved, setSaved] = useState<ConversationView[]>([]);
  const chats = useStore((s) => s.chats);
  const models = useStore((s) => s.models);
  const workspace = useStore((s) => s.workspace);
  const theme = useStore((s) => s.settings.theme);
  const defaultModel = useStore((s) => s.settings.defaultModel);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The theme shown while walking the theme list; put back unless one is picked.
  const preview = useRef<ReturnType<typeof previewer<ThemeId>> | null>(null);
  const uid = useId();
  // The list follows the query a beat behind, so typing never waits for the scoring.
  const deferred = useDeferredValue(query);
  const { scope, text } = parseQuery(deferred);
  const typed = parseQuery(query);

  // Each source loads the first time its scope is asked for.
  useEffect(() => {
    if (page || scope !== 'files' || files) return;
    if (!workspace) return setFiles([]);
    void api()
      .workspace.listFiles()
      .then(setFiles)
      .catch(() => setFiles([]));
  }, [page, scope, files, workspace]);
  useEffect(() => {
    if (page || scope !== 'symbols' || symbols !== 'loading') return;
    void fileSymbols().then(setSymbols);
  }, [page, scope, symbols]);
  useEffect(() => {
    if (page || scope !== 'chats') return;
    let live = true;
    const h = setTimeout(() => {
      void api()
        .ai.conversations(text, false)
        .then((r) => live && setSaved(r))
        .catch(() => live && setSaved([]));
    }, 120);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [page, scope, text]);

  // Built once per scope and source; typing only scores and sorts.
  const src = useMemo(() => ({ files, symbols, chats, saved }), [files, symbols, chats, saved]);
  const base = useMemo(() => baseRows(scope, src), [scope, src]);
  const rows = useMemo(() => queryRows(base, scope, text, models), [base, scope, text, models]);
  const current = useMemo(() => ({ theme, model: defaultModel }), [theme, defaultModel]);
  const pageList = useMemo(
    () => (page ? pageRows(page, models, current) : []),
    [page, models, current],
  );
  const shown = useMemo(
    () =>
      page
        ? rankPage(pageList, deferred.trim())
        : arrange(rows, scope, text, recent, () => baseRows('commands', src)),
    [page, pageList, deferred, rows, scope, text, recent, src],
  );
  // The list may still be for an older query (typing goes first): Enter ranks the live one.
  const shownNow = (): Row[] => {
    if (query === deferred) return shown;
    if (page) return rankPage(pageList, query.trim());
    const b = typed.scope === scope ? base : baseRows(typed.scope, src);
    return arrange(
      queryRows(b, typed.scope, typed.text, models),
      typed.scope,
      typed.text,
      recent,
      () => baseRows('commands', src),
    );
  };

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  // Walking the theme list shows each theme; closing without a pick (Esc) puts the old one back.
  useEffect(() => {
    const th = page === 'theme' ? shown[index]?.theme : undefined;
    if (th) preview.current?.show(th);
  }, [page, shown, index]);
  useEffect(() => () => preview.current?.restore(), []);

  const changeQuery = (q: string) => {
    setQuery(q);
    setIndex(0);
  };

  const remember = (key: string) => {
    const next = bumpRecent(recent, key, Date.now());
    setRecent(next);
    saveRecent(next);
  };

  const openPage = (p: PalettePage) => {
    if (p === 'theme') preview.current = previewer<ThemeId>(getState().settings.theme, applyTheme);
    const at = pageRows(p, models, current).findIndex((r) => r.current);
    setPage(p);
    setQuery('');
    // Start on what is in use, so the preview begins with no change.
    setIndex(Math.max(0, at));
    input.current?.focus();
  };

  const leavePage = () => {
    preview.current?.restore();
    preview.current = null;
    setPage(null);
    changeQuery(prefixOf('commands'));
  };

  const pick = (r: Row, from: PaletteScope = scope, side = false) => {
    if (!page) remember(recentKey(r.from?.scope ?? from, r.from?.id ?? r.id));
    if (!page && r.page) return openPage(r.page);
    if (page === 'theme') preview.current?.commit();
    close();
    // Run once the dialog is gone and has given the focus back, so whatever the row focuses
    // (the editor, a chat, another modal) keeps it.
    setTimeout(() => {
      try {
        const p = side && r.side ? r.side() : r.run();
        if (p instanceof Promise)
          p.catch((e: unknown) => toast(String((e as Error)?.message ?? e)));
      } catch (e) {
        toast(String((e as Error)?.message ?? e));
      }
    }, 0);
  };

  const setScope = (s: PaletteScope) => {
    changeQuery(prefixOf(s) + typed.text);
    input.current?.focus();
  };

  const empty = (() => {
    if (page === 'model') return tpal('palNoModels');
    if (page) return null;
    if ((scope === 'symbols' || scope === 'line') && !getEditor()?.getModel())
      return tpal('palNoEditor');
    if (scope === 'files' && !workspace) return tpal('palNoFolder');
    if (scope === 'files' && !files) return tpal('palLoading');
    if (scope === 'symbols' && symbols === 'loading') return tpal('palLoading');
    if (scope === 'symbols' && !text) return tpal('palNoSymbols');
    if (scope === 'line') {
      const max = getEditor()?.getModel()?.getLineCount() ?? 0;
      return tpal('palLineHint', { max });
    }
    return null;
  })();

  const needle = page ? deferred.trim() : text;
  const headerOf = (r: Row) => (page ? undefined : (r.section ?? r.group));

  const optId = (i: number) => `${uid}-opt-${i}`;
  const scopes: PaletteScope[] = ['files', 'commands', 'symbols', 'chats', 'line'];
  const scopeLabel: Record<PaletteScope, string> = {
    files: tpal('palScopeFiles'),
    commands: tpal('palScopeCommands'),
    symbols: tpal('palScopeSymbols'),
    chats: tpal('palScopeChats'),
    line: tpal('palScopeLine'),
  };
  const title = page ? tpal(PAGE_TITLE[page]) : tpal('palPlaceholder');

  return (
    <Modal
      bare
      portal={false}
      size="md"
      onClose={close}
      className="quick-pick palette"
      labelledBy={`${uid}-title`}
    >
      <h2 id={`${uid}-title`} className="ui-sr-only">
        {title}
      </h2>
      <input
        ref={input}
        autoFocus
        role="combobox"
        aria-expanded={true}
        aria-autocomplete="list"
        aria-controls={`${uid}-list`}
        aria-activedescendant={shown[index] ? optId(index) : undefined}
        aria-label={title}
        aria-describedby={page ? `${uid}-back` : undefined}
        value={query}
        placeholder={title}
        onChange={(e) => changeQuery(e.target.value)}
        onKeyDown={(e) => {
          // Esc is the dialog's: it closes from anywhere inside it.
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex((i) => Math.min(i + 1, shown.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((i) => Math.max(i - 1, 0));
          } else if (e.key === 'PageDown') {
            e.preventDefault();
            setIndex((i) => Math.min(i + 10, shown.length - 1));
          } else if (e.key === 'PageUp') {
            e.preventDefault();
            setIndex((i) => Math.max(i - 10, 0));
          } else if (e.key === 'Backspace' && page && query === '') {
            e.preventDefault();
            leavePage();
          } else if (e.key === 'Enter') {
            const now = shownNow()[index];
            if (!now) return;
            e.preventDefault();
            pick(now, typed.scope, e.ctrlKey || e.metaKey);
          }
        }}
      />
      {page && (
        <div className="palette-page" id={`${uid}-back`}>
          <Kbd keys="Backspace" />
          <span>{tpal('palBack')}</span>
        </div>
      )}
      <div className="pick-list" ref={list} id={`${uid}-list`} role="listbox" aria-label={title}>
        {shown.map((r, i) => {
          const g = headerOf(r);
          const prev = i > 0 ? headerOf(shown[i - 1]!) : undefined;
          const on = i === index;
          return (
            <div key={r.id} role="presentation">
              {g && !needle && (i === 0 || prev !== g) && (
                <div className="pick-group" role="presentation">
                  {g}
                </div>
              )}
              <div
                id={optId(i)}
                role="option"
                aria-selected={on}
                className={`ui-list-row palette-row${on ? ' is-selected' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => pick(r)}
              >
                {r.icon && (
                  <span className="ui-list-row-icon" aria-hidden="true">
                    {r.icon}
                  </span>
                )}
                <span className="ui-list-row-text">
                  <span className="ui-list-row-title">
                    {needle ? fuzzyMarks(needle, r.label) : r.label}
                  </span>
                  {r.detail && <span className="ui-list-row-subtitle">{r.detail}</span>}
                </span>
                {r.hint && <span className="ui-list-row-meta">{r.hint}</span>}
                {needle && r.group && <span className="ui-list-row-meta">{r.group}</span>}
                {r.keys && <Kbd keys={r.keys} />}
              </div>
            </div>
          );
        })}
      </div>
      {shown.length === 0 &&
        (empty ? (
          <div className="pick-empty" role="status">
            {empty}
          </div>
        ) : (
          <div role="status">
            <PanelState
              kind="empty"
              className="palette-empty"
              title={t('noResults')}
              hint={tpal('palEmptyHint')}
            />
          </div>
        ))}
      {!page && (
        <div
          className="pick-footer palette-scopes"
          role="toolbar"
          {...scopeKeys}
          aria-label={tpal('palScopesLabel')}
        >
          {scopes.map((s) => (
            <Button
              key={s}
              variant="ghost"
              size="sm"
              className="palette-scope"
              pressed={s === typed.scope}
              start={prefixOf(s) ? <Kbd keys={prefixOf(s)} /> : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setScope(s)}
            >
              {scopeLabel[s]}
            </Button>
          ))}
        </div>
      )}
      <div className="palette-keys" role="note" aria-label={tpal('palKeysLabel')}>
        <span>
          <Kbd keys="↑" />
          <Kbd keys="↓" />
          {tpal('palKeyMove')}
        </span>
        <span>
          <Kbd keys="Enter" />
          {tpal('palKeyOpen')}
        </span>
        {!page && typed.scope === 'files' && (
          <span>
            <Kbd keys="Ctrl+Enter" />
            {tpal('palKeySide')}
          </span>
        )}
        <span>
          <Kbd keys="Esc" />
          {tpal('palKeyClose')}
        </span>
      </div>
    </Modal>
  );
}
