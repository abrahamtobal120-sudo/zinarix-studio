/**
 * 4.5a: import from VS Code, Cursor, Windsurf and JetBrains. Sample profiles of each editor live in
 * test/fixtures/import-editors/home (the folders they really use: AppData/Roaming/Code/User,
 * ~/.vscode/extensions, AppData/Roaming/JetBrains/IntelliJIdea2025.2…). The importer reads them with
 * the real extension store, which talks to a fake Open VSX (in-memory fetch serving small .vsix
 * files): settings, theme, keybindings.json, snippets and extensions, then undoing all of it.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type Prefs, type ThemeId } from '../src/shared/api';
import {
  SHARED_WHEN_KEYS,
  VSCODE_COMMANDS,
  JETBRAINS_ACTIONS,
  appendKeybindings,
  jetbrainsKeystroke,
  liveTemplateBody,
  mapThemeName,
  vscodeExtensionIds,
  whenIdentifiers,
  zoomLevelToPercent,
} from '../src/shared/importEditors';
import { EditorImporter, type ImportEnv } from '../src/main/importEditors';
import { ExtensionStore } from '../src/main/extensions/store';
import { CONTEXT_KEYS, KEYBINDINGS_TEMPLATE, parseKeybindingsJson } from '../src/renderer/keys';

const HOME = join(__dirname, 'fixtures', 'import-editors', 'home');
const ENV: ImportEnv = { home: HOME, appData: join(HOME, 'AppData', 'Roaming'), platform: 'win32' };

/** A minimal stored (uncompressed) zip, enough for readZip (as in textmate.test.ts). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const n = Buffer.from(name, 'utf8');
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(0x800, 6);
    loc.writeUInt32LE(data.length, 18);
    loc.writeUInt32LE(data.length, 22);
    loc.writeUInt16LE(n.length, 26);
    locals.push(loc, n, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** The extensions the fake Open VSX has (its own spelling of the namespace, as the real one). */
const OPEN_VSX: Record<
  string,
  { namespace: string; name: string; version: string; theme?: string }
> = {
  'esbenp/prettier-vscode': { namespace: 'esbenp', name: 'prettier-vscode', version: '11.0.2' },
  'pkief/material-icon-theme': {
    namespace: 'PKief',
    name: 'material-icon-theme',
    version: '5.40.0',
  },
  'zhuangtongfa/material-theme': {
    namespace: 'zhuangtongfa',
    name: 'material-theme',
    version: '3.20.7',
    theme: 'One Dark Pro',
  },
  'dracula-theme/theme-dracula': {
    namespace: 'dracula-theme',
    name: 'theme-dracula',
    version: '2.25.1',
    theme: 'Dracula Theme',
  },
  'ms-python/python': { namespace: 'ms-python', name: 'python', version: '2026.10.0' },
  'vscodevim/vim': { namespace: 'vscodevim', name: 'vim', version: '1.30.1' },
};

function vsixOf(e: (typeof OPEN_VSX)[string]): Buffer {
  const pkg = {
    name: e.name,
    publisher: e.namespace,
    version: e.version,
    contributes: e.theme
      ? { themes: [{ label: e.theme, uiTheme: 'vs-dark', path: './themes/t.json' }] }
      : {},
  };
  const files: Record<string, string> = { 'extension/package.json': JSON.stringify(pkg) };
  if (e.theme)
    files['extension/themes/t.json'] = JSON.stringify({
      colors: { 'editor.background': '#282c34', 'editor.foreground': '#abb2bf' },
      tokenColors: [],
    });
  return zip(files);
}

