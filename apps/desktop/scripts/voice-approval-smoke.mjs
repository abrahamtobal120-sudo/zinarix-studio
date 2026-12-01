// Smoke of 3.2b in the real app: during a voice conversation the agent tells its progress
// aloud, an approval is answered by saying "sí", and speaking over the answer cuts it.
// - The microphone is a stream made in the page (an AudioContext): the smoke "says" the
//   fixture WAV into it exactly when it wants (when listening, when the approval is asked,
//   while the answer plays). The fake whisper-cli (a hard-linked copy of the dev Electron,
//   which Smart App Control lets run) answers the scripted transcripts in order: the
//   SIMULATED TRANSCRIPTIONS.
// - The chat's model is a local OpenAI-compatible mock in agent mode: it reads suma.js, thinks
//   for 9 s, asks to run `npm test` (an approval card), then answers at length.
// - The voice is the real system voice of Windows (SAPI).
// Checks:
// 1. "Hablar", then the request: the agent works and, while it works, says its progress
//    ("Ya leí 1 archivo.").
// 2. The approval: the chat shows the card and the voice asks "¿Corro las pruebas (npm test)?
//    Di sí, no o siempre." (the bar says it waits for "sí" or "no").
// 3. "Sí, dale.": the card is approved (the command runs), the agent goes on and answers.
// 4. Speaking over the answer: the voice stops at once (flush), what was said is the next
//    request and it is answered.
// 5. Ending: the microphone track is stopped.
// Screenshots in %TEMP%\zs-voice-approval-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/voice-approval-smoke.mjs
import { _electron as electron } from 'playwright';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-voice-approval-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

// The fixture's samples (16 kHz mono PCM16), said into the page's microphone.
const fixture = readFileSync(resolve('test/fixtures/dictation.wav'));
const dataAt = fixture.indexOf('data', 12);
const voicePcm = fixture
  .subarray(dataAt + 8, dataAt + 8 + fixture.readUInt32LE(dataAt + 4))
  .toString('base64');

// ---------------------------------------------------------------- the whisper.cpp stand-in
const SCRIPT = [
  'Arregla la suma y corre las pruebas.',
  'Sí, dale.',
  'Espera, ¿cuántas pruebas fueron?',
];
const fake = join(root, 'whisper');
const electronDist = resolve('node_modules/electron/dist');
if (!existsSync(join(fake, 'whisper-cli.exe'))) {
  rmSync(fake, { recursive: true, force: true });
  const copy = (from, to) => {
    mkdirSync(to, { recursive: true });
    for (const n of readdirSync(from)) {
      const a = join(from, n);
      if (n === 'default_app.asar') continue;
      const b = join(to, n === 'electron.exe' ? 'whisper-cli.exe' : n);
      if (statSync(a).isDirectory()) copy(a, b);
      else linkSync(a, b);
    }
  };
  copy(electronDist, fake);
}
mkdirSync(join(fake, 'resources', 'app'), { recursive: true });
writeFileSync(
  join(fake, 'resources', 'app', 'package.json'),
  JSON.stringify({ name: 'fake-whisper', main: 'main.js' }),
);
writeFileSync(
  join(fake, 'resources', 'app', 'main.js'),
  String.raw`
const fs = require('node:fs');
const a = process.argv.slice(1);
const arg = (k) => a[a.indexOf(k) + 1];
const wav = fs.readFileSync(arg('-f'));
const rate = wav.readUInt32LE(24), channels = wav.readUInt16LE(22);
let peak = 0;
for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
const log = process.env.FAKE_WHISPER_LOG;
const before = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.peak > 0.02).length;
const script = JSON.parse(process.env.FAKE_WHISPER_SCRIPT);
const info = { rate, channels, seconds: (wav.length - 44) / (rate * channels * 2), peak: peak / 32768 };
const text = info.peak > 0.02 ? (script[before] ?? '') : '[BLANK_AUDIO]';
info.text = text;
fs.appendFileSync(log, JSON.stringify(info) + '\n');
fs.writeFileSync(arg('-of') + '.txt', ' ' + text + '\n');
process.exit(0);
`,
);
const model = join(root, 'ggml-tiny.bin');
writeFileSync(model, 'fake model');
const log = join(root, 'whisper-log.jsonl');
writeFileSync(log, '');
const runs = () =>
  readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

