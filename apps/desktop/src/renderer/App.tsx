import { useEffect, useRef, useState } from 'react';
import { runCommand } from './commands';
import { ChatPanel, runPhoneAction, setPhoneTarget } from './components/Chat';
import { finishStartup, showStartupStage } from './startup';
import { ActivityBar, StatusBar } from './components/Chrome';
import { EditorArea } from './components/Editor';
import { comboFromEvent } from './keys';
import { isLocalCommand } from './localShortcuts';
import { loadKeybindings, startKeybindings } from './keybindings';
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
  openFile,
  refreshGitBadge,
  refreshLicense,
  refreshModels,
  refreshSettings,
  selectChat,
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
import { AnnounceRegions, announce } from './announce';
import { folderOpenedText } from './readerTexts';
import { captureNow, exitZen, presetsChanged, useLayout } from './layout/layoutStore';
import { tl } from './layout/i18nLayout';
import { openStudio, useV } from './components/video/videoStore';
import { offerMailDraft, parseMailto } from './components/mailto';
import './layout/layout.css';
import { TitleBar } from './layout/TitleBar';
import { Sash } from './layout/Sash';
import { DropOverlay } from './layout/DropOverlay';
import { SideView } from './layout/SideView';
import { useAreaMotion } from './layout/useAreaMotion';
import { useShellSizes } from './layout/useShellSizes';
import { focusRegionById, trackRegionFocus, type RegionId } from './layout/regions';
import './layout/titlebar.css';
import { lazyNamed } from './lazy';
import { startExtensions } from './extensions';
import { wireDiagramExport } from './diagramExport';
import { tidyNotice } from './components/memoryTidy/tidyNotice';
import { PerfOverlay } from './components/dev/PerfOverlay';

