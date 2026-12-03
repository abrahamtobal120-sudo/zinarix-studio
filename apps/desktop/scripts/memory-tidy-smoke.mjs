// Smoke of 2.4a in the real app: memories that tidy themselves. With sample memories in the
// data folder: Settings › Memories shows the tidy-up card, "Review now" finds the repeated,
// similar, contradictory, stale and orphan memories (rules) plus what the model proposes, the
// user approves some (one with its text edited), dismisses the rest, and memories.json changes
// only then. Then the "when closing" run: a new data folder, the app opens and closes, and the
// proposals are waiting (without calling the model) when it opens again.
// Screenshots in %TEMP%\zs-memory-tidy-smoke.
//
// The model is a local OpenAI-compatible mock (counts as a model on this PC). Run from
// apps/desktop after `node build.mjs` and `npx vite build`: node scripts/memory-tidy-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-memory-tidy-smoke');
mkdirSync(shots, { recursive: true });

/** Tidy-up requests the mock got. */
const tidyAsks = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon-3b' }] }));
    }
    const all = JSON.stringify(JSON.parse(body).messages);
    let text = 'Respuesta.';
    if (/You tidy a list of memories/.test(all)) {
      tidyAsks.push(all);
      text =
        '```json\n' +
        JSON.stringify({
          changes: [
            {
              kind: 'rewrite',
              ids: ['keep'],
              text: 'Zona horaria: America/Mexico_City.',
              reason: 'más corta',
            },
          ],
        }) +
        '\n```';
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content: text } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const DAY = 86_400_000;
const now = Date.now();
const proj = join(mkdtempSync(join(tmpdir(), 'zs-tidy-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), '{"name":"tienda"}');

function sampleMemories() {
  const g = (id, text, days) => ({ id, text, scope: 'global', created: now - days * DAY });
  const p = (id, text, days, project = proj) => ({
    id,
    text,
    scope: 'project',
    project,
    created: now - days * DAY,
  });
  return [
    g('dup1', 'Responde siempre en español.', 90),
    g('dup2', 'responde siempre en Español', 10),
    g('sim1', 'El usuario prefiere commits cortos en inglés con prefijo feat/fix.', 60),
    g('sim2', 'Prefiere commits cortos en inglés con prefijo feat/fix y sin emojis.', 5),
    g('pm-old', 'Usa npm para instalar dependencias.', 120),
    g('pm-new', 'Usa pnpm, no npm, en todos los proyectos.', 3),
    g('tmp-old', 'Por ahora no toques la carpeta legacy/.', 45),
    g('keep', 'Mi zona horaria es America/Mexico_City, la de la Ciudad de México.', 200),
    g('tz2', 'Trabajo en horario de la Ciudad de México.', 15),
    g('ed', 'Mi editor es Zinarix Studio.', 30),
    p('proj-tabs', 'En este proyecto se indenta con tabs.', 30),
    p('proj-spaces', 'Indentación con 2 espacios en este proyecto.', 4),
    p('gone', 'La base de datos de pruebas es SQLite.', 50, join(tmpdir(), 'zs-no-existe-ya')),
  ];
}

function makeHome() {
  const home = mkdtempSync(join(tmpdir(), 'zs-tidy-home-'));
  const kdir = join(home, 'electron', 'knowledge');
  mkdirSync(kdir, { recursive: true });
  writeFileSync(
    join(kdir, 'memories.json'),
    JSON.stringify({ version: 1, items: sampleMemories() }),
  );
  writeFileSync(
    join(home, 'config.json'),
    JSON.stringify({
      defaultModel: 'mock/buzon-3b',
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
  return { home, kdir };
}

const launch = (home) =>
  electron.launch({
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
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

async function ready(app) {
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1400, height: 950 }).catch(() => undefined);
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  return win;
}

async function openMemories(app, win) {
  // The command may arrive before the window listens: try again until Settings is open.
  await until(async () => {
    if ((await win.locator('.settings-nav-item').count()) > 0) return true;
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
        type: 'command',
        command: 'app.settings',
      }),
    );
    await sleep(1000);
    return (await win.locator('.settings-nav-item').count()) > 0;
  }, 'Ajustes abierto');
  await win.locator('.settings-nav-item', { hasText: 'Memorias' }).first().click();
  const card = win.locator('section.memory-tidy');
  await card.waitFor({ timeout: 20_000 }).catch(async (e) => {
    await win.screenshot({ path: join(shots, '0-sin-tarjeta.png') });
    throw e;
  });
  return card;
}

// ---------------------------------------------------------------- 1. review now and approve
const a = makeHome();
let app = await launch(a.home);
try {
  const win = await ready(app);
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  const card = await openMemories(app, win);
  ok(
    (await card.getByRole('status').innerText()).includes('Todavía no se revisaron'),
    'Ajustes › Memorias muestra la tarjeta «Ordenar las memorias», sin revisión todavía',
  );
  ok(await card.getByRole('switch').isChecked(), 'ordenarlas solas está encendido por defecto');
  await card.getByRole('button', { name: 'Revisar ahora' }).click();
  await until(
    async () => (await card.locator('.memory-tidy-list > li').count()) === 7,
    '7 propuestas',
  ).catch(async (e) => {
    console.log(await card.innerText(), tidyAsks.length);
    await win.screenshot({ path: join(shots, '0-fallo.png') });
    throw e;
  });
  ok(true, 'se proponen 7 cambios: 6 de las reglas y 1 del modelo');
  ok(tidyAsks.length === 1, `el modelo (local) recibió una petición (${tidyAsks.length})`);
  ok(
    (tidyAsks[0] ?? '').includes('Mi zona horaria') && !(tidyAsks[0] ?? '').includes('dup1'),
    'al modelo solo van las memorias que las reglas no tocaron',
  );
  ok(
    (await card.getByRole('status').innerText()).includes('con mock/buzon-3b'),
    `dice qué modelo ayudó (${await card.getByRole('status').innerText()})`,
  );
  const text = await card.innerText();
  for (const [what, needle] of [
    ['repetidas', 'Dicen lo mismo.'],
    ['casi iguales', 'Dicen casi lo mismo.'],
    ['npm contra pnpm', 'Una más nueva dice otra cosa: «Usa pnpm, no npm, en todos los proyectos»'],
    ['tabs contra espacios', 'Una más nueva dice otra cosa: «Indentación con 2 espacios'],
    ['temporal y vieja', 'Era temporal y tiene más de 30 días.'],
    ['carpeta que ya no existe', 'La carpeta del proyecto ya no existe'],
    ['propuesta del modelo', 'Según el modelo: más corta'],
  ])
    ok(text.includes(needle), `propone: ${what}`);
  ok(
    readJson(join(a.kdir, 'memories.json')).items.length === 13,
    'nada cambia antes de aprobar (13 memorias)',
  );
  ok(
    (await win.locator('.ui-toast', { hasText: 'cambios propuestos' }).count()) === 0,
    'con Ajustes abierto no sale el aviso',
  );
  await win.screenshot({ path: join(shots, '1-propuestas.png') });

  // Keep "tabs vs spaces" out; edit the model's rewrite; apply the rest.
  const tabs = card.locator('.memory-tidy-list > li', { hasText: 'Indentación con 2 espacios' });
  await tabs.getByLabel('Elegir este cambio').uncheck();
  const ai = card.locator('.memory-tidy-list > li', { hasText: 'Según el modelo' });
  await ai.getByLabel('Texto que queda').fill('Zona horaria: CDMX.');
  await card.getByRole('button', { name: 'Aplicar los elegidos (6)' }).click();
  await until(
    async () => (await card.locator('.memory-tidy-list > li').count()) === 1,
    'queda 1 propuesta',
  );
  const mems = readJson(join(a.kdir, 'memories.json')).items;
  const ids = mems.map((m) => m.id).sort();
  ok(
    JSON.stringify(ids) ===
      JSON.stringify(['dup2', 'ed', 'keep', 'pm-new', 'proj-spaces', 'proj-tabs', 'sim2', 'tz2']),
    `al aprobar quedan 8 memorias (${ids.join(', ')})`,
  );
  ok(
    mems.find((m) => m.id === 'keep')?.text === 'Zona horaria: CDMX.',
    'el texto editado por el usuario es el que queda',
  );
  ok(
    mems.find((m) => m.id === 'sim2')?.text.includes('sin emojis'),
    'al juntar queda el texto más completo',
  );
  // The memory list below updated too.
  await until(
    async () => (await win.locator('.knowledge-list > li').count()) === 8,
    'la lista de memorias muestra 8',
  );
  ok(true, 'la lista de memorias de abajo se actualiza');

  await card.getByRole('button', { name: 'Descartar los elegidos' }).isDisabled();
  await card.locator('.memory-tidy-list > li').getByLabel('Elegir este cambio').check();
  await card.getByRole('button', { name: 'Descartar los elegidos' }).click();
  await until(async () => (await card.locator('.memory-tidy-list > li').count()) === 0, 'vacía');
  const tidyFile = readJson(join(a.kdir, 'memory-tidy.json'));
  ok(
    tidyFile.dismissed.length === 1 && tidyFile.proposals.length === 0,
    'descartar lo guarda para no volver a proponerlo',
  );
  ok(
    readJson(join(a.kdir, 'memories.json')).items.some((m) => m.id === 'proj-tabs'),
    'descartar no borra la memoria',
  );
  await card.getByRole('button', { name: 'Revisar ahora' }).click();
  await until(async () => tidyAsks.length === 2, 'segunda revisión');
  await sleep(800);
  ok(
    (await card.locator('.memory-tidy-list > li', { hasText: 'se indenta con tabs' }).count()) ===
      0,
    'una nueva revisión no vuelve a proponer lo descartado',
  );
  await win.screenshot({ path: join(shots, '2-aplicado.png') });
  ok(errors.length === 0, `sin errores en la página (${errors.join(' | ')})`);
} finally {
  await app.close().catch(() => undefined);
}

// ---------------------------------------------------------------- 2. when closing
const b = makeHome();
const asksBefore = tidyAsks.length;
app = await launch(b.home);
try {
  await ready(app);
  await sleep(1500);
  ok(!existsSync(join(b.kdir, 'memory-tidy.json')), 'de día, al abrir no se revisa nada');
} finally {
  await app.close().catch(() => undefined);
}
await until(async () => existsSync(join(b.kdir, 'memory-tidy.json')), 'memory-tidy.json', 10_000);
const closed = readJson(join(b.kdir, 'memory-tidy.json'));
ok(
  closed.proposals.length === 6 && closed.lastRun > now,
  `al cerrar se revisó con las reglas (${closed.proposals.length} propuestas)`,
);
ok(tidyAsks.length === asksBefore, 'al cerrar no se llama a ningún modelo');
ok(
  readJson(join(b.kdir, 'memories.json')).items.length === 13,
  'al cerrar no cambia ninguna memoria',
);
app = await launch(b.home);
try {
  const win = await ready(app);
  const card = await openMemories(app, win);
  await until(
    async () => (await card.locator('.memory-tidy-list > li').count()) === 6,
    'las 6 propuestas esperan',
  );
  ok(true, 'al volver a abrir, las propuestas esperan en Ajustes › Memorias');
  await win.screenshot({ path: join(shots, '3-tras-cerrar.png') });
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
