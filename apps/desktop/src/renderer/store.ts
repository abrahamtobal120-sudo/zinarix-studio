import { firstRunModel } from './firstModel';
import { useRef, useSyncExternalStore } from 'react';
import { isMeshPath } from '../shared/cad';
import type { ModelInfo } from '@omni/shared';
import type {
  FileContent,
  AiRole,
  ChatContext,
  OmniApi,
  PhoneStatus,
  WhatsAppStatus,
  WatchStatus,
  Prefs,
  Settings,
  ThemeId,
  WorkspaceInfo,
} from '../shared/api';
import { DEFAULT_PREFS } from '../shared/api';
import type { AutomationsStatus } from '../shared/automations';
import type { ChatMode } from '../shared/agentModes';
import { isChatMode, modeFrom, usesAgent } from '../shared/agentModes';
import type { LicenseStatus, ProFeature, RemoteNotice } from '../shared/plans';
import { BUY_URL, FREE_FEATURES, PRO_FEATURES } from '../shared/plans';
import { languageFor, monaco } from './monaco';
import { lspSaved } from './lsp';
import { confirmDialog } from './confirm';
import { t } from './i18n';
import { tdev } from './components/dev/devStrings';
import { pushToast } from './ui/Toast';
import { parseSessions, putSession } from './tabSession';
import {
  type EditorGrid,
  MAIN_GROUP,
  type SplitDir,
  clampRatio,
  findGroup,
  gridActivate,
  gridClose,
  gridCloseGroup,
  gridGroups,
  gridMove,
  gridMoveToNew,
  gridNeighbour,
  gridOpen,
  gridPrune,
  gridSplit,
  parseGrid,
} from './editorSplit';
import { diskAction, mayWarn, textFingerprint } from './diskSync';
import { applyThemeColors, isDark, setExtThemeOverride } from './themes';
import { applyA11yPrefs, contrastTheme, readSystem, watchSystem } from './a11yPrefs';
import { withViewTransition } from './motion';

declare global {
  interface Window {
    omni: OmniApi;
  }
}

let rawApi: OmniApi | undefined;
let guardedApi: OmniApi | undefined;
/**
 * The bridge to the main process. B2: the calls that change the window's folder (which closes
 * every tab) first ask when files have unsaved changes, whichever button or command made them.
 */
export const api = (): OmniApi => {
  const raw = window.omni;
  if (raw !== rawApi || !guardedApi) {
    rawApi = raw;
    guardedApi = raw?.workspace
      ? {
          ...raw,
          workspace: {
            ...raw.workspace,
            openDialog: async () => ((await mayLeaveFolder()) ? raw.workspace.openDialog() : null),
            openPath: async (path) =>
              path === state.workspace?.root || (await mayLeaveFolder())
                ? raw.workspace.openPath(path)
                : null,
          },
          github: raw.github && {
            ...raw.github,
            clone: async (spec) => ((await mayLeaveFolder()) ? raw.github.clone(spec) : null),
          },
        }
      : raw;
  }
  return guardedApi;
};

/** false when the user chose to stay because of unsaved files. */
async function mayLeaveFolder(): Promise<boolean> {
  const n = dirtyCount();
  return !n || confirmDialog(t('unsavedSwitch', { n }), { danger: true });
}

export interface Tab {
  path: string;
  name: string;
  dirty: boolean;
  /** Non-text file: shown as a message instead of an editor. */
  notice?: string;
  /** Shown in a read-only viewer instead of the editor: picture, hex dump or paged text. */
  viewer?: FileViewer;
  /** Bytes of the file, for viewer tabs. */
  size?: number;
}

export type FileViewer =
  | 'image'
  | 'hex'
  | 'large'
  | 'notebook'
  | 'design'
  | 'paint'
  | 'scene'
  | 'model'
  | 'gcode'
  | 'sketchup'
  | 'photo';

/** Fase 7 (mejora): G-code opens as its toolpaths, layer by layer (with a switch to the text). */
export const isGcodePath = (path: string): boolean => /\.(gcode|gco)$/i.test(path);

/** Fase 3 (plan de funciones): SVG files open in the design editor (a text model behind it). */
export const isSvgPath = (path: string): boolean => /\.svg$/i.test(path);
/** Layered drawings of the paint canvas. */
export const isPaintPath = (path: string): boolean => /\.zdraw$/i.test(path);
/** Fase 1D: photo editor projects (the photo, its adjustments and its layers). */
export const isPhotoProjectPath = (path: string): boolean => /\.zimg$/i.test(path);
/** Fase 6: Godot text scenes open as a node tree (with a switch to the text). */
export const isScenePath = (path: string): boolean => /\.tscn$/i.test(path);

/** Switches a tab between its viewer and the text editor (SVG: design ⇄ code). */
export function setTabViewer(path: string, viewer: FileViewer | undefined): void {
  setState((s) => ({
    tabs: s.tabs.map((tab) => {
      if (tab.path !== path) return tab;
      const { viewer: _old, ...rest } = tab;
      return viewer ? { ...rest, viewer } : rest;
    }),
  }));
}

/** Jupyter notebooks open in the notebook view (cells with their outputs). */
export const isNotebookPath = (path: string): boolean => /\.ipynb$/i.test(path);

/** Viewer tabs that save themselves (the notebook view): path -> save. */
const viewerSavers = new Map<string, () => Promise<void>>();
export function registerViewerSaver(path: string, fn: () => Promise<void>): () => void {
  viewerSavers.set(path, fn);
  return () => {
    if (viewerSavers.get(path) === fn) viewerSavers.delete(path);
  };
}
/** Files that changed on disk without a text editor model (the path may be absolute). */
const diskListeners = new Set<(path: string) => void>();
export function onDiskChange(fn: (path: string) => void): () => void {
  diskListeners.add(fn);
  return () => diskListeners.delete(fn);
}
/** Marks a viewer tab as having unsaved changes (or not). */
export function setTabDirty(path: string, dirty: boolean): void {
  if (state.tabs.some((x) => x.path === path && x.dirty !== dirty))
    setState((s) => ({
      tabs: s.tabs.map((tab) => (tab.path === path ? { ...tab, dirty } : tab)),
    }));
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|apng|jfif)$/i;
export const isImagePath = (path: string): boolean => IMAGE_EXT.test(path);

/** Picks the viewer of a file the text editor can't take (null = it is plain text). */
async function viewerFor(
  path: string,
  file: FileContent,
): Promise<{ viewer: FileViewer; size: number } | null> {
  if (isNotebookPath(path)) return { viewer: 'notebook', size: 0 };
  if (isPaintPath(path)) return { viewer: 'paint', size: 0 };
  if (isPhotoProjectPath(path)) return { viewer: 'photo', size: 0 };
  // Fase 7: meshes (STL, 3MF, glTF…) open in the 3D model viewer.
  if (isMeshPath(path)) return { viewer: 'model', size: 0 };
  if (isGcodePath(path)) return { viewer: 'gcode', size: 0 };
  // SketchUp: the thumbnail stored in the .skp, its version and "open in SketchUp".
  if (/\.skp$/i.test(path)) return { viewer: 'sketchup', size: 0 };
  if (!isImagePath(path) && !file.binary && !file.tooLarge) return null;
  const head = await api().workspace.readBytes(path, 0, 8000);
  if (isImagePath(path)) return { viewer: 'image', size: head.size };
  return { viewer: file.binary || head.bytes.includes(0) ? 'hex' : 'large', size: head.size };
}

export type Modal =
  | { kind: 'palette' }
  /** "Run task…": the detected tasks (tasks.json, package.json scripts…) in a quick pick. */
  | { kind: 'tasks' }
  | { kind: 'quickOpen' }
  /** B7: the palette on the symbols of the file ("@"). */
  | { kind: 'symbols' }
  | {
      kind: 'models';
      role?: AiRole;
      /** Picking for one chat (or a handoff) instead of changing the app-wide model. */
      pick?: { title: string; current: string | null; onPick: (ref: string | null) => void };
    }
  | { kind: 'providers'; focus?: string }
  | { kind: 'aiEdit' }
  | { kind: 'shortcuts' }
  | { kind: 'usage' }
  | { kind: 'security' }
  | { kind: 'scanner' }
  /** section: the page of the settings to open on (e.g. 'browser'). */
  | { kind: 'settings'; section?: string }
  | { kind: 'diff'; path: string; staged: boolean }
  | { kind: 'commit'; hash: string; subject: string }
  | { kind: 'clone' }
  | { kind: 'publish' }
  /** Plan and license (activate a key, see the trial). */
  | { kind: 'license' }
  /** A Pro feature was used on the free plan. */
  | { kind: 'upgrade'; feature: ProFeature }
  /** Before the first use: the questionnaire that sets the app up for the person. */
  | { kind: 'quiz' }
  /** First launch: a short guided setup. */
  | { kind: 'welcome' }
  /** First launch of a new version: what changed. */
  | { kind: 'whatsNew' }
  /** Ayuda → Acerca de → Licencias (FFmpeg GPL text and its source links). */
  | { kind: 'licenses' };

