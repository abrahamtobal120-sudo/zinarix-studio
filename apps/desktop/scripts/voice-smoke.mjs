// Smoke of 3.2a in the real app: "Hablar con el agente" with the local fallback (whisper + the
// chat's model + the system voice) and a fake microphone.
// - The microphone is Chromium's fake device playing test/fixtures/dictation.wav ("Add a test
//   for the sum function.") followed by silence, once (%noloop).
// - whisper.cpp is a stand-in (a hard-linked copy of the dev Electron renamed whisper-cli.exe
//   that checks the WAV it gets; Smart App Control lets that copy run).
// - The chat's model is a local OpenAI-compatible mock; the answer is read by the real system
//   voice of Windows (SAPI).
// Checks:
// 1. Before pressing "Hablar" no microphone track is open.
// 2. "Hablar": the bar says "Micrófono abierto", the state and the engine; one live track.
// 3. What was said goes to the chat as a message, the model answers, the answer is said aloud
//    (speaking, then listening again), with captions; whisper got 16 kHz mono with sound; the
//    spoken text has no Markdown or code.
// 4. "Terminar la conversación": the bar goes, the microphone track is stopped.
// 5. Esc in the message box ends a conversation.
// 6. An engine that is not available (voiceBackend = openai, nothing connected): a toast says
//    why, and the microphone is closed again.
// 7. Microphone permission denied: a toast says so, and no session is started.
// Screenshots in %TEMP%\zs-voice-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/voice-smoke.mjs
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

