// Smoke of 4.1c in the real app: MCP elicitation (a form) and sampling (an AI answer with
// permission and budget), with the stdio test server test/fixtures/mcp-ask-server.mjs and a
// mock model that is both the agent (it calls the server's tools) and the model that answers
// the server's sampling.
// Checks:
// 1. Settings → MCP: the server is connected with its 5 tools.
// 2. The agent calls ask_user → the form opens with its 8 fields (titled choices, default,
//    the warning on "API key"); Enviar with nothing filled shows the errors and stays open.
// 3. Filled in → the server gets accept + the values (age as a number) and the agent sees it.
// 4. Rechazar → decline; Esc → cancel.
// 5. The agent calls ask_ai → the sampling dialog shows what the server asks, the model and
//    the budget; «Permitir una vez» → the model gets the server's system prompt and the server
//    gets the answer (cut at its stop sequence).
// 6. «Permitir siempre» → the next sampling does not ask; Settings → MCP says so and
//    «Preguntar de nuevo» takes it back.
// 7. No page errors. Screenshots in %TEMP%\zs-mcp-ask-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/mcp-ask-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-mcp-ask-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const fixture = resolve('test/fixtures/mcp-ask-server.mjs');

// ---------------------------------------------------------------- mock model
// A user message with "pedido" → calls ask_user; with "resumen" → calls ask_ai; after the tool
// result it answers with it. A request with the server's system prompt is the sampling.
const toolResults = [];
// MCP results reach the model wrapped as untrusted data: the JSON inside it
const res = (i) => JSON.parse(toolResults[i].match(/\{[\s\S]*\}/)[0]);
const samplings = [];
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
    const all = JSON.stringify(msgs);
    if (msgs[0]?.role === 'system' && msgs[0].content === 'Eres breve.') {
      samplings.push(msgs);
      send({ choices: [{ delta: { content: 'El cielo es azul. FIN y esto sobra' } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      return finish();
    }
    if (/Reply with the title only/.test(all)) {
      send({ choices: [{ delta: { content: 'Pedido' }, finish_reason: 'stop' }] });
      return finish();
    }
    const last = msgs.at(-1);
    if (last?.role === 'tool') {
      toolResults.push(String(last.content));
      send({
        choices: [
          { delta: { content: `El servidor contestó: ${last.content}` }, finish_reason: 'stop' },
        ],
      });
      return finish();
    }
    const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content);
    const tool = /pedido/i.test(text) ? 'ask_user' : /resumen/i.test(text) ? 'ask_ai' : null;
    if (!tool) {
      send({ choices: [{ delta: { content: 'Hola.' }, finish_reason: 'stop' }] });
      return finish();
    }
    send({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: `call_${Date.now()}`,
                function: { name: `mcp__pedidos__${tool}`, arguments: '{}' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    });
    finish();
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => model.once('listening', r));
const base = `http://127.0.0.1:${model.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-mcpask-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mcpask-ws-')), 'tienda');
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
  // the mock answers the sampling (a real Ollama on this PC is not used)
  await win.evaluate(() => window.omni.app.setPrefs({ mcpSamplingModel: 'mock/buzon' }));
  await win.evaluate(
    ([node, server]) =>
      window.omni.mcp.saveConfig(
        JSON.stringify({ mcpServers: { pedidos: { command: node, args: [server] } } }, null, 2),
      ),
    [process.execPath, fixture],
  );

  // 1 ------------------------------------------------------------ Settings → MCP
  const openSettings = () =>
    app.evaluate(({ Menu, BrowserWindow }) => {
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
  await openSettings();
  await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  const row = win.locator('.mcp-server', { hasText: 'pedidos' });
  await until(async () => (await row.innerText()).includes('conectado'), 'conectado');
  ok(
    (await row.innerText()).includes('conectado · 5 herramientas'),
    'Ajustes → MCP: el servidor está conectado con sus 5 herramientas',
  );
  await win.keyboard.press('Escape');

  // 2 ------------------------------------------------------------ the form
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  const approve = async () => {
    const b = win.locator('.chat-session:visible .tool-actions .approval-approve').last();
    await b.waitFor({ timeout: 20_000 });
    await b.click();
  };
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
  const dialog = win.locator('.mcpask');
  await say('haz un pedido');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  const title = await dialog.locator('h2').innerText();
  ok(title === 'pedidos te pide datos', `el formulario se abre: «${title}»`);
  ok(
    (await dialog.innerText()).includes('Datos para el pedido'),
    'muestra el mensaje del servidor',
  );
  const labels = await dialog.locator('label, legend').allInnerTexts();
  ok(
    [
      'Nombre',
      'Correo',
      'Edad',
      'Color',
      'Tamaño',
      'Ingredientes',
      'Recibir noticias',
      'API key',
    ].every((l) => labels.some((x) => x.startsWith(l))),
    `los 8 campos están (${labels.map((l) => l.replace(/\s+/g, ' ')).join(' | ')})`,
  );
  const color = dialog.getByLabel('Color', { exact: false });
  ok(
    (await color.inputValue()) === 'g' &&
      (await color.locator('option').allInnerTexts()).join(',') === 'Rojo,Verde',
    'las opciones con título se ven con su nombre y el valor por defecto (Verde)',
  );
  ok(
    (await dialog.locator('.mcpask-sensitive').innerText()).includes('contraseña o una clave'),
    'el campo «API key» avisa que parece una clave',
  );
  ok(
    (await dialog.getByLabel('API key', { exact: false }).getAttribute('type')) === 'password',
    '«API key» se escribe oculta',
  );
  await win.screenshot({ path: join(shots, '1-formulario.png') });
  await win.locator('[data-testid="mcpask-send"]').click();
  await sleep(300);
  const errs = await dialog.locator('[role="alert"], .ui-field-error').allInnerTexts();
  ok(
    (await dialog.isVisible()) &&
      errs.filter((e) => e.includes('Falta este dato')).length === 3 &&
      !errs.some((e) => e.includes('al menos')),
    `Enviar sin llenar marca lo que falta y no se cierra (${errs.length} avisos)`,
  );
  await win.screenshot({ path: join(shots, '2-errores.png') });

  // 3 ------------------------------------------------------------ accept
  await dialog.getByLabel('Nombre', { exact: false }).fill('Ana');
  await dialog.getByLabel('Correo', { exact: false }).fill('ana@x.mx');
  await dialog.getByLabel('Edad', { exact: false }).fill('30');
  await dialog.getByLabel('Tamaño', { exact: false }).selectOption('m');
  await dialog.getByLabel('queso').check();
  await win.screenshot({ path: join(shots, '3-lleno.png') });
  await win.locator('[data-testid="mcpask-send"]').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  await until(async () => toolResults.length >= 1, 'resultado de ask_user');
  const r1 = res(0);
  ok(
    r1.action === 'accept' &&
      r1.content.name === 'Ana' &&
      r1.content.age === 30 &&
      r1.content.color === 'g' &&
      r1.content.size === 'm' &&
      JSON.stringify(r1.content.toppings) === '["queso"]' &&
      r1.content.news === true,
    `el servidor recibe los datos (${toolResults[0]})`,
  );
  const answer = win.locator('.chat-session:visible .turn.assistant', {
    hasText: 'El servidor contestó',
  });
  await answer.first().waitFor({ timeout: 15_000 });
  ok(true, 'el agente sigue con la respuesta del formulario');

  // 4 ------------------------------------------------------------ decline and cancel
  await say('otro pedido');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Rechazar' }).click();
  await until(async () => toolResults.length >= 2, 'resultado tras Rechazar');
  ok(res(1).action === 'decline', 'Rechazar → el servidor recibe «decline»');
  await say('un pedido más');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  await win.keyboard.press('Escape');
  await until(async () => toolResults.length >= 3, 'resultado tras Esc');
  ok(res(2).action === 'cancel', 'Esc → el servidor recibe «cancel»');

  // 5 ------------------------------------------------------------ sampling, once
  await say('pide un resumen');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  const st = await dialog.locator('h2').innerText();
  ok(st === 'pedidos pide una respuesta de IA', `el permiso de sampling se abre: «${st}»`);
  const body = await dialog.innerText();
  ok(
    body.includes('Resume: el cielo es azul.') && body.includes('¿Qué necesitas?'),
    'muestra lo que el servidor quiere preguntar',
  );
  const pick = dialog.getByLabel('Modelo');
  ok((await pick.inputValue()) === 'mock/buzon', `el modelo elegido: ${await pick.inputValue()}`);
  ok(
    (await dialog.locator('[data-testid="mcpask-budget"]').innerText()).includes(
      'Hasta 2000 tokens',
    ),
    `los tokens se limitan (el servidor pidió 50 000): ${await dialog.locator('[data-testid="mcpask-budget"]').innerText()}`,
  );
  await dialog.locator('details summary').click();
  await win.screenshot({ path: join(shots, '4-sampling.png') });
  await win.locator('[data-testid="mcpask-once"]').click();
  await until(async () => toolResults.length >= 4, 'resultado del sampling');
  const s1 = res(3);
  ok(
    samplings.length === 1 && samplings[0].length === 4,
    'el modelo recibe las instrucciones del servidor y sus 3 mensajes',
  );
  ok(
    s1.content?.text === 'El cielo es azul. ' &&
      s1.stopReason === 'stopSequence' &&
      s1.model === 'mock/buzon',
    `el servidor recibe la respuesta cortada en su «FIN» (${toolResults[3]})`,
  );

  // 6 ------------------------------------------------------------ always, then ask again
  await say('otro resumen');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Permitir siempre para pedidos' }).click();
  await until(async () => toolResults.length >= 5, 'sampling permitido siempre');
  await say('un resumen más');
  await approve();
  await until(async () => toolResults.length >= 6, 'sampling sin preguntar');
  ok(
    samplings.length === 3 && !(await dialog.count()),
    'con «Permitir siempre» el siguiente sampling no pregunta',
  );
  await idle();
  await openSettings();
  await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  const samp = win
    .locator('.mcp-server', { hasText: 'pedidos' })
    .locator('[data-testid="mcp-sampling"]');
  await samp.waitFor({ timeout: 10_000 });
  ok(
    (await samp.innerText()).includes('Respuestas de IA sin preguntar'),
    `Ajustes → MCP lo dice (${(await samp.innerText()).replace(/\s+/g, ' ')})`,
  );
  await win.screenshot({ path: join(shots, '5-ajustes-siempre.png') });
  await samp.getByRole('button', { name: 'Preguntar de nuevo' }).click();
  await until(async () => !(await samp.count()), '«Preguntar de nuevo» lo quita');
  ok(true, '«Preguntar de nuevo» quita el permiso');
  await win.keyboard.press('Escape');
  await say('último resumen');
  await approve();
  await dialog.waitFor({ timeout: 20_000 });
  ok(true, 'después vuelve a preguntar');
  await dialog.getByRole('button', { name: 'Rechazar' }).click();
  await until(async () => toolResults.length >= 7, 'sampling rechazado');
  ok(
    toolResults[6].includes('User rejected sampling request') && samplings.length === 3,
    'Rechazar → el servidor recibe el error y el modelo no se llama',
  );
  ok(!errors.length, `sin errores de página${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : String(e)}`);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  // a chat still working may hold the window: give it 10 s, then end the process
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
