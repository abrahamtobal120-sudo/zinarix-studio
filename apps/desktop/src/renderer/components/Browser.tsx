import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  BrowserHistoryEntryView,
  BrowserHistoryView,
  BrowserStateView,
  BrowserTabsView,
} from '../../shared/api';
import { BROWSER_TAB, api, setState, toast, useStore } from '../store';
import { confirmDialog } from '../confirm';
import { lang, t } from '../i18n';
import { Icon as UiIcon } from './Icon';
import { ProviderLogo } from './ProviderLogo';
import { importCookies, useCookieInfo } from './BrowserSettings';
import { Button, IconButton, Input, PanelState, ProgressBar, Spinner, Tabs } from '../ui';
import type { TabItem } from '../ui';
import './browser.css';

const EMPTY: BrowserStateView = {
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
};

const NO_LIST: BrowserHistoryView = { entries: [], icons: {} };

/** Ids that tie the tabs to the page, and the address bar to its suggestions. */
const PAGE_ID = 'browser-page';
const TAB_ID = 'browser-tab-';
const OMNI_ID = 'browser-omni-input';
const SUGGEST_ID = 'browser-suggest';

/** The browser tab a pointer event landed on, from the id of its role="tab" element. */
function tabOf(target: EventTarget): string | null {
  const id = (target as Element).closest?.('[role="tab"]')?.id ?? '';
  return id.startsWith(TAB_ID) ? id.slice(TAB_ID.length) : null;
}

/** Shown for a few seconds after each agent action, so the user sees who is driving. */
const AI_ACTIVE_MS = 4000;

const QUICK = [
  { label: 'localhost:3000', url: 'http://localhost:3000', hint: 'Next · React · Express' },
  { label: 'localhost:5173', url: 'http://localhost:5173', hint: 'Vite' },
  { label: 'localhost:8080', url: 'http://localhost:8080', hint: t('hintLocalServer') },
  { label: 'GitHub', url: 'https://github.com', hint: 'github.com' },
  { label: 'MDN', url: 'https://developer.mozilla.org', hint: t('hintWebDocs') },
  { label: 'npm', url: 'https://www.npmjs.com', hint: t('hintPackages') },
];

const ICON = {
  back: 'M15 18l-6-6 6-6',
  forward: 'M9 18l6-6-6-6',
  reload: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  stop: 'M6 6l12 12M18 6L6 18',
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  warn: 'M12 3l10 18H2zM12 10v5M12 18v.5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  globe:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
};

function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

function splitUrl(url: string): { secure: boolean; host: string; rest: string } {
  try {
    const u = new URL(url);
    const rest = `${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`;
    return { secure: u.protocol === 'https:', host: u.host, rest };
  } catch {
    return { secure: false, host: url, rest: '' };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/** The site's favicon, or a globe when it is not known. */
function Favicon({ src, size = 14 }: { src?: string; size?: number }) {
  return src ? (
    <img className="browser-favicon" src={src} width={size} height={size} alt="" />
  ) : (
    <Icon d={ICON.globe} size={size} />
  );
}

const DAY = 24 * 60 * 60 * 1000;

function dayLabel(at: number): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (at >= start.getTime()) return t('browserToday');
  if (at >= start.getTime() - DAY) return t('browserYesterday');
  return new Date(at).toLocaleDateString(lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: new Date(at).getFullYear() === start.getFullYear() ? undefined : 'numeric',
  });
}

function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}

type Panel = 'history' | 'bookmarks' | null;

/** The message of an IPC error, without Electron's "Error invoking remote method" prefix. */
function errText(e: unknown): string {
  return e instanceof Error
    ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(e);
}

/** Plain words for the Chromium net error of a page that did not load. */
function loadErrorText(code: number): string {
  if (code === -102) return t('browserErrRefused');
  if (code === -105 || code === -137) return t('browserErrDns');
  if (code === -106) return t('browserErrOffline');
  if (code === -7 || code === -118) return t('browserErrTimeout');
  if (code <= -200 && code > -300) return t('browserErrCert');
  if (code === -324) return t('browserErrEmpty');
  if (code === -312) return t('browserErrUnsafePort');
  return t('browserErrOther');
}

