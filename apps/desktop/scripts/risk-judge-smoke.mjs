// Fase 1.6b: end-to-end check of "Clasificar comandos con un modelo local" in auto mode,
// in the real app, against a scripted OpenAI-compatible mock server that counts as local
// (category "local") and serves the agent model and a small judge model "juez:1.5b":
//  1. Settings > Inteligencia artificial: the setting is off by default; the smoke turns it on;
//  2. «corre el script» → `node tarea.js` (the rules say review): the judge says SAFE, it runs
//     without a card and the chat shows a risk_check step "seguro";
//  3. «corre el raro» → `node raro.js`: the judge says ASK, the card asks; rejected;
//  4. «borra build» → `rm -rf build`: high risk, the judge is never asked; rejected;
//  5. setting off → «corre otro» → `node otro.js`: card, no judge.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/risk-judge-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-riskjudge-shots-'));
mkdirSync(shots, { recursive: true });

/** What each request makes the model call. */
const PLAN = {
  'corre el script': ['run_command', { command: 'node tarea.js' }],
  'corre el raro': ['run_command', { command: 'node raro.js' }],
  'borra build': ['run_command', { command: 'rm -rf build' }],
  'corre otro': ['run_command', { command: 'node otro.js' }],
};
/** What came back to the model for each tool call (the tool result text). */
const results = {};
/** The requests the local judge got (its model and the command it read). */
const judged = [];

