import type { ExtSnippetData } from './devtools';
import type { Prefs, ThemeId } from './api';
import { UI_ZOOM_STEPS } from './api';
import { stripJsonc } from './jsonc';

/**
 * 4.5a: importing from another editor (VS Code, VS Code Insiders, VSCodium, Cursor, Windsurf and
 * the JetBrains IDEs). Everything here is pure: main/importEditors.ts finds the files, reads them
 * and hands their text to these functions, which turn them into what Zinarix uses (preferences,
 * keybindings.json rules, a theme, snippets and a list of extensions to look up in Open VSX).
 */

export type EditorId =
  'vscode' | 'vscode-insiders' | 'vscodium' | 'cursor' | 'windsurf' | 'jetbrains';

/** The VS Code family: where each keeps its User folder (under the app data folder) and extensions. */
export const VSCODE_FAMILY: readonly {
  id: Exclude<EditorId, 'jetbrains'>;
  label: string;
  /** Folder under %APPDATA% / ~/Library/Application Support / ~/.config. */
  dataDir: string;
  /** Folder under the home folder with the installed extensions. */
  extDir: string;
}[] = [
  { id: 'vscode', label: 'VS Code', dataDir: 'Code', extDir: '.vscode' },
  {
    id: 'vscode-insiders',
    label: 'VS Code Insiders',
    dataDir: 'Code - Insiders',
    extDir: '.vscode-insiders',
  },
  { id: 'vscodium', label: 'VSCodium', dataDir: 'VSCodium', extDir: '.vscode-oss' },
  { id: 'cursor', label: 'Cursor', dataDir: 'Cursor', extDir: '.cursor' },
  { id: 'windsurf', label: 'Windsurf', dataDir: 'Windsurf', extDir: '.windsurf' },
];

/** JetBrains products by the start of their config folder name ("IntelliJIdea2025.2"). */
export const JETBRAINS_PRODUCTS: readonly [prefix: string, label: string][] = [
  ['IntelliJIdea', 'IntelliJ IDEA Ultimate'],
  ['IdeaIC', 'IntelliJ IDEA Community'],
  ['PyCharmCE', 'PyCharm Community'],
  ['PyCharm', 'PyCharm'],
  ['WebStorm', 'WebStorm'],
  ['PhpStorm', 'PhpStorm'],
  ['GoLand', 'GoLand'],
  ['Rider', 'Rider'],
  ['CLion', 'CLion'],
  ['RubyMine', 'RubyMine'],
  ['RustRover', 'RustRover'],
  ['DataGrip', 'DataGrip'],
  ['DataSpell', 'DataSpell'],
  ['Aqua', 'Aqua'],
  ['AndroidStudio', 'Android Studio'],
];

/** "IntelliJIdea2025.2" → its product and version, or null for a folder that is not an IDE's. */
export function jetbrainsFolder(name: string): { label: string; version: string } | null {
  for (const [prefix, label] of JETBRAINS_PRODUCTS) {
    if (!name.startsWith(prefix)) continue;
    const version = name.slice(prefix.length);
    if (/^\d{4}\.\d+(\.\d+)?$/.test(version)) return { label, version };
  }
  return null;
}

/** Newest first: "2025.2" > "2025.1.3" > "2024.3". */
export function compareJbVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------
// JSON with comments (settings.json, keybindings.json and snippets are JSONC in VS Code)
// ------------------------------------------------------------------------------------------------

