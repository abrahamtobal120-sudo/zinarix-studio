// Smoke of 4.1d in the real app: MCP Apps (a server's interface in a sandboxed frame of the
// chat), the permission per MCP tool (allow / ask / block) and deferred loading of MCP tools
// (find_mcp_tools), with the stdio test server test/fixtures/mcp-apps-server.mjs and a mock
// model that plays the agent.
// Checks:
// 1. Settings → MCP: the server's tools with their permission, the "interfaz" / "solo la
//    interfaz" tags, the default for all its tools and the "search tools" setting.
// 2. show_sales set to «Permitir»: the agent calls it without the approval card and its view
//    is drawn under the card (sandboxed, no network, it got the call's input and result).
// 3. The view calls chart_data («Preguntar»): Zinarix asks first, then the view gets the data.
// 4. delete_all set to «Bloquear»: the view's call is refused.
// 5. ui/message puts the text in the message box; ui/open-link asks first (cancel = refused).
// 6. «Buscar herramientas MCP: Siempre»: the model gets find_mcp_tools and no MCP definitions;
//    it searches, then gets the tool it found.
// 7. No page errors. Screenshots in %TEMP%\zs-mcp-apps-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/mcp-apps-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-mcp-apps-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const fixture = resolve('test/fixtures/mcp-apps-server.mjs');

