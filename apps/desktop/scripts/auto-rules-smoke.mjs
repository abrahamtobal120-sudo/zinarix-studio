// Fase 1.5b: the editable rules of the "Auto" model in the real app, against the same
// OpenAI-compatible mock as auto-model-smoke.mjs (nube/barato $0.1/M, nube/medio $1/M,
// nube/fuerte $15/M; every answer says which model wrote it).
//  1. with "Auto", a short question goes to nube/barato;
//  2. the picker's "Reglas de Auto…" opens Settings -> Modelo Auto with the four kinds;
//  3. pinning nube/fuerte for short questions and excluding nube/medio: "Probar" shows the
//     choice with the unsaved rules (nothing logged), then "Guardar" writes only the changes
//     to config.json;
//  4. the same question in the chat now goes to nube/fuerte and says "modelo fijo de las
//     reglas"; an edit no longer goes to the excluded nube/medio;
//  5. "Volver a las de fabrica" removes the rules from config.json.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/auto-rules-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-auto-rules-shots-'));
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

const home = mkdtempSync(join(tmpdir(), 'zs-autorules-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-autorules-ws-')), 'proyecto');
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

  const sendAndWait = async (prompt, answer) => {
    const before = await session.locator('.turn-notice').count();
    const answersBefore = await session.locator(`text=${answer}`).count();
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(
      async () => (await session.locator(`text=${answer}`).count()) > answersBefore,
      `respuesta a «${prompt}»`,
      60_000,
    );
    await until(
      async () => (await session.locator('.turn-notice').count()) > before,
      `aviso de Auto para «${prompt}»`,
      30_000,
    );
    const notices = await session.locator('.turn-notice').allInnerTexts();
    return notices.slice(before).join('\n');
  };
  const config = () => JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));

  // 1. Auto with the default rules.
  await chip.click();
  await win.locator('.mp-card.auto').click();
  await until(async () => (await chip.innerText()).trim() === 'Auto', 'la pastilla dice Auto');
  // The closed picker gives the focus back a moment later: a dialog opened before that would
  // lose it and close, so wait like a person would.
  await new Promise((r) => setTimeout(r, 2000));
  const q1 = await sendAndWait('¿Qué es un closure?', 'Respuesta de barato.');
  ok(
    /Auto → nube\/barato · pregunta corta/.test(q1),
    'con las reglas de fábrica, la pregunta va a nube/barato',
  );

  // 2. From the picker to the rules screen.
  await chip.click();
  const link = win.locator('.mp-auto-rules');
  await link.waitFor({ timeout: 10_000 });
  ok(/Reglas de Auto/.test(await link.innerText()), 'el selector tiene «Reglas de Auto…»');
  await link.click();
  const screen = win.locator('.auto-rules');
  await screen.waitFor({ timeout: 15_000 });
  ok((await screen.locator('h3').innerText()) === 'Modelo Auto', 'abre Ajustes en «Modelo Auto»');
  ok(
    (await screen.locator('.ar-kind').count()) === 4,
    'muestra los 4 tipos de tarea con su nivel y su modelo fijo',
  );
  const tierOf = (kind) => screen.locator(`.ar-kind[data-kind="${kind}"] select`);
  ok(
    (await tierOf('question').inputValue()) === 'cheap' &&
      (await tierOf('edit').inputValue()) === 'mid' &&
      (await tierOf('refactor').inputValue()) === 'strong',
    'con los niveles de fábrica (barato, intermedio, el más capaz)',
  );
  await win.screenshot({ path: join(shots, 'auto-rules.png') });

  // 3. Edit, try with the unsaved rules, save.
  await screen.getByLabel('Pregunta corta: Modelo fijo').fill('nube/fuerte');
  await screen.getByLabel('Nunca usar').fill('nube/medio');
  ok(
    (await screen.locator('.ar-actions').innerText()).includes('Hay cambios sin guardar'),
    'avisa que hay cambios sin guardar',
  );
  const logBefore = (await win.evaluate(() => window.omni.ai.autoLog(50))).length;
  const tryBox = screen.getByLabel('Probar las reglas');
  const tryBtn = screen.getByRole('button', { name: 'Probar', exact: true });
  const preview = screen.locator('.ar-preview');
  await tryBox.fill('¿Qué es un closure?');
  await tryBtn.click();
  await until(
    async () => /nube\//.test(await preview.innerText().catch(() => '')),
    'la prueba de las reglas',
  );
  const pv = await preview.innerText();
  ok(
    /nube\/fuerte/.test(pv) && /modelo fijo de las reglas/.test(pv),
    `«Probar» usa las reglas sin guardar: ${pv.split('\n').join(' · ')}`,
  );
  ok(
    (await win.evaluate(() => window.omni.ai.autoLog(50))).length === logBefore,
    'probar no queda en el registro de elecciones',
  );
  ok(config().autoRules === undefined, 'y todavía no guarda nada');
  await tryBox.fill('Arregla suma.js para que sume');
  await tryBtn.click();
  await until(async () => /excluido/.test(await preview.innerText()), 'la prueba de la edición');
  const pe = await preview.innerText();
  ok(
    !/nube\/medio/.test(pe.split('\n')[0]) && /1 modelo\(s\) excluido/.test(pe),
    `una edición ya no elige el excluido nube/medio: ${pe.split('\n')[0]}`,
  );
  await preview.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'auto-rules-try.png') });
  await screen.getByRole('button', { name: 'Guardar reglas' }).click();
  await until(async () => config().autoRules !== undefined, 'config.json con las reglas');
  const saved = config().autoRules;
  ok(
    JSON.stringify(saved) ===
      JSON.stringify({ pins: { question: 'nube/fuerte' }, exclude: ['nube/medio'] }),
    `config.json guarda solo los cambios: ${JSON.stringify(saved)}`,
  );
  ok(
    !(await screen.locator('.ar-actions').innerText()).includes('sin guardar'),
    'ya no hay cambios sin guardar',
  );
  await win.keyboard.press('Escape');
  await screen.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);

  // 4. The chat follows the saved rules.
  const q2 = await sendAndWait('¿Qué es un closure? Dímelo otra vez', 'Respuesta de fuerte.');
  ok(
    /Auto → nube\/fuerte · pregunta corta \(.*modelo fijo de las reglas\)/.test(q2),
    `la misma pregunta ahora va a nube/fuerte: «${q2.split('\n')[0]}»`,
  );
  const askedBefore = asked.length;
  const e2 = await sendAndWait('Arregla suma.js para que sume', 'Respuesta de');
  ok(
    !asked.slice(askedBefore).includes('medio') && !/nube\/medio/.test(e2),
    `una edición ya no usa nube/medio: «${e2.split('\n')[0]}»`,
  );
  await session.locator('.turn-notice').last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'auto-rules-chat.png') });

  // 5. Back to the defaults.
  await chip.click();
  await win.locator('.mp-auto-rules').click();
  await screen.waitFor({ timeout: 15_000 });
  await until(
    async () => (await screen.getByLabel('Pregunta corta: Modelo fijo').inputValue()) !== '',
    'las reglas guardadas en la pantalla',
  );
  ok(
    (await screen.getByLabel('Pregunta corta: Modelo fijo').inputValue()) === 'nube/fuerte',
    'al volver, la pantalla muestra las reglas guardadas',
  );
  await screen.getByRole('button', { name: 'Volver a las de fábrica' }).click();
  await win.locator('.confirm-dialog button', { hasText: 'Aceptar' }).click();
  await until(async () => config().autoRules === undefined, 'config.json sin reglas');
  ok(true, '«Volver a las de fábrica» quita las reglas de config.json');
  const back = await until(
    async () => (await screen.getByLabel('Pregunta corta: Modelo fijo').inputValue()) === '',
    'la pantalla con las reglas de fábrica',
    10_000,
  ).then(
    () => true,
    () => false,
  );
  ok(
    back && (await screen.getByLabel('Nunca usar').inputValue()) === '',
    'y la pantalla vuelve a las de fábrica',
  );
  await win.keyboard.press('Escape');
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (err) {
  console.log(`✗ ${err instanceof Error ? err.message : err}`);
  failed++;
  const win = app.windows()[0];
  if (win)
    await win.screenshot({ path: join(shots, 'auto-rules-failed.png') }).catch(() => undefined);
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
