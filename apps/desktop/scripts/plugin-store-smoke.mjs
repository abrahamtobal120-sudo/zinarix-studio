// Smoke of 4.3b in the real app: the plugin store (signed catalog/plugins.json).
// Checks:
// 1. The palette command «Tienda de plugins» opens Settings → Tienda de plugins: «Catálogo
//    firmado · el que trae la app», every entry, and the automatic check for a newer catalog
//    (a local server that has none yet: it says HTTP 404 and keeps working).
// 2. Search «commits» → only «Commits convencionales»; «Instalar» (one click) installs it.
// 3. «Brave Search» asks for its key: «Instalar» empty says what is missing; with the key it
//    installs, the key is not in any file in plain text (sealed store), «Configurar» says it
//    is saved, and Settings → MCP lists its server «plugin brave-search» without the key.
// 4. A newer catalog signed with the real key (serial 2, Commits convencionales 1.1.0):
//    «Buscar actualizaciones» uses it («descargado»), shows «v1.1.0 disponible» and
//    «Actualizar todo (1)», which updates it on disk.
// 5. «Instalados» shows the two; the chat's "/" list has /commit.
// 6. Quitar Brave Search in Settings → Plugins removes its sealed key too.
// 7. No page errors. Screenshots in %TEMP%\zs-plugin-store-smoke\shots.
//
// Step 4 needs the catalog signing key (~/.omni-signing/catalog.key or
// OMNI_CATALOG_SIGNING_KEY); without it that step is skipped.
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/plugin-store-smoke.mjs
import { _electron as electron } from 'playwright';
import { createPrivateKey, sign } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-plugin-store-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const home = mkdtempSync(join(tmpdir(), 'zs-store-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-store-ws-')), 'proyecto');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'proyecto' }));
const userData = join(home, 'electron');
const pluginsDir = join(userData, 'plugins');
const KEY = 'BSA-smoke-123456';

