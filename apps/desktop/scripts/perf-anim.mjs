// Frame budget of the app's own animations (F5.5.2 of docs/rediseno/README.md).
//
//   node scripts/perf-anim.mjs            run the 8 scenarios on the built app, print a table,
//                                         write docs/rediseno/base/perf-anim.json and exit 1
//                                         when a scenario has more than 5 % of frames over 20 ms
//   node scripts/perf-anim.mjs --reduce   the same with "Reducir animaciones" on (a baseline:
//                                         what the same actions cost without the motion)
//   node scripts/perf-anim.mjs --out <f>  write the JSON somewhere else
//
// Run `pnpm --filter @omni/desktop build` first. The app gets its own empty data folder
// (OMNI_HOME) and a small sample project, so it never touches the user's Zinarix. Every frame
// is timed inside the page with requestAnimationFrame while a scenario runs; each scenario does
// its action once untimed first, so mounting a panel for the first time (xterm, Settings) is not
// counted as animation.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(appDir, '..', '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');

const argv = process.argv.slice(2);
const reduce = argv.includes('--reduce');
const outIdx = argv.indexOf('--out');
const outFile =
  outIdx >= 0
    ? argv[outIdx + 1]
    : join(repoDir, 'docs/rediseno/base', reduce ? 'perf-anim-reduce.json' : 'perf-anim.json');
/** A frame slower than this is a dropped frame (under 50 fps). */
const SLOW_MS = 20;
/** At most this share of slow frames per scenario. */
const MAX_SLOW = 0.05;

if (!existsSync(join(appDir, 'dist/main/main.js')) || !existsSync(join(appDir, 'dist/renderer'))) {
  console.error('The app is not built: run `pnpm --filter @omni/desktop build` first.');
  process.exit(2);
}

// The simulated answer: about 3000 words of headings, paragraphs, lists and code.
const words = (n, s) => Array.from({ length: n }, (_, i) => `${s}${i}`).join(' ');
let LONG = '';
for (let k = 0, count = 0; count < 3000; k++) {
  LONG += `## Sección ${k}\n\n${words(60, 'p')}.\n\n${words(40, 'q')}.\n\n`;
  LONG += `- uno ${words(6, 'a')}\n- dos ${words(6, 'b')}\n- tres ${words(6, 'c')}\n\n`;
  LONG +=
    '```ts\n' + Array.from({ length: 6 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n```\n\n';
  count = LONG.replace(/```ts|```|^## |^- /gm, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}
LONG += 'FINPERF';

const home = mkdtempSync(join(tmpdir(), 'zinarix-perf-home-'));
const proj = mkdtempSync(join(tmpdir(), 'zinarix-perf-proj-'));
writeFileSync(
  join(proj, 'a.ts'),
  Array.from({ length: 80 }, (_, i) => `export const a${i} = ${i};`).join('\n'),
);
writeFileSync(
  join(proj, 'b.md'),
  Array.from({ length: 40 }, (_, i) => `## Parte ${i}\n\nTexto ${i}.`).join('\n\n'),
);

const app = await electron.launch({
  executablePath: electronPath,
  args: ['.', proj],
  cwd: appDir,
  env: { ...process.env, OMNI_HOME: home, ZINARIX_NO_INTRO: '1' },
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

const wait = (ms) => page.waitForTimeout(ms);
/** Name the action under way, so a long frame can be told apart (see `longFrames`). */
const label = (name) =>
  page.evaluate((name) => {
    if (window.__perf) window.__perf.label = name;
  }, name);
const cmd = async (command) => {
  await label(command);
  await app.evaluate(({ BrowserWindow }, command) => {
    BrowserWindow.getAllWindows()[0].webContents.send('omni:event', { type: 'command', command });
  }, command);
};

/** Start timing frames in the page. */
const startFrames = () =>
  page.evaluate(() => {
    const w = window;
    w.__perf = { frames: [], long: [], label: '', stop: false, t0: performance.now() };
    let last = -1;
    const loop = (t) => {
      if (last >= 0) {
        w.__perf.frames.push(t - last);
        if (t - last > 50)
          w.__perf.long.push({
            ms: Math.round(t - last),
            at: Math.round(t),
            after: w.__perf.label,
          });
      }
      last = t;
      if (!w.__perf.stop) requestAnimationFrame(loop);
      else w.__perf.t1 = t;
    };
    requestAnimationFrame(loop);
    // What the page itself did in its slow frames (script, style and layout), when Chromium
    // reports it: a long gap with no long frame of its own is a pause from outside the page.
    w.__perf.loaf = [];
    try {
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          w.__perf.loaf.push({
            end: e.startTime + e.duration,
            ms: Math.round(e.duration),
            script: Math.round((e.scripts ?? []).reduce((n, x) => n + x.duration, 0)),
            styleLayout: e.styleAndLayoutStart
              ? Math.round(e.startTime + e.duration - e.styleAndLayoutStart)
              : 0,
            source:
              (e.scripts ?? []).sort((a, b) => b.duration - a.duration)[0]?.sourceFunctionName ||
              '',
          });
      });
      po.observe({ type: 'long-animation-frame', buffered: false });
      w.__perf.po = po;
    } catch {
      /* not supported */
    }
  });
/** Stop timing and get the frame durations (ms) and how long it ran. */
const stopFrames = () =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const w = window;
        w.__perf.stop = true;
        // Let the last frame land and the observer deliver its entries, then pair each long
        // gap with the long frame of the page that ended with it, if any.
        setTimeout(() => {
          for (const g of w.__perf.long) {
            const f = w.__perf.loaf.find((x) => Math.abs(x.end - g.at) < 40);
            g.page = f
              ? { ms: f.ms, script: f.script, styleLayout: f.styleLayout, source: f.source }
              : null;
            delete g.at;
          }
          w.__perf.po?.disconnect();
          resolve({ frames: w.__perf.frames, long: w.__perf.long, ms: w.__perf.t1 - w.__perf.t0 });
        }, 200);
      }),
  );

