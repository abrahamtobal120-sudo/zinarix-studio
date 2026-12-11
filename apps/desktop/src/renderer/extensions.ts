import { DEFAULT_PREFS } from '../shared/api';
import type {
  ExtEditorDefaults,
  ExtIconAssociations,
  ExtIconTheme,
  InstalledExtension,
} from '../shared/devtools';
import { extThemeId, langConfig, snippetItems, themeToApp } from '../shared/extContrib';
import { setExtensionKeybindings } from './keybindings';
import { errText } from './errText';
import { addLanguageFiles, languageFor, monaco } from './monaco';
import { setExtensionGrammars } from './tmMonaco';
import { api, applyTheme, getState } from './store';
import { setThemedIcon } from './components/icons';
import {
  EXT_THEME_KEY,
  extThemeOverride,
  reloadExtThemeOverride,
  setExtThemeOverride,
} from './themes';

/**
 * B6: applies what the installed extensions contribute (see shared/extContrib.ts):
 * languages and snippets go to Monaco, and one of their color themes can replace the app's.
 */

let installed: InstalledExtension[] = [];
const listeners = new Set<() => void>();
/** Snippet providers of the enabled extensions (replaced on every reload). */
let snippetProviders: monaco.IDisposable[] = [];
/** Languages already registered: Monaco cannot forget one, so each is added once. */
const registered = new Set<string>();

/** Grows on every change of the installed list or of the theme in use. */
let version = 0;
export function extensionsVersion(): number {
  return version;
}
function notify(): void {
  version++;
  for (const fn of listeners) fn();
}

export function installedExtensions(): InstalledExtension[] {
  return installed;
}

/** False until the first read of the installed list has answered. */
let loaded = false;
/** Why the last read of the installed list failed, or null when it worked. */
let listError: string | null = null;
export function extensionsLoaded(): boolean {
  return loaded;
}
export function extensionsListError(): string | null {
  return listError;
}

