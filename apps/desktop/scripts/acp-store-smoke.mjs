// Smoke of 4.4b in the real app: ACP agents in the plugin store, installed for real.
// Checks:
// 1. Settings → Tienda de plugins → «Agentes ACP» lists the agents of the signed catalog,
//    each «Agente ACP» with what it runs here.
// 2. «Instalar: Codex» (one click, low risk): npm installs @agentclientprotocol/codex-acp in
//    a folder of Zinarix (not global); the card says «Instalado» and how it runs.
// 3. «Revisión: Codex»: a separate agent, installed from registry.npmjs.org, nothing added to
//    Zinarix's messages.
// 4. «Usar: Codex» closes Settings and opens the Agents board's launcher on Codex
//    «(tienda, v…)»; «Iniciar» (no message: nothing is spent) opens a real ACP session.
// 5. «Instalar: goose»: its Windows build is downloaded from GitHub, checked against the
//    SHA-256 of the signed catalog and unpacked; a session starts with it.
// 6. «Quitar: Codex» removes its folder; the launcher is back to the known Codex (npx).
// 7. No page errors. Screenshots in %TEMP%\zs-acp-store-smoke\shots.
// Needs internet and Node.js (npm). Run from apps/desktop after `node build.mjs` and
// `npx vite build`:   node scripts/acp-store-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(tmpdir(), 'zs-acp-store-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const home = mkdtempSync(join(tmpdir(), 'zs-acpstore-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-acpstore-ws-')), 'proyecto');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'README.md'), '# Proyecto\n');
const agentsDir = join(home, 'electron', 'acp-agents');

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
    // No newer catalog: the one in the app is used.
    ZINARIX_PLUGIN_CATALOG_URL: 'http://127.0.0.1:9/plugins.json',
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

  // 1 ------------------------------------------------------------ the agents in the store
  await command('app.pluginStore');
  const store = win.locator('section.store');
  await store.waitFor({ timeout: 15_000 });
  await store.getByText('Agentes ACP', { exact: true }).click();
  const cards = store.locator('article.store-item');
  const n = (await win.evaluate(() => window.omni.store.status())).items.filter(
    (i) => i.kind === 'acp',
  ).length;
  await until(async () => (await cards.count()) === n, `${n} agentes`);
  const all = await cards.allInnerTexts();
  ok(
    n >= 10 && all.every((t) => t.includes('Agente ACP')),
    `«Agentes ACP» muestra los ${n} agentes del catálogo firmado`,
  );
  const gooseCard = store.locator('article.store-item', { hasText: 'goose' }).first();
  const gooseText = await gooseCard.innerText();
  ok(
    /github\.com · goose-package\/goose\.exe acp/.test(gooseText),
    'goose corre su binario de Windows (github.com · goose-package/goose.exe acp)',
  );
  await shot('1-agentes');

  // 2 ------------------------------------------------------------ npm, one click
  const codex = store.locator('article.store-item', { hasText: 'OpenAI' }).first();
  ok(
    (await codex.innerText()).includes('npm @agentclientprotocol/codex-acp@'),
    'Codex se instala con npm (versión exacta)',
  );
  const t0 = Date.now();
  await codex.getByRole('button', { name: 'Instalar: Codex' }).click();
  await until(
    async () => (await codex.innerText()).includes('Corre así'),
    'Codex instalado',
    10 * 60_000,
  );
  const ver = readdirSync(join(agentsDir, 'codex'))[0];
  ok(
    existsSync(join(agentsDir, 'codex', ver, 'node_modules', '@agentclientprotocol', 'codex-acp')),
    `un clic: npm lo instaló en una carpeta de Zinarix (codex/${ver}, ${Math.round((Date.now() - t0) / 1000)} s)`,
  );
  const codexText = await codex.innerText();
  ok(
    codexText.includes('Instalado') && /Corre así\s*node .*codex-acp/.test(codexText),
    'la tarjeta dice «Instalado» y «Corre así: node …codex-acp…»',
  );
  await shot('2-codex-instalado');

  // 3 ------------------------------------------------------------ the review
  await codex.getByRole('button', { name: 'Revisión: Codex' }).click();
  const review = codex.locator('.review');
  await review.waitFor();
  const rt = await review.innerText();
  ok(
    rt.includes('Riesgo bajo') &&
      rt.includes('es un agente aparte') &&
      rt.includes('registry.npmjs.org') &&
      rt.includes('No agrega nada a los mensajes de Zinarix'),
    'la revisión: riesgo bajo, agente aparte, registry.npmjs.org, sin costo de contexto',
  );
  await shot('3-revision');

  // 4 ------------------------------------------------------------ «Usar» → launcher
  await codex.getByRole('button', { name: 'Usar: Codex' }).click();
  const launch = win.locator('.acp-launch');
  await launch.waitFor({ timeout: 15_000 });
  ok((await win.locator('.settings-nav-item').count()) === 0, '«Usar» cierra Ajustes');
  const sel = launch.locator('select');
  const label = await sel.locator('option:checked').innerText();
  ok(
    (await sel.inputValue()) === 'codex' && label.includes(`(tienda, v${ver})`),
    `el lanzador abre con «${label}»`,
  );
  ok(
    (await launch.locator('.acp-cmd').innerText()).includes(join('acp-agents', 'codex')),
    'el comando del lanzador es el instalado',
  );
  await shot('4-lanzador');
  await launch.getByRole('button', { name: 'Iniciar', exact: true }).click();
  const session = win.locator('.acp-session');
  await session.waitFor({ timeout: 15_000 });
  const waitState = async (agentId, ms) => {
    let last;
    await until(
      async () => {
        last = (await win.evaluate(() => window.omni.acp.list())).find(
          (s) => s.agentId === agentId,
        );
        return last && last.state !== 'starting';
      },
      agentId,
      ms,
    ).catch(() => undefined);
    return last;
  };
  const cx = await waitState('codex', 120_000);
  console.log(
    `  Codex real: estado ${cx?.state}${cx?.agentInfo ? ` · ${cx.agentInfo.name} ${cx.agentInfo.version ?? ''}` : ''}${cx?.authMethods?.length ? ` · iniciar sesión: ${cx.authMethods.map((m) => m.name).join(' | ')}` : ''}${cx?.error ? ` · ${cx.error.split('\n')[0]}` : ''}`,
  );
  ok(
    !!cx && (cx.state === 'idle' || cx.state === 'auth'),
    'Codex instalado desde la tienda habla ACP con Zinarix',
  );
  await sleep(600);
  await shot('5-codex-sesion');
  if (cx) await win.evaluate((x) => window.omni.acp.close(x), cx.id);
  await win.keyboard.press('Escape');

  // 5 ------------------------------------------------------------ binary from GitHub
  await command('app.pluginStore');
  await store.waitFor({ timeout: 15_000 });
  await store.getByText('Agentes ACP', { exact: true }).click();
  const goose = store.locator('article.store-item', { hasText: 'goose' }).first();
  const g0 = Date.now();
  await goose.getByRole('button', { name: 'Instalar: goose' }).click();
  await until(
    async () => /Corre así|No se pudo/.test(await goose.innerText()),
    'goose',
    10 * 60_000,
  ).catch(() => undefined);
  const gooseExe = (() => {
    const base = join(agentsDir, 'goose');
    if (!existsSync(base)) return '';
    const v = readdirSync(base).find((d) => !d.startsWith('.'));
    return v ? join(base, v, 'app', 'goose-package', 'goose.exe') : '';
  })();
  ok(
    !!gooseExe && existsSync(gooseExe),
    `goose: bajado de GitHub, SHA-256 comprobado y desempaquetado (${Math.round((Date.now() - g0) / 1000)} s)`,
  );
  await shot('6-goose-instalado');
  if (gooseExe) {
    await goose.getByRole('button', { name: 'Usar: goose' }).click();
    await launch.waitFor({ timeout: 15_000 });
    await launch.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await session.waitFor({ timeout: 15_000 });
    const gs = await waitState('goose', 60_000);
    console.log(
      `  goose real: estado ${gs?.state}${gs?.agentInfo ? ` · ${gs.agentInfo.name} ${gs.agentInfo.version ?? ''}` : ''}${gs?.error ? ` · ${gs.error.split('\n').slice(0, 2).join(' ')}` : ''}`,
    );
    // Without `goose configure` (no AI provider on this PC) its session/new fails: what
    // counts here is that the installed program speaks ACP and Zinarix says what it needs.
    ok(
      gs?.agentInfo?.name === 'goose' &&
        (gs.state === 'idle' || gs.state === 'auth' || /goose configure/.test(gs.error ?? '')),
      gs?.state === 'idle'
        ? 'goose instalado abre una sesión ACP'
        : 'goose instalado habla ACP (initialize) y Zinarix dice lo que le falta: «goose configure»',
    );
    await sleep(600);
    await shot('6b-goose-sesion');
    await win.keyboard.press('Escape');
    if (gs) await win.evaluate((x) => window.omni.acp.close(x), gs.id);
  }

  // 6 ------------------------------------------------------------ remove
  if ((await win.locator('.settings-nav-item').count()) === 0) await command('app.pluginStore');
  await store.waitFor({ timeout: 15_000 });
  await store.getByText('Agentes ACP', { exact: true }).click();
  await sleep(1500); // the agent's process lets go of its folder on Windows
  await codex.getByRole('button', { name: 'Quitar: Codex' }).click();
  await until(async () => !existsSync(join(agentsDir, 'codex')), 'carpeta de Codex borrada');
  ok(true, '«Quitar» borra la carpeta de Codex');
  const back = (await win.evaluate(() => window.omni.acp.agents())).find((a) => a.id === 'codex');
  ok(back && !back.store && back.command === 'npx', 'el lanzador vuelve al Codex conocido (npx)');
  await until(
    async () => (await codex.getByRole('button', { name: 'Instalar: Codex' }).count()) === 1,
    'Instalar otra vez',
  );
  await shot('7-quitado');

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
