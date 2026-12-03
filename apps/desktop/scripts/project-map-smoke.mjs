// Smoke of 2.1a (project map) in the real app: opens a sample project, asks main for its map
// through IPC (knowledge:projectMap), then for the AI summaries with the local model this PC
// has (Ollama), then again to check they come from the cache.
//
// Needs Ollama running with a chat model (e.g. qwen2.5:1.5b). Run from apps/desktop after
// `node build.mjs`: node scripts/project-map-smoke.mjs
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'zs-projmap-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-projmap-ws-')), 'tienda');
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
write(
  'src/orders/orders.ts',
  "import { db } from '../db/client.js';\n\nexport interface Order { id: number; total: number }\n\n/** Every order, newest first. */\nexport async function listOrders(): Promise<Order[]> {\n  return db.query('select * from orders order by id desc');\n}\n\n/** Saves a new order and returns it. */\nexport async function createOrder(o: Omit<Order, 'id'>): Promise<Order> {\n  return db.query('insert into orders(total) values ($1) returning *', [o.total]);\n}\n",
);
write(
  'src/db/client.ts',
  "import pg from 'pg';\n\n/** The PostgreSQL connection pool of the shop. */\nexport const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });\n",
);
write('test/orders.test.ts', "import { listOrders } from '../src/orders/orders.js';\n");
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({ defaultModel: 'ollama/qwen2.5:1.5b', providers: { ollama: {} } }),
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
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await new Promise((r) => setTimeout(r, 1500));
  const projectMap = (o) => win.evaluate((x) => window.omni.knowledge.projectMap(x), o);

  // 1. The map without summaries (offline, nothing is asked to a model).
  let t = Date.now();
  const plain = await projectMap();
  console.log(`  (mapa sin resúmenes en ${Date.now() - t} ms)`);
  ok(!!plain, 'main devuelve el mapa del proyecto abierto');
  ok(
    JSON.stringify(plain.modules.map((m) => m.id).sort()) ===
      JSON.stringify(['src', 'src/db', 'src/orders', 'src/server', 'test']),
    `módulos: ${plain.modules.map((m) => m.id).join(', ')}`,
  );
  ok(
    plain.entries.length === 1 &&
      plain.entries[0].path === 'src/main.ts' &&
      plain.entries[0].why === 'package.json main',
    'punto de entrada: src/main.ts (package.json main, dist/ → src/)',
  );
  ok(
    plain.flows[0]?.modules.join(' → ') === 'src → src/server → src/orders → src/db',
    `flujo: ${plain.flows[0]?.modules.join(' → ')}`,
  );
  const orders = plain.modules.find((m) => m.id === 'src/orders');
  ok(
    orders.usedBy.some((l) => l.id === 'src/server') && orders.uses.some((l) => l.id === 'src/db'),
    'grafo: src/server → src/orders → src/db',
  );
  ok(
    plain.modules.find((m) => m.id === 'src/server').packages.includes('express') &&
      plain.modules.find((m) => m.id === 'src/db').packages.includes('pg'),
    'paquetes de fuera: express, pg',
  );
  ok(plain.modules.find((m) => m.id === 'test').kind === 'test', 'test/ se marca como pruebas');
  ok(
    plain.modules.every((m) => !m.summary) && plain.summaries.note === 'no-summarizer',
    'sin pedirlo no se llama a ningún modelo',
  );

  // 2. Summaries: the app picks the local model by itself.
  t = Date.now();
  const map = await projectMap({ summaries: true });
  console.log(`  (resúmenes en ${((Date.now() - t) / 1000).toFixed(1)} s)`);
  console.log(`  modelo: ${map.summaries.model}; nota: ${map.summaries.note ?? '—'}`);
  ok(map.summaries.model.startsWith('ollama/'), 'elige un modelo local de Ollama');
  ok(
    map.summaries.made === 4 && map.summaries.failed === 0,
    `4 resúmenes nuevos (hechos ${map.summaries.made}, fallidos ${map.summaries.failed})`,
  );
  ok(map.summaries.cost === 0, 'costo US$0');
  for (const m of map.modules)
    console.log(
      `  · ${m.id}: ${m.summary ?? '(sin resumen)'}${m.summaryModel ? ` [${m.summaryModel}]` : ''}`,
    );
  ok(
    map.modules.filter((m) => m.kind === 'code').every((m) => (m.summary ?? '').length > 15),
    'cada módulo de código tiene su resumen',
  );
  ok(!map.modules.find((m) => m.id === 'test').summary, 'las pruebas no gastan un resumen');
  const cacheDir = join(home, 'electron', 'knowledge', 'projectmap');
  ok(readdirSync(cacheDir).length === 1, 'los resúmenes se guardan en la caché de la app');

  // 3. Again: nothing changed, so no model call.
  t = Date.now();
  const again = await projectMap({ summaries: true });
  ok(
    again.summaries.made === 0 && again.summaries.cached === 4,
    `segunda vez: de la caché (${again.summaries.cached}) en ${Date.now() - t} ms`,
  );
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await app.close().catch(() => undefined);
}
console.log(failed ? `\n${failed} FALLARON` : '\nTodo bien');
process.exit(failed ? 1 : 0);