const summary = (frames, ms, long) => {
  const sorted = [...frames].sort((a, b) => a - b);
  const slow = frames.filter((f) => f > SLOW_MS).length;
  const round = (x) => Math.round(x * 10) / 10;
  return {
    frames: frames.length,
    seconds: round(ms / 1000),
    fps: round(frames.length / (ms / 1000)),
    slowFrames: slow,
    slowPct: round((slow / Math.max(1, frames.length)) * 100),
    p95Ms: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
    longestMs: round(sorted.at(-1) ?? 0),
    // Frames over 50 ms and the action that came just before each one.
    longFrames: long,
  };
};

// ---------- Start: window size, a fake AI, past the first-run guide ----------
await page.waitForSelector('.status-bar', { timeout: 60000 });
await wait(1500);
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 1440, height: 900 }),
);
// The AI answers with LONG_TEXT in 40-character pieces every 16 ms (about 60 per second).
await app.evaluate(({ ipcMain, BrowserWindow }, text) => {
  ipcMain.removeHandler('ai:chat');
  ipcMain.handle('ai:chat', async (e, requestId) => {
    const send = (event) =>
      BrowserWindow.fromWebContents(e.sender)?.webContents.send('omni:event', {
        type: 'chat',
        requestId,
        event,
      });
    send({
      type: 'start',
      provider: 'perf',
      model: 'simulado',
      conversationId: 'perf-' + requestId,
    });
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < text.length; i += 40) {
      send({ type: 'text', delta: text.slice(i, i + 40) });
      await new Promise((r) => setTimeout(r, 16));
    }
    send({ type: 'cost', usd: 0, inputTokens: 10, outputTokens: 4000, latencyMs: 300 });
  });
}, LONG);
for (let i = 0; i < 10; i++) {
  const skip = page.getByRole('button', { name: 'Saltar', exact: true });
  if (await skip.isVisible().catch(() => false)) {
    await skip.click();
    await wait(400);
  } else if (
    await page
      .locator('.onboarding-backdrop')
      .isVisible()
      .catch(() => false)
  ) {
    await page.keyboard.press('Escape');
    await wait(400);
  } else if (i > 3) break;
  else await wait(500);
}
if (reduce) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => document.documentElement.setAttribute('data-motion', 'reduce'));
}
// Two files open in the editor, the chat open, two chats.
if (
  !(await page
    .locator('.tree-row[data-path="a.ts"]')
    .isVisible()
    .catch(() => false))
)
  await cmd('view.explorer');