let openVsxDown = false;
const requests: string[] = [];
const fakeFetch = (async (input: string | URL) => {
  const url = String(input);
  requests.push(url);
  if (openVsxDown) throw new Error('getaddrinfo ENOTFOUND open-vsx.org');
  const file = /^https:\/\/open-vsx\.org\/api\/([^/]+)\/([^/]+)\/([^/]+)\/file\/x\.vsix$/.exec(url);
  if (file) {
    const e = OPEN_VSX[`${file[1]!.toLowerCase()}/${file[2]!.toLowerCase()}`];
    return e ? new Response(new Uint8Array(vsixOf(e))) : new Response('', { status: 404 });
  }
  const info = /^https:\/\/open-vsx\.org\/api\/([^/]+)\/([^/]+)$/.exec(url);
  if (info) {
    const key = `${decodeURIComponent(info[1]!).toLowerCase()}/${decodeURIComponent(info[2]!).toLowerCase()}`;
    const e = OPEN_VSX[key];
    if (!e) return new Response(JSON.stringify({ error: 'Extension not found' }), { status: 404 });
    return new Response(
      JSON.stringify({
        ...e,
        displayName: e.theme ?? e.name,
        files: {
          download: `https://open-vsx.org/api/${e.namespace}/${e.name}/${e.version}/file/x.vsix`,
        },
      }),
    );
  }
  return new Response('', { status: 404 });
}) as typeof fetch;

let dir: string;
let prefs: Prefs;
let theme: ThemeId;
let keybindings: string;
let store: ExtensionStore;

function importer(env: ImportEnv = ENV): EditorImporter {
  return new EditorImporter({
    env,
    store,
    prefs: () => prefs,
    setPrefs: (p) => {
      prefs = { ...prefs, ...p };
    },
    theme: () => theme,
    setTheme: (t) => {
      theme = t;
    },
    readKeybindings: () => keybindings,
    writeKeybindings: (t) => {
      keybindings = t;
    },
    backupFile: join(dir, 'import-backup.json'),
  });
}

