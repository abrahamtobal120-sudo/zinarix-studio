import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ExtSnippetData, InstalledExtension } from '../shared/devtools.js';
import type { Prefs, ThemeId } from '../shared/api.js';
import {
  VSCODE_FAMILY,
  appendKeybindings,
  compareJbVersions,
  jetbrainsActiveKeymap,
  jetbrainsFolder,
  jetbrainsKeymapInfo,
  jetbrainsPluginEquivalents,
  jetbrainsTheme,
  mapJetbrainsKeymap,
  mapJetbrainsSettings,
  mapLiveTemplates,
  mapVscodeKeybindings,
  mapVscodeSettings,
  mapVscodeSnippets,
  parseJsonc,
  snippetCount,
  vscodeExtensionIds,
  vscodeTheme,
  type EditorId,
  type EditorSourceView,
  type ExtensionPlan,
  type ImportChoice,
  type ImportPlan,
  type ImportResult,
  type KeybindingsImport,
  type JetbrainsFiles,
  type SettingsImport,
  type ThemeImport,
} from '../shared/importEditors.js';
import { prefsShape } from './prefsSchema.js';

/**
 * 4.5a: import from VS Code, VS Code Insiders, VSCodium, Cursor, Windsurf and the JetBrains IDEs:
 * settings, keybindings, theme, snippets and the extensions that exist in Open VSX. This file finds
 * and reads their files (no Electron: the paths, the extension store and the preferences come in
 * from main.ts, so the test points it at sample profiles); shared/importEditors.ts translates them.
 * Nothing is written until `apply`, and `apply` keeps a backup so `undo` puts everything back.
 */

/** Where the editors keep their data on this computer. */
export interface ImportEnv {
  home: string;
  /** %APPDATA% on Windows, ~/Library/Application Support on macOS, ~/.config on Linux. */
  appData: string;
  platform: NodeJS.Platform;
}

export function systemEnv(): ImportEnv {
  const platform = process.platform;
  // For tests (scripts/import-editors-smoke.mjs): a home folder with sample profiles.
  const fake = process.env.ZINARIX_IMPORT_HOME;
  if (fake) return { home: fake, appData: join(fake, 'AppData', 'Roaming'), platform };
  const home = homedir();
  const appData =
    platform === 'win32'
      ? (process.env.APPDATA ?? join(home, 'AppData', 'Roaming'))
      : platform === 'darwin'
        ? join(home, 'Library', 'Application Support')
        : (process.env.XDG_CONFIG_HOME ?? join(home, '.config'));
  return { home, appData, platform };
}

/** The extension store calls the import needs (main/extensions/store.ts). */
export interface ImportStore {
  info(
    namespace: string,
    name: string,
  ): Promise<{ namespace: string; name: string; version: string; displayName: string } | null>;
  install(namespace: string, name: string): Promise<InstalledExtension>;
  uninstall(id: string): Promise<void>;
  list(): Promise<InstalledExtension[]>;
  installLocal(
    meta: {
      id: string;
      displayName: string;
      publisher: string;
      version: string;
      description: string;
    },
    contributions: Pick<InstalledExtension, 'themes' | 'languages' | 'snippets'>,
  ): Promise<void>;
  contributionsOf(id: string): Promise<{ meta: object; contributions: object } | null>;
}

export interface ImporterDeps {
  env: ImportEnv;
  store: ImportStore;
  prefs(): Prefs;
  setPrefs(patch: Partial<Prefs>): void;
  theme(): ThemeId;
  setTheme(theme: ThemeId): void;
  readKeybindings(): string;
  writeKeybindings(text: string): void;
  /** Where the backup of the last import is kept (for "Deshacer"). */
  backupFile: string;
}

/** A source with the folders it is read from (kept in main: the screen only sees its id). */
interface Source {
  view: EditorSourceView;
  kind: 'vscode' | 'jetbrains';
  /** VS Code family: the User folder. JetBrains: the config folder. */
  dir: string;
  /** VS Code family: the extensions folder. */
  extDir?: string;
}

/** What one source's files say, translated. */
interface SourceData {
  settings: SettingsImport;
  theme: ThemeImport | null;
  keybindings: KeybindingsImport;
  keymapName?: string | null;
  snippets: ExtSnippetData[];
  /** Extension ids to look up, with the JetBrains plugin each stands for. */
  extensions: { id: string; forPlugin?: string }[];
}