export interface State {
  workspace: WorkspaceInfo | null;
  tabs: Tab[];
  active: string | null;
  /**
   * B1 / 0B.1: the editor groups beside the main one, as a grid of columns (each one split
   * top to bottom), with text files that are tabs of the main group too; null = one editor.
   */
  split: EditorGrid | null;
  /** Which editor group has the keyboard: MAIN_GROUP (0) or the id of a side group. */
  editorFocus: number;
  sidebar:
    | 'explorer'
    | 'search'
    | 'git'
    | 'run'
    | 'vercel'
    | 'supabase'
    | 'gcloud'
    | 'mail'
    | 'watch'
    /** "Automatizar": scheduled tasks, "Mis bots" and the website widget. */
    | 'automations'
    /** "Más": integrations (Vercel, Supabase, Google Cloud, mail...) and tools, as a list. */
    | 'apps'
    /** Run and debug (launch configs, call stack, variables, watch, breakpoints). */
    | 'debug'
    /** Test Explorer (Vitest, Jest, Pytest). */
    | 'testing'
    /** Fase 2B (plan de funciones): Docker (containers, images, volumes, compose). */
    | 'docker'
    /** B6: extensions from Open VSX (themes, snippets, languages). */
    | 'extensions'
    /** Fase 5A (plan de funciones): Arduino / PlatformIO (build, upload, serial monitor). */
    | 'hardware'
    /** Fase 5B (plan de funciones): phones, emulators and phone app projects. */
    | 'mobile'
    /** Fase 6 (plan de funciones): games (Godot, web games, Unity / Unreal). */
    | 'games'
    /** Fase 7 (plan de funciones): CAD with OpenSCAD and 3D printing. */
    | 'cad'
    /** SketchUp (.skp): status, extension, thumbnails and the sketchup_* tools. */
    | 'sketchup'
    /** Fase 3 (plan de funciones): graphics studio (templates, new drawing, designs). */
    | 'graphics'
    /** Panel de Edición: takes the whole editor area (the chat stays beside it). */
    | 'design'
    | null;
  panelOpen: boolean;
  /** What the bottom panel shows. */
  panelView: 'terminal' | 'problems' | 'debug';
  /** One area takes the whole window: the side panel, the terminal or the editor/browser. */
  maximized: 'side' | 'panel' | 'editor' | null;
  chatOpen: boolean;
  modal: Modal | null;
  settings: Settings;
  models: ModelInfo[];
  modelErrors: { provider: string; error: string }[];
  cursor: { line: number; column: number };
  fsVersion: number;
  inputBox: { label: string; value: string; resolve: (v: string | null) => void } | null;
  /** Context attached to the next chat message (e.g. a terminal session or selection). */
  chatAttachments: ChatContext[];
  prefs: Prefs;
  /** Number of changed files in the git repository (activity bar badge). */
  gitChanges: number;
  /** Open chats (tabs of the chat panel); each one runs on its own, in parallel. */
  chats: ChatTab[];
  /** Chat shown in the (left) pane. */
  activeChat: string;
  /** Second chat shown side by side, or null. */
  chatSplit: string | null;
  /** Pane that receives a tab picked in the strip (0 left, 1 right). */
  chatFocus: 0 | 1;
  /** Chat whose history list is open. */
  chatHistoryFor: string | null;
  /** List of the open chats beside the conversation (grouped by folder). */
  chatList: boolean;
  /** Folders shown as projects in that list (also when none of their chats is open). */
  chatProjects: string[];
  /** Plan of this installation (until main answers, everything is allowed). */
  license: LicenseStatus;
  /** A new version (downloaded in the background, or to download). */
  update: { state: 'available' | 'ready'; version: string; url?: string } | null;
  /** A message from the app's owner (shown once). */
  notice: RemoteNotice | null;
  /** Remote control from a phone (Settings → Phone). */
  phone: PhoneStatus;
  /** WhatsApp Web in its tab (unread count, control from a chat). */
  whatsapp: WhatsAppStatus | null;
  /** The Watcher (always-on project reviewer). */
  watch: WatchStatus | null;
  /** "Automatizar": scheduled tasks, their runs and the user's bots. */
  automations: AutomationsStatus | null;
}

/** One chat of the panel. Its turns live in its own component; this is what the tabs show. */
export interface ChatTab {
  id: string;
  title: string;
  /** Saved conversation it continues (reopened on the next start). */
  conversationId?: string;
  /** Model of this chat ("provider/model"); null = the app default for the mode. */
  model: string | null;
  /** The agent runs (any mode but "ask"); kept in step with `mode`. */
  agent: boolean;
  /** Fase 3: ask / plan / agent / auto-approve. */
  mode: ChatMode;
  /** "Controlar la compu": the agent sees the screen and uses the mouse and keyboard without
   * asking each step. Not saved: it is off again after a restart. */
  computer?: boolean;
  /** "Tarea web": the browser works alone, only decisive steps ask. Not saved either. */
  webTask?: boolean;
  /** Folder this chat works in (absolute); undefined = the window's open folder. */
  folder?: string;
  /** Works in no folder at all (questions only): not even the window's open folder. */
  noFolder?: boolean;
  busy: boolean;
  /** An action of the AI waits for the user's approval. */
  waiting: boolean;
  /** Finished while the user was looking at another chat. */
  unread: boolean;
  /** Messages waiting for the current answer to end; each one is sent by itself in turn. */
  queued: string[];
  /**
   * The message the chat is working on, kept until its answer ends: still set on the next start
   * means the app (or the computer) went off mid-task, and the chat continues it by itself.
   */
  resume?: string;
  /** Sent (or put in the box) once the chat opens: a handoff or a task from elsewhere. */
  initial?: { prompt: string; context?: ChatContext[]; send: boolean };
  /** "Mis bots": the bot this chat talks as (id). */
  bot?: string;
}

let state: State = {
  workspace: null,
  tabs: [],
  active: null,
  split: null,
  editorFocus: 0,
  sidebar: 'explorer',
  panelOpen: false,
  panelView: 'terminal',
  maximized: null,
  chatOpen: true,
  modal: null,
  settings: {
    defaultModel: null,
    roles: {},
    localOnly: false,
    theme: 'dark',
    todayUsd: 0,
    version: '',
    intro: false,
  },
  models: [],
  modelErrors: [],
  cursor: { line: 1, column: 1 },
  fsVersion: 0,
  inputBox: null,
  chatAttachments: [],
  prefs: DEFAULT_PREFS,
  gitChanges: 0,
  // Filled from the last session at the end of this module (see restoreChats).
  chats: [],
  activeChat: '',
  chatSplit: null,
  chatFocus: 0,
  chatHistoryFor: null,
  chatList: false,
  chatProjects: [],
  license: {
    plan: 'open',
    features: PRO_FEATURES,
    billing: false,
    buyUrl: BUY_URL,
    free: FREE_FEATURES,
  },
  update: null,
  notice: null,
  phone: { running: false, phones: 0 },
  whatsapp: null,
  watch: null,
  automations: null,
};

const listeners = new Set<() => void>();
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const l of listeners) l();
}
export function getState(): State {
  return state;
}
/** Called after every state change (outside React). */
export function subscribeStore(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Equal when both hold the same own values (one level deep). For selectors that build an object or a list. */
export function shallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
      return false;
  }
  return true;
}
// One subscribe function for every component: React re-subscribes whenever it changes.
const subscribeReact = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/**
 * Reads a piece of the state and redraws only when it changes. `isEqual` decides what "changes"
 * means: pass `shallow` when the selector builds a new object or list each time.
 */
export function useStore<T>(
  select: (s: State) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  // The last result, handed back while `isEqual` says the new one is the same.
  const last = useRef<{ value: T } | null>(null);
  return useSyncExternalStore(subscribeReact, () => {
    const next = select(state);
    const prev = last.current;
    if (prev && isEqual(prev.value, next)) return prev.value;
    last.current = { value: next };
    return next;
  });
}

/** A plain notice (polite). The stack lives in ui/Toast; <ToastViewport /> draws it. */
export function toast(message: string): void {
  pushToast(message, { kind: 'info' });
}
/** A failure: announced at once and kept on screen longer. */
export function toastError(message: string): void {
  pushToast(message, { kind: 'error' });
}
/** Something that went well. */
export function toastOk(message: string): void {
  pushToast(message, { kind: 'ok' });
}

