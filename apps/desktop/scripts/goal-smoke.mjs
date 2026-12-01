// Fase 1.7a: end-to-end check of "/meta <condición>" in the real app, against a scripted
// OpenAI-compatible mock model (no API key) and a real check (`node check.mjs`, which fails
// while suma() does not add):
//  1. the "/" menu offers /meta;
//  2. "/meta" with no command → a notice that says how to write it (nothing is sent);
//  3. "/meta --vueltas 3 que pase `node check.mjs`" → check before starting (fails), the
//     model writes a - b (round 1 fails, its output goes back), then a + b (round 2 passes):
//     "Meta cumplida en la vuelta 2 de 3";
//  4. the same goal again → it already holds: ends without calling the model;
//  5. "/meta `rm -rf dist`" → refused before running anything.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/goal-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-goal-shots-'));
mkdirSync(shots, { recursive: true });

const STILL = 'export const suma = (a, b) => a - b;\n';
const FIXED = 'export const suma = (a, b) => a + b;\n';
/** Requests of the agent (with tools), and what the model read in each. */
const seen = [];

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
    if (!j.tools?.length) return say('Prueba de meta'); // titles and side requests
    const msgs = j.messages;
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = text(msgs[lastUser] ?? {});
    seen.push(userText);
    const toolsAfter = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
    const call = (name, args) => {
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
      end('tool_calls');
    };
    // Read the file, then write it (the app refuses a write of a file not read first).
    const work = (content, done) =>
      toolsAfter === 0
        ? call('read_file', { path: 'suma.mjs' })
        : toolsAfter === 1
          ? call('write_file', { path: 'suma.mjs', content })
          : say(done);
    // Round 1: a wrong fix; after the goal check sends it back, the right one.
    if (userText.includes('<goal-check')) return work(FIXED, 'Ahora sí suma.');
    if (userText.includes('Goal mode (/meta)')) return work(STILL, 'Listo.');
    say('No sé qué hacer.');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-goal-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-goal-ws-')), 'proyecto');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'suma.mjs'), 'export const suma = (a, b) => 0;\n');
writeFileSync(
  join(proj, 'check.mjs'),
  [
    "import { suma } from './suma.mjs';",
    'const r = suma(2, 3);',
    'if (r !== 5) { console.error(`FALLA: suma(2, 3) dio ${r}, se esperaba 5`); process.exit(1); }',
    "console.log('ok');",
  ].join('\n'),
);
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

  // Auto mode: the model's write needs no approval (the checks never need one).
  await session.locator('.mode-pill').click();
  await win.getByRole('menuitemradio', { name: /Auto-aprobar/ }).click();
  await new Promise((r) => setTimeout(r, 500));

  // 1. The "/" menu offers /meta.
  await box.click();
  await box.fill('/me');
  const item = win.locator('.chat-suggest .chat-suggest-item', { hasText: '/meta' });
  await item
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => undefined);
  ok((await item.count()) > 0, 'el menú «/» ofrece /meta');
  ok(
    /hasta cumplir una meta/i.test((await item.count()) ? await item.first().innerText() : ''),
    'con su explicación',
  );
  await box.fill('');

  const send = async (prompt) => {
    await box.click();
    await box.fill(prompt);
    await box.press('Escape').catch(() => undefined);
    await box.click();
    await box.press('End');
    await box.press('Enter');
  };

  // 2. No command: a notice, nothing sent.
  const before = seen.length;
  await send('/meta que todo funcione bien');
  await until(
    async () => (await win.getByText(/No encontré qué comandos comprueban la meta/).count()) > 0,
    'aviso de /meta sin comandos',
    10_000,
  );
  ok(true, '/meta sin comandos avisa cómo escribirla');
  ok(seen.length === before, 'y no manda nada al modelo');

  // 3. Work → check → fix, two rounds.
  await send('/meta --vueltas 3 que pase `node check.mjs`');
  await until(
    async () => (await session.getByText(/Meta cumplida en la vuelta 2 de 3/).count()) > 0,
    'meta cumplida',
    90_000,
  );
  ok(true, '«Meta cumplida en la vuelta 2 de 3»');
  ok(readFileSync(join(proj, 'suma.mjs'), 'utf8') === FIXED, 'suma.mjs quedó arreglado');
  ok(
    seen.some((t) => t.includes('Before you start') && t.includes('dio 0')),
    'el modelo recibió la salida de la comprobación inicial',
  );
  ok(
    seen.some((t) => t.includes('<goal-check round="1" of="3">') && t.includes('dio -1')),
    'y la de la vuelta 1, que falló',
  );
  const steps = session.locator('.tool-card', { hasText: 'goal_check' });
  ok((await steps.count()) === 3, `3 pasos goal_check en el chat (${await steps.count()})`);
  const stepText = await session.locator('.tool-card').allInnerTexts();
  ok(
    stepText.some((t) => /antes de empezar: 1 de 1 falla/.test(t)) &&
      stepText.some((t) => /vuelta 1: 1 de 1 falla/.test(t)) &&
      stepText.some((t) => /vuelta 2: todo pasa/.test(t)),
    'los pasos dicen antes de empezar / vuelta 1 falla / vuelta 2 pasa',
  );
  ok(
    (await session.getByText('/meta --vueltas 3 que pase', { exact: false }).count()) > 0,
    'el mensaje del usuario se ve como lo escribió',
  );
  await steps.last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'goal-met.png') });

  // 4. Already met: no model call.
  const n4 = seen.length;
  await send('/meta `node check.mjs`');
  await until(
    async () => (await session.getByText(/La meta ya se cumplía antes de empezar/).count()) > 0,
    'meta ya cumplida',
    60_000,
  );
  ok(seen.length === n4, 'una meta que ya se cumple no llama al modelo');

  // 5. A high-risk check is refused.
  await send('/meta `rm -rf dist`');
  await until(
    async () => (await session.getByText(/No lancé la meta/).count()) > 0,
    'meta rechazada',
    30_000,
  );
  ok(seen.length === n4, 'una meta con `rm -rf` se rechaza sin llamar al modelo');
  ok(existsSync(join(proj, 'check.mjs')), 'y no se borró nada');
  await win.screenshot({ path: join(shots, 'goal-refused.png') });
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(shots, 'goal-failed.png') }).catch(() => undefined);
  console.log('  vistos:', JSON.stringify(seen).slice(0, 1500));
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