interface Backup {
  at: number;
  source: string;
  prefs: Prefs;
  theme: ThemeId;
  keybindings: string | null;
  snippetId: string | null;
  snippetBefore: { meta: object; contributions: object } | null;
  installed: string[];
  /** What the screen asked to keep (its extension theme before the import). */
  ui: unknown;
}

const MAX_FILE = 2 * 1024 * 1024;
const MAX_FILES = 300;

async function readText(path: string): Promise<string | null> {
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size > MAX_FILE) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function list(dir: string, dirs = false): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((d) => (dirs ? d.isDirectory() : d.isFile()))
      .map((d) => d.name)
      .sort()
      .slice(0, MAX_FILES);
  } catch {
    return [];
  }
}

async function readFiles(dir: string, ext: RegExp): Promise<{ name: string; text: string }[]> {
  const out: { name: string; text: string }[] = [];
  for (const name of await list(dir)) {
    if (!ext.test(name)) continue;
    const text = await readText(join(dir, name));
    if (text !== null) out.push({ name, text });
  }
  return out;
}

const valid = (key: keyof Prefs, value: unknown): boolean =>
  (prefsShape as Record<string, { safeParse(v: unknown): { success: boolean } }>)[key]?.safeParse(
    value,
  ).success ?? false;

/** A JSONC file, or undefined when it is missing or broken (a broken one is reported as skipped). */
function jsonc(text: string | null): { data: unknown; broken: boolean } {
  if (text === null) return { data: undefined, broken: false };
  try {
    return { data: parseJsonc(text), broken: false };
  } catch {
    return { data: undefined, broken: true };
  }
}

export class EditorImporter {
  private sources = new Map<string, Source>();
  private plans = new Map<string, ImportPlan>();
  private data = new Map<string, SourceData>();

  constructor(private readonly deps: ImporterDeps) {}

  // ---------------------------------------------------------------------------------------------
  // Finding the editors
  // ---------------------------------------------------------------------------------------------

  /** The editors with data on this computer (newest version of each JetBrains IDE). */
  async detect(): Promise<EditorSourceView[]> {
    const { env } = this.deps;
    const found: Source[] = [];
    for (const ed of VSCODE_FAMILY) {
      const dir = join(env.appData, ed.dataDir, 'User');
      const extDir = join(env.home, ed.extDir, 'extensions');
      const s = await this.vscodeSource(ed.id, ed.label, dir, extDir);
      if (s) found.push(s);
    }
    const jbRoots = [join(env.appData, 'JetBrains'), join(env.appData, 'Google')];
    const newest = new Map<string, { dir: string; label: string; version: string }>();
    for (const root of jbRoots)
      for (const name of await list(root, true)) {
        const p = jetbrainsFolder(name);
        if (!p) continue;
        const cur = newest.get(p.label);
        if (!cur || compareJbVersions(p.version, cur.version) < 0)
          newest.set(p.label, { dir: join(root, name), label: p.label, version: p.version });
      }
    for (const p of newest.values()) {
      const s = await this.jetbrainsSource(`${p.label} ${p.version}`, p.dir);
      if (s) found.push(s);
    }
    this.sources = new Map(found.map((s) => [s.view.id, s]));
    this.plans.clear();
    this.data.clear();
    return found.map((s) => s.view);
  }

  /**
   * A folder the person chose (a portable install, a copy from another PC): a VS Code `User`
   * folder (settings.json / keybindings.json / snippets) or a JetBrains config folder (options/).
   */
  async addFolder(dir: string): Promise<EditorSourceView | null> {
    let s: Source | null = null;
    if (existsSync(join(dir, 'options')) || existsSync(join(dir, 'keymaps')))
      s = await this.jetbrainsSource(basename(dir), dir, `folder:${dir}`);
    else {
      // The User folder itself, or the folder that holds it (".../Code").
      const user = existsSync(join(dir, 'User')) ? join(dir, 'User') : dir;
      s = await this.vscodeSource(
        'vscode',
        basename(dirname(user)) || 'VS Code',
        user,
        undefined,
        `folder:${dir}`,
      );
    }
    if (!s) return null;
    this.sources.set(s.view.id, s);
    return s.view;
  }

