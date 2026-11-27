import { useEffect, useRef, useState } from 'react';
import { runCommand } from './commands';
import { ChatPanel, runPhoneAction, setPhoneTarget } from './components/Chat';
import { ActivityBar, StatusBar } from './components/Chrome';
import { EditorArea } from './components/Editor';
import { comboFromEvent } from './keys';
import { Modals } from './components/Modals';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NoticeBanner, UpdateBanner, introOnStart, noticeSeen } from './components/Plan';
import { TerminalPanel } from './components/Terminal';
import { VideoStudioHost } from './components/video/VideoHost';
import { HelperBubble } from './components/helper/HelperBubble';
import {
  api,
  applyTheme,
  getState,
  loadPrefs,
  openBrowserTab,
  refreshGitBadge,
  refreshLicense,
  refreshModels,
  refreshSettings,
  setState,
  initWorkspace,
  switchWorkspace,
  syncOpenFiles,
  toast as showToast,
  updateChat,
  useStore,
} from './store';
import { t } from './i18n';
import { ToastViewport } from './ui';
import { panelSideWidth } from '../shared/layout';
import {
  captureNow,
  exitZen,
  getLayout,
  presetsChanged,
  setLayoutSize,
  useLayout,
} from './layout/layoutStore';
import { tl } from './layout/i18nLayout';
import { useV } from './components/video/videoStore';
import './layout/layout.css';
import { TitleBar } from './layout/TitleBar';
import { Sash } from './layout/Sash';
import { DropOverlay } from './layout/DropOverlay';
import { SideView } from './layout/SideView';
import { focusRegionById, trackRegionFocus, type RegionId } from './layout/regions';
import './layout/titlebar.css';
import { lazyNamed } from './lazy';
import { startExtensions } from './extensions';

// C2: loaded the first time it is shown (see lazy.tsx).
const DesignPanel = lazyNamed(() => import('./components/DesignPanel'), 'DesignPanel');

/** Room the editor keeps between the side bar and the chat, so neither squeezes it flat. */
const CENTER_MIN = 360;
/** Height kept for the editor (and the status bar) above the bottom panel. */
const PANEL_ROOM = 180;
const PANEL_MIN = 100;

/** The height the user last dragged the bottom panel to. */
function initialPanelHeight(): number {
  return getLayout().sizes.panel ?? 260;
}

/** Changed-files badge on the Git icon. Separate, so `fs:changed` bursts (an agent writing
 *  many files) do not re-render the whole app. */
function GitBadgeWatcher() {
  const workspaceRoot = useStore((s) => s.workspace?.root);
  const fsVersion = useStore((s) => s.fsVersion);
  useEffect(() => {
    const timer = setTimeout(() => void refreshGitBadge(), 400);
    return () => clearTimeout(timer);
  }, [workspaceRoot, fsVersion]);
  return null;
}

/** The width the user last dragged the side bar to; otherwise a fifth of the window. */
function initialSideWidth(): number {
  const saved = getLayout().sizes.side;
  if (saved) return saved;
  return Math.round(Math.min(280, Math.max(200, window.innerWidth * 0.18)));
}

/** The width the user last dragged the chat to; otherwise about a third of the window. */
function initialChatWidth(): number {
  const saved = getLayout().sizes.chat;
  if (saved) return Math.min(saved, window.innerWidth - 200);
  return Math.round(Math.min(640, Math.max(400, window.innerWidth * 0.36)));
}

/** Rediseño F3.1.1: links at the very start, shown only when focused, that jump to an area. */
function SkipLinks({ editor, chat }: { editor: boolean; chat: boolean }) {
  useEffect(() => trackRegionFocus(), []);
  const link = (id: RegionId, label: string) => (
    <a
      className="skip-link"
      href={`#${id}`}
      onClick={(e) => {
        e.preventDefault();
        focusRegionById(id);
      }}
    >
      {label}
    </a>
  );
  return (
    <div className="skip-links">
      {editor && link('editor', t('rgSkipEditor'))}
      {chat && link('chat', t('rgSkipChat'))}
    </div>
  );
}