export function parseJsonc(text: string): unknown {
  const clean = stripJsonc(text.replace(/^﻿/, '')).trim();
  return clean ? JSON.parse(clean) : undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------------------------------------------
// Settings
// ------------------------------------------------------------------------------------------------

/** One preference the import changes: where it came from and the value it gets. */
export interface SettingChange {
  /** The other editor's name for it ("editor.fontSize", "FONT_SIZE"). */
  from: string;
  key: keyof Prefs;
  value: Prefs[keyof Prefs];
}

export interface SettingsImport {
  changes: SettingChange[];
  /** Settings of the other editor Zinarix has no equivalent for (or with a value it refuses). */
  skipped: string[];
}

/** VS Code's window.zoomLevel (each step is ×1.2) → the nearest interface zoom Zinarix offers. */
export function zoomLevelToPercent(level: number): number {
  const pct = 100 * 1.2 ** level;
  let best: number = UI_ZOOM_STEPS[0]!;
  for (const s of UI_ZOOM_STEPS) if (Math.abs(s - pct) < Math.abs(best - pct)) best = s;
  return best;
}

type Mapper = (v: unknown) => SettingChange['value'] | undefined;
const num: Mapper = (v) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined;
const bool: Mapper = (v) => (typeof v === 'boolean' ? v : undefined);
const text: Mapper = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** VS Code setting → Zinarix preference (and how its value changes). */
const VSCODE_SETTINGS: Record<string, [keyof Prefs, Mapper]> = {
  'editor.fontSize': ['fontSize', num],
  'editor.fontFamily': ['fontFamily', text],
  'editor.tabSize': ['tabSize', num],
  'editor.wordWrap': ['wordWrap', (v) => (typeof v === 'string' ? v !== 'off' : bool(v))],
  'editor.minimap.enabled': ['minimap', bool],
  'editor.lineNumbers': ['lineNumbers', (v) => (typeof v === 'string' ? v !== 'off' : undefined)],
  'editor.formatOnSave': ['formatOnSave', bool],
  'files.autoSave': ['autoSave', (v) => (typeof v === 'string' ? v !== 'off' : undefined)],
  'window.zoomLevel': [
    'uiZoom',
    (v) => (typeof v === 'number' && Number.isFinite(v) ? zoomLevelToPercent(v) : undefined),
  ],
  'editor.inlineSuggest.enabled': ['inlineCompletions', bool],
};

/** The keys of settings.json that only choose things handled elsewhere (theme, extensions). */
const VSCODE_HANDLED = new Set(['workbench.colorTheme', 'workbench.preferredDarkColorTheme']);

/**
 * settings.json of the VS Code family → the preferences it changes. `valid` checks one value with
 * Zinarix's own schema (prefsSchema), so nothing outside its ranges gets in.
 */
export function mapVscodeSettings(
  data: unknown,
  valid: (key: keyof Prefs, value: unknown) => boolean,
): SettingsImport {
  const changes: SettingChange[] = [];
  const skipped: string[] = [];
  if (!isObj(data)) return { changes, skipped };
  for (const [k, v] of Object.entries(data)) {
    if (VSCODE_HANDLED.has(k)) continue;
    const m = VSCODE_SETTINGS[k];
    const value = m ? m[1](v) : undefined;
    if (!m || value === undefined || !valid(m[0], value)) {
      skipped.push(k);
      continue;
    }
    // A later setting for the same preference wins (as in VS Code).
    const at = changes.findIndex((c) => c.key === m[0]);
    if (at >= 0) changes.splice(at, 1);
    changes.push({ from: k, key: m[0], value });
  }
  return { changes, skipped };
}

// ------------------------------------------------------------------------------------------------
// Minimal XML reading (JetBrains config files: flat <option name= value=/> lists)
// ------------------------------------------------------------------------------------------------

export function xmlUnescape(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (_m, e: string) => {
    const l = e.toLowerCase();
    if (l === 'quot') return '"';
    if (l === 'apos') return "'";
    if (l === 'lt') return '<';
    if (l === 'gt') return '>';
    if (l === 'amp') return '&';
    const n = l.startsWith('#x') ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  });
}

/** The attributes of one tag's text (`<option name="A" value="1"/>` → {name: 'A', value: '1'}). */
export function xmlAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g))
    out[m[1]!] = xmlUnescape(m[3] ?? m[4] ?? '');
  return out;
}

/** Every `<name …>` (or `<name …/>`) start tag of the text, as its attributes. */
export function xmlTags(xml: string, name: string): Record<string, string>[] {
  const re = new RegExp(`<${name}(\\s[^>]*)?/?>`, 'g');
  return [...xml.matchAll(re)].map((m) => xmlAttrs(m[1] ?? ''));
}

/** `<option name="X" value="…"/>` values of a file, by name (the first one wins). */
export function xmlOptions(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of xmlTags(xml, 'option'))
    if (a.name && a.value !== undefined && !out.has(a.name)) out.set(a.name, a.value);
  return out;
}

/** The files of a JetBrains config folder this import reads (missing ones are null). */
export interface JetbrainsFiles {
  /** options/editor-font.xml */
  editorFont: string | null;
  /** options/editor.xml */
  editor: string | null;
  /** codestyles/Default.xml (or the first scheme) */
  codeStyle: string | null;
  /** options/laf.xml */
  laf: string | null;
  /** options/colors.scheme.xml */
  colors: string | null;
}

/** JetBrains settings → Zinarix preferences (editor font, soft wraps, line numbers, indent). */
export function mapJetbrainsSettings(
  f: JetbrainsFiles,
  valid: (key: keyof Prefs, value: unknown) => boolean,
): SettingsImport {
  const changes: SettingChange[] = [];
  const skipped: string[] = [];
  const add = (from: string, key: keyof Prefs, value: SettingChange['value'] | undefined) => {
    if (value === undefined || !valid(key, value)) skipped.push(from);
    else changes.push({ from, key, value });
  };
  if (f.editorFont) {
    const o = xmlOptions(f.editorFont);
    const size = o.get('FONT_SIZE_2D') ?? o.get('FONT_SIZE');
    if (size !== undefined) add('FONT_SIZE', 'fontSize', num(Number(size)));
    const family = o.get('FONT_FAMILY');
    if (family) add('FONT_FAMILY', 'fontFamily', family.trim());
  }
  if (f.editor) {
    const o = xmlOptions(f.editor);
    const wraps = o.get('USE_SOFT_WRAPS');
    if (wraps !== undefined) add('USE_SOFT_WRAPS', 'wordWrap', /MAIN_EDITOR/.test(wraps));
    const lines = o.get('ARE_LINE_NUMBERS_SHOWN') ?? o.get('IS_LINE_NUMBERS_SHOWN');
    if (lines !== undefined) add('ARE_LINE_NUMBERS_SHOWN', 'lineNumbers', lines !== 'false');
  }
  if (f.codeStyle) {
    const o = xmlOptions(f.codeStyle);
    const indent = o.get('INDENT_SIZE') ?? o.get('TAB_SIZE');
    if (indent !== undefined) add('INDENT_SIZE', 'tabSize', num(Number(indent)));
  }
  return { changes, skipped };
}

