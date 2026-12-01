import { useRovingGroup } from '../../a11y';
import { useEffect, useId, useRef, useState } from 'react';
import {
  FORMAT_PRESETS,
  FPS_CHOICES,
  RESOLUTIONS,
  clipEnd,
  pasteClips,
  sizeFor,
} from '../../../shared/video';
import { api, toast } from '../../store';
import {
  CLIP_COMMAND_IDS,
  localCommandFor,
  setLocalHandlers,
  singleKeyAllowed,
} from '../../localShortcuts';
import { clipOfEvent, runClipKey } from './timelineKeys';
import { Button, IconButton, Input, Menu, Modal, modalOpen, Tabs, type MenuItem } from '../../ui';
import { Icon, type IconName } from '../Icon';
import { Sash } from '../../layout/Sash';
import { ExportDialog, RenderQueue, RenderQueueDialog } from './ExportDialog';
import { Inspector } from './Inspector';
import { AiPanel } from './AiPanel';
import { Panel3D } from '../three/Panel3D';
import { EasyPanel } from './EasyPanel';
import { ColorPanel } from './ColorPanel';
import { rippleToPlayhead, rollToPlayhead, slideSelected, slipSelected } from './proEdit';
import { tp } from './proStrings';
import { EffectsPanel, MixerPanel, StickersPanel, TextPanel, TransitionsPanel } from './FxPanels';
import { MediaLibrary, pickAndImport } from './MediaLibrary';
import { presetLabel, tv, type VideoKey } from './strings';
import {
  addMarkerAtPlayhead,
  deleteSelection,
  setInOut,
  splitAtPlayhead,
  detachSelectedAudio,
  Timeline,
  zoomBy,
  zoomToFit,
} from './Timeline';
import { shuttle, stepFrame, togglePlay } from './Viewer';
import { Viewer } from './Viewer';
import './video.css';
import {
  closeStudio,
  commit,
  closeTopPopover,
  getV,
  importPaths,
  loadLayout,
  minimizeStudio,
  newProjectWith,
  openProjectFile,
  redo,
  saveLayout,
  saveProject,
  seek,
  setV,
  undo,
  useV,
  type Layout,
  type StudioTab,
} from './videoStore';
import { projectDuration } from '../../../shared/video';
import { tcap } from '../../tableStrings';
import { keepScrollRegionsReachable } from '../../scrollRegions';

const TABS: { id: StudioTab; key: VideoKey; icon: IconName; phase?: number; soon?: VideoKey }[] = [
  { id: 'media', key: 'tabMedia', icon: 'folder' },
  { id: 'easy', key: 'tabEasy', icon: 'star' },
  { id: 'audio', key: 'tabAudio', icon: 'music' },
  { id: 'text', key: 'tabText', icon: 'type' },
  { id: 'stickers', key: 'tabStickers', icon: 'smile' },
  { id: 'effects', key: 'tabEffects', icon: 'sparkle' },
  { id: 'transitions', key: 'tabTransitions', icon: 'layers' },
  { id: 'color', key: 'tabColor', icon: 'palette' },
  { id: 'ai', key: 'tabAi', icon: 'cpu' },
  { id: '3d', key: 'tab3d', icon: 'package' },
];

/** Id of the left panel, the one panel the studio tabs point at. */
const LEFT_PANEL = 'vs-left-panel';
const tabId = (id: StudioTab) => `vs-tab-${id}`;

/** Top bar + tabs + sash, in px (the rest is viewer and timeline). */
const CHROME_H = 104;
const MIN_VIEWER_H = 240;
const MIN_VIEWER_W = 380;

