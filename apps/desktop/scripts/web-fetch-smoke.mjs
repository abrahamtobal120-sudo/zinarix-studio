// Smoke of 2.5b in the real app: web_fetch reads pages as text without the visible browser.
// A local server holds the pages and the mock model (nothing goes to internet).
// 1. The agent reads a blog page: one approval card for the site («Aprobar siempre»), the
//    model gets the article as Markdown (no menu, cookie banner or footer), and no browser
//    view is added to the window.
// 2. Another page of the same site: no new card.
// 3. A page drawn by JavaScript: read in the hidden browser (the text only exists after the
//    script runs); the page's attempt to go to another site is stopped and no hidden window
//    is left behind.
// 4. A redirect to another site (localhost ≠ 127.0.0.1): not followed, the model is told.
// 5. That other site read directly: a new card (approved once).
// Screenshots in %TEMP%\zs-web-fetch-smoke.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/web-fetch-smoke.mjs
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-web-fetch-smoke');
mkdirSync(shots, { recursive: true });

const text = (m) =>
  typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join('\n');
/** What the mock model saw, and which pages the server served (with their user agent). */
const seen = { tools: {}, results: {}, hits: {} };
let port = 0;
/** The word in the user's message → the page the model reads. */
const PLAN = [
  { key: 'blog', url: () => `http://127.0.0.1:${port}/blog` },
  { key: 'docs', url: () => `http://127.0.0.1:${port}/docs` },
  { key: 'spa', url: () => `http://127.0.0.1:${port}/spa` },
  { key: 'lejos', url: () => `http://127.0.0.1:${port}/away` },
  { key: 'nueva', url: () => `http://localhost:${port}/blog` },
];

const BLOG = `<!doctype html><html lang="es"><head><title>Notas de la versión 3.0</title>
<meta name="author" content="Equipo Lib"></head><body>
<header><nav><a href="/">Inicio</a> <a href="/precios">Precios del menú</a></nav></header>
<div class="cookie-consent">Este sitio usa cookies de rastreo <button>Aceptar</button></div>
<article><h1>Notas de la versión 3.0</h1>
<p>La versión 3.0 cambia la función <code>connect()</code>, que ahora reintenta sola, y quita el modo heredado.</p>
<pre><code class="language-js">await connect({ retries: 3 });</code></pre>
<ul><li>Más rápida<li>Sin dependencias</ul></article>
<footer>Pie de página con aviso legal</footer></body></html>`;

const DOCS = `<html><head><title>Guía</title></head><body><main>
<h1>Guía</h1><p>Instala la librería con pnpm, configura el cliente, y llama a connect al arrancar.</p></main></body></html>`;

// Only a script writes the text; it then tries to leave for another site.
const SPA = `<!doctype html><html><head><title>Panel</title></head><body><div id="root"></div>
<noscript>You need to enable JavaScript to run this app.</noscript>
<script>
setTimeout(() => {
  document.getElementById('root').innerHTML =
    '<main><h1>Panel</h1><p>Texto dibujado por JavaScript, con comas, y largo para contar como contenido de verdad.</p></main>';
  setTimeout(() => { location.href = 'http://localhost:' + location.port + '/fuera'; }, 100);
}, 400);
</script></body></html>`;

