import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { pressable, treeKeyDown, useRovingGroup } from '../a11y';
import type { TreeRow } from '../a11y';
import { clearConsole, evaluateInConsole, useDebug } from '../debug';
import { td } from '../i18nDebug';
import { monaco } from '../monaco';
import { openFile } from '../store';
import { Button, IconButton, Input, PanelState, Tooltip } from '../ui';
import { mountedRows, rowRange, scrollToRow, useListWindow, useRowHeight } from '../virtualList';
import { Icon } from './Icon';

// ---------------- markers of every open model (LSP, TypeScript, JSON, CSS…) ----------------

export interface Problem {
  path: string;
  line: number;
  column: number;
  message: string;
  severity: monaco.MarkerSeverity;
  source?: string;
  code?: string;
}

let problems: Problem[] = [];
const listeners = new Set<() => void>();
let installed = false;

function codeOf(c: monaco.editor.IMarker['code']): string | undefined {
  if (c === undefined) return undefined;
  return typeof c === 'string' ? c : c.value;
}

function collect(): void {
  problems = monaco.editor
    .getModelMarkers({})
    .filter((m) => m.resource.scheme === 'file' && m.severity >= monaco.MarkerSeverity.Info)
    .map((m) => ({
      path: m.resource.path.replace(/^\//, ''),
      line: m.startLineNumber,
      column: m.startColumn,
      message: m.message,
      severity: m.severity,
      source: m.source ?? (m.owner === 'lsp' ? undefined : m.owner),
      code: codeOf(m.code),
    }))
    .sort(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        b.severity - a.severity ||
        a.line - b.line ||
        a.column - b.column,
    );
  for (const l of listeners) l();
}

function install(): void {
  if (installed) return;
  installed = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  monaco.editor.onDidChangeMarkers(() => {
    clearTimeout(timer);
    timer = setTimeout(collect, 150);
  });
  collect();
}

/** Fase 8 (@problems): the current list, read fresh from the markers. */
export function currentProblems(): Problem[] {
  collect();
  return problems;
}

export function useProblems(): Problem[] {
  install();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => problems,
  );
}

/** Errors and warnings, for the status bar and the panel tab. */
export function useProblemCounts(): { errors: number; warnings: number } {
  const list = useProblems();
  return useMemo(
    () => ({
      errors: list.filter((p) => p.severity === monaco.MarkerSeverity.Error).length,
      warnings: list.filter((p) => p.severity === monaco.MarkerSeverity.Warning).length,
    }),
    [list],
  );
}

let nextIndex = 0;
/** F8: opens the next problem of the project. */
export function goToNextProblem(): void {
  install();
  if (!problems.length) return;
  const p = problems[nextIndex % problems.length]!;
  nextIndex++;
  void openFile(p.path, { line: p.line, column: p.column });
}

function sevIcon(s: monaco.MarkerSeverity) {
  if (s === monaco.MarkerSeverity.Error)
    return (
      <span className="prob-sev err" role="img" aria-label={td('probErrors')}>
        ●
      </span>
    );
  if (s === monaco.MarkerSeverity.Warning)
    return (
      <span className="prob-sev warn" role="img" aria-label={td('probWarnings')}>
        <Icon name="warning" size={12} />
      </span>
    );
  return (
    <span className="prob-sev info" role="img" aria-label={td('probInfos')}>
      <Icon name="info" size={12} />
    </span>
  );
}

/** Row height of the stylesheet, used until a row is on screen to be measured. */
const PROBLEM_ROW = 22;

type Severity = 'error' | 'warning' | 'info';

function sevKind(s: monaco.MarkerSeverity): Severity {
  if (s === monaco.MarkerSeverity.Error) return 'error';
  if (s === monaco.MarkerSeverity.Warning) return 'warning';
  return 'info';
}

const SEVERITIES: readonly { kind: Severity; label: () => string; icon: ReactNode }[] = [
  { kind: 'error', label: () => td('probErrors'), icon: <span aria-hidden="true">●</span> },
  { kind: 'warning', label: () => td('probWarnings'), icon: <Icon name="warning" size={12} /> },
  { kind: 'info', label: () => td('probInfos'), icon: <Icon name="info" size={12} /> },
];