/** Promise-based text input (Electron does not implement window.prompt). */
export function askText(label: string, value = ''): Promise<string | null> {
  return new Promise((resolve) => setState({ inputBox: { label, value, resolve } }));
}

// ---------------- open documents (Monaco models) ----------------

interface Doc {
  model: monaco.editor.ITextModel;
  savedVersion: number;
  /** Fingerprint of the text last read from or written to disk (see syncOpenFiles). */
  disk?: string;
  viewState: monaco.editor.ICodeEditorViewState | null;
  /** Where the cursor was when the tab was restored from the last session (see restoreTabs). */
  cursor?: { line: number; column: number };
}
const docs = new Map<string, Doc>();
let editor: monaco.editor.IStandaloneCodeEditor | null = null;

export function attachEditor(e: monaco.editor.IStandaloneCodeEditor | null): void {
  editor = e;
}
/** The main editor (the breadcrumbs describe its file, whichever group has the focus). */
export function getMainEditor(): monaco.editor.IStandaloneCodeEditor | null {
  return editor;
}
/** B1 / 0B.1: the editors of the side groups, by group id, while they are open. */
const sideEditors = new Map<number, monaco.editor.IStandaloneCodeEditor>();
export function attachSideEditor(id: number, e: monaco.editor.IStandaloneCodeEditor | null): void {
  if (e) sideEditors.set(id, e);
  else sideEditors.delete(id);
}
/** The side group that has the keyboard, if one does. */
function focusedGroup() {
  return state.editorFocus === MAIN_GROUP ? undefined : findGroup(state.split, state.editorFocus);
}
/** The editor the user is working in: the side one with the focus, else the main one. */
export function getEditor(): monaco.editor.IStandaloneCodeEditor | null {
  const g = focusedGroup();
  return (g && sideEditors.get(g.id)) || editor;
}
/** The file of the editor group that has the focus (commands like save and close act on it). */
export function focusedPath(): string | null {
  return focusedGroup()?.active ?? state.active;
}
/** True while a side group (not the main one) has the keyboard. */
export function sideFocused(s: State = state): boolean {
  return s.editorFocus !== MAIN_GROUP && !!findGroup(s.split, s.editorFocus);
}
/** Width share of the main group the first time the editor is split (what B1 saved). */
function readSplitRatio(): number {
  try {
    const raw = localStorage.getItem('zx.editorSplitRatio');
    return clampRatio(raw === null ? undefined : Number(raw));
  } catch {
    return clampRatio(undefined);
  }
}
/** Groups resized (a divider dragged): the sizes are saved with the folder's tabs. */
export function setEditorGrid(split: EditorGrid | null): void {
  if (split !== state.split) setState((s) => withFocus(split, s.editorFocus));
}
/** A file a side group can show: open as text (a document), not a viewer-only tab. */
const canSplit = (path: string): boolean => docs.has(path);

/** The focus after the grid changed: the group asked for, else the main one when it is gone. */
function withFocus(split: EditorGrid | null, focus: number): Pick<State, 'split' | 'editorFocus'> {
  return { split, editorFocus: findGroup(split, focus) ? focus : MAIN_GROUP };
}

/**
 * Opens a text file (default: the one in front) in a new group beside (right) or under
 * (down) the group with the focus, and focuses it. The first split uses the width B1 saved.
 */
export function splitEditor(
  dir: SplitDir,
  path = focusedPath(),
  from = state.editorFocus,
): boolean {
  if (!path || !canSplit(path)) return false;
  const first = !state.split;
  const source = findGroup(state.split, from) ? from : MAIN_GROUP;
  const split = gridSplit(state.split, source, dir, path);
  const { id } = split;
  let { grid } = split;
  if (first) {
    const r = readSplitRatio();
    grid = { main: r, columns: grid.columns.map((c) => ({ ...c, size: 1 - r })) };
  }
  setState(withFocus(grid, id));
  return true;
}
/**
 * "Open to the side": the file (default: the one in front) in the group right of the one with
 * the focus (or under it when there is none to the right), or a new group when there is none.
 */
export function openToSide(path = focusedPath()): boolean {
  if (!path || !canSplit(path)) return false;
  const from = findGroup(state.split, state.editorFocus) ? state.editorFocus : MAIN_GROUP;
  const next =
    gridNeighbour(state.split, from, 'right') ?? gridNeighbour(state.split, from, 'down');
  if (next !== null && next !== MAIN_GROUP) return openInGroup(next, path);
  return splitEditor('right', path, from);
}
/** Opens a file in a side group that is already there (or puts it in front). */
export function openInGroup(id: number, path: string): boolean {
  if (!state.split || !canSplit(path) || !findGroup(state.split, id)) return false;
  setState(withFocus(gridOpen(state.split, id, path), id));
  return true;
}
export function activateSide(id: number, path: string): void {
  setState((s) => withFocus(gridActivate(s.split, id, path), id));
}
/** Closes one file of a side group (the document stays open in the main group). */
export function closeSideTab(id: number, path: string): void {
  setState((s) => withFocus(gridClose(s.split, id, path), s.editorFocus));
}
/** Closes one side group, or (no id) every side group. */
export function closeSide(id?: number): void {
  if (id === undefined) return setState({ split: null, editorFocus: MAIN_GROUP });
  setState((s) => withFocus(gridCloseGroup(s.split, id), s.editorFocus));
}
export function focusEditorGroup(group: number): void {
  if (state.editorFocus !== group) setState({ editorFocus: group });
}
/** Moves the keyboard to the group in that direction. */
export function focusGroupToward(dir: 'left' | 'right' | 'up' | 'down'): boolean {
  const next = gridNeighbour(state.split, state.editorFocus, dir);
  if (next === null) return false;
  setState({ editorFocus: next });
  (next === MAIN_GROUP ? editor : sideEditors.get(next))?.focus();
  return true;
}
/**
 * 0B.1: a tab dragged from one group to another (`to`, at `index` of its tabs) or onto the
 * edge of a group (`dir`: a new group there). Tabs dragged out of the main group stay there.
 * Viewer tabs (images, the browser…) only live in the main group: false for them.
 */
export function dropTab(
  path: string,
  from: number,
  to: number,
  opts: { index?: number; dir?: SplitDir } = {},
): boolean {
  if (!canSplit(path)) return false;
  if (opts.dir) {
    const { grid, id } = gridMoveToNew(state.split, path, from, to, opts.dir);
    setState(withFocus(grid, id));
    return true;
  }
  if (!state.split || from === to) return false;
  setState(withFocus(gridMove(state.split, path, from, to, opts.index), to));
  if (to === MAIN_GROUP) activate(path);
  return true;
}
/** A tab that can be shown in a side group (a text file, not a viewer). */
export function canOpenInGroup(path: string): boolean {
  return canSplit(path);
}
/** A tab of a side group dragged to another place of its bar. */
export function moveSideTab(id: number, path: string, index: number): void {
  if (state.split && findGroup(state.split, id))
    setState(withFocus(gridOpen(state.split, id, path, index), id));
}
/** The side groups that show a file. */
export function groupsWith(path: string): number[] {
  return gridGroups(state.split)
    .filter((g) => g.paths.includes(path))
    .map((g) => g.id);
}
/** Drops from the side groups the files whose document is gone. */
function pruneSide(): void {
  if (!state.split) return;
  const split = gridPrune(state.split, canSplit);
  if (split !== state.split) setState((s) => withFocus(split, s.editorFocus));
}
export function getDoc(path: string): Doc | undefined {
  return docs.get(path);
}

function updateDirty(path: string): void {
  const d = docs.get(path);
  if (!d) return;
  const dirty = d.model.getAlternativeVersionId() !== d.savedVersion;
  setState((s) => ({
    tabs: s.tabs.map((tab) => (tab.path === path && tab.dirty !== dirty ? { ...tab, dirty } : tab)),
  }));
}

/** Files being read right now: a second open of the same file waits for the first one. */
const opening = new Map<string, Promise<void>>();

export async function openFile(
  path: string,
  position?: { line: number; column: number },
): Promise<void> {
  const pending = opening.get(path);
  if (pending) await pending.catch(() => undefined);
  else if (!docs.has(path) && !state.tabs.some((tab) => tab.path === path)) {
    const load = loadTab(path).finally(() => opening.delete(path));
    opening.set(path, load);
    await load;
  }
  activate(path);
  if (position && editor) {
    requestAnimationFrame(() => {
      editor?.setPosition({ lineNumber: position.line, column: position.column });
      editor?.revealLineInCenter(position.line);
      editor?.focus();
    });
  }
}

