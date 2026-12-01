// Smoke of 3.3 in the real app: "Escuchar el resumen" of a chat and of the day, with a local
// OpenAI-compatible mock as the model and THE REAL SYSTEM VOICE of Windows (SAPI).
// Checks:
// 1. A chat answered by the mock; the palette command "Escuchar el resumen de este chat"
//    opens the dialog, the model gets the chat as data (marked <datos>) and writes the text,
//    the dialog shows it without Markdown, the player gets the audio and it plays.
// 2. The file is a WAV with sound, in the generated media folder, named for the chat.
// 3. Only the system voice is offered (no paid voice connected).
// 4. The Agents board: "Resumen del día" makes the summary of the day (the chat is in it).
// 5. When the model fails, the plain summary is read instead (and the dialog says so).
// 6. Esc closes the dialog; no page errors.
// Screenshots in %TEMP%\zs-audio-summary-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/audio-summary-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const root = join(tmpdir(), 'zs-audio-summary-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

// ---------------------------------------------------------------- the model
const ANSWER = 'Listo: el **login** ya funciona con Google.\n\n```ts\nsignIn();\n```';
const SUMMARY =
  '## Resumen\nPediste arreglar el **login** con Google y quedó funcionando. No falta nada.';
const summaries = [];
let failSummary = false;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente' }] }));
    }
    const j = JSON.parse(body);
    const sys = j.messages.find((m) => m.role === 'system')?.content ?? '';
    const last = j.messages.findLast((m) => m.role === 'user');
    const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content);
    const isSummary = typeof sys === 'string' && sys.includes('ESCUCHARLO');
    if (isSummary) summaries.push({ system: sys, user: text });
    if (isSummary && failSummary) {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'mock down' } }));
    }
    const isTitle = text.includes('<message>');
    const content = isSummary ? SUMMARY : isTitle ? 'Login' : ANSWER;
    if (!j.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 50, completion_tokens: 20 },
        }),
      );
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 20 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-asum-home-'));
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
    await sleep(150);
  }
  throw new Error(`tiempo agotado: ${what}`);
};

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.'],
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
  await sleep(1200);
  await win.keyboard.press('Escape');
  await win.evaluate(() =>
    document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove()),
  );
  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, command) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command,
        }),
      id,
    );
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  // The mock writes the summaries (a local Ollama would be picked first otherwise).
  await win.evaluate(() => window.omni.app.setPrefs({ audioSummaryModel: 'mock/agente' }));

  // 1 ------------------------------------------------------------ a chat, then its summary
  const box = win.locator('.chat-session:visible textarea[data-chat-input]').first();
  await box.waitFor({ timeout: 30_000 });
  await box.fill('Arregla el login que falla con Google');
  await box.press('Enter');
  await until(
    async () =>
      (await win.locator('.chat-session:visible').first().innerText()).includes(
        'ya funciona con Google',
      ),
    'el chat contesta',
  );
  await sleep(800);

  await command('summary.chat');
  const dlg = win.locator('.asum');
  await dlg.waitFor({ timeout: 10_000 });
  ok(true, 'el comando de la paleta abre «Escuchar el resumen»');
  await win.screenshot({ path: join(shots, '1-generando.png') });
  const text = dlg.locator('.asum-text');
  await text.waitFor({ timeout: 90_000 });
  const said = await text.innerText();
  ok(summaries.length === 1, `el modelo recibe el pedido del resumen (${summaries.length})`);
  const sent = summaries[0]?.user ?? '';
  ok(
    /^Escribe ahora el resumen hablado.*\n<datos>\n/.test(sent) &&
      sent.includes('pidió: Arregla el login que falla con Google'),
    'con el chat marcado como datos y lo que se pidió',
  );
  ok(
    said === 'Resumen. Pediste arreglar el login con Google y quedó funcionando. No falta nada.',
    `el diálogo muestra lo que dice, sin Markdown: «${said}»`,
  );
  ok(/Texto de mock\/agente/.test(await dlg.innerText()), 'y dice qué modelo lo escribió');
  const player = dlg.locator('audio.asum-audio');
  ok((await player.getAttribute('src'))?.startsWith('blob:'), 'el reproductor recibe el audio');
  await until(
    () => player.evaluate((a) => a.readyState >= 1 && a.duration > 1),
    'el audio carga',
    10_000,
  );
  const dur = await player.evaluate((a) => a.duration);
  ok(dur > 2 && dur < 60, `el audio dura ${dur.toFixed(1)} s`);
  const media = () =>
    player.evaluate((a) => ({
      paused: a.paused,
      t: a.currentTime,
      ready: a.readyState,
      net: a.networkState,
      err: a.error?.message ?? a.error?.code ?? null,
    }));
  console.log('  audio:', JSON.stringify(await media()));
  let playing = await player.evaluate((a) => !a.paused);
  if (!playing) {
    // Autoplay may be refused without a gesture: the controls still play it.
    await player.evaluate((a) => a.play());
    playing = await player.evaluate((a) => !a.paused);
  }
  await sleep(1500);
  console.log('  audio:', JSON.stringify(await media()));
  const t = await player.evaluate((a) => a.currentTime);
  ok(playing && t > 0.3, `se reproduce (va en ${t.toFixed(1)} s)`);
  await win.screenshot({ path: join(shots, '2-chat.png') });

  // 2 ------------------------------------------------------------ the file
  const pathText = await dlg.locator('.asum-path').getAttribute('title');
  ok(
    !!pathText &&
      pathText.startsWith(join(userData, 'generated-media')) &&
      /^resumen-chat-.+-\d{8}-\d{6}\.wav$/.test(basename(pathText)),
    `el archivo va con los medios generados: ${pathText}`,
  );
  const wav = pathText && existsSync(pathText) ? readFileSync(pathText) : Buffer.alloc(0);
  let peak = 0;
  for (let o = 44; o + 1 < wav.length; o += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(o)));
  ok(
    wav.subarray(0, 4).toString('latin1') === 'RIFF' &&
      wav.subarray(8, 12).toString('latin1') === 'WAVE' &&
      peak > 2000,
    `es un WAV con sonido (${wav.length} bytes, pico ${peak})`,
  );

  // 3 ------------------------------------------------------------ only the free voice
  const options = await dlg.locator('#asum-voice option').allInnerTexts();
  ok(
    options.length === 1 && /Voz del sistema/.test(options[0]),
    `solo se ofrece la voz del sistema: ${options.join(' | ')}`,
  );
  await win.keyboard.press('Escape');
  await until(async () => (await dlg.count()) === 0, 'el diálogo se cierra', 5000);
  ok(true, 'Esc cierra el diálogo');

  // 4 ------------------------------------------------------------ the day, from the board
  await command('agents.open');
  const dayBtn = win.getByRole('button', { name: 'Resumen del día' });
  await dayBtn.waitFor({ timeout: 15_000 });
  await win.screenshot({ path: join(shots, '3-tablero.png') });
  await dayBtn.click();
  await dlg.locator('.asum-text').waitFor({ timeout: 90_000 });
  const day = summaries.at(-1);
  ok(
    summaries.length === 2 && /resumen del día/.test(day.system) && day.user.includes('Chat: '),
    'el tablero pide el resumen del día, con el chat de hoy',
  );
  ok(
    /Resumen del día/.test(await dlg.locator('.ui-modal-title, h2').first().innerText()),
    'el diálogo se titula «Resumen del día»',
  );
  const dayPath = await dlg.locator('.asum-path').getAttribute('title');
  ok(
    !!dayPath && /^resumen-dia-\d{8}-\d{6}\.wav$/.test(basename(dayPath)) && existsSync(dayPath),
    `el archivo del día existe: ${dayPath && basename(dayPath)}`,
  );
  await win.screenshot({ path: join(shots, '4-dia.png') });

  // 5 ------------------------------------------------------------ the model fails
  failSummary = true;
  await dlg.getByRole('button', { name: 'Volver a generar' }).click();
  await until(
    async () => /el modelo no contestó/.test(await dlg.innerText()),
    'resumen sin IA',
    90_000,
  );
  const plain = await dlg.locator('.asum-text').innerText();
  ok(
    /^Hoy trabajaste en 1 chat\. En el chat «.+» pediste: Arregla el login/.test(plain),
    `si el modelo falla se lee el resumen sin IA: «${plain}»`,
  );
  const plainPath = await dlg.locator('.asum-path').getAttribute('title');
  ok(
    !!plainPath && plainPath !== dayPath && existsSync(plainPath) && existsSync(dayPath),
    `en un archivo nuevo, sin pisar el anterior: ${plainPath && basename(plainPath)}`,
  );
  await win.screenshot({ path: join(shots, '5-sin-ia.png') });
  await win.keyboard.press('Escape');

  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log('✗', e.message);
  const win = await app.firstWindow().catch(() => null);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