const text = (m) =>
  typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join('')
      : '';

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente' }, { id: 'juez:1.5b' }] }));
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
    // The local judge (Fase 1.6b): SAFE for tarea.js, ASK for anything else.
    if (!j.tools?.length && text(j.messages[0] ?? {}).includes('You check shell commands')) {
      const cmd = text(j.messages[1] ?? {});
      judged.push({ model: j.model, cmd });
      return say(
        cmd.includes('tarea.js')
          ? 'SAFE - solo corre un script del proyecto'
          : 'ASK - no sé qué hace este script',
      );
    }
    if (!j.tools?.length) return say('Prueba de riesgo'); // titles and side requests
    const msgs = j.messages;
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = text(msgs[lastUser] ?? {});
    const key = Object.keys(PLAN).find((k) => userText.includes(k));
    const tools = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool');
    if (!key) return say('No sé qué hacer.');
    if (tools.length === 0) {
      const [name, args] = PLAN[key];
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `c_${Date.now()}`,
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    results[key] = text(tools[0]);
    say(`Hecho: ${key}.`);
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-riskjudge-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-riskjudge-ws-')), 'proyecto');
mkdirSync(join(proj, 'build'), { recursive: true });
writeFileSync(join(proj, 'build', 'app.js'), 'compilado\n');
writeFileSync(join(proj, 'tarea.js'), 'console.log("tarea")\n');
writeFileSync(join(proj, 'raro.js'), 'console.log("raro")\n');
writeFileSync(join(proj, 'otro.js'), 'console.log("otro")\n');
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/agente',
    // The real Ollama of this PC (if any) points at a dead port: only the mock judges.
    providers: { mock: {}, ollama: { baseUrl: 'http://127.0.0.1:9/v1' } },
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
const until = async (pred, what, ms = 30_000) => {
  const end = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1500, height: 1000 }),
  );
  await win.evaluate(() =>
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
    }, 300),
  );
  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 1200));
  const prefs = () => win.evaluate(async () => (await window.omni.app.prefs()) ?? {});
  ok((await prefs()).riskJudge === false, 'el ajuste viene apagado');

  // 1. Settings > Inteligencia artificial: turn it on.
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
  await win.locator('.settings-nav-item', { hasText: 'Inteligencia artificial' }).click();
  const row = win.locator('.settings-toggle', {
    hasText: 'Clasificar comandos con un modelo local',
  });
  await row.waitFor({ timeout: 10_000 });
  ok(
    (await row.getByRole('switch').getAttribute('aria-checked')) === 'false',
    'Ajustes: «Clasificar comandos con un modelo local» apagado',
  );
  const field = win.getByLabel('Modelo local', { exact: true });
  ok((await field.count()) === 0, 'sin campo de modelo mientras está apagado');
  await row.getByRole('switch').click();
  await until(async () => (await prefs()).riskJudge === true, 'el ajuste se guarda', 10_000);
  await field.waitFor({ timeout: 5000 });
  ok(
    (await field.getAttribute('placeholder')) === 'Elegir solo',
    'encendido: aparece el campo de modelo («Elegir solo»)',
  );
  await row.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'riskjudge-settings.png') });
  await win.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 2000));

  // Auto mode ("Auto-aprobar").
  await session.locator('.mode-pill').click();
  await win.getByRole('menuitemradio', { name: /Auto-aprobar/ }).click();
  await new Promise((r) => setTimeout(r, 500));
  ok(
    /Auto-aprobar/.test(await session.locator('.mode-pill').innerText()),
    'el chat está en Auto-aprobar',
  );

  const cards = () => session.locator('.tool-card.approval');
  const send = async (prompt) => {
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
  };
  const answered = (key) => async () => (await session.locator(`text=Hecho: ${key}.`).count()) > 0;
  const waitCard = (what) =>
    until(
      async () => (await cards().count()) > 0 && (await cards().last().isVisible()),
      what,
      30_000,
    );
  const lastStep = () => session.locator('.tool-card', { hasText: 'risk_check' }).last();

  // 2. The judge says SAFE: it runs without asking.
  await send('corre el script');
  await until(answered('corre el script'), 'node tarea.js', 60_000);
  ok(
    (await cards().count()) === 0,
    '`node tarea.js`: el modelo local dijo SAFE y corrió sin preguntar',
  );
  ok(/tarea/.test(results['corre el script'] ?? ''), 'y su salida llegó al agente');
  ok(
    judged.length === 1 && judged[0].model === 'juez:1.5b',
    `lo juzgó el modelo local más pequeño (${judged[0]?.model})`,
  );
  ok(/node tarea\.js/.test(judged[0]?.cmd ?? ''), 'el juez leyó el comando');
  ok((await lastStep().count()) === 1, 'el chat muestra el paso risk_check');
  ok(/seguro/.test(await lastStep().locator('.tool-summary').innerText()), 'resume «seguro»');
  await lastStep().locator('.tool-head').click();
  await lastStep().locator('.tool-output').waitFor({ timeout: 5000 });
  ok(
    /solo corre un script del proyecto/.test(await lastStep().locator('.tool-output').innerText()),
    'al abrirlo dice por qué',
  );
  await lastStep().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'riskjudge-safe.png') });

  // 3. The judge says ASK: the card asks.
  await send('corre el raro');
  await waitCard('tarjeta de node raro.js');
  ok(judged.length === 2, '`node raro.js`: el juez lo leyó');
  ok(/pregunta/.test(await lastStep().locator('.tool-summary').innerText()), 'resume «pregunta»');
  ok(
    (await cards().last().locator('.approval-always').count()) === 1,
    'y la tarjeta pide permiso (con «Siempre»)',
  );
  await win.screenshot({ path: join(shots, 'riskjudge-ask.png') });
  await cards().last().getByRole('button', { name: 'Rechazar' }).click();
  await until(answered('corre el raro'), 'respuesta a node raro.js', 30_000);
  ok(/denied/i.test(results['corre el raro'] ?? ''), 'rechazado, no corrió');

  // 4. High risk: never reaches the judge.
  await send('borra build');
  await waitCard('tarjeta de rm -rf build');
  ok(judged.length === 2, '`rm -rf build`: el juez no lo ve');
  ok(
    (await cards().last().locator('.tool-warning.high').count()) === 1,
    'y la tarjeta lleva el aviso de riesgo alto',
  );
  await cards().last().getByRole('button', { name: 'Rechazar' }).click();
  await until(answered('borra build'), 'respuesta a rm', 30_000);
  ok(existsSync(join(proj, 'build', 'app.js')), 'build/ sigue ahí');

  // 5. Setting off again: it asks, no judge.
  await win.evaluate(async () => window.omni.app.setPrefs({ riskJudge: false }));
  await send('corre otro');
  await waitCard('tarjeta de node otro.js');
  ok(judged.length === 2, 'con el ajuste apagado el juez no se llama');
  await cards().last().getByRole('button', { name: 'Rechazar' }).click();
  await until(answered('corre otro'), 'respuesta a node otro.js', 30_000);
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win)
    await win.screenshot({ path: join(shots, 'riskjudge-failed.png') }).catch(() => undefined);
  console.log('  resultados:', JSON.stringify(results).slice(0, 800));
  console.log('  juez:', JSON.stringify(judged).slice(0, 400));
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