/**
 * History or bookmarks, drawn where the page goes (the page is hidden meanwhile: a native
 * view would cover anything drawn over it). A named region; Esc closes it.
 */
function ListPanel({
  kind,
  onOpen,
  onClose,
  onChanged,
}: {
  kind: 'history' | 'bookmarks';
  onOpen: (url: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [query, setQuery] = useState('');
  const [list, setList] = useState<BrowserHistoryView>(NO_LIST);
  /** Until the first answer comes in, the list is a skeleton (not "no history"). */
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const headId = useId();

  const load = useCallback(async () => {
    try {
      const v =
        kind === 'history'
          ? await api().browser.history(query, 1000)
          : await api().browser.bookmarks();
      if (kind === 'bookmarks' && query.trim()) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        v.entries = v.entries.filter((e) =>
          words.every((w) => `${e.title} ${e.url}`.toLowerCase().includes(w)),
        );
      }
      setList(v);
      setFailed(null);
    } catch (e) {
      setFailed(errText(e));
    }
    setLoaded(true);
  }, [kind, query]);

  useEffect(() => {
    const id = setTimeout(() => void load(), query ? 120 : 0);
    return () => clearTimeout(id);
  }, [load, query]);

  useEffect(() => {
    search.current?.focus();
  }, [kind]);

  /** A change that failed: the toast says why, the list stays as it was. */
  const change = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toast(t('browserPanelActionError', { msg: errText(e) }));
    }
    onChanged();
    void load();
  };

  const remove = (e: BrowserHistoryEntryView) =>
    change(() =>
      kind === 'history'
        ? api().browser.forget(e.url)
        : api().browser.toggleBookmark(e.url, e.title),
    );

  const clearAll = async () => {
    const ok = await confirmDialog(t('browserHistoryClearConfirm'), {
      danger: true,
      okLabel: t('browserHistoryClear'),
    });
    if (ok) await change(() => api().browser.forget(null));
  };

  // Rows grouped by day (history) or a single list (bookmarks).
  const groups: { label: string; rows: BrowserHistoryEntryView[] }[] = [];
  for (const e of list.entries) {
    const label = kind === 'history' ? dayLabel(e.at) : '';
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.rows.push(e);
    else groups.push({ label, rows: [e] });
  }

  const title = kind === 'history' ? t('browserHistory') : t('browserBookmarks');
  const removeLabel = kind === 'history' ? t('browserForget') : t('browserBookmarkRemove');
  return (
    <section
      className="browser-panel"
      aria-labelledby={headId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="browser-panel-head">
        <h3 id={headId}>
          <UiIcon name={kind === 'history' ? 'history' : 'starFilled'} size={16} />
          {title}
        </h3>
        <div className="browser-panel-search">
          <Icon d={ICON.search} size={14} />
          <Input
            ref={search}
            type="search"
            value={query}
            aria-label={t('browserHistorySearch')}
            placeholder={t('browserHistorySearch')}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {kind === 'history' && list.entries.length > 0 && !query && (
          <Button
            variant="ghost"
            className="browser-panel-clear"
            start={<UiIcon name="trash" size={13} />}
            onClick={() => void clearAll()}
          >
            {t('browserHistoryClear')}
          </Button>
        )}
        <IconButton
          aria-label={t('browserClosePanel')}
          shortcut="Esc"
          tooltipSide="bottom"
          icon={<Icon d={ICON.stop} size={14} />}
          onClick={onClose}
        />
      </div>
      <div className="browser-panel-body">
        {!loaded ? (
          <PanelState kind="loading" rows={6} label={t('browserPanelLoading')} />
        ) : failed !== null ? (
          <PanelState
            kind="error"
            message={t('browserPanelError')}
            detail={failed}
            onRetry={() => void load()}
          />
        ) : !list.entries.length ? (
          <PanelState
            kind="empty"
            icon={<UiIcon name={kind === 'history' ? 'history' : 'star'} size={22} />}
            title={
              query
                ? t('browserHistoryNoMatch')
                : kind === 'history'
                  ? t('browserHistoryEmpty')
                  : t('browserBookmarksEmpty')
            }
          />
        ) : (
          groups.map((g, gi) => (
            <section key={`${g.label}-${gi}`} aria-label={g.label || undefined}>
              {g.label && <h4>{g.label}</h4>}
              {g.rows.map((e) => {
                const name = e.title || hostOf(e.url) || e.url;
                return (
                  <div key={e.url} className="browser-row">
                    <Button
                      variant="ghost"
                      className="browser-row-main"
                      title={e.url}
                      onClick={() => onOpen(e.url)}
                    >
                      <span className="browser-row-icon">
                        <Favicon src={list.icons[hostOf(e.url)]} />
                      </span>
                      <span className="browser-row-title">{name}</span>
                      <span className="browser-row-url">
                        {e.url.replace(/^https?:\/\/(www\.)?/, '')}
                      </span>
                      {kind === 'history' && (
                        <span className="browser-row-time">{timeLabel(e.at)}</span>
                      )}
                    </Button>
                    <IconButton
                      size="sm"
                      className="browser-row-x"
                      aria-label={`${removeLabel}: ${name}`}
                      tooltip={removeLabel}
                      icon={
                        kind === 'history' ? (
                          <Icon d={ICON.stop} size={12} />
                        ) : (
                          <UiIcon name="trash" size={13} />
                        )
                      }
                      onClick={() => void remove(e)}
                    />
                  </div>
                );
              })}
            </section>
          ))
        )}
      </div>
    </section>
  );
}

