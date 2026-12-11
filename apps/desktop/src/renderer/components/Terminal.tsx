import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import type { ITheme } from '@xterm/xterm';
import { THEME_EVENT } from '../themes';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { ChatContext } from '../../shared/api';
import { t } from '../i18n';
import { api, attachToChat, getState, setState, toast, toggleMaximized, useStore } from '../store';
import { scaledFontSize } from '../a11yPrefs';
import { monoFontReady } from '../fonts';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from './Icon';
import { DebugConsole, ProblemsView, useProblemCounts } from './Problems';
import { td } from '../i18nDebug';
import { useDebug } from '../debug';
import { tl } from '../layout/i18nLayout';
import { Button, IconButton, Menu, Spinner, Tabs, Tooltip } from '../ui';
import type { ButtonProps, MenuItem, TabItem } from '../ui';

/** Rediseño F6.3.1: the terminal's 13 px times the text size of Accessibility. */
export function termFontSize(prefs: { fontScale: number }): number {
  return scaledFontSize(13, prefs);
}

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
  /** How it was opened, so "Restart" opens the same shell again. */
  admin: boolean;
  profile?: string;
  /** Set when the shell ended: the tab stays, with this code, until it is closed or restarted. */
  exitCode?: number;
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

/** True for a session whose shell still runs (text sent to an ended one goes nowhere). */
function isLive(id: number | null): id is number {
  return id !== null && terms.has(id) && terms.get(id)!.exitCode === undefined;
}

function ensureListener(): void {
  if (unsubscribe) return;
  unsubscribe = api().on((ev) => {
    if (ev.type === 'term:data') terms.get(ev.id)?.xterm.write(ev.data);
    if (ev.type === 'term:exit') {
      const term = terms.get(ev.id);
      // Closed from here: already gone.
      if (!term) return;
      // M-22 step 4: the tab stays and says how it ended, with "Restart" and "Close".
      term.exitCode = ev.code;
      term.xterm.options.disableStdin = true;
      exitHandler?.(ev.id);
    }
  });
}

/** xterm's 16 ANSI colors, each read from a --term-* token of ui/tokens.css (M-09). */
const ANSI_KEYS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const;

