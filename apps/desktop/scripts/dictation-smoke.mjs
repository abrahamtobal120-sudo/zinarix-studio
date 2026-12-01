// Smoke of 3.1a in the real app: dictation in the chat box with a fake microphone.
// Chromium's fake audio device plays test/fixtures/dictation.wav ("Add a test for the sum
// function.") as the microphone, and whisper.cpp is a stand-in: a hard-linked copy of the dev
// Electron renamed whisper-cli.exe whose app checks the WAV it gets (16 kHz mono, length, peak)
// and writes the text (Smart App Control lets that copy run; a new exe would be blocked).
// 1. The 🎤 button: click → microphone open (red dot, time, level) → click → the text lands
//    in the box; whisper got a 16 kHz mono WAV with the fake microphone's sound.
// 2. Hold Ctrl+Space: the text goes at the caret, after what was typed.
// 3. Cancel (× and Esc): nothing is transcribed, the box is unchanged.
// 4. A tap of Ctrl+Space (under 0.3 s) sends nothing.
// 5. No engine (whisper missing, 100 % local): a toast says what to install.
// 6. Microphone permission denied: a toast says so.
// Screenshots in %TEMP%\zs-dictation-smoke.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/dictation-smoke.mjs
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
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-dictation-smoke');
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });
const fixture = resolve('test/fixtures/dictation.wav');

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
const rate = wav.readUInt32LE(24), channels = wav.readUInt16LE(22), bits = wav.readUInt16LE(34);
let peak = 0;
for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
const info = { rate, channels, bits, seconds: (wav.length - 44) / (rate * channels * 2), peak: peak / 32768,
  lang: arg('-l'), model: arg('-m'), nt: a.includes('-nt') };
fs.appendFileSync(process.env.FAKE_WHISPER_LOG, JSON.stringify(info) + '\n');
fs.writeFileSync(arg('-of') + '.txt', info.peak > 0.02 ? '[BLANK_AUDIO]\n Add a test for the sum function.\n' : '[BLANK_AUDIO]\n');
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