  private async vscodeSource(
    editor: EditorId,
    label: string,
    dir: string,
    extDir: string | undefined,
    id: string = editor,
  ): Promise<Source | null> {
    const has = {
      settings: existsSync(join(dir, 'settings.json')),
      keybindings: existsSync(join(dir, 'keybindings.json')),
      snippets: (await list(join(dir, 'snippets'))).some((n) => /\.(json|code-snippets)$/.test(n)),
      extensions: !!extDir && (await list(extDir, true)).length > 0,
    };
    if (!Object.values(has).some(Boolean)) return null;
    return { view: { id, editor, label, path: dir, has }, kind: 'vscode', dir, extDir };
  }

  private async jetbrainsSource(label: string, dir: string, id?: string): Promise<Source | null> {
    const has = {
      settings:
        existsSync(join(dir, 'options', 'editor.xml')) ||
        existsSync(join(dir, 'options', 'editor-font.xml')) ||
        existsSync(join(dir, 'options', 'laf.xml')) ||
        existsSync(join(dir, 'options', 'colors.scheme.xml')),
      keybindings: (await list(join(dir, 'keymaps'))).length > 0,
      snippets: (await list(join(dir, 'templates'))).length > 0,
      extensions: (await list(join(dir, 'plugins'), true)).length > 0,
    };
    if (!Object.values(has).some(Boolean)) return null;
    return {
      view: { id: id ?? `jetbrains:${basename(dir)}`, editor: 'jetbrains', label, path: dir, has },
      kind: 'jetbrains',
      dir,
    };
  }

  private source(id: string): Source {
    const s = this.sources.get(id);
    if (!s) throw new Error(`No se encontró «${id}». Vuelve a buscar los editores.`);
    return s;
  }

  // ---------------------------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------------------------

  private async read(s: Source): Promise<SourceData> {
    return s.kind === 'vscode' ? this.readVscode(s) : this.readJetbrains(s);
  }

  private async readVscode(s: Source): Promise<SourceData> {
    const settingsFile = jsonc(await readText(join(s.dir, 'settings.json')));
    const settings = mapVscodeSettings(settingsFile.data, valid);
    if (settingsFile.broken) settings.skipped.unshift('settings.json (no se pudo leer)');
    const keysFile = jsonc(await readText(join(s.dir, 'keybindings.json')));
    const keybindings = mapVscodeKeybindings(keysFile.data);
    const snippets = mapVscodeSnippets(
      await readFiles(join(s.dir, 'snippets'), /\.(json|code-snippets)$/),
    );
    let extensions: { id: string }[] = [];
    if (s.extDir) {
      const ids = vscodeExtensionIds(
        await readText(join(s.extDir, 'extensions.json')),
        await list(s.extDir, true),
        await readText(join(s.extDir, '.obsolete')),
      );
      extensions = ids.map((id) => ({ id }));
    }
    return {
      settings,
      theme: vscodeTheme(settingsFile.data),
      keybindings,
      snippets,
      extensions,
    };
  }

