// Smoke of 4.1b in the real app: MCP resources, prompts and roots, with the stdio test server
// test/fixtures/mcp-resources-server.mjs (run with this same node) and a mock chat model.
// Checks:
// 1. Settings → MCP: «conectado · 0 herramientas · 8 recursos · 3 prompts».
// 2. Roots: the server asked for roots/list and got the open folder as a file:// URI; after
//    «agregar carpeta» (multi-root) it is told (roots/list_changed) and gets both.
// 3. "@mcp:" in the chat lists the resources; the chosen one goes to the model as context
//    and the message shows it.
// 4. Subscribe: a mentioned resource that changes → a toast, and the next message carries the
//    new version without mentioning it.
// 5. "/notas" lists the prompts; "/notas:resumir pagos tono=formal" sends the prompt's
//    message; a missing argument says how to use it and sends nothing.
// 6. No page errors. Screenshots in %TEMP%\zs-mcp-resources-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/mcp-resources-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(tmpdir(), 'zs-mcp-resources-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const fixture = resolve('test/fixtures/mcp-resources-server.mjs');

// ---------------------------------------------------------------- mock chat model
const asked = [];
const model = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const all = JSON.stringify(JSON.parse(body).messages);
    if (!/Reply with the title only/.test(all)) asked.push(all);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content: 'Respuesta del chat.' } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => model.once('listening', r));
