// Smoke of 2.1b (automatic wiki) in the real app: opens a sample project, runs the palette
// command "Wiki del proyecto: crear o actualizar" with the local model this PC has (Ollama),
// checks .zinarix/wiki (one page per module + README.md), then changes files on disk and
// waits for the background update: only the page of the module that changed is written again.
//
// Needs Ollama running with a chat model (e.g. qwen2.5:1.5b). Run from apps/desktop after
// `node build.mjs`: node scripts/wiki-smoke.mjs
import { _electron as electron } from 'playwright';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'zs-wiki-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-wiki-ws-')), 'tienda');
const shots = join(tmpdir(), 'zs-wiki-smoke');
mkdirSync(shots, { recursive: true });
const write = (rel, text) => {
  mkdirSync(join(proj, rel, '..'), { recursive: true });
  writeFileSync(join(proj, rel), text);
};
write('package.json', JSON.stringify({ name: 'tienda', main: 'dist/main.js' }));
write(
  'src/main.ts',
  "import { startServer } from './server/http.js';\n\n/** Starts the shop's web server. */\nstartServer(Number(process.env.PORT ?? 3000));\n",
);
write(
  'src/server/http.ts',
  "import express from 'express';\nimport { listOrders, createOrder } from '../orders/orders.js';\n\n/** HTTP API of the shop: GET /orders and POST /orders. */\nexport function startServer(port: number) {\n  const app = express();\n  app.get('/orders', async (_q, r) => r.json(await listOrders()));\n  app.post('/orders', async (q, r) => r.json(await createOrder(q.body)));\n  app.listen(port);\n}\n",
);
const ordersV1 =
  "import { db } from '../db/client.js';\n\nexport interface Order { id: number; total: number }\n\n/** Every order, newest first. */\nexport async function listOrders(): Promise<Order[]> {\n  return db.query('select * from orders order by id desc');\n}\n\n/** Saves a new order and returns it. */\nexport async function createOrder(o: Omit<Order, 'id'>): Promise<Order> {\n  return db.query('insert into orders(total) values ($1) returning *', [o.total]);\n}\n";
write('src/orders/orders.ts', ordersV1);
const db = (limit) =>
  `import pg from 'pg';\n\n/** The PostgreSQL connection pool of the shop. */\nexport const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: ${limit} });\n`;
write('src/db/client.ts', db(10));
write('test/orders.test.ts', "import { listOrders } from '../src/orders/orders.js';\n");
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({ defaultModel: 'ollama/qwen2.5:1.5b', providers: { ollama: {} } }),
);