// A tooltip left open by the step before (the pointer rests on a button) can sit over the row:
// close it and move the pointer away first.
for (const f of ['a.ts', 'b.md']) {
  await page.keyboard.press('Escape');
  await page.mouse.move(2, 600);
  await page.locator(`.tree-row[data-path="${f}"]`).dblclick({ force: true });
}
await page.waitForSelector('.monaco-editor', { timeout: 20000 });
if (
  !(await page
    .locator('.chat-panes')
    .isVisible()
    .catch(() => false))
)
  await cmd('view.chat');
await page.waitForSelector('.chat-panes', { timeout: 20000 });
await cmd('chat.new');
await page.waitForFunction(
  () => document.querySelectorAll('[role="tab"][id^="chat-tab-"]').length >= 2,
  null,
  {
    timeout: 10000,
  },
);
await wait(1500);

/** The settle time after each action: the longest animation (--motion-long) plus margin. */
const SETTLE = 450;
const visible = (sel) =>
  page
    .locator(sel)
    .first()
    .isVisible()
    .catch(() => false);
const editorTab = (name) =>
  page.locator('.editor-area .editor-tabs [role="tab"]', { hasText: name }).first();
const chatTabs = page.locator('[role="tab"][id^="chat-tab-"]');
const plusBtn = page.locator('.chat-session:visible .chat-input .add-menu-btn').first();

const scenarios = [
  {
    id: 'paneles',
    name: 'Abrir y cerrar la barra lateral, el panel y el chat',
    async once() {
      for (const c of ['view.explorer', 'view.terminal', 'view.chat']) {
        await cmd(c);
        await wait(SETTLE);
        await cmd(c);
        await wait(SETTLE);
      }
    },
    repeat: 2,
  },
  {
    id: 'ajustes',
    name: 'Abrir y cerrar Ajustes',
    async once() {
      await cmd('app.settings');
      await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
      await wait(SETTLE);
      await label('Esc');
      await page.keyboard.press('Escape');
      await wait(SETTLE);
    },
    repeat: 3,
  },
  {
    id: 'paleta',
    name: 'Abrir la paleta de comandos',
    async once() {
      await cmd('palette');
      await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
      await wait(SETTLE);
      await label('Esc');
      await page.keyboard.press('Escape');
      await wait(SETTLE);
    },
    repeat: 3,
  },
  {
    id: 'pestanas-editor',
    name: 'Cambiar de pestaña de editor',
    async once() {
      await label('a.ts');
      await editorTab('a.ts').click();
      await wait(SETTLE);
      await label('b.md');
      await editorTab('b.md').click();
      await wait(SETTLE);
    },
    repeat: 3,
  },
  {
    id: 'cambio-chat',
    name: 'Cambiar de chat',
    async once() {
      await label('chat 1');
      await chatTabs.nth(0).click();
      await wait(SETTLE);
      await label('chat 2');
      await chatTabs.nth(1).click();
      await wait(SETTLE);
    },
    repeat: 3,
  },
  {
    id: 'avisos',
    name: 'Mostrar 3 avisos',
    async once() {
      // Each toggle of inline completions shows a notice ("on" / "off").
      for (let i = 0; i < 3; i++) {
        await cmd('ai.toggleInline');
        await wait(150);
      }
      await wait(1200);
    },
    // An even number of rounds leaves the preference as it was (3 toggles per round).
    repeat: 1,
  },
  {
    id: 'menu-mas',
    name: 'Abrir el menú "+"',
    async once() {
      await label('+');
      await plusBtn.click();
      await page.waitForSelector('.ui-menu.add-menu', { timeout: 5000 });
      await wait(SETTLE);
      await label('Esc');
      await page.keyboard.press('Escape');
      await wait(SETTLE);
    },
    repeat: 3,
  },
  {
    id: 'respuesta-3000',
    name: 'Respuesta simulada de 3000 palabras',
    async once() {
      const box = page.locator('.chat-session:visible .chat-input textarea').first();
      await box.fill('respuesta larga');
      await label('respuesta');
      await box.press('Enter');
      // The turn is over when the last word arrived and the streaming caret has faded out.
      await page.waitForFunction(
        () => {
          const s = [...document.querySelectorAll('.chat-session')].find((n) => n.offsetParent);
          const text = s?.querySelector('.chat-scroll')?.textContent ?? '';
          return text.includes('FINPERF') && !s.querySelector('.md-streaming, .md-caret-out');
        },
        null,
        { timeout: 120000 },
      );
      await wait(SETTLE);
    },
    repeat: 1,
    // The answer is long: no untimed warm-up (it would only add a second answer).
    warm: false,
  },
];