async function loadTab(path: string): Promise<void> {
  const name = path.split('/').pop() ?? path;
  if (isSettingsTab(path)) {
    await settingsSchemaReady();
    createDoc(path, await api().app.settingsJson());
    setState((s) => ({ tabs: [...s.tabs, { path, name, dirty: false }] }));
    return;
  }
  const virtual = virtualDocs.get(path);
  if (virtual) {
    createDoc(path, await virtual.load());
    setState((s) => ({ tabs: [...s.tabs, { path, name, dirty: false }] }));
    return;
  }
  {
    const file =
      isImagePath(path) ||
      isNotebookPath(path) ||
      isPaintPath(path) ||
      isPhotoProjectPath(path) ||
      isMeshPath(path) ||
      isGcodePath(path) ||
      /\.skp$/i.test(path)
        ? { content: '', binary: true, tooLarge: false }
        : await api().workspace.readFile(path);
    const view = await viewerFor(path, file).catch(() => null);
    if (view) {
      setState((s) => ({
        tabs: [...s.tabs, { path, name, dirty: false, ...view }],
        active: path,
      }));
      return;
    }
    if (file.binary || file.tooLarge) {
      setState((s) => ({
        tabs: [
          ...s.tabs,
          { path, name, dirty: false, notice: t(file.binary ? 'binary' : 'tooLarge') },
        ],
        active: path,
      }));
      return;
    }
    createDoc(path, file.content);
    setState((s) => ({
      tabs: [
        ...s.tabs,
        {
          path,
          name,
          dirty: false,
          ...(isSvgPath(path)
            ? { viewer: 'design' as const }
            : isScenePath(path)
              ? { viewer: 'scene' as const }
              : {}),
        },
      ],
    }));
  }
}

/**
 * Turns a large-file viewer tab into a normal, editable editor tab, reading the whole
 * file in slices (up to the 50 MB the save channel accepts).
 */
export const MAX_EDITABLE = 50 * 1024 * 1024;
export async function openLargeInEditor(path: string): Promise<void> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (;;) {
    const { bytes, size } = await api().workspace.readBytes(path, offset, 8 * 1024 * 1024);
    if (size > MAX_EDITABLE) throw new Error(t('tooLarge'));
    parts.push(bytes);
    offset += bytes.length;
    if (bytes.length === 0 || offset >= size) break;
  }
  const content = await new Blob(parts).text();
  if (!docs.has(path)) createDoc(path, content);
  setState((s) => ({
    tabs: s.tabs.map((x) => (x.path === path ? { path, name: x.name, dirty: false } : x)),
    active: path,
  }));
}

/**
 * 0B.2: the tab of settings.json, the preferences as editable JSON. It is no file of the
 * folder: main gives its text and applies it on save, and the Settings screen and the tab
 * follow each other. (A workspace path never has a ':', so it cannot clash with a file.)
 */
export const SETTINGS_TAB = 'zinarix:/settings.json';
export const isSettingsTab = (path: string): boolean => path === SETTINGS_TAB;
/** Uri of its model (a function: the tests mock monaco). */
const settingsUri = () => monaco.Uri.parse('zinarix-settings:/settings.json');
const SETTINGS_SCHEMA_URI = 'zinarix://schemas/settings.json';

let settingsSchema: Promise<void> | undefined;
/** Hands Monaco's JSON language the schema of settings.json (validation, hover, completion). */
function settingsSchemaReady(): Promise<void> {
  return (settingsSchema ??= api()
    .app.settingsSchema()
    .then((schema) => {
      const json = monaco.json.jsonDefaults;
      const others = (json.diagnosticsOptions.schemas ?? []).filter(
        (x) => x.uri !== SETTINGS_SCHEMA_URI,
      );
      json.setDiagnosticsOptions({
        ...json.diagnosticsOptions,
        validate: true,
        schemas: [
          ...others,
          { uri: SETTINGS_SCHEMA_URI, fileMatch: [settingsUri().toString()], schema },
        ],
      });
    })
    .catch(() => {
      settingsSchema = undefined;
    }));
}
/**
 * 0B.3: other tabs that are no file of the folder (keybindings.json): who owns one gives the
 * Uri of its model, its text and what saving does (false = refused, the tab stays dirty).
 */
export interface VirtualDoc {
  uri: () => monaco.Uri;
  load: () => Promise<string>;
  save: (text: string) => Promise<boolean>;
}
const virtualDocs = new Map<string, VirtualDoc>();
export function registerVirtualDoc(path: string, doc: VirtualDoc): void {
  virtualDocs.set(path, doc);
}
/** The text of a virtual tab changed elsewhere: shown, unless the tab has edits not saved. */
export function refreshVirtualDoc(path: string, text: string): void {
  const d = docs.get(path);
  if (!d || d.model.isDisposed() || d.model.getValue() === text) return;
  if (state.tabs.find((x) => x.path === path)?.dirty) return;
  d.model.pushEditOperations([], [{ range: d.model.getFullModelRange(), text }], () => null);
  d.savedVersion = d.model.getAlternativeVersionId();
  updateDirty(path);
}

/** Opens settings.json in the editor (Preferencias: abrir settings.json). */
export async function openSettingsJson(): Promise<void> {
  setState({ modal: null });
  await openFile(SETTINGS_TAB);
}

/**
 * The Settings screen (or another window) changed the preferences: the settings.json tab
 * shows them, unless it has edits of its own not saved yet (those win when saved).
 */
async function syncSettingsDoc(): Promise<void> {
  const d = docs.get(SETTINGS_TAB);
  if (!d || state.tabs.find((x) => x.path === SETTINGS_TAB)?.dirty) return;
  const text = await api().app.settingsJson();
  if (d.model.isDisposed() || d.model.getValue() === text) return;
  if (state.tabs.find((x) => x.path === SETTINGS_TAB)?.dirty) return;
  d.model.pushEditOperations([], [{ range: d.model.getFullModelRange(), text }], () => null);
  d.savedVersion = d.model.getAlternativeVersionId();
  updateDirty(SETTINGS_TAB);
}

/** Saving the settings.json tab: main validates and applies it; nothing changes on an error. */
async function saveSettingsJson(text: string): Promise<boolean> {
  const r = await api().app.setSettingsJson(text);
  if (!r.ok) {
    toastError(`settings.json: ${r.errors.join(' · ')}`);
    return false;
  }
  setState({ prefs: r.prefs });
  applyPrefsToDocument();
  void syncChrome();
  return true;
}

function createDoc(path: string, content: string): void {
  {
    const uri = isSettingsTab(path)
      ? settingsUri()
      : (virtualDocs.get(path)?.uri() ?? monaco.Uri.from({ scheme: 'file', path: `/${path}` }));
    const model =
      monaco.editor.getModel(uri) ?? monaco.editor.createModel(content, languageFor(path), uri);
    docs.set(path, {
      model,
      savedVersion: model.getAlternativeVersionId(),
      viewState: null,
      disk: textFingerprint(content),
    });
    let autoSave: ReturnType<typeof setTimeout> | undefined;
    model.onDidChangeContent(() => {
      updateDirty(path);
      if (!state.prefs.autoSave) return;
      clearTimeout(autoSave);
      autoSave = setTimeout(() => {
        if (docs.get(path)?.model === model && state.tabs.some((x) => x.path === path && x.dirty))
          void save(path, false);
      }, 1000);
    });
  }
}

/** Pseudo-path of the built-in browser tab (never a real file: real paths have no "::"). */
export const BROWSER_TAB = '::browser';

/** Pseudo-path of the full-page security section. */
export const SECURITY_TAB = '::security';

export function openSecurityTab(): void {
  if (!state.tabs.some((x) => x.path === SECURITY_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: SECURITY_TAB, name: t('secTab'), dirty: false }],
    }));
  activate(SECURITY_TAB);
}

/** Pseudo-path of the component gallery (Redesign F1.4.11, only for developers). */
export const GALLERY_TAB = '::gallery';

export function openGalleryTab(): void {
  if (!state.tabs.some((x) => x.path === GALLERY_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: GALLERY_TAB, name: t('galTitle'), dirty: false }],
    }));
  activate(GALLERY_TAB);
}

/** Pseudo-path of the developer panel (Rediseño F7.4.1): only while prefs.devMode is on. */
export const DEV_TAB = '::dev';

export function openDevTab(): void {
  if (!state.prefs.devMode) return;
  if (!state.tabs.some((x) => x.path === DEV_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: DEV_TAB, name: tdev('title'), dirty: false }],
    }));
  activate(DEV_TAB);
}

/**
 * Pseudo-path of the diagnostic bundle's content (Rediseño F7.4.9, "Ver contenido"): a
 * read-only view of the JSON, only while prefs.devMode is on. Not kept with the session.
 */
export const DEV_BUNDLE_TAB = '::dev-bundle';

