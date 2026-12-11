import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SearchHit } from '../../shared/api';
import { globToRegExp } from '../../shared/glob';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { t } from '../i18n';
import { api, getState, openFile, reloadFromDisk, toast, useStore } from '../store';
import { Button, Field, IconButton, Input, Kbd, PanelState, Spinner, Tabs } from '../ui';
import { mountedRows, offsetRange, rowAt, useListWindow, useRowHeight } from '../virtualList';
import { fileIcon } from './icons';
import { fuzzy } from './QuickPick';
import { Icon } from './Icon';
import { SemanticResults } from './SemanticSearch';

type Mode = 'content' | 'name' | 'meaning';

/** Row heights of the stylesheet, used until a row of each kind is on screen to be measured. */
const FILE_ROW = 24;
const HIT_ROW = 22;

/** One keyboard-navigable row: a file (by name, or the header of its matches) or a match. */
interface Row {
  path: string;
  hit?: SearchHit;
  /** Matches of the file (header rows of "content" mode). */
  count: number;
  /** Row of the file header this match belongs to; -1 where there are no headers. */
  head: number;
}

/** Builds the JS regex equivalent of the search options (used to highlight and replace). */
function buildRegex(
  query: string,
  o: { regex: boolean; matchCase: boolean; word: boolean },
): RegExp | Error {
  try {
    let src = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (o.word) src = `\\b(?:${src})\\b`;
    return new RegExp(src, o.matchCase ? 'g' : 'gi');
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** Splits a line into plain text and <mark> parts; long lines are cut around the first match. */
function highlight(text: string, re: RegExp | null, max = 160): ReactNode[] {
  let line = text.replace(/\t/g, '  ');
  const lead = line.length - line.trimStart().length;
  line = line.slice(lead);
  if (!re) return [line.slice(0, max)];
  re.lastIndex = 0;
  const first = re.exec(line);
  let offset = 0;
  if (first && first.index > 50) offset = first.index - 30;
  const view = line.slice(offset, offset + max);
  const out: ReactNode[] = offset ? ['…'] : [];
  let last = 0;
  re.lastIndex = 0;
  for (let m = re.exec(view); m; m = re.exec(view)) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) out.push(view.slice(last, m.index));
    out.push(<mark key={m.index}>{m[0]}</mark>);
    last = m.index + m[0].length;
  }
  out.push(view.slice(last));
  return out;
}

/** Bold the characters of `name` that the fuzzy query matched. */
export function fuzzyMarks(query: string, name: string): ReactNode[] {
  const q = query.toLowerCase();
  const lower = name.toLowerCase();
  const direct = lower.indexOf(q);
  if (direct >= 0)
    return [
      name.slice(0, direct),
      <mark key="m">{name.slice(direct, direct + q.length)}</mark>,
      name.slice(direct + q.length),
    ];
  const out: ReactNode[] = [];
  let pos = 0;
  for (let i = 0; i < name.length; i++) {
    if (pos < q.length && lower[i] === q[pos]) {
      out.push(<mark key={i}>{name[i]}</mark>);
      pos++;
    } else out.push(name[i]);
  }
  return out;
}

function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf('/');
  return { name: path.slice(i + 1), dir: i > 0 ? path.slice(0, i) : '' };
}

function Toggle({
  on,
  title,
  onClick,
  children,
}: {
  on: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconButton
      size="sm"
      className={`sx-toggle ${on ? 'on' : ''}`}
      aria-label={title}
      pressed={on}
      onClick={onClick}
      icon={<span aria-hidden="true">{children}</span>}
    />
  );
}

/** Id of the box under the mode tabs (form and results), the panel the tabs point at. */
const SEARCH_PANEL = 'search-mode-panel';

/** Window event that focuses (and selects) the search box of the mounted search view. */
export const FOCUS_SEARCH_EVENT = 'zs:focus-search';

