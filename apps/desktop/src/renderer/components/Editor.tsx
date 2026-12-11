import { extensionEditorOptions, extensionsVersion, onExtensions } from '../extensions';
import { Icon } from './Icon';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { workspaceDiskPath } from '../diskPath';
import { t } from '../i18n';
import { monaco } from '../monaco';
import { registerInlineCompletions } from '../inline';
import { attachNextEdit } from '../nextEdit';
import { attachInlineReview } from '../inlineReview';
import { attachGitGutter } from '../gitGutter';
import { installLsp } from '../lsp';
import { attachDebugToEditor, installDebug } from '../debug';
import { installTests } from '../testExplorer';
import { DebugToolbar } from './DebugPanel';
import { monacoTheme } from '../themes';
import {
  BROWSER_TAB,
  DEV_BUNDLE_TAB,
  DEV_TAB,
  GALLERY_TAB,
  AGENTS_TAB,
  GRAPH_TAB,
  COLLECTIONS_TAB,
  PLAYGROUND_TAB,
  SECURITY_TAB,
  WHATSAPP_TAB,
  activate,
  api,
  attachEditor,
  focusEditorGroup,
  openToSide,
  closeTab,
  getDoc,
  getState,
  moveTab,
  setState,
  toast,
  toggleMaximized,
  useStore,
} from '../store';
import { BrowserPane } from './Browser';
import { EditorDictation, attachDictationAction } from './chat/EditorDictation';
import { Welcome } from './Chrome';
import { FileViewerPane } from './FileViewers';
import { tgm } from './games/gamesStrings';
import { tg } from './graphics/graphicsStrings';
import { isGcodePath, isScenePath, isSvgPath, setTabViewer } from '../store';
import { isCadQuery } from '../../shared/cadquery';
import { tc } from './cad/cadStrings';
import { lazyNamed } from '../lazy';
import { ErrorBoundary } from './ErrorBoundary';
import { SideGroups, prefOptions, tabDragOutside } from './EditorSplit';
import { MAIN_GROUP } from '../editorSplit';
import { SymbolCrumbs } from './SymbolCrumbs';
import { isMarkdownPath, setMdPreview, toggleMdPreview, useMdPreviewOpen } from '../mdPreview';
import { Button, ContextMenu, IconButton, Tabs, Tooltip } from '../ui';
import type { MenuItem } from '../ui';
import { editorAriaLabel } from '../readerTexts';

// C2: loaded the first time they are shown (see lazy.tsx).
const PlaygroundPane = lazyNamed(() => import('./Playground'), 'PlaygroundPane');
const WhatsAppPane = lazyNamed(() => import('./WhatsApp'), 'WhatsAppPane');
const SecuritySection = lazyNamed(() => import('./SecuritySection'), 'SecuritySection');
const AgentsBoard = lazyNamed(() => import('./AgentsBoard'), 'AgentsBoard');
const ProjectGraph = lazyNamed(() => import('./ProjectGraph'), 'ProjectGraph');
const CollectionsPanel = lazyNamed(() => import('./CollectionsPanel'), 'CollectionsPanel');
const NotebookView = lazyNamed(() => import('./notebook/NotebookView'), 'NotebookView');
const VectorEditor = lazyNamed(() => import('./vector/VectorEditor'), 'VectorEditor');
const PaintView = lazyNamed(() => import('./paint/PaintView'), 'PaintView');
const PhotoProjectView = lazyNamed(() => import('./image/PhotoProjectView'), 'PhotoProjectView');
const SceneView = lazyNamed(() => import('./games/SceneView'), 'SceneView');
const CadPreview = lazyNamed(() => import('./cad/CadPreview'), 'CadPreview');
const MarkdownPreview = lazyNamed(() => import('./MarkdownPreview'), 'MarkdownPreview');
const ModelView = lazyNamed(() => import('./cad/ModelView'), 'ModelView');
const GcodeView = lazyNamed(() => import('./cad/GcodeView'), 'GcodeView');
const SkpView = lazyNamed(() => import('./sketchup/SketchupPanel'), 'SkpView');
const Gallery = lazyNamed(() => import('../ui/Gallery'), 'Gallery');
const DevPanel = lazyNamed(() => import('./dev/DevPanel'), 'DevPanel');
const BundleView = lazyNamed(() => import('./dev/BundleView'), 'BundleView');

/** The area that every editor tab controls (F3.2.3): the tab list stays outside it. */
const EDITOR_PANEL = 'editor-tabpanel';

