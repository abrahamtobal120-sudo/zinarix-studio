// End-to-end check of Video Studio in the real Electron app: pnpm build, then
// `node scripts/video-e2e.mjs [screenshot folder]` from apps/desktop (DBG=1 prints the timeline).
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? join(tmpdir(), 'zvs-shots');
mkdirSync(out, { recursive: true });
const exe = process.platform === 'win32' ? '.exe' : '';
const ff = join(process.cwd(), `node_modules/ffmpeg-static/ffmpeg${exe}`);
const ffprobe = join(
  process.cwd(),
  `node_modules/ffprobe-static/bin/${process.platform}/${process.arch}/ffprobe${exe}`,
);
const ws = mkdtempSync(join(tmpdir(), 'zvs-ws-'));
execFileSync(ff, [
  '-hide_banner',
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=1280x720:rate=30:duration=8',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=330:duration=8',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  '-shortest',
  join(ws, 'sample.mp4'),
]);
execFileSync(ff, [
  '-hide_banner',
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=220:duration=6',
  '-c:a',
  'libmp3lame',
  join(ws, 'music.mp3'),
]);

const app = await electron.launch({
  executablePath: join(
    process.cwd(),
    'node_modules/electron/dist',
    process.platform === 'win32'
      ? 'electron.exe'
      : process.platform === 'darwin'
        ? 'Electron.app/Contents/MacOS/Electron'
        : 'electron',
  ),
  args: ['.', ws],
  env: {
    ...process.env,
    OMNI_HOME: mkdtempSync(join(tmpdir(), 'omni-e2e-')),
    OMNI_NO_KEYCHAIN: '1',
  },
});
const logs = [];
app.process().stderr.on('data', (d) => logs.push('MAIN: ' + d));
const win = await app.firstWindow();
win.on(
  'console',
  (m) => (m.type() === 'error' || m.type() === 'warning') && logs.push(`${m.type()}: ${m.text()}`),
);
win.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
await win.setViewportSize?.({ width: 1440, height: 900 });
await win.waitForTimeout(2500);
const shot = (n) => win.screenshot({ path: join(out, `${n}.png`) });
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const clips = () =>
  win.$$eval('.vs-clip', (els) =>
    els
      .map(
        (e) =>
          `${e.style.left}/${e.style.width} ${e.title} ${e.className.includes('selected') ? '*' : ''}`,
      )
      .join(' | '),
  );
const dbg = async (label) =>
  process.env.DBG &&
  console.log('  ', label, await clips(), await win.locator('.vs-timecode b').textContent());

// Mock the save dialogs in main.
const exportPath = join(ws, 'export.mp4');
const projPath = join(ws, 'demo.zvproj');
await app.evaluate(
  ({ dialog }, paths) => {
    dialog.showSaveDialog = async (_w, o) => ({
      canceled: false,
      filePath: (o ?? _w).title?.includes('proyecto') ? paths.proj : paths.exp,
    });
  },
  { exp: exportPath, proj: projPath },
);

// A fresh profile may greet with the onboarding: close it.
if (await win.locator('.onboarding-backdrop').count()) await win.keyboard.press('Escape');
await win.evaluate(() => document.querySelector('.onboarding-backdrop')?.remove());

// 1. Explorer double-click on a video opens the studio with the clip on the timeline.
await win.locator('.tree-row', { hasText: 'sample.mp4' }).first().dblclick();
await win.waitForSelector('.vs-root.vs-in', { timeout: 8000 });
await win.waitForSelector('.vs-clip', { timeout: 15000 });
check('explorer opens studio with clip', (await win.locator('.vs-clip').count()) === 1);
await win.waitForTimeout(2500);
await shot('1-opened');