const results = [];
for (const s of scenarios) {
  try {
    if (s.warm !== false) await s.once();
    await wait(300);
    await startFrames();
    for (let i = 0; i < s.repeat; i++) await s.once();
    const { frames, ms, long } = await stopFrames();
    const r = { id: s.id, name: s.name, ...summary(frames, ms, long) };
    r.ok = r.slowFrames / Math.max(1, r.frames) <= MAX_SLOW;
    results.push(r);
  } catch (e) {
    results.push({
      id: s.id,
      name: s.name,
      ok: false,
      error: String(e?.message ?? e).split('\n')[0],
    });
    await page.keyboard.press('Escape').catch(() => {});
  }
  const r = results.at(-1);
  console.log(
    r.error
      ? `XX  ${r.name}: ${r.error}`
      : `${r.ok ? 'OK ' : 'XX '} ${r.name.padEnd(52)} ${String(r.fps).padStart(6)} fps  ` +
          `${String(r.slowPct).padStart(5)} % > ${SLOW_MS} ms (${r.slowFrames}/${r.frames})  ` +
          `máx ${r.longestMs} ms` +
          (r.longFrames.length
            ? `  [${r.longFrames.map((f) => `${f.ms} ms tras ${f.after}${f.page ? ` (página ${f.page.ms}: js ${f.page.script}, estilo ${f.page.styleLayout})` : ' (fuera de la página)'}`).join(', ')}]`
            : ''),
  );
}
await visible('.status-bar'); // keep the page alive until here

let commit = null;
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir })
    .toString()
    .trim();
} catch {
  /* not a git checkout */
}
const ok = results.every((r) => r.ok);
const report = {
  task: 'F5.5.2',
  date: new Date().toISOString(),
  commit,
  reduceMotion: reduce,
  machine: { cpu: cpus()[0]?.model?.trim(), cores: cpus().length, platform: process.platform },
  window: '1440×900',
  slowFrameMs: SLOW_MS,
  maxSlowPct: MAX_SLOW * 100,
  ok,
  scenarios: results,
  pageErrors: errors,
};
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(
  `\n${ok ? 'Todo dentro del umbral' : 'Hay escenarios fuera del umbral'} → ${relative(process.cwd(), outFile)}`,
);
if (errors.length) console.log('Errores en la página:', errors);

await app.evaluate(({ app }) => setTimeout(() => app.exit(0), 50)).catch(() => {});
await app.close().catch(() => {});
for (const d of [home, proj]) rmSync(d, { recursive: true, force: true, maxRetries: 3 });
process.exit(ok ? 0 : 1);