// ------------------------------------------------------------------------------------------------
// Theme
// ------------------------------------------------------------------------------------------------

export interface ThemeImport {
  /** The theme's name in the other editor. */
  name: string;
  /** The built-in theme of Zinarix used for it (the closest one when it comes from an extension). */
  builtin: ThemeId;
  /** True when Zinarix has that same theme (not only a close one). */
  exact: boolean;
}

const THEME_NAMES: [RegExp, ThemeId][] = [
  [/^(default )?high contrast light$|^light high contrast$/i, 'hc-light'],
  [/high contrast/i, 'hc-dark'],
  [/^dracula/i, 'dracula'],
  [/^monokai/i, 'monokai'],
  [/^nord/i, 'nord'],
  [/^solarized light/i, 'solarized-light'],
  [/^github light/i, 'github-light'],
  [/midnight/i, 'midnight'],
  [
    /^(default )?(dark\+|dark modern)$|^visual studio dark$|^dark \(visual studio\)$|^(cursor|anysphere|windsurf) dark$|^(darcula|dark|new dark|experimentaldark|expui dark|islands dark)$/i,
    'dark',
  ],
  [
    /^(default )?(light\+|light modern)$|^visual studio light$|^light \(visual studio\)$|^(cursor|anysphere|windsurf) light$|^(intellij|intellij light|light|new light|experimentallight|expui light|islands light)$/i,
    'light',
  ],
];

/** A theme's name in the other editor → the built-in theme of Zinarix for it. */
export function mapThemeName(name: string): ThemeImport {
  const n = name.trim();
  for (const [re, id] of THEME_NAMES) if (re.test(n)) return { name: n, builtin: id, exact: true };
  return { name: n, builtin: /light|day|bright|claro/i.test(n) ? 'light' : 'dark', exact: false };
}

/** The theme a VS Code-family settings.json chose (null when it uses the default). */
export function vscodeTheme(settings: unknown): ThemeImport | null {
  if (!isObj(settings)) return null;
  const name = settings['workbench.colorTheme'];
  return typeof name === 'string' && name.trim() ? mapThemeName(name) : null;
}

/** The look a JetBrains IDE uses: the editor's color scheme first, else the interface theme. */
export function jetbrainsTheme(f: Pick<JetbrainsFiles, 'laf' | 'colors'>): ThemeImport | null {
  const scheme = f.colors ? xmlTags(f.colors, 'global_color_scheme')[0]?.name : undefined;
  if (scheme) return mapThemeName(scheme.replace(/^_@user_/, ''));
  const laf = f.laf ? xmlTags(f.laf, 'laf')[0] : undefined;
  const id = laf?.themeId ?? laf?.['class-name']?.split('.').pop();
  return id ? mapThemeName(id) : null;
}

// ------------------------------------------------------------------------------------------------
// Keybindings
// ------------------------------------------------------------------------------------------------