  private async readJetbrains(s: Source): Promise<SourceData> {
    const opt = (f: string) => readText(join(s.dir, 'options', f));
    const styles = await list(join(s.dir, 'codestyles'));
    const style = styles.includes('Default.xml')
      ? 'Default.xml'
      : styles.find((n) => n.endsWith('.xml'));
    const files: JetbrainsFiles = {
      editorFont: await opt('editor-font.xml'),
      editor: await opt('editor.xml'),
      codeStyle: style ? await readText(join(s.dir, 'codestyles', style)) : null,
      laf: await opt('laf.xml'),
      colors: await opt('colors.scheme.xml'),
    };
    const mac = this.deps.env.platform === 'darwin';
    // The keymap in use: a custom one (keymaps/*.xml, on top of its parents) or a built-in one.
    const active = jetbrainsActiveKeymap(await opt('keymap.xml'));
    const custom = new Map<string, { parent: string | null; text: string }>();
    for (const f of await readFiles(join(s.dir, 'keymaps'), /\.xml$/)) {
      const info = jetbrainsKeymapInfo(f.text);
      if (info.name) custom.set(info.name, { parent: info.parent, text: f.text });
    }
    // Without keymap.xml, the only custom keymap is the one in use (IDEs leave it out when it is the
    // default one, so with several we cannot tell).
    const start = active ?? (custom.size === 1 ? [...custom.keys()][0]! : null);
    const chain: string[] = [];
    for (let k = start; k && custom.has(k) && !chain.includes(k); k = custom.get(k)!.parent)
      chain.unshift(k);
    const keybindings: KeybindingsImport = { rules: [], skipped: [] };
    const byAction = new Map<string, KeybindingsImport['rules']>();
    for (const name of chain) {
      const m = mapJetbrainsKeymap(custom.get(name)!.text, mac);
      // A child keymap redefines the whole action: its keys replace the parent's.
      const mine = new Map<string, KeybindingsImport['rules']>();
      for (const r of m.rules) mine.set(r.from, [...(mine.get(r.from) ?? []), r]);
      for (const [a, rs] of mine) byAction.set(a, rs);
      keybindings.skipped.push(...m.skipped);
    }
    for (const rs of byAction.values()) keybindings.rules.push(...rs);
    const builtin = chain.length ? custom.get(chain[0]!)!.parent : (start ?? '$default');
    const plugins = await list(join(s.dir, 'plugins'), true);
    return {
      settings: mapJetbrainsSettings(files, valid),
      theme: jetbrainsTheme(files),
      keybindings,
      keymapName: builtin,
      snippets: mapLiveTemplates(await readFiles(join(s.dir, 'templates'), /\.xml$/)),
      extensions: jetbrainsPluginEquivalents(plugins).map((e) => ({
        id: e.id,
        forPlugin: e.plugin,
      })),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // The plan
  // ---------------------------------------------------------------------------------------------

  /** Everything the import of one source would do (extensions looked up in Open VSX). */
  async plan(id: string): Promise<ImportPlan> {
    const s = this.source(id);
    const d = await this.read(s);
    this.data.set(id, d);
    const cur = this.deps.prefs();
    const installed = new Set((await this.deps.store.list()).map((e) => e.id.toLowerCase()));
    let openVsxError: string | undefined;
    const extensions: ExtensionPlan[] = new Array(d.extensions.length);
    let next = 0;
    const worker = async () => {
      while (next < d.extensions.length) {
        const i = next++;
        const e = d.extensions[i]!;
        const base = { id: e.id, ...(e.forPlugin ? { forPlugin: e.forPlugin } : {}) };
        if (installed.has(e.id)) {
          extensions[i] = { ...base, status: 'installed' };
          continue;
        }
        const dot = e.id.indexOf('.');
        try {
          const info = await this.deps.store.info(e.id.slice(0, dot), e.id.slice(dot + 1));
          extensions[i] = info
            ? { ...base, status: 'available', openVsx: info }
            : { ...base, status: 'missing' };
        } catch (err) {
          openVsxError ??= (err as Error).message;
          extensions[i] = { ...base, status: 'unknown' };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, d.extensions.length) }, worker));
    const plan: ImportPlan = {
      source: s.view,
      settings: d.settings.changes.map((c) => ({ ...c, current: cur[c.key] })),
      settingsSkipped: d.settings.skipped,
      theme: d.theme,
      keybindings: d.keybindings.rules,
      keybindingsSkipped: d.keybindings.skipped,
      ...(s.kind === 'jetbrains' ? { keymapName: d.keymapName ?? null } : {}),
      snippets: d.snippets.map((x) => ({
        language: x.language,
        count: Object.keys(x.snippets).length,
      })),
      extensions,
      ...(openVsxError ? { openVsxError } : {}),
    };
    this.plans.set(id, plan);
    return plan;
  }

  // ---------------------------------------------------------------------------------------------
  // Applying and undoing
  // ---------------------------------------------------------------------------------------------

  /** Whether there is an import to undo, and from where. */
  async lastImport(): Promise<{ at: number; source: string } | null> {
    const b = await this.backup();
    return b ? { at: b.at, source: b.source } : null;
  }

  private async backup(): Promise<Backup | null> {
    const t = await readText(this.deps.backupFile);
    if (!t) return null;
    try {
      return JSON.parse(t) as Backup;
    } catch {
      return null;
    }
  }

  private async saveBackup(b: Backup): Promise<void> {
    await mkdir(dirname(this.deps.backupFile), { recursive: true });
    await writeFile(this.deps.backupFile, JSON.stringify(b));
  }

  /**
   * Does what the person kept of the plan. Saves the backup first (and again with the installed
   * extensions), so `undo` works even when something in the middle fails.
   */
  async apply(id: string, choice: ImportChoice, ui?: unknown): Promise<ImportResult> {
    const s = this.source(id);
    const plan = this.plans.get(id) ?? (await this.plan(id));
    const d = this.data.get(id)!;
    const { deps } = this;
    const snippetId = `zinarix-import.${s.view.editor}-snippets`;
    let keysBefore: string | null = null;
    try {
      keysBefore = deps.readKeybindings();
    } catch {
      keysBefore = null;
    }
    const backup: Backup = {
      at: Date.now(),
      source: s.view.label,
      prefs: deps.prefs(),
      theme: deps.theme(),
      keybindings: keysBefore,
      snippetId: choice.snippets && d.snippets.length ? snippetId : null,
      snippetBefore:
        choice.snippets && d.snippets.length ? await deps.store.contributionsOf(snippetId) : null,
      installed: [],
      ui: ui ?? null,
    };
    // Keybindings first: a keybindings.json that is not a list stops the import before any change.
    let keys = { added: 0, duplicates: 0 };
    let keysText: string | null = null;
    if (choice.keybindings && plan.keybindings.length) {
      const now = new Date();
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const r = appendKeybindings(
        keysBefore ?? '',
        plan.keybindings,
        `Importado de ${s.view.label} el ${date}`,
      );
      keys = { added: r.added, duplicates: r.duplicates };
      if (r.added) keysText = r.text;
    }
    await this.saveBackup(backup);

    let settings = 0;
    if (choice.settings && plan.settings.length) {
      const patch = Object.fromEntries(
        plan.settings.map((c) => [c.key, c.value]),
      ) as Partial<Prefs>;
      deps.setPrefs(patch);
      settings = plan.settings.length;
    }
    let theme: ImportResult['theme'] = null;
    if (choice.theme && plan.theme) {
      deps.setTheme(plan.theme.builtin);
      theme = { builtin: plan.theme.builtin, name: plan.theme.name };
    }
    if (keysText !== null) deps.writeKeybindings(keysText);
    let snippets = 0;
    if (backup.snippetId) {
      await deps.store.installLocal(
        {
          id: snippetId,
          displayName: `Fragmentos de ${s.view.label}`,
          publisher: 'Zinarix',
          version: '1.0.0',
          description: `Importados de ${s.view.label} (${s.view.path})`,
        },
        { themes: [], languages: [], snippets: d.snippets },
      );
      snippets = snippetCount(d.snippets);
    }
    const wanted = new Set(choice.extensions.map((x) => x.toLowerCase()));
    const installed: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const e of plan.extensions) {
      if (!wanted.has(e.id) || e.status !== 'available' || !e.openVsx) continue;
      try {
        const x = await deps.store.install(e.openVsx.namespace, e.openVsx.name);
        installed.push(x.id);
        backup.installed.push(x.id);
        await this.saveBackup(backup);
      } catch (err) {
        failed.push({ id: e.id, error: (err as Error).message });
      }
    }
    return {
      settings,
      theme,
      keybindings: keys,
      snippets,
      extensions: { installed, failed },
      canUndo: true,
    };
  }

  /** Puts back what the last import changed. Returns what the screen asked to keep. */
  async undo(): Promise<{ source: string; ui: unknown } | null> {
    const b = await this.backup();
    if (!b) return null;
    const { deps } = this;
    deps.setPrefs(b.prefs);
    deps.setTheme(b.theme);
    deps.writeKeybindings(b.keybindings ?? '');
    if (b.snippetId) {
      if (b.snippetBefore)
        await deps.store.installLocal(
          b.snippetBefore.meta as unknown as Parameters<ImportStore['installLocal']>[0],
          b.snippetBefore.contributions as unknown as Parameters<ImportStore['installLocal']>[1],
        );
      else await deps.store.uninstall(b.snippetId);
    }
    for (const id of b.installed) {
      try {
        await deps.store.uninstall(id);
      } catch {
        // already removed by hand
      }
    }
    await rm(deps.backupFile, { force: true });
    return { source: b.source, ui: b.ui };
  }
}