/** Icon of the tabs that are not files. */
function tabIcon(path: string): ReactNode {
  if (path === SECURITY_TAB) return <Icon name="shield" size={13} />;
  if (path === WHATSAPP_TAB) return <Icon name="whatsapp" size={13} />;
  if (path === PLAYGROUND_TAB) return <Icon name="beaker" size={13} />;
  if (path === GALLERY_TAB) return <Icon name="palette" size={13} />;
  if (path === DEV_TAB) return <Icon name="wrench" size={13} />;
  if (path === AGENTS_TAB) return <Icon name="bot" size={13} />;
  if (path === GRAPH_TAB) return <Icon name="compass" size={13} />;
  if (path === COLLECTIONS_TAB) return <Icon name="layers" size={13} />;
  if (path !== BROWSER_TAB) return undefined;
  return (
    <svg className="tab-globe" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Closes tabs one after another (each unsaved one asks first). */
async function closeEach(paths: string[]): Promise<void> {
  for (const path of paths) await closeTab(path);
}

function copyText(text: string): void {
  void navigator.clipboard.writeText(text).then(
    () => toast(t('copied')),
    () => {},
  );
}

/** The context menu of one tab. */
function tabMenuItems(path: string): MenuItem[] {
  const tabs = getState().tabs;
  const at = tabs.findIndex((x) => x.path === path);
  if (at < 0) return [];
  const ws = getState().workspace;
  const root = ws?.root;
  const file = !path.startsWith('::');
  const others = () => getState().tabs.filter((x) => x.path !== path);
  return [
    { label: t('close'), onSelect: () => void closeTab(path) },
    {
      label: t('edCloseOthers'),
      disabled: tabs.length < 2,
      onSelect: () => void closeEach(others().map((x) => x.path)),
    },
    {
      label: t('edCloseRight'),
      disabled: at === tabs.length - 1,
      onSelect: () => {
        const now = getState().tabs;
        const i = now.findIndex((x) => x.path === path);
        void closeEach(now.slice(i + 1).map((x) => x.path));
      },
    },
    {
      label: t('edCloseSaved'),
      disabled: !tabs.some((x) => !x.dirty),
      onSelect: () =>
        void closeEach(
          getState()
            .tabs.filter((x) => !x.dirty)
            .map((x) => x.path),
        ),
    },
    { type: 'separator' },
    {
      label: t('copyPath'),
      disabled: !file || !root,
      onSelect: () => copyText(ws ? workspaceDiskPath(ws, path) : path),
    },
    { label: t('copyRelPath'), disabled: !file, onSelect: () => copyText(path) },
    {
      label: t('revealInFolder'),
      disabled: !file,
      onSelect: () => void api().workspace.reveal(path),
    },
    { type: 'separator' },
    { label: t('edOpenSide'), disabled: !getDoc(path), onSelect: () => openToSide(path) },
  ];
}

export function EditorArea() {
  const prefs = useStore((s) => s.prefs);
  const extVersion = useSyncExternalStore(onExtensions, extensionsVersion);
  const tabs = useStore((s) => s.tabs);
  const maximized = useStore((s) => s.maximized === 'editor');
  const active = useStore((s) => s.active);
  const split = useStore((s) => s.split);
  const mainFocused = useStore((s) => s.editorFocus === MAIN_GROUP);
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activeTab = tabs.find((x) => x.path === active);

  useEffect(() => {
    if (!host.current) return;
    registerInlineCompletions();
    installLsp();
    installDebug();
    installTests();
    const ed = monaco.editor.create(host.current, {
      model: null,
      ...prefOptions(getState().prefs),
      automaticLayout: true,
      // Initial theme only; later changes go through monaco.editor.setTheme.
      theme: monacoTheme(getState().settings.theme),
      fontLigatures: true,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      stickyScroll: { enabled: true },
      scrollBeyondLastLine: false,
      padding: { top: 6 },
      // Breakpoints and the debugger's current line.
      glyphMargin: true,
      ariaLabel: editorAriaLabel(),
    });
    const dbg = attachDebugToEditor(ed);
    // Fase 8: next-edit prediction (Tab jumps / applies).
    const nextEdit = attachNextEdit(ed);
    // C4: an AI edit (Ctrl+K) is reviewed here, block by block.
    const aiReview = attachInlineReview(ed);
    // B7: git marks beside the line numbers.
    const gitMarks = attachGitGutter(ed);
    // 3.1b: "Dictar comentario" in the right-click menu.
    const dictate = attachDictationAction(ed);
    editorRef.current = ed;
    attachEditor(ed);
    const sub = ed.onDidChangeCursorPosition((e) =>
      setState({ cursor: { line: e.position.lineNumber, column: e.position.column } }),
    );
    const focus = ed.onDidFocusEditorText(() => focusEditorGroup(0));
    return () => {
      sub.dispose();
      focus.dispose();
      dbg.dispose();
      nextEdit.dispose();
      aiReview.dispose();
      gitMarks.dispose();
      dictate.dispose();
      attachEditor(null);
      ed.dispose();
    };
  }, []);

  useEffect(() => {
    editorRef.current?.updateOptions(prefOptions(prefs));
    for (const m of monaco.editor.getModels())
      m.updateOptions(extensionEditorOptions(m, prefs.tabSize));
  }, [prefs, extVersion]);

  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const doc = active ? getDoc(active) : undefined;
    if (doc) doc.model.updateOptions(extensionEditorOptions(doc.model, getState().prefs.tabSize));
    ed.setModel(doc?.model ?? null);
    ed.updateOptions({ ariaLabel: editorAriaLabel(active ?? undefined) });
    if (doc?.viewState) ed.restoreViewState(doc.viewState);
    else if (doc?.cursor) {
      // A tab brought back from the last session: put the cursor where it was.
      ed.setPosition({ lineNumber: doc.cursor.line, column: doc.cursor.column });
      ed.revealLineInCenter(doc.cursor.line);
    }
    if (doc) ed.focus();
  }, [active, tabs.length, activeTab?.viewer]);

  const isBrowser = active === BROWSER_TAB;
  const isSecurity = active === SECURITY_TAB;
  const isGallery = active === GALLERY_TAB;
  // F7.4.1: the developer panel exists only while developer mode is on.
  const devMode = prefs.devMode;
  const isDev = active === DEV_TAB;
  const hasDevTab = tabs.some((x) => x.path === DEV_TAB);
  useEffect(() => {
    if (!devMode && hasDevTab) void closeTab(DEV_TAB);
  }, [devMode, hasDevTab]);
  // F7.4.9: the read-only content of the diagnostic bundle, also only with the mode on.
  const isDevBundle = active === DEV_BUNDLE_TAB;
  const hasDevBundleTab = tabs.some((x) => x.path === DEV_BUNDLE_TAB);
  useEffect(() => {
    if (!devMode && hasDevBundleTab) void closeTab(DEV_BUNDLE_TAB);
  }, [devMode, hasDevBundleTab]);
  const hasBrowserTab = tabs.some((x) => x.path === BROWSER_TAB);
  const isWhatsApp = active === WHATSAPP_TAB;
  const hasWhatsAppTab = tabs.some((x) => x.path === WHATSAPP_TAB);
  const isPlayground = active === PLAYGROUND_TAB;
  const hasPlaygroundTab = tabs.some((x) => x.path === PLAYGROUND_TAB);
  const isAgents = active === AGENTS_TAB;
  const isGraph = active === GRAPH_TAB;
  const isCollections = active === COLLECTIONS_TAB;
  const special =
    isBrowser ||
    isSecurity ||
    isWhatsApp ||
    isPlayground ||
    isGallery ||
    isDev ||
    isDevBundle ||
    isAgents ||
    isGraph ||
    isCollections;
  const showEditor = Boolean(activeTab && !activeTab.notice && !activeTab.viewer && !special);
  // Fase 7: a .scad shows its 3D view beside the code (hidden per file until shown again).
  const [cadHidden, setCadHidden] = useState<ReadonlySet<string>>(new Set());
  // Subfase 0C.6: so does a .py that imports CadQuery (followed while it is edited).
  const [cqActive, setCqActive] = useState(false);
  useEffect(() => {
    const doc = active && /\.py$/i.test(active) ? getDoc(active) : undefined;
    if (!doc) return setCqActive(false);
    const check = () => setCqActive(isCadQuery(doc.model.getValue()));
    check();
    const sub = doc.model.onDidChangeContent(() => check());
    return () => sub.dispose();
  }, [active, tabs.length]);
  const isCad = showEditor && !!active && (/\.scad$/i.test(active) || cqActive);
  // Fase 2.2a: a .md can show its preview beside the code (per file, for the session).
  const isMd = showEditor && isMarkdownPath(active);
  const mdOpen = useMdPreviewOpen(active);

  /** The tab under an element of the bar; the .ui-tab boxes follow the order of `tabs`. */
  const tabAt = (target: EventTarget): string | null => {
    const box = (target as Element).closest?.('.ui-tab');
    if (!box?.parentElement) return null;
    const boxes = [...box.parentElement.children].filter((el) => el.classList.contains('ui-tab'));
    return tabs[boxes.indexOf(box)]?.path ?? null;
  };
  const [menuTab, setMenuTab] = useState<string | null>(null);
  const pickMenuTab = (e: MouseEvent<HTMLElement>) => {
    const path = tabAt(e.target);
    if (path) {
      setMenuTab(path);
      return;
    }
    // Off the tabs (the "more" button, the empty room): no menu.
    e.preventDefault();
    e.stopPropagation();
  };
  const tabMenu = menuTab ? tabMenuItems(menuTab) : [];
  /** Ctrl+Shift+PageUp / PageDown move the tab in front one place (in the code or on the bar). */
  const moveKeys = (e: KeyboardEvent<HTMLElement>) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
    const step = e.key === 'PageUp' ? -1 : e.key === 'PageDown' ? 1 : 0;
    const at = tabs.findIndex((x) => x.path === active);
    if (!step || at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    moveTab(tabs[at]!.path, at + step);
  };
  return (
    <div className="editor-area" onKeyDown={moveKeys}>
      <EditorDictation />
      {tabs.length > 0 && (
        <div className="editor-tabbar" data-editor-group={MAIN_GROUP} data-group-part="tabs">
          <ContextMenu items={tabMenu} label={t('edTabMenu')}>
            <div
              className="editor-tabs"
              onContextMenuCapture={pickMenuTab}
              onMouseDown={(e) => {
                // Middle click closes, as before.
                const path = e.button === 1 ? tabAt(e.target) : null;
                if (!path) return;
                e.preventDefault();
                void closeTab(path);
              }}
            >
              <Tabs
                label={t('edTabsLabel')}
                items={tabs.map((tab) => ({
                  value: tab.path,
                  label: tab.name,
                  title: tab.path,
                  icon: tabIcon(tab.path),
                  dirty: tab.dirty,
                  closable: true,
                }))}
                value={active ?? ''}
                onValueChange={(path) => activate(path)}
                onClose={(path) => void closeTab(path)}
                onReorder={moveTab}
                onDragOutside={tabDragOutside(MAIN_GROUP)}
                overflow="menu"
                activationMode="manual"
                panelId={EDITOR_PANEL}
                closeLabel={t('close')}
                moreLabel={t('edTabsMore')}
                dirtyLabel={t('edTabUnsaved')}
              />
            </div>
          </ContextMenu>
          <IconButton
            size="sm"
            aria-label={t('editorSplitRight')}
            icon={<Icon name="columns" size={14} />}
            disabled={!showEditor}
            onClick={() => openToSide(active)}
          />
          <IconButton
            size="sm"
            aria-label={maximized ? t('restoreSize') : t('maximize')}
            icon={<Icon name={maximized ? 'minimize' : 'maximize'} size={14} />}
            onClick={() => toggleMaximized('editor')}
          />
        </div>
      )}
      <div
        className="editor-body"
        id={EDITOR_PANEL}
        role={tabs.length > 0 ? 'tabpanel' : undefined}
        aria-label={activeTab?.name}
      >
        {activeTab && !special && (
          <nav className="breadcrumbs" aria-label={t('edCrumbs')}>
            {/* F4.3.1: the path, then the symbols around the cursor, as one list. */}
            <ol className="crumb-list">
              {activeTab.path.split('/').map((part, i) => (
                <li key={i} className="crumb-part">
                  {part}
                </li>
              ))}
              {showEditor && <SymbolCrumbs path={activeTab.path} />}
            </ol>
            {/* Fase 3B: an SVG open as text can go back to the design editor. */}
            {!activeTab.viewer && !activeTab.notice && isSvgPath(activeTab.path) && (
              <Tooltip content={tg('designHint')}>
                <Button
                  size="sm"
                  className="crumb-action"
                  start={<Icon name="palette" size={12} />}
                  onClick={() => setTabViewer(activeTab.path, 'design')}
                >
                  {tg('design')}
                </Button>
              </Tooltip>
            )}
            {/* Fase 6: a Godot scene open as text can go back to its node tree. */}
            {!activeTab.viewer && !activeTab.notice && isScenePath(activeTab.path) && (
              <Tooltip content={tgm('sceneHint')}>
                <Button
                  size="sm"
                  className="crumb-action"
                  start={<Icon name="tree" size={12} />}
                  onClick={() => setTabViewer(activeTab.path, 'scene')}
                >
                  {tgm('sceneTitle')}
                </Button>
              </Tooltip>
            )}
            {/* Fase 2.2a: a Markdown file shows its preview (diagrams included) beside it. */}
            {isMd && active && (
              <Tooltip content={t('mdPreviewHint')}>
                <Button
                  size="sm"
                  className="crumb-action"
                  aria-pressed={mdOpen}
                  start={<Icon name="eye" size={12} />}
                  onClick={() => toggleMdPreview(active)}
                >
                  {t('mdPreview')}
                </Button>
              </Tooltip>
            )}
            {/* Fase 7: a G-code open as text can go back to its layers. */}
            {!activeTab.viewer && !activeTab.notice && isGcodePath(activeTab.path) && (
              <Button
                size="sm"
                className="crumb-action"
                start={<Icon name="layers" size={12} />}
                onClick={() => setTabViewer(activeTab.path, 'gcode')}
              >
                {tc('sliceOpen')}
              </Button>
            )}
          </nav>
        )}
        <div
          className={`editor-split${split ? ' has-side' : ''}${split && mainFocused ? ' main-focused' : ''}`}
          style={{ display: showEditor ? 'flex' : 'none' }}
        >
          <div
            className="editor-host"
            ref={host}
            data-editor-group={MAIN_GROUP}
            data-group-part="body"
            data-grid-item={0}
            style={split ? { flexGrow: split.main } : undefined}
          />
          {isMd && active && mdOpen && (
            <ErrorBoundary scope="editor:mdPreview" resetKey={active}>
              <MarkdownPreview
                key={active}
                path={active}
                onClose={() => setMdPreview(active, false)}
              />
            </ErrorBoundary>
          )}
          {isCad && active && !cadHidden.has(active) && (
            <ErrorBoundary scope="editor:cad" resetKey={active}>
              <CadPreview
                key={active}
                path={active}
                onHide={() => setCadHidden((s) => new Set(s).add(active))}
              />
            </ErrorBoundary>
          )}
          {isCad && active && cadHidden.has(active) && (
            <Button
              size="sm"
              variant="ghost"
              className="cad-show"
              onClick={() =>
                setCadHidden((s) => {
                  const n = new Set(s);
                  n.delete(active);
                  return n;
                })
              }
            >
              {tc('show')}
            </Button>
          )}
          {split && <SideGroups grid={split} />}
        </div>
        {activeTab?.notice && <div className="notice-pane">{activeTab.notice}</div>}
        {/* One barrier per viewer tab: a broken viewer clears when another tab is shown. */}
        <ErrorBoundary scope="editor:viewer" resetKey={activeTab?.path}>
          {activeTab?.viewer === 'notebook' ? (
            <NotebookView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'design' ? (
            <VectorEditor key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'paint' ? (
            <PaintView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'photo' ? (
            <PhotoProjectView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'scene' ? (
            <SceneView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'model' ? (
            <ModelView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'gcode' ? (
            <GcodeView key={activeTab.path} path={activeTab.path} />
          ) : activeTab?.viewer === 'sketchup' ? (
            <SkpView key={activeTab.path} path={activeTab.path} />
          ) : (
            activeTab?.viewer && <FileViewerPane key={activeTab.path} tab={activeTab} />
          )}
        </ErrorBoundary>
        {hasBrowserTab && (
          <ErrorBoundary scope="editor:browser" hidden={!isBrowser}>
            <BrowserPane visible={isBrowser} />
          </ErrorBoundary>
        )}
        {hasWhatsAppTab && (
          <ErrorBoundary scope="editor:whatsapp" hidden={!isWhatsApp}>
            <WhatsAppPane visible={isWhatsApp} />
          </ErrorBoundary>
        )}
        {/* Kept mounted while open so runs keep streaming when you switch tabs. */}
        {hasPlaygroundTab && (
          <ErrorBoundary scope="editor:playground" hidden={!isPlayground}>
            <PlaygroundPane visible={isPlayground} />
          </ErrorBoundary>
        )}
        {isSecurity && (
          <ErrorBoundary scope="editor:security">
            <SecuritySection />
          </ErrorBoundary>
        )}
        {isGallery && <Gallery />}
        {isDev && devMode && (
          <ErrorBoundary scope="editor:dev">
            <DevPanel />
          </ErrorBoundary>
        )}
        {isDevBundle && devMode && (
          <ErrorBoundary scope="editor:dev-bundle">
            <BundleView />
          </ErrorBoundary>
        )}
        {isAgents && (
          <ErrorBoundary scope="editor:agents">
            <AgentsBoard />
          </ErrorBoundary>
        )}
        {isGraph && (
          <ErrorBoundary scope="editor:graph">
            <ProjectGraph />
          </ErrorBoundary>
        )}
        {isCollections && (
          <ErrorBoundary scope="editor:collections">
            <CollectionsPanel />
          </ErrorBoundary>
        )}
        {!activeTab && <Welcome />}
      </div>
      <div className="dbg-float">
        <DebugToolbar />
      </div>
    </div>
  );
}