const wikiDir = join(proj, '.zinarix', 'wiki');
const snapshot = () =>
  new Map(readdirSync(wikiDir).map((f) => [f, statSync(join(wikiDir, f)).mtimeMs]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await sleep(1500);
  const status = () => win.evaluate(() => window.omni.knowledge.wikiStatus());
  /** Waits for an update newer than `after` (by its result object). */
  const nextUpdate = async (after, ms) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      const s = await status();
      if (s.last && JSON.stringify(s.last) !== JSON.stringify(after) && !s.running) return s.last;
      await sleep(1000);
    }
    return null;
  };

  // 1. No wiki yet: nothing runs in the background.
  let st = await status();
  ok(!st.exists && !st.last, 'al abrir, el proyecto no tiene wiki y no se escribe nada solo');

  // 2. The palette command (sent by the same channel the app menu uses).
  let t = Date.now();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
      type: 'command',
      command: 'knowledge.wiki',
    }),
  );
  const first = await nextUpdate(undefined, 240_000);
  console.log(`  (wiki creada en ${((Date.now() - t) / 1000).toFixed(1)} s)`);
  ok(!!first, 'el comando de la paleta crea la wiki');
  console.log(`  modelo: ${first?.model}; nota: ${first?.note ?? '—'}`);
  ok(first?.model.startsWith('ollama/'), 'la escribe un modelo local de Ollama');
  const files = readdirSync(wikiDir).sort();
  ok(
    JSON.stringify(files) ===
      JSON.stringify([
        'README.md',
        'src-db.md',
        'src-orders.md',
        'src-server.md',
        'src.md',
        'test.md',
      ]),
    `una página por módulo y el índice: ${files.join(', ')}`,
  );
  ok(
    first?.generated.length === 4 && first.failed === 0 && first.cost === 0,
    `4 páginas escritas por la IA, sin fallos, US$0 (${first?.generated.length}, ${first?.failed})`,
  );
  const orders = readFileSync(join(wikiDir, 'src-orders.md'), 'utf8');
  console.log(`\n----- src-orders.md -----\n${orders}-------------------------\n`);
  ok(
    /## Usa\n\n- \[src\/db\]\(src-db\.md\)/.test(orders) &&
      /## Lo usan\n\n[\s\S]*\[src\/server\]\(src-server\.md\)/.test(orders),
    'la página enlaza a los módulos que usa y a los que la usan',
  );
  ok(
    orders.includes('`listOrders()`, `createOrder()`'),
    'la página lista los archivos con sus símbolos',
  );
  const aiText =
    /<!-- zinarix-wiki:ai -->\n([\s\S]*?)\n<!-- zinarix-wiki:\/ai -->/.exec(orders)?.[1] ?? '';
  ok(aiText.length > 60 && !aiText.includes('pendiente'), 'tiene la descripción de la IA');
  // The command opens the index in the editor.
  const tab = win.locator('.editor-tabs', { hasText: 'README.md' });
  await tab
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  ok((await tab.count()) > 0, 'el comando abre .zinarix/wiki/README.md en el editor');
  await sleep(800);
  await win.screenshot({ path: join(shots, 'wiki-index.png') });

  // 3. A change inside a function: the background update runs but writes nothing.
  // (First let the check scheduled when the folder opened go by: it would be taken for this one.)
  await sleep(35_000);
  while ((await status()).running) await sleep(1000);
  let before = snapshot();
  st = await status();
  write('src/db/client.ts', db(20));
  t = Date.now();
  const quiet = await nextUpdate(st.last, 120_000);
  console.log(`  (actualización en segundo plano a los ${((Date.now() - t) / 1000).toFixed(0)} s)`);
  ok(!!quiet, 'al cambiar un archivo, la wiki se revisa sola en segundo plano');
  ok(
    quiet?.generated.length === 0 && quiet.written.length === 0,
    `cambiar dentro de una función no reescribe ninguna página (${quiet?.written.join(', ') || '—'})`,
  );
  ok(
    JSON.stringify([...snapshot()]) === JSON.stringify([...before]),
    'ningún archivo de la wiki cambió',
  );

  // 4. A new function in src/orders: only its page is written again by the AI.
  before = snapshot();
  write(
    'src/orders/orders.ts',
    `${ordersV1}\n/** Cancels an order that was not shipped yet. */\nexport async function cancelOrder(id: number): Promise<void> {\n  await db.query('delete from orders where id = $1', [id]);\n}\n`,
  );
  t = Date.now();
  const upd = await nextUpdate(quiet, 180_000);
  console.log(
    `  (en ${((Date.now() - t) / 1000).toFixed(0)} s: IA ${upd?.generated.join(', ')}; escritas ${upd?.written.join(', ')})`,
  );
  ok(
    JSON.stringify(upd?.generated) === JSON.stringify(['src/orders']),
    'la IA solo reescribe la página de src/orders',
  );
  const after = snapshot();
  const changed = [...after].filter(([f, m]) => before.get(f) !== m).map(([f]) => f);
  ok(
    changed.every((f) => f === 'src-orders.md' || f === 'README.md') &&
      changed.includes('src-orders.md'),
    `en disco solo cambian src-orders.md (y quizá el índice): ${changed.join(', ')}`,
  );
  ok(
    readFileSync(join(wikiDir, 'src-orders.md'), 'utf8').includes('`cancelOrder()`'),
    'la página nueva tiene cancelOrder()',
  );
  await win.screenshot({ path: join(shots, 'wiki-after.png') });
  const index = readFileSync(join(wikiDir, 'README.md'), 'utf8');
  console.log(`\n----- README.md -----\n${index}---------------------\n`);
  ok(!/— \d+ archivos?\. #/.test(index), 'el índice muestra texto, no títulos del modelo');
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await app.close().catch(() => undefined);
}
console.log(failed ? `\n${failed} FALLARON` : '\nTodo bien');
process.exit(failed ? 1 : 0);
