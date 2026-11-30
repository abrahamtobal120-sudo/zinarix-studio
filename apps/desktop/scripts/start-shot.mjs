// First run, checked with the keyboard alone: the questionnaire (every step says "Paso N de 7",
// the focus lands on the title of each new step, the option cards move with the arrows), then
// the welcome guide of a computer with no AI connected, and "what's new". Screenshots of each.
// Usage: node scripts/start-shot.mjs [output folder]   (build first: node build.mjs && npx vite build)
import { _electron as electron } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? tmpdir();
const home = mkdtempSync(join(tmpdir(), 'zs-start-'));
const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.'],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
let failed = 0;
const ok = (cond, msg) => {
  console.log(cond ? 'ok  ' : 'FAIL', msg);
  if (!cond) failed++;
};
/** What has the focus: tag, role, text, checked, and the step its aria-describedby says. */
const focused = () =>
  win.evaluate(() => {
    const a = document.activeElement;
    const said = a?.getAttribute('aria-describedby');
    return {
      tag: a?.tagName,
      role: a?.getAttribute('role'),
      checked: a?.getAttribute('aria-checked'),
      text: (a?.textContent ?? '').trim(),
      step: said ? (document.getElementById(said)?.textContent ?? '') : '',
    };
  });
/** Tab until the focus is on the button with this text (the modal keeps Tab inside). */
const tabTo = async (text) => {
  for (let i = 0; i < 20; i++) {
    if ((await focused()).text === text) return true;
    await win.keyboard.press('Tab');
  }
  return false;
};

// 1. The questionnaire, with the keyboard alone.
const quiz = win.locator('.onboarding.quiz');
await quiz.waitFor({ timeout: 20000 });
await win.waitForTimeout(600);
await win.screenshot({ path: join(out, 'quiz-1.png') });
ok(
  (await win.locator('.onboarding [role="progressbar"]').getAttribute('aria-label')) ===
    'Paso 1 de 7',
  'el progreso es un ProgressBar "Paso 1 de 7"',
);
ok(await tabTo('Empezar'), 'Tab llega a "Empezar"');
await win.keyboard.press('Enter');
let f = await focused();
ok(f.tag === 'H2' && f.step === 'Paso 2 de 7', `el foco va al título del paso 2 (${f.text})`);
await win.keyboard.press('Enter');
ok((await focused()).tag === 'H2', 'Enter sin nada elegido no avanza');
// Pick two uses: Tab to the first, Space; Tab, Space.
await win.keyboard.press('Tab');
await win.keyboard.press('Space');
await win.keyboard.press('Tab');
await win.keyboard.press('Space');
f = await focused();
ok(f.role === 'checkbox' && f.checked === 'true', 'Espacio marca una casilla');
await win.screenshot({ path: join(out, 'quiz-2.png') });
ok(await tabTo('Siguiente'), 'Tab llega a "Siguiente"');
await win.keyboard.press('Enter');
for (let step = 3; step <= 6; step++) {
  f = await focused();
  ok(f.tag === 'H2' && f.step === `Paso ${step} de 7`, `paso ${step}: foco en "${f.text}"`);
  await win.keyboard.press('Tab');
  const before = await focused();
  ok(
    before.role === 'radio' && before.checked === 'true',
    `paso ${step}: Tab entra en la opción elegida`,
  );
  await win.keyboard.press('ArrowRight');
  const after = await focused();
  ok(
    after.role === 'radio' && after.checked === 'true' && after.text !== before.text,
    `paso ${step}: → elige "${after.text.slice(0, 30)}"`,
  );
  if (step === 3) await win.screenshot({ path: join(out, 'quiz-3.png') });
  ok(await tabTo('Siguiente'), `paso ${step}: Tab llega a "Siguiente"`);
  await win.keyboard.press('Enter');
}
f = await focused();
ok(f.tag === 'H2' && f.step === 'Paso 7 de 7', 'paso 7: el resumen');
await win.screenshot({ path: join(out, 'quiz-7.png') });
await win.keyboard.press('Enter');
await quiz.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
ok((await quiz.count()) === 0, 'Enter en el resumen termina el cuestionario');
const profile = await win.evaluate(() => JSON.parse(localStorage.getItem('zs.profile') ?? 'null'));
ok(profile?.answers?.uses?.length === 2, `quedó guardado (${profile?.answers?.uses?.join(', ')})`);

// 2. The welcome guide: a computer with no AI connected (no models, no default model).
await app.evaluate(({ ipcMain }) => {
  for (const ch of ['ai:models', 'ai:settings']) {
    const orig = ipcMain._invokeHandlers.get(ch);
    ipcMain.removeHandler(ch);
    ipcMain.handle(ch, async (e, ...a) => {
      const v = await orig(e, ...a);
      return ch === 'ai:models' ? { ...v, models: [] } : { ...v, defaultModel: null };
    });
  }
});
await win.evaluate(() => localStorage.removeItem('zs.onboarded'));
await win.reload();
const welcome = win.locator('.onboarding:not(.quiz)');
await welcome.waitFor({ timeout: 20000 });
await win.waitForTimeout(600);
ok((await win.locator('.onboarding.quiz').count()) === 0, 'el cuestionario no vuelve a salir');
await win.screenshot({ path: join(out, 'welcome-1.png') });
ok(
  (await win.locator('.onboarding [role="progressbar"]').getAttribute('aria-label')) ===
    'Paso 1 de 4',
  'la bienvenida dice "Paso 1 de 4"',
);
for (let step = 2; step <= 4; step++) {
  ok(
    await tabTo(step === 2 ? 'Empezar' : 'Siguiente'),
    `bienvenida: Tab al botón para el paso ${step}`,
  );
  await win.keyboard.press('Enter');
  f = await focused();
  ok(
    /^H[12]$/.test(f.tag) && f.step === `Paso ${step} de 4`,
    `bienvenida paso ${step}: foco en "${f.text}"`,
  );
  await win.screenshot({ path: join(out, `welcome-${step}.png`) });
}
await win.keyboard.press('Escape');
await welcome.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
ok((await welcome.count()) === 0, 'Esc cierra la bienvenida');

// 3. What's new and the plan panel.
const command = (c) =>
  app.evaluate(
    ({ BrowserWindow }, command) =>
      BrowserWindow.getAllWindows()[0].webContents.send('omni:event', { type: 'command', command }),
    c,
  );
await command('app.whatsNew');
await win.waitForSelector('.plan-panel.news', { timeout: 5000 });
await win.waitForTimeout(400);
await win.screenshot({ path: join(out, 'news.png') });
await win.keyboard.press('Escape');
await command('license.open');
await win.waitForSelector('.plan-panel', { timeout: 5000 });
await win.waitForTimeout(400);
await win.screenshot({ path: join(out, 'license.png') });
await win.keyboard.press('Escape');

console.log('errors:', errors.length ? errors : 'none');
await app.close();
if (failed || errors.length) process.exit(1);
