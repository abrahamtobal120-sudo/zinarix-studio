import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { isDark, THEME_EVENT } from '../themes';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { ChatContext } from '../../shared/api';
import { t } from '../i18n';
import { api, attachToChat, getState, setState, toast, toggleMaximized, useStore } from '../store';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from './Icon';
import { DebugConsole, ProblemsView, useProblemCounts } from './Problems';
import { td } from '../i18nDebug';
import { useDebug } from '../debug';
import { tl } from '../layout/i18nLayout';
import { Tabs } from '../ui';
import type { TabItem } from '../ui';

/** Id of the view area under the bottom panel's header (the tabs point at it). */
export const PANEL_VIEW_BODY = 'bottom-panel-view';

/** Switcher of the bottom panel: terminal, problems, debug console. Arrow keys move between them. */
function PanelViews() {
  const view = useStore((s) => s.panelView);
  const { errors, warnings } = useProblemCounts();
  const debugOn = useDebug((v) => v.state !== 'idle' || v.console.length > 0);
  const count = errors + warnings;
  const items: TabItem[] = [
    { value: 'terminal', label: t('terminal') },
    {
      value: 'problems',
      label: td('probTitle'),
      badge: count ? (count > 99 ? '99+' : count) : undefined,
    },
  ];
  if (debugOn || view === 'debug') items.push({ value: 'debug', label: td('dbgConsole') });
  return (
    <Tabs
      className="panel-views"
      items={items}
      value={view}
      onValueChange={(v) => setState({ panelView: v as 'terminal' | 'problems' | 'debug' })}
      label={tl('lyPanelViews')}
      panelId={PANEL_VIEW_BODY}
    />
  );
}

interface Term {
  id: number;
  xterm: XTerm;
  fit: FitAddon;
  el: HTMLDivElement;
  /** Shell shown on the tab ("PowerShell 7", "Git Bash", "admin"…). */
  name: string;
}

const terms = new Map<number, Term>();
let unsubscribe: (() => void) | undefined;
/** Exit handler of the mounted panel (null while the panel is hidden). */
let exitHandler: ((id: number) => void) | null = null;
/** First session being created, so a StrictMode re-run of the mount effect does not open a second one. */
let firstCreate: Promise<number | null> | null = null;
/** Session shown in the panel (module level so the chat and commands can reach it). */
let activeId: number | null = null;

/** Most recent lines sent to the chat when attaching a whole session. */
const MAX_LINES = 400;
const MAX_CHARS = 40_000;

/** Number shown on the tab ("1: shell") for a session. */
function terminalNumber(id: number): number {
  return [...terms.keys()].indexOf(id) + 1;
}

export interface TerminalSession {
  id: number;
  n: number;
  hasSelection: boolean;
}

/** Open terminal sessions, in tab order. */
export function listTerminals(): TerminalSession[] {
  return [...terms.values()].map((term, i) => ({
    id: term.id,
    n: i + 1,
    hasSelection: term.xterm.getSelection().trim().length > 0,
  }));
}

/** Fase 8 (@terminal): the session shown in the panel, or the last one opened. */
export function activeTerminalId(): number | null {
  if (activeId !== null && terms.has(activeId)) return activeId;
  return [...terms.keys()].at(-1) ?? null;
}

/** Fase 8: the id of session number n (as shown on its tab, 1-based). */
export function terminalIdByNumber(n: number): number | null {
  return [...terms.keys()][n - 1] ?? null;
}

/** True when the keyboard focus is inside the terminal panel. */
export function terminalFocused(): boolean {
  return Boolean(document.activeElement?.closest('.terminal-host'));
}

/** Plain text of a session (wrapped rows joined, trailing blank rows dropped, tail only). */
function sessionText(term: Term): string {
  const buf = term.xterm.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  const text = lines.slice(-MAX_LINES).join('\n');
  return text.length > MAX_CHARS ? text.slice(-MAX_CHARS) : text;
}