// The "repository": nothing published yet (404), later a newer signed catalog.
const routes = new Map();
const server = createServer((req, res) => {
  const body = routes.get(req.url ?? '');
  if (!body) return void res.writeHead(404).end();
  res.writeHead(200).end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const catalogUrl = `http://127.0.0.1:${server.address().port}/plugins.json`;

const keyPath =
  process.env.OMNI_CATALOG_SIGNING_KEY ?? join(homedir(), '.omni-signing', 'catalog.key');
const real = JSON.parse(readFileSync(resolve('../../catalog/plugins.json'), 'utf8'));
const total = real.plugins.length;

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
/** Every file under a folder, as text (to look for the key in plain text). */
const allText = (dir) => {
  let out = '';
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile())
      try {
        out += readFileSync(join(e.parentPath, e.name), 'latin1');
      } catch {
        // locked (the app's own database)
      }
  return out;
};

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    ZINARIX_PLUGIN_CATALOG_URL: catalogUrl,
  },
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

  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, c) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command: c,
        }),
      id,
    );
  const closeSettings = async () => {
    await win.keyboard.press('Escape');
    await until(async () => (await win.locator('.settings-nav-item').count()) === 0, 'cerrar');
  };
  const openSection = async (name) => {
    await win.locator('.settings-nav-item', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).click();
  };

  // 1 ------------------------------------------------------------ the store opens
  await command('app.pluginStore');
  const store = win.locator('section.store');
  await store.waitFor({ timeout: 15_000 });
  const cards = store.locator('article.store-item');
  await until(async () => (await cards.count()) === total, `${total} tarjetas`);
  const meta = store.locator('.store-meta');
  await until(async () => /HTTP 404/.test(await meta.innerText()), 'la búsqueda automática');
  const metaText = await meta.innerText();
  ok(
    metaText.includes('Catálogo firmado') && metaText.includes('el que trae la app'),
    `«Catálogo firmado · el que trae la app» con ${total} en la tienda`,
  );
  ok(true, 'buscó un catálogo nuevo al abrir; sin uno publicado dice HTTP 404 y sigue');
  await win.screenshot({ path: join(shots, '1-tienda.png') });

  // 2 ------------------------------------------------------------ search, one click
  const search = store.getByRole('searchbox', { name: 'Buscar en la tienda' });
  await search.fill('commits');
  await until(async () => (await cards.count()) === 1, 'una tarjeta');
  ok((await cards.first().innerText()).includes('Commits convencionales'), 'buscar «commits»');
  await store.getByRole('button', { name: 'Instalar: Commits convencionales' }).click();
  const commits = store.locator('article.store-item', { hasText: 'Commits convencionales' });
  await until(async () => (await commits.innerText()).includes('Instalado'), 'instalado');
  ok(
    existsSync(
      join(pluginsDir, 'conventional-commits', 'skills', 'conventional-commits', 'SKILL.md'),
    ),
    'un clic: instalado en la carpeta de plugins',
  );
  await win.screenshot({ path: join(shots, '2-un-clic.png') });

  // 3 ------------------------------------------------------------ asks for the key
  await search.fill('brave');
  const brave = store.locator('article.store-item', { hasText: 'Brave Search' });
  await brave.waitFor();
  await brave.getByRole('button', { name: 'Instalar: Brave Search' }).click();
  const keyBox = brave.getByLabel(/Clave de la API de Brave Search/);
  await keyBox.waitFor();
  ok((await keyBox.getAttribute('type')) === 'password', 'pide la clave (campo oculto)');
  ok(
    (await brave.innerText()).includes('Conseguirla') &&
      (await brave.innerText()).includes('llavero del sistema'),
    'dice dónde conseguirla y que va al llavero',
  );
  await brave.getByRole('button', { name: 'Instalar', exact: true }).click();
  await until(
    async () => /Falta: Clave de la API de Brave Search/.test(await brave.innerText()),
    'avisa lo que falta',
  );
  ok(true, 'sin la clave no instala y dice qué falta');
  ok(
    !(await brave.innerText()).includes('Error invoking'),
    'el aviso sale sin el prefijo de Electron',
  );
  await win.screenshot({ path: join(shots, '3-pide-clave.png') });
  await keyBox.fill(KEY);
  await brave.getByRole('button', { name: 'Instalar', exact: true }).click();
  await until(async () => (await brave.innerText()).includes('Instalado'), 'brave instalado');
  ok(true, 'con la clave se instala');
  ok(!allText(home).includes(KEY), 'la clave no está en ningún archivo en texto plano');
  ok(
    existsSync(join(userData, 'plugin-config-brave-search.bin')),
    'la clave quedó sellada (sin llavero en la prueba: safeStorage)',
  );
  await brave.getByRole('button', { name: 'Configurar: Brave Search' }).click();
  const saved = await brave
    .getByLabel(/Clave de la API de Brave Search/)
    .getAttribute('placeholder');
  ok(/Guardada en el llavero/.test(saved ?? ''), '«Configurar»: la clave dice «Guardada»');
  await win.screenshot({ path: join(shots, '4-configurar.png') });
  await brave.getByRole('button', { name: 'Cancelar' }).click();

  await openSection('MCP');
  const row = win.locator('.mcp-server', { hasText: 'brave-search' });
  await row.waitFor({ timeout: 15_000 });
  const rowText = await row.innerText();
  ok(/plugin brave-search/.test(rowText), 'Ajustes → MCP: su servidor «plugin brave-search»');
  ok(!rowText.includes(KEY), 'Ajustes → MCP no muestra la clave');
  await row.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '5-mcp.png') });

  // 4 ------------------------------------------------------------ a newer signed catalog
  if (existsSync(keyPath)) {
    const v2 = structuredClone(real);
    v2.serial = real.serial + 1;
    v2.plugins.find((p) => p.id === 'conventional-commits').version = '1.1.0';
    const data = Buffer.from(`${JSON.stringify(v2, null, 2)}\n`);
    routes.set('/plugins.json', data);
    routes.set(
      '/plugins.json.sig',
      Buffer.from(
        `${sign(null, data, createPrivateKey(readFileSync(keyPath))).toString('base64')}\n`,
      ),
    );
    await openSection('Tienda de plugins');
    await search.fill('');
    await store.getByRole('button', { name: 'Buscar actualizaciones' }).click();
    await until(async () => (await meta.innerText()).includes('descargado'), 'catálogo descargado');
    ok(true, '«Buscar actualizaciones»: usa el catálogo nuevo firmado («descargado»)');
    ok(
      (await commits.innerText()).includes('v1.1.0 disponible'),
      'la tarjeta dice «v1.1.0 disponible»',
    );
    const all = store.getByRole('button', { name: 'Actualizar todo (1)' });
    ok((await all.count()) === 1, '«Actualizar todo (1)»');
    await win.screenshot({ path: join(shots, '6-actualizacion.png') });
    await all.click();
    await until(async () => !(await commits.innerText()).includes('disponible'), 'actualizado');
    const man = JSON.parse(
      readFileSync(join(pluginsDir, 'conventional-commits', 'zinarix-plugin.json'), 'utf8'),
    );
    ok(man.version === '1.1.0', 'actualizado a v1.1.0 en disco');
  } else console.log('- sin la clave de firma del catálogo: se salta la actualización');

  // 5 ------------------------------------------------------------ installed, and /commit
  await openSection('Tienda de plugins');
  await search.fill('');
  await store.getByRole('radio', { name: 'Instalados' }).click();
  await until(async () => (await cards.count()) === 2, 'dos instalados');
  ok(true, '«Instalados»: los dos');
  await win.screenshot({ path: join(shots, '7-instalados.png') });
  await closeSettings();
  const chat = win.locator('.chat-session:visible');
  const box = chat.locator('.chat-input textarea');
  const options = chat.locator('.chat-suggest [role="option"]');
  await until(async () => {
    await box.fill('');
    await box.fill('/comm');
    await sleep(300);
    return (await options.filter({ hasText: 'commit' }).count()) > 0;
  }, '/commit en el chat');
  ok(true, 'el chat ofrece /commit del plugin de la tienda');
  await box.fill('');

  // 6 ------------------------------------------------------------ remove: the key goes too
  await command('app.pluginStore');
  await store.waitFor();
  await openSection('Plugins');
  await win.getByRole('button', { name: 'Quitar: brave-search' }).click();
  await win.getByRole('button', { name: 'Quitar', exact: true }).click();
  await until(async () => !existsSync(join(pluginsDir, 'brave-search')), 'brave quitado');
  ok(
    !existsSync(join(userData, 'plugin-config-brave-search.bin')),
    'al quitarlo se borra su clave',
  );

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
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