// ---------------------------------------------------------------- mock model
// "ventas" → calls show_sales; "busca" → calls find_mcp_tools, then the tool it found; after a
// tool result it answers. Every request's tool names are kept.
const requests = [];
const toolResults = [];
const model = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const j = JSON.parse(body);
    const msgs = j.messages;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const finish = () => {
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const call = (name, args) => {
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${Date.now()}`,
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
      finish();
    };
    const all = JSON.stringify(msgs);
    if (/Reply with the title only/.test(all)) {
      send({ choices: [{ delta: { content: 'Ventas' }, finish_reason: 'stop' }] });
      return finish();
    }
    const names = (j.tools ?? []).map((t) => t.function?.name ?? t.name);
    requests.push(names);
    const last = msgs.at(-1);
    if (last?.role === 'tool') {
      const content = String(last.content);
      toolResults.push(content);
      // After find_mcp_tools, the tool it loaded is called.
      if (content.includes('Loaded') && names.includes('mcp__ventas__show_sales'))
        return call('mcp__ventas__show_sales', { region: 'centro' });
      send({
        choices: [{ delta: { content: 'Ahí está la gráfica.' }, finish_reason: 'stop' }],
      });
      return finish();
    }
    const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content);
    if (/busca/i.test(text)) return call('find_mcp_tools', { query: 'ventas region chart' });
    if (/ventas/i.test(text)) return call('mcp__ventas__show_sales', { region: 'norte' });
    send({ choices: [{ delta: { content: 'Hola.' }, finish_reason: 'stop' }] });
    finish();
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => model.once('listening', r));
const base = `http://127.0.0.1:${model.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-mcpapps-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mcpapps-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'tienda' }));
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
        JSON.stringify({ mcpServers: { ventas: { command: node, args: [server] } } }, null, 2),
      ),
    [process.execPath, fixture],
  );

  // 1 ------------------------------------------------------------ Settings → MCP
  const openSettings = async () => {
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
    await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  };
  await openSettings();
  const row = win.locator('.mcp-server', { hasText: 'ventas' });
  await until(async () => (await row.innerText()).includes('conectado'), 'conectado');
  await row.getByRole('button', { name: 'Herramientas' }).click();
  const tools = row.locator('[data-testid="mcp-tools"]');
  await tools.waitFor();
  const toolRow = (name) => tools.locator(`[data-tool="${name}"]`);
  ok(
    (await tools.locator('.mcp-tool-row').count()) === 9,
    'la fila de «todas» y sus 8 herramientas',
  );
  ok(
    (await toolRow('show_sales').innerText()).includes('interfaz') &&
      (await toolRow('chart_data').innerText()).includes('solo la interfaz'),
    'show_sales tiene interfaz y chart_data es solo de la interfaz',
  );
  ok(
    (await toolRow('delete_all').locator('select').inputValue()) === 'ask',
    'por defecto cada herramienta pregunta',
  );
  ok(
    (await win
      .getByLabel('Buscar herramientas MCP en vez de darlas todas al agente')
      .inputValue()) === 'auto',
    'el ajuste «Buscar herramientas MCP» está en «Cuando son muchas»',
  );
  await toolRow('show_sales').locator('select').selectOption('allow');
  await toolRow('delete_all').locator('select').selectOption('block');
  await until(
    async () =>
      (await toolRow('delete_all').locator('select').inputValue()) === 'block' &&
      (await toolRow('show_sales').locator('select').inputValue()) === 'allow',
    'los permisos cambian',
  );
  ok(true, 'show_sales queda en «Permitir» y delete_all en «Bloquear»');
  await tools.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '1-ajustes-permisos.png') });
  await win.keyboard.press('Escape');

  // 2 ------------------------------------------------------------ the view in the chat
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  const idle = () =>
    until(
      async () => !(await win.locator('.chat-session:visible .chat-stop').count()),
      'el chat termina',
      20_000,
    ).catch(() => undefined);
  const say = async (text) => {
    await idle();
    await box.click();
    await box.fill(text);
    await box.press('Enter');
  };
  await say('muestra las ventas');
  const appBox = win.locator('.chat-session:visible [data-testid="mcp-app"]').first();
  await appBox.waitFor({ timeout: 20_000 });
  ok(
    !(await win.locator('.chat-session:visible .tool-card.approval').count()),
    'con «Permitir» no sale la tarjeta de aprobación',
  );
  const frameEl = appBox.locator('iframe.mcp-app-frame');
  ok((await frameEl.getAttribute('sandbox')) === 'allow-scripts', 'el iframe solo deja scripts');
  ok(
    (await frameEl.getAttribute('src'))?.startsWith('zmcp://app/'),
    'la interfaz se sirve desde zmcp://app/<token>',
  );
  ok(
    (await appBox.locator('.mcp-app-head').innerText()).includes('sin red'),
    `la cabecera dice que no tiene red: «${await appBox.locator('.mcp-app-head').innerText()}»`,
  );
  const frame = win.frameLocator('.chat-session:visible iframe.mcp-app-frame').first();
  await frame.locator('.bar').first().waitFor({ timeout: 15_000 });
  ok(
    (await frame.locator('#title').innerText()) === 'Ventas de norte' &&
      (await frame.locator('.bar').count()) === 3,
    'la interfaz recibe los argumentos (norte) y el resultado (3 barras)',
  );
  const body = frame.locator('body');
  ok(
    (await body.getAttribute('data-host')) === 'zinarix-studio' &&
      (await body.getAttribute('data-protocol')) === '2026-01-26',
    'ui/initialize contesta con el anfitrión y la versión 2026-01-26',
  );
  await until(async () => (await body.getAttribute('data-net')) !== null, 'la prueba de red');
  ok((await body.getAttribute('data-net')) === 'blocked', 'la interfaz no puede usar la red (CSP)');
  const h = await frameEl.evaluate((el) => el.getBoundingClientRect().height);
  ok(h > 100 && h < 400, `el iframe toma la altura que pide la interfaz (${Math.round(h)} px)`);
  await appBox.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '2-interfaz.png') });

  // 3 ------------------------------------------------------------ the view calls a tool (ask)
  // A dialog that is closing stays a moment without its role: only the open one counts.
  const confirm = win.locator('.confirm-dialog[role="alertdialog"]');
  await frame.locator('#more').click();
  await confirm.waitFor({ timeout: 10_000 });
  ok(
    (await confirm.innerText()).includes('quiere usar su herramienta «chart_data»'),
    'chart_data («Preguntar») pide permiso antes',
  );
  await win.screenshot({ path: join(shots, '3-permiso-interfaz.png') });
  await confirm.getByRole('button', { name: 'Permitir' }).click();
  await until(async () => (await frame.locator('#log').innerText()) === 'más datos: 5', 'datos');
  ok((await frame.locator('.bar').count()) === 5, 'la interfaz recibe la respuesta (5 barras)');
  await sleep(300);
  const inner = await frame.locator('#app').evaluate((el) => el.getBoundingClientRect().height);
  const outer = await frameEl.evaluate((el) => el.getBoundingClientRect().height);
  ok(
    Math.abs(outer - (inner + 24)) <= 2,
    `el iframe crece con la interfaz (${Math.round(outer)} px para ${Math.round(inner)} px de contenido)`,
  );

  // 4 ------------------------------------------------------------ blocked
  await frame.locator('#del').click();
  await until(async () => (await frame.locator('#log').innerText()).startsWith('error'), 'error');
  ok(
    (await frame.locator('#log').innerText()) ===
      'error: Bloqueaste la herramienta "delete_all" de "ventas".',
    `delete_all («Bloquear») se rechaza: «${await frame.locator('#log').innerText()}»`,
  );
  ok(!(await confirm.count()), 'sin preguntar');

  // 5 ------------------------------------------------------------ message and link
  await frame.locator('#msg').click();
  await until(
    async () => (await box.inputValue()).includes('Explícame la barra más alta'),
    'el mensaje en la caja',
  );
  ok(true, 'ui/message deja el texto en la caja de mensaje (no se envía solo)');
  await box.fill('');
  await frame.locator('#link').click();
  await confirm.waitFor({ timeout: 10_000 });
  ok(
    (await confirm.innerText()).includes('https://example.com/docs'),
    'ui/open-link pregunta antes de abrir',
  );
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await until(async () => (await frame.locator('#log').innerText()).startsWith('enlace'), 'link');
  ok(
    (await frame.locator('#log').innerText()).includes('did not open'),
    'al cancelar, la interfaz recibe el rechazo',
  );
  await win.screenshot({ path: join(shots, '4-despues.png') });

  // 6 ------------------------------------------------------------ deferred loading
  await idle();
  await win.evaluate(() => window.omni.app.setPrefs({ mcpToolSearch: 'on' }));
  const before = requests.length;
  await say('busca la herramienta de ventas');
  await until(async () => requests.length >= before + 3, 'tres pasos del agente');
  const first = requests[before];
  const mcpOf = (names) => names.filter((n) => n.startsWith('mcp__'));
  // show_sales was already used in this chat: it stays loaded; the other 6 are not listed.
  ok(
    first.includes('find_mcp_tools') &&
      JSON.stringify(mcpOf(first)) === '["mcp__ventas__show_sales"]',
    `el primer paso tiene find_mcp_tools y solo la herramienta MCP ya usada en el chat (${mcpOf(first).join(', ')})`,
  );
  ok(
    mcpOf(requests[before + 1]).length > 1 &&
      mcpOf(requests[before + 1]).includes('mcp__ventas__old_sales'),
    `después de buscar, el modelo recibe las que encontró (${mcpOf(requests[before + 1]).length})`,
  );
  ok(
    !requests[before + 1].includes('mcp__ventas__delete_all'),
    'la herramienta bloqueada no aparece ni buscándola',
  );
  await win.locator('.chat-session:visible [data-testid="mcp-app"]').nth(1).waitFor({
    timeout: 20_000,
  });
  ok(true, 'la herramienta cargada corre y su interfaz se dibuja');
  await idle();
  await win
    .locator('.chat-session:visible .tool-card', { hasText: 'find_mcp_tools' })
    .scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '5-buscar-herramientas.png') });
  ok(!errors.length, `sin errores de página${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : String(e)}`);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await Promise.race([app.close().catch(() => undefined), sleep(10_000)]);
  try {
    app.process().kill();
  } catch {
    /* already gone */
  }
  model.close();
  model.closeAllConnections();
  if (existsSync(home)) rmSync(home, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo OK');
process.exit(failed ? 1 : 0);
