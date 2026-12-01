// Smoke of 4.5a in the real app: importing from VS Code and JetBrains, with clicks.
// The importer reads the sample profiles of test/fixtures/import-editors/home
// (ZINARIX_IMPORT_HOME); the extensions are looked up and installed from the real Open VSX.
// Checks:
// 1. The palette command opens Settings → «Importar de otro editor» with the 6 editors found.
// 2. «Revisar: VS Code»: settings (now → becomes), theme «One Dark Pro», 5 shortcuts, snippets
//    and extensions with their real Open VSX status (GitHub Copilot is not there).
// 3. «Importar» (only One Dark Pro of the extensions): the preferences change, keybindings.json
//    gets the rules, the snippets become an extension and One Dark Pro (installed from Open VSX)
//    is the theme in use.
// 4. In the editor: Ctrl+E opens the quick open (imported shortcut) and «cl» offers the
//    imported snippet.
// 5. «Deshacer» puts back preferences, theme, keybindings.json and removes what it installed.
// 6. IntelliJ IDEA: its keymap note and live templates, imported without extensions: Dracula.
// 7. No page errors. Screenshots in %TEMP%\zs-import-smoke\shots.
// Needs internet (Open VSX). Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/import-editors-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(tmpdir(), 'zs-import-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const home = mkdtempSync(join(tmpdir(), 'zs-import-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-import-ws-')), 'proyecto');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'app.js'), '// prueba\n');
const userData = join(home, 'electron');
const keysFile = join(userData, 'keybindings.json');

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 30_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(250);
  }
  throw new Error(`tiempo agotado: ${what}`);
};

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    ZINARIX_IMPORT_HOME: join(process.cwd(), 'test', 'fixtures', 'import-editors', 'home'),
  },
});
const errors = [];
let win;
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) });
try {
  win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1400, height: 950 }),
  );
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  await sleep(1000);
  await win.keyboard.press('Escape');
  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, c) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command: c,
        }),
      id,
    );
  const prefs = () => win.evaluate(() => window.omni.app.prefs());
  const bg = () =>
    win.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase(),
    );
  const bgBefore = await bg();
  const before = await prefs();

  // 1 ------------------------------------------------------------ the editors found
  await command('app.importEditor');
  const section = win.locator('section.import-editors');
  await section.waitFor({ timeout: 15_000 });
  const rows = section.locator('.import-sources li');
  await until(async () => (await rows.count()) === 6, '6 editores');
  const names = (await rows.allInnerTexts()).map((t) => t.split('\n')[0]);
  ok(
    JSON.stringify(names) ===
      JSON.stringify([
        'VS Code',
        'Cursor',
        'Windsurf',
        'IntelliJ IDEA Ultimate 2025.2',
        'PyCharm 2025.1',
        'Android Studio 2025.1',
      ]),
    `el comando de la paleta abre «Importar de otro editor» con 6 editores: ${names.join(', ')}`,
  );
  await shot('1-editores');

  // 2 ------------------------------------------------------------ the plan of VS Code
  await section.getByRole('button', { name: 'Revisar: VS Code' }).click();
  const plan = section.locator('.import-plan');
  await plan.waitFor({ timeout: 60_000 });
  const pt = await plan.innerText();
  ok(
    /editor\.fontSize\s+fontSize\s+14\s+15/.test(pt) && pt.includes('Ajustes (9)'),
    'Ajustes (9): editor.fontSize → fontSize, de 14 a 15',
  );
  ok(
    pt.includes('«One Dark Pro» → Oscuro (el más parecido)'),
    'Tema: «One Dark Pro» → Oscuro, el más parecido',
  );
  ok(
    pt.includes('Atajos (5)') && pt.includes('ctrl+e') && pt.includes('No se importan (4)'),
    'Atajos (5) y «No se importan (4)»',
  );
  ok(pt.includes('Fragmentos (5)') && pt.includes('todos los lenguajes (1)'), 'Fragmentos (5)');
  const ext = (id) => plan.locator('.import-exts li', { hasText: id });
  const st = async (id) => (await ext(id).innerText()).replace(/\s+/g, ' ');
  ok(
    /En Open VSX · v\d/.test(await st('material-theme')) &&
      /En Open VSX · v\d/.test(await st('prettier-vscode')) &&
      (await st('copilot')).includes('No está en Open VSX'),
    'Open VSX real: One Dark Pro y Prettier están, GitHub Copilot no',
  );
  ok(
    (await st('material-icon-theme')).includes('PKief.material-icon-theme'),
    'el id sale como lo escribe Open VSX (PKief.material-icon-theme)',
  );
  await shot('2-plan-vscode');

  // 3 ------------------------------------------------------------ import
  await ext('prettier-vscode').getByRole('checkbox').uncheck();
  await ext('material-icon-theme').getByRole('checkbox').uncheck();
  await plan.getByRole('button', { name: 'Importar', exact: true }).click();
  const result = section.locator('.import-result');
  await result.waitFor({ timeout: 5 * 60_000 });
  const rt = (await result.innerText()).replace(/\s+/g, ' ');
  ok(
    rt.includes('Importado de VS Code: 9 ajustes · tema Oscuro · 5 atajos') &&
      rt.includes('5 fragmentos · 1 extensiones'),
    `resultado: ${rt}`,
  );
  const p = await prefs();
  ok(
    p.fontSize === 15 && p.tabSize === 2 && p.uiZoom === 125 && p.minimap === false,
    'las preferencias cambiaron (letra 15, tabulación 2, zoom 125 %, sin minimapa)',
  );
  const keys = readFileSync(keysFile, 'utf8');
  ok(
    /\/\/ Importado de VS Code el/.test(keys) &&
      keys.includes('{ "key": "ctrl+shift+e", "command": "view.explorer" }'),
    'keybindings.json tiene las reglas importadas',
  );
  const installed = await win.evaluate(() => window.omni.extensions.list());
  ok(
    installed
      .map((e) => e.id)
      .sort()
      .join(',') === 'zhuangtongfa.material-theme,zinarix-import.vscode-snippets',
    `instalado: ${installed.map((e) => e.id).join(', ')}`,
  );
  await until(async () => (await bg()) !== bgBefore, 'el tema cambia');
  ok((await bg()) === '#282c34', `el tema en uso es One Dark Pro de Open VSX (--bg ${await bg()})`);
  await shot('3-importado');

  // 4 ------------------------------------------------------------ shortcut and snippet
  await win.locator('.settings [data-modal-close]').first().click();
  await win.locator('.settings').waitFor({ state: 'detached' });
  const row = win.locator('.tree-row', { hasText: 'app.js' }).first();
  if (!(await row.isVisible().catch(() => false))) await command('view.explorer');
  await row.click();
  const editor = win.locator('.monaco-editor').first();
  await editor.waitFor({ timeout: 20_000 });
  await editor.click();
  await win.keyboard.press('Control+End');
  await win.keyboard.press('Enter');
  await win.keyboard.type('cl');
  await win.keyboard.press('Control+Space');
  const suggest = win.locator('.suggest-widget');
  await until(
    async () => (await suggest.innerText()).includes('cl'),
    'sugerencias con el fragmento',
    10_000,
  ).catch(() => {});
  await shot('4-fragmento');
  const sg = await suggest.innerText().catch(() => '');
  ok(sg.includes('Console log') || /\bcl\b/.test(sg), `«cl» ofrece el fragmento importado`);
  await win.keyboard.press('Enter');
  await sleep(300);
  const text = await win.evaluate(() => {
    const m = window.monaco?.editor.getModels().find((x) => x.uri.path.endsWith('app.js'));
    return m?.getValue() ?? document.querySelector('.monaco-editor .view-lines')?.textContent;
  });
  ok(
    /console\.log\(''/.test(text ?? ''),
    `el fragmento se escribe (console.log('$1', $1)): ${JSON.stringify(text)}`,
  );
  await win.keyboard.press('Escape');
  await win.keyboard.press('Control+e');
  const quick = win.locator('.quick-pick');
  await until(async () => (await quick.count()) > 0, 'Ctrl+E abre la apertura rápida', 5000).catch(
    () => {},
  );
  ok((await quick.count()) > 0, 'Ctrl+E (atajo importado) abre la apertura rápida de archivos');
  await shot('5-atajo');
  await win.keyboard.press('Escape');

  // 5 ------------------------------------------------------------ undo
  await command('app.importEditor');
  await section.waitFor({ timeout: 15_000 });
  const lastBox = section.locator('.import-last');
  await lastBox.waitFor({ timeout: 10_000 });
  ok(
    (await lastBox.innerText()).includes('Última importación: VS Code'),
    '«Última importación: VS Code»',
  );
  await lastBox.getByRole('button', { name: 'Deshacer' }).click();
  await win.locator('.confirm-dialog').getByRole('button', { name: 'Deshacer' }).click();
  await until(async () => (await lastBox.count()) === 0, 'deshecho', 60_000);
  const q = await prefs();
  ok(
    q.fontSize === before.fontSize && q.uiZoom === before.uiZoom && q.minimap === before.minimap,
    'las preferencias vuelven a como estaban',
  );
  ok(readFileSync(keysFile, 'utf8') === '', 'keybindings.json vuelve a como estaba (vacío)');
  ok(
    (await win.evaluate(() => window.omni.extensions.list())).length === 0,
    'se quitaron el tema y los fragmentos',
  );
  await until(async () => (await bg()) === bgBefore, 'el tema de antes');
  ok(true, `el tema vuelve al de antes (--bg ${bgBefore})`);
  await shot('6-deshecho');

  // 6 ------------------------------------------------------------ JetBrains
  await section.getByRole('button', { name: 'Revisar: IntelliJ IDEA Ultimate 2025.2' }).click();
  await plan.waitFor({ timeout: 60_000 });
  const jt = await plan.innerText();
  const want = [
    'mapa de atajos «$default»',
    'Atajos (5)',
    '«Dracula» → Drácula',
    'en lugar del plugin «IdeaVim»',
    'Fragmentos (4)',
  ];
  const missing = want.filter((w) => !jt.includes(w));
  ok(
    missing.length === 0,
    `IntelliJ: mapa «$default», 5 atajos propios, tema Dracula, 4 plantillas y Vim en lugar de IdeaVim${missing.length ? ` (falta: ${missing.join(' | ')})` : ''}`,
  );
  await shot('7-plan-intellij');
  for (const id of ['vscodevim.vim', 'dracula-theme.theme-dracula'])
    await plan.locator('.import-exts li', { hasText: id }).getByRole('checkbox').uncheck();
  await plan.getByRole('button', { name: 'Importar', exact: true }).click();
  await result.waitFor({ timeout: 60_000 });
  const settings = await win.evaluate(() => window.omni.ai.settings());
  ok(settings.theme === 'dracula', `el tema queda Dracula (${settings.theme})`);
  const r = await prefs();
  ok(
    r.fontSize === 17 && r.tabSize === 3 && r.lineNumbers === false,
    'letra 17, sangría 3, sin números de línea',
  );
  ok(
    existsSync(keysFile) && readFileSync(keysFile, 'utf8').includes('"key": "ctrl+k ctrl+s"'),
    'el acorde Ctrl+K Ctrl+S de JetBrains llega a keybindings.json',
  );
  await shot('8-intellij-importado');

  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => {});
} finally {
  await app.close().catch(() => {});
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
