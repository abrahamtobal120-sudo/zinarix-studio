/**
 * 0B.3: keybindings.json at work. Holds the user's rules ({ key, command, when }), works out
 * the context keys of the moment (editorFocus, terminalFocus…) and runs the rule that wins a
 * key press before anything else sees it (Monaco, the terminal, the app menu).
 *
 * The rules and the `when` language live in keys.ts (pure, tested in keysWhen.test.ts).
 * commands.ts hands over the command list and runCommand (setKeybindingDeps): importing it
 * here would be a cycle.
 */
import * as monaco from 'monaco-editor';
import { mapVscodeKeybindings, SHARED_WHEN_KEYS, whenIdentifiers } from '../shared/importEditors';
import type { InstalledExtension } from '../shared/devtools';
import { getDebug } from './debug';
import { lang } from './i18n';
import {
  KEYBINDINGS_TEMPLATE,
  comboFromEvent,
  keybindingsSchema,
  parseKeybindingsJson,
  resolveKeys,
  type KeyContext,
  type KeyRule,
} from './keys';
import { regionOf } from './layout/regions';
import {
  api,
  focusedPath,
  getEditor,
  getState,
  openFile,
  refreshVirtualDoc,
  registerVirtualDoc,
  setState,
  toast,
  toastError,
} from './store';

export const KEYBINDINGS_TAB = 'zinarix:/keybindings.json';
const keybindingsUri = () => monaco.Uri.parse('zinarix-settings:/keybindings.json');
const SCHEMA_URI = 'zinarix://schemas/keybindings.json';

interface CommandInfo {
  id: string;
  label: string;
  keys?: string;
  altKeys?: string;
}
let deps: { run: (id: string) => unknown; commands: () => CommandInfo[] } | null = null;
/** commands.ts: how to run a command and which commands exist. */
export function setKeybindingDeps(d: NonNullable<typeof deps>): void {
  deps = d;
  setExtensionKeybindings(extensionBindings);
}

let rules: KeyRule[] = [];
let extensionRules: KeyRule[] = [];
let extensionBindings: NonNullable<InstalledExtension['keybindings']> = [];

const editorActions = new Set([
  'actions.find',
  'editor.action.addSelectionToNextFindMatch',
  'editor.action.blockComment',
  'editor.action.commentLine',
  'editor.action.formatDocument',
  'editor.action.moveLinesDownAction',
  'editor.action.moveLinesUpAction',
  'editor.action.quickFix',
  'editor.action.rename',
  'editor.action.revealDefinition',
  'editor.action.selectHighlights',
  'editor.action.triggerSuggest',
  'editor.fold',
  'editor.unfold',
]);

export function extensionKeyRules(bindings: typeof extensionBindings): KeyRule[] {
  const commands = commandIds();
  const ids = commands ? new Set([...commands, ...editorActions]) : null;
  const mapped = mapVscodeKeybindings(bindings).rules;
  const candidates = bindings.flatMap(({ key, command, when }) => {
    if (
      !editorActions.has(command) ||
      (when && whenIdentifiers(when).some((id) => !SHARED_WHEN_KEYS.has(id)))
    )
      return [];
    return [
      { key, command, when: when?.trim() ? `editorTextFocus && (${when})` : 'editorTextFocus' },
    ];
  });
  return [...mapped, ...candidates].flatMap(({ key, command, when }) => {
    const result = parseKeybindingsJson(JSON.stringify([{ key, command, when }]), ids);
    return result.ok ? result.rules : [];
  });
}

export function setExtensionKeybindings(bindings: typeof extensionBindings): void {
  extensionBindings = bindings;
  extensionRules = extensionKeyRules(bindings);
  clearPending();
}
/** The rules in use now (tests and the Settings screen). */
export function keyRules(): KeyRule[] {
  return rules;
}

const isMac = navigator.platform.toLowerCase().includes('mac');
const isWin = navigator.platform.toLowerCase().includes('win');

/** The values `when` can use, read from the focus, the layout and the active file right now. */
export function keyContext(): KeyContext {
  const s = getState();
  const a = document.activeElement as HTMLElement | null;
  const inEditor = Boolean(a?.closest('.monaco-editor'));
  const region = regionOf(a);
  const textField =
    a instanceof HTMLTextAreaElement ||
    (a instanceof HTMLInputElement &&
      !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(
        a.type,
      )) ||
    Boolean(a?.isContentEditable);
  const terminal = Boolean(a?.closest('.terminal-host'));
  const chat = region === 'chat';
  const editorFocus = inEditor && !chat && !terminal;
  const path = focusedPath();
  const name = path ? (path.split('/').pop() ?? path) : '';
  const dot = name.lastIndexOf('.');
  const ed = getEditor();
  const sel = ed?.getSelection();
  const debugState = getDebug().state;
  return {
    editorFocus,
    editorTextFocus: editorFocus,
    editorHasSelection: Boolean(editorFocus && sel && !sel.isEmpty()),
    editorLangId: ed?.getModel()?.getLanguageId() ?? '',
    resourceExtname: dot > 0 ? name.slice(dot) : '',
    resourceFilename: name,
    resourcePath: path ?? '',
    activeEditorIsDirty: Boolean(path && s.tabs.find((x) => x.path === path)?.dirty),
    multipleEditorGroups: Boolean(s.split),
    terminalFocus: terminal,
    chatFocus: chat,
    chatInputFocus: Boolean(a?.closest('.chat-input')),
    sideBarFocus: region === 'side',
    panelFocus: region === 'panel',
    inputFocus: textField,
    textInputFocus: textField && !inEditor,
    focusedView: region ?? '',
    activeViewlet: s.sidebar ?? '',
    sideBarVisible: Boolean(s.sidebar),
    panelVisible: s.panelOpen,
    chatVisible: s.chatOpen,
    workspaceOpen: Boolean(s.workspace),
    inDebugMode: debugState !== 'idle',
    debugState,
    isWindows: isWin,
    isMac,
    isLinux: !isWin && !isMac,
    config: s.prefs,
  };
}