/**
 * Fase 17: every change of the areas on screen is kept as the arrangement of the current
 * workspace, so it comes back after switching workspaces or restarting. Own component, so it
 * re-renders alone. Also: Esc twice leaves Zen mode.
 */
function LayoutSync() {
  const sidebar = useStore((s) => s.sidebar);
  const panelOpen = useStore((s) => s.panelOpen);
  const chatOpen = useStore((s) => s.chatOpen);
  const studio = useV((v) => v.open && !v.minimized);
  const zen = useLayout((l) => l.zen);
  // Opening or closing an area while in Zen leaves Zen, so the change is visible.
  const prev = useRef({ sidebar, panelOpen, chatOpen, studio });
  useEffect(() => {
    captureNow();
    const p = prev.current;
    const changed =
      p.sidebar !== sidebar ||
      p.panelOpen !== panelOpen ||
      p.chatOpen !== chatOpen ||
      p.studio !== studio;
    prev.current = { sidebar, panelOpen, chatOpen, studio };
    if (changed) exitZen();
  }, [sidebar, panelOpen, chatOpen, studio]);
  useEffect(() => {
    if (presetsChanged) showToast(tl('lyPresetsChanged'));
  }, []);
  useEffect(() => {
    if (!zen) return;
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      const now = Date.now();
      if (now - last < 600) exitZen();
      last = now;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zen]);
  return null;
}