// 2. Playback draws real frames.
await win.keyboard.press('Space');
await win.waitForTimeout(1500);
await win.keyboard.press('Space');
await win.waitForTimeout(600);
const ph = await win.locator('.vs-timecode b').textContent();
check('playhead advanced', ph !== '00:00:00:00', ph);
const lit = await win.evaluate(() => {
  const c = document.querySelector('.vs-canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4 * 97) sum += d[i] + d[i + 1] + d[i + 2];
  return sum;
});
check('viewer shows a frame (not black)', lit > 1000, String(lit));
await shot('2-playing');

// 3. Split at 2 s, delete the left part with ripple.
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Home');
for (let i = 0; i < 60; i++) await win.keyboard.press('ArrowRight');
check('arrows step frames', (await win.locator('.vs-timecode b').textContent()) === '00:00:02:00');
// Nothing selected: S splits every clip under the playhead.
await win.evaluate(() =>
  document.querySelector('.vs-lane')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
);
await win.keyboard.press('Home');
for (let i = 0; i < 60; i++) await win.keyboard.press('ArrowRight');
await dbg('before split');
await win.keyboard.press('s');
await win.waitForTimeout(300);
await dbg('after split');
check('split makes 2 clips', (await win.locator('.vs-clip').count()) === 2);
await win
  .locator('.vs-clip')
  .first()
  .click({ position: { x: 20, y: 30 } });
await dbg('after select');
await win.keyboard.press('Shift+Delete');
await win.waitForTimeout(100);
await dbg('after ripple');
await win.waitForTimeout(300);
const left = await win
  .locator('.vs-clip')
  .first()
  .evaluate((e) => e.style.left);
check(
  'ripple delete leaves 1 clip at 0',
  (await win.locator('.vs-clip').count()) === 1 && left === '0px',
  left,
);

// 4. Undo / redo.
await win.keyboard.press('Control+z');
await win.waitForTimeout(200);
check('undo brings it back', (await win.locator('.vs-clip').count()) === 2);
await win.keyboard.press('Control+Shift+z');
await win.waitForTimeout(200);
check('redo removes it again', (await win.locator('.vs-clip').count()) === 1);

// 5. Marker, in/out.
await win.keyboard.press('m');
check('marker added', (await win.locator('.vs-marker').count()) === 1);
await shot('3-edited');

// 5b. Inspector: scale to 50 % (corner goes black) and 2× speed (clip half as long); undo both.
await win.locator('.vs-clip').first().click();
await win.waitForSelector('#vs-ts', { timeout: 3000 });
const corner = () =>
  win.evaluate(() => {
    const c = document.querySelector('.vs-canvas');
    const d = c.getContext('2d').getImageData(2, 2, 1, 1).data;
    return d[0] + d[1] + d[2];
  });
const cornerBefore = await corner();
await win.locator('.vs-prop-block:has(#vs-ts) .vs-num-input').fill('50');
await win.waitForTimeout(300);
const cornerAfter = await corner();
check(
  'scale 50 % shrinks the picture',
  cornerBefore > 30 && cornerAfter < 10,
  `${cornerBefore} → ${cornerAfter}`,
);
const w0 = await win
  .locator('.vs-clip')
  .first()
  .evaluate((e) => e.getBoundingClientRect().width);
await win.locator('.vs-chip', { hasText: /^2×$/ }).click();
await win.waitForTimeout(200);
const w1 = await win
  .locator('.vs-clip')
  .first()
  .evaluate((e) => e.getBoundingClientRect().width);
check('2× speed halves the clip', Math.abs(w1 - w0 / 2) < 3, `${w0} → ${w1}`);
await shot('3b-inspector');
await win.locator('.vs-clip').first().click();
await win.keyboard.press('Control+z');
await win.keyboard.press('Control+z');
await win.waitForTimeout(200);
const w2 = await win
  .locator('.vs-clip')
  .first()
  .evaluate((e) => e.getBoundingClientRect().width);
check('undo restores speed', Math.abs(w2 - w0) < 3, `${w2}`);

// 5c. Keyframes: scale key at 0 (100 %), another 30 frames later at 50 %; the preview follows.
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Home');
await win.locator('.vs-prop-block:has(#vs-ts) .vs-key').click();
await win.evaluate(() => document.activeElement?.blur());
for (let i = 0; i < 30; i++) await win.keyboard.press('ArrowRight');
await win.locator('.vs-prop-block:has(#vs-ts) .vs-num-input').fill('50');
await win.waitForTimeout(300);
check('two keyframes on the clip', (await win.locator('.vs-clip .vs-kf').count()) === 2);
const cornerKeyEnd = await corner();
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Home');
await win.waitForTimeout(400);
const cornerKeyStart = await corner();
check(
  'keyframed scale animates the preview',
  cornerKeyStart > 30 && cornerKeyEnd < 10,
  `${cornerKeyStart} → ${cornerKeyEnd}`,
);
await shot('3c-keyframes');
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Control+z');
await win.keyboard.press('Control+z');
await win.waitForTimeout(200);
check('undo removes the keyframes', (await win.locator('.vs-clip .vs-kf').count()) === 0);
// Esc with a clip selected only clears the selection.
await win.keyboard.press('Escape');
await win.waitForTimeout(150);
check('esc clears the selection first', (await win.locator('.vs-clip.selected').count()) === 0);

// 5d. F6.4.1: alternative text. Without one the card warns and the names are the file name;
// written in the Inspector (clip or library card), it names the card and the viewer.
const ALT = 'Barras de colores de prueba con un tono';
const canvasName = () => win.locator('.vs-canvas').getAttribute('aria-label');
const cardName = () => win.locator('.vs-card').first().getAttribute('aria-label');
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Home');
await win.waitForTimeout(200);
check(
  'no alt: card warns, names are the file name',
  (await win.locator('.vs-card .vs-noalt').count()) === 1 &&
    (await cardName()) === 'sample.mp4' &&
    (await canvasName()) === 'sample.mp4',
  `${await cardName()} / ${await canvasName()}`,
);
await win.locator('.vs-clip').first().click();
await win.waitForSelector('#vs-alt', { timeout: 3000 });
await win.locator('#vs-alt').fill(ALT);
await win.locator('#vs-desc').fill('Barras de colores, un reloj que avanza y un tono de 330 Hz.');
await win.waitForTimeout(200);
check(
  'alt names the card and the viewer',
  (await win.locator('.vs-card .vs-noalt').count()) === 0 &&
    (await cardName()) === ALT &&
    (await win.locator('.vs-canvas').getAttribute('role')) === 'img' &&
    (await canvasName()) === ALT,
  `${await cardName()} / ${await canvasName()}`,
);
await shot('3d-alt-inspector');
// Choosing the card (no clip selected) shows the file in the Inspector with the same texts.
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Escape');
await win.locator('.vs-card').first().focus();
await win.keyboard.press(' ');
await win.waitForTimeout(200);
check(
  'space on a card shows the file in the Inspector',
  (await win.locator('.vs-card[aria-current="true"]').count()) === 1 &&
    (await win.locator('#vs-alt').inputValue()) === ALT,
);
await shot('3e-alt-card');
await win.evaluate(() => document.activeElement?.blur());

// 5e. F6.4.3: the timeline without a mouse. Tab enters the clips once and leaves; on a clip S
// splits, the arrows go to the other half, Enter chooses it, Alt+arrows move it and change its
// track, [ and ] trim it to the playhead (moved with its slider), Delete deletes it and the focus
// goes to the clip left. Every step is announced; Ctrl+Z undoes them all.
const said = async () => {
  await win.waitForTimeout(650);
  return win.locator('[data-announce="polite"]').textContent();
};
const active = () =>
  win.evaluate(() => {
    const a = document.activeElement;
    return {
      clip: !!a?.matches?.('.vs-clip'),
      slider: a?.getAttribute?.('aria-label') ?? '',
      name: a?.getAttribute?.('aria-label') ?? '',
      left: a?.style?.left ?? '',
      width: a?.style?.width ?? '',
      track: a?.closest?.('.vs-lane')?.getAttribute('data-track') ?? '',
    };
  });
/** Presses Tab (or Shift+Tab) until the focus is on what `test` wants; the number of presses, or -1. */
const tabTo = async (test, back = false, max = 60) => {
  for (let i = 1; i <= max; i++) {
    await win.keyboard.press(back ? 'Shift+Tab' : 'Tab');
    if (test(await active())) return i;
  }
  return -1;
};
const onPlayhead = (a) => a.slider === 'Cabezal de reproducción';
// (No Esc here: with nothing chosen it closes the studio.)
await win.evaluate(() => document.activeElement?.blur());
check(
  'kb: the timeline is a named application with key help',
  (await win.locator('.vs-tl-scroll[role="application"]').getAttribute('aria-label')) ===
    'Clips de la línea de tiempo' &&
    /Alt\+/.test(
      await win.evaluate(
        () =>
          document.getElementById(
            document.querySelector('.vs-tl-scroll').getAttribute('aria-describedby'),
          )?.textContent ?? '',
      ),
    ),
);
await win.locator('.vs-tools button').first().focus();
const toClip = await tabTo((a) => a.clip);
const clip0 = await active();
check(
  'kb: Tab reaches the clip, named with its track and times',
  toClip > 0 && /^Clip sample\.mp4, pista V1, de 00:00 a 00:06$/.test(clip0.name),
  `${toClip} tabs · ${clip0.name}`,
);
await win.keyboard.press('Tab');
check('kb: the next Tab leaves the clips', !(await active()).clip);
// The playhead slider: Home, then two seconds with Shift+→.
const toPh = (await tabTo(onPlayhead, false)) > 0 || (await tabTo(onPlayhead, true)) > 0;
await win.keyboard.press('Home');
await win.keyboard.press('Shift+ArrowRight');
await win.keyboard.press('Shift+ArrowRight');
check(
  'kb: the playhead slider moves by seconds',
  toPh && (await win.locator('.vs-timecode b').textContent()) === '00:00:02:00',
  await win.locator('.vs-timecode b').textContent(),
);
check('kb: Shift+Tab goes back to the clip', (await tabTo((a) => a.clip, true)) > 0);
await win.keyboard.press('Enter');
check('kb: Enter chooses the clip', (await win.locator('.vs-clip.selected').count()) === 1);
await win.keyboard.press('s');
await win.waitForTimeout(200);
check(
  'kb: S splits the focused clip',
  (await win.locator('.vs-clip').count()) === 2 && /Dividido en 00:02/.test(await said()),
);
await win.keyboard.press('ArrowRight');
const right = await active();
check('kb: → goes to the next clip', right.clip && /de 00:02 a 00:06/.test(right.name), right.name);
await win.keyboard.press('Enter');
await win.keyboard.press('Alt+ArrowRight');
await win.keyboard.press('Alt+Shift+ArrowRight');
const moved = await active();
check(
  'kb: Alt+→ moves it a frame, Alt+Shift+→ a second, and says where',
  moved.clip && /de 00:03,03 a /.test(moved.name) && /Movido a 00:03,03/.test(await said()),
  `${moved.name} · ${await said()}`,
);
await win.keyboard.press('Alt+ArrowUp');
await win.waitForTimeout(200);
const up = await active();
check(
  'kb: Alt+↑ moves it to the track above and keeps the focus',
  up.clip && up.track !== moved.track && /pista V2/.test(up.name) && /pista V2/.test(await said()),
  up.name,
);
// Trim: the playhead to 5 s and back to the clip, ] trims the end; to 4 s, [ trims the start.
await tabTo(onPlayhead);
await win.keyboard.press('Shift+ArrowRight');
await win.keyboard.press('Shift+ArrowRight');
await win.keyboard.press('Shift+ArrowRight');
await tabTo((a) => a.clip, true);
await win.keyboard.press(']');
const endTrim = await active();
check(
  '] trims the end to the playhead',
  /de 00:03,03 a 00:05$/.test(endTrim.name) && /Final recortado a 00:05/.test(await said()),
  endTrim.name,
);
await tabTo(onPlayhead);
await win.keyboard.press('Shift+ArrowLeft');
await tabTo((a) => a.clip, true);
await win.keyboard.press('[');
const startTrim = await active();
check(
  '[ trims the start to the playhead',
  /de 00:04 a 00:05$/.test(startTrim.name) && /Inicio recortado a 00:04/.test(await said()),
  startTrim.name,
);
await shot('3f-keyboard-timeline');
// Shift+F10 opens its menu; Esc closes it and the focus comes back.
await win.keyboard.press('Shift+F10');
await win.waitForTimeout(200);
const menuOpen = (await win.locator('#ui-portal .ui-menu[data-state="open"]').count()) === 1;
await win.keyboard.press('Escape');
await win.waitForTimeout(200);
check('kb: Shift+F10 opens the clip menu', menuOpen && (await active()).clip);
await win.keyboard.press('Delete');
await win.waitForTimeout(300);
const afterDel = await active();
check(
  'kb: Delete deletes it and the focus goes to the clip left',
  (await win.locator('.vs-clip').count()) === 1 &&
    afterDel.clip &&
    /Clips borrados: 1/.test(await said()),
  afterDel.name,
);
for (let i = 0; i < 7; i++) await win.keyboard.press('Control+z');
await win.waitForTimeout(300);
check(
  'kb: Ctrl+Z undoes the 7 steps',
  (await win.locator('.vs-clip').count()) === 1 &&
    /de 00:00 a 00:06$/.test(
      (await win.locator('.vs-clip').first().getAttribute('aria-label')) ?? '',
    ),
  await clips(),
);
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Home');

// 6. Export (dialog mocked) and wait for the job.
await win.keyboard.press('Control+e');
// The studio's dialogs are ui/Modal (layer="studio"), mounted inside .vs-root.
const DIALOG = '.vs-root [role="dialog"]';
await win.waitForSelector(DIALOG, { timeout: 3000 });
await shot('4-export-dialog');
await win.locator('.vs-presets button', { hasText: 'Web' }).click();
await win.locator(`${DIALOG} .ui-modal-foot .ui-btn-primary`).click();
await win.waitForSelector('.vs-job', { timeout: 5000 });
await win.waitForTimeout(800);
await shot('5-rendering');
await win.waitForSelector('.vs-job-done', { timeout: 60000 }).catch(() => undefined);
const ok = existsSync(exportPath);
let dur = '';
if (ok)
  dur = execFileSync(ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    exportPath,
  ])
    .toString()
    .trim();