/** The built-in shortcuts (with the ones changed in Settings), for `-command` and fall-through. */
function builtIn(): { keys: string[]; command: string }[] {
  const out: { keys: string[]; command: string }[] = [];
  for (const c of deps?.commands() ?? []) {
    if (c.keys) out.push({ keys: [c.keys], command: c.id });
    if (c.altKeys) out.push({ keys: [c.altKeys], command: c.id });
  }
  return out;
}

const en = () => lang === 'en';
let pending: string[] = [];
let pendingTimer: ReturnType<typeof setTimeout> | undefined;
function clearPending(): void {
  pending = [];
  clearTimeout(pendingTimer);
}

/** Capture listener on window: registered when this module loads, before every other one. */
function onKey(e: KeyboardEvent): void {
  if ((!rules.length && !extensionRules.length) || e.isComposing) return;
  // The Settings recorder is capturing a new shortcut.
  if ((e.target as Element | null)?.closest?.('.key-recorder')) return;
  const combo = comboFromEvent(e, true);
  if (!combo) return; // a lone modifier: a chord keeps waiting
  const seq = [...pending, combo];
  // Fast way out for ordinary typing: no rule starts with this key.
  const combined = [...extensionRules, ...rules];
  if (!pending.length && !combined.some((r) => r.keys[0] === combo)) return;
  const r = resolveKeys(seq, builtIn(), combined, keyContext());
  const wasChord = pending.length > 0;
  clearPending();
  if (!r && !wasChord) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!r || r.kind === 'block') {
    if (wasChord)
      toast(
        en()
          ? `The key combination (${seq.join(', ')}) is not a command.`
          : `La combinación (${seq.join(', ')}) no es ningún comando.`,
      );
    return;
  }
  if (r.kind === 'chord') {
    pending = seq;
    pendingTimer = setTimeout(clearPending, 5000);
    toast(
      en()
        ? `(${seq.join(', ')}) was pressed. Waiting for the next key…`
        : `Se presionó (${seq.join(', ')}). Esperando la siguiente tecla…`,
    );
    return;
  }
  if (editorActions.has(r.command)) void getEditor()?.getAction(r.command)?.run();
  else void deps?.run(r.command);
}

const FLAG = '__zxKeybindingsJson';
const w = window as unknown as Record<string, unknown>;
if (!w[FLAG]) {
  w[FLAG] = true;
  window.addEventListener('keydown', onKey, true);
}

/** Reads the saved keybindings.json and puts its rules to work (start, and another window saved). */
export async function loadKeybindings(): Promise<void> {
  const text = await api().app.keybindingsJson();
  const r = parseKeybindingsJson(text, commandIds());
  if (r.ok) rules = r.rules;
  else {
    // Kept as they were; the file is fixed by opening it (the errors show there).
    toastError(`keybindings.json: ${r.errors.slice(0, 3).join(' · ')}`);
  }
  refreshVirtualDoc(KEYBINDINGS_TAB, text || KEYBINDINGS_TEMPLATE);
}

function commandIds(): ReadonlySet<string> | null {
  return deps ? new Set(deps.commands().map((c) => c.id)) : null;
}

/** Checks the edited text, then saves it and uses it. Nothing changes on an error. */
async function saveKeybindings(text: string): Promise<boolean> {
  const r = parseKeybindingsJson(text, commandIds());
  if (!r.ok) {
    toastError(`keybindings.json: ${r.errors.slice(0, 5).join(' · ')}`);
    return false;
  }
  const saved = await api().app.setKeybindingsJson(text);
  if (!saved.ok) {
    toastError(`keybindings.json: ${saved.error}`);
    return false;
  }
  rules = r.rules;
  return true;
}

let schemaSet = false;
/** Monaco's JSON language checks the tab against the commands that exist (and completes them). */
function schemaReady(): void {
  if (schemaSet || !deps) return;
  schemaSet = true;
  const json = monaco.json.jsonDefaults;
  const others = (json.diagnosticsOptions.schemas ?? []).filter((x) => x.uri !== SCHEMA_URI);
  json.setDiagnosticsOptions({
    ...json.diagnosticsOptions,
    validate: true,
    schemas: [
      ...others,
      {
        uri: SCHEMA_URI,
        fileMatch: [keybindingsUri().toString()],
        schema: keybindingsSchema(deps.commands().filter((c) => c.id !== 'app.requestClose')),
      },
    ],
  });
}

/**
 * App start: the keybindings.json tab can be opened (and restored with the session) and the
 * saved rules are put to work. Called by App, not on import: tests mock the store.
 */
export function startKeybindings(): Promise<void> {
  registerVirtualDoc(KEYBINDINGS_TAB, {
    uri: keybindingsUri,
    load: async () => {
      schemaReady();
      return (await api().app.keybindingsJson()) || KEYBINDINGS_TEMPLATE;
    },
    save: saveKeybindings,
  });
  return loadKeybindings().catch(() => undefined);
}

/** Preferencias: abrir keybindings.json. */
export async function openKeybindingsJson(): Promise<void> {
  setState({ modal: null });
  await openFile(KEYBINDINGS_TAB);
}