export function App() {
  const sidebar = useStore((s) => s.sidebar);
  const panelOpen = useStore((s) => s.panelOpen);
  const chatOpen = useStore((s) => s.chatOpen);
  const chatSplit = useStore((s) => Boolean(s.chatSplit));
  const chatList = useStore((s) => s.chatList);
  const noTabs = useStore((s) => s.tabs.length === 0);
  // A dialog that failed is closed; opening another one shows it anew.
  const modalKind = useStore((s) => s.modal?.kind ?? null);
  const [sideW, setSideW] = useState(initialSideWidth);
  const [chatW, setChatW] = useState(initialChatWidth);
  const [winW, setWinW] = useState(window.innerWidth);
  const [winH, setWinH] = useState(window.innerHeight);
  const [panelH, setPanelH] = useState(initialPanelHeight);
  const [terminalMounted, setTerminalMounted] = useState(false);
  const maxWanted = useStore((s) => s.maximized);
  const zen = useLayout((l) => l.zen);
  const panelRight = useLayout((l) => l.spaces[l.space].panelPosition === 'right');
  const [panelSideW, setPanelSideW] = useState(() => getLayout().sizes.panelSide);
  // Only an area that is showing can fill the window.
  const max =
    (maxWanted === 'side' && sidebar) ||
    (maxWanted === 'panel' && panelOpen) ||
    (maxWanted === 'editor' && !noTabs)
      ? maxWanted
      : null;
  // The Panel de Edición takes the editor's place (and the side bar's): the chat stays.
  const design = sidebar === 'design';
  // Zen: only the editor (or, with no file open, the chat) stays.
  const sideOn = sidebar && !zen;
  const panelOn = panelOpen && !zen;
  const chatWide = chatOpen && noTabs && !panelOn && !max && !design;
  const chatOn = chatOpen && (!zen || chatWide);
  // On a narrow window the side bar gives way first, then the chat, so the editor keeps
  // CENTER_MIN. The dragged widths are kept and come back when the window grows.
  const room = winW - 48 - CENTER_MIN;
  const chatShown = chatOn && !chatWide;
  // Two chats side by side (and the list of chats) need their own room: below this
  // each pane gets squeezed and its contents spill out.
  // The list of chats is 230px wide (styles/ .chat-list).
  const chatMin = (chatSplit ? 620 : 280) + (chatList ? 230 : 0);
  const sideHi = Math.max(
    160,
    Math.min(900, room - (chatShown ? Math.min(chatW, chatMin + 120) : 0)),
  );
  const sideShown = sideOn && !design ? Math.max(160, Math.min(sideW, sideHi)) : 0;
  // The chat goes from its minimum up to leaving the editor 160px: the size the user drags
  // to is the size shown (before, it was clamped again to keep the editor at 360px, so on
  // 1366-1440px screens with the list or the split view the chat did not move at all).
  const chatHi = Math.max(280, Math.min(chatSplit ? 1600 : 900, winW - 48 - sideShown - 160));
  const chatLo = Math.min(chatMin, chatHi);
  const chatShownW = Math.min(chatHi, Math.max(chatLo, chatW));
  // Read by the drag handlers, which keep the closure of the render where the drag began.
  const limits = useRef({ sideHi, chatLo, chatHi, center: 0 });
  limits.current = { sideHi, chatLo, chatHi, center: 0 };
  // The bottom panel never takes the whole window: the editor keeps PANEL_ROOM px.
  const panelMax = Math.max(PANEL_MIN, winH - PANEL_ROOM);
  const panelShownH = Math.max(PANEL_MIN, Math.min(panelH, panelMax));

  // When the window shrinks so far that the editor would drop under CENTER_MIN, the list
  // of chats closes (the conversation stays). Only on resize: opening the list on a narrow
  // window is the user's choice.
  const layout = useRef({ center: 0, chatList: false, chatShown: false });
  const centerW = winW - (zen ? 0 : 48) - sideShown - (chatShown ? chatShownW : 0);
  const panelSideShown = panelSideWidth(panelSideW, centerW);
  limits.current.center = centerW;
  layout.current = {
    center: centerW,
    chatList: Boolean(chatList),
    chatShown,
  };
  const prevWinW = useRef(winW);
  useEffect(() => {
    const shrank = winW < prevWinW.current;
    prevWinW.current = winW;
    const l = layout.current;
    if (shrank && l.chatShown && l.chatList && l.center < CENTER_MIN) setState({ chatList: false });
  }, [winW]);

  useEffect(() => {
    // One layout pass per frame while the window is being resized.
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setWinW(window.innerWidth);
        setWinH(window.innerHeight);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (panelOn) setTerminalMounted(true);
  }, [panelOn]);

  // The maximized area was closed: the next time it opens it comes back at its usual size.
  useEffect(() => {
    if (maxWanted && !max) setState({ maximized: null });
  }, [maxWanted, max]);

  // Two chats side by side need room: widen the panel (the user can still drag it).
  useEffect(() => {
    if (chatSplit) setChatW((w) => Math.max(w, Math.min(760, window.innerWidth * 0.55)));
  }, [chatSplit]);

  // The list of open chats takes room from the conversation: widen the panel for it.
  useEffect(() => {
    if (chatList) setChatW((w) => Math.max(w, Math.min(600, window.innerWidth * 0.45)));
  }, [chatList]);

  // Shortcuts customised in Settings (the built-in ones live in the app menu).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const custom = getState().prefs.keybindings;
      if (!Object.keys(custom).length) return;
      // The Settings recorder is capturing a new shortcut: let it see the keys.
      if ((e.target as Element | null)?.closest?.('.key-recorder')) return;
      const combo = comboFromEvent(e);
      if (!combo) return;
      const id = Object.keys(custom).find((k) => custom[k] === combo);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      void runCommand(id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Separators. A drag starts from the size actually shown (it can be smaller than the stored
  // one on a narrow window), then each move adds its delta to the latest size; the result is
  // clamped to what can actually be shown (so dragging past the limit leaves no dead zone on
  // the way back) and remembered for the next launch.
  const dragSide = (d: number) =>
    setSideW((w) => {
      const next = Math.min(limits.current.sideHi, Math.max(160, w + d));
      setLayoutSize('side', next);
      return next;
    });
  const dragChat = (d: number) =>
    setChatW((w) => {
      const { chatLo, chatHi } = limits.current;
      const next = Math.min(chatHi, Math.max(chatLo, w - d));
      setLayoutSize('chat', next);
      return next;
    });
  const dragPanel = (d: number) =>
    setPanelH((h) => {
      const next = Math.min(panelMax, Math.max(PANEL_MIN, h - d));
      setLayoutSize('panel', next);
      return next;
    });
  // The panel at the right of the editor grows when its separator moves left.
  const dragPanelSide = (d: number) =>
    setPanelSideW((w) => {
      const next = panelSideWidth((w ?? panelSideShown) - d, limits.current.center);
      setLayoutSize('panelSide', next);
      return next;
    });

  useEffect(() => {
    void (async () => {
      await Promise.all([refreshSettings(), loadPrefs(), refreshLicense()]);
      applyTheme(getState().settings.theme);
      startExtensions();
      initWorkspace(await api().workspace.current());
      void api()
        .watch.status()
        .then((watch) => setState({ watch }));
      void api()
        .automations.status()
        .then((automations) => setState({ automations }))
        .catch(() => undefined);
      void api()
        .whatsapp.status()
        .then(async (whatsapp) => {
          setState({ whatsapp });
          // WhatsApp control left on: Zinarix connects by itself so the chats get answers.
          if (whatsapp.control && whatsapp.chats.length && !whatsapp.linked) {
            const phone = await api().phone.start();
            setState({ phone });
          }
        })
        .catch(() => undefined);
      // The phone remote was on when Zinarix closed: on again, same link, phones still paired.
      void api()
        .phone.resume()
        .then((phone) => {
          if (phone.running) setState({ phone });
        })
        .catch(() => undefined);
      await refreshModels().catch(() => undefined);
      // The guided setup (no AI connected yet) or what's new in this version, once.
      const s = getState();
      if (s.settings.intro)
        introOnStart(s.settings.version, s.models.length > 0 || Boolean(s.settings.defaultModel));
    })();
    return api().on((ev) => {
      if (ev.type === 'workspace') switchWorkspace(ev.workspace);
      if (ev.type === 'fs:changed') {
        setState((s) => ({ fsVersion: s.fsVersion + 1 }));
        void syncOpenFiles(ev.paths);
      }
      if (ev.type === 'command') void runCommand(ev.command);
      if (ev.type === 'phone') runPhoneAction(ev.action);
      if (ev.type === 'phone:target') setPhoneTarget(ev.on);
      if (ev.type === 'phone:status') {
        if (ev.status.phones > getState().phone.phones) showToast(t('phonePaired'));
        setState({ phone: ev.status });
      }
      if (ev.type === 'update')
        setState((s) => ({
          // "ready" (restart) wins over a later "available" for the same version.
          update:
            s.update?.state === 'ready' && s.update.version === ev.version
              ? s.update
              : { state: ev.state, version: ev.version, url: ev.url },
        }));
      if (ev.type === 'notice' && !noticeSeen(ev.id))
        setState({ notice: { id: ev.id, text: ev.text, url: ev.url } });
      if (ev.type === 'browser:show' || ev.type === 'browser:focus') openBrowserTab();
      if (ev.type === 'whatsapp:status') setState({ whatsapp: ev.status });
      if (ev.type === 'watch:status') setState({ watch: ev.status });
      if (ev.type === 'automations') setState({ automations: ev.status });
      if (ev.type === 'chat:title')
        for (const c of getState().chats)
          // A bot chat keeps the bot's name as its title.
          if (c.conversationId === ev.conversationId && !c.bot)
            updateChat(c.id, { title: ev.title });
      // Another window changed models, keys, theme or preferences.
      if (ev.type === 'settings:changed')
        void (async () => {
          await Promise.all([refreshSettings(), loadPrefs(), refreshLicense()]);
          applyTheme(getState().settings.theme);
          void refreshModels();
        })();
    });
  }, []);

  return (
    <div className={zen ? 'app zen' : 'app'}>
      <SkipLinks editor={!(chatWide || max === 'side' || design)} chat={chatOn && !max} />
      <TitleBar />
      <div className="main-row">
        {!zen && (
          <ErrorBoundary scope="activitybar" silent>
            <ActivityBar />
          </ErrorBoundary>
        )}
        {design && (
          <div className="design-host" data-region="editor">
            <ErrorBoundary scope="design">
              <DesignPanel />
            </ErrorBoundary>
          </div>
        )}
        {sideOn && !design && (!max || max === 'side') && (
          <>
            <aside
              className={max === 'side' ? 'sidebar sidebar-max' : 'sidebar'}
              aria-label={t('rgSidebar')}
              data-region="side"
              style={max === 'side' ? { flex: 1, borderRight: 'none' } : { width: sideShown }}
            >
              <ErrorBoundary scope={`sidebar:${sidebar}`} resetKey={sidebar}>
                <SideView view={sidebar} />
              </ErrorBoundary>
            </aside>
            {!max && (
              <Sash
                dir="x"
                label={t('resizeSidebar')}
                onStart={() => setSideW(sideShown)}
                onDrag={dragSide}
              />
            )}
          </>
        )}
        {/* With no file open the chat takes the whole center, like a chat app. */}
        <main
          aria-label={t('rgEditor')}
          data-region="editor"
          className={
            'center' +
            (max === 'panel' ? ' center-max-panel' : '') +
            (panelRight ? ' center-right' : '')
          }
          style={chatWide || max === 'side' || design ? { display: 'none' } : undefined}
        >
          <ErrorBoundary scope="editor">
            <EditorArea />
          </ErrorBoundary>
          {terminalMounted && (
            <div
              style={{
                display: panelOn && max !== 'editor' ? 'flex' : 'none',
                flexDirection: panelRight ? 'row' : 'column',
                ...(max === 'panel' ? { flex: 1, minHeight: 0, minWidth: 0 } : {}),
                ...(panelRight && max !== 'panel' ? { flexShrink: 0 } : {}),
              }}
            >
              {!max &&
                (panelRight ? (
                  <Sash
                    dir="x"
                    label={tl('lyResizePanelSide')}
                    onStart={() => setPanelSideW(panelSideShown)}
                    onDrag={dragPanelSide}
                  />
                ) : (
                  <Sash
                    dir="y"
                    label={t('resizePanel')}
                    onStart={() => setPanelH(panelShownH)}
                    onDrag={dragPanel}
                  />
                ))}
              <section
                aria-label={t('rgPanel')}
                data-region="panel"
                style={
                  max === 'panel'
                    ? { flex: 1, minHeight: 0, minWidth: 0 }
                    : panelRight
                      ? { width: panelSideShown }
                      : { height: panelShownH }
                }
                className="panel-wrap"
              >
                <ErrorBoundary scope="panel">
                  <TerminalPanel />
                </ErrorBoundary>
              </section>
            </div>
          )}
        </main>
        {/* Kept mounted while hidden so the conversation survives toggling the panel. */}
        {chatOn && !chatWide && !max && (
          <Sash
            dir="x"
            label={t('resizeChat')}
            onStart={() => setChatW(chatShownW)}
            onDrag={dragChat}
          />
        )}
        <aside
          className={chatWide ? 'chat-wrap chat-wide' : 'chat-wrap'}
          aria-label={t('rgChat')}
          data-region="chat"
          style={{
            width: chatWide ? undefined : chatShownW,
            display: chatOn && !max ? 'flex' : 'none',
          }}
        >
          <ErrorBoundary scope="chat">
            <ChatPanel />
          </ErrorBoundary>
        </aside>
      </div>
      {!zen && (
        <ErrorBoundary scope="statusbar" silent>
          <StatusBar />
        </ErrorBoundary>
      )}
      <ErrorBoundary scope="modals" silent resetKey={modalKind}>
        <Modals />
      </ErrorBoundary>
      <ErrorBoundary scope="video" silent>
        <VideoStudioHost />
      </ErrorBoundary>
      <ErrorBoundary scope="helper" silent>
        <HelperBubble />
      </ErrorBoundary>
      <ConfirmDialog />
      <div className="app-banners">
        <NoticeBanner />
        <UpdateBanner />
      </div>
      <ToastViewport closeLabel={t('close')} label={t('toastRegion')} />
      <DropOverlay />
      <GitBadgeWatcher />
      <LayoutSync />
    </div>
  );
}