const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (!path.startsWith('/v1/')) {
    const host = (req.headers.host ?? '').split(':')[0];
    const key = `${host}${path}`;
    (seen.hits[key] ??= []).push(req.headers['user-agent'] ?? '');
    const html = (b) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(b);
    };
    if (path === '/blog') return html(BLOG);
    if (path === '/docs') return html(DOCS);
    if (path === '/spa') return html(SPA);
    if (path === '/fuera') return html('<p>fuera</p>');
    if (path === '/away') {
      res.writeHead(302, { location: `http://localhost:${port}/blog` });
      return res.end();
    }
    res.writeHead(404);
    return res.end();
  }
  // ------------------------------------------------ the mock model
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente' }] }));
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const say = (s) => {
      send({ choices: [{ delta: { content: s } }] });
      end('stop');
    };
    if (!j.tools?.length) return say('Lectura'); // titles and other side requests
    const msgs = j.messages;
    const stepOf = (m) =>
      m.role === 'user' ? PLAN.find((p) => text(m).includes(`(${p.key})`)) : null;
    const lastUser = msgs.findLastIndex((m) => !!stepOf(m));
    const step = lastUser >= 0 ? stepOf(msgs[lastUser]) : null;
    if (!step) return say('No entendí.');
    const after = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool');
    if (!after.length) {
      seen.tools[step.key] = j.tools.map((t) => t.function?.name ?? t.name);
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `f_${Date.now()}`,
                  type: 'function',
                  function: { name: 'web_fetch', arguments: JSON.stringify({ url: step.url() }) },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    seen.results[step.key] = text(after.at(-1));
    say(`Hecho (${step.key})`);
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const proj = join(mkdtempSync(join(tmpdir(), 'zs-webfetch-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), '{"name":"tienda"}');

const home = mkdtempSync(join(tmpdir(), 'zs-webfetch-home-'));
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
  // Approval cards: the first one «Aprobar siempre», the rest «Aprobar» (once).
  await win.evaluate(() => {
    window.__cards = [];
    window.__always = true;
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
      for (const card of document.querySelectorAll('.tool-card.approval')) {
        const buttons = [...card.querySelectorAll('button')];
        const want = window.__always ? /^Aprobar siempre/ : /^Aprobar$/;
        const b = buttons.find((x) => want.test(x.textContent?.trim() ?? ''));
        if (!b) continue;
        window.__cards.push(card.innerText);
        window.__always = false;
        b.click();
      }
    }, 300);
  });
  const cards = () => win.evaluate(() => window.__cards.slice());
  const views = () =>
    app.evaluate(({ BrowserWindow }) => ({
      windows: BrowserWindow.getAllWindows().length,
      children: BrowserWindow.getAllWindows()[0].contentView.children.length,
    }));

  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  const ask = async (prompt, key) => {
    await box.waitFor({ timeout: 30_000 });
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(
      async () => (await win.locator(`text=/Hecho \\(${key}\\)/`).count()) > 0,
      `respuesta a «${prompt}»`,
      90_000,
    );
    await sleep(800);
  };

  await sleep(1500);
  const before = await views();

  // ---------------------------------------------------------------- 1. a page
  await ask('lee las notas de la versión (blog)', 'blog');
  ok(seen.tools.blog?.includes('web_fetch'), 'el agente recibe web_fetch sin cargar ningún grupo');
  let c = await cards();
  ok(
    c.length === 1 && c[0].includes(`${base}/blog`) && c[0].includes('leer como texto'),
    'una tarjeta de aprobación para el sitio, con la dirección',
  );
  const blog = seen.results.blog ?? '';
  ok(
    blog.includes('Title: Notas de la versión 3.0') &&
      blog.includes('Author: Equipo Lib') &&
      blog.includes('```js\nawait connect({ retries: 3 });\n```') &&
      blog.includes('- Más rápida'),
    'el modelo recibe el artículo en Markdown con título, autor y código',
  );
  ok(
    !/Precios del menú|cookies de rastreo|aviso legal/.test(blog),
    'sin menú, aviso de cookies ni pie de página',
  );
  ok(blog.includes('Read with: plain fetch'), 'leída con una petición simple');
  const after1 = await views();
  ok(
    after1.windows === before.windows && after1.children === before.children,
    `no se abrió el navegador visible (vistas ${before.children} → ${after1.children})`,
  );
  await win.screenshot({ path: join(shots, '1-pagina.png') });

  // ---------------------------------------------------------------- 2. same site
  await ask('y la guía (docs)', 'docs');
  ok((await cards()).length === 1, 'otra página del mismo sitio: sin tarjeta nueva («siempre»)');
  ok(seen.results.docs?.includes('Instala la librería con pnpm'), 'lee la guía');

  // ---------------------------------------------------------------- 3. needs JavaScript
  await ask('lee el panel (spa)', 'spa');
  const spa = seen.results.spa ?? '';
  ok(
    spa.includes('Read with: hidden browser'),
    'la página que necesita JavaScript usa el navegador oculto',
  );
  ok(
    spa.includes('Texto dibujado por JavaScript'),
    'el texto que dibuja el script llega al modelo',
  );
  ok(
    !seen.hits['localhost/fuera'],
    'la página no pudo irse a otro sitio desde el navegador oculto',
  );
  await sleep(500);
  const after3 = await views();
  ok(
    after3.windows === before.windows && after3.children === before.children,
    'no queda ninguna ventana oculta ni vista nueva',
  );
  ok(
    (seen.hits['127.0.0.1/spa'] ?? []).length === 2,
    `el servidor vio la petición simple y la del navegador oculto (${(seen.hits['127.0.0.1/spa'] ?? []).length})`,
  );

  // ---------------------------------------------------------------- 4. redirect away
  await ask('lee el enlace corto (lejos)', 'lejos');
  ok(
    seen.results.lejos?.includes(`redirects to http://localhost:${port}/blog`),
    'una redirección a otro sitio no se sigue y el modelo lo sabe',
  );
  ok(!seen.hits['localhost/blog'], 'no se pidió nada al otro sitio');
  ok((await cards()).length === 1, 'sin tarjeta para la redirección');

  // ---------------------------------------------------------------- 5. the other site
  await ask('lee ese otro sitio (nueva)', 'nueva');
  c = await cards();
  ok(
    c.length === 2 && c[1].includes(`localhost:${port}`),
    'un sitio nuevo pide su propia aprobación',
  );
  ok(seen.results.nueva?.includes('Notas de la versión 3.0'), 'aprobado una vez, se lee');
  await win.screenshot({ path: join(shots, '2-chat.png') });
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  const w = app.windows()[0];
  await w?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