function useWindowSize(): { w: number; h: number } {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

export function VideoStudio({ shown, visible }: { shown: boolean; visible: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const tab = useV((s) => s.tab);
  const dialog = useV((s) => s.dialog);
  const prompt = useV((s) => s.prompt);
  const tools = useV((s) => s.tools);
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const [gone, setGone] = useState(!visible);

  // A side panel that scrolls with only text in it gets a Tab stop (scrollRegions.ts).
  useEffect(() => {
    const el = root.current;
    return el ? keepScrollRegionsReachable(el, '.vs-fx-panel') : undefined;
  }, []);

  // Fade out, then take it out of the layout (it stays mounted).
  useEffect(() => {
    if (visible) {
      setGone(false);
      root.current?.focus();
      return;
    }
    const t = setTimeout(() => setGone(true), 200);
    return () => clearTimeout(t);
  }, [visible]);

  useEffect(() => saveLayout(layout), [layout]);
  useStudioKeys(visible);

  // Small windows: panels shrink so the viewer always keeps room; the inspector steps aside.
  const win = useWindowSize();
  const narrow = win.w < 900;
  const showLeft = layout.showLeft;
  const showRight = layout.showRight && !narrow;
  const sideRoom = Math.max(0, win.w - MIN_VIEWER_W);
  const wantLeft = showLeft ? layout.left : 0;
  const wantRight = showRight ? layout.right : 0;
  const k = wantLeft + wantRight > sideRoom ? sideRoom / (wantLeft + wantRight) : 1;
  const leftW = Math.max(180, Math.round(wantLeft * k));
  const rightW = Math.max(180, Math.round(wantRight * k));
  // The timeline never pushes the viewer below a usable height.
  const timelineH = Math.max(150, Math.min(layout.timeline, win.h - CHROME_H - MIN_VIEWER_H));
  // The three separators (layout/Sash: mouse and arrow keys). A drag starts from the size on
  // screen (the saved one may be larger than the window allows), then adds the movement.
  const startResize = () =>
    setLayout((l) => ({
      ...l,
      left: showLeft ? leftW : l.left,
      right: showRight ? rightW : l.right,
      timeline: timelineH,
    }));
  const resize = (key: 'left' | 'right' | 'timeline', sign: 1 | -1) => (delta: number) =>
    setLayout((l) => {
      const [lo, hi] =
        key === 'timeline'
          ? [150, window.innerHeight - CHROME_H - MIN_VIEWER_H]
          : [200, Math.min(560, window.innerWidth - MIN_VIEWER_W)];
      return { ...l, [key]: Math.max(lo, Math.min(hi, l[key] + delta * sign)) };
    });

  const current = TABS.find((x) => x.id === tab)!;
  return (
    <div
      ref={root}
      className={`vs-root ${shown && visible ? 'vs-in' : ''}`}
      style={gone ? { display: 'none' } : undefined}
      role="application"
      aria-label={tv('title')}
      tabIndex={-1}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        // Anywhere else in the studio: the files go to the media library.
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        const paths = [...e.dataTransfer.files]
          .map((f) => api().app.pathForFile(f))
          .filter(Boolean);
        void importPaths(paths);
      }}
    >
      <TopBar />
      {tools && !tools.ffmpeg && <div className="vs-banner">{tv('noFfmpeg')}</div>}
      <nav className="vs-tabs">
        <div
          className="vs-tabs-scroll"
          // A click on the tab already chosen still brings back a hidden left panel.
          onClickCapture={(e) => {
            if (!layout.showLeft && (e.target as Element).closest('[role="tab"]'))
              setLayout((l) => ({ ...l, showLeft: true }));
          }}
        >
          <Tabs
            label={tv('studioPanels')}
            moreLabel={tv('morePanels')}
            overflow="menu"
            value={tab}
            panelId={LEFT_PANEL}
            onValueChange={(v) => {
              setV({ tab: v as StudioTab });
              if (!layout.showLeft) setLayout((l) => ({ ...l, showLeft: true }));
            }}
            items={TABS.map((x) => ({
              value: x.id,
              id: tabId(x.id),
              label: tv(x.key),
              icon: <Icon name={x.icon} size={15} />,
            }))}
          />
        </div>
        <div className="vs-tabs-tools">
          <IconButton
            aria-label={tv('shortcuts')}
            shortcut="?"
            tooltipSide="bottom"
            icon={<Icon name="keyboard" size={15} />}
            onClick={() => setV({ dialog: 'shortcuts' })}
          />
          <IconButton
            aria-label={tv('togglePanel')}
            tooltipSide="bottom"
            pressed={layout.showLeft}
            icon={<Icon name="columns" size={15} />}
            onClick={() => setLayout((l) => ({ ...l, showLeft: !l.showLeft }))}
          />
          {!narrow && (
            <IconButton
              aria-label={tv('toggleInspector')}
              tooltipSide="bottom"
              pressed={layout.showRight}
              icon={<Icon name="settings" size={15} />}
              onClick={() => setLayout((l) => ({ ...l, showRight: !l.showRight }))}
            />
          )}
        </div>
      </nav>
      <div className="vs-main">
        {showLeft && (
          <>
            <section
              id={LEFT_PANEL}
              className="vs-left"
              style={{ width: leftW }}
              role="tabpanel"
              aria-labelledby={tabId(tab)}
            >
              {tab === 'media' ? (
                <MediaLibrary />
              ) : tab === 'easy' ? (
                <EasyPanel />
              ) : tab === 'text' ? (
                <TextPanel />
              ) : tab === 'stickers' ? (
                <StickersPanel />
              ) : tab === 'effects' ? (
                <EffectsPanel />
              ) : tab === 'transitions' ? (
                <TransitionsPanel />
              ) : tab === 'audio' ? (
                <MixerPanel />
              ) : tab === 'color' ? (
                <ColorPanel />
              ) : tab === 'ai' ? (
                <AiPanel />
              ) : tab === '3d' ? (
                <Panel3D />
              ) : (
                <div className="vs-soon">
                  <span className="vs-soon-icon">
                    <Icon name={current.icon} size={26} />
                  </span>
                  <h3>{tv(current.key)}</h3>
                  <span className="vs-soon-badge">{tv('soonBadge')}</span>
                  <p>{tv('comingPhase', { n: current.phase ?? 2 })}</p>
                  {current.soon && (
                    <p className="vs-dim">{tv('comingList', { what: tv(current.soon) })}</p>
                  )}
                </div>
              )}
            </section>
            <Sash
              dir="x"
              className="vs-sash"
              label={tv('resizeLeft')}
              onStart={startResize}
              onDrag={resize('left', 1)}
            />
          </>
        )}
        <section className="vs-center">
          <Viewer />
        </section>
        {showRight && (
          <>
            <Sash
              dir="x"
              className="vs-sash"
              label={tv('resizeRight')}
              onStart={startResize}
              onDrag={resize('right', -1)}
            />
            <section className="vs-right" style={{ width: rightW }}>
              <Inspector />
            </section>
          </>
        )}
      </div>
      <Sash
        dir="y"
        className="vs-sash"
        label={tv('resizeTimeline')}
        onStart={startResize}
        onDrag={resize('timeline', -1)}
      />
      <section className="vs-bottom" style={{ height: timelineH }}>
        <Timeline />
      </section>
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'new' && <NewProjectDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'queue' && <RenderQueueDialog />}
      {prompt && <PromptBox key={prompt.label} />}
    </div>
  );
}