const root = join(tmpdir(), 'zs-voice-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

// ------------------------------------------------- the microphone: the WAV, then 6 s of silence
const fixture = readFileSync(resolve('test/fixtures/dictation.wav'));
const rate = fixture.readUInt32LE(24);
const dataAt = fixture.indexOf('data', 12);
const data = fixture.subarray(dataAt + 8, dataAt + 8 + fixture.readUInt32LE(dataAt + 4));
const pad = Buffer.alloc(rate * 2 * 6);
// 3 s of silence first: audio that arrives while the session connects is not used.
const lead = Buffer.alloc(rate * 2 * 3);
const mic = Buffer.concat([fixture.subarray(0, dataAt + 8), lead, data, pad]);
mic.writeUInt32LE(mic.length - 8, 4);
mic.writeUInt32LE(lead.length + data.length + pad.length, dataAt + 4);
const micFile = join(root, 'mic.wav');
writeFileSync(micFile, mic);

// ---------------------------------------------------------------- the whisper.cpp stand-in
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
const info = { rate, channels, seconds: (wav.length - 44) / (rate * channels * 2), peak: peak / 32768, lang: arg('-l') };
fs.appendFileSync(process.env.FAKE_WHISPER_LOG, JSON.stringify(info) + '\n');
fs.writeFileSync(arg('-of') + '.txt', info.peak > 0.02 ? ' Add a test for the sum function.\n' : '[BLANK_AUDIO]\n');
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

// ---------------------------------------------------------------- the chat's model
const ANSWER =
  'Listo: agregué **sum.test.ts** con 3 pruebas.\n\n```ts\nexpect(sum(1, 2)).toBe(3);\n```\n\nTodas pasan.';
const asked = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente' }] }));
    }
    const j = JSON.parse(body);
    const last = j.messages.findLast((m) => m.role === 'user');
    const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    // The chat's title is asked apart (it also quotes the message).
    const isMain = text.includes('Add a test for the sum function') && !text.includes('<message>');
    if (isMain) asked.push(text);
    send({ choices: [{ delta: { content: isMain ? ANSWER : 'Voz' } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 20 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-voice-home-'));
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
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${micFile}%noloop`,
    '.',
  ],
  env: {
    ...process.env,
    OMNI_HOME: home,
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_INTRO: '',
    ZINARIX_WHISPER: join(fake, 'whisper-cli.exe'),
    ZINARIX_WHISPER_MODEL: model,
    FAKE_WHISPER_LOG: log,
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
    document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove()),
  );

  // Every microphone stream the page opens, and every voice event main sends.
  await win.evaluate(() => {
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    window.__streams = [];
    window.__denyMic = false;
    md.getUserMedia = async (c) => {
      if (window.__denyMic) throw new DOMException('denied', 'NotAllowedError');
      const s = await real(c);
      window.__streams.push(s);
      return s;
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
            }
          : e.type === 'caption'
            ? { type: 'caption', who: e.who, text: e.text, final: e.final }
            : e.type === 'wav'
              ? { type: 'wav', bytes: e.data.byteLength }
              : { type: e.type },
      );
    });
  });
  const liveTracks = () =>
    win.evaluate(
      () =>
        window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live')
          .length,
    );
  const events = () => win.evaluate(() => window.__voice);
  const statesSeen = async () =>
    (await events()).filter((e) => e.type === 'state').map((e) => e.state);
  const toasts = () => win.locator('.ui-toast').allInnerTexts();

  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('textarea[data-chat-input]').first();
  await box.waitFor({ timeout: 30_000 });
  const talk = session.getByRole('button', { name: 'Hablar', exact: true });
  const bar = session.locator('.voice-bar');

  // 1-2 ------------------------------------------------------------ start
  ok((await liveTracks()) === 0, 'antes de «Hablar» no hay ningún micrófono abierto');
  await talk.click();
  await bar.waitFor({ timeout: 10_000 });
  await until(async () => (await statesSeen()).includes('listening'), 'escuchando', 20_000);
  const barText = await bar.innerText();
  ok(/Micrófono abierto/.test(barText), 'la barra dice «Micrófono abierto»');
  ok(
    /whisper/.test(barText) && /no sale del equipo/.test(barText),
    'la barra dice el motor y que la voz no sale del equipo',
  );
  ok((await liveTracks()) === 1, 'con la conversación encendida hay un micrófono abierto');
  ok(
    (await session.getByRole('button', { name: 'Terminar la conversación' }).count()) >= 1,
    'el botón ahora termina la conversación (presionado)',
  );
  ok(
    (await session.getByRole('button', { name: 'Dictar', exact: true }).count()) === 0,
    'el 🎤 de dictar se esconde mientras se habla',
  );
  await win.screenshot({ path: join(shots, '1-escuchando.png') });

  // 3 ------------------------------------------------------------ an exchange
  await until(
    async () => (await statesSeen()).includes('working'),
    'el agente recibe el pedido',
    40_000,
  );
  await win.screenshot({ path: join(shots, '2-trabajando.png') });
  await until(async () => (await statesSeen()).includes('speaking'), 'habla', 40_000);
  await win.screenshot({ path: join(shots, '3-hablando.png') });
  await until(
    async () =>
      (await events()).some(
        (e) => e.type === 'state' && e.state === 'listening' && e.replies === 1,
      ),
    'vuelve a escuchar después de hablar',
    40_000,
  );
  const seq = (await statesSeen()).filter((s, i, a) => s !== a[i - 1]);
  ok(
    JSON.stringify(seq) ===
      JSON.stringify([
        'connecting',
        'listening',
        'hearing',
        'thinking',
        'working',
        'thinking',
        'speaking',
        'listening',
      ]),
    `los estados: ${seq.join(' → ')}`,
  );
  ok(asked.length === 1, 'el modelo del chat recibió lo dicho como mensaje');
  const userMsg = await session
    .locator('.turn.user, [data-role="user"]')
    .allInnerTexts()
    .catch(() => []);
  ok(
    (await session.innerText()).includes('Add a test for the sum function.') &&
      (await session.innerText()).includes('sum.test.ts'),
    'el mensaje y la respuesta quedan en el chat',
  );
  void userMsg;
  const w = runs();
  ok(
    w.length === 1 &&
      w[0].rate === 16000 &&
      w[0].channels === 1 &&
      w[0].peak > 0.05 &&
      w[0].seconds > 1,
    `whisper recibió 16 kHz mono con sonido (${JSON.stringify(w[0])})`,
  );
  const caps = (await events()).filter((e) => e.type === 'caption' && e.final);
  const said = caps.find((c) => c.who === 'assistant')?.text ?? '';
  ok(
    caps.some((c) => c.who === 'user' && c.text === 'Add a test for the sum function.'),
    'subtítulo de lo que dijo el usuario',
  );
  ok(
    /sum\.test\.ts/.test(said) &&
      !/[*`]|expect\(/.test(said) &&
      /el código está en el chat/.test(said),
    `se dice sin Markdown ni código: «${said}»`,
  );
  ok(
    (await events()).some((e) => e.type === 'wav' && e.bytes > 10_000),
    'la voz del sistema hizo el audio de la respuesta',
  );
  ok(
    /Tú/.test(await bar.innerText()) && /Zinarix/.test(await bar.innerText()),
    'la barra muestra los últimos subtítulos',
  );

  // 4 ------------------------------------------------------------ end with the button
  await session.locator('.voice-bar-stop').click();
  await until(async () => (await bar.count()) === 0, 'la barra se va');
  await until(async () => (await liveTracks()) === 0, 'el micrófono se cierra', 5000);
  ok(true, '«Terminar la conversación» quita la barra y cierra el micrófono');
  ok((await statesSeen()).at(-1) === 'off', 'main terminó la sesión');
  ok((await talk.count()) === 1, 'vuelve el botón «Hablar»');
  await win.screenshot({ path: join(shots, '4-terminada.png') });

  // 5 ------------------------------------------------------------ Esc ends it
  await win.evaluate(() => (window.__voice = []));
  await talk.click();
  await until(
    async () => (await statesSeen()).includes('listening'),
    'escuchando otra vez',
    20_000,
  );
  await box.focus();
  await win.keyboard.press('Escape');
  await until(
    async () => (await bar.count()) === 0 && (await liveTracks()) === 0,
    'Esc termina',
    5000,
  );
  ok(true, 'Esc en la caja termina la conversación y cierra el micrófono');
  await sleep(1500);
  ok(
    runs().length <= 2 && asked.length === 1,
    'después de terminar no se manda nada más al modelo',
  );

  // 6 ------------------------------------------------------------ engine not available
  await win.evaluate(() => window.omni.app.setPrefs({ voiceBackend: 'openai' }));
  await talk.click();
  await until(
    async () => /OpenAI Realtime no está disponible/.test((await toasts()).join(' ')),
    'aviso sin motor',
    15_000,
  );
  ok(
    true,
    `sin el motor elegido, el aviso dice por qué: «${(await toasts()).find((t) => /OpenAI/.test(t))}»`,
  );
  await until(
    async () => (await liveTracks()) === 0 && (await bar.count()) === 0,
    'micrófono cerrado tras el error',
    5000,
  );
  ok(true, 'tras el error el micrófono queda cerrado y no hay barra');
  await win.screenshot({ path: join(shots, '5-sin-motor.png') });
  await win.evaluate(() => window.omni.app.setPrefs({ voiceBackend: 'auto' }));

  // 7 ------------------------------------------------------------ permission denied
  await win.evaluate(() => {
    window.__denyMic = true;
    window.__voice = [];
  });
  // The toast of step 6 may cover the button: click it from the keyboard.
  await talk.focus();
  await win.keyboard.press('Enter');
  await until(
    async () => /permiso para usar el micrófono/.test((await toasts()).join(' ')),
    'aviso sin permiso',
    10_000,
  );
  ok(true, 'sin permiso del micrófono, el aviso lo dice');
  ok((await events()).length === 0, 'sin permiso no se empieza ninguna sesión en main');
  await win.screenshot({ path: join(shots, '6-sin-permiso.png') });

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
} finally {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
