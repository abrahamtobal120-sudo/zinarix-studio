// Smoke of 3.1b in the real app: dictation in the editor (comments and Ctrl+K) with the
// project's names as whisper's prompt. Chromium's fake microphone plays
// test/fixtures/dictation.wav and whisper.cpp is a stand-in (a hard-linked copy of the dev
// Electron renamed whisper-cli.exe, which Smart App Control lets run) that logs the --prompt it
// gets and answers "Check parseInvoiceTotals here." only when that name was in the prompt
// (else "Check parse invoice totals here.", what a real whisper would write without the hint).
// 1. Ctrl+Alt+Space on an empty line: a bar says the microphone is open; Ctrl+Alt+Space again
//    → the line becomes "// Check parseInvoiceTotals here." with its indentation.
//    whisper got the names of the repo map, the file being edited first.
// 2. On a line of code: the comment goes on a new line above it. Ctrl+Z removes it in one step.
// 3. Esc cancels: nothing is transcribed, the file is unchanged.
// 4. The right-click menu has «Dictar comentario».
// 5. Ctrl+K: the 🎤 of the dialog writes the instruction; the names of the selection lead the
//    prompt; holding Ctrl+Space adds at the caret; Esc cancels the dictation without closing.
// Screenshots in %TEMP%\zs-editor-dictation-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/editor-dictation-smoke.mjs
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

const root = join(tmpdir(), 'zs-editor-dictation-smoke');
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
const arg = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : '');
const wav = fs.readFileSync(arg('-f'));
const prompt = arg('--prompt');
fs.appendFileSync(process.env.FAKE_WHISPER_LOG, JSON.stringify({ prompt, bytes: wav.length }) + '\n');
fs.writeFileSync(arg('-of') + '.txt', prompt.includes('parseInvoiceTotals')
  ? ' Check parseInvoiceTotals here.\n'
  : ' Check parse invoice totals here.\n');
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

// ---------------------------------------------------------------- the project
const proj = mkdtempSync(join(tmpdir(), 'zs-editor-dictation-proj-'));
mkdirSync(join(proj, 'src', 'billing'), { recursive: true });
const FILE = [
  'export function parseInvoiceTotals(rows: string[]) {',
  '  const ledgerEntries = rows.map((r) => r.trim());',
  '',
  '  return ledgerEntries;',
  '}',
  '',
  'export class InvoiceLedger {}',
  '',
].join('\n');
writeFileSync(join(proj, 'src', 'billing', 'invoiceParser.ts'), FILE);
writeFileSync(
  join(proj, 'src', 'server.ts'),
  "import { parseInvoiceTotals } from './billing/invoiceParser';\nexport const startServer = () => parseInvoiceTotals([]);\n",
);
writeFileSync(join(proj, 'src', 'payments.py'), 'def reconcile_payments(rows):\n    return rows\n');

