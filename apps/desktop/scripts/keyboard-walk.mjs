// F8.3.1: the app with the keyboard alone. Six walks — the palette opens a file; type in the
// editor and save; send a chat message; Settings → change the theme; stage a file in Git; open
// and close three dialogs — and, at every step, the focused element must be visible, show a
// focus ring (outline or box-shadow) and not be covered by anything. Then Tab goes round the
// whole main screen: the focus must never fall to <body> nor get stuck in a loop of fewer than
// five elements outside a dialog (a focus trap).
// The menu shortcuts (Ctrl+Shift+P, Ctrl+,…) are accelerators that synthetic keys do not reach:
// the script sends their command instead, as the menu would. Everything else is keys.
// Usage: cd apps/desktop && node scripts/keyboard-walk.mjs   (needs a built dist/)
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const started = Date.now();
let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
  return cond;
};

// A local AI that answers every chat with one short line (OpenAI SSE).
const server = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'teclado' }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content: 'Respuesta por teclado ✅' } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    res.end('data: [DONE]\n\n');
  });
}).listen(0);
await new Promise((r) => server.once('listening', r));

const home = mkdtempSync(join(tmpdir(), 'zs-kbd-'));
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/teclado',
    providers: { mock: {} },
    customProviders: [
      {
        id: 'mock',
        name: 'Mock',
        adapter: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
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

// The project: a git repo with one committed file and one modified file.
const proj = join(mkdtempSync(join(tmpdir(), 'zs-kbd-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'README.md'), '# Proyecto\n');
writeFileSync(join(proj, 'notas.txt'), 'primera línea\n');
const git = (...a) => execFileSync('git', a, { cwd: proj, stdio: 'pipe' }).toString();
git('init', '-q');
git('config', 'user.email', 'teclado@example.com');
git('config', 'user.name', 'Teclado');
git('config', 'commit.gpgsign', 'false');
git('add', '.');
git('commit', '-q', '-m', 'inicio');
writeFileSync(join(proj, 'README.md'), '# Proyecto\n\nUn cambio sin preparar.\n');

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.tree-row', { timeout: 30000 });

const command = (c) =>
  app.evaluate(
    ({ BrowserWindow }, command) =>
      BrowserWindow.getAllWindows()[0].webContents.send('omni:event', { type: 'command', command }),
    c,
  );
const settle = (ms = 250) => win.waitForTimeout(ms);
const press = async (key, ms) => {
  await win.keyboard.press(key);
  await settle(ms);
};

/**
 * The focused element: a short name, and the three checks (visible, ring, not covered).
 * Monaco keeps the focus in a 1-pixel EditContext div by design; there the checks are made on
 * the editor itself, and its focus indicator is the caret of a focused editor.
 */
const inspect = () =>
  win.evaluate(() => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (!a || a === document.body || a === document.documentElement)
      return { body: true, name: a?.tagName ?? 'null' };
    const short = (el) => {
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
      return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}`;
    };
    const label = (a.getAttribute('aria-label') || a.textContent || a.value || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40);
    const name = `${short(a)}${label ? ` "${label}"` : ''}`;
    const editor = a.closest('.monaco-editor');
    const target = editor ?? a;
    const r = target.getBoundingClientRect();
    const cs = getComputedStyle(target);
    const visible =
      r.width > 0 &&
      r.height > 0 &&
      cs.visibility !== 'hidden' &&
      target.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.left < innerWidth;
    let ring;
    if (editor) {
      const caret = editor.querySelector('.cursors-layer .cursor');
      ring =
        editor.classList.contains('focused') && !!caret && caret.getBoundingClientRect().height > 0;
    } else {
      // The ring may be drawn by the element or by its ::before/::after (the activity bar does
      // it inside the button so the bar's edge does not cut it).
      const drawn = (st) =>
        (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) ||
        (!!st.boxShadow && st.boxShadow !== 'none');
      const pseudo = (p) => {
        const st = getComputedStyle(target, p);
        return st.content !== 'none' && st.display !== 'none' && drawn(st);
      };
      // A text box without an outline of its own may be framed by its container, which
      // draws the ring while the box has the keyboard focus (the chat's message box).
      const frame = target.closest('.chat-input');
      ring =
        drawn(cs) ||
        pseudo('::before') ||
        pseudo('::after') ||
        (!!frame && frame !== target && drawn(getComputedStyle(frame)));
    }
    const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    const uncovered = !!hit && (hit === target || target.contains(hit));
    const coveredBy = uncovered || !hit ? '' : short(hit);
    const modal = !!a.closest(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open], [aria-modal="true"]',
    );
    return { body: false, name, visible, ring, uncovered, coveredBy, modal };
  });

const problems = (f) =>
  [
    !f.visible && 'no se ve',
    !f.ring && 'sin anillo de foco',
    !f.uncovered && `tapado por ${f.coveredBy || 'nada en su centro'}`,
  ].filter(Boolean);

/** Checks the focus after a step. */
const checkFocus = async (step) => {
  await settle(200);
  const f = await inspect();
  if (f.body) return ok(false, `${step}: el foco cayó en <${f.name.toLowerCase()}>`);
  const why = problems(f);
  return ok(!why.length, `${step}: foco en ${f.name}${why.length ? ` — ${why.join(', ')}` : ''}`);
};

/** Marks the focused element so it can be found again; returns its mark (null on <body>). */
const markFocus = () =>
  win.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return null;
    if (!a.dataset.kbdWalk) a.dataset.kbdWalk = String(Math.random()).slice(2);
    return a.dataset.kbdWalk;
  });

/** If the focus fell to <body>, F6 takes it back to a region (so the next walk can go on). */
const recover = async () => {
  for (let i = 0; i < 3; i++) {
    if (await markFocus()) return;
    await press('F6', 200);
  }
};

/** Tab (or Shift+Tab) until the focus matches; false after `max` presses. */
const tabTo = async (pred, { max = 80, back = false } = {}) => {
  for (let i = 0; i < max; i++) {
    if (await win.evaluate(pred)) return true;
    await win.keyboard.press(back ? 'Shift+Tab' : 'Tab');
    await settle(40);
  }
  return win.evaluate(pred);
};

// First-run questionnaire: Escape (it may come late).
const quiz = win.locator('.onboarding.quiz');
if (
  await quiz.waitFor({ timeout: 15000 }).then(
    () => true,
    () => false,
  )
) {
  await win.waitForTimeout(500);
  await press('Escape', 400);
  if (await quiz.count()) {
    await tabTo(() => /^(Saltar|Skip)$/.test(document.activeElement?.textContent?.trim() ?? ''), {
      max: 30,
    });
    await press('Enter', 400);
  }
  await quiz.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}
ok((await quiz.count()) === 0, 'el cuestionario de inicio se cierra con el teclado');
// Any other welcome layer also goes with Escape.
for (let i = 0; i < 3 && (await win.locator('.onboarding').count()); i++)
  await press('Escape', 400);

// 1. Palette → open a file.
console.log('\n1. Paleta y abrir un archivo');
await command('palette');
await win.waitForSelector('.quick-pick.palette', { timeout: 5000 });
await checkFocus('la paleta se abre con el foco en su campo');
// Ctrl+Shift+P opens it on commands (">"): Backspace goes back to the files.
await press('Backspace', 150);
await win.keyboard.type('notas');
await settle(300);
await checkFocus('escribir en la paleta deja el foco en el campo');
await press('Enter', 600);
ok((await win.locator('.quick-pick.palette').count()) === 0, 'Enter cierra la paleta');
await win.waitForSelector('.monaco-editor', { timeout: 10000 });
ok(
  await win.evaluate(() => !!document.activeElement?.closest('.monaco-editor')),
  'el archivo abierto se queda con el foco en el editor',
);
await checkFocus('notas.txt abierto');

// 2. Type in the editor and save.
console.log('\n2. Escribir y guardar');
await press('Control+End', 100);
await win.keyboard.type('escrito con el teclado');
await settle(300);
const text = await win.evaluate(() =>
  (document.querySelector('.monaco-editor .view-lines')?.textContent ?? '').replace(/ /g, ' '),
);
ok(text.includes('escrito con el teclado'), 'el texto aparece en el editor');
await checkFocus('después de escribir');
await command('file.save');
await settle(800);
ok(
  readFileSync(join(proj, 'notas.txt'), 'utf8').includes('escrito con el teclado'),
  'Ctrl+S guarda el archivo en el disco',
);
await checkFocus('después de guardar');

// 3. Send a chat message.
console.log('\n3. Mensaje al chat');
// F6 goes from region to region; Tab inside the chat to its message box.
let inChat = false;
for (let i = 0; i < 8 && !inChat; i++) {
  await press('F6', 200);
  inChat = await win.evaluate(() => !!document.activeElement?.closest('.chat, .chat-session'));
}
ok(inChat, 'F6 lleva al chat');
ok(
  await tabTo(() => document.activeElement?.matches('textarea[data-chat-input]'), { max: 40 }),
  'Tab llega a la caja del mensaje',
);
await checkFocus('caja del mensaje');
const turnsBefore = await win.locator('article.turn').count();
await win.keyboard.type('Hola desde el teclado');
await press('Enter', 300);
await win
  .waitForSelector('article.turn >> text=Respuesta por teclado', { timeout: 20000 })
  .catch(() => {});
ok(
  (await win.locator('article.turn').count()) > turnsBefore &&
    (await win.locator('article.turn >> text=Respuesta por teclado').count()) > 0,
  'el mensaje se envía y llega la respuesta',
);
await checkFocus('después de enviar');

// 4. Settings → change the theme.
console.log('\n4. Ajustes y tema');
const themeNow = () =>
  win.evaluate(() =>
    (document.querySelector('.theme-card.on .theme-name')?.textContent ?? '').trim(),
  );
await command('app.settings');
await win.waitForSelector('[role="dialog"]', { timeout: 5000 });
await checkFocus('Ajustes se abre con el foco dentro');
await settle(300);
const themeBefore = await themeNow();
ok(
  await tabTo(() => !!document.activeElement?.closest('.theme-grid'), { max: 60 }),
  'Tab llega a las tarjetas de tema',
);
await checkFocus('tarjeta de tema');
await press('ArrowRight', 400);
await checkFocus('→ en las tarjetas de tema');
const themeAfter = await themeNow();
ok(themeAfter !== themeBefore, `→ cambia el tema (${themeBefore || '?'} → ${themeAfter || '?'})`);
await press('Escape', 400);
ok((await win.locator('[role="dialog"]').count()) === 0, 'Esc cierra Ajustes');
await checkFocus('al cerrar Ajustes el foco vuelve');

// 5. Stage a file in Git.
console.log('\n5. Preparar un archivo en Git');
await command('view.git');
await win.waitForSelector('.git-row', { timeout: 10000 });
ok(
  await tabTo(() => document.activeElement?.matches('.git-row'), { max: 60 }),
  'Tab llega a la fila del archivo cambiado',
);
await checkFocus('fila de Git');
ok(
  await tabTo(
    () => /^(Preparar|Stage)/.test(document.activeElement?.getAttribute('aria-label') ?? ''),
    { max: 6 },
  ),
  'Tab llega al botón "Preparar"',
);
await checkFocus('botón Preparar');
await press('Enter', 1200);
const staged = git('diff', '--cached', '--name-only').trim();
ok(staged === 'README.md', `Enter prepara README.md (${staged || 'nada'})`);
await checkFocus('después de preparar');

// 6. Open and close three dialogs: each one takes the focus inside, keeps Tab inside, closes
// with Esc and gives the focus back to where it was.
console.log('\n6. Tres diálogos');
const dialogs = () => win.locator('[role="dialog"], [role="alertdialog"]').count();
for (const [cmd, label] of [
  ['help.shortcuts', 'Atajos'],
  ['app.whatsNew', 'Novedades'],
  ['help.licenses', 'Licencias'],
]) {
  await recover();
  const from = await markFocus();
  await command(cmd);
  await win.waitForSelector('[role="dialog"]', { timeout: 5000 }).catch(() => {});
  await settle(400);
  ok((await dialogs()) > 0, `${label}: se abre`);
  await checkFocus(`${label}: foco dentro`);
  await press('Tab', 150);
  await checkFocus(`${label}: Tab`);
  ok((await inspect()).modal, `${label}: Tab se queda dentro del diálogo`);
  // A control's tooltip takes the first Esc (it must be dismissable on its own, WCAG 1.4.13).
  const tip = await win.locator('[role="tooltip"]').count();
  await press('Escape', 400);
  if (tip && (await dialogs())) await press('Escape', 400);
  ok((await dialogs()) === 0, `${label}: Esc lo cierra${tip ? ' (tras cerrar su tooltip)' : ''}`);
  await checkFocus(`${label}: el foco vuelve al cerrar`);
  ok(
    await win.evaluate((m) => document.activeElement?.dataset?.kbdWalk === m, from),
    `${label}: vuelve justo a donde estaba`,
  );
}

// 7. Tab round the whole main screen, from the first region (no dialog open). A trap or a fall
// to <body> is recorded, and F6 takes the focus on to the next region so the round can go on and
// report everything in one run.
console.log('\n7. Tab por toda la pantalla principal');
while (await dialogs()) await press('Escape', 300);
await recover();
const seen = [];
const traps = [];
let editorExit = '';
const toBody = [];
const bad = new Map();
let wrapped = false;
for (let i = 0; i < 400 && !wrapped; i++) {
  await win.keyboard.press('Tab');
  await settle(30);
  let id = await markFocus();
  let info = await inspect();
  if (!id) {
    toBody.push(`después de ${seen.at(-1)?.name ?? 'el inicio'}`);
    await recover();
    id = await markFocus();
    info = await inspect();
    if (!id) break;
  }
  const prev = seen.findIndex((s) => s.id === id);
  if (prev >= 0) {
    const loop = seen.length - prev;
    if (loop >= 5 || info.modal) {
      wrapped = true;
      break;
    }
    // The code editor takes Tab (it inserts a tab, as in every code editor): that is not a
    // trap when F6 leaves it (WCAG 2.1.2 allows it when the way out is told: the guide
    // ACCESIBILIDAD.md and Monaco's Alt+F1 help say F6 / Ctrl+M).
    const inEditor = await win.evaluate(() => !!document.activeElement?.closest('.monaco-editor'));
    if (inEditor) {
      await press('F6', 200);
      const out = await markFocus();
      const left = await win.evaluate(() => !document.activeElement?.closest('.monaco-editor'));
      editorExit = left ? 'F6 sale del editor' : 'F6 NO sale del editor';
      if (!left) traps.push(`el editor de código (F6 no sale)`);
      if (!out || seen.some((s) => s.id === out)) {
        wrapped = !!out;
        break;
      }
      seen.push({ id: out, name: (await inspect()).name, modal: false });
      continue;
    }
    traps.push(
      `${loop} elemento(s): ${seen
        .slice(prev)
        .map((s) => s.name)
        .join(' → ')}`,
    );
    if (traps.length > 5) break;
    await press('F6', 200);
    id = await markFocus();
    info = await inspect();
    if (!id || seen.some((s) => s.id === id)) {
      wrapped = !!id;
      break;
    }
  }
  if (problems(info).length && !bad.has(info.name)) bad.set(info.name, info);
  seen.push({ id, name: info.name, modal: info.modal });
}
ok(!seen.some((s) => s.modal), 'Tab recorre la pantalla principal (sin diálogos abiertos)');
ok(
  !toBody.length,
  `Tab nunca deja el foco en <body>${toBody.length ? ` (${toBody.join('; ')})` : ''}`,
);
for (const t of traps) ok(false, `trampa de foco: ciclo de ${t}`);
if (!traps.length) ok(true, 'sin trampas de foco');
if (editorExit)
  ok(editorExit === 'F6 sale del editor', `el editor toma Tab como texto y ${editorExit}`);
ok(wrapped, `Tab da la vuelta completa (${seen.length} paradas)`);
for (const b of bad.values()) ok(false, `Tab: ${b.name} — ${problems(b).join(', ')}`);
if (!bad.size) ok(true, 'cada parada se ve, tiene anillo y no está tapada');

console.log(`\nerrores de página: ${errors.length ? errors.join(' | ') : 'ninguno'}`);
console.log(`tiempo: ${((Date.now() - started) / 1000).toFixed(1)} s`);
await app.evaluate(({ app }) => setTimeout(() => app.exit(0), 50)).catch(() => {});
server.close();
process.exit(failed || errors.length ? 1 : 0);