// ---------------------------------------------------------------- the project and the model
const proj = join(mkdtempSync(join(tmpdir(), 'zs-voice-approval-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'suma.js'), 'export const suma = (a, b) => a + b;\n');
writeFileSync(
  join(proj, 'package.json'),
  JSON.stringify({
    name: 'proyecto',
    private: true,
    scripts: { test: 'node -e "console.log(\'12 de 12 pruebas pasan\')"' },
  }),
);
const LONG =
  'Listo. Revisé la función suma en suma.js y estaba bien escrita. Corrí las pruebas del proyecto con npm test y pasaron las doce, sin ningún error. ' +
  'También revisé que los nombres de las funciones coincidan con los que usa el resto del proyecto, que no haya pruebas saltadas y que el archivo de configuración no tenga cambios pendientes. ' +
  'Si quieres, puedo agregar más casos de prueba para los números negativos, para los decimales y para los valores muy grandes, o revisar las demás funciones del módulo una por una.';
const asked = [];
const text = (m) =>
  typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join('')
      : '';
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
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
    if (!j.tools?.length) return say('Voz'); // titles and other side requests
    const msgs = j.messages;
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = text(msgs[lastUser] ?? {});
    const toolsAfter = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
    if (toolsAfter === 0) asked.push(userText);
    if (userText.includes('cuántas pruebas')) return say('Fueron doce pruebas y pasaron todas.');
    if (toolsAfter === 0) return call('read_file', { path: 'suma.js' }, `read_${Date.now()}`);
    if (toolsAfter === 1) {
      // The model thinks a while: the progress is said meanwhile.
      await new Promise((r) => setTimeout(r, 9000));
      return call('run_command', { command: 'npm test' }, `test_${Date.now()}`);
    }
    say(LONG);
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-voice-approval-home-'));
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
  args: ['.', proj],
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    ZINARIX_WHISPER: join(fake, 'whisper-cli.exe'),
    ZINARIX_WHISPER_MODEL: model,
    FAKE_WHISPER_LOG: log,
    FAKE_WHISPER_SCRIPT: JSON.stringify(SCRIPT),
  },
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
    setInterval(() => {
      document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove());
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
    }, 300),
  );

  // The microphone: a stream of the page where the smoke says the fixture when it wants.
  await win.evaluate((pcm64) => {
    const bytes = Uint8Array.from(atob(pcm64), (c) => c.charCodeAt(0));
    const v = new DataView(bytes.buffer);
    const samples = new Float32Array(bytes.length >> 1);
    for (let i = 0; i < samples.length; i++) samples[i] = v.getInt16(i * 2, true) / 0x8000;
    window.__streams = [];
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext({ sampleRate: 16000 });
      const dest = ctx.createMediaStreamDestination();
      window.__say = () => {
        const buf = ctx.createBuffer(1, samples.length, 16000);
        buf.getChannelData(0).set(samples);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(dest);
        src.start();
      };
      window.__streams.push(dest.stream);
      return dest.stream;
    };
    window.__voice = [];
    window.omni.on((ev) => {
      if (ev.type !== 'voice') return;
      const e = ev.event;
      window.__voice.push(
        e.type === 'state'
          ? {
              type: 'state',
              state: e.snapshot.state,
              replyDone: e.snapshot.replyDone,
              replies: e.snapshot.replies,
              interrupted: e.snapshot.interrupted,
            }
          : e.type === 'caption'
            ? { type: 'caption', who: e.who, text: e.text, final: e.final }
            : e.type === 'wav'
              ? { type: 'wav', bytes: e.data.byteLength }
              : e.type === 'decision'
                ? { type: 'decision', id: e.id, decision: e.decision }
                : { type: e.type },
      );
    });
  }, voicePcm);
  const liveTracks = () =>
    win.evaluate(
      () =>
        window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live')
          .length,
    );
  const events = () => win.evaluate(() => window.__voice);
  const state = async () => (await events()).filter((e) => e.type === 'state').at(-1)?.state;
  const said = async () =>
    (await events())
      .filter((e) => e.type === 'caption' && e.who === 'assistant')
      .map((e) => e.text);
  const say = () => win.evaluate(() => window.__say());

  const session = win.locator('.chat-session:visible').first();
  await session.locator('textarea[data-chat-input]').first().waitFor({ timeout: 30_000 });
  const bar = session.locator('.voice-bar');

  // 1 ------------------------------------------------------------ the request and the progress
  await session.getByRole('button', { name: 'Hablar', exact: true }).click();
  await until(async () => (await state()) === 'listening', 'escuchando', 20_000);
  await say();
  await until(async () => (await state()) === 'working', 'el agente recibe el pedido', 30_000);
  await until(
    async () => asked.some((a) => a.includes('Arregla la suma y corre las pruebas.')),
    'lo dicho llega al agente',
    15_000,
  );
  ok(true, 'lo dicho llega al agente');
  await until(async () => (await said()).includes('Ya leí 1 archivo.'), 'cuenta el avance', 20_000);
  ok((await state()) === 'working', 'mientras trabaja dice su avance: «Ya leí 1 archivo.»');
  await win.screenshot({ path: join(shots, '1-avance.png') });

  // 2 ------------------------------------------------------------ the approval, asked aloud
  await until(async () => (await state()) === 'confirming', 'pide la aprobación', 30_000);
  const card = session.locator('.tool-card.approval');
  await card.first().waitFor({ timeout: 10_000 });
  ok((await card.count()) === 1, 'la tarjeta de aprobación está en el chat');
  await until(
    async () => (await said()).some((t) => t.includes('¿Corro las pruebas (npm test)?')),
    'la pregunta en voz alta',
    15_000,
  );
  const question = (await said()).find((t) => t.includes('¿Corro'));
  ok(
    question === '¿Corro las pruebas (npm test)? Di sí, no o siempre.',
    `la pregunta en voz alta: «${question}»`,
  );
  ok(
    /Esperando tu «sí» o «no»/.test(await bar.innerText()),
    'la barra dice que espera un «sí» o un «no»',
  );
  await win.screenshot({ path: join(shots, '2-aprobacion.png') });

  // 3 ------------------------------------------------------------ "sí"
  await sleep(4000); // the question ends
  await say();
  await until(
    async () => (await events()).some((e) => e.type === 'decision'),
    'decisión por voz',
    20_000,
  );
  const d = (await events()).find((e) => e.type === 'decision');
  ok(d?.decision === 'approve', `«Sí, dale.» aprueba (${JSON.stringify(d)})`);
  await until(async () => (await card.count()) === 0, 'la tarjeta deja de esperar', 10_000);
  ok(true, 'la tarjeta se aprobó en el chat, como con el botón');
  await until(
    async () =>
      (await session.innerText()).includes('12 de 12 pruebas pasan') ||
      (await session.locator('.tool-card', { hasText: 'npm test' }).count()) > 0,
    'el comando corre',
    20_000,
  );
  ok(true, 'el comando aprobado corrió');

  // 4 ------------------------------------------------------------ speaking over the answer
  await until(async () => (await state()) === 'speaking', 'habla la respuesta', 60_000);
  await sleep(2500);
  await win.screenshot({ path: join(shots, '3-hablando.png') });
  await say();
  await until(
    async () =>
      (await events()).some(
        (e) => e.type === 'state' && e.state === 'hearing' && e.interrupted === 1,
      ),
    'interrumpir',
    15_000,
  );
  const evs = await events();
  const cutAt = evs.findIndex((e) => e.type === 'state' && e.interrupted === 1);
  ok(evs[cutAt + 1]?.type === 'flush', 'hablar encima corta la voz al instante');
  await win.screenshot({ path: join(shots, '4-interrumpido.png') });
  await until(
    async () =>
      (await events()).some((e) => e.type === 'state' && e.state === 'listening' && e.replies >= 1),
    'contesta lo nuevo',
    60_000,
  );
  ok(
    asked.some((a) => a.includes('cuántas pruebas')),
    'lo dicho encima de la respuesta es el siguiente pedido',
  );
  ok(
    (await said()).some((t) => t.includes('Fueron doce pruebas')),
    'y se contesta en voz alta',
  );
  const w = runs();
  ok(
    w.length === 3 && w.every((x) => x.rate === 16000 && x.channels === 1),
    `whisper oyó 3 cosas a 16 kHz mono: ${w.map((x) => x.text).join(' | ')}`,
  );
  ok(
    (await events()).filter((e) => e.type === 'wav' && e.bytes > 10_000).length >= 3,
    'la voz del sistema dijo el avance, la pregunta y las respuestas',
  );
  const seq = (await events())
    .filter((e) => e.type === 'state')
    .map((e) => e.state)
    .filter((s, i, a) => s !== a[i - 1]);
  console.log(`  estados: ${seq.join(' → ')}`);

  // 5 ------------------------------------------------------------ end
  await session.locator('.voice-bar-stop').click();
  await until(
    async () => (await bar.count()) === 0 && (await liveTracks()) === 0,
    'terminar',
    5000,
  );
  ok(true, '«Terminar la conversación» cierra el micrófono');
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log('✗', e.message);
  const win = await app.firstWindow().catch(() => null);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
  console.log(JSON.stringify(await win?.evaluate(() => window.__voice).catch(() => null)));
  console.log(JSON.stringify(runs()));
} finally {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
