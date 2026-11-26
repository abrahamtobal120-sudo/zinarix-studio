import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SearchHit } from '../../shared/api';
import { globToRegExp } from '../../shared/glob';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { t } from '../i18n';
import { api, getState, openFile, reloadFromDisk, toast, useStore } from '../store';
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
    <button
      className={`sx-toggle ${on ? 'on' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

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
  const [ms, setMs] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState(0);
  const [nonce, setNonce] = useState(0);
  // A search that failed (ripgrep missing, bad pattern…) is not "no results".
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Only the rows on screen are mounted: a search can bring 2000 of them.
  const win = useListWindow<HTMLDivElement>(HIT_ROW);
  const fileRowH = useRowHeight(win.el, '.sx-filerow', FILE_ROW);
  const hitRowH = useRowHeight(win.el, '.sx-hit', HIT_ROW);

  useEffect(() => input.current?.focus(), [mode]);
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
    if (mode !== 'content' || !workspace || !query || reError) {
      setHits([]);
      setMs(null);
      setSearchErr(null);
      return;
    }
    // A slower, older search must not overwrite the results of a newer one.
    let stale = false;
    const timer = setTimeout(async () => {
      setBusy(true);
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
      setBusy(false);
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

  const replaceIn = async (paths: string[]) => {
    if (!goodRe || !paths.length) return;
    const total = grouped.filter(([p]) => paths.includes(p)).reduce((n, [, l]) => n + l.length, 0);
    // Several matches (even in one file) are confirmed: the change is written straight to disk.
    if (
      (paths.length > 1 || total > 1) &&
      !(await confirmDialog(
        t('replaceConfirm', { n: total, f: paths.length, s: query, r: replace }),
      ))
    )
      return;
    let changed = 0;
    for (const path of paths) {
      if (getState().tabs.find((x) => x.path === path)?.dirty) {
        toast(t('replaceSkipDirty', { name: splitPath(path).name }));
        continue;
      }
      const f = await api().workspace.readFile(path);
      if (f.binary || f.tooLarge) continue;
      const rx = new RegExp(goodRe.source, goodRe.flags);
      const next = regex ? f.content.replace(rx, replace) : f.content.replace(rx, () => replace);
      if (next !== f.content) {
        await api().workspace.writeFile(path, next);
        await reloadFromDisk(path);
        changed++;
      }
    }
    toast(t('replaceDone', { f: changed }));
    setNonce((n) => n + 1);
  };

  const nResults =
    mode === 'name' ? nameMatches.length : grouped.reduce((n, [, l]) => n + l.length, 0);
  const capped = mode === 'content' && hits.length >= 2000;

  const actions = (
    <span className="sx-actions">
      {mode === 'content' && grouped.length > 0 && (
        <button
          title={collapsed.size ? t('expandAll') : t('collapseAll')}
          aria-label={collapsed.size ? t('expandAll') : t('collapseAll')}
          onClick={() =>
            setCollapsed(collapsed.size ? new Set() : new Set(grouped.map(([p]) => p)))
          }
        >
          <span aria-hidden="true">{collapsed.size ? '⊞' : '⊟'}</span>
        </button>
      )}
      <button title={t('refresh')} aria-label={t('refresh')} onClick={() => setNonce((n) => n + 1)}>
        <Icon name="refresh" size={14} />
      </button>
      <button
        title={t('clear')}
        aria-label={t('clear')}
        onClick={() => {
          setQuery('');
          setReplace('');
          input.current?.focus();
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </span>
  );

  const range = offsetRange(tops, win.top, win.height);
  // Besides the window: the row under the cursor, and the header of the file whose matches are
  // at the top (it is sticky, so it shows however far up its own place is).
  const mounted = mountedRows(range, rows.length, [cursor, rows[rowAt(tops, win.top)]?.head ?? -1]);

  const renderRow = (i: number) => {
    const r = rows[i]!;
    const { path } = r;
    if (r.hit) {
      const h = r.hit;
      return (
        <div
          key={`${path}\n${h.line}:${h.column}`}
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
        {showReplace && (
          <button
            className="sx-mini"
            title={t('replaceInFile')}
            aria-label={t('replaceInFile')}
            onClick={(e) => {
              e.stopPropagation();
              void replaceIn([path]);
            }}
          >
            <Icon name="replace" size={14} />
          </button>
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
        <div className="sx-tabs" role="tablist">
          {(['content', 'name', 'meaning'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              className={mode === m ? 'on' : ''}
              onClick={() => setMode(m)}
            >
              {m === 'content'
                ? t('searchInContent')
                : m === 'name'
                  ? t('searchByName')
                  : t('searchMeaning')}
            </button>
          ))}
        </div>
        {embedded && actions}
      </div>

      <div className="sx-form">
        <div className="sx-row">
          {mode === 'content' && (
            <button
              className={`sx-chevron ${showReplace ? 'open' : ''}`}
              title={t('toggleReplace')}
              aria-label={t('toggleReplace')}
              aria-expanded={showReplace}
              aria-pressed={showReplace}
              onClick={() => setShowReplace(!showReplace)}
            >
              <span aria-hidden="true">›</span>
            </button>
          )}
          <div className={`sx-field ${reError ? 'error' : ''}`}>
            <span className="sx-icon">
              <Icon name="search" size={14} />
            </span>
            <input
              ref={input}
              value={query}
              placeholder={
                mode === 'content'
                  ? t('searchFiles')
                  : mode === 'name'
                    ? t('searchNamePlaceholder')
                    : t('searchMeaningPlaceholder')
              }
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
              <input
                value={replace}
                placeholder={t('replacePlaceholder')}
                spellCheck={false}
                onChange={(e) => setReplace(e.target.value)}
              />
              <button
                className="sx-toggle"
                title={t('replaceAll')}
                aria-label={t('replaceAll')}
                disabled={!grouped.length}
                onClick={() => void replaceIn(grouped.map(([p]) => p))}
              >
                <Icon name="replace" size={14} />
              </button>
            </div>
          </div>
        )}
        {reError && <div className="sx-error">{reError}</div>}
        <button className="sx-filters-btn" onClick={() => setShowFilters(!showFilters)}>
          <Icon name={showFilters ? 'chevronDown' : 'chevron'} size={12} /> {t('searchFilters')}
          {(include || exclude) && <span className="sx-dot" />}
        </button>
        {showFilters && (
          <div className="sx-filters">
            <label>
              {t('filesToInclude')}
              <input
                value={include}
                placeholder="src/**/*.ts, *.md"
                spellCheck={false}
                onChange={(e) => setInclude(e.target.value)}
              />
            </label>
            <label>
              {t('filesToExclude')}
              <input
                value={exclude}
                placeholder="**/*.test.ts, docs"
                spellCheck={false}
                onChange={(e) => setExclude(e.target.value)}
              />
            </label>
          </div>
        )}
      </div>

      {mode === 'meaning' && <SemanticResults query={query} nonce={nonce} />}
      <div className="sx-summary" hidden={mode === 'meaning'}>
        {busy ? (
          <span className="sx-spinner" />
        ) : !workspace ? (
          t('openFolder')
        ) : !query ? (
          ''
        ) : searchErr ? (
          <span className="sx-warn" role="alert">
            {t('searchFailed', { err: searchErr })}
          </span>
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
          t('noResults')
        )}
      </div>

      <div className="sx-results" ref={win.ref} onScroll={win.onScroll} hidden={mode === 'meaning'}>
        {!query && workspace && !embedded && (
          <div className="sx-empty">
            <div className="sx-empty-icon">
              <Icon name={mode === 'content' ? 'search' : 'file'} size={34} />
            </div>
            <p>{mode === 'content' ? t('searchHelpContent') : t('searchHelpName')}</p>
            <p className="dim">
              <kbd>↑</kbd> <kbd>↓</kbd> {t('navigate')} · <kbd>Enter</kbd> {t('openKey')}
            </p>
          </div>
        )}

        {windowed}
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