const ALL = { settings: true, theme: true, keybindings: true, snippets: true };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zs-import-'));
  prefs = { ...DEFAULT_PREFS, keybindings: {} };
  theme = 'light';
  keybindings = '';
  openVsxDown = false;
  requests.length = 0;
  store = new ExtensionStore(dir, fakeFetch);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('finding the editors', () => {
  it('finds VS Code, Cursor, Windsurf and the newest version of each JetBrains IDE', async () => {
    const found = await importer().detect();
    expect(found.map((s) => s.id)).toEqual([
      'vscode',
      'cursor',
      'windsurf',
      'jetbrains:IntelliJIdea2025.2',
      'jetbrains:PyCharm2025.1',
      'jetbrains:AndroidStudio2025.1',
    ]);
    const code = found[0]!;
    expect(code.label).toBe('VS Code');
    expect(code.path).toBe(join(HOME, 'AppData', 'Roaming', 'Code', 'User'));
    expect(code.has).toEqual({
      settings: true,
      keybindings: true,
      snippets: true,
      extensions: true,
    });
    expect(found[2]!.has).toEqual({
      settings: true,
      keybindings: false,
      snippets: true,
      extensions: false,
    });
    const idea = found[3]!;
    expect(idea.label).toBe('IntelliJ IDEA Ultimate 2025.2');
    expect(idea.has).toEqual({
      settings: true,
      keybindings: true,
      snippets: true,
      extensions: true,
    });
    // An empty home finds nothing (and does not fail).
    const empty = mkdtempSync(join(tmpdir(), 'zs-import-empty-'));
    try {
      expect(await importer({ home: empty, appData: empty, platform: 'win32' }).detect()).toEqual(
        [],
      );
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('reads a folder chosen by hand (a VS Code User folder or a JetBrains config folder)', async () => {
    const imp = importer();
    const user = join(HOME, 'AppData', 'Roaming', 'Cursor', 'User');
    const v = await imp.addFolder(user);
    expect(v).toMatchObject({ id: `folder:${user}`, editor: 'vscode', path: user });
    expect((await imp.plan(v!.id)).theme?.name).toBe('Cursor Dark');
    // The folder above User works too.
    const v2 = await imp.addFolder(join(HOME, 'AppData', 'Roaming', 'Code'));
    expect(v2!.path).toBe(join(HOME, 'AppData', 'Roaming', 'Code', 'User'));
    const jb = await imp.addFolder(
      join(HOME, 'AppData', 'Roaming', 'JetBrains', 'IntelliJIdea2025.2'),
    );
    expect(jb).toMatchObject({ editor: 'jetbrains' });
    expect((await imp.plan(jb!.id)).theme?.builtin).toBe('dracula');
    expect(await imp.addFolder(join(HOME, '.vscode'))).toBeNull();
    // An id that was never found is refused (the screen cannot name any path it likes).
    await expect(imp.plan('folder:C:/Windows')).rejects.toThrow(/No se encontró/);
  });
});

describe('VS Code', () => {
  it('plans settings, theme, keybindings, snippets and extensions', async () => {
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('vscode');
    expect(Object.fromEntries(plan.settings.map((c) => [c.key, c.value]))).toEqual({
      fontSize: 15,
      fontFamily: "'Fira Code', Consolas, monospace",
      tabSize: 2,
      wordWrap: true,
      minimap: false,
      lineNumbers: true,
      formatOnSave: true,
      autoSave: true,
      uiZoom: 125,
    });
    expect(plan.settings.find((c) => c.key === 'fontSize')).toMatchObject({
      from: 'editor.fontSize',
      current: DEFAULT_PREFS.fontSize,
    });
    expect(plan.settingsSkipped).toEqual([
      'workbench.iconTheme',
      'editor.fontLigatures',
      '[python]',
      'git.autofetch',
    ]);
    // A theme from an extension: the closest built-in one, and the extension that brings it.
    expect(plan.theme).toEqual({ name: 'One Dark Pro', builtin: 'dark', exact: false });
    expect(plan.keybindings).toEqual([
      { key: 'ctrl+e', command: 'quickOpen', from: 'workbench.action.quickOpen' },
      { key: 'ctrl+shift+e', command: 'view.explorer', from: 'workbench.view.explorer' },
      {
        key: 'ctrl+k ctrl+t',
        command: 'view.toggleTheme',
        from: 'workbench.action.toggleLightDarkThemes',
      },
      {
        key: 'ctrl+alt+s',
        command: 'file.saveAll',
        when: 'editorTextFocus',
        from: 'workbench.action.files.saveAll',
      },
      { key: 'ctrl+p', command: '-quickOpen', from: '-workbench.action.quickOpen' },
    ]);
    expect(plan.keybindingsSkipped).toEqual([
      { key: 'ctrl+shift+7', from: 'editor.action.commentLine', reason: 'editor' },
      { key: 'ctrl+alt+t', from: 'workbench.action.terminal.toggleTerminal', reason: 'when' },
      { key: 'ctrl+alt+r', from: 'workbench.action.tasks.runTask', reason: 'args' },
      { key: 'ctrl+alt+g', from: 'gitlens.showGraph', reason: 'command' },
    ]);
    // javascript.json + typescriptreact.json (→ typescript) + comunes.code-snippets (scoped and "*").
    expect(plan.snippets.sort((a, b) => a.language.localeCompare(b.language))).toEqual([
      { language: '*', count: 1 },
      { language: 'javascript', count: 2 },
      { language: 'typescript', count: 2 },
    ]);
    expect(plan.extensions).toEqual([
      {
        id: 'esbenp.prettier-vscode',
        status: 'available',
        openVsx: {
          namespace: 'esbenp',
          name: 'prettier-vscode',
          version: '11.0.2',
          displayName: 'prettier-vscode',
        },
      },
      { id: 'github.copilot', status: 'missing' },
      {
        id: 'pkief.material-icon-theme',
        status: 'available',
        openVsx: {
          namespace: 'PKief',
          name: 'material-icon-theme',
          version: '5.40.0',
          displayName: 'material-icon-theme',
        },
      },
      {
        id: 'zhuangtongfa.material-theme',
        status: 'available',
        openVsx: {
          namespace: 'zhuangtongfa',
          name: 'material-theme',
          version: '3.20.7',
          displayName: 'One Dark Pro',
        },
      },
    ]);
    // Only looked up, nothing downloaded yet.
    expect(requests.some((u) => u.endsWith('.vsix'))).toBe(false);
  });

  it('applies everything, keeps the existing keybindings.json, and undo puts it all back', async () => {
    const before = KEYBINDINGS_TEMPLATE.replace(
      '[\n]',
      '[\n  { "key": "ctrl+e", "command": "quickOpen" }, // ya estaba\n]',
    );
    keybindings = before;
    prefs = { ...prefs, fontSize: 12, keybindings: { palette: 'Ctrl+Shift+P' } };
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('vscode');
    expect(plan.settings.find((c) => c.key === 'fontSize')!.current).toBe(12);
    const r = await imp.apply(
      'vscode',
      {
        ...ALL,
        extensions: ['esbenp.prettier-vscode', 'zhuangtongfa.material-theme', 'github.copilot'],
      },
      { extTheme: 'otro.tema/Algo' },
    );
    expect(r).toEqual({
      settings: 9,
      theme: { builtin: 'dark', name: 'One Dark Pro' },
      keybindings: { added: 4, duplicates: 1 },
      snippets: 5,
      extensions: {
        installed: ['esbenp.prettier-vscode', 'zhuangtongfa.material-theme'],
        failed: [],
      },
      canUndo: true,
    });
    expect(prefs).toMatchObject({ fontSize: 15, tabSize: 2, minimap: false, uiZoom: 125 });
    // Settings the import does not touch stay as they were.
    expect(prefs.keybindings).toEqual({ palette: 'Ctrl+Shift+P' });
    expect(theme).toBe('dark');
    // keybindings.json: the comments and the old rule stay, the new ones are valid rules.
    expect(keybindings.startsWith(before.slice(0, before.lastIndexOf(']')).trimEnd())).toBe(true);
    expect(keybindings).toContain('// ya estaba');
    expect(keybindings).toMatch(/\/\/ Importado de VS Code el \d{4}-\d\d-\d\d/);
    const parsed = parseKeybindingsJson(keybindings, null, false);
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.rules.map((x) => [x.keys.join(' '), x.command, x.whenText ?? ''])).toEqual([
        ['Ctrl+E', 'quickOpen', ''],
        ['Ctrl+Shift+E', 'view.explorer', ''],
        ['Ctrl+K Ctrl+T', 'view.toggleTheme', ''],
        ['Ctrl+Alt+S', 'file.saveAll', 'editorTextFocus'],
        ['Ctrl+P', '-quickOpen', ''],
      ]);
    // Snippets: a local extension the editor already knows how to apply; extensions from Open VSX.
    const exts = await store.list();
    expect(exts.map((e) => e.id).sort()).toEqual([
      'esbenp.prettier-vscode',
      'zhuangtongfa.material-theme',
      'zinarix-import.vscode-snippets',
    ]);
    const sn = exts.find((e) => e.id === 'zinarix-import.vscode-snippets')!;
    expect(sn.displayName).toBe('Fragmentos de VS Code');
    expect(sn.enabled).toBe(true);
    const js = sn.snippets.find((s) => s.language === 'javascript')!.snippets;
    expect(js['Console log']).toEqual({
      prefix: 'cl',
      body: ["console.log('$1', $1);", '$0'],
      description: 'console.log con etiqueta',
    });
    expect(js['Encabezado web']).toEqual({ prefix: 'hdr', body: ['/**', ' * ${1:Título}', ' */'] });
    // The extension theme the VS Code settings named is now installed (the screen switches to it).
    expect(exts.find((e) => e.id === 'zhuangtongfa.material-theme')!.themes[0]!.label).toBe(
      'One Dark Pro',
    );
    expect(await imp.lastImport()).toMatchObject({ source: 'VS Code' });

    // Undo.
    expect(await imp.undo()).toEqual({ source: 'VS Code', ui: { extTheme: 'otro.tema/Algo' } });
    expect(prefs.fontSize).toBe(12);
    expect(prefs.minimap).toBe(DEFAULT_PREFS.minimap);
    expect(prefs.keybindings).toEqual({ palette: 'Ctrl+Shift+P' });
    expect(theme).toBe('light');
    expect(keybindings).toBe(before);
    expect(await store.list()).toEqual([]);
    expect(await imp.lastImport()).toBeNull();
    expect(await imp.undo()).toBeNull();
  });

  it('imports only what is kept, and undo of a second import keeps the first one', async () => {
    const imp = importer();
    await imp.detect();
    await imp.apply('windsurf', { ...ALL, extensions: [] });
    expect(theme).toBe('hc-light');
    const first = (await store.list())[0]!;
    expect(first.id).toBe('zinarix-import.windsurf-snippets');
    expect(first.snippets).toEqual([
      {
        language: 'python',
        snippets: {
          Main: { prefix: 'main', body: ['if __name__ == "__main__":', '    ${1:main()}'] },
        },
      },
    ]);
    // Second import: only the settings of VS Code (no theme, no keys, no snippets, no extensions).
    const r = await imp.apply('vscode', {
      settings: true,
      theme: false,
      keybindings: false,
      snippets: false,
      extensions: [],
    });
    expect(r).toMatchObject({ settings: 9, theme: null, snippets: 0, keybindings: { added: 0 } });
    expect(theme).toBe('hc-light');
    expect(keybindings).toBe('');
    expect(requests.some((u) => u.endsWith('.vsix'))).toBe(false);
    await imp.undo();
    // Back to how the first import left it: its snippets are still there.
    expect(prefs.uiZoom).toBe(80);
    expect((await store.list()).map((e) => e.id)).toEqual(['zinarix-import.windsurf-snippets']);
  });

  it('a keybindings.json that is not a list stops the import before changing anything', async () => {
    keybindings = '{ "esto": "no es una lista" }';
    const imp = importer();
    await imp.detect();
    await expect(imp.apply('vscode', { ...ALL, extensions: [] })).rejects.toThrow(
      /no es una lista/,
    );
    expect(prefs.fontSize).toBe(DEFAULT_PREFS.fontSize);
    expect(theme).toBe('light');
    expect(await store.list()).toEqual([]);
    expect(await imp.lastImport()).toBeNull();
  });

  it('without Open VSX the rest still imports and the extensions say "unknown"', async () => {
    openVsxDown = true;
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('vscode');
    expect(plan.openVsxError).toMatch(/ENOTFOUND/);
    expect(new Set(plan.extensions.map((e) => e.status))).toEqual(new Set(['unknown']));
    const r = await imp.apply('vscode', { ...ALL, extensions: ['esbenp.prettier-vscode'] });
    expect(r.settings).toBe(9);
    expect(r.extensions).toEqual({ installed: [], failed: [] });
    // An extension already in Zinarix is not looked up again.
    openVsxDown = false;
    await store.install('esbenp', 'prettier-vscode');
    const again = await imp.plan('vscode');
    expect(again.extensions.find((e) => e.id === 'esbenp.prettier-vscode')!.status).toBe(
      'installed',
    );
  });
});

describe('Cursor and Windsurf', () => {
  it('Cursor: its own theme and AI commands, extensions read from the folders', async () => {
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('cursor');
    // The later "editor.fontSize" wins; tabSize 99 is outside what Zinarix accepts.
    expect(plan.settings.map((c) => [c.key, c.value])).toEqual([['fontSize', 14]]);
    expect(plan.settingsSkipped).toEqual(['editor.tabSize', 'cursor.cpp.enableAutoImport']);
    expect(plan.theme).toEqual({ name: 'Cursor Dark', builtin: 'dark', exact: true });
    expect(plan.keybindings.map((k) => [k.key, k.command])).toEqual([
      ['ctrl+l', 'chat.new'],
      ['ctrl+shift+k', 'ai.edit'],
    ]);
    expect(plan.keybindingsSkipped).toEqual([
      { key: 'ctrl+k', from: 'aipopup.action.modal.generate', reason: 'when' },
    ]);
    expect(plan.extensions.map((e) => [e.id, e.status])).toEqual([
      ['anysphere.cursorpyright', 'missing'],
      ['dracula-theme.theme-dracula', 'available'],
      ['ms-python.python', 'available'],
    ]);
  });

  it('Windsurf: a built-in high contrast theme and a smaller zoom', async () => {
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('windsurf');
    expect(plan.theme).toEqual({
      name: 'Default High Contrast Light',
      builtin: 'hc-light',
      exact: true,
    });
    expect(plan.settings).toEqual([
      { from: 'window.zoomLevel', key: 'uiZoom', value: 80, current: DEFAULT_PREFS.uiZoom },
    ]);
    expect(plan.snippets).toEqual([{ language: 'python', count: 1 }]);
    expect(plan.extensions).toEqual([]);
  });
});

describe('JetBrains', () => {
  it('reads the editor font, wraps, line numbers, indent, color scheme, keymap, live templates and plugins', async () => {
    const imp = importer();
    await imp.detect();
    const plan = await imp.plan('jetbrains:IntelliJIdea2025.2');
    expect(plan.source.label).toBe('IntelliJ IDEA Ultimate 2025.2');
    expect(plan.settings.map((c) => [c.from, c.key, c.value])).toEqual([
      ['FONT_SIZE', 'fontSize', 17],
      ['FONT_FAMILY', 'fontFamily', 'JetBrains Mono'],
      ['USE_SOFT_WRAPS', 'wordWrap', true],
      ['ARE_LINE_NUMBERS_SHOWN', 'lineNumbers', false],
      ['INDENT_SIZE', 'tabSize', 3],
    ]);
    // The editor's color scheme (Dracula) decides over the interface theme (dark).
    expect(plan.theme).toEqual({ name: 'Dracula', builtin: 'dracula', exact: true });
    // "Mio copia" builds on "Mio", which builds on the built-in $default keymap.
    expect(plan.keymapName).toBe('$default');
    expect(plan.keybindings.map((k) => [k.key, k.command, k.from])).toEqual([
      ['ctrl+e', 'quickOpen', 'GotoFile'],
      ['alt+f12', 'view.terminal', 'ActivateTerminalToolWindow'],
      ['ctrl+s', 'file.saveAll', 'SaveAll'],
      ['ctrl+k ctrl+s', 'file.saveAll', 'SaveAll'],
      ['meta+f12', 'showOutline', 'FileStructurePopup'],
    ]);
    expect(plan.keybindingsSkipped).toEqual([
      { key: 'ctrl+d', from: 'EditorDuplicate', reason: 'command' },
      { key: 'ctrl alt NUMPAD5', from: 'ShowSettings', reason: 'key' },
    ]);
    expect(plan.snippets.sort((a, b) => a.language.localeCompare(b.language))).toEqual([
      { language: '*', count: 1 },
      { language: 'java', count: 1 },
      { language: 'javascript', count: 1 },
      { language: 'typescript', count: 1 },
    ]);
    expect(plan.extensions).toEqual([
      expect.objectContaining({
        id: 'dracula-theme.theme-dracula',
        forPlugin: 'Dracula',
        status: 'available',
      }),
      expect.objectContaining({ id: 'vscodevim.vim', forPlugin: 'IdeaVim', status: 'available' }),
    ]);

    await imp.apply('jetbrains:IntelliJIdea2025.2', { ...ALL, extensions: [] });
    const sn = (await store.list()).find((e) => e.id === 'zinarix-import.jetbrains-snippets')!;
    const java = sn.snippets.find((s) => s.language === 'java')!.snippets;
    expect(java['Mios.sout2']).toEqual({
      prefix: 'sout2',
      body: 'System.out.println("${1:hola}\\\\n" + ${2:VAR});$0',
      description: 'Imprime con salto',
    });
    const any = sn.snippets.find((s) => s.language === '*')!.snippets;
    expect(any['Mios.precio']).toMatchObject({ body: 'Cuesta \\$ ${1:MONTO} y {llaves\\}' });
    expect(theme).toBe('dracula');
    const parsed = parseKeybindingsJson(keybindings, null, false);
    expect(parsed.ok && parsed.rules.map((x) => x.keys.join(' '))).toEqual([
      'Ctrl+E',
      'Alt+F12',
      'Ctrl+S',
      'Ctrl+K Ctrl+S',
      'Meta+F12',
    ]);
  });

  it('on macOS the meta key is ⌘ (cmd)', async () => {
    const imp = importer({ ...ENV, platform: 'darwin' });
    await imp.detect();
    const plan = await imp.plan('jetbrains:IntelliJIdea2025.2');
    expect(plan.keybindings.find((k) => k.from === 'FileStructurePopup')!.key).toBe('cmd+f12');
  });

  it('other IDEs: PyCharm (line numbers only) and Android Studio (light interface theme)', async () => {
    const imp = importer();
    await imp.detect();
    const py = await imp.plan('jetbrains:PyCharm2025.1');
    expect(py.settings.map((c) => [c.key, c.value])).toEqual([['lineNumbers', true]]);
    expect(py.theme).toBeNull();
    expect(py.keybindings).toEqual([]);
    const as = await imp.plan('jetbrains:AndroidStudio2025.1');
    expect(as.theme).toMatchObject({ name: 'JetBrainsLightTheme', builtin: 'light' });
  });
});

describe('pure parts', () => {
  it('every target command exists in the app and every shared `when` key in keys.ts', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'renderer', 'commands.ts'), 'utf8');
    for (const id of new Set([
      ...Object.values(VSCODE_COMMANDS),
      ...Object.values(JETBRAINS_ACTIONS),
    ]))
      expect(src, id).toContain(`id: '${id}'`);
    const ctx = new Set(CONTEXT_KEYS.map(([k]) => k));
    for (const k of SHARED_WHEN_KEYS) expect(ctx.has(k), k).toBe(true);
    expect(
      whenIdentifiers("editorFocus && resourceExtname == .md || editorLangId == 'python'"),
    ).toEqual(['editorFocus', 'resourceExtname', 'editorLangId']);
    expect(whenIdentifiers('!terminalFocus && config.editor.x')).toEqual([
      'terminalFocus',
      'config.editor.x',
    ]);
  });

  it('appendKeybindings works on an empty file, a trailing comma and comments, and skips repeats', () => {
    const rule = { key: 'ctrl+e', command: 'quickOpen', from: 'x' };
    const empty = appendKeybindings('', [rule], 'Importado');
    expect(parseKeybindingsJson(empty.text, null, false)).toMatchObject({ ok: true });
    const comma = appendKeybindings(
      '[\n  { "key": "ctrl+q", "command": "palette" }, // fin\n]',
      [rule],
      'I',
    );
    expect(comma.added).toBe(1);
    expect(parseKeybindingsJson(comma.text, null, false)).toMatchObject({ ok: true });
    const noComma = appendKeybindings(
      '[{ "key": "ctrl+q", "command": "palette" } /* a */]',
      [rule],
      'I',
    );
    const p = parseKeybindingsJson(noComma.text, null, false);
    expect(p.ok && p.rules.length).toBe(2);
    const again = appendKeybindings(noComma.text, [rule], 'I');
    expect(again).toEqual({ text: noComma.text, added: 0, duplicates: 1 });
    expect(() => appendKeybindings('{}', [rule], 'I')).toThrow();
  });

  it('themes, zoom, keystrokes, live templates and extension folders', () => {
    expect(mapThemeName('Default Dark Modern')).toMatchObject({ builtin: 'dark', exact: true });
    expect(mapThemeName('Default Light+')).toMatchObject({ builtin: 'light', exact: true });
    expect(mapThemeName('Default High Contrast')).toMatchObject({ builtin: 'hc-dark' });
    expect(mapThemeName('Monokai Dimmed')).toMatchObject({ builtin: 'monokai', exact: true });
    expect(mapThemeName('Solarized Light')).toMatchObject({ builtin: 'solarized-light' });
    expect(mapThemeName('GitHub Light Default')).toMatchObject({ builtin: 'github-light' });
    expect(mapThemeName('Darcula')).toMatchObject({ builtin: 'dark', exact: true });
    expect(mapThemeName('Catppuccin Latte Light')).toMatchObject({
      builtin: 'light',
      exact: false,
    });
    expect(mapThemeName('Tokyo Night')).toMatchObject({ builtin: 'dark', exact: false });
    expect([0, 1, 2, -1, -2, 9].map(zoomLevelToPercent)).toEqual([100, 125, 150, 80, 67, 300]);
    expect(jetbrainsKeystroke('ctrl shift OPEN_BRACKET', false)).toBe('ctrl+shift+[');
    expect(jetbrainsKeystroke('shift pressed SHIFT', false)).toBeNull();
    expect(jetbrainsKeystroke('meta alt L', true)).toBe('cmd+alt+l');
    expect(liveTemplateBody('a $X$ b $X$ c $Y$ $END$', { Y: '"y"' })).toBe(
      'a ${1:X} b $1 c ${2:y} $0',
    );
    expect(
      vscodeExtensionIds(
        null,
        ['A.B-1.0.0', 'c.d-2.3.4-darwin-arm64', 'not-an-ext', 'e.f-1.0.0'],
        '{"e.f-1.0.0":true}',
      ),
    ).toEqual(['a.b', 'c.d']);
  });
});