const home = mkdtempSync(join(tmpdir(), 'zs-dictation-home-'));
writeFileSync(join(home, 'config.json'), JSON.stringify({ providers: {} }));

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
    `--use-file-for-fake-audio-capture=${fixture}`,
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
  // The first-run questionnaire.
  await win.keyboard.press('Escape');
  await win.evaluate(() =>
    document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove()),
  );

  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('textarea[data-chat-input]').first();
  await box.waitFor({ timeout: 30_000 });
  const mic = session.getByRole('button', { name: 'Dictar', exact: true });
  const live = session.locator('.dictation-live');
  const toasts = () => win.locator('.ui-toast, [data-sonner-toast], .toast').allInnerTexts();
  const lastToast = async () => (await toasts()).join(' | ');

  // ---------------------------------------------------------------- 1. the button
  ok(await mic.isVisible(), 'el botón «Dictar» está en la caja de mensaje');
  await mic.click();
  await until(() => live.isVisible(), 'micrófono abierto');
  // The fixture has pauses: the highest level seen while recording.
  let level = 0;
  for (let i = 0; i < 13; i++) {
    level = Math.max(
      level,
      Number(await session.locator('.dictation-meter').getAttribute('aria-valuenow')),
    );
    await sleep(200);
  }
  const time = await session.locator('.dictation-time').innerText();
  ok(level > 0, `se ve el nivel del micrófono (${level})`);
  ok(/^0:0[2-3]$/.test(time), `se ve el tiempo grabando (${time})`);
  ok(
    (await session.getByRole('status').filter({ hasText: 'Micrófono abierto' }).count()) === 1,
    'aviso accesible de micrófono abierto',
  );
  await win.screenshot({ path: join(shots, '1-grabando.png') });
  await session.getByRole('button', { name: 'Terminar el dictado' }).click();
  await until(async () => (await box.inputValue()).includes('sum function'), 'texto en la caja');
  ok(
    (await box.inputValue()) === 'Add a test for the sum function.',
    'el texto dictado queda en la caja, limpio',
  );
  ok(!(await live.isVisible()), 'el micrófono se cierra al terminar');
  let r = runs();
  ok(r.length === 1, 'whisper.cpp se llamó una vez');
  ok(
    r[0]?.rate === 16000 && r[0]?.channels === 1 && r[0]?.bits === 16,
    `whisper recibe un WAV de 16 kHz mono (${r[0]?.rate} Hz, ${r[0]?.channels} canal)`,
  );
  ok(
    r[0]?.seconds > 2 && r[0]?.seconds < 4.5,
    `con la duración grabada (${r[0]?.seconds?.toFixed(2)} s)`,
  );
  ok(r[0]?.peak > 0.05, `y el sonido del micrófono falso (pico ${r[0]?.peak?.toFixed(2)})`);
  ok(
    r[0]?.lang === 'es' && r[0]?.nt === true && r[0]?.model === model,
    'idioma de la app y el modelo',
  );
  ok(await box.evaluate((el) => document.activeElement === el), 'el foco vuelve a la caja');
  await win.screenshot({ path: join(shots, '2-texto.png') });

  // ---------------------------------------------------------------- 2. hold Ctrl+Space
  await box.fill('Por favor:');
  await box.press('End');
  await win.keyboard.down('Control');
  await win.keyboard.down('Space');
  await until(() => live.isVisible(), 'micrófono abierto con Ctrl+Espacio');
  await sleep(1500);
  await win.keyboard.up('Space');
  await win.keyboard.up('Control');
  await until(async () => (await box.inputValue()).includes('sum'), 'texto con Ctrl+Espacio');
  ok(
    (await box.inputValue()) === 'Por favor: Add a test for the sum function.',
    'manteniendo Ctrl+Espacio, el texto va donde está el cursor',
  );
  ok((await box.inputValue()).indexOf('  ') < 0, 'sin espacios dobles');
  ok(runs().length === 2, 'una transcripción más');

  // ---------------------------------------------------------------- 3. cancel
  const before = await box.inputValue();
  await mic.click();
  await until(() => live.isVisible(), 'micrófono abierto (cancelar)');
  await sleep(800);
  await session.getByRole('button', { name: 'Cancelar el dictado' }).click();
  await until(async () => !(await live.isVisible()), 'micrófono cerrado al cancelar');
  await box.click();
  await win.keyboard.down('Control');
  await win.keyboard.down('Space');
  await until(() => live.isVisible(), 'micrófono abierto (Esc)');
  await sleep(700);
  await box.press('Escape');
  await win.keyboard.up('Space');
  await win.keyboard.up('Control');
  await sleep(1200);
  ok(!(await live.isVisible()), 'Esc cierra el micrófono');
  ok(
    (await box.inputValue()) === before && runs().length === 2,
    'cancelar (× y Esc) no transcribe nada',
  );

  // ---------------------------------------------------------------- 4. a tap
  await box.click();
  await box.press('Control+Space');
  await sleep(1200);
  ok(
    runs().length === 2 && (await box.inputValue()) === before,
    'un toque de Ctrl+Espacio no manda nada',
  );
  ok(!(await live.isVisible()), 'y el micrófono queda cerrado');

  // ---------------------------------------------------------------- 5. no engine
  await app.evaluate(() => {
    process.env.__W = process.env.ZINARIX_WHISPER;
    process.env.ZINARIX_WHISPER = 'C:\\no\\existe\\whisper-cli.exe';
  });
  await mic.click();
  await until(() => live.isVisible(), 'micrófono abierto (sin motor)');
  await sleep(1000);
  await session.getByRole('button', { name: 'Terminar el dictado' }).click();
  await until(async () => /hace falta whisper\.cpp/.test(await lastToast()), 'aviso sin motor');
  const t5 = await lastToast();
  ok(
    /OpenAI o Groq/.test(t5) && !/remote method/.test(t5),
    'sin motor, el aviso dice qué instalar o conectar (sin texto técnico)',
  );
  ok((await box.inputValue()) === before && runs().length === 2, 'y no cambia la caja');
  await win.screenshot({ path: join(shots, '3-sin-motor.png') });
  await app.evaluate(() => {
    process.env.ZINARIX_WHISPER = process.env.__W;
  });

  // ---------------------------------------------------------------- 6. permission denied
  // With the fake device Chromium grants the microphone before Electron's permission handler,
  // so the refusal the system would give is faked in the page.
  await win.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await mic.click();
  await until(
    async () => /permiso para usar el micrófono/.test(await lastToast()),
    'aviso de permiso',
  );
  ok(!(await live.isVisible()), 'sin permiso, el micrófono no se abre');
  await win.screenshot({ path: join(shots, '4-sin-permiso.png') });

  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  const w = app.windows()[0];
  await w?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
