import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode, UIEvent } from 'react';
import { announce } from '../../announce';
import { useRovingGroup } from '../../a11y';
import { api } from '../../store';
import { Button, Input, PanelState } from '../../ui';
import { mountedRows, rowRange, scrollToRow, useListWindow, useRowHeight } from '../../virtualList';
import { Icon, type IconName } from '../Icon';
import { tdev, type KeyDev } from './devStrings';
import {
  LOG_LEVELS,
  MAX_LINES,
  TAIL_LINES,
  appendCapped,
  entryText,
  filterEntries,
  parseLine,
  type LogEntry,
  type LogLevel,
} from './logLine';

/** Height of a row until the stylesheet's one is measured (one line, 24 px target). */
const ROW = 28;
/** Lines that arrive are shown in batches this often, not one render per line. */
const FLUSH_MS = 100;

const LEVEL: Record<LogLevel, { label: KeyDev; icon: IconName }> = {
  info: { label: 'lgInfo', icon: 'info' },
  warn: { label: 'lgWarn', icon: 'warning' },
  error: { label: 'lgError', icon: 'x' },
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The window follows the log once however many viewers are mounted (the main process keeps one
 * follow per window): the first one starts it and the last one to go stops it.
 */
let followers = 0;
async function follow(on: boolean): Promise<void> {
  followers += on ? 1 : -1;
  if (on && followers === 1) await api().dev.logFollow(true);
  if (!on && followers === 0)
    await api()
      .dev.logFollow(false)
      .catch(() => undefined);
}

/**
 * "Registro" of the developer panel (Rediseño F7.4.3): the app's log, live. The main process
 * sends each new line after its redactor (`dev:log` events, only while this view is mounted);
 * the renderer's errors get here too, through reportError → app:logError. At most MAX_LINES
 * stay in memory. The list is windowed (virtualList.ts) and is a multi-select listbox.
 */
export function LogViewer() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [load, setLoad] = useState<'loading' | 'ready' | { error: string }>('loading');
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [pending, setPending] = useState(0);
  /** Lines that arrived and are not on the list yet (the next batch, or held by "Pausar"). */
  const queue = useRef<LogEntry[]>([]);
  const [levels, setLevels] = useState<ReadonlySet<LogLevel>>(() => new Set(LOG_LEVELS));
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  /** Id of the line the keyboard is on (aria-activedescendant). */
  const [active, setActive] = useState(-1);
  const anchor = useRef(-1);
  /** The list sticks to the end only while the user is at the end. */
  const atEnd = useRef(true);
  const [following, setFollowing] = useState(true);
  const levelKeys = useRovingGroup('toolbar');

  const flush = useCallback(() => {
    if (pausedRef.current || !queue.current.length) return;
    const more = queue.current;
    queue.current = [];
    setEntries((list) => appendCapped(list, more));
  }, []);

  useEffect(() => {
    let alive = true;
    let ready = false;
    const early: string[] = [];
    queue.current = [];
    setLoad('loading');
    const off = api().on((ev) => {
      if (ev.type !== 'dev:log') return;
      if (!ready) {
        if (early.push(ev.line) > MAX_LINES) early.shift();
        return;
      }
      const q = queue.current;
      q.push(parseLine(ev.line));
      if (q.length > MAX_LINES) q.splice(0, q.length - MAX_LINES);
      if (pausedRef.current) setPending(q.length);
    });
    const timer = window.setInterval(flush, FLUSH_MS);
    void (async () => {
      try {
        // Follow first and read the end after: a line written in between comes twice at most,
        // and the duplicate is dropped below; the other way round it could be lost.
        await follow(true);
        const tail = await api().dev.logTail(TAIL_LINES);
        if (!alive) return;
        const seen = new Set(tail);
        ready = true;
        setEntries(appendCapped([], tail.concat(early.filter((l) => !seen.has(l))).map(parseLine)));
        setLoad('ready');
      } catch (err) {
        if (alive) setLoad({ error: errorText(err) });
      }
    })();
    return () => {
      alive = false;
      off();
      window.clearInterval(timer);
      void follow(false);
    };
  }, [attempt, flush]);

  const shown = useMemo(() => filterEntries(entries, levels, query), [entries, levels, query]);
  const index = useMemo(() => new Map(shown.map((e, i) => [e.id, i])), [shown]);
  const activeIdx = index.get(active) ?? -1;
  const activeEntry = activeIdx >= 0 ? shown[activeIdx] : undefined;

  const win = useListWindow<HTMLDivElement>(ROW);
  const rowH = useRowHeight(win.el, '.dev-log-row', ROW);
  const mounted = mountedRows(rowRange(win.top, win.height, rowH, shown.length), shown.length, [
    activeIdx,
  ]);

  // New lines: stay at the end when the user was there; otherwise leave the scroll alone. Also
  // when the measured row height or the list's height change (the narrow layout has taller rows),
  // or the end would drift out of view.
  useLayoutEffect(() => {
    const el = win.el;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [shown, win.el, rowH, win.height]);

  const onScroll = (ev: UIEvent<HTMLDivElement>) => {
    win.onScroll(ev);
    const el = ev.currentTarget;
    const end = el.scrollTop + el.clientHeight >= el.scrollHeight - rowH / 2;
    atEnd.current = end;
    setFollowing(end);
  };

  const togglePause = () => {
    const p = !pausedRef.current;
    pausedRef.current = p;
    setPaused(p);
    if (p) {
      setPending(queue.current.length);
      announce(tdev('lgPaused'));
    } else {
      setPending(0);
      flush();
      announce(tdev('lgResumed'));
    }
  };

  const clearView = () => {
    queue.current = [];
    setPending(0);
    setEntries([]);
    setSelected(new Set());
    setActive(-1);
    anchor.current = -1;
    atEnd.current = true;
    setFollowing(true);
    announce(tdev('lgCleared'));
  };

  const copySelection = async () => {
    const ids = selected.size ? selected : new Set(activeEntry ? [activeEntry.id] : []);
    const lines = shown.filter((e) => ids.has(e.id));
    if (!lines.length) return;
    try {
      await navigator.clipboard.writeText(lines.map(entryText).join('\n'));
      announce(lines.length === 1 ? tdev('lgCopied1') : tdev('lgCopied', { n: lines.length }));
    } catch {
      announce(tdev('lgCopyFailed'), { urgent: true });
    }
  };

  const openFolder = async () => {
    try {
      await api().dev.openLogFolder();
    } catch (err) {
      announce(tdev('lgFolderFailed', { err: errorText(err) }), { urgent: true });
    }
  };

  const toggleLevel = (l: LogLevel) =>
    setLevels((s) => {
      const n = new Set(s);
      if (n.has(l)) n.delete(l);
      else n.add(l);
      return n;
    });

  /** Selects from the anchor to `to` (indexes of `shown`). */
  const range = (to: number) => {
    const from = index.get(anchor.current) ?? to;
    const [a, b] = from <= to ? [from, to] : [to, from];
    setSelected(new Set(shown.slice(a, b + 1).map((e) => e.id)));
  };

  /** Puts the keyboard on row `i` and scrolls just enough to show it. */
  const goTo = (i: number, how: 'select' | 'extend' | 'move') => {
    if (!shown.length) return;
    const to = Math.max(0, Math.min(i, shown.length - 1));
    const e = shown[to]!;
    setActive(e.id);
    if (how === 'extend') range(to);
    else if (how === 'select') {
      anchor.current = e.id;
      setSelected(new Set([e.id]));
    }
    const el = win.el;
    if (el) {
      const top = scrollToRow(to, el.scrollTop, el.clientHeight, rowH);
      if (top !== null) el.scrollTop = top;
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const how = e.shiftKey ? 'extend' : mod ? 'move' : 'select';
    const page = Math.max(1, Math.floor((win.el?.clientHeight ?? ROW * 10) / rowH) - 1);
    const at = activeIdx < 0 ? -1 : activeIdx;
    let handled = true;
    if (e.key === 'ArrowDown') goTo(at + 1, how);
    else if (e.key === 'ArrowUp') goTo(at < 0 ? shown.length - 1 : at - 1, how);
    else if (e.key === 'PageDown') goTo(at + page, how);
    else if (e.key === 'PageUp') goTo(at - page, how);
    else if (e.key === 'Home') goTo(0, how);
    else if (e.key === 'End') goTo(shown.length - 1, how);
    else if (e.key === ' ' && activeEntry) {
      const id = activeEntry.id;
      anchor.current = id;
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      });
    } else if (mod && e.key.toLowerCase() === 'a') setSelected(new Set(shown.map((x) => x.id)));
    else if (mod && e.key.toLowerCase() === 'c') void copySelection();
    else if (e.key === 'Escape' && selected.size) setSelected(new Set());
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onRowClick = (e: MouseEvent<HTMLDivElement>, entry: LogEntry) => {
    const i = index.get(entry.id) ?? 0;
    setActive(entry.id);
    if (e.shiftKey) range(i);
    else if (e.ctrlKey || e.metaKey) {
      anchor.current = entry.id;
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(entry.id)) n.delete(entry.id);
        else n.add(entry.id);
        return n;
      });
    } else {
      anchor.current = entry.id;
      setSelected(new Set([entry.id]));
    }
  };

  const renderRow = (i: number) => {
    const e = shown[i]!;
    const lv = LEVEL[e.level];
    return (
      <div
        key={e.id}
        id={`dev-log-${e.id}`}
        role="option"
        className={`dev-log-row is-${e.level}${e.id === active ? ' is-active' : ''}`}
        aria-selected={selected.has(e.id)}
        aria-setsize={shown.length}
        aria-posinset={i + 1}
        onClick={(ev) => onRowClick(ev, e)}
      >
        <span className="dev-log-time">{e.time}</span>
        <span className="dev-log-level">
          <Icon name={lv.icon} size={12} />
          {tdev(lv.label)}
        </span>
        <span className="dev-log-scope">{e.scope}</span>
        <span className="dev-log-msg">
          {e.msg.split('\n', 1)[0]}
          {e.data ? <span className="dev-log-data"> {e.data}</span> : null}
        </span>
      </div>
    );
  };

  // The mounted rows, with a spacer as tall as each run of rows left out.
  const windowed: ReactNode[] = [];
  let next = 0;
  const gap = (to: number) => {
    if (to > next)
      windowed.push(
        <div key={`gap:${next}`} aria-hidden="true" style={{ height: (to - next) * rowH }} />,
      );
  };
  for (const i of mounted) {
    gap(i);
    windowed.push(renderRow(i));
    next = i + 1;
  }
  gap(shown.length);

  let body: ReactNode;
  if (load === 'loading') body = <PanelState kind="loading" rows={6} label={tdev('lgLoading')} />;
  else if (typeof load === 'object')
    body = (
      <PanelState
        kind="error"
        message={tdev('lgLoadFailed')}
        detail={load.error}
        onRetry={() => setAttempt((a) => a + 1)}
      />
    );
  else if (!entries.length)
    body = (
      <PanelState
        kind="empty"
        icon={<Icon name="scroll" size={28} />}
        title={tdev('lgEmpty')}
        hint={tdev('lgEmptyHint')}
      />
    );
  else if (!shown.length)
    body = (
      <PanelState
        kind="empty"
        icon={<Icon name="filter" size={28} />}
        title={tdev('lgNoMatch')}
        hint={tdev('lgNoMatchHint')}
      />
    );

  return (
    <div className="dev-log">
      <div className="dev-log-bar" role="group" aria-label={tdev('lgToolbar')}>
        <div className="dev-log-levels" role="toolbar" aria-label={tdev('lgLevels')} {...levelKeys}>
          {LOG_LEVELS.map((l) => (
            <Button
              key={l}
              variant="ghost"
              size="sm"
              className={`dev-log-lvbtn is-${l}`}
              pressed={levels.has(l)}
              start={<Icon name={LEVEL[l].icon} size={14} />}
              onClick={() => toggleLevel(l)}
            >
              {tdev(LEVEL[l].label)}
            </Button>
          ))}
        </div>
        <Input
          className="dev-log-filter"
          type="search"
          aria-label={tdev('lgFilter')}
          placeholder={tdev('lgFilterPh')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          size="sm"
          pressed={paused}
          start={<Icon name={paused ? 'play' : 'pause'} size={14} />}
          onClick={togglePause}
        >
          {paused ? tdev('lgResume') : tdev('lgPause')}
        </Button>
        <Button size="sm" start={<Icon name="trash" size={14} />} onClick={clearView}>
          {tdev('lgClear')}
        </Button>
        <Button
          size="sm"
          start={<Icon name="copy" size={14} />}
          disabled={!selected.size && !activeEntry}
          onClick={() => void copySelection()}
        >
          {tdev('lgCopy')}
        </Button>
        <Button
          size="sm"
          start={<Icon name="folder" size={14} />}
          onClick={() => void openFolder()}
        >
          {tdev('lgFolder')}
        </Button>
      </div>
      <p className="dev-log-meta">
        <span>{tdev('lgCount', { shown: shown.length, total: entries.length })}</span>
        {selected.size > 0 && <span>{tdev('lgSelected', { n: selected.size })}</span>}
        {paused && (
          <span className="dev-log-paused">
            <Icon name="pause" size={12} />
            {pending === 1 ? tdev('lgPending1') : tdev('lgPending', { n: pending })}
          </span>
        )}
        {!paused && load === 'ready' && shown.length > 0 && (
          <span>{following ? tdev('lgFollowing') : tdev('lgNotFollowing')}</span>
        )}
      </p>
      {body ?? (
        <>
          <div className="dev-log-head" aria-hidden="true">
            <span className="dev-log-time">{tdev('lgTime')}</span>
            <span className="dev-log-level">{tdev('lgLevel')}</span>
            <span className="dev-log-scope">{tdev('lgScope')}</span>
            <span className="dev-log-msg">{tdev('lgMessage')}</span>
          </div>
          <div
            ref={win.ref}
            className="dev-log-list"
            role="listbox"
            tabIndex={0}
            aria-label={tdev('lgList')}
            aria-multiselectable="true"
            aria-activedescendant={activeEntry ? `dev-log-${activeEntry.id}` : undefined}
            onScroll={onScroll}
            onKeyDown={onListKey}
          >
            {windowed}
          </div>
          <section className="dev-log-detail" aria-labelledby="dev-log-detail-title">
            <h3 id="dev-log-detail-title" className="dev-log-detail-title">
              {tdev('lgDetail')}
            </h3>
            {activeEntry ? (
              <pre className="dev-log-detail-text" tabIndex={0}>
                {entryText(activeEntry)}
              </pre>
            ) : (
              <p className="dev-log-detail-empty">{tdev('lgDetailEmpty')}</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