/** VS Code command → Zinarix command (only commands of the app; the editor's own keep Monaco's). */
export const VSCODE_COMMANDS: Readonly<Record<string, string>> = {
  'workbench.action.quickOpen': 'quickOpen',
  'workbench.action.showCommands': 'palette',
  'workbench.action.files.save': 'file.save',
  'workbench.action.files.saveAll': 'file.saveAll',
  'workbench.action.files.newUntitledFile': 'file.new',
  'workbench.action.closeActiveEditor': 'tab.close',
  'workbench.action.splitEditor': 'editor.splitRight',
  'workbench.action.splitEditorRight': 'editor.splitRight',
  'workbench.action.splitEditorDown': 'editor.splitDown',
  'workbench.action.closeEditorsInGroup': 'editor.closeGroup',
  'workbench.action.closeGroup': 'editor.closeGroup',
  'workbench.view.explorer': 'view.explorer',
  'workbench.view.scm': 'view.git',
  'workbench.view.search': 'view.search',
  'workbench.action.findInFiles': 'view.search',
  'workbench.view.debug': 'view.debug',
  'workbench.view.extensions': 'extensions.open',
  'workbench.actions.view.problems': 'view.problems',
  'editor.action.marker.nextInFiles': 'problems.next',
  'workbench.action.terminal.toggleTerminal': 'view.terminal',
  'workbench.action.debug.start': 'debug.start',
  'workbench.action.debug.run': 'debug.start',
  'workbench.action.debug.stop': 'debug.stop',
  'workbench.action.debug.restart': 'debug.restart',
  'workbench.action.debug.pause': 'debug.pause',
  'workbench.action.debug.stepOver': 'debug.stepOver',
  'workbench.action.debug.stepInto': 'debug.stepInto',
  'workbench.action.debug.stepOut': 'debug.stepOut',
  'editor.debug.action.toggleBreakpoint': 'debug.toggleBreakpoint',
  'workbench.action.gotoSymbol': 'goToSymbol',
  'workbench.action.tasks.runTask': 'tasks.run',
  'workbench.action.openSettings': 'app.settings',
  'workbench.action.openSettingsJson': 'app.settingsJson',
  'workbench.action.openGlobalKeybindings': 'app.keybindingsJson',
  'workbench.action.openGlobalKeybindingsFile': 'app.keybindingsJson',
  'workbench.action.newWindow': 'app.newWindow',
  'workbench.action.files.openFolder': 'workspace.open',
  'workbench.action.openWorkspace': 'workspace.openWorkspace',
  'workbench.action.addRootFolder': 'workspace.addFolder',
  'workbench.action.saveWorkspaceAs': 'workspace.saveAs',
  'workbench.action.closeFolder': 'workspace.close',
  'workbench.action.toggleLightDarkThemes': 'view.toggleTheme',
  'markdown.showPreview': 'markdown.preview',
  'markdown.showPreviewToSide': 'markdown.preview',
  'git.clone': 'git.clone',
  'testing.runAll': 'tests.runAll',
  'testing.reRunFailTests': 'tests.rerunFailed',
  'testing.runAtCursor': 'tests.runAtCursor',
  'testing.debugAtCursor': 'tests.debugAtCursor',
  'workbench.view.testing.focus': 'tests.open',
  // Cursor
  'aichat.newchataction': 'chat.new',
  'aipopup.action.modal.generate': 'ai.edit',
};

/** JetBrains action id → Zinarix command. */
export const JETBRAINS_ACTIONS: Readonly<Record<string, string>> = {
  SaveAll: 'file.saveAll',
  GotoFile: 'quickOpen',
  GotoAction: 'palette',
  GotoSymbol: 'goToSymbol',
  FileStructurePopup: 'showOutline',
  FindInPath: 'view.search',
  ActivateProjectToolWindow: 'view.explorer',
  ActivateCommitToolWindow: 'view.git',
  ActivateVersionControlToolWindow: 'view.git',
  ActivateTerminalToolWindow: 'view.terminal',
  ActivateProblemsViewToolWindow: 'view.problems',
  ActivateDebugToolWindow: 'view.debug',
  GotoNextError: 'problems.next',
  CloseContent: 'tab.close',
  SplitVertically: 'editor.splitRight',
  SplitHorizontally: 'editor.splitDown',
  Debug: 'debug.start',
  Stop: 'debug.stop',
  Rerun: 'debug.restart',
  Pause: 'debug.pause',
  StepOver: 'debug.stepOver',
  StepInto: 'debug.stepInto',
  StepOut: 'debug.stepOut',
  ToggleLineBreakpoint: 'debug.toggleBreakpoint',
  ShowSettings: 'app.settings',
  NewElement: 'file.new',
  'Vcs.UpdateProject': 'view.git',
  RunAnything: 'tasks.run',
};

/**
 * VS Code `when` context keys that mean the same in Zinarix (renderer/keys.ts CONTEXT_KEYS; a test
 * checks they are all there). A rule whose `when` uses any other key is left out: Zinarix would
 * read the unknown key as false and the shortcut would never work.
 */
export const SHARED_WHEN_KEYS = new Set([
  'editorFocus',
  'editorTextFocus',
  'editorHasSelection',
  'terminalFocus',
  'inputFocus',
  'resourceExtname',
  'editorLangId',
  'sideBarVisible',
  'panelVisible',
  'inDebugMode',
  'isWindows',
  'isMac',
  'isLinux',
]);

/** The identifiers a `when` expression uses (words that are not operators or quoted text). */
export function whenIdentifiers(when: string): string[] {
  const noStrings = when.replace(/'[^']*'|"[^"]*"/g, ' ');
  const out = new Set<string>();
  // The right side of == / != / =~ is a value, not a key ("resourceExtname == .md").
  const cleaned = noStrings.replace(/(==|!=|=~)\s*[^\s&|)]+/g, ' ');
  for (const m of cleaned.matchAll(/[A-Za-z_][\w.:-]*/g)) {
    const w = m[0];
    if (w === 'true' || w === 'false' || w === 'in' || w === 'not') continue;
    out.add(w);
  }
  return [...out];
}

export interface KeyRuleImport {
  key: string;
  /** Zinarix command (with "-" in front to remove a default shortcut). */
  command: string;
  when?: string;
  /** The other editor's command or action. */
  from: string;
}

export type KeySkipReason = 'command' | 'editor' | 'when' | 'args' | 'key';

export interface KeybindingsImport {
  rules: KeyRuleImport[];
  skipped: { key: string; from: string; reason: KeySkipReason }[];
}