/**
 * Chat context for a session: its selected text, or the whole session when nothing is
 * selected ('auto'). Returns null when there is nothing to send.
 */
export function terminalContext(
  id: number,
  mode: 'auto' | 'session' | 'selection' = 'auto',
): ChatContext | null {
  const term = terms.get(id);
  if (!term) return null;
  const n = terminalNumber(id);
  const selected = term.xterm.getSelection();
  if (mode !== 'session' && selected.trim())
    return { source: `terminal:${n}:selection`, content: selected.slice(-MAX_CHARS) };
  if (mode === 'selection') return null;
  const content = sessionText(term);
  return content.trim() ? { source: `terminal:${n}`, content } : null;
}

/** Attaches a terminal session (or its selection) to the next chat message. */
export function sendTerminalToChat(
  id: number | null = activeId,
  mode: 'auto' | 'session' | 'selection' = 'auto',
): boolean {
  if (id === null || !terms.has(id)) {
    toast(t('termNone'));
    return false;
  }
  const ctx = terminalContext(id, mode);
  if (!ctx) {
    toast(t('termEmpty'));
    return false;
  }
  attachToChat(ctx);
  const n = terminalNumber(id);
  toast(ctx.source.endsWith(':selection') ? t('termSelAttached', { n }) : t('termAttached', { n }));
  return true;
}

/** Frees a session's xterm and DOM node. */
function disposeTerm(id: number): void {
  const term = terms.get(id);
  term?.xterm.dispose();
  term?.el.remove();
  terms.delete(id);
}

function ensureListener(): void {
  if (unsubscribe) return;
  unsubscribe = api().on((ev) => {
    if (ev.type === 'term:data') terms.get(ev.id)?.xterm.write(ev.data);
    if (ev.type === 'term:exit') {
      if (exitHandler) exitHandler(ev.id);
      else disposeTerm(ev.id);
    }
  });
}

/**
 * ANSI palettes. xterm's built-in one is made for black backgrounds: on a light theme its yellow
 * and white are invisible and on our dark grays its blue is hard to read.
 */
const ANSI_DARK = {
  black: '#3b3d45',
  red: '#f47174',
  green: '#7fd48a',
  yellow: '#e8c36a',
  blue: '#6cb6ff',
  magenta: '#d197f5',
  cyan: '#5fd4dd',
  white: '#d6d6dc',
  brightBlack: '#8a8c96',
  brightRed: '#ff9496',
  brightGreen: '#a2e8aa',
  brightYellow: '#f5d98e',
  brightBlue: '#96caff',
  brightMagenta: '#e2b8ff',
  brightCyan: '#8ee6ec',
  brightWhite: '#ffffff',
};
const ANSI_LIGHT = {
  black: '#2b2b31',
  red: '#c4262e',
  green: '#1d7a33',
  yellow: '#8a6100',
  blue: '#1a5fc8',
  magenta: '#9133b8',
  cyan: '#0e7686',
  white: '#6b6d76',
  brightBlack: '#5c5e66',
  brightRed: '#d9363e',
  brightGreen: '#25883d',
  brightYellow: '#9c6e00',
  brightBlue: '#2a6fd8',
  brightMagenta: '#a043c8',
  brightCyan: '#13808f',
  brightWhite: '#2b2b31',
};

/** xterm colors taken from the app theme, so the terminal blends with the rest of the window. */
function xtermTheme(dark: boolean) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ...(dark ? ANSI_DARK : ANSI_LIGHT),
    background: v('--bg', dark ? '#1e1e1e' : '#ffffff'),
    foreground: v('--fg', dark ? '#d6d6dc' : '#2b2b31'),
    cursor: v('--fg-strong', dark ? '#ffffff' : '#000000'),
    cursorAccent: v('--bg', dark ? '#1e1e1e' : '#ffffff'),
    // The theme's --sel is too faint for terminal text: use a clearly visible blue instead.
    selectionBackground: dark ? '#3a5f9a' : '#b4d3ff',
    selectionInactiveBackground: dark ? '#2f4366' : '#d6e6ff',
    selectionForeground: dark ? '#ffffff' : '#000000',
    scrollbarSliderBackground: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.2)',
    scrollbarSliderHoverBackground: dark ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.32)',
    scrollbarSliderActiveBackground: dark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.42)',
  };
}