/** A row of the flat list: a file with its count, or one of its problems. */
type ProblemRow =
  { path: string; count: number; open: boolean } | { path: string; problem: Problem; i: number };

export function ProblemsView() {
  const list = useProblems();
  const [filter, setFilter] = useState('');
  // Severities shown: all three until one is switched off.
  const [shown, setShown] = useState<ReadonlySet<Severity>>(
    () => new Set<Severity>(['error', 'warning', 'info']),
  );
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const counts = useMemo(() => {
    const c: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
    for (const p of list) c[sevKind(p.severity)]++;
    return c;
  }, [list]);
  const filtered = filter.trim() !== '' || shown.size < SEVERITIES.length;
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const out = new Map<string, Problem[]>();
    for (const p of list) {
      if (!shown.has(sevKind(p.severity))) continue;
      if (f && !p.message.toLowerCase().includes(f) && !p.path.toLowerCase().includes(f)) continue;
      out.set(p.path, [...(out.get(p.path) ?? []), p]);
    }
    return [...out.entries()];
  }, [list, filter, shown]);
  // One flat list (file rows and, under the open ones, their problems), so only the rows on
  // screen are mounted: a project can have thousands of markers.
  const rows = useMemo(() => {
    const out: ProblemRow[] = [];
    for (const [path, items] of groups) {
      const open = !closed.has(path);
      out.push({ path, count: items.length, open });
      if (open) items.forEach((problem, i) => out.push({ path, problem, i }));
    }
    return out;
  }, [groups, closed]);
  const win = useListWindow<HTMLDivElement>(PROBLEM_ROW);
  const rowH = useRowHeight(win.el, '[data-row]', PROBLEM_ROW);
  // The row that has the keyboard focus stays mounted however far the list is scrolled.
  const [focused, setFocused] = useState(-1);
  // The row in the Tab order (roving tabindex): the last one focused, kept when the focus leaves.
  const [active, setActive] = useState(0);
  const stop = Math.max(0, Math.min(active, rows.length - 1));
  const mounted = mountedRows(rowRange(win.top, win.height, rowH, rows.length), rows.length, [
    focused,
    stop,
  ]);
  const severityKeys = useRovingGroup('toolbar');

  // The tree keys work on indexes: the row they go to may not be mounted yet.
  const treeRows = useMemo<TreeRow[]>(
    () => rows.map((r) => ('problem' in r ? { level: 2 } : { level: 1, expanded: r.open })),
    [rows],
  );
  const pendingFocus = useRef(-1);
  const rowEl = (i: number) => win.el?.querySelector<HTMLElement>(`[data-row="${i}"]`);
  const focusRow = (i: number) => {
    const el = win.el;
    if (el) {
      const top = scrollToRow(i, el.scrollTop, el.clientHeight, rowH);
      if (top !== null) el.scrollTop = top;
    }
    setFocused(i);
    setActive(i);
    const row = rowEl(i);
    if (row) row.focus({ preventScroll: true });
    // Off screen: it gets mounted (pinned as `focused`) and is focused after the next render.
    else pendingFocus.current = i;
  };
  useEffect(() => {
    if (pendingFocus.current < 0) return;
    const row = rowEl(pendingFocus.current);
    if (row) {
      pendingFocus.current = -1;
      row.focus({ preventScroll: true });
    }
  });
  const setOpen = (path: string, open: boolean) =>
    setClosed((c) => {
      const n = new Set(c);
      if (open) n.delete(path);
      else n.add(path);
      return n;
    });

  const renderRow = (index: number) => {
    const r = rows[index]!;
    const press = pressable(
      'problem' in r
        ? () => void openFile(r.problem.path, { line: r.problem.line, column: r.problem.column })
        : () => setOpen(r.path, !r.open),
    );
    const common = {
      ...press,
      'data-row': index,
      tabIndex: index === stop ? 0 : -1,
      onFocus: () => {
        setFocused(index);
        setActive(index);
      },
      onBlur: () => setFocused((f) => (f === index ? -1 : f)),
      // ↑/↓/Home/End/←/→ walk the tree; Enter and Space stay with the row.
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const nav = { focus: focusRow, expand: (open: boolean) => setOpen(r.path, open) };
        if (!treeKeyDown(e, treeRows, index, nav)) press.onKeyDown(e);
      },
    };
    if ('problem' in r) {
      const p = r.problem;
      return (
        <div
          key={`${p.path}\n${p.line}:${p.column}:${r.i}`}
          className="prob-row"
          title={p.message}
          {...common}
          role="treeitem"
          aria-level={2}
        >
          {sevIcon(p.severity)}
          <span className="prob-msg">{p.message.split('\n')[0]}</span>
          {(p.source || p.code) && (
            <span className="dim small">
              {p.source}
              {p.code ? `(${p.code})` : ''}
            </span>
          )}
          <span className="dim small prob-pos">
            [{p.line}, {p.column}]
          </span>
        </div>
      );
    }
    const { path, open } = r;
    return (
      <div
        key={path}
        className="prob-file"
        {...common}
        role="treeitem"
        aria-level={1}
        aria-expanded={open}
      >
        <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
        <span className="prob-file-name">{path.split('/').pop()}</span>
        <span className="dim small prob-file-dir">{path.split('/').slice(0, -1).join('/')}</span>
        <span className="prob-badge">{r.count}</span>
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
  gap(rows.length);

  return (
    <div className="prob-view">
      <div className="prob-bar">
        <Input
          className="prob-filter"
          placeholder={td('probFilter')}
          aria-label={td('probFilter')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="prob-sevs" role="toolbar" {...severityKeys} aria-label={td('probSeverity')}>
          {SEVERITIES.map((s) => (
            <Tooltip key={s.kind} content={s.label()}>
              <Button
                variant="ghost"
                size="sm"
                className={`prob-sev-btn ${s.kind}`}
                pressed={shown.has(s.kind)}
                aria-label={`${s.label()}: ${counts[s.kind]}`}
                start={s.icon}
                onClick={() =>
                  setShown((cur) => {
                    const next = new Set(cur);
                    if (next.has(s.kind)) next.delete(s.kind);
                    else next.add(s.kind);
                    return next;
                  })
                }
              >
                {counts[s.kind]}
              </Button>
            </Tooltip>
          ))}
        </div>
      </div>
      <div
        className="prob-list"
        // A tree holds only tree items: the empty states go in a plain box.
        role={groups.length ? 'tree' : undefined}
        aria-label={groups.length ? td('probTitle') : undefined}
        ref={win.ref}
        onScroll={win.onScroll}
      >
        {groups.length === 0 &&
          (list.length === 0 || !filtered ? (
            <PanelState kind="empty" className="prob-empty" title={td('probNone')} />
          ) : (
            <PanelState
              kind="empty"
              className="prob-empty"
              title={td('probNoMatch')}
              action={
                <Button
                  onClick={() => {
                    setFilter('');
                    setShown(new Set<Severity>(['error', 'warning', 'info']));
                  }}
                >
                  {td('probClearFilters')}
                </Button>
              }
            />
          ))}
        {windowed}
      </div>
    </div>
  );
}

// ---------------- debug console ----------------

export function DebugConsole() {
  const lines = useDebug((v) => v.console);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [hIndex, setHIndex] = useState(-1);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [lines.length]);
  return (
    <div className="dbg-console">
      <div className="dbg-console-out" role="log" aria-live="polite">
        {lines.map((l) => (
          <div key={l.id} className={`dbg-line-out ${l.category}`}>
            {l.category === 'input' ? '› ' : ''}
            {l.text}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="dbg-console-in">
        <span className="dim">›</span>
        <Input
          className="dbg-console-input"
          value={input}
          placeholder={td('dbgConsoleHint')}
          aria-label={td('dbgConsoleHint')}
          spellCheck={false}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && input.trim()) {
              void evaluateInConsole(input);
              setHistory((h) => [input, ...h.filter((x) => x !== input)].slice(0, 100));
              setHIndex(-1);
              setInput('');
            } else if (e.key === 'ArrowUp' && history.length) {
              e.preventDefault();
              const i = Math.min(history.length - 1, hIndex + 1);
              setHIndex(i);
              setInput(history[i]!);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const i = hIndex - 1;
              setHIndex(Math.max(-1, i));
              setInput(i >= 0 ? history[i]! : '');
            }
          }}
        />
        <IconButton
          size="sm"
          className="dbg-row-x"
          aria-label={td('dbgClear')}
          icon={<Icon name="trash" size={12} />}
          onClick={clearConsole}
        />
      </div>
    </div>
  );
}