/** Commands Monaco handles by itself (comment line, multi-cursor…): their shortcuts stay as they are. */
const isEditorCommand = (c: string) =>
  /^(editor\.(action|fold|unfold|toggle)|cursor|deleteLeft|deleteRight|undo|redo|actions\.find|tab$|outdent|acceptSelectedSuggestion|hideSuggestWidget|selectNextSuggestion|selectPrevSuggestion|expandLineSelection|scrollLine)/.test(
    c,
  );

/** keybindings.json of the VS Code family → Zinarix rules (same format: key, command, when). */
export function mapVscodeKeybindings(data: unknown): KeybindingsImport {
  const rules: KeyRuleImport[] = [];
  const skipped: KeybindingsImport['skipped'] = [];
  if (!Array.isArray(data)) return { rules, skipped };
  for (const item of data) {
    if (!isObj(item)) continue;
    const key = typeof item.key === 'string' ? item.key.trim().toLowerCase() : '';
    const raw = typeof item.command === 'string' ? item.command.trim() : '';
    if (!key || !raw || key.length > 60) {
      if (raw) skipped.push({ key, from: raw, reason: 'key' });
      continue;
    }
    const remove = raw.startsWith('-');
    const cmd = remove ? raw.slice(1) : raw;
    if (item.args !== undefined) {
      skipped.push({ key, from: raw, reason: 'args' });
      continue;
    }
    const target = VSCODE_COMMANDS[cmd];
    if (!target) {
      skipped.push({ key, from: raw, reason: isEditorCommand(cmd) ? 'editor' : 'command' });
      continue;
    }
    const when = typeof item.when === 'string' ? item.when.trim() : '';
    if (when && whenIdentifiers(when).some((w) => !SHARED_WHEN_KEYS.has(w))) {
      skipped.push({ key, from: raw, reason: 'when' });
      continue;
    }
    rules.push({
      key,
      command: remove ? `-${target}` : target,
      ...(when ? { when } : {}),
      from: raw,
    });
  }
  return { rules, skipped };
}

/** JetBrains key names → the ones keybindings.json uses. */
const JB_KEYS: Record<string, string> = {
  BACK_SPACE: 'backspace',
  ENTER: 'enter',
  ESCAPE: 'esc',
  DELETE: 'delete',
  TAB: 'tab',
  SPACE: 'space',
  UP: 'up',
  DOWN: 'down',
  LEFT: 'left',
  RIGHT: 'right',
  HOME: 'home',
  END: 'end',
  PAGE_UP: 'pageup',
  PAGE_DOWN: 'pagedown',
  INSERT: 'insert',
  OPEN_BRACKET: '[',
  CLOSE_BRACKET: ']',
  SLASH: '/',
  BACK_SLASH: '\\',
  COMMA: ',',
  PERIOD: '.',
  SEMICOLON: ';',
  QUOTE: "'",
  MINUS: '-',
  EQUALS: '=',
  BACK_QUOTE: '`',
};

/** "ctrl shift S" → "ctrl+shift+s" (null for keys keybindings.json cannot write). */
export function jetbrainsKeystroke(stroke: string, mac: boolean): string | null {
  const parts = stroke
    .trim()
    .split(/\s+/)
    .filter((p) => p !== 'pressed' && p !== 'released');
  if (!parts.length) return null;
  const mods: string[] = [];
  let key: string | null = null;
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control') mods.push('ctrl');
    else if (l === 'shift') mods.push('shift');
    else if (l === 'alt') mods.push('alt');
    else if (l === 'meta') mods.push(mac ? 'cmd' : 'meta');
    else if (key) return null;
    else if (/^[A-Z0-9]$/i.test(p)) key = l;
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(p)) key = l;
    else if (JB_KEYS[p]) key = JB_KEYS[p]!;
    else return null;
  }
  return key ? [...mods, key].join('+') : null;
}

/**
 * The actions of a JetBrains keymap file (`keymaps/<name>.xml`) → Zinarix rules. Only the
 * shortcuts the person changed live there (the rest come from its parent, a built-in keymap).
 */
export function mapJetbrainsKeymap(xml: string, mac: boolean): KeybindingsImport {
  const rules: KeyRuleImport[] = [];
  const skipped: KeybindingsImport['skipped'] = [];
  for (const m of xml.matchAll(/<action\s([^>]*?)(\/>|>([\s\S]*?)<\/action>)/g)) {
    const id = xmlAttrs(m[1]!).id;
    if (!id) continue;
    const body = m[3] ?? '';
    for (const ks of xmlTags(body, 'keyboard-shortcut')) {
      const first = ks['first-keystroke'] ? jetbrainsKeystroke(ks['first-keystroke'], mac) : null;
      const second = ks['second-keystroke']
        ? jetbrainsKeystroke(ks['second-keystroke'], mac)
        : undefined;
      const shown = [ks['first-keystroke'], ks['second-keystroke']].filter(Boolean).join(', ');
      if (!first || second === null) {
        skipped.push({ key: shown, from: id, reason: 'key' });
        continue;
      }
      const key = second ? `${first} ${second}` : first;
      const target = JETBRAINS_ACTIONS[id];
      if (!target) skipped.push({ key, from: id, reason: 'command' });
      else rules.push({ key, command: target, from: id });
    }
  }
  return { rules, skipped };
}