check(
  'export produced MP4',
  ok && Math.abs(Number(dur) - 6) < 0.2,
  `${dur}s ${ok ? statSync(exportPath).size : 0} bytes`,
);
await shot('6-exported');

// 7. Save with Ctrl+S (goes through the app menu → studio).
await win.keyboard.press('Control+s');
await win.waitForTimeout(1200);
if (process.env.DBG)
  console.log('   toast after ctrl+s:', await win.locator('.ui-toast-text').allTextContents());
check('project saved', existsSync(projPath));
const stored = existsSync(projPath) ? JSON.parse(readFileSync(projPath, 'utf8')) : null;
check(
  'alt and description saved in the .zvproj',
  stored?.media?.[0]?.alt === ALT &&
    /^Barras de colores, un reloj/.test(stored?.media?.[0]?.description),
);

// 8. Starting the export opened the render queue (a dialog). Esc closes it first, then the
// studio; Ctrl+Shift+V reopens.
const queueOpen = (await win.locator(DIALOG).count()) > 0;
check('starting the export opens the render queue', queueOpen);
if (queueOpen) {
  await win.keyboard.press('Escape');
  await win.waitForTimeout(400);
  check('esc closes the render queue first', !(await win.locator(DIALOG).count()));
  check('studio still open after that', (await win.locator('.vs-root.vs-in').count()) === 1);
}
await win.keyboard.press('Escape');
await win.waitForTimeout(400);
check('esc closes studio', !(await win.locator('.vs-root.vs-in').count()));
await shot('7-closed');
await win.keyboard.press('Control+Shift+V');
await win.waitForTimeout(500);
check('ctrl+shift+v reopens', (await win.locator('.vs-root.vs-in').count()) === 1);
await shot('8-reopened');