export function openDevBundleTab(): void {
  if (!state.prefs.devMode) return;
  if (!state.tabs.some((x) => x.path === DEV_BUNDLE_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: DEV_BUNDLE_TAB, name: 'zinarix-diagnostico.json', dirty: false }],
    }));
  activate(DEV_BUNDLE_TAB);
}

/** Pseudo-path of the WhatsApp Web tab. */
export const WHATSAPP_TAB = '::whatsapp';

export function openWhatsAppTab(): void {
  if (!state.tabs.some((x) => x.path === WHATSAPP_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: WHATSAPP_TAB, name: 'WhatsApp', dirty: false }],
    }));
  activate(WHATSAPP_TAB);
}

/** Pseudo-path of the model Playground tab (Fase 9). */
export const PLAYGROUND_TAB = '::playground';

/** Opens the Playground tab, on Build when asked. */
export function openPlaygroundTab(mode?: 'single' | 'compare' | 'build'): void {
  if (!state.tabs.some((x) => x.path === PLAYGROUND_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: PLAYGROUND_TAB, name: 'Playground', dirty: false }],
    }));
  activate(PLAYGROUND_TAB);
  // The pane listens for this (it may mount in this same tick).
  if (mode)
    setTimeout(
      () => window.dispatchEvent(new CustomEvent('zx-playground-mode', { detail: mode })),
      0,
    );
}

/** Pseudo-path of the "Agentes" board (Fase 1.1c). */
export const AGENTS_TAB = '::agents';

/** Opens the "Agentes" board (Ctrl+Shift+A): every agent of every window, by column. */
export function openAgentsTab(): void {
  if (!state.tabs.some((x) => x.path === AGENTS_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: AGENTS_TAB, name: t('agentsTab'), dirty: false }],
    }));
  activate(AGENTS_TAB);
}

/** Pseudo-path of the project graph (Fase 2.1c). */
export const GRAPH_TAB = '::graph';

/** Opens the project graph: modules and imports of the open folder, click a file to open it. */
export function openGraphTab(): void {
  if (!state.tabs.some((x) => x.path === GRAPH_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: GRAPH_TAB, name: t('graphTab'), dirty: false }],
    }));
  activate(GRAPH_TAB);
}

/** Pseudo-path of the context collections panel (Fase 2.3). */
export const COLLECTIONS_TAB = '::collections';

/** Opens the context collections panel (.zinarix/collections of the open folder). */
export function openCollectionsTab(): void {
  if (!state.tabs.some((x) => x.path === COLLECTIONS_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: COLLECTIONS_TAB, name: t('collectionsTab'), dirty: false }],
    }));
  activate(COLLECTIONS_TAB);
}

export function openBrowserTab(): void {
  if (!state.tabs.some((x) => x.path === BROWSER_TAB))
    setState((s) => ({
      tabs: [...s.tabs, { path: BROWSER_TAB, name: t('browser'), dirty: false }],
    }));
  activate(BROWSER_TAB);
}

export function activate(path: string | null): void {
  const prev = state.active && docs.get(state.active);
  if (prev && editor) prev.viewState = editor.saveViewState();
  lastActivated = path;
  setState({ active: path });
}

const savedListeners = new Set<(path: string) => void>();

/** Called after a file of the editor is written to disk (Test Explorer's "run on save"). */
export function onSaved(fn: (path: string) => void): () => void {
  savedListeners.add(fn);
  return () => savedListeners.delete(fn);
}

/** Saves a tab; false when nothing was saved (no tab, or a settings.json that does not validate). */
export async function save(path = focusedPath(), format = true): Promise<boolean> {
  if (!path) return false;
  const d = docs.get(path);
  if (!d) {
    await viewerSavers.get(path)?.();
    return true;
  }
  // Format on save works on the visible editor (Monaco formatters need a view).
  const view = [getEditor(), editor, ...sideEditors.values()].find(
    (e) => e?.getModel() === d.model,
  );
  if (format && state.prefs.formatOnSave && view) {
    await view
      .getAction('editor.action.formatDocument')
      ?.run()
      .catch(() => undefined);
  }
  const text = d.model.getValue();
  const virtual = virtualDocs.get(path);
  if (isSettingsTab(path)) {
    if (!(await saveSettingsJson(text))) return false;
  } else if (virtual) {
    if (!(await virtual.save(text))) return false;
  } else await api().workspace.writeFile(path, text);
  d.disk = textFingerprint(text);
  d.savedVersion = d.model.getAlternativeVersionId();
  updateDirty(path);
  lspSaved(path);
  for (const fn of savedListeners) fn(path);
  return true;
}

export async function saveAll(): Promise<void> {
  for (const tab of state.tabs) if (tab.dirty) await save(tab.path);
}

export async function closeTab(path?: string | null): Promise<void> {
  // No path = the shortcut: in the side group it closes that group's file only.
  const side = path === undefined ? focusedGroup() : undefined;
  if (side) return closeSideTab(side.id, side.active);
  path ??= state.active;
  if (!path) return;
  const tab = state.tabs.find((x) => x.path === path);
  if (tab?.dirty) {
    if (!(await confirmDialog(t('unsavedClose', { name: tab.name }), { danger: true }))) return;
    // Closed meanwhile (another way, while the question was open).
    if (!state.tabs.some((x) => x.path === path)) return;
  }
  const d = docs.get(path);
  d?.model.dispose();
  docs.delete(path);
  pruneSide();
  const idx = state.tabs.findIndex((x) => x.path === path);
  const tabs = state.tabs.filter((x) => x.path !== path);
  const next =
    state.active === path ? (tabs[Math.min(idx, tabs.length - 1)]?.path ?? null) : state.active;
  setState({ tabs });
  activate(next);
}

/** Rediseño F3.2.3: puts a tab at `toIndex` of the bar (dragged, or Ctrl+Shift+PageUp/Down). */
export function moveTab(path: string, toIndex: number): void {
  const from = state.tabs.findIndex((x) => x.path === path);
  const to = Math.max(0, Math.min(toIndex, state.tabs.length - 1));
  if (from < 0 || to === from) return;
  const tabs = state.tabs.slice();
  tabs.splice(to, 0, ...tabs.splice(from, 1));
  // The open-tabs session saves the new order (persistTabs runs on every change of `tabs`).
  setState({ tabs });
}

/** Keeps open tabs pointing at the right files after a rename in the explorer. */
export async function renamePath(from: string, to: string): Promise<void> {
  const moved = state.tabs.filter((x) => x.path === from || x.path.startsWith(`${from}/`));
  if (!moved.length) return;
  const wasActive = state.active;
  // Unsaved edits travel with the tab: keep the text before the old model goes away.
  const unsaved = new Map<string, string>();
  for (const tab of moved) {
    const d = docs.get(tab.path);
    if (d) {
      if (tab.dirty) unsaved.set(tab.path, d.model.getValue());
      d.model.dispose();
      docs.delete(tab.path);
    }
  }
  setState((s) => ({ tabs: s.tabs.filter((x) => !moved.includes(x)) }));
  pruneSide();
  const target = (p: string) => to + p.slice(from.length);
  for (const tab of moved) {
    const next = target(tab.path);
    await openFile(next).catch(() => undefined);
    const text = unsaved.get(tab.path);
    const d = docs.get(next);
    if (text !== undefined && d && d.model.getValue() !== text) d.model.setValue(text);
  }
  const keep = wasActive && moved.some((x) => x.path === wasActive) ? target(wasActive) : wasActive;
  if (keep && state.tabs.some((x) => x.path === keep)) activate(keep);
}

/** Re-reads a file changed outside the editor (e.g. by the agent) into its open tab. */
export async function reloadFromDisk(path: string): Promise<void> {
  const d = docs.get(path);
  if (!d) {
    for (const fn of diskListeners) fn(path);
    return;
  }
  const tab = state.tabs.find((x) => x.path === path);
  if (tab?.dirty) {
    toast(t('diskChangedDirty', { name: tab.name }));
    return;
  }
  try {
    const file = await api().workspace.readFile(path);
    if (file.binary || file.tooLarge) return;
    applyDiskText(path, d, file.content);
  } catch {
    // file deleted: leave the tab as is
  }
}

function applyDiskText(path: string, d: Doc, content: string): void {
  d.disk = textFingerprint(content);
  if (content === d.model.getValue()) return;
  d.model.pushEditOperations(
    [],
    [{ range: d.model.getFullModelRange(), text: content }],
    () => null,
  );
  d.savedVersion = d.model.getAlternativeVersionId();
  updateDirty(path);
}

/** Last time the "changed on disk, not reloaded" notice was shown for a tab. */
const dirtyWarned = new Map<string, number>();
let syncing: Promise<void> = Promise.resolve();