/** Name of the keymap a JetBrains IDE uses (options/keymap.xml), or null for the default one. */
export function jetbrainsActiveKeymap(xml: string | null): string | null {
  if (!xml) return null;
  return xmlTags(xml, 'active_keymap')[0]?.name ?? null;
}

/** The parent keymap a custom JetBrains keymap builds on. */
export function jetbrainsKeymapInfo(xml: string): { name: string | null; parent: string | null } {
  const a = xmlTags(xml, 'keymap')[0] ?? {};
  return { name: a.name ?? null, parent: a.parent ?? null };
}

/**
 * Adds the imported rules to the text of the user's keybindings.json, keeping what it already says
 * (comments too) and leaving out rules that are already there. Throws when the current text is not a
 * list (the caller shows the error and imports nothing).
 */
export function appendKeybindings(
  current: string,
  rules: KeyRuleImport[],
  header: string,
): { text: string; added: number; duplicates: number } {
  const base = current.trim() ? current : '[\n]\n';
  const parsed = parseJsonc(base);
  const list = parsed === undefined ? [] : parsed;
  if (!Array.isArray(list)) throw new Error('keybindings.json no es una lista');
  const seen = new Set(
    list
      .filter(isObj)
      .map((r) => `${String(r.key).toLowerCase()}|${String(r.command)}|${String(r.when ?? '')}`),
  );
  const fresh: KeyRuleImport[] = [];
  let duplicates = 0;
  for (const r of rules) {
    const id = `${r.key}|${r.command}|${r.when ?? ''}`;
    if (seen.has(id)) duplicates++;
    else {
      seen.add(id);
      fresh.push(r);
    }
  }
  if (!fresh.length) return { text: current, added: 0, duplicates };
  const lines = fresh.map(
    (r) =>
      `  { "key": ${JSON.stringify(r.key)}, "command": ${JSON.stringify(r.command)}${
        r.when ? `, "when": ${JSON.stringify(r.when)}` : ''
      } }`,
  );
  const end = base.lastIndexOf(']');
  if (end < 0) throw new Error('keybindings.json no es una lista');
  // A comma after the last rule already there (trailing commas are allowed, so one too many is fine).
  const before = base.slice(0, end).replace(/\s*$/, '');
  const needsComma = list.length > 0 && !/,$/.test(stripJsonc(before).trimEnd());
  const text = `${before}${needsComma ? ',' : ''}\n  // ${header}\n${lines.join(',\n')}\n${base.slice(end)}`;
  return { text, added: fresh.length, duplicates };
}

// ------------------------------------------------------------------------------------------------
// Snippets
// ------------------------------------------------------------------------------------------------

/** VS Code language ids → the ones Monaco uses (the rest are the same). */
const LANG_ALIASES: Record<string, string> = {
  javascriptreact: 'javascript',
  typescriptreact: 'typescript',
  jsonc: 'json',
  shellscript: 'shell',
  'objective-c': 'objective-c',
};

const langId = (l: string) => {
  const id = l.trim().toLowerCase();
  return LANG_ALIASES[id] ?? id;
};

/** Merges snippets into the list, one entry per language (later names win). */
function addSnippets(
  out: Map<string, Record<string, unknown>>,
  language: string,
  snippets: Record<string, unknown>,
): void {
  const cur = out.get(language) ?? {};
  Object.assign(cur, snippets);
  out.set(language, cur);
}

const isSnippet = (v: unknown) =>
  isObj(v) && (typeof v.body === 'string' || Array.isArray(v.body)) && v.prefix !== undefined;

/**
 * The files of a VS Code `User/snippets` folder → snippets per language: `<language>.json` holds
 * that language's, `*.code-snippets` has a `scope` per snippet ("javascript,typescript") or none,
 * which means every language ("*").
 */
export function mapVscodeSnippets(files: { name: string; text: string }[]): ExtSnippetData[] {
  const out = new Map<string, Record<string, unknown>>();
  for (const f of files) {
    let data: unknown;
    try {
      data = parseJsonc(f.text);
    } catch {
      continue;
    }
    if (!isObj(data)) continue;
    if (f.name.endsWith('.code-snippets')) {
      for (const [name, s] of Object.entries(data)) {
        if (!isSnippet(s)) continue;
        const scope =
          typeof (s as { scope?: unknown }).scope === 'string'
            ? (s as { scope: string }).scope
            : '';
        const langs = scope ? [...new Set(scope.split(',').map(langId).filter(Boolean))] : ['*'];
        const { scope: _s, ...rest } = s as Record<string, unknown>;
        for (const l of langs) addSnippets(out, l, { [name]: rest });
      }
    } else if (f.name.endsWith('.json')) {
      const lang = langId(f.name.slice(0, -'.json'.length));
      const ok = Object.fromEntries(Object.entries(data).filter(([, s]) => isSnippet(s)));
      if (Object.keys(ok).length) addSnippets(out, lang, ok);
    }
  }
  return [...out].map(([language, snippets]) => ({ language, snippets }));
}