// C2: loaded the first time it is shown (see lazy.tsx).
const DesignPanel = lazyNamed(() => import('./components/DesignPanel'), 'DesignPanel');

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
  // 2.2b: this window draws the Mermaid of the agent's diagram tool.
  useEffect(() => wireDiagramExport(), []);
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
      if (now - last < 600) exitZen(true);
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
  const hasWorkspace = useStore((s) => Boolean(s.workspace));
  // A dialog that failed is closed; opening another one shows it anew.
  const modalKind = useStore((s) => s.modal?.kind ?? null);
  const announceMode = useStore((s) => s.prefs.announce);
  const [terminalMounted, setTerminalMounted] = useState(false);
  const maxWanted = useStore((s) => s.maximized);
  const zen = useLayout((l) => l.zen);
  const panelRight = useLayout((l) => l.spaces[l.space].panelPosition === 'right');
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
  const chatWide = chatOpen && hasWorkspace && noTabs && !panelOn && !max && !design;
  const chatOn = chatOpen && (!zen || chatWide);
  // Rediseño F5.2.1: each area keeps its place while its content fades out, then the gap goes.
  // Zen, maximizing and the design panel switch the areas at once (inside a View Transition).
  const quietKey = `${zen}|${max}|${design}`;
  const sideArea = useAreaMotion(
    Boolean(sideOn) && !design && (!max || max === 'side'),
    sidebar || '',
    quietKey,
  );
  const panelArea = useAreaMotion(panelOn && max !== 'editor', '', quietKey);
  const chatArea = useAreaMotion(chatOn && !max, '', quietKey);
  // The side bar that is fading out still shows the view it had.
  const lastSide = useRef(sidebar);
  if (sidebar && sidebar !== 'design') lastSide.current = sidebar;
  const sideView = sidebar && sidebar !== 'design' ? sidebar : lastSide.current;
  const chatShown = (chatOn || chatArea.mounted) && !chatWide;
  const sz = useShellSizes({
    side: sideArea.mounted,
    chat: chatShown,
    chatSplit,
    chatList: Boolean(chatList),
    zen,
  });

  useEffect(() => {
    if (panelOn) setTerminalMounted(true);
  }, [panelOn]);

  // The maximized area was closed: the next time it opens it comes back at its usual size.
  useEffect(() => {
    if (maxWanted && !max) setState({ maximized: null });
  }, [maxWanted, max]);

  // Shortcuts customised in Settings (the built-in ones live in the app menu).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const custom = getState().prefs.keybindings;
      if (!Object.keys(custom).length) return;
      // The Settings recorder is capturing a new shortcut: let it see the keys.
      if ((e.target as Element | null)?.closest?.('.key-recorder')) return;
      const combo = comboFromEvent(e);
      if (!combo) return;
      // F6.1.4: a shortcut of one area (chat, Video Studio) is run by that area.
      const id = Object.keys(custom).find((k) => custom[k] === combo && !isLocalCommand(k));
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      void runCommand(id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const keys = startKeybindings();
        await Promise.all([refreshSettings(), loadPrefs(), refreshLicense(), keys]);
        applyTheme(getState().settings.theme);
        showStartupStage('workspace');
        startExtensions();
        initWorkspace(await api().workspace.current());
      } finally {
        finishStartup();
      }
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
          // WhatsApp control left on: Varen connects by itself so the chats get answers.
          if (whatsapp.control && whatsapp.chats.length && !whatsapp.linked) {
            const phone = await api().phone.start();
            setState({ phone });
          }
        })
        .catch(() => undefined);
      // The phone remote was on when Varen closed: on again, same link, phones still paired.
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
      if (ev.type === 'workspace') {
        const was = getState().workspace?.root;
        switchWorkspace(ev.workspace);
        // F6.5.2: a screen reader hears the folder that opened, and a focus left on nothing
        // (the dialog closed) goes to the explorer.
        if (ev.workspace && ev.workspace.root !== was) {
          announce(folderOpenedText(ev.workspace.name));
          setTimeout(() => {
            const a = document.activeElement;
            if (!a || a === document.body) focusRegionById('side');
          }, 400);
        }
      }
      if (ev.type === 'fs:changed') {
        setState((s) => ({ fsVersion: s.fsVersion + 1 }));
        void syncOpenFiles(ev.paths);
      }
      if (ev.type === 'command') void runCommand(ev.command);
      if (ev.type === 'agents:focus') selectChat(ev.tab);
      if (ev.type === 'memory:tidy') tidyNotice(ev.state, ev.fresh);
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
      // Video or audio double-clicked in the system: Video Studio.
      if (ev.type === 'open:media') void openStudio(ev.path).catch(() => undefined);
      // An e-mail link (Varen as mail app): a draft in the Mail panel, which comes to the front.
      if (ev.type === 'open:mailto') {
        offerMailDraft(parseMailto(ev.url));
        setState({ sidebar: 'mail' });
      }
      // A file double-clicked in the system (Varen as default app for that type).
      if (ev.type === 'open:file')
        void openFile(ev.path).catch((e: unknown) =>
          showToast(String(e instanceof Error ? e.message : e)),
        );
      if (ev.type === 'whatsapp:status') setState({ whatsapp: ev.status });
      if (ev.type === 'watch:status') setState({ watch: ev.status });
      if (ev.type === 'automations') setState({ automations: ev.status });
      if (ev.type === 'chat:title')
        for (const c of getState().chats)
          // A bot chat keeps the bot's name as its title.
          if (c.conversationId === ev.conversationId && !c.bot)
            updateChat(c.id, { title: ev.title });
      if (ev.type === 'keybindings:changed') void loadKeybindings();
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
        {sideArea.mounted && sideView && (
          <>
            <aside
              className={max === 'side' ? 'sidebar sidebar-max' : 'sidebar'}
              aria-label={t('rgSidebar')}
              data-region="side"
              data-state={sideArea.state}
              data-anim={sideArea.anim}
              inert={sideArea.state === 'closed' || undefined}
              style={max === 'side' ? undefined : { width: sz.sideShown }}
            >
              <ErrorBoundary scope={`sidebar:${sideView}`} resetKey={sideView}>
                <SideView view={sideView} />
              </ErrorBoundary>
            </aside>
            {!max && (
              <Sash
                dir="x"
                label={t('resizeSidebar')}
                onStart={sz.startSide}
                onDrag={sz.dragSide}
              />
            )}
          </>
        )}
        {/* Keep the start screen available before the user opens a project. */}
        <main
          aria-label={t('rgEditor')}
          data-region="editor"
          className={
            'center' +
            (max === 'panel' ? ' center-max-panel' : '') +
            (panelRight ? ' center-right' : '') +
            (chatWide || max === 'side' || design ? ' center-off' : '')
          }
        >
          <ErrorBoundary scope="editor">
            <EditorArea />
          </ErrorBoundary>
          {terminalMounted && (
            <div
              className={
                'panel-host' +
                (panelRight ? ' panel-host-right' : '') +
                (max === 'panel' ? ' panel-host-max' : '') +
                (panelArea.mounted ? '' : ' panel-host-off')
              }
            >
              {!max &&
                (panelRight ? (
                  <Sash
                    dir="x"
                    label={tl('lyResizePanelSide')}
                    onStart={sz.startPanelSide}
                    onDrag={sz.dragPanelSide}
                  />
                ) : (
                  <Sash
                    dir="y"
                    label={t('resizePanel')}
                    onStart={sz.startPanel}
                    onDrag={sz.dragPanel}
                  />
                ))}
              <section
                aria-label={t('rgPanel')}
                data-region="panel"
                style={
                  max === 'panel'
                    ? undefined
                    : panelRight
                      ? { width: sz.panelSideShown }
                      : { height: sz.panelShownH }
                }
                className={max === 'panel' ? 'panel-wrap panel-wrap-max' : 'panel-wrap'}
                data-state={panelArea.state}
                data-anim={panelArea.anim}
                inert={panelArea.state === 'closed' || undefined}
              >
                <ErrorBoundary scope="panel">
                  <TerminalPanel />
                </ErrorBoundary>
              </section>
            </div>
          )}
        </main>
        {/* Kept mounted while hidden so the conversation survives toggling the panel. */}
        {chatArea.mounted && !chatWide && !max && (
          <Sash dir="x" label={t('resizeChat')} onStart={sz.startChat} onDrag={sz.dragChat} />
        )}
        <aside
          className={
            (chatWide ? 'chat-wrap chat-wide' : 'chat-wrap') + (chatArea.mounted ? '' : ' chat-off')
          }
          data-state={chatArea.state}
          data-anim={chatArea.anim}
          inert={chatArea.state === 'closed' || undefined}
          aria-label={t('rgChat')}
          data-region="chat"
          style={chatWide ? undefined : { width: sz.chatShownW }}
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
      {/* F7.4.6: the fps counter of the flag perfOverlay (nothing unless it is on). */}
      <PerfOverlay />
      <AnnounceRegions mode={announceMode} />
      <DropOverlay />
      <GitBadgeWatcher />
      <LayoutSync />
    </div>
  );
}
