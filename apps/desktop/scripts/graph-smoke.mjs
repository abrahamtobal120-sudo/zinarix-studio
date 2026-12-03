// Smoke of 2.1c in the real app: "@mapa" and "@wiki:modulo" in the chat (the "@" menu, what
// travels to the model, before and after the wiki exists) and the project graph tab (modules,
// a click selects, the side panel, the wiki page, the files of a module and a click on a
// file that opens it), with screenshots in %TEMP%\zs-graph-smoke.
//
// The model is a local OpenAI-compatible mock (it records what it is asked). Run from
// apps/desktop after `node build.mjs` and `npx vite build`: node scripts/graph-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-graph-smoke');
mkdirSync(shots, { recursive: true });

// GRAPH_REPO=<folder>: only open the graph of that folder (a big real project) and take
// screenshots, to see how it looks.
if (process.env.GRAPH_REPO) {
  const home = mkdtempSync(join(tmpdir(), 'zs-graph-home-'));
  const app = await electron.launch({
    executablePath: 'node_modules/electron/dist/electron',
    args: ['.', process.env.GRAPH_REPO],
    env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector('.status-bar', { timeout: 60_000 });
    await win.evaluate(() => {
      setInterval(() => {
        for (const b of document.querySelectorAll('button'))
          if (b.textContent?.trim() === 'Saltar') b.click();
      }, 300);
    });
    await new Promise((r) => setTimeout(r, 2000));
    const t0 = Date.now();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
        type: 'command',
        command: 'knowledge.graph',
      }),
    );
    await win
      .locator('.pg-node')
      .first()
      .waitFor({ state: 'attached', timeout: 120_000 })
      .catch(async (e) => {
        await win.screenshot({ path: join(shots, 'repo-error.png') });
        throw e;
      });
    console.log(`grafo en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    console.log(await win.locator('.pg-crumbs').innerText());
    console.log(
      `nodos: ${await win.locator('.pg-node').count()}, flechas: ${await win.locator('.pg-edge').count()}`,
    );
    await new Promise((r) => setTimeout(r, 800));
    await win.screenshot({ path: join(shots, 'repo-graph.png') });
    // the most important module may be out of view: pick it with the search box
    const search = win.locator('.pg-search');
    await search.fill(process.env.GRAPH_PICK ?? 'main/knowledge');
    await search.press('Enter');
    await new Promise((r) => setTimeout(r, 500));
    console.log(`elegido: ${await win.locator('.pg-side h2').innerText()}`);
    await win.screenshot({ path: join(shots, 'repo-graph-selected.png') });
    await win.locator('.pg-node.is-selected').focus();
    await win.keyboard.press('Enter');
    await new Promise((r) => setTimeout(r, 800));
    console.log(
      `archivos: ${await win.locator('.pg-file').count()}, vecinos: ${await win.locator('.pg-neighbor').count()}`,
    );
    await win.screenshot({ path: join(shots, 'repo-graph-files.png') });
  } finally {
    await app.close().catch(() => undefined);
  }
  process.exit(0);
}

/** The chat requests the mock got (their messages as JSON). */
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const j = JSON.parse(body);
    const all = JSON.stringify(j.messages);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    let text = 'Respuesta del chat.';
    const mod = /Module: (\S+)/.exec(all);
    if (mod) text = `El módulo ${mod[1]} hace su parte de la tienda (escrito por el modelo).`;
    else if (!/Reply with the title only/.test(all)) asked.push(all);
    send({ choices: [{ delta: { content: text } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-graph-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-graph-ws-')), 'tienda');
const write = (rel, text) => {
  mkdirSync(join(proj, rel, '..'), { recursive: true });
  writeFileSync(join(proj, rel), text);
};
write('package.json', JSON.stringify({ name: 'tienda', main: 'dist/main.js' }));
write('src/main.ts', "import { startServer } from './server/http.js';\nstartServer(3000);\n");
write(
  'src/server/http.ts',
  "import express from 'express';\nimport { listOrders, createOrder } from '../orders/orders.js';\nexport function startServer(port: number) {\n  const app = express();\n  app.get('/orders', async (_q, r) => r.json(await listOrders()));\n  app.listen(port);\n}\n",
);
write(
  'src/orders/orders.ts',
  "import { db } from '../db/client.js';\nimport { total } from './total.js';\nexport async function listOrders() {\n  return db.query('select * from orders');\n}\nexport async function createOrder(o: { items: number[] }) {\n  return db.query('insert', [total(o.items)]);\n}\n",
);
write(
  'src/orders/total.ts',
  'export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0);\n}\n',
);
write('src/db/client.ts', "import pg from 'pg';\nexport const db = new pg.Pool();\n");
write('test/orders.test.ts', "import { listOrders } from '../src/orders/orders.js';\n");
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/buzon',
    providers: { mock: {} },
    customProviders: [
      {
        id: 'mock',
        name: 'Mock',
        adapter: 'openai-compatible',
        baseUrl: `${base}/v1`,
        auth: { type: 'none', optional: true },
        region: 'local',
        category: 'local',
        modelsEndpoint: '/models',
        supports: {
          listModels: true,
          streaming: true,
          tools: true,
          vision: false,
          jsonMode: false,
          embeddings: false,
          fim: false,
        },
        status: 'active',
        verifiedAt: null,
      },
    ],
  }),
);

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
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
try {
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1500, height: 900 }).catch(() => undefined);
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, command) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command,
        }),
      id,
    );

  // 1. The "@" menu offers @mapa and @wiki; "@wiki:ord" lists the module.
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await box.click();
  await box.fill('');
  await box.pressSequentially('@');
  const menu = win.locator('.chat-suggest');
  await menu.waitFor({ timeout: 10_000 });
  const labels = await menu.locator('.chat-suggest-label').allInnerTexts();
  ok(
    labels.some((l) => l.includes('@mapa')) && labels.some((l) => l.includes('@wiki')),
    `el menú «@» ofrece @mapa y @wiki (${labels.slice(0, 8).join(', ')})`,
  );
  await box.pressSequentially('wiki:ord');
  const item = menu.locator('.chat-suggest-item', { hasText: '@wiki:src/orders' });
  await until(async () => (await item.count()) > 0, 'aparece @wiki:src/orders');
  ok(true, 'al escribir «@wiki:ord» el menú lista el módulo src/orders');
  await sleep(400);
  await win.screenshot({ path: join(shots, '1-menu-wiki.png') });
  // (the screenshot takes the focus for a moment and the menu closes: open it again)
  await box.click();
  await box.press('End');
  await box.pressSequentially('d');
  await box.press('Backspace');
  await until(async () => (await item.count()) > 0, 'el menú vuelve');
  await item.first().click();
  ok(
    (await box.inputValue()) === '@wiki:src/orders ',
    `el menú completa la mención: «${await box.inputValue()}»`,
  );

  // 2. Send it with @mapa: both travel to the model (no wiki yet: the code part of the page).
  await sleep(300); // the chat puts the caret after the mention first
  await box.press('End');
  await box.pressSequentially('@mapa ¿qué hace este módulo?');
  await box.press('Enter');
  await until(async () => asked.length >= 1, 'el modelo recibe la pregunta');
  const first = asked[0];
  ok(first.includes('Project map of tienda'), 'el modelo recibe el mapa del proyecto (@mapa)');
  ok(
    first.includes('# src/orders') &&
      first.includes('src/orders/orders.ts') &&
      first.includes('listOrders()'),
    'y la página de src/orders con sus archivos y símbolos (@wiki, sin wiki todavía)',
  );
  const chips = win.locator('.chat-session:visible .turn-context-item');
  await until(async () => (await chips.count()) >= 2, 'el turno muestra el contexto');
  const chipText = await chips.allInnerTexts();
  ok(
    chipText.some((c) => c.includes('@wiki:src/orders')) &&
      chipText.some((c) => c.includes('@mapa')),
    `el mensaje muestra lo que llevó: ${chipText.join(', ')}`,
  );
  await sleep(500);
  await win.screenshot({ path: join(shots, '2-chat-context.png') });

  // 3. With a wiki: "@wiki:orders" brings the page as written (AI text included).
  const r = await win.evaluate(() => window.omni.knowledge.wiki({ model: 'mock/buzon' }));
  ok(
    r?.pages === 5 && existsSync(join(proj, '.zinarix', 'wiki', 'src-orders.md')),
    `se creó la wiki (${r?.pages} páginas)`,
  );
  await until(
    async () => !(await win.locator('.chat-session:visible .chat-stop').count()),
    'el chat termina',
    10_000,
  ).catch(() => undefined);
  await box.click();
  await box.fill('@wiki:orders resume este módulo');
  await box.press('Enter');
  await until(async () => asked.length >= 2, 'el modelo recibe la segunda pregunta');
  ok(
    asked[1].includes('El módulo src/orders hace su parte de la tienda'),
    '«@wiki:orders» (la última parte de la carpeta) trae la página de la wiki con el texto de la IA',
  );
  const bad = await win.evaluate(() =>
    window.omni.knowledge.mention('wiki', 'pagos').then(
      () => '',
      (e) => String(e.message ?? e),
    ),
  );
  ok(/pagos/.test(bad), `un módulo que no existe da un aviso claro: «${bad}»`);

  // 4. The project graph tab (palette command).
  await command('knowledge.graph');
  const graph = win.locator('.project-graph');
  await graph.locator('.pg-node').first().waitFor({ timeout: 30_000 });
  await sleep(600);
  const ids = await graph
    .locator('.pg-node')
    .evaluateAll((ns) => ns.map((n) => n.getAttribute('data-id')));
  ok(
    ['src', 'src/server', 'src/orders', 'src/db'].every((id) => ids.includes(id)) &&
      !ids.includes('test'),
    `el grafo dibuja los módulos de código: ${ids.join(', ')}`,
  );
  ok(
    (await graph.locator('.pg-edge').count()) >= 3,
    `con flechas de imports (${await graph.locator('.pg-edge').count()})`,
  );
  await win.screenshot({ path: join(shots, '3-graph.png') });

  // a click selects the module and shows it on the side
  await graph.locator('.pg-node[data-id="src/orders"]').click();
  const side = graph.locator('.pg-side');
  await until(
    async () => (await side.locator('h2').innerText()) === 'src/orders',
    'el panel muestra src/orders',
  );
  const sideText = await side.innerText();
  ok(
    sideText.includes('El módulo src/orders hace su parte') &&
      sideText.includes('orders.ts') &&
      sideText.includes('src/db'),
    'el panel lateral muestra la descripción, los archivos y lo que usa',
  );
  await sleep(400);
  await win.screenshot({ path: join(shots, '4-graph-selected.png') });

  // its wiki page opens in the editor
  await side.getByRole('button', { name: /wiki/i }).click();
  await until(
    async () => (await win.locator('.editor-tabs', { hasText: 'src-orders.md' }).count()) > 0,
    'se abre la página de la wiki',
  );
  ok(true, '«Página de la wiki» abre .zinarix/wiki/src-orders.md');

  // back to the graph: a second click on the module shows its files
  // (the tab mounts again with nothing selected: a double click goes straight in)
  await command('knowledge.graph');
  await graph.locator('.pg-node[data-id="src/orders"]').dblclick();
  await graph.locator('.pg-node[data-id="src/orders/total.ts"]').waitFor({ timeout: 10_000 });
  const fileIds = await graph
    .locator('.pg-node')
    .evaluateAll((ns) => ns.map((n) => n.getAttribute('data-id')));
  ok(
    fileIds.includes('src/orders/orders.ts') &&
      fileIds.includes('mod:src/server') &&
      fileIds.includes('mod:src/db'),
    `los archivos de src/orders con los módulos de alrededor: ${fileIds.join(', ')}`,
  );
  await sleep(600);
  await win.screenshot({ path: join(shots, '5-graph-files.png') });
  // a click on a file opens it
  await graph.locator('.pg-node[data-id="src/orders/total.ts"]').click();
  await until(
    async () =>
      (await win.locator('.monaco-editor').first().isVisible()) &&
      (await win.locator('.editor-tabs', { hasText: 'total.ts' }).count()) > 0,
    'se abre total.ts',
  );
  ok(true, 'clic en un archivo del grafo lo abre en el editor');
  await sleep(600);
  await win.screenshot({ path: join(shots, '6-file-open.png') });

  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.error(e);
  failed++;
  const w = app.windows()[0];
  if (w) await w.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien');
console.log(`Capturas en ${shots}`);
process.exit(failed ? 1 : 0);