/** JetBrains live template context option → language (by the start of its name; first match wins). */
const JB_CONTEXTS: [RegExp, string][] = [
  [/^(JAVA_SCRIPT|JAVASCRIPT|JS_)/i, 'javascript'],
  [/^(TYPE_?SCRIPT|TS_)/i, 'typescript'],
  [/^JAVA/i, 'java'],
  [/^KOTLIN/i, 'kotlin'],
  [/^PYTHON/i, 'python'],
  [/^HTML/i, 'html'],
  [/^XML/i, 'xml'],
  [/^SCSS/i, 'scss'],
  [/^LESS/i, 'less'],
  [/^CSS/i, 'css'],
  [/^GO/i, 'go'],
  [/^PHP/i, 'php'],
  [/^SQL/i, 'sql'],
  [/^RUBY/i, 'ruby'],
  [/^RUST/i, 'rust'],
  [/^(CSHARP|C_SHARP)/i, 'csharp'],
  [/^(OC|CPP|C_|C$)/i, 'cpp'],
  [/^MARKDOWN/i, 'markdown'],
  [/^(SHELL|BASH)/i, 'shell'],
  [/^YAML/i, 'yaml'],
  [/^JSON/i, 'json'],
  [/^VUE/i, 'vue'],
  [/^(OTHER|GENERAL|EVERYWHERE)/i, '*'],
];

/** A live template's text → VS Code snippet syntax ($NAME$ → ${1:default}, $END$ → $0). */
export function liveTemplateBody(value: string, defaults: Record<string, string>): string {
  const order = new Map<string, number>();
  // Backslashes first: in a snippet `\` escapes `$`, `}` and itself.
  const escaped = value.replace(/\\/g, '\\\\');
  return escaped.replace(/\$\$|\$([A-Za-z_][\w]*)\$|\$|\}/g, (m, name: string | undefined) => {
    if (m === '$$' || m === '$') return '\\$';
    if (m === '}') return '\\}';
    if (name === 'END') return '$0';
    if (name === 'SELECTION') return '${TM_SELECTED_TEXT}';
    let n = order.get(name!);
    if (n === undefined) {
      n = order.size + 1;
      order.set(name!, n);
      const d = (defaults[name!] ?? name!).replace(/^"(.*)"$/, '$1').replace(/[$}\\]/g, '\\$&');
      return `\${${n}:${d}}`;
    }
    return `$${n}`;
  });
}

/** JetBrains live templates (`templates/*.xml`) → snippets per language. */
export function mapLiveTemplates(files: { name: string; text: string }[]): ExtSnippetData[] {
  const out = new Map<string, Record<string, unknown>>();
  for (const f of files) {
    const group = xmlTags(f.text, 'templateSet')[0]?.group ?? f.name.replace(/\.xml$/, '');
    for (const m of f.text.matchAll(/<template\s([^>]*?)(\/>|>([\s\S]*?)<\/template>)/g)) {
      const a = xmlAttrs(m[1]!);
      if (!a.name || !a.value || a.deactivated === 'true') continue;
      const body = m[3] ?? '';
      const defaults: Record<string, string> = {};
      for (const v of xmlTags(body, 'variable'))
        if (v.name && v.defaultValue) defaults[v.name] = v.defaultValue;
      const langs = new Set<string>();
      const ctx = /<context>([\s\S]*?)<\/context>/.exec(body)?.[1] ?? '';
      for (const o of xmlTags(ctx, 'option')) {
        if (o.value !== 'true' || !o.name) continue;
        const hit = JB_CONTEXTS.find(([re]) => re.test(o.name!));
        if (hit) langs.add(hit[1]);
      }
      if (!langs.size) langs.add('*');
      const snippet = {
        prefix: a.name,
        body: liveTemplateBody(a.value, defaults),
        description: a.description || `${group}: ${a.name}`,
      };
      for (const l of langs) addSnippets(out, l, { [`${group}.${a.name}`]: snippet });
    }
  }
  return [...out].map(([language, snippets]) => ({ language, snippets }));
}

export function snippetCount(list: ExtSnippetData[]): number {
  return list.reduce((n, s) => n + Object.keys(s.snippets).length, 0);
}

// ------------------------------------------------------------------------------------------------
// Extensions
// ------------------------------------------------------------------------------------------------

const EXT_ID = /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*$/i;

export function validExtensionId(id: string): boolean {
  return id.length <= 160 && EXT_ID.test(id);
}

/**
 * The extensions a VS Code-family editor has installed: its `extensions.json` when there is one,
 * else the folder names ("publisher.name-1.2.3" or "…-1.2.3-win32-x64"), minus the ones listed in
 * `.obsolete` (uninstalled, waiting to be deleted). Ids in lower case, sorted, no repeats.
 */