function TopBar() {
  const name = useV((s) => s.project.name);
  const dirty = useV((s) => s.dirty);
  const savedAt = useV((s) => s.savedAt);
  const autosavedAt = useV((s) => s.autosavedAt);
  const canUndo = useV((s) => s.past.length > 0);
  const canRedo = useV((s) => s.future.length > 0);
  const undoLabel = useV((s) => s.past.at(-1)?.label);
  const menuBtn = useRef<HTMLButtonElement>(null);
  // Back on the menu button first: a dialog opened from here returns the focus to it.
  const fromMenu = (run: () => void) => () => {
    menuBtn.current?.focus();
    run();
  };
  const fileItems: MenuItem[] = [
    { label: tv('newProject'), onSelect: fromMenu(() => setV({ dialog: 'new' })) },
    { label: tv('openProject'), onSelect: fromMenu(() => void openProjectFile()) },
    { type: 'separator' },
    { label: tv('save'), onSelect: fromMenu(() => void saveProject()) },
    { label: tv('saveAs'), onSelect: fromMenu(() => void saveProject(true)) },
    { type: 'separator' },
    { label: tv('import'), onSelect: fromMenu(() => void pickAndImport()) },
  ];
  const status = dirty
    ? autosavedAt
      ? tv('autosaved', {
          time: new Date(autosavedAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })
      : tv('unsaved')
    : savedAt
      ? tv('savedAt', {
          time: new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        })
      : '';
  return (
    <header className="vs-top">
      <div className="vs-logo" aria-hidden="true">
        <Icon name="film" size={18} />
      </div>
      <span className="vs-brand">{tv('openStudio')}</span>
      <span className="vs-top-sep" aria-hidden="true" />
      <Menu
        label={tv('fileMenu')}
        items={fileItems}
        trigger={
          <IconButton
            ref={menuBtn}
            className="vs-filemenu"
            aria-label={tv('fileMenu')}
            tooltipSide="bottom"
            icon={<Icon name="menu" size={16} />}
          />
        }
      />
      <Input
        className="vs-name"
        aria-label={tv('projectName')}
        value={name}
        maxLength={120}
        onChange={(e) =>
          setV((s) => ({ project: { ...s.project, name: e.target.value }, dirty: true }))
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
      <span className={`vs-save-state ${dirty ? 'dirty' : ''}`} title={status}>
        <span className="vs-dot" />
        <span className="vs-save-text">{status}</span>
      </span>
      <div className="vs-top-mid">
        <IconButton
          aria-label={tv('undo')}
          tooltip={undoLabel ? `${tv('undo')} · ${undoLabel}` : undefined}
          tooltipSide="bottom"
          disabled={!canUndo}
          icon={<Icon name="undo" size={16} />}
          onClick={undo}
        />
        <IconButton
          aria-label={tv('redo')}
          tooltipSide="bottom"
          disabled={!canRedo}
          icon={<Icon name="undo" size={16} className="vs-flip" />}
          onClick={redo}
        />
        <IconButton
          aria-label={tv('save')}
          tooltipSide="bottom"
          icon={<Icon name="download" size={16} />}
          onClick={() => void saveProject()}
        />
      </div>
      <div className="spacer" />
      <RenderQueue />
      <Button
        variant="ghost"
        className="vs-back"
        aria-label={tv('backToChat')}
        start={<Icon name="agent" size={15} />}
        onClick={() => void closeStudio(true)}
      >
        <span className="vs-back-label">{tv('backToChat')}</span>
      </Button>
      <IconButton
        aria-label={tv('minimize')}
        tooltipSide="bottom"
        icon={<Icon name="minimize" size={16} />}
        onClick={minimizeStudio}
      />
      <Button
        variant="primary"
        className="vs-export"
        start={<Icon name="push" size={15} />}
        onClick={() => {
          if (!projectDuration(getV().project)) return toast(tv('exportEmpty'));
          setV({ dialog: 'export' });
        }}
      >
        {tv('exportBtn')}
      </Button>
    </header>
  );
}

/** "New project": format, resolution and frame rate. */
function NewProjectDialog() {
  const formatKeys = useRovingGroup('radio');
  const [aspect, setAspect] = useState(FORMAT_PRESETS[0]!.id);
  const [short, setShort] = useState(1080);
  const [fps, setFps] = useState(30);
  // Typed as text and rounded on create (rounding each keystroke made typing impossible).
  const [customText, setCustomText] = useState({ width: '1920', height: '1080' });
  const even = (v: string) => Math.min(8192, Math.max(16, Math.round((Number(v) || 0) / 2) * 2));
  const custom = { width: even(customText.width), height: even(customText.height) };
  const preset = FORMAT_PRESETS.find((p) => p.id === aspect);
  const size = preset ? sizeFor(preset.width, preset.height, short) : custom;
  const close = () => setV({ dialog: null });
  return (
    <Modal
      layer="studio"
      title={tv('newTitle')}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{tv('cancel')}</Button>
          <Button
            variant="primary"
            onClick={async () => {
              const w = Math.min(8192, Math.max(16, size.width));
              const h = Math.min(8192, Math.max(16, size.height));
              close();
              await newProjectWith({ width: w, height: h, fps });
            }}
          >
            {tv('create')}
          </Button>
        </>
      }
    >
      <div className="vs-modal-body">
        <div className="vs-formats" role="radiogroup" {...formatKeys} aria-label={tv('format')}>
          {[
            ...FORMAT_PRESETS,
            { id: 'custom', label: tv('custom'), width: custom.width, height: custom.height },
          ].map((f) => {
            const k = Math.min(40 / f.width, 40 / f.height);
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={aspect === f.id}
                className={aspect === f.id ? 'on' : ''}
                onClick={() => setAspect(f.id)}
              >
                <span className="vs-format-art">
                  <span
                    className="vs-format-box"
                    style={{ width: f.width * k, height: f.height * k }}
                  />
                </span>
                <span>{presetLabel(f)}</span>
              </button>
            );
          })}
        </div>
        <div className="vs-form">
          {preset ? (
            <label>
              <span>{tv('resolution')}</span>
              <select
                className="vs-select"
                value={short}
                onChange={(e) => setShort(Number(e.target.value))}
              >
                {RESOLUTIONS.map((r) => (
                  <option key={r.id} value={r.short}>
                    {r.id}
                  </option>
                ))}
              </select>
              <span className="vs-dim">
                {size.width}×{size.height}
              </span>
            </label>
          ) : (
            <div className="vs-form-field">
              <span>
                {tv('width')} × {tv('height')}
              </span>
              <span className="vs-size-inputs">
                <input
                  type="number"
                  min={16}
                  max={8192}
                  step={2}
                  aria-label={tv('width')}
                  value={customText.width}
                  onChange={(e) => setCustomText({ ...customText, width: e.target.value })}
                />
                <span className="vs-dim">×</span>
                <input
                  type="number"
                  min={16}
                  max={8192}
                  step={2}
                  aria-label={tv('height')}
                  value={customText.height}
                  onChange={(e) => setCustomText({ ...customText, height: e.target.value })}
                />
              </span>
              <span className="vs-dim">
                {custom.width}×{custom.height}
              </span>
            </div>
          )}
          <label>
            <span>{tv('fps')}</span>
            <select
              className="vs-select"
              value={fps}
              onChange={(e) => setFps(Number(e.target.value))}
            >
              {FPS_CHOICES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </Modal>
  );
}

/** Each action and its keys; a function for keys whose names change with the language. */
const SHORTCUTS: [VideoKey, string | (() => string)][] = [
  ['kToggle', 'Ctrl+Shift+V'],
  ['kPlay', () => tv('keySpace')],
  ['kJkl', 'J / K / L'],
  ['kFrame', '← / →'],
  ['kSplit', 'S · Ctrl+B'],
  ['kInOut', 'I / O'],
  ['kRipple', () => tv('keyRipple')],
  ['kDetach', 'Ctrl+Shift+D'],
  ['kSnap', 'N'],
  ['kMarker', 'M'],
  ['kClipNav', '← / → / ↑ / ↓'],
  ['kClipSelect', () => `Enter · ${tv('keySpace')}`],
  ['kClipMove', 'Alt+← / Alt+→'],
  ['kClipTrack', 'Alt+↑ / Alt+↓'],
  ['kClipTrim', '[ / ]'],
  ['kUndo', 'Ctrl+Z / Ctrl+Shift+Z'],
  ['kCopy', 'Ctrl+C / Ctrl+V / Ctrl+D'],
  ['kZoom', () => tv('keyZoom')],
  ['kSave', 'Ctrl+S'],
  ['kExport', 'Ctrl+E'],
];
/** Fase 12 trim tools (their labels live in proStrings.ts). */
const PRO_SHORTCUTS: [() => string, string][] = [
  [() => tp('kSlip'), 'Alt+← / Alt+→'],
  [() => tp('kSlide'), ', / .'],
  [() => tp('kRippleTrim'), 'Q / W'],
  [() => tp('kRoll'), 'R'],
];

function ShortcutsDialog() {
  return (
    <Modal layer="studio" size="sm" title={tv('shortcuts')} onClose={() => setV({ dialog: null })}>
      <table className="vs-shortcuts">
        <caption className="ui-sr-only">{tcap('shortcuts')}</caption>
        <thead className="ui-sr-only">
          <tr>
            <th scope="col">{tcap('action')}</th>
            <th scope="col">{tcap('keys')}</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map(([k, combo]) => (
            <tr key={k}>
              <td>{tv(k)}</td>
              <td>
                <kbd>{typeof combo === 'string' ? combo : combo()}</kbd>
              </td>
            </tr>
          ))}
          {PRO_SHORTCUTS.map(([label, combo]) => (
            <tr key={combo}>
              <td>{label()}</td>
              <td>
                <kbd>{combo}</kbd>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

/** vPrompt(): one line of text (a marker name, a title…). Esc and the veil answer null. */
function PromptBox() {
  const prompt = useV((s) => s.prompt)!;
  const [value, setValue] = useState(prompt.value);
  const formId = useId();
  const done = (v: string | null) => {
    setV({ prompt: null });
    prompt.resolve(v);
  };
  return (
    <Modal
      layer="studio"
      size="sm"
      title={prompt.label}
      onClose={() => done(null)}
      footer={
        <>
          <Button onClick={() => done(null)}>{tv('cancel')}</Button>
          <Button variant="primary" type="submit" form={formId}>
            {tv('ok')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          done(value);
        }}
      >
        <Input
          aria-label={prompt.label}
          autoFocus
          value={value}
          maxLength={200}
          onChange={(e) => setValue(e.target.value)}
        />
      </form>
    </Modal>
  );
}

// ---------------- keyboard ----------------

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT')
    return !['range', 'checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type);
  return false;
}

/** A ui/ menu (file menu, clip menu, "more panels") is open: it gets every key. */
function menuOpen(): boolean {
  return !!document.querySelector('#ui-portal .ui-menu[data-state="open"]');
}

/** A ui/ tooltip is showing: Esc hides it first (WCAG 1.4.13), the studio stays. */
function tooltipOpen(): boolean {
  return !!document.querySelector('#ui-portal [data-ui="tooltip"]:not([data-state="closed"])');
}

const WIDGET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
/** Arrows, Home and End move inside tabs, option groups, toolbars, sliders and separators instead of the playhead. */
function inWidget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el?.closest?.(
    '[role="tablist"], [role="radiogroup"], [role="toolbar"], [role="menu"], [role="listbox"], [role="tree"], [role="slider"], [role="separator"], input[type="range"]',
  );
}

/**
 * Keys a point of the curves, the speed ramp or the viewer (role="slider") uses besides the
 * arrows: Page Up/Down change it by 10, + adds a curve point and Delete removes it. Without this
 * the studio (which listens first, in the capture phase) would delete the clip or zoom the
 * timeline instead.
 */
const SLIDER_KEYS = new Set(['PageUp', 'PageDown', 'Delete', 'Backspace', '+', '=', '-', 'Insert']);
function onSlider(e: KeyboardEvent): boolean {
  return !!(e.target as HTMLElement | null)?.closest?.('[role="slider"]');
}

/**
 * Keys a list of options (the transcript words) uses besides the arrows: Enter and Space pick the
 * word, Delete cuts the chosen ones. Without this the studio would play or delete the clip.
 * F6.4.1: the same for an element focused itself that says so with data-vs-keys (a library card:
 * Enter adds it, Space chooses it, Delete removes it).
 */
const LISTBOX_KEYS = new Set(['Enter', ' ', 'Delete', 'Backspace']);
function inListbox(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el?.closest?.('[role="listbox"]') || !!el?.hasAttribute?.('data-vs-keys');
}

/**
 * F6.1.4: what the studio's commands in Settings → Shortcuts do (their keys can be changed there;
 * localShortcuts.ts says which key press is which).
 */
const STUDIO_ACTIONS: Record<string, () => void> = {
  'video.playPause': togglePlay,
  'video.split': splitAtPlayhead,
  'video.delete': () => deleteSelection(false),
  'video.undo': undo,
  'video.export': () =>
    projectDuration(getV().project) ? setV({ dialog: 'export' }) : toast(tv('exportEmpty')),
  'video.marker': addMarkerAtPlayhead,
};
/** F6.4.3: these act on the clip that has the focus (it becomes the selection when it is not in it). */
const ON_FOCUSED_CLIP = new Set(['video.split', 'video.delete']);
const notClipKey = (id: string) => !CLIP_COMMAND_IDS.has(id);

function useStudioKeys(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const offActions = setLocalHandlers(STUDIO_ACTIONS);
    const onKey = (e: KeyboardEvent) => {
      const s = getV();
      if (!s.open || s.minimized) return;
      // A dialog is open (ui/Modal): Esc, Tab and every other key belong to it. Only Ctrl+S
      // still saves the project (e.g. with the render queue open while an export runs).
      if (modalOpen()) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.stopPropagation();
          void saveProject(e.shiftKey);
        }
        return;
      }
      if (menuOpen()) return;
      if (e.key === 'Escape') {
        if (tooltipOpen()) return;
        e.preventDefault();
        if (closeTopPopover()) return;
        if (s.selection.length) return setV({ selection: [] });
        return void closeStudio(true);
      }
      if (s.prompt || typing(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod && !e.altKey && WIDGET_KEYS.has(e.key) && inWidget(e)) return;
      if (!mod && !e.altKey && SLIDER_KEYS.has(e.key) && onSlider(e)) return;
      if (!mod && !e.altKey && LISTBOX_KEYS.has(e.key) && inListbox(e)) return;
      // F6.1.4 (WCAG 2.1.4): a plain letter or symbol only acts with single-key shortcuts on
      // (Settings) and the focus inside the studio.
      if (!singleKeyAllowed(e, document.querySelector('.vs-root'))) return;
      // F6.4.3: arrows, Enter, Space, Alt+arrows, [ and ] on a focused clip of the timeline.
      if (!s.dialog && runClipKey(e)) return;
      const k = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        e.stopPropagation();
        fn();
      };
      // Play, split, delete, undo and export: the keys Settings → Shortcuts gives them.
      const local = localCommandFor(e, 'videoStudio', notClipKey);
      if (local && STUDIO_ACTIONS[local]) {
        if (s.dialog && !mod) return;
        const focused = clipOfEvent(e);
        if (focused && ON_FOCUSED_CLIP.has(local) && !s.selection.includes(focused))
          setV({ selection: [focused] });
        return run(STUDIO_ACTIONS[local]);
      }
      // Ctrl+S also comes through the app menu (videoCommands.ts): saving twice at once is ignored.
      if (mod && !e.altKey) {
        if (k === 's') return run(() => void saveProject(e.shiftKey));
        if ((k === 'z' && e.shiftKey) || k === 'y') return run(redo);
        if (k === 'a') return run(() => setV({ selection: s.project.clips.map((c) => c.id) }));
        if (k === 'c') return run(() => copySelection());
        if (k === 'v' && !e.shiftKey) return run(() => paste(s.playhead));
        if (k === 'd' && e.shiftKey) return run(detachSelectedAudio);
        if (k === 'd') return run(() => duplicateSelection());
        return;
      }
      if (e.altKey) {
        // Fase 12: slip the selected clip a frame at a time.
        if (!s.dialog && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
          return run(() => slipSelected((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)));
        return;
      }
      if (s.dialog) return;
      switch (e.key) {
        case 'ArrowLeft':
          return run(() => stepFrame(e.shiftKey ? -10 : -1));
        case 'ArrowRight':
          return run(() => stepFrame(e.shiftKey ? 10 : 1));
        case 'Home':
          return run(() => seek(0));
        case 'End':
          return run(() => seek(projectDuration(s.project)));
        case 'Delete':
        case 'Backspace':
          // Shift+Delete deletes and closes the gap; plain Delete is "video.delete" above.
          if (e.shiftKey) return run(() => deleteSelection(true));
          return;
        case '+':
        case '=':
          return run(() => zoomBy(1.5));
        case '-':
          return run(() => zoomBy(1 / 1.5));
        case '?':
          return run(() => setV({ dialog: 'shortcuts' }));
        case ',':
        case '<':
          return run(() => slideSelected(e.shiftKey ? -10 : -1));
        case '.':
        case '>':
          return run(() => slideSelected(e.shiftKey ? 10 : 1));
      }
      switch (k) {
        case 'j':
          return run(() => shuttle(-1));
        case 'k':
          return run(() => shuttle(0));
        case 'l':
          return run(() => shuttle(1));
        case 'i':
          return run(() => setInOut('in'));
        case 'o':
          return run(() => setInOut('out'));
        case 'n':
          return run(() => setV({ snap: !s.snap }));
        case 'q':
          return run(() => rippleToPlayhead('left'));
        case 'w':
          return run(() => rippleToPlayhead('right'));
        case 'r':
          return run(rollToPlayhead);
        case 'z':
          if (e.shiftKey) return run(zoomToFit);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      offActions();
      window.removeEventListener('keydown', onKey, true);
    };
  }, [active]);
}

function copySelection(): void {
  const s = getV();
  const clips = s.project.clips.filter((c) => s.selection.includes(c.id));
  if (!clips.length) return;
  setV({ clipboard: clips });
  toast(tv('copied', { n: clips.length }));
}

function paste(at: number): void {
  const s = getV();
  if (!s.clipboard.length) return;
  const { project, ids } = pasteClips(s.project, s.clipboard, at);
  commit(project, tv('editPaste'));
  setV({ selection: ids });
}

function duplicateSelection(): void {
  const s = getV();
  const clips = s.project.clips.filter((c) => s.selection.includes(c.id));
  if (!clips.length) return;
  const end = Math.max(...clips.map(clipEnd));
  const { project, ids } = pasteClips(s.project, clips, end);
  commit(project, tv('editDuplicate'));
  setV({ selection: ids });
}
