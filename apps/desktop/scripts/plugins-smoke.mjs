// Smoke of 4.3a in the real app: plugins (skills, "/" commands, hooks, subagents and MCP
// servers in one folder or .zip), with the example plugins of test/fixtures/plugins.
// Checks:
// 1. Settings → Plugins: none installed («No tienes plugins instalados»).
// 2. «Instalar desde una carpeta» (the system dialog answers the Claude Code demo plugin): its
//    card says v1.2.0 · Claude Code, its skills, commands, subagent, hook and MCP server, and
//    the SessionStart hook it cannot use.
// 3. «Instalar desde un .zip» (the Kiro Power zipped like a GitHub download): its card.
// 4. Settings → MCP: the plugin's server «demo-echo» runs («plugin claude-demo»).
// 5. The chat's "/" list has the plugin's /hello (with its description).
// 6. Turned off: /hello leaves the "/" list and demo-echo leaves Settings → MCP.
// 7. «Quitar» the Kiro Power (with the confirmation): its folder is deleted.
// 8. No page errors. Screenshots in %TEMP%\zs-plugins-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/plugins-smoke.mjs
import { _electron as electron } from 'playwright';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { crc32 } from 'node:zlib';

const root = join(tmpdir(), 'zs-plugins-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const FIX = resolve('test/fixtures/plugins');
const home = mkdtempSync(join(tmpdir(), 'zs-plugins-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-plugins-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'tienda' }));
const pluginsDir = join(home, 'electron', 'plugins');

/** A stored .zip of a folder, inside `prefix` (like a GitHub download). */
function zipFolder(dir, out, prefix) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push([prefix + relative(dir, p).split(sep).join('/'), readFileSync(p)]);
    }
  };
  walk(dir);
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x800, 6);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    local.push(h, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(out, Buffer.concat([...local, cd, end]));
}
const kiroZip = join(root, 'stripe-power-main.zip');
zipFolder(join(FIX, 'kiro-power'), kiroZip, 'stripe-power-main/');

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
    await sleep(200);
  }
  throw new Error(`tiempo agotado: ${what}`);
};

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
const errors = [];
let win;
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

  /** The system file dialog answers `path` (Playwright cannot click a native dialog). */
  const dialogAnswers = (path) =>
    app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, path);
  const openSettings = async (section) => {
    if (!(await win.locator('.settings-nav-item').count()))
      await app.evaluate(({ Menu, BrowserWindow }) => {
        const find = (items) => {
          for (const it of items) {
            if (it.label === 'Ajustes…') return it;
            const sub = it.submenu && find(it.submenu.items);
            if (sub) return sub;
          }
          return null;
        };
        find(Menu.getApplicationMenu()?.items ?? []).click(
          undefined,
          BrowserWindow.getAllWindows()[0],
        );
      });
    await win
      .locator('.settings-nav-item', { hasText: new RegExp(`^\\s*${section}\\s*$`) })
      .click();
  };
  const closeSettings = async () => {
    await win.keyboard.press('Escape');
    await until(async () => (await win.locator('.settings-nav-item').count()) === 0, 'cerrar');
  };

  // 1 ------------------------------------------------------------ nothing installed
  await openSettings('Plugins');
  const section = win.locator('section.plugins');
  await section.waitFor();
  ok((await section.innerText()).includes('No tienes plugins instalados'), 'sin plugins al inicio');

  // 2 ------------------------------------------------------------ from a folder
  await dialogAnswers(join(FIX, 'claude-demo'));
  await section.getByRole('button', { name: 'Instalar desde una carpeta' }).click();
  // 4.3c: the review comes first; nothing is copied until «Instalar»
  const review = section.getByRole('group', { name: 'Revisión antes de instalar' });
  await review.waitFor({ timeout: 15_000 });
  await review.getByRole('button', { name: 'Instalar', exact: true }).click();
  const demo = section.locator('article.plugin', { hasText: 'claude-demo' });
  await demo.waitFor({ timeout: 15_000 });
  const demoText = await demo.innerText();
  ok(
    /v1\.2\.0/.test(demoText) && demoText.includes('Claude Code'),
    'tarjeta: v1.2.0 · Claude Code',
  );
  ok(demoText.includes('release-notes'), 'tarjeta: su skill release-notes');
  ok(
    ['/commit-msg', '/hello', '/review'].every((c) => demoText.includes(c)),
    'tarjeta: sus comandos /commit-msg, /hello, /review',
  );
  ok(demoText.includes('doc-writer'), 'tarjeta: su subagente doc-writer');
  ok(demoText.includes('demo-echo'), 'tarjeta: su servidor MCP demo-echo');
  ok(/Hooks\s+1/.test(demoText), 'tarjeta: 1 hook');
  ok(demoText.includes('SessionStart'), 'tarjeta: avisa del hook SessionStart que no usa');
  ok(
    existsSync(join(pluginsDir, 'claude-demo', '.claude-plugin', 'plugin.json')),
    'copiado a la carpeta de plugins',
  );
  await win.screenshot({ path: join(shots, '1-instalado-carpeta.png') });

  // 3 ------------------------------------------------------------ from a .zip
  await dialogAnswers(kiroZip);
  await section.getByRole('button', { name: 'Instalar desde un .zip' }).click();
  await review.waitFor({ timeout: 15_000 });
  await review.getByRole('button', { name: 'Instalar', exact: true }).click();
  const kiro = section.locator('article.plugin', { hasText: 'stripe-helper' });
  await kiro.waitFor({ timeout: 15_000 });
  const kiroText = await kiro.innerText();
  ok(kiroText.includes('Kiro Power'), 'el .zip: Kiro Power stripe-helper');
  ok(kiroText.includes('stripe-docs'), 'el .zip: su servidor MCP stripe-docs');
  await section.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '2-instalado-zip.png') });

  // 4 ------------------------------------------------------------ its MCP server
  await openSettings('MCP');
  const echoRow = win.locator('.mcp-server', { hasText: 'demo-echo' });
  await until(
    async () =>
      /plugin claude-demo/.test(await echoRow.innerText()) &&
      (await echoRow.locator('.mcp-dot.connected').count()) === 1,
    'demo-echo conectado',
  );
  ok(true, 'Ajustes → MCP: demo-echo conectado, «plugin claude-demo»');
  await echoRow.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '3-mcp.png') });
  await closeSettings();

  // 5 ------------------------------------------------------------ "/" in the chat
  const chat = win.locator('.chat-session:visible');
  const box = chat.locator('.chat-input textarea');
  const options = chat.locator('.chat-suggest [role="option"]');
  const hasHello = async () => {
    await box.fill('');
    await box.fill('/hel');
    await sleep(300);
    return (await options.filter({ hasText: 'hello' }).count()) > 0;
  };
  await until(hasHello, 'el comando /hello en la lista');
  const hello = await options.filter({ hasText: 'hello' }).first().innerText();
  ok(hello.includes('Greets someone from the demo plugin'), 'el chat ofrece /hello del plugin');
  await win.screenshot({ path: join(shots, '4-chat-hello.png') });
  await box.fill('');

  // 6 ------------------------------------------------------------ turned off
  await openSettings('Plugins');
  await demo.getByRole('switch', { name: 'Activado' }).uncheck();
  await closeSettings();
  await until(async () => !(await hasHello()), '/hello sale de la lista');
  ok(true, 'apagado: /hello ya no está en el chat');
  await box.fill('');
  await openSettings('MCP');
  await until(
    async () => (await win.locator('.mcp-server', { hasText: 'demo-echo' }).count()) === 0,
    'sin demo-echo',
  );
  ok(true, 'apagado: demo-echo sale de Ajustes → MCP');

  // 7 ------------------------------------------------------------ remove
  await openSettings('Plugins');
  await kiro.getByRole('button', { name: 'Quitar: stripe-helper' }).click();
  const confirm = win.getByRole('button', { name: 'Quitar', exact: true });
  await confirm.click();
  await until(async () => (await kiro.count()) === 0, 'stripe-helper quitado');
  ok(!existsSync(join(pluginsDir, 'stripe-helper')), 'quitado: su carpeta se borró');
  ok(
    (await demo.getByRole('switch', { name: 'Activado' }).isChecked()) === false,
    'claude-demo sigue apagado',
  );
  await win.screenshot({ path: join(shots, '5-quitado.png') });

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