/**
 * The folder changed on disk (git checkout, a formatter, another program): open text tabs
 * follow it. A tab without unsaved changes takes the new text (undo brings the old one
 * back); one with unsaved changes is left alone and the user is told, once per minute at
 * most. Varen's own saves are told apart by the fingerprint of what it last wrote, so
 * typing right after a save does not raise the notice. `paths` limits the check to the
 * files that changed; without it every open tab is checked.
 */
export function syncOpenFiles(paths?: string[]): Promise<void> {
  const wanted = paths ? new Set(paths) : null;
  const run = async () => {
    for (const [path, d] of [...docs]) {
      if (wanted && !wanted.has(path)) continue;
      let content: string;
      try {
        const file = await api().workspace.readFile(path);
        if (file.binary || file.tooLarge) continue;
        content = file.content;
      } catch {
        continue; // deleted or unreadable: the tab keeps what it has
      }
      if (docs.get(path) !== d) continue; // closed or replaced while reading
      const tab = state.tabs.find((x) => x.path === path);
      const action = diskAction(d.disk, content, Boolean(tab?.dirty));
      if (action === 'reload') applyDiskText(path, d, content);
      else if (action === 'warn' && tab && mayWarn(dirtyWarned, path, Date.now()))
        toast(t('diskChangedDirty', { name: tab.name }));
    }
  };
  // One pass at a time: two overlapping passes could apply an older read over a newer one.
  syncing = syncing.then(run, run);
  return syncing;
}

/** Closes every tab without prompting (used when the workspace changes). */
export function resetDocs(): void {
  for (const d of docs.values()) d.model.dispose();
  docs.clear();
  setState((s) => {
    const tabs = s.tabs.filter(
      (x) =>
        x.path === BROWSER_TAB ||
        x.path === SECURITY_TAB ||
        x.path === DEV_TAB ||
        x.path === WHATSAPP_TAB ||
        x.path === PLAYGROUND_TAB ||
        x.path === AGENTS_TAB,
    );
    return { tabs, active: tabs[0]?.path ?? null, split: null, editorFocus: MAIN_GROUP };
  });
}

// ---------------- open tabs per folder (estudio, punto B4) ----------------

const TABS_KEY = 'zs.tabs';
/** The last tab the user (or a command) put in front; restoring tabs never overrides it. */
let lastActivated: string | null = null;
/** Above 0 while a folder is being switched or its tabs reopened: nothing is saved then. */
let tabsFrozen = 0;
let tabsSaved = '';

const isFileTab = (path: string) => !path.startsWith('::');

function tabCursor(path: string): { line: number; column: number } | undefined {
  const doc = docs.get(path);
  if (!doc) return undefined;
  const pos =
    path === state.active && editor?.getModel() === doc.model
      ? editor.getPosition()
      : doc.viewState?.cursorState[0]?.position;
  if (pos) return { line: pos.lineNumber, column: pos.column };
  return doc.cursor;
}

/** Saves the open file tabs of the current folder (with cursors) for the next time. */
export function persistTabs(): void {
  const root = state.workspace?.root;
  if (!root || tabsFrozen) return;
  try {
    const next = JSON.stringify(
      putSession(
        parseSessions(localStorage.getItem(TABS_KEY)),
        root,
        {
          tabs: state.tabs
            .filter((x) => isFileTab(x.path))
            .map((x) => ({ path: x.path, ...tabCursor(x.path) })),
          active: state.active && isFileTab(state.active) ? state.active : null,
          split: state.split,
        },
        Date.now(),
      ),
    );
    // The time stamp changes every call: compare what matters.
    const key = next.replace(/"at":[0-9]+/g, '');
    if (key === tabsSaved) return;
    tabsSaved = key;
    localStorage.setItem(TABS_KEY, next);
  } catch {
    // storage unavailable: the tabs simply do not come back
  }
}

/** Reopens the tabs a folder had the last time. Files that no longer exist are skipped. */
async function restoreTabs(root: string): Promise<void> {
  let session;
  try {
    session = parseSessions(localStorage.getItem(TABS_KEY))[root];
  } catch {
    return;
  }
  if (!session) return;
  tabsFrozen++;
  lastActivated = null;
  try {
    for (const tab of session.tabs) {
      if (state.workspace?.root !== root) return;
      // Two restores can run at once (the folder given at start arrives both as the window's
      // folder and as a 'workspace' event): a file the other one is loading is not loaded twice.
      const pending = opening.get(tab.path);
      if (pending) {
        await pending.catch(() => undefined);
        continue;
      }
      if (docs.has(tab.path) || state.tabs.some((x) => x.path === tab.path)) continue;
      const load = loadTab(tab.path).finally(() => opening.delete(tab.path));
      opening.set(tab.path, load);
      await load.catch(() => undefined);
      const doc = docs.get(tab.path);
      if (doc && tab.line) doc.cursor = { line: tab.line, column: tab.column ?? 1 };
    }
    if (state.workspace?.root !== root) return;
    // A file opened meanwhile (dropped on the window, a link in the chat) stays in front.
    const front =
      lastActivated ??
      (session.active && state.tabs.some((x) => x.path === session.active)
        ? session.active
        : (state.tabs.find((x) => isFileTab(x.path))?.path ?? state.active));
    if (front !== state.active) setState({ active: front });
    // B1 / 0B.1: the side groups come back, with their sizes, holding the files that could
    // be reopened as text (a group left with none goes away).
    if (session.split && !state.split) {
      const split = parseGrid(session.split, canSplit);
      if (split) setState({ split });
    }
  } finally {
    tabsFrozen--;
    persistTabs();
  }
}

{
  let seenTabs: Tab[] | null = null;
  let seenActive: string | null = null;
  let seenSplit: EditorGrid | null = null;
  subscribeStore(() => {
    if (state.tabs === seenTabs && state.active === seenActive && state.split === seenSplit) return;
    seenTabs = state.tabs;
    seenActive = state.active;
    seenSplit = state.split;
    persistTabs();
  });
  // Cursor moves do not change the store: save them when the window goes away.
  window.addEventListener('beforeunload', persistTabs);
}

/** Opens a folder or file dropped onto the window. */
export async function openDropped(path: string): Promise<void> {
  const r = await api().workspace.openPath(path);
  if (!r) return toast(t('dropInvalid'));
  // Switch workspace state here so the 'workspace' event cannot close the file we open next.
  switchWorkspace(r.workspace);
  if (r.file) await openFile(r.file);
}

/**
 * The window's open folder changed (or closed). The chats that were already working in the old
 * folder stay there (they get it as their own); the chat in front follows the window.
 */
export function switchWorkspace(next: WorkspaceInfo | null): void {
  const old = state.workspace?.root;
  if (old === next?.root) return setState({ workspace: next });
  // Last chance to save the cursors of the folder being left; then nothing is saved until
  // the new folder's tabs are back (closing the old tabs must not erase what was saved).
  persistTabs();
  tabsFrozen++;
  try {
    switchFolder(old, next);
  } finally {
    tabsFrozen--;
  }
  if (next) void restoreTabs(next.root);
}

/**
 * The folder the window already had when it loaded (a reload, a window opened on a folder):
 * nothing to switch, but its tabs come back. Frozen while the folder is set, or the empty
 * tab bar would be saved over the session that is about to be read.
 */
export function initWorkspace(ws: WorkspaceInfo | null): void {
  tabsFrozen++;
  try {
    setState({ workspace: ws });
  } finally {
    tabsFrozen--;
  }
  if (ws) void restoreTabs(ws.root);
}

function switchFolder(old: string | undefined, next: WorkspaceInfo | null): void {
  const focused = focusedChat();
  for (const c of state.chats) {
    if (c.folder || c.noFolder || c.id === focused || !old) continue;
    if (c.conversationId || c.busy) {
      updateChat(c.id, { folder: old });
      rememberProject(old);
    }
  }
  // An empty chat in front, tied to another folder, simply moves to the one just opened.
  const f = chatTab(focused);
  if (f?.folder && next && f.folder !== next.root && !f.conversationId && !f.busy)
    updateChat(f.id, { folder: undefined });
  resetDocs();
  setState(next ? { workspace: next, sidebar: 'explorer' } : { workspace: next });
}

/** Opening a chat that works in another folder opens that folder in the window too. */
async function followChat(id: string): Promise<void> {
  const folder = chatTab(id)?.folder;
  if (!folder || folder === state.workspace?.root) return;
  if (dirtyCount()) return toast(t('chatFolderUnsaved'));
  const r = await api().workspace.openPath(folder);
  if (r) switchWorkspace(r.workspace);
}

export function dirtyCount(): number {
  return state.tabs.filter((x) => x.dirty).length;
}

// ---------------- AI settings / models ----------------

export async function refreshSettings(): Promise<void> {
  setState({ settings: await api().ai.settings() });
}