export function vscodeExtensionIds(
  extensionsJson: string | null,
  folders: string[],
  obsolete: string | null,
): string[] {
  const out = new Set<string>();
  let gone: Record<string, unknown> = {};
  try {
    const o = obsolete ? JSON.parse(obsolete) : {};
    if (isObj(o)) gone = o;
  } catch {
    // unreadable: nothing is obsolete
  }
  let fromJson = false;
  if (extensionsJson) {
    try {
      const list = JSON.parse(extensionsJson);
      if (Array.isArray(list)) {
        fromJson = true;
        for (const e of list) {
          const id = isObj(e) && isObj(e.identifier) ? e.identifier.id : undefined;
          const rel = isObj(e) && typeof e.relativeLocation === 'string' ? e.relativeLocation : '';
          if (typeof id === 'string' && validExtensionId(id) && !gone[rel])
            out.add(id.toLowerCase());
        }
      }
    } catch {
      // fall back to the folders
    }
  }
  if (!fromJson)
    for (const f of folders) {
      if (gone[f]) continue;
      const m = /^([a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*?)-\d+\.\d+\.\d+([-.][\w.-]*)?$/i.exec(
        f,
      );
      if (m && validExtensionId(m[1]!)) out.add(m[1]!.toLowerCase());
    }
  return [...out].sort();
}

/**
 * JetBrains plugins with a counterpart in Open VSX (by words in the plugin's folder name). The
 * JetBrains plugins themselves cannot run in Zinarix; these are the closest VS Code extensions.
 */
export const JETBRAINS_PLUGIN_EQUIVALENTS: readonly [RegExp, string][] = [
  [/ideavim/i, 'vscodevim.vim'],
  [/dracula/i, 'dracula-theme.theme-dracula'],
  [/material.?theme/i, 'equinusocio.vsc-material-theme'],
  [/one.?dark/i, 'zhuangtongfa.material-theme'],
  [/nord/i, 'arcticicestudio.nord-visual-studio-code'],
  [/github.?theme/i, 'github.github-vscode-theme'],
  [/catppuccin/i, 'catppuccin.catppuccin-vsc'],
  [/gruvbox/i, 'jdinhlife.gruvbox'],
  [/prettier/i, 'esbenp.prettier-vscode'],
  [/rainbow.?csv/i, 'mechatroner.rainbow-csv'],
  [/(intellij-)?rust/i, 'rust-lang.rust-analyzer'],
];

export function jetbrainsPluginEquivalents(folders: string[]): { plugin: string; id: string }[] {
  const out: { plugin: string; id: string }[] = [];
  const seen = new Set<string>();
  for (const f of folders)
    for (const [re, id] of JETBRAINS_PLUGIN_EQUIVALENTS)
      if (re.test(f) && !seen.has(id)) {
        seen.add(id);
        out.push({ plugin: f, id });
        break;
      }
  return out;
}

// ------------------------------------------------------------------------------------------------
// What main sends to the screen
// ------------------------------------------------------------------------------------------------

/** One editor found on this PC (or in a folder the person chose). */
export interface EditorSourceView {
  /** "vscode", "cursor", "jetbrains:IntelliJIdea2025.2"… */
  id: string;
  editor: EditorId;
  label: string;
  /** The folder its settings come from. */
  path: string;
  /** What it has, before reading it all. */
  has: { settings: boolean; keybindings: boolean; snippets: boolean; extensions: boolean };
}

export type ExtensionStatus = 'available' | 'missing' | 'installed' | 'unknown';

export interface ExtensionPlan {
  /** Id in the other editor (lower case). */
  id: string;
  status: ExtensionStatus;
  /** Open VSX's own spelling of it ("PKief.material-icon-theme") and its newest version. */
  openVsx?: { namespace: string; name: string; version: string; displayName: string };
  /** For JetBrains: the plugin this extension stands in for. */
  forPlugin?: string;
}

/** Everything one import would do, shown before doing it. */
export interface ImportPlan {
  source: EditorSourceView;
  settings: (SettingChange & { current: unknown })[];
  settingsSkipped: string[];
  theme: ThemeImport | null;
  keybindings: KeyRuleImport[];
  keybindingsSkipped: KeybindingsImport['skipped'];
  /** JetBrains: the keymap in use when it is a built-in one (only changed shortcuts are imported). */
  keymapName?: string | null;
  snippets: { language: string; count: number }[];
  extensions: ExtensionPlan[];
  /** Open VSX could not be reached (statuses are 'unknown'). */
  openVsxError?: string;
}

/** What the person keeps of the plan. */
export interface ImportChoice {
  settings: boolean;
  theme: boolean;
  keybindings: boolean;
  snippets: boolean;
  /** Ids (as in ImportPlan.extensions) to install from Open VSX. */
  extensions: string[];
}

export interface ImportResult {
  settings: number;
  theme: { builtin: ThemeId; name: string } | null;
  keybindings: { added: number; duplicates: number };
  snippets: number;
  extensions: { installed: string[]; failed: { id: string; error: string }[] };
  /** False only when nothing was saved to undo. */
  canUndo: boolean;
}