/** "brightBlack" → "--term-bright-black". */
export const termToken = (key: string): string =>
  `--term-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/**
 * xterm colors from the app theme (ui/tokens.css), so the terminal follows a theme change without
 * being reopened. A token that is missing leaves xterm's own color.
 */
export function xtermTheme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  const put = (key: string, token: string) => {
    const v = css.getPropertyValue(token).trim();
    if (v) out[key] = v;
  };
  for (const k of ANSI_KEYS) put(k, termToken(k));
  put('background', '--bg');
  put('foreground', '--fg');
  put('cursor', '--fg-strong');
  put('cursorAccent', '--bg');
  put('selectionBackground', '--term-selection');
  put('selectionInactiveBackground', '--term-selection-inactive');
  put('selectionForeground', '--term-selection-fg');
  put('scrollbarSliderBackground', '--term-scrollbar');
  put('scrollbarSliderHoverBackground', '--term-scrollbar-hover');
  put('scrollbarSliderActiveBackground', '--term-scrollbar-active');
  return out as ITheme;
}

/** The contrast xterm keeps for program colors: --term-min-contrast (7 in the high contrast themes). */
export function xtermMinContrast(): number {
  const v = Number(
    getComputedStyle(document.documentElement).getPropertyValue('--term-min-contrast').trim(),
  );
  return v >= 1 && v <= 21 ? v : 4.5;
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

/** Area the session tabs point at: the xterm of the selected session is drawn there. */
const TERM_HOST = 'terminal-sessions';

/** Session id of a terminal tab element ("term-tab-3" → 3). */
function tabSession(target: EventTarget): number | null {
  const id = (target as Element).closest?.('[role="tab"]')?.id ?? '';
  return id.startsWith('term-tab-') ? Number(id.slice('term-tab-'.length)) : null;
}

/**
 * The shell picker: "Shells" on screen, the longer explanation in a tooltip. It is the trigger of
 * a Menu, so it takes the ref and the props the menu gives it.
 */
const ShellPicker = forwardRef<HTMLButtonElement, ButtonProps>(function ShellPicker(props, ref) {
  return (
    <Tooltip content={t('termPickShell')}>
      <Button ref={ref} variant="ghost" size="sm" className="term-profile-picker" {...props}>
        <span className="term-profile-name">{t('termProfiles')}</span>
        <Icon name="chevronDown" size={11} />
      </Button>
    </Tooltip>
  );
});

type Profile = { id: string; name: string };

export function TerminalPanel() {
  const theme = useStore((s) => s.settings.theme);
  const maximized = useStore((s) => s.maximized === 'panel');
  const view = useStore((s) => s.panelView);
  const panelOpen = useStore((s) => s.panelOpen);
  const fontScale = useStore((s) => s.prefs.fontScale);
  const host = useRef<HTMLDivElement>(null);
  const [ids, setIds] = useState<number[]>([]);
  const isWindows = navigator.userAgent.includes('Windows');
  const [active, setActive] = useState<number | null>(null);
  /** A session ended: draw its tab and the bar again. */
  const [, setExits] = useState(0);
  /** Shells installed on this machine (PowerShell, cmd, Git Bash, WSL…); null until known. */
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [profilesFailed, setProfilesFailed] = useState(false);

  const loadProfiles = useCallback((report: boolean) => {
    void api()
      .terminal.profiles()
      .then(
        (p) => {
          setProfiles(p);
          setProfilesFailed(false);
        },
        () => {
          setProfilesFailed(true);
          if (report) toast(t('termProfilesError'));
        },
      );
  }, []);
  useEffect(() => loadProfiles(false), [loadProfiles]);

  /** Opens a session. `replace`: the ended session it takes the place of (Restart). */
  const create = useCallback(
    async (admin = false, profile?: string, replace?: number): Promise<number | null> => {
      // xterm measures the cell once: wait for the bundled code font (local, a few ms).
      await monoFontReady;
      const el = document.createElement('div');
      el.className = 'xterm-host';
      const xterm = new XTerm({
        fontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Fira Code', Menlo, Consolas, monospace",
        fontSize: termFontSize(getState().prefs),
        lineHeight: 1.15,
        cursorBlink: true,
        cursorStyle: 'bar',
        allowProposedApi: false,
        theme: xtermTheme(),
        // Programs that print dim gray or yellow on our background stay readable.
        minimumContrastRatio: xtermMinContrast(),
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
      const term: Term = { id, xterm, fit, el, name, admin, profile };
      if (replace !== undefined && terms.has(replace)) {
        // Same place, so the tab keeps its number.
        const order = [...terms.entries()].map(([k, v]): [number, Term] =>
          k === replace ? [id, term] : [k, v],
        );
        disposeTerm(replace);
        terms.clear();
        for (const [k, v] of order) terms.set(k, v);
        setIds([...terms.keys()]);
      } else {
        terms.set(id, term);
        setIds((x) => [...x, id]);
      }
      setActive(id);
      return id;
    },
    [],
  );

  const kill = useCallback((id: number) => {
    if (isLive(id)) void api().terminal.kill(id);
    disposeTerm(id);
    setIds((x) => {
      const at = x.indexOf(id);
      const rest = x.filter((i) => i !== id);
      // The neighbor takes its place, as with the other tabs of the app.
      setActive((a) => (a === id ? (rest[at] ?? rest[at - 1] ?? null) : a));
      if (!rest.length) setState({ panelOpen: false });
      return rest;
    });
  }, []);

  const restart = useCallback(
    (id: number) => {
      const term = terms.get(id);
      if (term) void create(term.admin, term.profile, id);
    },
    [create],
  );

  useEffect(() => {
    ensureListener();
    const onExit = () => setExits((n) => n + 1);
    exitHandler = onExit;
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
      const id = isLive(activeId)
        ? activeId
        : ([...terms.keys()].filter(isLive).at(-1) ?? (await (firstCreate ?? create())));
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
      if (exitHandler === onExit) exitHandler = null;
      runInTerminal = async () => {};
      openRunTerminal = null;
      showTerminal = () => {};
    };
  }, [create]);

  // The panel stays mounted while hidden (App.tsx): shown again after its last session was
  // closed, it opens a new one instead of an empty area.
  useEffect(() => {
    if (panelOpen && !terms.size && !firstCreate)
      firstCreate = create().finally(() => {
        firstCreate = null;
      });
  }, [panelOpen, create]);

  // Rediseño F6.3.1: a change of the text size of Accessibility resizes the open terminals
  // right away and measures the grid again (more or fewer columns), without reopening them.
  useEffect(() => {
    const size = termFontSize({ fontScale });
    for (const term of terms.values()) {
      if (term.xterm.options.fontSize === size) continue;
      term.xterm.options.fontSize = size;
      if (term.el.offsetParent) term.fit.fit();
    }
  }, [fontScale]);

  // A theme change (an extension theme too, which leaves settings.theme as it was) repaints the
  // open terminals with the new tokens.
  useEffect(() => {
    const onTheme = () => {
      for (const term of terms.values()) {
        term.xterm.options.theme = xtermTheme();
        term.xterm.options.minimumContrastRatio = xtermMinContrast();
      }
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
      for (const term of terms.values()) {
        term.xterm.options.theme = xtermTheme();
        term.xterm.options.minimumContrastRatio = xtermMinContrast();
      }
    });
    const term = active ? terms.get(active) : undefined;
    if (term) {
      requestAnimationFrame(() => {
        term.fit.fit();
        // Arrow keys on the session tabs change the session: the focus stays on the tabs.
        if (!document.activeElement?.closest('.term-tabs')) term.xterm.focus();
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

  const tabs: TabItem[] = ids.map((id, i) => {
    const term = terms.get(id);
    const name = term?.name ?? 'shell';
    const admin = /admin/i.test(name);
    const ended = term?.exitCode;
    return {
      value: String(id),
      id: `term-tab-${id}`,
      controls: TERM_HOST,
      label: `${i + 1}: ${name}`,
      icon: (
        <Icon
          name={ended !== undefined ? 'stop' : admin ? 'shield' : 'terminal'}
          size={12}
          className={admin ? 'term-admin-icon' : undefined}
        />
      ),
      status: ended !== undefined ? t('termExited', { code: ended }) : undefined,
      closable: true,
    };
  });

  const shellItems: MenuItem[] = [{ heading: t('termOpenNew') }];
  if (!profiles?.length) {
    shellItems.push({
      heading: profilesFailed ? (
        t('termProfilesError')
      ) : (
        <span className="term-menu-loading">
          <Spinner size="sm" />
          {t('termProfilesLoading')}
        </span>
      ),
    });
  } else {
    for (const [i, p] of profiles.entries())
      shellItems.push({
        label: p.name,
        icon: <Icon name="terminal" size={13} />,
        hint: i === 0 ? t('termDefault') : undefined,
        onSelect: () => void create(false, p.id),
      });
    if (isWindows) {
      shellItems.push({ separator: true }, { heading: t('termAdminHead') });
      for (const p of profiles)
        shellItems.push({
          label: p.name,
          icon: <Icon name="shield" size={13} className="term-admin-icon" />,
          onSelect: () => void create(true, p.id),
        });
    }
  }

  const maximizeButton = (
    <IconButton
      size="sm"
      aria-label={maximized ? t('restoreSize') : t('maximize')}
      pressed={maximized}
      icon={<Icon name={maximized ? 'minimize' : 'maximize'} size={14} />}
      onClick={() => toggleMaximized('panel')}
    />
  );
  const hideButton = (
    <IconButton
      size="sm"
      aria-label={t('termHide')}
      icon={<Icon name="x" size={14} />}
      onClick={() => setState({ panelOpen: false })}
    />
  );
  const activeTerm = active !== null ? terms.get(active) : undefined;
  const ended = activeTerm?.exitCode;

  return (
    <div className="panel">
      <div className="panel-header">
        <PanelViews />
        {view === 'terminal' ? (
          <>
            {/* eslint-disable-next-line no-restricted-syntax -- the tabs are ui/Tabs with their own keys; this only routes clicks */}
            <div
              className="term-tabs"
              // Middle click closes a session, as before.
              onMouseDown={(e) => {
                const id = e.button === 1 ? tabSession(e.target) : null;
                if (id === null) return;
                e.preventDefault();
                kill(id);
              }}
              // A click on a tab goes on typing in its terminal.
              onClick={(e) => {
                const id = tabSession(e.target);
                if (id !== null) requestAnimationFrame(() => terms.get(id)?.xterm.focus());
              }}
              // Double click on the empty part of the bar opens a terminal.
              onDoubleClick={(e) =>
                !(e.target as Element).closest('[role="tab"], button') && void create()
              }
            >
              <Tabs
                label={t('termTabs')}
                items={tabs}
                value={active === null ? '' : String(active)}
                onValueChange={(v) => setActive(Number(v))}
                onClose={(v) => kill(Number(v))}
                overflow="menu"
                closeLabel={t('termKill')}
                moreLabel={t('termMore')}
              />
            </div>
            <span className="term-actions">
              <Tooltip content={t('termToChatTitle')}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="term-to-chat"
                  start={<Icon name="agent" size={13} />}
                  disabled={active === null}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => sendTerminalToChat(active)}
                >
                  {t('termToChat')}
                </Button>
              </Tooltip>
              <IconButton
                size="sm"
                aria-label={t('termNew')}
                icon={<Icon name="plus" size={15} />}
                onClick={() => void create()}
              />
              {maximizeButton}
              <Menu
                align="end"
                side="top"
                label={t('termOpenNew')}
                className="term-shell-menu"
                trigger={<ShellPicker />}
                items={shellItems}
                onOpenChange={(open) => open && loadProfiles(true)}
              />
              <IconButton
                size="sm"
                className="term-admin"
                aria-label={isWindows ? t('termAdminWin') : t('termAdmin')}
                icon={<Icon name="shield" size={14} />}
                onClick={() => void create(true)}
              />
              <span className="term-sep" aria-hidden="true" />
              {hideButton}
            </span>
          </>
        ) : (
          <span className="term-actions">
            {maximizeButton}
            {hideButton}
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
        {view === 'terminal' && active !== null && ended !== undefined && (
          <div className="term-exit" role="status">
            <Icon name="stop" size={13} />
            <span className="term-exit-text">{t('termExited', { code: ended })}</span>
            <Button size="sm" variant="primary" onClick={() => restart(active)}>
              {t('termRestart')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => kill(active)}>
              {t('termCloseTab')}
            </Button>
          </div>
        )}
        {/* The xterm of each session lives here (the RM exception: xterm draws it). */}
        <div
          className="terminal-host"
          id={TERM_HOST}
          role="tabpanel"
          aria-labelledby={active !== null ? `term-tab-${active}` : undefined}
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
    </div>
  );
}
