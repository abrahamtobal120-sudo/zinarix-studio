import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { announce } from '../../announce';
import { getLayout } from '../../layout/layoutStore';
import { api, getState } from '../../store';
import { treeKeyDown } from '../../a11y';
import { Button, CopyButton, Input, PanelState, Switch } from '../../ui';
import { handles } from '../chat/handles';
import { Icon } from '../Icon';
import { hideChatText, MASK, sanitize, type ChatLike } from './sanitize';
import { tdev } from './devStrings';

/** How often "En vivo" takes a new snapshot (never on every setState). */
export const LIVE_MS = 2000;

/** One key of the tree. `path` is its id and what "Copiar rama" names. */
export interface StateNode {
  path: string;
  key: string;
  value: unknown;
  level: number;
  children: StateNode[] | null;
}

const plural = (n: number, one: Parameters<typeof tdev>[0], many: Parameters<typeof tdev>[0]) =>
  n === 1 ? tdev(one) : tdev(many, { n });

/**
 * What the inspector shows, already sanitized: the store (its preferences apart), the layout
 * and the preferences. Chat content is a count unless `showChats`.
 */
export function stateSnapshot(showChats: boolean): Record<string, unknown> {
  const { prefs, chats, chatAttachments, ...rest } = getState();
  const withTurns: ChatLike[] = chats.map((c) => ({
    ...c,
    turns: [...(handles.get(c.id)?.turns?.() ?? [])],
  }));
  const state = {
    ...rest,
    chats: showChats
      ? withTurns
      : hideChatText(withTurns, {
          turns: (n) => plural(n, 'stTurn1', 'stTurns'),
          queued: (n) => tdev('stQueued', { n }),
          hidden: (n) => tdev('stHiddenText', { n }),
        }),
    chatAttachments: showChats
      ? chatAttachments
      : tdev('stAttachments', { n: chatAttachments.length }),
  };
  return {
    state: sanitize(state),
    layout: sanitize(getLayout()),
    prefs: sanitize(prefs),
  };
}