// 9. Layout: nothing spills out of the window, at a normal and at a small size.
const layoutCheck = async (label) => {
  const r = await win.evaluate(() => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    const bottom = box('.vs-bottom');
    const top = box('.vs-top');
    const center = box('.vs-center');
    return {
      timelineInside: !!bottom && bottom.bottom <= H + 1 && bottom.height >= 140,
      topFits: !!top && document.querySelector('.vs-top').scrollWidth <= W + 1,
      viewerRoom: !!center && center.width >= 300 && center.height >= 200,
    };
  });
  check(`layout ${label}`, r.timelineInside && r.topFits && r.viewerRoom, JSON.stringify(r));
};
await layoutCheck('1440x900');
await win.setViewportSize?.({ width: 820, height: 600 });
await win.waitForTimeout(500);
await layoutCheck('820x600');
await shot('9-small-window');
await win.setViewportSize?.({ width: 1440, height: 900 });

// 10. F6.4.1: close the studio and open the saved project from the explorer: the texts are back.
await win.keyboard.press('Escape');
await win.waitForTimeout(400);
await win.locator('.tree-row', { hasText: 'demo.zvproj' }).first().dblclick();
await win.waitForSelector('.vs-root.vs-in', { timeout: 8000 });
await win.waitForSelector('.vs-card', { timeout: 8000 });
await win.waitForTimeout(500);
await win
  .locator('.vs-card')
  .first()
  .click({ position: { x: 10, y: 10 } });
