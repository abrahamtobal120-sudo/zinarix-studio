// Fase 1.4: end-to-end check of the critic ("Revisar antes de terminar") in the real app,
// against a scripted OpenAI-compatible mock provider with two models (no API key):
//  - mock/agente: writes suma.js with a bug, says "Listo"; when it gets a <critic-review>,
//    fixes the file and answers point by point;
//  - mock/revisor: the reviewer; answers with one JSON issue.
//  1. agent mode with the setting off: no review;
//  2. Settings > Inteligencia artificial: turn on "Revisar antes de terminar" and pick the
//     reviewer model;
//  3. agent mode again: the reviewer gets the request, the plan and the diff, the chat shows
//     the "critic_review" step, and the agent fixes the file;
//  4. full access with the setting off: it still reviews.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/critic-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-critic-shots-'));
mkdirSync(shots, { recursive: true });

const BUG = 'export const suma = (a, b) => a - b;\n';
const FIXED = 'export const suma = (a, b) => a + b;\n';
/** What the reviewer was asked (its user message), one per review. */
const reviews = [];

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
      return res.end(JSON.stringify({ data: [{ id: 'agente' }, { id: 'revisor' }] }));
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
    const call = (name, args, id) => {
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id,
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
    if (j.model === 'revisor') {
      reviews.push(text(j.messages.at(-1)));
      return say(
        '```json\n' +
          JSON.stringify({
            issues: [
              {
                severity: 'high',
                file: 'suma.js',
                problem: 'suma() resta en vez de sumar',
                fix: 'cambia - por +',
              },
            ],
          }) +
          '\n```',
      );
    }
    if (!j.tools?.length) return say('Arreglo de suma'); // titles and other side requests
    const msgs = j.messages;
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = text(msgs[lastUser] ?? {});
    const toolsAfter = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
    // The real app wants a file read before it is written: read, write, answer.
    const fix = userText.includes('<critic-review');
    if (toolsAfter === 0) return call('read_file', { path: 'suma.js' }, `read_${Date.now()}`);
    if (toolsAfter === 1)
      return call(
        'write_file',
        { path: 'suma.js', content: fix ? FIXED : BUG },
        `${fix ? 'fix' : 'bug'}_${Date.now()}`,
      );
    say(
      fix
        ? 'Corregido. 1. Cambié - por + en suma.js, como pidió el revisor.'
        : 'Listo: suma() ya suma.',
    );
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-critic-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-critic-ws-')), 'proyecto');
mkdirSync(proj);
const reset = () => writeFileSync(join(proj, 'suma.js'), 'export const suma = (a, b) => 0;\n');
reset();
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
const file = () => readFileSync(join(proj, 'suma.js'), 'utf8');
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
      // Agent mode asks before writing: the smoke approves every card.
      for (const b of document.querySelectorAll('.tool-card.approval button'))
        if (/^Aprobar$/.test(b.textContent?.trim() ?? '')) b.click();
    }, 300),
  );
  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 1200));
  const busy = () =>
    session
      .locator('.chat-input')
      .evaluate((el) => !!el.querySelector('.stop, [aria-label*="Detener"]'));
  const sendAndWait = async (prompt, done) => {
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(done, `respuesta a «${prompt}»`, 60_000);
    await new Promise((r) => setTimeout(r, 800));
  };
  const lastAnswer = () =>
    session.locator('.msg.assistant, .turn.assistant, [data-role="assistant"]').last().innerText();
  void busy;

  // 1. Agent mode, setting off: no review.
  await sendAndWait(
    'arregla suma() para que sume',
    async () => file() === BUG && (await win.locator('text=Listo: suma() ya suma.').count()) > 0,
  );
  ok(reviews.length === 0, 'modo agente con el ajuste apagado: nadie revisa');
  ok(
    (await session.locator('.tool-card', { hasText: 'critic_review' }).count()) === 0,
    'y no hay paso critic_review en el chat',
  );

  // 2. Settings > Inteligencia artificial.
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
  const row = win.locator('.settings-toggle', { hasText: 'Revisar antes de terminar' });
  await row.waitFor({ timeout: 10_000 });
  await row.getByRole('switch').click();
  const modelField = win.getByLabel('Modelo revisor');
  await modelField.fill('mock/revisor');
  await modelField.press('Enter');
  await until(
    async () =>
      (await win.evaluate(async () => {
        const p = (await window.omni.app.prefs()) ?? null;
        return p ? `${p.criticAgent}|${p.criticModel}` : '';
      })) === 'true|mock/revisor' ||
      (await row.getByRole('switch').getAttribute('aria-checked')) === 'true',
    'el ajuste se guarda',
    10_000,
  );
  await row.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'critic-settings.png') });
  ok(
    (await row.getByRole('switch').getAttribute('aria-checked')) === 'true',
    'Ajustes: «Revisar antes de terminar» encendido',
  );
  ok((await modelField.inputValue()) === 'mock/revisor', 'Ajustes: modelo revisor mock/revisor');
  await win.keyboard.press('Escape');

  // 3. Agent mode with the setting on: reviewed and fixed.
  reset();
  await sendAndWait(
    'arregla suma() para que sume, otra vez',
    async () => (await win.locator('text=Corregido. 1. Cambié').count()) > 0,
  );
  ok(reviews.length === 1, 'modo agente con el ajuste: el revisor recibió una revisión');
  const r = reviews[0] ?? '';
  ok(r.includes('<request>\narregla suma() para que sume, otra vez'), 'el revisor lee el pedido');
  ok(r.includes('+export const suma = (a, b) => a - b;'), 'el revisor lee el diff del turno');
  ok(r.includes('<answer>\nListo: suma() ya suma.'), 'el revisor lee la respuesta del agente');
  ok(file() === FIXED, 'el agente corrigió suma.js con lo que dijo el revisor');
  const card = session.locator('.tool-card', { hasText: 'critic_review' }).last();
  ok((await card.count()) === 1, 'el chat muestra el paso critic_review');
  ok(
    /mock\/revisor|revisor/.test(await card.locator('.tool-head').innerText()),
    'el paso dice qué modelo revisó',
  );
  ok(/1 punto/.test(await card.locator('.tool-summary').innerText()), 'el paso resume «1 punto»');
  await card.locator('.tool-head').click();
  await card.locator('.tool-output').waitFor({ timeout: 5000 });
  ok(
    /grave.*suma\.js.*resta/s.test(await card.locator('.tool-output').innerText()),
    'al abrirlo muestra el problema (grave · suma.js)',
  );
  await card.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'critic-chat.png') });

  // 4. Full access with the setting off: it still reviews.
  await win.evaluate(async () => window.omni.app.setPrefs({ criticAgent: false }));
  await session.locator('.mode-pill').click();
  await win.getByRole('menuitemradio', { name: /Acceso total/ }).click();
  const confirm = win.locator('.confirm-dialog');
  if (await confirm.isVisible().catch(() => false))
    await confirm
      .getByRole('button', { name: /Aceptar|Activar|Sí/ })
      .first()
      .click();
  await new Promise((res) => setTimeout(res, 500));
  ok(
    /Acceso total/.test(await session.locator('.mode-pill').innerText()),
    'el chat está en acceso total',
  );
  reset();
  await sendAndWait(
    'arregla suma() en acceso total',
    async () =>
      reviews.length === 2 && (await win.locator('text=Corregido. 1. Cambié').count()) > 1,
  );
  ok(reviews.length === 2, 'acceso total revisa aunque el ajuste esté apagado');
  ok(file() === FIXED, 'y el agente corrigió el archivo');
  await win.screenshot({ path: join(shots, 'critic-full.png') });
  void lastAnswer;
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(shots, 'critic-failed.png') }).catch(() => undefined);
  console.log('  revisiones:', reviews.length, '· suma.js:', JSON.stringify(file()));
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
