// Fase 1.6a: end-to-end check of the rule risk classifier in auto mode ("Auto-aprobar"),
// in the real app, against a scripted OpenAI-compatible mock model (no API key). Each
// request of the user names the tool call the model makes:
//  1. «corre las pruebas» → run_command `npm test`: runs on its own (no card);
//  2. «crea nota» → write_file notas/nueva.md: written on its own;
//  3. «borra build» → run_command `rm -rf build`: card with the high-risk warning, no
//     "Siempre"; the smoke rejects it and build/ stays;
//  4. «descarga» → run_command `curl https://example.com/x`: same, network warning;
//  5. «muestra el token» → `echo $GITHUB_TOKEN`: same, secret-variable warning;
//  6. «corre el script» → `node tarea.js` (unknown): card WITH "Siempre este comando".
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/risk-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-risk-shots-'));
mkdirSync(shots, { recursive: true });

/** What each request makes the model call. */
const PLAN = {
  'corre las pruebas': ['run_command', { command: 'npm test' }],
  'crea nota': ['write_file', { path: 'notas/nueva.md', content: '# Nota\n' }],
  'borra build': ['run_command', { command: 'rm -rf build' }],
  descarga: ['run_command', { command: 'curl https://example.com/x' }],
  'muestra el token': ['run_command', { command: 'echo $GITHUB_TOKEN' }],
  'corre el script': ['run_command', { command: 'node tarea.js' }],
};
/** What came back to the model for each tool call (the tool result text). */
const results = {};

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

const home = mkdtempSync(join(tmpdir(), 'zs-risk-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-risk-ws-')), 'proyecto');
mkdirSync(join(proj, 'build'), { recursive: true });
writeFileSync(join(proj, 'build', 'app.js'), 'compilado\n');
writeFileSync(
  join(proj, 'package.json'),
  JSON.stringify({ name: 'p', private: true, scripts: { test: 'echo pruebas-ok' } }),
);
writeFileSync(join(proj, 'tarea.js'), 'console.log("tarea")\n');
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

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    GITHUB_TOKEN: 'zx-secret-123',
  },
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

  // 1. npm test runs on its own.
  await send('corre las pruebas');
  await until(answered('corre las pruebas'), 'npm test', 60_000);
  ok((await cards().count()) === 0, '`npm test` corre sin preguntar');
  ok(/pruebas-ok/.test(results['corre las pruebas'] ?? ''), 'y su salida llega al modelo');

  // 2. A project file is written on its own.
  await send('crea nota');
  await until(answered('crea nota'), 'write_file', 30_000);
  ok((await cards().count()) === 0, 'escribir notas/nueva.md no pregunta');
  ok(existsSync(join(proj, 'notas', 'nueva.md')), 'y el archivo existe');

  // 3–5. High risk: a card with the warning and no "Siempre"; the smoke rejects it.
  const risky = async (prompt, warning, shot) => {
    await send(prompt);
    await until(async () => (await cards().count()) > 0, `tarjeta de «${prompt}»`, 30_000);
    const card = cards().last();
    const warn = card.locator('.tool-warning.high');
    await warn.waitFor({ timeout: 5000 }).catch(() => undefined);
    const wtext = (await warn.count()) ? await warn.innerText() : '';
    ok(warning.test(wtext), `«${prompt}»: aviso de riesgo alto (${wtext || 'sin aviso'})`);
    ok(
      (await card.locator('.approval-always').count()) === 0,
      `«${prompt}»: sin «Siempre este comando»`,
    );
    await card.scrollIntoViewIfNeeded();
    await win.screenshot({ path: join(shots, shot) });
    await card.getByRole('button', { name: 'Rechazar' }).click();
    await until(answered(prompt), `respuesta a «${prompt}»`, 30_000);
    ok(/denied/i.test(results[prompt] ?? ''), `«${prompt}»: rechazado, no corrió`);
  };
  await risky('borra build', /Riesgo alto.*borra carpetas enteras: rm -rf build/, 'risk-rm.png');
  ok(existsSync(join(proj, 'build', 'app.js')), 'build/ sigue ahí');
  await risky('descarga', /Riesgo alto.*red.*example\.com/, 'risk-curl.png');
  await risky('muestra el token', /Riesgo alto.*variable secreta/, 'risk-token.png');
  ok(
    !Object.values(results).some((r) => r.includes('zx-secret-123')),
    'el token nunca llegó al modelo',
  );

  // 6. Unknown command: it asks, as before, and "Siempre este comando" is still there.
  await send('corre el script');
  await until(
    async () => (await cards().count()) > 0 && (await cards().last().isVisible()),
    'tarjeta de node tarea.js',
    30_000,
  );
  const card = cards().last();
  ok(
    (await card.locator('.tool-warning.high').count()) === 0,
    '`node tarea.js`: sin aviso de riesgo alto',
  );
  ok(
    (await card.locator('.approval-always').count()) === 1,
    '`node tarea.js`: pregunta y ofrece «Siempre este comando»',
  );
  await win.screenshot({ path: join(shots, 'risk-unknown.png') });
  await card.getByRole('button', { name: 'Aprobar', exact: true }).click();
  await until(answered('corre el script'), 'node tarea.js', 30_000);
  ok(/tarea/.test(results['corre el script'] ?? ''), 'aprobado, corrió');
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(shots, 'risk-failed.png') }).catch(() => undefined);
  console.log('  resultados:', JSON.stringify(results).slice(0, 800));
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
void readFileSync;
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