await win.waitForSelector('#vs-alt', { timeout: 3000 });
check(
  'alt and description survive closing and opening',
  (await cardName()) === ALT &&
    (await win.locator('#vs-alt').inputValue()) === ALT &&
    /^Barras de colores, un reloj/.test(await win.locator('#vs-desc').inputValue()),
  String(await cardName()),
);
await shot('10-reopened-project');

// 11. F6.4.2: a copy of the project with a transcript and no alternative text. Export shows
// the Accessibility part (captions start "burned" with prefs.captionsDefault off), warns about
// the missing text with a button that leads to the field, and "Pista que se puede apagar" gives
// an MP4 with a mov_text stream plus the description files.
await win.keyboard.press('Escape');
await win.waitForTimeout(400);
const capsPath = join(ws, 'caps.zvproj');
{
  const p = JSON.parse(readFileSync(projPath, 'utf8'));
  const m = p.media[0];
  delete m.alt;
  p.transcripts = {
    [m.id]: {
      engine: 'test',
      lang: 'es',
      at: 0,
      words: [
        { s: 0.5, e: 0.9, w: 'Hola' },
        { s: 1.0, e: 1.2, w: 'a' },
        { s: 1.3, e: 1.9, w: 'todos.' },
        { s: 3.0, e: 3.4, w: 'Esto' },
        { s: 3.5, e: 3.7, w: 'es' },
        { s: 3.8, e: 4.0, w: 'una' },
        { s: 4.1, e: 4.8, w: 'prueba' },
      ],
    },
  };
  writeFileSync(capsPath, JSON.stringify(p));
}
await win.waitForSelector('.tree-row:has-text("caps.zvproj")', { timeout: 8000 });
await win.locator('.tree-row', { hasText: 'caps.zvproj' }).first().dblclick();
await win.waitForSelector('.vs-root.vs-in', { timeout: 8000 });
await win.waitForSelector('.vs-clip', { timeout: 8000 });
await win.waitForTimeout(500);
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Control+e');
await win.waitForSelector(`${DIALOG} .vs-export-a11y`, { timeout: 3000 });
const capSelect = win.locator(`${DIALOG} .vs-export-a11y select`);
check(
  'export has an Accessibility part, captions start burned',
  (await capSelect.inputValue()) === 'burn' &&
    (await capSelect.locator('option').count()) === 4 &&
    (await win.locator(`${DIALOG} .vs-export-a11y input[type="checkbox"]`).isChecked()),
);
const altGap = win.locator(`${DIALOG} .vs-export-gap`, { hasText: 'sin texto alternativo' });
check('export warns about media without alternative text', (await altGap.count()) === 1);
await shot('11-export-a11y');
await altGap.locator('button').click();
await win.waitForTimeout(500);
check(
  'the warning button closes Export and focuses the alt field',
  !(await win.locator(DIALOG).count()) &&
    (await win.evaluate(() => document.activeElement?.id)) === 'vs-alt',
);
await win.evaluate(() => document.activeElement?.blur());
await win.keyboard.press('Control+e');
await win.waitForSelector(`${DIALOG} .vs-export-a11y`, { timeout: 3000 });
await win.locator(`${DIALOG} .vs-export-a11y select`).selectOption('track');
for (const f of [exportPath, exportPath.replace(/\.mp4$/, '.descripciones.vtt')])
  if (existsSync(f)) unlinkSync(f);
