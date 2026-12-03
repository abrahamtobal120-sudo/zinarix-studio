// Fase 1.5a: end-to-end check of the "Auto" model in the real app, against an
// OpenAI-compatible mock provider with a key (so it counts as a paid cloud) and three models
// at different prices: nube/barato ($0.1/M), nube/medio ($1/M) and nube/fuerte ($15/M).
// Every answer says which model wrote it.
//  1. the chat's model chip opens the picker: the "Auto" card is there; choosing it puts
//     "Auto" on the chip;
//  2. a short question goes to the cheapest model, a refactor to the strongest and an edit to
//     the middle one; each answer shows the "Auto → …" line with the reason;
//  3. the picker shows the latest choices with their reasons, and ai.autoLog() returns them.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/auto-model-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-auto-shots-'));
mkdirSync(shots, { recursive: true });

/** The model of every chat request the provider got. */
const asked = [];

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({ data: [{ id: 'barato' }, { id: 'medio' }, { id: 'fuerte' }] }),
      );
    }
    const j = JSON.parse(body);
    asked.push(j.model);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content: `Respuesta de ${j.model}.` } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 6 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-auto-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-auto-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'suma.js'), 'export const suma = (a, b) => a - b;\n');
const model = (id, price) => ({
  id,
  label: id,
  inputPrice: price,
  outputPrice: price * 4,
  context: 128000,
  tools: true,
});
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'nube/medio',
    locale: 'es',
    // The real Ollama of this PC would be detected and picked (free): point it nowhere.
    providers: { nube: {}, ollama: { baseUrl: 'http://127.0.0.1:9/v1' } },
    customProviders: [
      {
        id: 'nube',
        name: 'Nube',
        adapter: 'openai-compatible',
        baseUrl: `${base}/v1`,
        auth: { type: 'bearer', header: 'Authorization' },
        envVars: ['NUBE_KEY'],
        region: 'global',
        category: 'custom',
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
        fallbackModels: [model('barato', 0.1), model('medio', 1), model('fuerte', 15)],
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
    NUBE_KEY: 'nube-key-1234567890',
    ZINARIX_NO_INTRO: '',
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
  const chip = session.locator('.model-chip');

  // 1. The picker of this chat has "Auto".
  ok(/nube\/medio/.test(await chip.innerText()), 'la pastilla muestra el modelo predeterminado');
  await chip.click();
  const autoCard = win.locator('.mp-card.auto');
  await autoCard.waitFor({ timeout: 10_000 });
  ok(/Auto/.test(await autoCard.innerText()), 'el selector muestra la tarjeta «Auto»');
  ok(
    /según la tarea/.test(await autoCard.innerText()),
    'con su explicación (elige según la tarea y el presupuesto)',
  );
  await win.screenshot({ path: join(shots, 'auto-picker.png') });
  await autoCard.click();
  await until(async () => (await chip.innerText()).trim() === 'Auto', 'la pastilla dice Auto');
  ok(true, 'al elegirla, la pastilla del chat dice «Auto»');

  const sendAndWait = async (prompt, answer) => {
    const before = await session.locator('.turn-notice').count();
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(
      async () => (await session.locator(`text=${answer}`).count()) > 0,
      `respuesta a «${prompt}»`,
      60_000,
    );
    await new Promise((r) => setTimeout(r, 600));
    const notices = await session.locator('.turn-notice').allInnerTexts();
    return notices.slice(before).join('\n');
  };

  // 2. Three kinds of request.
  const q = await sendAndWait('¿Qué es un closure?', 'Respuesta de barato.');
  ok(asked.includes('barato'), 'una pregunta corta va al modelo más barato (nube/barato)');
  ok(
    /Auto → nube\/barato · pregunta corta/.test(q),
    `el chat dice por qué: «${q.split('\n')[0] ?? ''}»`,
  );
  const r = await sendAndWait(
    'Refactoriza todo el proyecto para usar módulos ES',
    'Respuesta de fuerte.',
  );
  ok(
    /Auto → nube\/fuerte · refactor grande \(dice «refactoriza»\)/.test(r),
    'un refactor va al más capaz (nube/fuerte)',
  );
  const e = await sendAndWait('Arregla suma.js para que sume', 'Respuesta de medio.');
  ok(/Auto → nube\/medio · edición/.test(e), 'una edición va al intermedio (nube/medio)');
  ok(!asked.includes('auto'), 'el proveedor nunca recibió «auto» como modelo');
  await session.locator('.turn-notice').last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'auto-chat.png') });

  // 3. The log of choices.
  const log = await win.evaluate(() => window.omni.ai.autoLog(10));
  ok(
    log.length >= 3 &&
      log
        .slice(0, 3)
        .map((l) => `${l.ref}:${l.kind}`)
        .join(',') === 'nube/medio:edit,nube/fuerte:refactor,nube/barato:question',
    'ai.autoLog() trae las 3 elecciones, la más nueva primero',
  );
  ok(log[1]?.why?.includes('keyword:refactoriza'), 'cada elección guarda sus razones');
  await chip.click();
  const logBox = win.locator('.mp-auto-log');
  await logBox.waitFor({ timeout: 10_000 });
  const items = await logBox.locator('li').allInnerTexts();
  ok(items.length >= 3, `el selector muestra las últimas elecciones (${items.length})`);
  ok(
    /en uso/i.test(await win.locator('.mp-card.auto').innerText()),
    'y marca «Auto» como en uso en este chat',
  );
  await win.screenshot({ path: join(shots, 'auto-log.png') });
  await win.keyboard.press('Escape');
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (err) {
  console.log(`✗ ${err instanceof Error ? err.message : err}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(shots, 'auto-failed.png') }).catch(() => undefined);
  console.log('  modelos pedidos:', asked.join(', '));
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