const home = mkdtempSync(join(tmpdir(), 'zs-editor-dictation-home-'));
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
    proj,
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
  await win.evaluate(() => {
    document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove());
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });

  // Open src/billing/invoiceParser.ts.
  await win.locator('.tree-row', { hasText: 'src' }).first().click();
  await win.locator('.tree-row', { hasText: 'billing' }).first().click();
  await win.locator('.tree-row', { hasText: 'invoiceParser.ts' }).first().click();
  const lines = win.locator('.editor-host .monaco-editor .view-lines').first();
  await until(async () => (await lines.innerText()).includes('InvoiceLedger'), 'archivo abierto');
  /** The lines of the editor as shown (Monaco draws spaces as no-break spaces). */
  const text = async () =>
    (
      await lines.evaluate((el) =>
        [...el.querySelectorAll('.view-line')].map((l) => ({
          top: parseFloat(l.style.top),
          t: l.textContent.replace(/ /g, ' '),
        })),
      )
    )
      .sort((a, b) => a.top - b.top)
      .map((l) => l.t);
  const bar = win.locator('.editor-dictation');
  const toasts = () => win.locator('.ui-toast, [data-sonner-toast], .toast').allInnerTexts();

  // ---------------------------------------------------------------- 1. an empty line
  await lines.click();
  await win.keyboard.press('Control+Home');
  for (let i = 0; i < 2; i++) await win.keyboard.press('ArrowDown');
  // Line 3 is empty: indent it like the block.
  await win.keyboard.press('End');
  await win.keyboard.type('  ');
  await win.keyboard.press('Control+Alt+Space');
  await until(() => bar.isVisible(), 'barra de dictado en el editor');
  ok(
    (await bar.getByRole('status').filter({ hasText: 'Micrófono abierto' }).count()) === 1,
    'Ctrl+Alt+Espacio abre el micrófono y la barra lo dice (también al lector de pantalla)',
  );
  ok(/Esc cancela/.test(await bar.innerText()), 'la barra dice cómo terminar y cancelar');
  await sleep(1600);
  await win.screenshot({ path: join(shots, '1-grabando.png') });
  await win.keyboard.press('Control+Alt+Space');
  await until(
    async () => (await text()).some((l) => l.includes('Check')),
    'comentario en el editor',
  );
  let t = await text();
  ok(
    t[2] === '  // Check parseInvoiceTotals here.',
    `la línea vacía se vuelve el comentario, con su sangría («${t[2]}»)`,
  );
  ok(!(await bar.isVisible()), 'la barra se va al terminar');
  let r = runs();
  ok(r.length === 1, 'whisper.cpp se llamó una vez');
  const prompt = r[0]?.prompt ?? '';
  ok(
    /^Vocabulario del proyecto: /.test(prompt),
    `whisper recibe un prompt («${prompt.slice(0, 60)}…»)`,
  );
  ok(
    ['parseInvoiceTotals', 'InvoiceLedger', 'startServer', 'reconcile_payments', 'server.ts'].every(
      (w) => prompt.includes(w),
    ),
    'con las funciones, clases y archivos del proyecto (repo map)',
  );
  ok(
    prompt.indexOf('invoiceParser.ts') < prompt.indexOf('startServer') &&
      prompt.includes('ledgerEntries') &&
      !/(export|function|return)/.test(prompt),
    'el archivo que se edita y los nombres cerca del cursor van primero, sin palabras clave',
  );
  await win.screenshot({ path: join(shots, '2-comentario.png') });

  // ---------------------------------------------------------------- 2. above a line of code
  await win.keyboard.press('Control+Home');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('End');
  await win.keyboard.press('Control+Alt+Space');
  await until(() => bar.isVisible(), 'barra (línea con código)');
  await sleep(1400);
  await win.keyboard.press('Control+Alt+Space');
  await until(async () => (await text()).length === 9, 'línea nueva arriba');
  t = await text();
  ok(
    t[1] === '  // Check parseInvoiceTotals here.' && t[2].startsWith('  const ledgerEntries'),
    'en una línea con código, el comentario va en una línea nueva arriba, con la misma sangría',
  );
  await win.keyboard.press('Control+Z');
  await until(async () => (await text()).length === 8, 'deshacer');
  t = await text();
  ok(
    t[1].startsWith('  const ledgerEntries') && t[2] === '  // Check parseInvoiceTotals here.',
    'Ctrl+Z quita el comentario dictado de una vez',
  );

  // ---------------------------------------------------------------- 3. Esc cancels
  const before = (await text()).join('\n');
  await win.keyboard.press('Control+Alt+Space');
  await until(() => bar.isVisible(), 'barra (cancelar)');
  await sleep(900);
  await win.keyboard.press('Escape');
  await until(async () => !(await bar.isVisible()), 'Esc cierra el micrófono');
  await sleep(1200);
  ok(
    runs().length === 2 && (await text()).join('\n') === before,
    'Esc cancela: no transcribe nada y el archivo no cambia',
  );

  // ---------------------------------------------------------------- 4. right-click menu
  await lines.click({ button: 'right' });
  const item = win.locator('.context-view .action-label', { hasText: 'Dictar comentario' });
  await until(() => item.first().isVisible(), 'menú contextual');
  ok(true, 'el menú del clic derecho tiene «Dictar comentario»');
  await win.screenshot({ path: join(shots, '3-menu.png') });
  await win.keyboard.press('Escape');

  // ---------------------------------------------------------------- 5. Ctrl+K
  await win.keyboard.press('Control+End');
  await win.keyboard.type('export const totalDueAmount = 0;');
  await win.keyboard.press('Home');
  await win.keyboard.press('Shift+End');
  // Ctrl+K is an app-menu accelerator: the menu sends the command (synthetic keys may not reach it).
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
      type: 'command',
      command: 'ai.edit',
    }),
  );
  const dlg = win.locator('.ai-edit');
  await dlg.waitFor({ timeout: 15_000 });
  const input = dlg.locator('input').first();
  const mic = dlg.getByRole('button', { name: 'Dictar', exact: true });
  ok(await mic.isVisible(), 'el diálogo de Ctrl+K tiene el botón «Dictar»');
  await mic.click();
  await until(() => dlg.locator('.dictation-live').isVisible(), 'micrófono abierto en Ctrl+K');
  await sleep(1500);
  await win.screenshot({ path: join(shots, '4-ctrl-k-grabando.png') });
  await dlg.getByRole('button', { name: 'Terminar el dictado' }).click();
  await until(async () => (await input.inputValue()).includes('Check'), 'instrucción dictada');
  ok(
    (await input.inputValue()) === 'Check parseInvoiceTotals here.',
    'la instrucción dictada queda en la caja de Ctrl+K',
  );
  r = runs();
  ok(
    r.length === 3 && r[2].prompt.startsWith('Vocabulario del proyecto: totalDueAmount'),
    `los nombres de la selección van primero en el prompt («${r[2]?.prompt.slice(26, 70)}…»)`,
  );
  ok(
    await input.evaluate((el) => document.activeElement === el),
    'el foco vuelve a la caja de la instrucción',
  );
  await input.press('Home');
  await input.type('Por favor: ');
  await input.press('End');
  await win.keyboard.down('Control');
  await win.keyboard.down('Space');
  await until(() => dlg.locator('.dictation-live').isVisible(), 'Ctrl+Espacio en Ctrl+K');
  await sleep(1400);
  await win.keyboard.up('Space');
  await win.keyboard.up('Control');
  await until(async () => runs().length === 4, 'segunda transcripción');
  await until(async () => (await input.inputValue()).split('Check').length === 3, 'texto añadido');
  ok(
    (await input.inputValue()) ===
      'Por favor: Check parseInvoiceTotals here. Check parseInvoiceTotals here.',
    'manteniendo Ctrl+Espacio se agrega donde está el cursor',
  );
  await mic.click();
  await until(() => dlg.locator('.dictation-live').isVisible(), 'micrófono (Esc en Ctrl+K)');
  await sleep(700);
  await win.keyboard.press('Escape');
  await sleep(1200);
  ok(
    (await dlg.isVisible()) && !(await dlg.locator('.dictation-live').isVisible()),
    'Esc cancela el dictado sin cerrar el diálogo',
  );
  ok(runs().length === 4, 'y no transcribe nada');
  await win.screenshot({ path: join(shots, '5-ctrl-k.png') });
  await win.keyboard.press('Escape');
  await until(async () => !(await dlg.isVisible()), 'Esc otra vez cierra el diálogo');
  ok(true, 'Esc otra vez cierra el diálogo');

  const bad = (await toasts()).filter((x) => /remote method|No se pudo/.test(x));
  ok(bad.length === 0, `sin avisos de error${bad.length ? `: ${bad[0]}` : ''}`);
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  const w = app.windows()[0];
  await w?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  // The file has unsaved edits: leave without the "save changes?" question.
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  rmSync(proj, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