const base = `http://127.0.0.1:${model.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-mcpres-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mcpres-ws-')), 'tienda');
const api = join(proj, '..', 'api');
mkdirSync(proj, { recursive: true });
mkdirSync(api, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'tienda' }));
writeFileSync(join(api, 'server.ts'), 'export {};\n');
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
  await win.evaluate(
    ([node, server]) =>
      window.omni.mcp.saveConfig(
        JSON.stringify({ mcpServers: { notas: { command: node, args: [server] } } }, null, 2),
      ),
    [process.execPath, fixture],
  );

  // 1 ------------------------------------------------------------ Settings → MCP
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items) => {
      for (const it of items) {
        if (it.label === 'Ajustes…') return it;
        const sub = it.submenu && find(it.submenu.items);
        if (sub) return sub;
      }
      return null;
    };
    find(Menu.getApplicationMenu()?.items ?? []).click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  const row = win.locator('.mcp-server', { hasText: 'notas' });
  await until(async () => (await row.innerText()).includes('recursos'), 'conectado');
  const rowText = await row.innerText();
  ok(
    rowText.includes('conectado · 0 herramientas · 8 recursos · 3 prompts'),
    `Ajustes → MCP dice lo que ofrece (${rowText.split('\n').find((l) => l.includes('conectado'))})`,
  );
  await win.screenshot({ path: join(shots, '1-ajustes.png') });
  await win.keyboard.press('Escape');

  // 2 ------------------------------------------------------------ roots
  const roots = () =>
    win.evaluate(async () =>
      JSON.parse((await window.omni.mcp.readResource('notas', 'test://roots')).text),
    );
  await until(async () => (await roots()).asked >= 1, 'el servidor pide roots/list');
  const r1 = await roots();
  ok(
    JSON.stringify(r1.roots) ===
      JSON.stringify([{ uri: pathToFileURL(proj).href, name: 'tienda' }]),
    `roots = la carpeta abierta (${JSON.stringify(r1.roots)})`,
  );
  await win.evaluate((p) => window.omni.workspace.addFolder(p), api);
  await until(async () => (await roots()).asked >= 2, 'roots/list_changed al agregar carpeta');
  const r2 = await roots();
  ok(
    r2.roots.length === 2 && r2.roots[1].uri === pathToFileURL(api).href,
    `al agregar una carpeta el servidor recibe las dos (${r2.roots.map((r) => r.name).join(', ')})`,
  );

  // 3 ------------------------------------------------------------ "@mcp:" in the chat
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await box.click();
  await box.fill('');
  await box.pressSequentially('@mc');
  const menu = win.locator('.chat-suggest');
  await menu
    .locator('.chat-suggest-item', { hasText: '@mcp' })
    .first()
    .waitFor({ timeout: 10_000 });
  ok(true, 'el menú «@» ofrece @mcp');
  await box.press('Enter');
  await until(async () => (await box.inputValue()) === '@mcp:', 'inserta @mcp:');
  await box.pressSequentially('lée');
  const readme = menu.locator('.chat-suggest-item', { hasText: '@mcp:notas:docs://readme' });
  await readme.waitFor({ timeout: 10_000 });
  ok(
    (await readme.innerText()).includes('Léeme del proyecto'),
    '«@mcp:» lista los recursos del servidor con su título',
  );
  await win.screenshot({ path: join(shots, '2-menu-recursos.png') });
  await box.press('Enter');
  await box.press('End');
  await box.pressSequentially('¿con qué instalo?');
  ok((await box.inputValue()) === '@mcp:notas:docs://readme ¿con qué instalo?', 'elige el recurso');
  await box.press('Enter');
  await until(async () => asked.some((a) => a.includes('con qué instalo')), 'llega al modelo');
  const first = asked.find((a) => a.includes('con qué instalo'));
  ok(
    first.includes('mcp:notas:docs://readme') && first.includes('Usa pnpm.'),
    'el modelo recibe el contenido del recurso como contexto',
  );
  const chips = win.locator('.chat-session:visible .turn-context-item');
  await until(async () => (await chips.count()) >= 1, 'el turno muestra el contexto');
  ok(
    (await chips.allInnerTexts()).some((c) => c.includes('@mcp:notas:docs://readme')),
    'el mensaje muestra @mcp:notas:docs://readme',
  );
  await sleep(400);
  await win.screenshot({ path: join(shots, '3-chat-recurso.png') });
  const idle = () =>
    until(
      async () => !(await win.locator('.chat-session:visible .chat-stop').count()),
      'el chat termina',
      15_000,
    ).catch(() => undefined);

  // 4 ------------------------------------------------------------ subscribe
  await idle();
  await box.click();
  await box.fill('@mcp:notas:note://counter ¿cuánto vale?');
  await box.press('Enter');
  await until(async () => asked.some((a) => a.includes('cuánto vale')), 'pregunta del contador');
  ok(
    asked.find((a) => a.includes('cuánto vale')).includes('counter=0'),
    'el contador llega con su valor (counter=0)',
  );
  const toast = win.locator('.ui-toasts', { hasText: 'note://counter cambió' });
  await toast.waitFor({ timeout: 10_000 });
  ok(true, 'cuando el servidor avisa que cambió, un aviso lo dice');
  await win.screenshot({ path: join(shots, '4-aviso-cambio.png') });
  const subs = await win.evaluate(async () =>
    JSON.parse((await window.omni.mcp.readResource('notas', 'test://subs')).text),
  );
  ok(subs.includes('note://counter'), 'Zinarix se suscribió al recurso (resources/subscribe)');
  await idle();
  await box.click();
  await box.fill('¿y ahora?');
  await box.press('Enter');
  await until(async () => asked.some((a) => a.includes('y ahora?')), 'siguiente mensaje');
  const after = asked.find((a) => a.includes('y ahora?'));
  ok(
    after.slice(after.lastIndexOf('y ahora?') - 2000).includes('counter=1'),
    'el siguiente mensaje lleva la versión nueva sin mencionarlo (counter=1)',
  );

  // 5 ------------------------------------------------------------ prompts as "/" commands
  await idle();
  await box.click();
  await box.fill('');
  await box.pressSequentially('/notas');
  const resumir = menu.locator('.chat-suggest-item', { hasText: '/notas:resumir' });
  await resumir.waitFor({ timeout: 10_000 });
  const hint = await resumir.innerText();
  ok(
    hint.includes('Prompt MCP') && hint.includes('<tema> [tono]'),
    `«/notas» lista los prompts con sus argumentos (${hint.replace(/\s+/g, ' ')})`,
  );
  ok(
    (await menu.locator('.chat-suggest-label').allInnerTexts()).includes('/notas:code_review'),
    'un prompt con espacios queda como /notas:code_review',
  );
  await win.screenshot({ path: join(shots, '5-menu-prompts.png') });
  await box.fill('/notas:resumir');
  await box.press('Escape');
  await box.press('Enter');
  const usage = win.locator('.ui-toasts', { hasText: 'Uso: /notas:resumir <tema> [tono]' });
  await usage.waitFor({ timeout: 10_000 });
  ok(
    (await box.inputValue()) === '/notas:resumir',
    'sin el argumento obligatorio dice cómo se usa y no manda nada',
  );
  await win.screenshot({ path: join(shots, '6-falta-argumento.png') });
  await box.fill('/notas:resumir pagos tono=formal');
  await box.press('Escape');
  await box.press('Enter');
  await until(
    async () => asked.some((a) => a.includes('Resume «pagos» en tono formal.')),
    'prompt',
  );
  ok(true, 'el mensaje del prompt llega al modelo: «Resume «pagos» en tono formal.»');
  await sleep(400);
  await win.screenshot({ path: join(shots, '7-chat-prompt.png') });
  ok(!errors.length, `sin errores de página${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : String(e)}`);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  model.close();
  model.closeAllConnections();
  if (existsSync(home)) rmSync(home, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo OK');
process.exit(failed ? 1 : 0);