function build(key: string, value: unknown, path: string, level: number): StateNode {
  let children: StateNode[] | null = null;
  if (Array.isArray(value)) {
    children = value.map((v, i) => build(`[${i}]`, v, `${path}[${i}]`, level + 1));
  } else if (value && typeof value === 'object') {
    children = Object.entries(value).map(([k, v]) =>
      build(
        k,
        v,
        /^[A-Za-z_$][\w$]*$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`,
        level + 1,
      ),
    );
  }
  return { path, key, value, level, children };
}

/** The three roots of the tree, from a snapshot. */
export function buildTree(snap: Record<string, unknown>): StateNode[] {
  return Object.entries(snap).map(([k, v]) => build(k, v, k, 1));
}

const ROOT_LABEL = { state: 'stRootState', layout: 'stRootLayout', prefs: 'stRootPrefs' } as const;

/**
 * The rows to draw: open nodes show their children. With a search, a node shows when its key
 * contains the text or a key below it does, and the way down to every match is opened.
 */
export function visibleRows(
  roots: readonly StateNode[],
  open: ReadonlySet<string>,
  query: string,
): { rows: StateNode[]; matches: number } {
  const q = query.trim().toLowerCase();
  const rows: StateNode[] = [];
  let matches = 0;
  const hit = (n: StateNode) => q !== '' && n.key.toLowerCase().includes(q);
  // Whether a node or one below it matches (memoized per call).
  const below = new Map<StateNode, boolean>();
  const any = (n: StateNode): boolean => {
    let v = below.get(n);
    if (v === undefined) {
      v = hit(n) || (n.children?.some(any) ?? false);
      below.set(n, v);
    }
    return v;
  };
  const walk = (n: StateNode) => {
    if (q && !any(n)) return;
    rows.push(n);
    if (hit(n)) matches++;
    if (!n.children) return;
    const childHit = q !== '' && n.children.some(any);
    if (open.has(n.path) || childHit) for (const c of n.children) walk(c);
  };
  roots.forEach(walk);
  return { rows, matches };
}

/** Whether a row is drawn open (for aria-expanded): opened by hand, or on the way to a match. */
function isOpen(n: StateNode, open: ReadonlySet<string>, rows: readonly StateNode[], i: number) {
  if (!n.children || n.children.length === 0) return undefined;
  return (rows[i + 1]?.level ?? 0) > n.level || open.has(n.path);
}

function summary(n: StateNode): string {
  if (Array.isArray(n.value)) return plural(n.value.length, 'stItem1', 'stItems');
  if (n.children) return plural(n.children.length, 'stKey1', 'stKeys');
  if (typeof n.value === 'string') return `"${n.value}"`;
  return String(n.value);
}

function Key({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase();
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

function allPaths(roots: readonly StateNode[]): Set<string> {
  const out = new Set<string>();
  const walk = (n: StateNode) => {
    if (n.children?.length) {
      out.add(n.path);
      n.children.forEach(walk);
    }
  };
  roots.forEach(walk);
  return out;
}

function clock(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export interface StateInspectorProps {
  /** "Mostrar contenido de chats": kept by the panel, so it lasts while the panel is open. */
  showChats: boolean;
  onShowChats: (on: boolean) => void;
}

/**
 * "Estado" of the developer panel (Rediseño F7.4.2): a read-only tree of the store, the layout
 * and the preferences, always through `sanitize`. Search by key name, open and close, "Copiar
 * rama como JSON" (button or Ctrl+C on a row), refreshed by hand or every 2 s with "En vivo".
 *
 * F7.4.10: each snapshot also goes through the redactor of the main process (`dev.redact`),
 * which knows the keys of the vault; nothing is drawn or copied before that pass comes back.
 */
export function StateInspector({ showChats, onShowChats }: StateInspectorProps) {
  const [snap, setSnap] = useState<{ at: Date; data: Record<string, unknown> } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const taken = useRef(0);
  const [open, setOpen] = useState<Set<string>>(() => new Set(['state', 'layout', 'prefs']));
  const [query, setQuery] = useState('');
  const [live, setLive] = useState(false);
  const [focusPath, setFocusPath] = useState('state');
  const rowEls = useRef(new Map<string, HTMLElement>());
  const wantFocus = useRef<string | null>(null);

  const refresh = useCallback(() => {
    const n = ++taken.current;
    const at = new Date();
    // Inside a promise: a missing or throwing bridge becomes the panel's error, not an
    // unhandled exception (tests whose window.omni has no `dev` failed the whole run on CI).
    Promise.resolve()
      .then(() => api().dev.redact(stateSnapshot(showChats)))
      .then(
        (data) => {
          if (n !== taken.current) return; // a newer snapshot is on its way
          setSnap({ at, data: data as Record<string, unknown> });
          setFailed(null);
        },
        (e: unknown) => {
          if (n === taken.current) setFailed(e instanceof Error ? e.message : String(e));
        },
      );
  }, [showChats]);
  // The first snapshot, and a new one right away when "Mostrar contenido de chats" changes.
  useEffect(() => refresh(), [refresh]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(refresh, LIVE_MS);
    return () => clearInterval(t);
  }, [live, refresh]);

  const roots = useMemo(() => (snap ? buildTree(snap.data) : []), [snap]);
  const { rows, matches } = useMemo(() => visibleRows(roots, open, query), [roots, open, query]);
  // The focused row, or the first one when it went away (a search, a closed parent).
  let focusIndex = rows.findIndex((r) => r.path === focusPath);
  if (focusIndex < 0) focusIndex = 0;
  const focused = rows[focusIndex];

  useEffect(() => {
    const p = wantFocus.current;
    if (!p) return;
    wantFocus.current = null;
    rowEls.current.get(p)?.focus();
  });

  // Tells how many keys match once the typing stops.
  useEffect(() => {
    if (!query.trim()) return;
    const t = setTimeout(
      () =>
        announce(
          matches
            ? plural(matches, 'stMatch1', 'stMatches')
            : tdev('stNoMatch', { q: query.trim() }),
        ),
      400,
    );
    return () => clearTimeout(t);
  }, [query, matches]);

  const toggle = (n: StateNode, on: boolean) => {
    setOpen((s) => {
      const next = new Set(s);
      if (on) next.add(n.path);
      else next.delete(n.path);
      return next;
    });
  };

  const branchJson = (n: StateNode | undefined) => JSON.stringify(n?.value ?? null, null, 2);

  const copyRow = async (n: StateNode) => {
    try {
      await navigator.clipboard.writeText(branchJson(n));
      announce(tdev('stCopied', { path: n.path }));
    } catch {
      announce(tdev('stCopyFailed'), { urgent: true });
    }
  };

  const onRowKey = (e: KeyboardEvent<HTMLElement>, i: number) => {
    const n = rows[i]!;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      void copyRow(n);
      return;
    }
    const tree = rows.map((r, j) => ({ level: r.level, expanded: isOpen(r, open, rows, j) }));
    const handled = treeKeyDown(e, tree, i, {
      focus: (j) => {
        const p = rows[j]!.path;
        wantFocus.current = p;
        setFocusPath(p);
      },
      expand: (on) => toggle(n, on),
    });
    if (handled) return;
    if ((e.key === 'Enter' || e.key === ' ') && n.children?.length) {
      e.preventDefault();
      toggle(n, !isOpen(n, open, rows, i));
    }
  };

  return (
    <div className="dev-state">
      <div className="dev-state-bar" role="group" aria-label={tdev('stToolbar')}>
        <Input
          type="search"
          className="dev-state-search"
          aria-label={tdev('stSearch')}
          placeholder={tdev('stSearchPh')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          size="sm"
          start={<Icon name="refresh" size={14} />}
          onClick={() => {
            refresh();
            announce(tdev('stRefreshed'));
          }}
        >
          {tdev('stRefresh')}
        </Button>
        <Switch label={tdev('stLive')} checked={live} onCheckedChange={setLive} />
        <Switch
          label={tdev('stShowChats')}
          checked={showChats}
          onCheckedChange={onShowChats}
          title={tdev('stChatsHint')}
        />
        <Button size="sm" variant="ghost" onClick={() => setOpen(allPaths(roots))}>
          {tdev('stExpandAll')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(new Set())}>
          {tdev('stCollapseAll')}
        </Button>
        <CopyButton
          className="dev-state-copy"
          label={tdev('stCopy')}
          showLabel
          text={() => branchJson(focused)}
        />
      </div>
      {snap && (
        <p className="dev-state-meta">
          <span>{tdev('stUpdated', { time: clock(snap.at) })}</span>
          {focused && <code className="dev-state-path">{focused.path}</code>}
        </p>
      )}
      {!snap && failed !== null ? (
        <PanelState kind="error" message={tdev('stLoadFailed')} detail={failed} onRetry={refresh} />
      ) : !snap ? (
        <PanelState kind="loading" rows={6} label={tdev('stLoading')} />
      ) : rows.length === 0 ? (
        <PanelState
          kind="empty"
          icon={<Icon name="search" size={28} />}
          title={tdev('stNoMatch', { q: query.trim() })}
          hint={tdev('stNoMatchHint')}
        />
      ) : (
        <div className="dev-tree" role="tree" aria-label={tdev('stTree')}>
          {rows.map((n, i) => {
            const expanded = isOpen(n, open, rows, i);
            const masked = n.value === MASK;
            const rootLabel =
              n.level === 1
                ? tdev(ROOT_LABEL[n.key as keyof typeof ROOT_LABEL] ?? 'stRootState')
                : null;
            return (
              <div
                key={n.path}
                ref={(el) => {
                  if (el) rowEls.current.set(n.path, el);
                  else rowEls.current.delete(n.path);
                }}
                role="treeitem"
                className="dev-tree-row"
                aria-level={n.level}
                aria-expanded={expanded}
                aria-selected={i === focusIndex}
                tabIndex={i === focusIndex ? 0 : -1}
                data-path={n.path}
                style={{
                  paddingInlineStart: `calc(${n.level - 1} * var(--space-4) + var(--space-2))`,
                }}
                onFocus={() => setFocusPath(n.path)}
                onClick={() => {
                  setFocusPath(n.path);
                  if (n.children?.length) toggle(n, !expanded);
                }}
                onKeyDown={(e) => onRowKey(e, i)}
              >
                <span className="dev-tree-twisty" aria-hidden="true">
                  {expanded === undefined ? '' : expanded ? '▾' : '▸'}
                </span>
                <span className="dev-tree-key">
                  {rootLabel ?? <Key text={n.key} query={query} />}
                </span>
                <span className="dev-tree-sep" aria-hidden="true">
                  :
                </span>
                {masked ? (
                  <span className="dev-tree-value is-masked">
                    <Icon name="lock" size={12} />
                    <span aria-hidden="true">{MASK}</span>
                    <span className="ui-sr-only">{tdev('stHidden')}</span>
                  </span>
                ) : n.children ? (
                  <span className="dev-tree-value is-branch">{summary(n)}</span>
                ) : (
                  // A value is code (null, "text", 42), not words of the interface.
                  <code
                    className={`dev-tree-value is-${n.value === null ? 'null' : typeof n.value}`}
                  >
                    {summary(n)}
                  </code>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