/** Sends text to the active terminal (used by "Run in terminal" in chat). */
export let runInTerminal: (text: string) => Promise<void> = async () => {};
/**
 * Run panel: a terminal session of its own for a run (the panel's first session while it is
 * still opening), with the shell it runs ("PowerShell 7", "Git Bash"…). null = panel not mounted.
 */
export let openRunTerminal: (() => Promise<{ id: number; shell: string } | null>) | null = null;
/** Run panel: shows a session in the panel (its tab becomes the active one). */
export let showTerminal: (id: number) => void = () => {};

export function TerminalPanel() {
  const theme = useStore((s) => s.settings.theme);
  const maximized = useStore((s) => s.maximized === 'panel');
  const view = useStore((s) => s.panelView);
  const host = useRef<HTMLDivElement>(null);
  const [ids, setIds] = useState<number[]>([]);
  const isWindows = navigator.userAgent.includes('Windows');
  const [active, setActive] = useState<number | null>(null);
  /** Shells installed on this machine (PowerShell, cmd, Git Bash, WSL…). */
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    void api()
      .terminal.profiles()
      .then(setProfiles, () => {});
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const create = useCallback(async (admin = false, profile?: string): Promise<number | null> => {
    const el = document.createElement('div');
    el.className = 'xterm-host';
    const xterm = new XTerm({
      fontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Fira Code', Menlo, Consolas, monospace",
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      cursorStyle: 'bar',
      allowProposedApi: false,
      theme: xtermTheme(isDark(getState().settings.theme)),
      // Programs that print dim gray or yellow on our background stay readable.
      minimumContrastRatio: 4.5,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    host.current?.appendChild(el);
    xterm.open(el);
    fit.fit();
    let created: { id: number; name: string } | null;
    try {
      created = await api().terminal.create(
        Math.max(xterm.cols, 2),
        Math.max(xterm.rows, 1),
        admin,
        profile,
      );
    } catch (e) {
      xterm.dispose();
      el.remove();
      toast(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e),
      );
      if (!terms.size) setState({ panelOpen: false });
      return null;
    }
    if (created === null) {
      // Windows without gsudo: an elevated PowerShell window opened instead.
      xterm.dispose();
      el.remove();
      toast(t('termAdminWindow'));
      return null;
    }
    const { id, name } = created;
    xterm.onData((d) => void api().terminal.write(id, d));
    xterm.onResize(({ cols, rows }) => void api().terminal.resize(id, cols, rows));
    terms.set(id, { id, xterm, fit, el, name });
    setIds((x) => [...x, id]);
    setActive(id);
    return id;
  }, []);

  const kill = useCallback((id: number) => {
    void api().terminal.kill(id);
    disposeTerm(id);
    setIds((x) => {
      const rest = x.filter((i) => i !== id);
      setActive((a) => (a === id ? (rest.at(-1) ?? null) : a));
      if (!rest.length) setState({ panelOpen: false });
      return rest;
    });
  }, []);

  useEffect(() => {
    ensureListener();
    exitHandler = kill;
    if (!terms.size && !firstCreate) {
      firstCreate = create().finally(() => {
        firstCreate = null;
      });
    } else {
      for (const term of terms.values()) host.current?.appendChild(term.el);
      setIds([...terms.keys()]);
      setActive([...terms.keys()].at(-1) ?? null);
    }
    runInTerminal = async (text: string) => {
      const id = activeId ?? [...terms.keys()].at(-1) ?? (await (firstCreate ?? create()));
      if (id === null) return;
      await api().terminal.write(id, text.replace(/\n$/, '') + '\r');
    };
    openRunTerminal = async () => {
      const id = await (firstCreate ?? create());
      return id === null ? null : { id, shell: terms.get(id)?.name ?? '' };
    };
    showTerminal = (id: number) => {
      if (terms.has(id)) setActive(id);
    };
    return () => {
      if (exitHandler === kill) exitHandler = null;
      runInTerminal = async () => {};
      openRunTerminal = null;
      showTerminal = () => {};
    };
  }, [create, kill]);

  // B6: a theme of an extension changes the colors without changing settings.theme.
  useEffect(() => {
    const onTheme = () => {
      for (const term of terms.values())
        term.xterm.options.theme = xtermTheme(isDark(getState().settings.theme));
    };
    window.addEventListener(THEME_EVENT, onTheme);
    return () => window.removeEventListener(THEME_EVENT, onTheme);
  }, []);

  useEffect(() => {
    activeId = active;
    for (const term of terms.values())
      term.el.style.display = term.id === active ? 'block' : 'none';
    // Next frame: the app theme's CSS variables are set by a parent effect that runs after this one.
    requestAnimationFrame(() => {
      for (const term of terms.values()) term.xterm.options.theme = xtermTheme(isDark(theme));
    });
    const term = active ? terms.get(active) : undefined;
    if (term) {
      requestAnimationFrame(() => {
        term.fit.fit();
        term.xterm.focus();
      });
    }
  }, [active, theme]);

  // Coming back from Problems / Debug: the host was hidden (0×0), so measure the grid again.
  useEffect(() => {
    if (view !== 'terminal') return;
    const term = active ? terms.get(active) : undefined;
    if (term) requestAnimationFrame(() => term.el.offsetParent && term.fit.fit());
  }, [view, active, maximized]);

  useEffect(() => {
    if (!host.current) return;
    const ro = new ResizeObserver(() => {
      const term = active ? terms.get(active) : undefined;
      if (term && term.el.offsetParent) term.fit.fit();
    });
    ro.observe(host.current);
    return () => ro.disconnect();
  }, [active]);

  const openMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    void api()
      .terminal.profiles()
      .then(setProfiles, () => toast(t('termProfilesError')));
    const r = e.currentTarget.getBoundingClientRect();
    setMenu((m) => (m ? null : { x: r.right, y: r.top }));
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <PanelViews />
        {view === 'terminal' ? (
          <>
            <div
              className="term-tabs"
              role="tablist"
              onDoubleClick={(e) => e.target === e.currentTarget && void create()}
            >
              {ids.map((id, i) => {
                const name = terms.get(id)?.name ?? 'shell';
                const admin = /admin/i.test(name);
                return (
                  <span
                    key={id}
                    role="tab"
                    aria-selected={id === active}
                    className={`term-tab ${id === active ? 'active' : ''} ${admin ? 'admin' : ''}`}
                    title={`${i + 1}: ${name}`}
                    onClick={() => setActive(id)}
                    onAuxClick={(e) => e.button === 1 && kill(id)}
                  >
                    <Icon name={admin ? 'shield' : 'terminal'} size={12} />
                    <span className="term-tab-name">
                      <span className="term-tab-n">{i + 1}</span> {name}
                    </span>
                    <button
                      className="term-tab-close"
                      aria-label={t('termKill')}
                      title={t('termKill')}
                      onClick={(e) => (e.stopPropagation(), kill(id))}
                    >
                      <Icon name="x" size={11} />
                    </button>
                  </span>
                );
              })}
            </div>
            <span className="sidebar-actions">
              <button
                className="term-to-chat"
                title={t('termToChatTitle')}
                disabled={active === null}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => sendTerminalToChat(active)}
              >
                <Icon name="agent" size={13} /> {t('termToChat')}
              </button>
              <span className="term-split">
                <button
                  title={t('termNew')}
                  aria-label={t('termNew')}
                  onClick={() => void create()}
                >
                  <Icon name="plus" size={15} />
                </button>
                <button
                  className={maximized ? 'on' : ''}
                  title={maximized ? t('restoreSize') : t('maximize')}
                  aria-label={maximized ? t('restoreSize') : t('maximize')}
                  onClick={() => toggleMaximized('panel')}
                >
                  <Icon name={maximized ? 'minimize' : 'maximize'} size={14} />
                </button>
                <button
                  className={`term-profile-picker ${menu ? 'on' : ''}`}
                  title={t('termPickShell')}
                  aria-label={t('termPickShell')}
                  aria-expanded={Boolean(menu)}
                  onClick={openMenu}
                >
                  {t('termProfiles')}
                  <Icon name="chevronDown" size={11} />
                </button>
              </span>
              <button
                className="term-admin"
                title={isWindows ? t('termAdminWin') : t('termAdmin')}
                aria-label={isWindows ? t('termAdminWin') : t('termAdmin')}
                onClick={() => void create(true)}
              >
                <Icon name="shield" size={14} />
              </button>
              <span className="term-sep" />
              <button
                title={t('termHide')}
                aria-label={t('termHide')}
                onClick={() => setState({ panelOpen: false })}
              >
                <Icon name="x" size={14} />
              </button>
            </span>
          </>
        ) : (
          <span className="sidebar-actions panel-other-actions">
            <button
              className={maximized ? 'on' : ''}
              title={maximized ? t('restoreSize') : t('maximize')}
              aria-label={maximized ? t('restoreSize') : t('maximize')}
              onClick={() => toggleMaximized('panel')}
            >
              <Icon name={maximized ? 'minimize' : 'maximize'} size={14} />
            </button>
            <button
              title={t('termHide')}
              aria-label={t('termHide')}
              onClick={() => setState({ panelOpen: false })}
            >
              <Icon name="x" size={14} />
            </button>
          </span>
        )}
      </div>
      <div
        className="panel-view-body"
        id={PANEL_VIEW_BODY}
        role="tabpanel"
        aria-label={
          view === 'terminal'
            ? t('terminal')
            : view === 'problems'
              ? td('probTitle')
              : td('dbgConsole')
        }
      >
        <div
          className="terminal-host"
          ref={host}
          style={view === 'terminal' ? undefined : { display: 'none' }}
        />
        {/* One barrier per view of the bottom panel (the terminal itself is drawn by xterm). */}
        {view === 'problems' && (
          <ErrorBoundary scope="panel:problems">
            <ProblemsView />
          </ErrorBoundary>
        )}
        {view === 'debug' && (
          <ErrorBoundary scope="panel:debug">
            <DebugConsole />
          </ErrorBoundary>
        )}
      </div>
      {menu && (
        <div
          className="context-menu term-shell-menu"
          role="menu"
          style={{ right: window.innerWidth - menu.x, bottom: window.innerHeight - menu.y + 4 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="term-menu-head">{t('termOpenNew')}</div>
          {profiles.map((p, i) => (
            <button
              key={p.id}
              role="menuitem"
              onClick={() => (setMenu(null), void create(false, p.id))}
            >
              <Icon name="terminal" size={13} />
              <span>{p.name}</span>
              {i === 0 && <span className="term-menu-hint">{t('termDefault')}</span>}
            </button>
          ))}
          {isWindows && (
            <>
              <hr />
              <div className="term-menu-head">{t('termAdminHead')}</div>
              {profiles.map((p) => (
                <button
                  key={`admin-${p.id}`}
                  role="menuitem"
                  className="admin"
                  onClick={() => (setMenu(null), void create(true, p.id))}
                >
                  <Icon name="shield" size={13} />
                  <span>{p.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