export async function refreshModels(refresh = false): Promise<void> {
  const r = await api().ai.models(refresh);
  setState({ models: r.models, modelErrors: r.errors });
  if (!r.detected.length) return;
  // First local runtime and no model chosen yet: start with one of its models, so the chat is
  // ready to use instead of asking to pick a model.
  const first = getState().settings?.defaultModel ? null : firstRunModel(r.models, r.detected);
  if (first) await chooseModel(first).catch(() => {});
  toast(
    first && getState().settings?.defaultModel === first
      ? t('providersDetectedUsing', { list: r.detected.join(', '), model: first })
      : t('providersDetected', { list: r.detected.join(', ') }),
  );
}

export async function chooseModel(ref: string): Promise<void> {
  await api().ai.setDefaultModel(ref);
  await refreshSettings();
}

export function applyTheme(theme: ThemeId): void {
  // With high contrast asked by the system, paint hc-dark or hc-light; the saved theme stays.
  const shown = contrastTheme(theme, isDark(theme), state.prefs, readSystem());
  applyThemeColors(shown);
  void syncChrome(shown);
}

/**
 * Fase 18: gives main the colors of our title bar for − □ × and marks the page with the
 * material main applied (html[data-material]), so the bars are see-through only over it.
 */
export async function syncChrome(theme: ThemeId = state.settings.theme): Promise<void> {
  const css = getComputedStyle(document.documentElement);
  const bg = css.getPropertyValue('--activity').trim();
  const fg = css.getPropertyValue('--fg').trim();
  try {
    const st = await api().app.chrome({ bg, fg, dark: isDark(theme) });
    document.documentElement.dataset.chrome = st.kind;
    document.documentElement.dataset.material = st.material;
  } catch {
    document.documentElement.dataset.material = 'none';
  }
}

export async function setTheme(theme: ThemeId): Promise<void> {
  // Picking a built-in theme leaves the extension theme (B6).
  setExtThemeOverride(null);
  await api().ai.setTheme(theme);
  applyTheme(theme);
  setState((s) => ({ settings: { ...s.settings, theme } }));
}

export async function toggleTheme(): Promise<void> {
  await setTheme(isDark(state.settings.theme) ? 'light' : 'dark');
}

// ---------------- preferences ----------------

/** Redesign F1.5.2: writes the accessibility preferences on <html> and repaints the theme. */
function applyPrefsToDocument(): void {
  applyA11yPrefs(state.prefs);
  applyTheme(state.settings.theme);
}

export async function loadPrefs(): Promise<void> {
  setState({ prefs: await api().app.prefs() });
  void syncSettingsDoc();
  // The theme is painted by whoever loads the settings too (App), with these prefs already in.
  applyA11yPrefs(state.prefs);
  // reduceMotion 'system' and followSystemContrast follow the system while the app runs.
  watchSystem(applyPrefsToDocument);
}

export async function updatePrefs(patch: Partial<Prefs>): Promise<void> {
  setState((s) => ({ prefs: { ...s.prefs, ...patch } }));
  applyA11yPrefs(state.prefs);
  setState({ prefs: await api().app.setPrefs(patch) });
  void syncSettingsDoc();
  if (patch.followSystemContrast !== undefined) applyPrefsToDocument();
  else applyA11yPrefs(state.prefs);
  if (patch.uiZoom !== undefined || patch.windowEffects !== undefined) void syncChrome();
}

/** Refreshes the git badge (changed files) of the activity bar. */
export async function refreshGitBadge(): Promise<void> {
  if (!state.workspace) return setState({ gitChanges: 0 });
  try {
    const st = await api().git.status();
    setState({ gitChanges: st.files.length });
  } catch {
    setState({ gitChanges: 0 });
  }
}

/** Attaches context to the next chat message (replaces an attachment with the same source). */
export function attachToChat(ctx: ChatContext): void {
  setState((s) => ({
    chatOpen: true,
    chatAttachments: [...s.chatAttachments.filter((c) => c.source !== ctx.source), ctx],
  }));
}