/**
 * A page that did not load, drawn in the tab where the page goes: what happened, where, and
 * the ways out (try again, or the system browser). The toast still says it too.
 */
function LoadError({
  error,
  onRetry,
  onExternal,
}: {
  error: { code: number; reason: string; url: string };
  onRetry: () => void;
  onExternal: () => void;
}) {
  const web = /^https?:\/\//i.test(error.url);
  return (
    <div className="browser-error">
      <PanelState
        kind="error"
        message={
          <>
            <strong>{t('browserErrTitle')}</strong>
            <span className="browser-error-why">{loadErrorText(error.code)}</span>
            <span className="browser-error-url">{t('browserErrAddress', { url: error.url })}</span>
          </>
        }
        detail={`${error.reason} (${error.code})`}
        onRetry={onRetry}
      />
      {web && (
        <Button
          variant="ghost"
          className="browser-error-external"
          start={<Icon d={ICON.external} size={14} />}
          onClick={onExternal}
        >
          {t('browserOpenSystem')}
        </Button>
      )}
    </div>
  );
}

/**
 * The built-in browser tab. The page itself is a native view drawn by the main process over
 * the placeholder below; this component only reports where it goes (and hides it whenever
 * something must be drawn on top, like a dialog, the suggestions or the history).
 */
export function BrowserPane({ visible }: { visible: boolean }) {
  const [st, setSt] = useState<BrowserStateView>(EMPTY);
  const [url, setUrl] = useState('');
  const [editing, setEditing] = useState(false);
  const [aiActive, setAiActive] = useState(false);
  const [tabs, setTabs] = useState<BrowserTabsView>({ tabs: [], active: null });
  const [panel, setPanel] = useState<Panel>(null);
  const [suggest, setSuggest] = useState<BrowserHistoryView>(NO_LIST);
  const [pick, setPick] = useState(-1);
  const [marks, setMarks] = useState<BrowserHistoryView>(NO_LIST);
  /** The start page offers the cookie import only until the user has imported some. */
  const [cookies] = useCookieInfo();
  const host = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Tab shown when the user started typing an address (an AI may switch the view meanwhile). */
  const editTab = useRef<string | null>(null);
  /** What the user typed (the suggestions answer only the latest text). */
  const typed = useRef('');
  const covered = useStore((s) => Boolean(s.modal || s.inputBox));
  const suggesting = editing && suggest.entries.length > 0;
  /** The page did not load: the tab shows why (the native view would hide it). */
  const failed = !st.loading ? st.error : undefined;
  const show = visible && !covered && Boolean(st.url) && !panel && !suggesting && !failed;
  /** The toolbar buttons that open the panels: closing one gives the focus back to its button. */
  const panelBtn = useRef<Record<'history' | 'bookmarks', HTMLButtonElement | null>>({
    history: null,
    bookmarks: null,
  });
  /** The panel that was just closed with Esc or ×: its button gets the focus once drawn. */
  const refocus = useRef<'history' | 'bookmarks' | null>(null);
  const closePanel = () => {
    refocus.current = panel;
    setPanel(null);
  };
  // After the render: with the panel gone the page shows again and the toolbar trades its
  // tooltips for `title`, which draws the buttons anew (the old element is gone).
  useEffect(() => {
    if (panel || !refocus.current) return;
    panelBtn.current[refocus.current]?.focus();
    refocus.current = null;
  }, [panel]);

  const loadMarks = useCallback(() => {
    void api().browser.bookmarks().then(setMarks);
  }, []);

  useEffect(() => {
    void api().browser.state().then(setSt);
    void api().browser.tabs().then(setTabs);
    loadMarks();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api().on((ev) => {
      if (ev.type === 'browser:state') setSt(ev.state);
      if (ev.type === 'browser:tabs') setTabs(ev.view);
      if (ev.type === 'browser:focus') setPanel(null);
      if (ev.type === 'browser:show') {
        setAiActive(true);
        clearTimeout(timer);
        timer = setTimeout(() => setAiActive(false), AI_ACTIVE_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [loadMarks]);

  useEffect(() => {
    if (!editing) setUrl(st.url);
  }, [st.url, editing]);

  // The star in another window (or the bookmarks list) changed: the start page follows.
  useEffect(() => {
    loadMarks();
  }, [st.bookmarked, loadMarks]);

  // The tab shows the page title, like a real browser.
  useEffect(() => {
    const name = st.title || (st.url ? splitUrl(st.url).host : t('browser'));
    setState((s) => ({
      tabs: s.tabs.map((x) =>
        x.path === BROWSER_TAB
          ? { ...x, name: name.length > 28 ? `${name.slice(0, 27)}…` : name }
          : x,
      ),
    }));
  }, [st.title, st.url]);

  useEffect(() => {
    const el = host.current;
    if (!el || !show) {
      void api().browser.setBounds(null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      void api().browser.setBounds({
        x: Math.max(0, r.left),
        y: Math.max(0, r.top),
        width: Math.max(0, r.width),
        height: Math.max(0, r.height),
      });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      void api().browser.setBounds(null);
    };
  }, [show]);

  const open = async (target: string, tab: string | null = tabs.active) => {
    if (!target.trim()) return;
    setEditing(false);
    setPanel(null);
    setSuggest(NO_LIST);
    input.current?.blur();
    try {
      setSt(await api().browser.navigate(target, tab));
    } catch (e) {
      setSt((s) => ({ ...s, loading: false }));
      toast(errText(e));
    }
  };

  const onType = (value: string) => {
    setUrl(value);
    setPick(-1);
    typed.current = value;
    if (!value.trim()) {
      setSuggest(NO_LIST);
      return;
    }
    void api()
      .browser.suggest(value)
      .then((v) => {
        if (typed.current === value) setSuggest(v);
      });
  };

  const toggleMark = async () => {
    if (!st.url) return;
    await api().browser.toggleBookmark(st.url, st.title);
    loadMarks();
  };

  const parts = splitUrl(st.url);
  const site = st.url ? parts.host : '';
  // The page is a native view drawn over everything under the bar: a tooltip that opens
  // downwards would hide behind it. While the page is on screen the bar uses `title` (the
  // system draws that over the page); otherwise the tooltips open downwards.
  const tip = (name: string) =>
    show ? { tooltip: false as const, title: name } : { tooltipSide: 'bottom' as const };
  // Tabs: one per AI conversation that used the browser (two agents never share a page),
  // plus the user's own. Always shown, so the user can open more tabs with "+".
  const tabItems: TabItem[] = tabs.tabs.map((x) => {
    const title = x.title || (x.url ? splitUrl(x.url).host : t('browserNewTab'));
    const who = x.ai ? x.label : t('browserYou');
    return {
      value: x.id,
      id: `${TAB_ID}${x.id}`,
      label: title,
      icon: x.loading ? (
        <Spinner size="sm" />
      ) : x.ai ? (
        <ProviderLogo id={x.label.replace(/^🤝\s*/, '').split('/')[0]!} size={12} />
      ) : (
        <Favicon src={x.icon} size={12} />
      ),
      badge: x.ai ? who.split('/').pop() : undefined,
      status: x.loading ? t('browserTabLoading') : undefined,
      title: `${title}\n${who}${x.url ? `\n${x.url}` : ''}`,
      controls: PAGE_ID,
      closable: true,
    };
  });
  const activeTab = tabs.active ?? tabs.tabs[0]?.id ?? '';
  return (
    <div className="browser-pane" style={{ display: visible ? 'flex' : 'none' }}>
      {/* eslint-disable-next-line no-restricted-syntax -- the tabs are ui/Tabs with their own keys; this only routes clicks */}
      <div
        className="browser-tabs"
        // Middle click closes a tab; a click on a tab (even the one in front) closes the
        // history or bookmarks, so the page shows again.
        onMouseDown={(e) => {
          const id = e.button === 1 ? tabOf(e.target) : null;
          if (id === null) return;
          e.preventDefault();
          void api().browser.closeTab(id);
        }}
        onClick={(e) => {
          if (tabOf(e.target) !== null) setPanel(null);
        }}
      >
        <Tabs
          label={t('browserTabs')}
          items={tabItems}
          value={activeTab}
          onValueChange={(id) => {
            setPanel(null);
            void api().browser.selectTab(id);
          }}
          onClose={(id) => void api().browser.closeTab(id)}
          overflow="menu"
          closeLabel={t('browserCloseTab')}
          moreLabel={t('browserMoreTabs')}
        />
        <IconButton
          size="sm"
          className="browser-tab-new"
          aria-label={t('browserNewTab')}
          tooltipSide="bottom"
          icon={<UiIcon name="plus" size={14} />}
          onClick={() => {
            setPanel(null);
            void api().browser.newTab();
          }}
        />
      </div>
      <div className="browser-bar">
        <div className="browser-nav">
          <IconButton
            aria-label={t('navBack')}
            {...tip(t('navBack'))}
            disabled={!st.canGoBack}
            icon={<Icon d={ICON.back} />}
            onClick={() => void api().browser.back(tabs.active)}
          />
          <IconButton
            aria-label={t('navForward')}
            {...tip(t('navForward'))}
            disabled={!st.canGoForward}
            icon={<Icon d={ICON.forward} />}
            onClick={() => void api().browser.forward(tabs.active)}
          />
          {st.loading ? (
            <IconButton
              aria-label={t('navStop')}
              {...tip(t('navStop'))}
              icon={<Icon d={ICON.stop} />}
              onClick={() => void api().browser.stop(tabs.active)}
            />
          ) : (
            <IconButton
              aria-label={t('navReload')}
              {...tip(t('navReload'))}
              disabled={!st.url}
              icon={<Icon d={ICON.reload} />}
              onClick={() => void api().browser.reload(tabs.active)}
            />
          )}
          <IconButton
            aria-label={t('navHome')}
            {...tip(t('navHome'))}
            icon={<Icon d={ICON.home} />}
            onClick={() => {
              setPanel(null);
              void api().browser.home(tabs.active);
            }}
          />
        </div>
        <div className="browser-omni-wrap">
          <div className={`browser-omni ${editing ? 'editing' : ''} ${suggesting ? 'open' : ''}`}>
            <span className={`browser-sec ${st.url && !parts.secure ? 'insecure' : ''}`}>
              <Icon
                d={!st.url || editing ? ICON.search : parts.secure ? ICON.lock : ICON.warn}
                size={14}
              />
            </span>
            {!editing && st.url ? (
              // A label: a click on the address goes to the input, with no handler of its own.
              <label className="browser-url-view" htmlFor={OMNI_ID} title={st.url}>
                <b>{parts.host}</b>
                <span>{parts.rest}</span>
              </label>
            ) : null}
            <Input
              ref={input}
              id={OMNI_ID}
              className="browser-omni-input"
              value={url}
              placeholder={t('browserUrl')}
              aria-label={t('browserUrl')}
              spellCheck={false}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggesting}
              aria-controls={suggesting ? SUGGEST_ID : undefined}
              aria-activedescendant={suggesting && pick >= 0 ? `${SUGGEST_ID}-${pick}` : undefined}
              data-hidden={!editing && st.url ? '' : undefined}
              onFocus={(e) => {
                editTab.current = tabs.active;
                setEditing(true);
                const el = e.currentTarget;
                setTimeout(() => el.select(), 0);
              }}
              onBlur={() => {
                setEditing(false);
                setSuggest(NO_LIST);
                setPick(-1);
              }}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => {
                const n = suggest.entries.length;
                if (e.key === 'ArrowDown' && n) {
                  e.preventDefault();
                  setPick((p) => (p + 1) % n);
                } else if (e.key === 'ArrowUp' && n) {
                  e.preventDefault();
                  setPick((p) => (p <= 0 ? n - 1 : p - 1));
                } else if (e.key === 'Enter') {
                  const chosen = pick >= 0 ? suggest.entries[pick]?.url : undefined;
                  void open(chosen ?? url, editTab.current ?? tabs.active);
                } else if (e.key === 'Escape') {
                  if (suggesting) setSuggest(NO_LIST);
                  else {
                    setUrl(st.url);
                    e.currentTarget.blur();
                  }
                }
              }}
            />
            {aiActive && (
              <span className="browser-ai-pill">
                <span className="dot" /> {t('browserAiDriving')}
              </span>
            )}
            {st.url && !editing && (
              <IconButton
                size="sm"
                className="browser-star"
                aria-label={st.bookmarked ? t('browserBookmarkRemove') : t('browserBookmarkAdd')}
                {...tip(st.bookmarked ? t('browserBookmarkRemove') : t('browserBookmarkAdd'))}
                pressed={Boolean(st.bookmarked)}
                icon={<UiIcon name={st.bookmarked ? 'starFilled' : 'star'} size={15} />}
                onClick={() => void toggleMark()}
              />
            )}
          </div>
          {suggesting && (
            <ul
              className="browser-suggest"
              role="listbox"
              id={SUGGEST_ID}
              aria-label={t('browserUrl')}
            >
              {suggest.entries.map((e, i) => (
                <li
                  key={e.url}
                  id={`${SUGGEST_ID}-${i}`}
                  role="option"
                  aria-selected={i === pick}
                  className={i === pick ? 'on' : ''}
                  // Before the input loses focus (a blur would close the list first).
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    void open(e.url, editTab.current ?? tabs.active);
                  }}
                  onMouseEnter={() => setPick(i)}
                >
                  <span className="browser-row-icon">
                    <Favicon src={suggest.icons[hostOf(e.url)]} />
                  </span>
                  <span className="browser-row-title">{e.title || hostOf(e.url)}</span>
                  <span className="browser-row-url">
                    {e.url.replace(/^https?:\/\/(www\.)?/, '')}
                  </span>
                  {e.bookmark && (
                    <span className="browser-suggest-star">
                      <UiIcon name="starFilled" size={12} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="browser-actions">
          <IconButton
            aria-label={t('browserBookmarks')}
            {...tip(t('browserBookmarks'))}
            ref={(el) => {
              panelBtn.current.bookmarks = el;
            }}
            pressed={panel === 'bookmarks'}
            icon={<UiIcon name="star" size={16} />}
            onClick={() => setPanel((p) => (p === 'bookmarks' ? null : 'bookmarks'))}
          />
          <IconButton
            aria-label={t('browserHistory')}
            {...tip(t('browserHistory'))}
            ref={(el) => {
              panelBtn.current.history = el;
            }}
            pressed={panel === 'history'}
            icon={<UiIcon name="history" size={16} />}
            onClick={() => setPanel((p) => (p === 'history' ? null : 'history'))}
          />
          <IconButton
            aria-label={t('browserExternal')}
            {...tip(t('browserExternal'))}
            disabled={!/^https:/.test(st.url)}
            icon={<Icon d={ICON.external} />}
            onClick={() => void api().app.openExternal(st.url)}
          />
        </div>
      </div>
      {/* Always there (empty while idle), so the page below does not jump when it starts. */}
      <div className="browser-progress">
        {st.loading && <ProgressBar size="sm" label={t('browserLoadingPage')} />}
      </div>
      {st.notice === 'googleSignIn' && (
        <div className="browser-notice" role="status">
          {t('browserGoogleSignIn')}
        </div>
      )}
      <div
        className={`browser-frame ${aiActive ? 'ai' : ''}`}
        id={PAGE_ID}
        role="tabpanel"
        aria-labelledby={activeTab ? `${TAB_ID}${activeTab}` : undefined}
      >
        <div className="browser-host" ref={host}>
          {panel && (
            <ListPanel
              kind={panel}
              onOpen={(u) => void open(u)}
              onClose={closePanel}
              onChanged={() => {
                loadMarks();
                void api().browser.state().then(setSt);
              }}
            />
          )}
          {!panel && failed && !suggesting && (
            <LoadError
              error={failed}
              onRetry={() => void open(failed.url)}
              onExternal={() => void api().browser.openExternal(tabs.active)}
            />
          )}
          {!panel && !failed && st.url && suggesting && (
            <div className="browser-paused" aria-hidden="true">
              <Favicon src={st.icon} size={28} />
              <span>{site}</span>
            </div>
          )}
          {!panel && !st.url && (
            <div className="browser-start">
              <form
                className="browser-start-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = new FormData(e.currentTarget).get('q');
                  if (typeof q === 'string') void open(q);
                }}
              >
                <Icon d={ICON.search} size={18} />
                <Input
                  name="q"
                  type="search"
                  aria-label={t('browserUrl')}
                  placeholder={t('browserUrl')}
                  spellCheck={false}
                />
              </form>
              {marks.entries.length > 0 && (
                <div className="browser-quick browser-marks">
                  {marks.entries.slice(0, 8).map((m) => (
                    <Button
                      key={m.url}
                      variant="ghost"
                      className="browser-tile"
                      title={m.url}
                      onClick={() => void open(m.url)}
                    >
                      <span className="browser-tile-icon">
                        <Favicon src={marks.icons[hostOf(m.url)]} size={18} />
                      </span>
                      <span className="browser-tile-label">{m.title || hostOf(m.url)}</span>
                      <span className="browser-tile-hint">{hostOf(m.url)}</span>
                    </Button>
                  ))}
                </div>
              )}
              <div className="browser-quick">
                {QUICK.map((q) => (
                  <Button
                    key={q.url}
                    variant="ghost"
                    className="browser-tile"
                    onClick={() => void open(q.url)}
                  >
                    <span className="browser-tile-icon">
                      <Icon d={q.url.includes('localhost') ? ICON.home : ICON.globe} size={18} />
                    </span>
                    <span className="browser-tile-label">{q.label}</span>
                    <span className="browser-tile-hint">{q.hint}</span>
                  </Button>
                ))}
              </div>
              {cookies && cookies.importedAt === null && (
                <div className="browser-cookies-card">
                  <span>
                    <UiIcon name="key" size={14} /> {t('browserCookiesCard')}
                  </span>
                  <Button variant="secondary" onClick={() => void importCookies()}>
                    {t('browserCookiesImport')}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setState({ modal: { kind: 'settings', section: 'browser' } })}
                  >
                    {t('browserCookiesMore')}
                  </Button>
                </div>
              )}
              <p className="browser-safety">
                <UiIcon name="lock" size={13} /> {t('browserEmptyHint')}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