export function onExtensions(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export interface ExtThemeChoice {
  id: string;
  label: string;
  extension: string;
  dark: boolean;
  /** bg, side bar, accent and text, for the preview card. */
  preview: { bg: string; side: string; accent: string; fg: string };
}

/** Themes of the enabled extensions. */
export function extThemes(): ExtThemeChoice[] {
  const out: ExtThemeChoice[] = [];
  for (const ext of installed) {
    if (!ext.enabled) continue;
    for (const th of ext.themes) {
      const app = themeToApp(th);
      out.push({
        id: extThemeId(ext.id, th.label),
        label: th.label,
        extension: ext.displayName,
        dark: app.dark,
        preview: {
          bg: app.vars['--bg']!,
          side: app.vars['--bg-2']!,
          accent: app.vars['--accent']!,
          fg: app.vars['--fg']!,
        },
      });
    }
  }
  return out;
}

export function activeExtTheme(): string | null {
  return extThemeOverride()?.id ?? null;
}

function findTheme(id: string) {
  for (const ext of installed)
    if (ext.enabled)
      for (const th of ext.themes) if (extThemeId(ext.id, th.label) === id) return th;
  return null;
}

/** Shows a theme of an extension (false when it is not installed or Monaco refuses it). */
export function showExtTheme(id: string): boolean {
  const th = findTheme(id);
  if (!th) return false;
  const app = themeToApp(th);
  try {
    setExtThemeOverride({
      id,
      dark: app.dark,
      vars: app.vars,
      editor: app.editor,
      rules: app.rules,
    });
  } catch {
    setExtThemeOverride(null);
    applyTheme(getState().settings.theme);
    return false;
  }
  applyTheme(getState().settings.theme);
  notify();
  return true;
}

/** Back to the built-in theme chosen in Settings. */
export function clearExtTheme(): void {
  if (!extThemeOverride()) return;
  setExtThemeOverride(null);
  applyTheme(getState().settings.theme);
  notify();
}

function registerLanguages(ext: InstalledExtension): void {
  const known = new Set(monaco.languages.getLanguages().map((l) => l.id));
  for (const lang of ext.languages) {
    if (registered.has(lang.id)) continue;
    registered.add(lang.id);
    const extensions = lang.extensions ?? [];
    const filenames = lang.filenames ?? [];
    // A language Monaco already colors keeps its own definition; only new file names are added.
    if (!known.has(lang.id)) {
      monaco.languages.register({ id: lang.id, extensions, filenames, aliases: lang.aliases });
      try {
        monaco.languages.setLanguageConfiguration(lang.id, langConfig(lang.configuration));
      } catch {
        // a configuration Monaco refuses only loses brackets and comments
      }
    }
    addLanguageFiles(lang.id, extensions, filenames);
  }
}

function registerSnippets(list: InstalledExtension[]): void {
  for (const d of snippetProviders) d.dispose();
  snippetProviders = [];
  const known = new Set(monaco.languages.getLanguages().map((l) => l.id));
  const byLang = new Map<string, { ext: string; items: ReturnType<typeof snippetItems> }[]>();
  for (const ext of list)
    for (const s of ext.snippets) {
      // 4.5a: "*" (snippets imported for every language) is Monaco's selector for all of them.
      if (s.language !== '*' && !known.has(s.language)) continue;
      const items = snippetItems(s.snippets);
      if (!items.length) continue;
      const cur = byLang.get(s.language) ?? [];
      cur.push({ ext: ext.displayName, items });
      byLang.set(s.language, cur);
    }
  for (const [language, groups] of byLang)
    snippetProviders.push(
      monaco.languages.registerCompletionItemProvider(language, {
        provideCompletionItems(model, position) {
          const word = model.getWordUntilPosition(position);
          const range = new monaco.Range(
            position.lineNumber,
            word.startColumn,
            position.lineNumber,
            word.endColumn,
          );
          return {
            suggestions: groups.flatMap((g) =>
              g.items.map((it) => ({
                label: { label: it.prefix, description: it.name },
                kind: monaco.languages.CompletionItemKind.Snippet,
                detail: g.ext,
                documentation: it.description || it.body,
                insertText: it.body,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                range,
              })),
            ),
          };
        },
      }),
    );
}

const iconThemeKey = 'zs.fileIconTheme';
const iconThemes = new Map<string, ExtIconTheme>();

export function activeIconTheme(): string | null {
  try {
    return globalThis.localStorage?.getItem(iconThemeKey) ?? null;
  } catch {
    return null;
  }
}

export function selectIconTheme(id: string | null): void {
  if (id) localStorage.setItem(iconThemeKey, id);
  else localStorage.removeItem(iconThemeKey);
  notify();
}

export function themedIcon(name: string, folder: boolean, open = false): string | undefined {
  const selection = activeIconTheme();
  const theme = selection ? iconThemes.get(selection) : undefined;
  if (!theme) return undefined;
  const root = document.documentElement;
  const light = root.dataset.theme === 'light';
  const override =
    root.dataset.contrast === 'high' ? theme.highContrast : light ? theme.light : undefined;
  const table = (key: keyof ExtIconAssociations, value: string) => {
    const lookup = (source: ExtIconAssociations | undefined) => {
      const map = source?.[key];
      return typeof map === 'object' && Object.hasOwn(map, value) ? map[value] : undefined;
    };
    return lookup(override) ?? lookup(theme);
  };
  const lower = name.toLowerCase();
  const suffixes = lower.split('.').slice(1);
  const id = folder
    ? ((open ? table('folderNamesExpanded', lower) : undefined) ??
      table('folderNames', lower) ??
      (open ? (override?.folderExpanded ?? theme.folderExpanded) : undefined) ??
      override?.folder ??
      theme.folder)
    : (table('fileNames', lower) ??
      suffixes.map((_, i) => table('fileExtensions', suffixes.slice(i).join('.'))).find(Boolean) ??
      table('languageIds', languageFor(name)) ??
      override?.file ??
      theme.file);
  return id && Object.hasOwn(theme.icons, id) ? theme.icons[id] : undefined;
}
setThemedIcon(themedIcon);

const originalIndent = new WeakMap<monaco.editor.ITextModel, boolean>();

export function extensionEditorOptions(
  model: monaco.editor.ITextModel,
  tabSize: number,
): ExtEditorDefaults {
  if (model.uri.scheme !== 'file') return { tabSize };
  const id = model.getLanguageId();
  let defaults: ExtEditorDefaults = {};
  for (const ext of installed) {
    if (!ext.enabled) continue;
    defaults = { ...defaults, ...ext.editorDefaults?.['*'], ...ext.editorDefaults?.[id] };
  }
  const options: ExtEditorDefaults = {
    tabSize: tabSize === DEFAULT_PREFS.tabSize ? (defaults.tabSize ?? tabSize) : tabSize,
  };
  if (defaults.insertSpaces !== undefined) {
    if (!originalIndent.has(model)) originalIndent.set(model, model.getOptions().insertSpaces);
    options.insertSpaces = defaults.insertSpaces;
  } else if (originalIndent.has(model)) {
    options.insertSpaces = originalIndent.get(model);
    originalIndent.delete(model);
  }
  return options;
}

const schemaPrefix = 'zinarix-extension:/';
let extensionSchemas = new Set<string>();
function registerSchemas(enabled: InstalledExtension[]): void {
  const json = monaco.json?.jsonDefaults;
  if (!json) return;
  const previous = json.diagnosticsOptions.schemas ?? [];
  const schemas = enabled.flatMap((ext) =>
    (ext.jsonSchemas ?? []).map((schema, index) => ({
      ...schema,
      uri: schema.schema ? `${schemaPrefix}${ext.id}/${index}` : schema.uri,
    })),
  );
  const kept = previous.filter((schema) => !extensionSchemas.has(schema.uri));
  extensionSchemas = new Set(schemas.map((schema) => schema.uri));
  json.setDiagnosticsOptions({
    ...json.diagnosticsOptions,
    schemas: [...kept, ...schemas],
  });
}

let loadSequence = 0;
/** Reads the installed extensions and applies them. Safe to call again after any change. */
export async function loadExtensions(): Promise<InstalledExtension[]> {
  const sequence = ++loadSequence;
  try {
    const list = await api().extensions.list();
    if (sequence !== loadSequence) return installed;
    installed = list;
    listError = null;
  } catch (e) {
    if (sequence !== loadSequence) return installed;
    installed = [];
    listError = errText(e);
  }
  loaded = true;
  const enabled = installed.filter((e) => e.enabled);
  for (const ext of enabled) registerLanguages(ext);
  // 0B.4: after the languages, so a grammar finds the language it colors.
  setExtensionGrammars(enabled.flatMap((e) => e.grammars ?? []));
  registerSnippets(enabled);
  setExtensionKeybindings(enabled.flatMap((ext) => ext.keybindings ?? []));
  registerSchemas(enabled);
  iconThemes.clear();
  for (const ext of enabled)
    for (const theme of ext.iconThemes ?? []) iconThemes.set(extThemeId(ext.id, theme.id), theme);
  const selected = activeIconTheme();
  if (!listError && selected && !iconThemes.has(selected)) localStorage.removeItem(iconThemeKey);
  // The chosen theme went away (uninstalled or disabled): back to the built-in one.
  const active = extThemeOverride();
  if (active && !findTheme(active.id)) {
    setExtThemeOverride(null);
    applyTheme(getState().settings.theme);
  }
  notify();
  return installed;
}

let started = false;
/** Called once when the app starts. */
export function startExtensions(): void {
  if (started) return;
  started = true;
  void loadExtensions();
  api().on((ev) => {
    if (ev.type === 'extensions:changed') void loadExtensions();
  });
  // Another window picked or left an extension theme.
  window.addEventListener('storage', (e) => {
    if (e.key === iconThemeKey) notify();
    if (e.key !== EXT_THEME_KEY) return;
    reloadExtThemeOverride();
    applyTheme(getState().settings.theme);
    notify();
  });
}