let seq = 0;
export const newRequestId = (): string =>
  `r${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------------- chats (tabs of the chat panel) ----------------

const CHATS_KEY = 'zs.chats';
const LIST_KEY = 'zs.chatList';
const LAST_KEY = 'zs.lastConversation';
const AGENT_KEY = 'zs.agentMode';

function savedAgentMode(): boolean {
  try {
    return localStorage.getItem(AGENT_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveAgentMode(on: boolean): void {
  try {
    localStorage.setItem(AGENT_KEY, on ? 'on' : 'off');
  } catch {
    // storage unavailable: the mode just resets to agent on the next start
  }
}

const MODE_KEY = 'zs.chatMode';

/** The mode new chats start in (the last one the user picked). */
function savedChatMode(): ChatMode {
  try {
    return modeFrom(localStorage.getItem(MODE_KEY), savedAgentMode());
  } catch {
    return 'agent';
  }
}

export function saveChatMode(mode: ChatMode): void {
  saveAgentMode(usesAgent(mode));
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // storage unavailable: new chats start in agent mode
  }
}

/** A chat's mode, matching an explicit agent on/off (older callers only pass `agent`). */
function modeOf(patch: Partial<ChatTab>): ChatMode {
  if (isChatMode(patch.mode)) return patch.mode;
  const saved = savedChatMode();
  if (patch.agent === undefined) return saved;
  if (!patch.agent) return 'ask';
  return usesAgent(saved) ? saved : 'agent';
}

function savedChatList(): boolean {
  try {
    return localStorage.getItem(LIST_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Shows or hides the list of open chats beside the conversation. */
export function toggleChatList(): void {
  const on = !state.chatList;
  setState({ chatList: on, chatOpen: true });
  try {
    localStorage.setItem(LIST_KEY, on ? 'on' : 'off');
  } catch {
    // storage unavailable: the list just starts hidden next time
  }
}

const PROJECTS_KEY = 'zs.chatProjects';

function savedProjects(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 40) : [];
  } catch {
    return [];
  }
}

function saveProjects(list: string[]): void {
  setState({ chatProjects: list });
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable: projects show while their chats are open
  }
}

/** Keeps a folder in the projects of the chat list. */
export function rememberProject(folder: string | undefined): void {
  if (folder && !state.chatProjects.includes(folder)) saveProjects([...state.chatProjects, folder]);
}

/** Takes a project out of the chat list (its saved chats stay in the history). */
export function forgetProject(folder: string): void {
  saveProjects(state.chatProjects.filter((f) => f !== folder));
}

/** Folder a chat works in: its own, or the window's open folder. */
export function chatFolder(
  c: Pick<ChatTab, 'folder' | 'noFolder'> | undefined,
): string | undefined {
  if (c?.noFolder) return undefined;
  return c?.folder ?? state.workspace?.root;
}

const newChatId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function blankChat(patch: Partial<ChatTab> = {}): ChatTab {
  const mode = modeOf(patch);
  return {
    id: newChatId(),
    title: '',
    model: null,
    busy: false,
    waiting: false,
    unread: false,
    queued: [],
    ...patch,
    mode,
    agent: usesAgent(mode),
  };
}

/**
 * The first window of a session keeps its open chats across restarts; windows opened later
 * start with one empty chat (otherwise they would show the same conversations twice).
 */
const primaryWindow = new URLSearchParams(location.search).has('restore');

/** Open chats from the last session (or the last conversation of older versions). */
function restoreChats(): Pick<State, 'chats' | 'activeChat' | 'chatSplit' | 'chatFocus'> {
  if (!primaryWindow) {
    const first = blankChat();
    return { chats: [first], activeChat: first.id, chatSplit: null, chatFocus: 0 };
  }
  try {
    const raw = localStorage.getItem(CHATS_KEY);
    if (raw) {
      const v = JSON.parse(raw) as {
        tabs?: Partial<ChatTab>[];
        active?: string;
        split?: string | null;
      };
      const chats = (v.tabs ?? [])
        .filter((x) => typeof x.id === 'string')
        .slice(0, 12)
        .map((x) =>
          blankChat({
            id: x.id,
            title: String(x.title ?? ''),
            conversationId: typeof x.conversationId === 'string' ? x.conversationId : undefined,
            model: typeof x.model === 'string' ? x.model : null,
            agent: typeof x.agent === 'boolean' ? x.agent : savedAgentMode(),
            ...(isChatMode(x.mode) ? { mode: x.mode } : {}),
            folder: typeof x.folder === 'string' && x.folder ? x.folder : undefined,
            noFolder: x.noFolder === true || undefined,
            resume: typeof x.resume === 'string' && x.resume ? x.resume : undefined,
            bot: typeof x.bot === 'string' && x.bot ? x.bot : undefined,
          }),
        );
      if (chats.length) {
        const has = (id?: string | null) => Boolean(id && chats.some((c) => c.id === id));
        const active = has(v.active) ? v.active! : chats[0]!.id;
        const split = has(v.split) && v.split !== active ? v.split! : null;
        return { chats, activeChat: active, chatSplit: split, chatFocus: 0 };
      }
    }
  } catch {
    // unreadable: start with one empty chat
  }
  let last: string | undefined;
  try {
    last = localStorage.getItem(LAST_KEY) ?? undefined;
  } catch {
    last = undefined;
  }
  const first = blankChat({ conversationId: last });
  return { chats: [first], activeChat: first.id, chatSplit: null, chatFocus: 0 };
}

function persistChats(): void {
  if (!primaryWindow) return;
  try {
    localStorage.setItem(
      CHATS_KEY,
      JSON.stringify({
        tabs: state.chats.map((c) => ({
          id: c.id,
          title: c.title,
          conversationId: c.conversationId,
          model: c.model,
          agent: c.agent,
          mode: c.mode,
          folder: c.folder,
          noFolder: c.noFolder,
          resume: c.resume,
          bot: c.bot,
        })),
        active: state.activeChat,
        split: state.chatSplit,
      }),
    );
  } catch {
    // storage unavailable: chats are still saved in the history
  }
  syncResumeOnLogin();
}

let resumeOnLogin: boolean | null = null;
/** The app opens at login only while some chat has a task left halfway. */
function syncResumeOnLogin(): void {
  const on = state.chats.some((c) => c.resume);
  if (on === resumeOnLogin) return;
  resumeOnLogin = on;
  void api()
    .app.resumeOnLogin(on)
    .catch(() => {
      resumeOnLogin = null;
    });
}

/** The user closes the window on purpose: the chats it stops are not continued later. */
export function forgetResume(): void {
  if (!state.chats.some((c) => c.resume)) return;
  setState((s) => ({ chats: s.chats.map((c) => (c.resume ? { ...c, resume: undefined } : c)) }));
  persistChats();
}

export function chatTab(id: string): ChatTab | undefined {
  return state.chats.find((c) => c.id === id);
}

export function updateChat(id: string, given: Partial<ChatTab>): void {
  const cur = chatTab(id);
  if (!cur) return;
  // The mode and the agent switch always agree (older callers only send `agent`).
  let patch = given;
  if (isChatMode(given.mode)) patch = { ...given, agent: usesAgent(given.mode) };
  else if (given.agent !== undefined)
    patch = {
      ...given,
      mode: given.agent ? (usesAgent(cur.mode) ? cur.mode : 'agent') : 'ask',
    };
  const changed = (Object.keys(patch) as (keyof ChatTab)[]).some((k) => cur[k] !== patch[k]);
  if (!changed) return;
  setState((s) => ({ chats: s.chats.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  if (
    'title' in patch ||
    'conversationId' in patch ||
    'model' in patch ||
    'agent' in patch ||
    'mode' in patch ||
    'folder' in patch ||
    'noFolder' in patch ||
    'resume' in patch
  )
    persistChats();
}

/** The chat that receives prompts sent from elsewhere (menus, security center…). */
export function focusedChat(): string {
  return state.chatFocus === 1 && state.chatSplit ? state.chatSplit : state.activeChat;
}

export function isChatVisible(id: string): boolean {
  return id === state.activeChat || id === state.chatSplit;
}

/** Shows a chat: in the pane that has the focus, or where it already is. */
export function selectChat(id: string): void {
  if (!chatTab(id)) return;
  if (id === state.activeChat) setState({ chatFocus: 0 });
  else if (id === state.chatSplit) setState({ chatFocus: 1 });
  else if (state.chatFocus === 1 && state.chatSplit) setState({ chatSplit: id });
  else setState({ activeChat: id, chatFocus: 0 });
  updateChat(id, { unread: false });
  setState({ chatOpen: true });
  persistChats();
  void followChat(id);
}

// ---------------- plan (Pro features) ----------------

/**
 * A new plan: what it no longer includes closes (two chats side by side after the trial, a
 * removed key), so the free plan looks the same whether it was just set or restored.
 */
export function setLicense(license: LicenseStatus): void {
  setState(license.features.split ? { license } : { license, chatSplit: null, chatFocus: 0 });
}

export async function refreshLicense(): Promise<void> {
  try {
    setLicense(await api().license.status());
  } catch {
    // main not ready: keep the last known plan
  }
}

/** True when the plan includes the feature; otherwise explains it and offers Pro. */
export function requirePro(feature: ProFeature): boolean {
  const f = state.license.features;
  const ok =
    feature === 'chats'
      ? state.chats.length < f.maxChats
      : feature === 'split'
        ? f.split
        : f.windows;
  if (!ok) setState({ modal: { kind: 'upgrade', feature } });
  return ok;
}

/**
 * Opens a new chat next to the others; the running ones keep working. `always`: work handed
 * from one AI to another, or a prompt that must not be lost, never waits for a plan.
 */
export function newChat(patch: Partial<ChatTab> = {}, always = false): string {
  if (!always && !requirePro('chats')) return state.activeChat;
  const tab = blankChat(patch);
  rememberProject(tab.folder);
  setState((s) => ({ chats: [...s.chats, tab], chatHistoryFor: null }));
  selectChat(tab.id);
  return tab.id;
}

/**
 * Opens a new chat that runs at the same time as `from`: in the other pane when the plan has
 * split view (both answers in sight), otherwise as one more tab. Null when the plan said no.
 */
export function newParallelChat(from: string, patch: Partial<ChatTab>): string | null {
  if (!requirePro('chats')) return null;
  const tab = blankChat(patch);
  rememberProject(tab.folder);
  setState((s) => ({ chats: [...s.chats, tab], chatHistoryFor: null }));
  if (state.license.features.split) {
    if (from === state.chatSplit) setState({ activeChat: tab.id });
    else setState({ activeChat: from, chatSplit: tab.id });
  }
  selectChat(tab.id);
  return tab.id;
}

/**
 * Opens a new chat just for questions: chat mode (no tools), without changing the saved mode,
 * and in no folder (it does not see the open project).
 */
export function newQuestionChat(): string {
  return newChat({ agent: false, noFolder: true });
}

/** Asks for a folder and opens a new chat that works there (the window moves to it). */
export async function newChatInFolder(): Promise<string | null> {
  if (!requirePro('chats')) return null;
  const picked = await api().workspace.pickChatFolder();
  if (!picked) return null;
  return newChat({ folder: picked.path === state.workspace?.root ? undefined : picked.path });
}

/** Closes a chat (the caller has already stopped it if it was working). */
export function closeChat(id: string): void {
  const idx = state.chats.findIndex((c) => c.id === id);
  if (idx < 0) return;
  let chats = state.chats.filter((c) => c.id !== id);
  if (!chats.length) chats = [blankChat()];
  const others = chats.filter((c) => c.id !== state.chatSplit || id === state.chatSplit);
  const pick = () => (others[Math.min(idx, others.length - 1)] ?? chats[0]!).id;
  let { activeChat, chatSplit, chatFocus } = state;
  if (id === chatSplit) {
    chatSplit = null;
    chatFocus = 0;
  } else if (id === activeChat) {
    activeChat = pick();
    if (activeChat === chatSplit) {
      chatSplit = null;
      chatFocus = 0;
    }
  }
  setState({ chats, activeChat, chatSplit, chatFocus });
  persistChats();
  // Fase 1.1b: its card leaves the agents board (tests may have no agents API).
  void api()
    .agents?.forgetChat(id)
    .catch(() => undefined);
}

/** Two chats side by side (or back to one). */
export function toggleChatSplit(): void {
  if (!state.chatSplit && !requirePro('split')) return;
  if (state.chatSplit) {
    setState({ chatSplit: null, chatFocus: 0 });
  } else {
    const other = [...state.chats].reverse().find((c) => c.id !== state.activeChat);
    const id = other?.id ?? blankChat().id;
    if (!other) setState((s) => ({ chats: [...s.chats, blankChat({ id })] }));
    setState({ chatSplit: id, chatFocus: 1, chatOpen: true });
    updateChat(id, { unread: false });
  }
  persistChats();
}

export function runningChats(): number {
  return state.chats.filter((c) => c.busy).length;
}

state = {
  ...state,
  ...restoreChats(),
  chatList: savedChatList(),
  chatProjects: savedProjects(),
};

/** Makes one area fill the window, or puts the layout back if it already does. */
export function toggleMaximized(area: 'side' | 'panel' | 'editor'): void {
  // Rediseño F5.2.1: one cross-fade of the window instead of areas jumping.
  void withViewTransition(() =>
    setState((s) => ({ maximized: s.maximized === area ? null : area })),
  );
}