await win.locator(`${DIALOG} .ui-modal-foot .ui-btn-primary`).click();
// The queue still lists the export of step 6 (with its files): wait for the new MP4 itself.
for (let i = 0; i < 120 && !existsSync(exportPath); i++) await win.waitForTimeout(500);
await win.waitForTimeout(500);
await shot('11b-exported-track');
let subs = null;
if (existsSync(exportPath)) {
  const j = JSON.parse(
    execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', exportPath]).toString(),
  );
  subs = j.streams.find((s) => s.codec_type === 'subtitle') ?? null;
}
check(
  'ffprobe: the exported MP4 has a subtitle stream (mov_text)',
  subs?.codec_name === 'mov_text' && subs?.tags?.language === 'spa',
  JSON.stringify(subs?.codec_name ?? null),
);
const descVtt = exportPath.replace(/\.mp4$/, '.descripciones.vtt');
check(
  'descriptions .vtt written next to the video',
  existsSync(descVtt) &&
    /NOTE kind=descriptions/.test(readFileSync(descVtt, 'utf8')) &&
    readFileSync(descVtt, 'utf8').includes('Barras de colores, un reloj') &&
    existsSync(exportPath.replace(/\.mp4$/, '.descripciones.txt')),
);

console.log(logs.filter((l) => !/Autofill|DevTools|Electron Security/.test(l)).join('\n'));
await app.close();
