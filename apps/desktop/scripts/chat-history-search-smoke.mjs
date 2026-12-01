// Smoke of 2.6 in the real app: search in every past chat.
// A real history is written in OMNI_HOME/omni.db before the app starts (the previous version's
// chats are indexed by migration 4), then the chat's "Historial de chats" panel:
// 1. Words: the messages found with their matched words, inside the open project.
// 2. "Retomar desde aquí" on an old message of a long chat (hidden behind "earlier turns"): the
//    chat opens there, the message is on screen, focused and marked; a second hit of the same
//    chat (already open) jumps inside it without reloading.
// 3. Filters: every project, model, date (last 7 days / last year).
// 4. Meaning with the built-in model (dist/bgremove): a word that is in no message finds the
//    chat by meaning, once the background embedding is done.
// Screenshots in %TEMP%\zs-chat-history-search-smoke.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build` (and packages/core built):
//   node scripts/chat-history-search-smoke.mjs
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const core = await import(
  pathToFileURL(join(import.meta.dirname, '../../../packages/core/dist/index.js')).href
);
const shots = join(tmpdir(), 'zs-chat-history-search-smoke');
mkdirSync(shots, { recursive: true });

const ws = mkdtempSync(join(tmpdir(), 'zs-chs-ws-'));
const proj = join(ws, 'tienda');
const other = join(ws, 'api');
for (const p of [proj, other]) {
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, 'package.json'), `{"name":"${p.split(/[\\/]/).pop()}"}`);
}
const home = mkdtempSync(join(tmpdir(), 'zs-chs-home-'));
const DAY = 86_400_000;

// ------------------------------------------------------------------ the history on disk
const db = core.openDb(join(home, 'omni.db'));
const h = new core.History(db);
const say = (cid, role, content, model) =>
  h.append(cid, { role, content }, role === 'assistant' ? model : undefined);
// A long chat: the message to find is near the start (hidden behind "earlier turns").
const long = h.create('Tienda: pagos y pedidos', 'mock/agente', proj);
say(long.id, 'user', '¿Cómo empiezo la tienda?');
say(long.id, 'assistant', 'Primero el catálogo de productos.', 'mock/agente');
say(long.id, 'user', '¿Y cómo recibo los avisos de pago?');
say(
  long.id,
  'assistant',
  'Configura un webhook de Stripe en /api/stripe y verifica la firma con el secreto del endpoint.',
  'mock/agente',
);
for (let i = 0; i < 30; i++) {
  say(long.id, 'user', `Paso ${i + 1} de la tienda: ajusta la pantalla ${i + 1}.`);
  say(long.id, 'assistant', `Listo el paso ${i + 1}: cambié la pantalla ${i + 1}.`, 'mock/agente');
}
say(long.id, 'user', 'Ahora el webhook de Stripe falla con 400, ¿por qué?');
say(
  long.id,
  'assistant',
  'La firma no coincide: usa el cuerpo crudo de la petición.',
  'mock/agente',
);
const posFirst = 3; // the first answer about the webhook
const login = h.create('Login con OAuth', 'otro/claude-x', other);
say(login.id, 'user', 'El login falla con OAuth en la API');
say(login.id, 'assistant', 'Revisa el redirect URI registrado.', 'otro/claude-x');
const car = h.create('Vender el coche', 'mock/agente', proj);
say(car.id, 'user', 'How do I sell my used car quickly?');
say(car.id, 'assistant', 'Take clear photos of the automobile and list it online.', 'mock/agente');
db.prepare('UPDATE messages SET ts = ts - ? WHERE conversation_id = ?').run(40 * DAY, car.id);
db.prepare(
  'UPDATE conversations SET created_at = created_at - ?, updated_at = updated_at - ? WHERE id = ?',
).run(40 * DAY, 40 * DAY, car.id);
db.close();

writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/agente',
    providers: { mock: {} },
    customProviders: [
      {
        id: 'mock',
        name: 'Mock',
        adapter: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9/v1',
        auth: { type: 'none', optional: true },
        region: 'local',
        category: 'local',
        modelsEndpoint: '/models',
        supports: {
          listModels: false,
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
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1400, height: 1000 }),
  );
  await win.evaluate(() =>
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
    }, 300),
  );

  const panel = win.locator('.chat-history');
  const search = panel.getByRole('searchbox', { name: 'Buscar en tus chats…' });
  /** Opens the history panel (the button may need the chat to be ready). */
  const openHistory = async () => {
    await until(async () => {
      if (!(await panel.isVisible())) {
        await win
          .getByRole('button', { name: 'Historial de chats' })
          .first()
          .click({ timeout: 3000 });
      }
      await search.waitFor({ timeout: 3000 });
      return true;
    }, 'abrir el historial');
  };
  const hits = () => panel.getByRole('region', { name: /^Mensajes \(\d+\)$/ }).getByRole('article');
  const hitTitles = async () =>
    hits()
      .locator('.ch-name')
      .allInnerTexts()
      .catch(() => []);

  // ---------------------------------------------------------------- 1. words
  await openHistory();
  await until(
    async () => (await panel.locator('.ch-item .ch-name').allInnerTexts()).length === 2,
    'la lista del proyecto',
  );
  ok(
    (await panel.locator('.ch-item .ch-name').allInnerTexts()).sort().join('|') ===
      'Tienda: pagos y pedidos|Vender el coche',
    'sin palabras: la lista de siempre, con los chats del proyecto abierto',
  );
  await search.fill('webhook stripe');
  await until(async () => (await hits().count()) === 2, 'dos mensajes con «webhook stripe»');
  const marks = await hits().first().locator('mark').allInnerTexts();
  ok(
    marks.map((m) => m.toLowerCase()).includes('webhook') &&
      marks.map((m) => m.toLowerCase()).includes('stripe'),
    `los mensajes encontrados marcan las palabras (${marks.join(', ')})`,
  );
  ok(
    (await panel.getByRole('heading', { name: 'Mensajes (2)' }).count()) === 1,
    'encabezado «Mensajes (2)»',
  );
  await win.screenshot({ path: join(shots, '1-palabras.png') });

  // ---------------------------------------------------------------- 2. Retomar desde aquí
  const firstHit = hits().filter({ hasText: 'verifica la firma' });
  await firstHit.getByRole('button', { name: /^Retomar desde aquí/ }).click();
  const target = win.locator(`[data-turn-id^="${long.id}:${posFirst}:"]`);
  await until(async () => (await target.count()) === 1, 'el mensaje encontrado en el chat');
  await until(
    async () => win.evaluate(() => document.activeElement?.classList.contains('turn')),
    'el foco en el mensaje',
    5000,
  ).catch(() => undefined);
  const state = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const sc = el.closest('[role="log"]') ?? document.documentElement;
    const s = sc.getBoundingClientRect();
    return {
      onScreen: r.top >= s.top - 2 && r.top < s.bottom - 20,
      focused: document.activeElement === el,
      marked: el.classList.contains('turn-found'),
      text: el.innerText,
    };
  });
  ok(!(await panel.isVisible()), 'el historial se cierra al retomar');
  ok(state.text.includes('verifica la firma'), 'el chat largo se abre con el mensaje encontrado');
  ok(state.onScreen, 'el mensaje (que estaba entre los turnos ocultos) queda a la vista');
  ok(state.focused && state.marked, 'el mensaje tiene el foco y la marca de «encontrado»');
  await win.screenshot({ path: join(shots, '2-retomar.png') });
  await sleep(3000);
  ok(
    !(await target.evaluate((el) => el.classList.contains('turn-found'))),
    'la marca se quita sola',
  );

  // The same chat is open: another hit of it jumps inside without reloading.
  await openHistory();
  await search.fill('');
  await search.fill('cuerpo crudo');
  await until(async () => (await hits().count()) === 1, 'el último mensaje');
  await hits()
    .first()
    .getByRole('button', { name: /^Retomar desde aquí/ })
    .click();
  const last = win.locator(`[data-turn-id^="${long.id}:65:"]`);
  await until(
    async () => last.evaluate((el) => document.activeElement === el),
    'saltar dentro del chat abierto',
    8000,
  );
  ok(
    (await win.locator('.chat-tabs [role="tab"]').count()) <= 1,
    'retomar en el chat ya abierto no abre otra pestaña',
  );
  ok(true, 'un segundo resultado del mismo chat salta dentro del chat abierto (foco en él)');

  // ---------------------------------------------------------------- 3. filters
  await openHistory();
  await search.fill('login');
  await until(
    async () => (await panel.locator('.ui-empty').count()) === 1,
    'nada en el proyecto abierto',
  );
  ok(true, '«login» no aparece en el proyecto abierto');
  await panel.getByRole('radio', { name: 'Todos' }).click();
  await until(async () => (await hitTitles()).includes('Login con OAuth'), 'login en todos');
  ok(true, 'con «Todos» aparece el chat de otro proyecto');
  await panel.getByRole('button', { name: 'Filtros' }).click();
  const filters = panel.getByRole('group', { name: 'Filtros' });
  await filters.getByRole('combobox', { name: 'Modelo' }).selectOption('mock/agente');
  await until(
    async () => (await panel.locator('.ui-empty').count()) === 1,
    'el filtro de modelo lo quita',
  );
  ok(true, 'el filtro de modelo deja fuera el chat que respondió otro modelo');
  await filters.getByRole('combobox', { name: 'Modelo' }).selectOption('');
  await search.fill('photos');
  await until(async () => (await hitTitles()).includes('Vender el coche'), 'photos');
  await filters.getByRole('combobox', { name: 'Fecha' }).selectOption('week');
  await until(async () => (await panel.locator('.ui-empty').count()) === 1, 'fuera de 7 días');
  await filters.getByRole('combobox', { name: 'Fecha' }).selectOption('year');
  await until(async () => (await hitTitles()).includes('Vender el coche'), 'dentro del año');
  ok(true, 'la fecha: «Últimos 7 días» lo deja fuera (40 días) y «Último año» lo incluye');
  await filters.getByRole('combobox', { name: 'Proyecto' }).selectOption(other);
  await until(async () => (await panel.locator('.ui-empty').count()) === 1, 'otro proyecto');
  ok(true, 'el selector de proyecto filtra por la carpeta elegida');
  await win.screenshot({ path: join(shots, '3-filtros.png') });
  await panel.getByRole('button', { name: 'Quitar filtros' }).click();

  // ---------------------------------------------------------------- 4. meaning
  const facets = await win.evaluate(() => window.omni.chatSearch.facets());
  ok(facets.meaning.available, 'el modelo de búsqueda por significado viene con la app');
  await until(
    async () => {
      const f = await win.evaluate(() => window.omni.chatSearch.facets());
      return f.meaning.embedded === f.meaning.total && f.meaning.total > 0;
    },
    'los embeddings del historial',
    120_000,
  );
  const progress = await win.evaluate(() => window.omni.chatSearch.facets());
  ok(
    progress.meaning.total === 70,
    `todo el historial con embeddings en segundo plano (${progress.meaning.embedded}/${progress.meaning.total})`,
  );
  await panel.getByRole('radio', { name: 'Todos' }).click();
  await search.fill('vehicle selling');
  await until(
    async () => (await hitTitles()).includes('Vender el coche'),
    'por significado',
    20_000,
  );
  const via = await hits().filter({ hasText: 'car' }).first().locator('.ch-meta').innerText();
  ok(
    via.includes('por significado'),
    `«vehicle selling» (en ningún mensaje) lo encuentra el significado (${via})`,
  );
  // The filters stay open from step 3; open them only if they are not.
  if (!(await panel.getByRole('group', { name: 'Filtros' }).isVisible()))
    await panel.getByRole('button', { name: /^Filtros/ }).click();
  await panel
    .getByRole('group', { name: 'Filtros' })
    .getByRole('radio', { name: 'Palabras' })
    .click();
  await until(async () => (await panel.locator('.ui-empty').count()) === 1, 'solo palabras');
  ok(true, 'con «Palabras» esa búsqueda no encuentra nada');
  await win.screenshot({ path: join(shots, '4-significado.png') });

  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  await (await app.firstWindow()).screenshot({ path: join(shots, 'error.png') }).catch(() => {});
} finally {
  await app.close().catch(() => {});
}
console.log(failed ? `\n${failed} fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