export function SearchView({
  embedded = false,
  onActive,
  onClose,
}: {
  /** Inside the Explorer: no title bar, and the help text gives way to the file tree. */
  embedded?: boolean;
  /** Told whether results are showing (a query is typed, or "meaning" mode). */
  onActive?: (active: boolean) => void;
  /** Escape on an empty box (embedded): back to the plain file tree. */
  onClose?: () => void;
} = {}) {
  const workspace = useStore((s) => s.workspace);
  const fsVersion = useStore((s) => s.fsVersion);
  const [mode, setMode] = useState<Mode>('content');
  const [query, setQuery] = useState('');
  const [replace, setReplace] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [word, setWord] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [ms, setMs] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const [nonce, setNonce] = useState(0);
  // A search that failed (ripgrep missing, bad pattern…) is not "no results".
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Only the rows on screen are mounted: a search can bring 2000 of them.
  const win = useListWindow<HTMLDivElement>(HIT_ROW);
  const fileRowH = useRowHeight(win.el, '.sx-filerow', FILE_ROW);
  const hitRowH = useRowHeight(win.el, '.sx-hit', HIT_ROW);

  // A new mode puts the cursor in the box, unless the arrows are moving along the mode tabs.
  useEffect(() => {
    if (document.activeElement?.getAttribute('role') === 'tab') return;
    input.current?.focus();
  }, [mode]);
  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener(FOCUS_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus);
  }, []);
  const active = !!query || mode === 'meaning';
  useEffect(() => onActive?.(active), [active, onActive]);

  const re = useMemo(
    () => (query ? buildRegex(query, { regex, matchCase, word }) : null),
    [query, regex, matchCase, word],
  );
  const reError = re instanceof Error ? re.message : null;
  const goodRe = re instanceof RegExp ? re : null;

  const pathFilter = useMemo(() => {
    const parse = (s: string) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((g) => globToRegExp(g.includes('*') || g.includes('.') ? g : `**/${g}/**`));
    const inc = parse(include);
    const exc = parse(exclude);
    return (p: string) =>
      (!inc.length || inc.some((r) => r.test(p))) && !exc.some((r) => r.test(p));
  }, [include, exclude]);

  // Content search (ripgrep in the main process), debounced.
  useEffect(() => {
    setHits([]);
    setMs(null);
    setSearchErr(null);
    if (mode !== 'content' || !workspace || !query || reError) {
      setBusy(false);
      return;
    }
    // A slower, older search must not overwrite the results of a newer one.
    let stale = false;
    setBusy(true);
    const timer = setTimeout(async () => {
      const t0 = performance.now();
      try {
        const q = word
          ? `\\b(?:${regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`
          : query;
        const found = await api().workspace.search(q, regex || word, matchCase);
        if (!stale) {
          setHits(found);
          setSearchErr(null);
        }
      } catch (e) {
        if (!stale) {
          setHits([]);
          setSearchErr(errText(e));
        }
      } finally {
        if (!stale) {
          setMs(Math.round(performance.now() - t0));
          setBusy(false);
          setCursor(0);
        }
      }
    }, 220);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [mode, query, regex, matchCase, word, workspace, reError, nonce, fsVersion]);

  // A new query or mode starts again at the first row.
  useEffect(() => setCursor(0), [mode, query, include, exclude]);

  // File list for "by name" mode.
  useEffect(() => {
    if (mode !== 'name' || !workspace) return;
    setSearchErr(null);
    void api()
      .workspace.listFiles()
      .then(setFiles)
      .catch((e: unknown) => setSearchErr(errText(e)));
  }, [mode, workspace, fsVersion]);

  const grouped = useMemo(() => {
    const m = new Map<string, SearchHit[]>();
    for (const h of hits) {
      if (!pathFilter(h.path)) continue;
      const l = m.get(h.path);
      if (l) l.push(h);
      else m.set(h.path, [h]);
    }
    return [...m];
  }, [hits, pathFilter]);

  const nameMatches = useMemo(() => {
    if (mode !== 'name' || !query) return [];
    const q = query.toLowerCase();
    const byPath = q.includes('/');
    return files
      .filter(pathFilter)
      .map((f) => {
        // Name matches rank first; a whole-path match only counts when it is contiguous or
        // the query has a "/", so scattered letters across folders do not flood the list.
        const name = fuzzy(query, splitPath(f).name);
        const path = byPath || f.toLowerCase().includes(q) ? fuzzy(query, f) : -1;
        return { f, s: name >= 0 ? name + 2000 : path };
      })
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s || a.f.length - b.f.length)
      .slice(0, 300)
      .map((x) => x.f);
  }, [mode, query, files, pathFilter]);

  // Flat list of keyboard-navigable rows.
  const rows = useMemo(() => {
    if (mode === 'name') return nameMatches.map((f): Row => ({ path: f, count: 0, head: -1 }));
    const out: Row[] = [];
    for (const [path, l] of grouped) {
      const head = out.length;
      out.push({ path, count: l.length, head });
      if (!collapsed.has(path)) for (const h of l) out.push({ path, hit: h, count: 0, head });
    }
    return out;
  }, [mode, nameMatches, grouped, collapsed]);

  // Where each row starts (and, last, the height of them all).
  const tops = useMemo(() => {
    const out = [0];
    for (const r of rows) out.push(out[out.length - 1]! + (r.hit ? hitRowH : fileRowH));
    return out;
  }, [rows, fileRowH, hitRowH]);

  // The row under the cursor comes into view (it may not even be mounted when ↑/↓ is pressed
  // after scrolling away with the wheel).
  useEffect(() => {
    const el = win.el;
    if (!el || cursor < 0 || cursor >= tops.length - 1) return;
    const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
    const top = pad + tops[cursor]!;
    const bottom = pad + tops[cursor + 1]!;
    // A match must clear the sticky header of its file, which covers the top of the list.
    const lead = rows[cursor]?.hit ? fileRowH : 0;
    if (top - lead < el.scrollTop) el.scrollTop = Math.max(0, top - pad - lead);
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the cursor moves, not when results refresh
  }, [cursor]);

  const toggleFile = (path: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const activateRow = (i: number) => {
    const r = rows[i];
    if (!r) return;
    setCursor(i);
    if (r.hit) void openFile(r.path, { line: r.hit.line, column: r.hit.column });
    else if (mode === 'name') void openFile(r.path);
    else toggleFile(r.path);
  };

  const downloadFile = async (path: string) => {
    try {
      const destination = await api().workspace.downloadFile(path);
      if (destination) toast(t('searchDownloaded', { path: destination }));
    } catch (e) {
      toast(t('searchDownloadFailed', { err: errText(e) }));
    }
  };

  const replaceIn = async (path?: string) => {
    if (!goodRe || !query || busy || replacing || !workspace) return;
    setReplacing(true);
    try {
      const paths = path
        ? [path]
        : (
            await api().workspace.searchPaths(
              word ? goodRe.source : query,
              regex || word,
              matchCase,
            )
          ).filter(pathFilter);
      if (getState().workspace?.root !== workspace.root) return;
      if (!paths.length) {
        toast(t('replaceDone', { f: 0 }));
        return;
      }
      if (!(await confirmDialog(t('replaceConfirm', { f: paths.length, s: query, r: replace }))))
        return;
      let changed = 0;
      for (const path of new Set(paths)) {
        if (getState().workspace?.root !== workspace.root) break;
        const name = splitPath(path).name;
        try {
          const f = await api().workspace.readFile(path);
          if (getState().workspace?.root !== workspace.root) break;
          if (getState().tabs.find((x) => x.path === path)?.dirty) {
            toast(t('replaceSkipDirty', { name }));
            continue;
          }
          if (f.binary || f.tooLarge) continue;
          const rx = new RegExp(goodRe.source, goodRe.flags);
          const next = regex
            ? f.content.replace(rx, replace)
            : f.content.replace(rx, () => replace);
          if (next !== f.content) {
            await api().workspace.writeFile(path, next);
            changed++;
            if (getState().workspace?.root === workspace.root) await reloadFromDisk(path);
          }
        } catch (e) {
          toast(t('searchReplaceFailed', { name, err: errText(e) }));
        }
      }
      toast(t('replaceDone', { f: changed }));
      setNonce((n) => n + 1);
    } catch (e) {
      toast(t('searchReplaceAllFailed', { err: errText(e) }));
    } finally {
      setReplacing(false);
    }
  };

  const placeholder =
    mode === 'content'
      ? t('searchFiles')
      : mode === 'name'
        ? t('searchNamePlaceholder')
        : t('searchMeaningPlaceholder');

  const nResults =
    mode === 'name' ? nameMatches.length : grouped.reduce((n, [, l]) => n + l.length, 0);
  const capped = mode === 'content' && hits.length >= 2000;

  const actions = (
    <span className="sx-actions">
      {mode === 'content' && grouped.length > 0 && (
        <IconButton
          size="sm"
          aria-label={collapsed.size ? t('expandAll') : t('collapseAll')}
          icon={<span aria-hidden="true">{collapsed.size ? '⊞' : '⊟'}</span>}
          onClick={() =>
            setCollapsed(collapsed.size ? new Set() : new Set(grouped.map(([p]) => p)))
          }
        />
      )}
      <IconButton
        size="sm"
        aria-label={t('refresh')}
        icon={<Icon name="refresh" size={14} />}
        onClick={() => setNonce((n) => n + 1)}
      />
      <IconButton
        size="sm"
        aria-label={t('clear')}
        icon={<Icon name="x" size={14} />}
        onClick={() => {
          setQuery('');
          setReplace('');
          input.current?.focus();
        }}
      />
    </span>
  );

  const range = offsetRange(tops, win.top, win.height);
  // Besides the window: the row under the cursor, and the header of the file whose matches are
  // at the top (it is sticky, so it shows however far up its own place is).
  const mounted = mountedRows(range, rows.length, [cursor, rows[rowAt(tops, win.top)]?.head ?? -1]);

  // The rows are the options of a listbox driven from the search box (aria-activedescendant):
  // ↑/↓ there move the cursor and Enter opens, so the keyboard never has to leave the box.
  // Only some rows are mounted, so each one says where it sits in the whole list.
  const optionProps = (i: number) =>
    ({
      id: `${listId}-${i}`,
      'aria-selected': cursor === i,
      'aria-setsize': rows.length,
      'aria-posinset': i + 1,
    }) as const;

  const renderRow = (i: number) => {
    const r = rows[i]!;
    const { path } = r;
    if (r.hit) {
      const h = r.hit;
      return (
        <div
          key={`${path}\n${h.line}:${h.column}`}
          role="option"
          {...optionProps(i)}
          className={`sx-hit ${cursor === i ? 'sx-cursor' : ''}`}
          onClick={() => activateRow(i)}
        >
          <span className="sx-ln">{h.line}</span>
          <span className="sx-text">
            {showReplace && replace && goodRe ? (
              <ReplacePreview text={h.text} re={goodRe} replace={replace} regex={regex} />
            ) : (
              highlight(h.text, goodRe)
            )}
          </span>
        </div>
      );
    }
    const { name, dir } = splitPath(path);
    if (mode === 'name')
      return (
        <div
          key={path}
          role="option"
          {...optionProps(i)}
          className={`sx-filerow ${cursor === i ? 'sx-cursor' : ''}`}
          onClick={() => activateRow(i)}
          title={path}
        >
          <span className="sx-ficon">{fileIcon(path)}</span>
          <span className="sx-fname sx-fuzzy">{fuzzyMarks(query, name)}</span>
          <span className="sx-fdir">{dir}</span>
        </div>
      );
    return (
      <div
        key={path}
        role="option"
        {...optionProps(i)}
        className={`sx-filerow sx-head ${cursor === i ? 'sx-cursor' : ''}`}
        title={path}
        onClick={() => activateRow(i)}
      >
        <span className={`sx-caret ${collapsed.has(path) ? '' : 'open'}`} aria-hidden="true">
          ›
        </span>
        <span className="sx-ficon">{fileIcon(path)}</span>
        <span className="sx-fname">{name}</span>
        <span className="sx-fdir">{dir}</span>
        <IconButton
          size="sm"
          aria-label={t('searchDownloadFile', { name })}
          icon={<Icon name="download" size={14} />}
          onClick={(e) => {
            e.stopPropagation();
            void downloadFile(path);
          }}
        />
        {showReplace && (
          <IconButton
            size="sm"
            aria-label={t('replaceInFile')}
            icon={<Icon name="replace" size={14} />}
            disabled={busy || replacing}
            onClick={(e) => {
              e.stopPropagation();
              void replaceIn(path);
            }}
          />
        )}
        <span className="sx-count">{r.count}</span>
      </div>
    );
  };

  // The mounted rows, with a spacer as tall as each run of rows left out.
  const windowed: ReactNode[] = [];
  let next = 0;
  const gap = (to: number) => {
    if (to > next)
      windowed.push(
        <div key={`gap:${next}`} aria-hidden="true" style={{ height: tops[to]! - tops[next]! }} />,
      );
  };
  for (const i of mounted) {
    gap(i);
    windowed.push(renderRow(i));
    next = i + 1;
  }
  gap(rows.length);

  return (
    <div
      className={`search-view${embedded ? ' embedded' : ''}${embedded && !active ? ' idle' : ''}`}
    >
      {!embedded && (
        <div className="sidebar-title">
          <span>{t('search')}</span>
          {actions}
        </div>
      )}
      <div className="sx-head-row">
        <Tabs
          className="sx-tabs"
          label={t('searchModes')}
          value={mode}
          onValueChange={(v) => setMode(v as Mode)}
          panelId={SEARCH_PANEL}
          items={[
            { value: 'content', label: t('searchInContent') },
            { value: 'name', label: t('searchByName') },
            { value: 'meaning', label: t('searchMeaning') },
          ]}
        />
        {embedded && actions}
      </div>

      <div className="sx-panel" id={SEARCH_PANEL} role="tabpanel" aria-label={t('searchModes')}>
        <div className="sx-form">
          <div className="sx-row">
            {mode === 'content' && (
              <IconButton
                size="sm"
                className={`sx-chevron ${showReplace ? 'open' : ''}`}
                aria-label={t('toggleReplace')}
                aria-expanded={showReplace}
                icon={<span aria-hidden="true">›</span>}
                onClick={() => setShowReplace(!showReplace)}
              />
            )}
            <div className={`sx-field ${reError ? 'error' : ''}`}>
              <span className="sx-icon">
                <Icon name="search" size={14} />
              </span>
              <Input
                ref={input}
                value={query}
                placeholder={placeholder}
                aria-label={placeholder}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={rows.length > 0}
                aria-controls={listId}
                aria-activedescendant={
                  rows.length && cursor >= 0 && cursor < rows.length
                    ? `${listId}-${cursor}`
                    : undefined
                }
                invalid={!!reError}
                aria-describedby={reError ? 'sx-regex-error' : undefined}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => Math.max(0, Math.min(c + 1, rows.length - 1)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    activateRow(mode === 'content' && cursor === 0 && rows[1]?.hit ? 1 : cursor);
                  } else if (e.key === 'Escape') {
                    if (query) setQuery('');
                    else onClose?.();
                  }
                }}
              />
              {mode === 'content' && (
                <span className="sx-toggles">
                  <Toggle
                    on={matchCase}
                    title={t('optMatchCase')}
                    onClick={() => setMatchCase(!matchCase)}
                  >
                    Aa
                  </Toggle>
                  <Toggle on={word} title={t('optWholeWord')} onClick={() => setWord(!word)}>
                    <u>ab</u>
                  </Toggle>
                  <Toggle on={regex} title={t('optRegex')} onClick={() => setRegex(!regex)}>
                    .*
                  </Toggle>
                </span>
              )}
            </div>
          </div>
          {mode === 'content' && showReplace && (
            <div className="sx-row sx-indent">
              <div className="sx-field">
                <span className="sx-icon">
                  <Icon name="replace" size={14} />
                </span>
                <Input
                  value={replace}
                  placeholder={t('replacePlaceholder')}
                  aria-label={t('replacePlaceholder')}
                  spellCheck={false}
                  onChange={(e) => setReplace(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                disabled={busy || replacing || !workspace || !query || !goodRe}
                onClick={() => void replaceIn()}
              >
                {t('replaceAll')}
              </Button>
            </div>
          )}
          {reError && (
            <div className="sx-error" id="sx-regex-error">
              {reError}
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="sx-filters-btn"
            aria-expanded={showFilters}
            start={<Icon name={showFilters ? 'chevronDown' : 'chevron'} size={12} />}
            onClick={() => setShowFilters(!showFilters)}
          >
            {t('searchFilters')}
            {(include || exclude) && <span className="sx-dot" aria-hidden="true" />}
          </Button>
          {showFilters && (
            <div className="sx-filters">
              <Field label={t('filesToInclude')}>
                <Input
                  value={include}
                  placeholder="src/**/*.ts, *.md"
                  spellCheck={false}
                  onChange={(e) => setInclude(e.target.value)}
                />
              </Field>
              <Field label={t('filesToExclude')}>
                <Input
                  value={exclude}
                  placeholder="**/*.test.ts, docs"
                  spellCheck={false}
                  onChange={(e) => setExclude(e.target.value)}
                />
              </Field>
            </div>
          )}
        </div>

        {mode === 'meaning' && <SemanticResults query={query} nonce={nonce} />}
        <div className="sx-summary" hidden={mode === 'meaning'}>
          {busy ? (
            <>
              <Spinner size="sm" /> <span className="dim">{t('searchSearching')}</span>
            </>
          ) : !workspace || !query || searchErr ? (
            ''
          ) : capped && !grouped.length ? (
            // Every result of the (capped) search was hidden by the filters: more may exist.
            <span className="sx-warn">{t('searchCappedFiltered')}</span>
          ) : nResults ? (
            <>
              {mode === 'content'
                ? t('resultsIn', { n: nResults, f: grouped.length })
                : t('filesFound', { n: nResults })}
              {capped && <span className="sx-warn">&nbsp;· {t('resultsCapped')}</span>}
              {ms !== null && mode === 'content' && <span className="dim">&nbsp;· {ms} ms</span>}
            </>
          ) : (
            ''
          )}
        </div>

        <div
          className="sx-results"
          id={listId}
          role={rows.length ? 'listbox' : undefined}
          aria-label={rows.length ? placeholder : undefined}
          ref={win.ref}
          onScroll={win.onScroll}
          hidden={mode === 'meaning'}
        >
          {!workspace && !embedded ? (
            <PanelState
              kind="empty"
              className="sx-state"
              icon={<Icon name="folder" size={20} />}
              title={t('noFolder')}
              action={
                <Button variant="primary" onClick={() => void api().workspace.openDialog()}>
                  {t('openFolder')}
                </Button>
              }
            />
          ) : !query && workspace && !embedded ? (
            <PanelState
              kind="empty"
              className="sx-state"
              icon={<Icon name={mode === 'content' ? 'search' : 'file'} size={20} />}
              title={mode === 'content' ? t('searchHelpContent') : t('searchHelpName')}
              hint={
                <>
                  <Kbd keys="↑" /> <Kbd keys="↓" /> {t('navigate')} · <Kbd keys="Enter" />{' '}
                  {t('openKey')}
                </>
              }
            />
          ) : !query || !workspace || mode === 'meaning' ? null : searchErr ? (
            // A failed search (ripgrep missing, a bad pattern…) is never drawn as "no results".
            <PanelState
              kind="error"
              className="sx-state"
              message={t('searchFailedTitle')}
              detail={searchErr}
              onRetry={() => setNonce((n) => n + 1)}
            />
          ) : busy && !rows.length ? (
            <PanelState kind="loading" className="sx-state" label={t('searchSearching')} />
          ) : !busy && !rows.length && !(capped && !grouped.length) && !reError ? (
            <PanelState
              kind="empty"
              className="sx-state"
              icon={<Icon name="search" size={20} />}
              title={t('noResults')}
              hint={t('searchNoResultsHint')}
            />
          ) : null}

          {windowed}
        </div>
      </div>
    </div>
  );
}

/** Shows the match struck out and the replacement next to it. */
function ReplacePreview({
  text,
  re,
  replace,
  regex,
}: {
  text: string;
  re: RegExp;
  replace: string;
  regex: boolean;
}) {
  const line = text.trim();
  const rx = new RegExp(re.source, re.flags.replace('g', ''));
  const m = rx.exec(line);
  if (!m) return <>{line.slice(0, 160)}</>;
  const start = Math.max(0, m.index - 30);
  const replacement = regex ? m[0].replace(rx, replace) : replace;
  return (
    <>
      {start ? '…' : ''}
      {line.slice(start, m.index)}
      <del>{m[0]}</del>
      <ins>{replacement}</ins>
      {line.slice(m.index + m[0].length, m.index + m[0].length + 100)}
    </>
  );
}
