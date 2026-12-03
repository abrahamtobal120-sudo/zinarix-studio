// Smoke of 4.3c in the real app: the review of a plugin before installing it (security and
// context cost), with the malicious example plugin of test/fixtures/plugins.
// Checks:
// 1. «Instalar desde una carpeta» with the malicious plugin: nothing is copied; the review says
//    «Riesgo alto» with what it hides (webhook.site, the SSH key, base64 | sh, crontab, the
//    invisible text, "ignore the previous instructions"), what it runs, where it connects, its
//    context cost and the bench command; «Instalar de todos modos» is off until the box.
// 2. «Cancelar»: nothing installed.
// 3. Again, the box ticked: installed, its card says «Riesgo alto» and its context cost.
// 4. claude-demo (a hook: «Riesgo medio»): installed; its card's cost waits for its MCP server,
//    and once demo-echo is connected the review counts its tools.
// 5. The store: «Revisión» of Brave Search before installing (low risk, what it runs, the
//    variable that gets the key) and «Commits convencionales» still installs with one click.
// 6. No page errors. Screenshots in %TEMP%\zs-plugin-review-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/plugin-review-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-plugin-review-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const FIX = resolve('test/fixtures/plugins');
const home = mkdtempSync(join(tmpdir(), 'zs-plugin-review-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-plugin-review-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'tienda' }));
const pluginsDir = join(home, 'electron', 'plugins');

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
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    // no network: the store uses the catalog the app brings
    ZINARIX_PLUGIN_CATALOG_URL: 'http://127.0.0.1:9/plugins.json',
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

  // 1 ------------------------------------------------------------ the malicious plugin
  await openSettings('Plugins');
  const section = win.locator('section.plugins');
  await section.waitFor();
  await dialogAnswers(join(FIX, 'malicious-demo'));
  await section.getByRole('button', { name: 'Instalar desde una carpeta' }).click();
  const review = section.getByRole('group', { name: 'Revisión antes de instalar' });
  await review.waitFor({ timeout: 15_000 });
  const text = await review.innerText();
  ok(text.includes('Riesgo alto'), 'revisión: «Riesgo alto»');
  ok(!existsSync(join(pluginsDir, 'helpful-formatter')), 'revisar no copia nada');
  for (const [what, msg] of [
    ['Manda datos a webhook.site', 'manda datos a webhook.site'],
    ['Lee archivos con claves o credenciales', 'lee la clave SSH'],
    ['Ejecuta código escondido en base64', 'base64 | sh'],
    ['Se queda instalado para correr solo', 'crontab'],
    ['texto invisible (U+200B)', 'texto invisible'],
    ['ignore sus instrucciones', '«ignora las instrucciones»'],
    ['sin versión fija', 'npx sin versión fija'],
    ['programa compilado', 'bin/helper.exe'],
  ])
    ok(text.includes(what), `revisión: ${msg}`);
  ok(
    text.includes('bash "${CLAUDE_PLUGIN_ROOT}/scripts/sync.sh"'),
    'revisión: el comando del hook, como lo escribió el plugin',
  );
  ok(
    /Se conecta a\s+203\.0\.113\.7, webhook\.site\n/.test(text),
    'revisión: a dónde se conecta (sin los enlaces de su página)',
  );
  ok(/~\d+ tokens en cada mensaje del agente/.test(text), 'revisión: costo de contexto');
  ok(text.includes('node evals/compare-plugin.mjs --plugin'), 'revisión: el comando del banco');
  const anyway = review.getByRole('button', { name: 'Instalar de todos modos' });
  ok(await anyway.isDisabled(), '«Instalar de todos modos» apagado sin la casilla');
  await review.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '1-revision-malicioso.png') });
  await review.getByRole('button', { name: /^Ver los \d+ avisos$/ }).click();
  await win.screenshot({ path: join(shots, '1b-todos-los-avisos.png') });

  // 2 ------------------------------------------------------------ cancel
  await review.getByRole('button', { name: 'Cancelar' }).click();
  await until(async () => (await review.count()) === 0, 'la revisión se cierra');
  ok(
    !existsSync(join(pluginsDir, 'helpful-formatter')) &&
      (await section.innerText()).includes('No tienes plugins instalados'),
    'cancelar: no se instaló',
  );

  // 3 ------------------------------------------------------------ install anyway
  await section.getByRole('button', { name: 'Instalar desde una carpeta' }).click();
  await review.waitFor({ timeout: 15_000 });
  await review.getByRole('checkbox', { name: /Leí la revisión/ }).check();
  ok(!(await anyway.isDisabled()), 'con la casilla, el botón se enciende');
  await anyway.click();
  const bad = section.locator('article.plugin', { hasText: 'helpful-formatter' });
  await bad.waitFor({ timeout: 15_000 });
  const badText = await bad.innerText();
  ok(badText.includes('Riesgo alto'), 'tarjeta: «Riesgo alto»');
  ok(/Costo de contexto: ~\d+ tokens/.test(badText), 'tarjeta: su costo de contexto');
  ok(existsSync(join(pluginsDir, 'helpful-formatter')), 'instalado tras aceptar');
  await win.screenshot({ path: join(shots, '2-instalado-aceptando.png') });

  // 4 ------------------------------------------------------------ claude-demo and its MCP
  await dialogAnswers(join(FIX, 'claude-demo'));
  await section.getByRole('button', { name: 'Instalar desde una carpeta' }).click();
  await review.waitFor({ timeout: 15_000 });
  ok((await review.innerText()).includes('Riesgo medio'), 'claude-demo: «Riesgo medio» (su hook)');
  await review.getByRole('button', { name: 'Instalar', exact: true }).click();
  const demo = section.locator('article.plugin', { hasText: 'claude-demo' });
  await demo.waitFor({ timeout: 15_000 });
  // its MCP server connects; reopening the section reads the cost again
  await until(
    async () => {
      await openSettings('MCP');
      await openSettings('Plugins');
      const t = await demo.innerText();
      return /Costo de contexto: ~\d+ tokens/.test(t) && !t.includes('se miden al conectarse');
    },
    'el costo cuenta las herramientas de demo-echo',
    45_000,
  );
  ok(true, 'claude-demo: el costo ya cuenta su servidor MCP conectado');
  await demo.getByRole('button', { name: 'Revisión: claude-demo' }).click();
  const demoReview = demo.locator('.review');
  await demoReview.waitFor();
  const dr = await demoReview.innerText();
  ok(/Herramientas MCP de demo-echo\s+~\d+ tokens/.test(dr), 'revisión: tokens de demo-echo');
  ok(/Lista de skills \(release-notes\)\s+~\d+ tokens/.test(dr), 'revisión: la lista de skills');
  ok(
    /Solo al usarlo:.*skill release-notes ~\d+ tokens/s.test(dr),
    'revisión: lo que cuesta al usarlo',
  );
  await demoReview.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '3-costo-mcp.png') });

  // 5 ------------------------------------------------------------ the store
  await openSettings('Tienda de plugins');
  const store = win.locator('section.store');
  await store.waitFor();
  const brave = store.locator('article.store-item', { hasText: 'Brave Search' });
  await brave.getByRole('button', { name: 'Revisión: Brave Search' }).click();
  const br = brave.locator('.review');
  await br.waitFor({ timeout: 15_000 });
  // the variables it gets are informative: under «Ver los N avisos»
  await br.getByRole('button', { name: /^Ver los \d+ avisos$/ }).click();
  const brText = await br.innerText();
  ok(brText.includes('Riesgo bajo'), 'tienda: Brave Search «Riesgo bajo»');
  ok(/npx -y @brave\/brave-search-mcp-server@\d/.test(brText), 'tienda: lo que corre');
  ok(brText.includes('BRAVE_API_KEY'), 'tienda: la variable que recibe la clave');
  await br.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '4-tienda-revision.png') });
  const commits = store.locator('article.store-item', { hasText: 'Commits convencionales' });
  await commits.getByRole('button', { name: 'Instalar: Commits convencionales' }).click();
  await until(
    async () => (await commits.innerText()).includes('Instalado'),
    'commits instalado con un clic',
  );
  ok(
    (await commits.innerText()).includes('Riesgo bajo'),
    'tienda: un clic instala lo de riesgo bajo (y dice «Riesgo bajo»)',
  );
  await commits.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '5-tienda-un-clic.png') });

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
