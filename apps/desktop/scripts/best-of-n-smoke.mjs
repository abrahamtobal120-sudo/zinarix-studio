// Fase 1.3a: end-to-end check of "Resolver con varios modelos" in the real app, against a
// scripted OpenAI-compatible mock provider with three models (no API key, no Ollama):
//  1. from the Tasks panel: the same task to 3 models (the "Resolver con varios modelos" box);
//  2. three tasks, each in its own worktree and branch, from the same commit;
//  3. the "Agentes" board shows ONE card "Mejor de 3" with a row per model; the approval
//     one of them asks for is answered right on that card;
//  4. each model's work stays in its branch; each row has its own diff; the user's tree is
//     untouched.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/best-of-n-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-bestof-shots-'));
mkdirSync(out, { recursive: true });

/** What each model does, step by step: a different fix (or a command that needs approval). */
const READ = { name: 'read_file', args: { path: 'suma.js' } };
const ANSWERS = {
  rapido: [
    READ,
    {
      name: 'write_file',
      args: { path: 'suma.js', content: 'export const suma = (a, b) => a + b;\n' },
    },
  ],
  cuidadoso: [
    READ,
    {
      name: 'write_file',
      args: { path: 'suma.js', content: 'export const suma = (a, b) => Number(a) + Number(b);\n' },
    },
  ],
  caro: [{ name: 'run_command', args: { command: 'echo revisado' } }],
};
/** Models that got the task (the "model" field of the requests with tools). */
const seen = new Set();

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: Object.keys(ANSWERS).map((id) => ({ id })) }));
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const a = ANSWERS[j.model];
    if (!a || !j.tools?.length) {
      // Titles and other side requests.
      send({ choices: [{ delta: { content: 'Tarea' } }] });
      return end('stop');
    }
    seen.add(j.model);
    const step = j.messages.filter((m) => m.role === 'tool').length;
    if (process.env.BON_DEBUG)
      console.log(
        '  [mock]',
        j.model,
        step,
        JSON.stringify(
          j.messages
            .filter((m) => m.role !== 'system')
            .map((m) => [
              m.role,
              String(m.content ?? '').slice(0, 90),
              m.tool_calls?.map((c) => c.function.name),
            ]),
        ),
      );
    const call = a[step];
    if (call) {
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${j.model}_${step}`,
                  type: 'function',
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    send({ choices: [{ delta: { content: `Listo (${j.model}).` } }] });
    end('stop');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

// A git project with one commit, and a profile that only knows the mock provider.
const home = mkdtempSync(join(tmpdir(), 'zs-bestof-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-bestof-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'suma.js'), 'export const suma = (a, b) => a - b;\n');
const git = (...a) => execFileSync('git', a, { cwd: proj, stdio: 'pipe' }).toString();
git('init', '-q', '-b', 'main');
git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', 'add', '.');
git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', 'commit', '-qm', 'inicio');
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/rapido',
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

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
};
/** Polls the tasks from Node until `pred(tasks)` holds (an async page predicate is always truthy). */
const tasksUntil = async (win, pred, ms) => {
  const end = Date.now() + ms;
  for (;;) {
    const tasks = await win.evaluate(async () => (await window.omni.tasks.status()).tasks);
    if (pred(tasks)) return tasks;
    if (Date.now() > end) throw new Error(`timeout: ${tasks.map((t) => t.state).join(', ')}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1600, height: 1000 }),
  );
  await win.evaluate(() =>
    setInterval(() => {
      const skip = [...document.querySelectorAll('button')].find((b) =>
        /^(Saltar|Skip)$/.test(b.textContent?.trim() ?? ''),
      );
      skip?.click();
    }, 300),
  );

  /** IA → Agentes (Ctrl+Shift+A is a menu accelerator: Playwright keys do not reach it). */
  const openBoard = () =>
    app.evaluate(({ Menu, BrowserWindow }) => {
      const find = (items) => {
        for (const it of items) {
          if (it.label === 'Agentes' && it.accelerator === 'CmdOrCtrl+Shift+A') return it;
          const sub = it.submenu && find(it.submenu.items);
          if (sub) return sub;
        }
        return null;
      };
      const item = find(Menu.getApplicationMenu()?.items ?? []);
      if (!item) throw new Error('No encontré IA → Agentes en el menú');
      item.click(undefined, BrowserWindow.getAllWindows()[0]);
    });
  // 1. The board is empty: its button opens the new-task form.
  await openBoard();
  await win.waitForSelector('.agents-board', { timeout: 15_000 });
  await win
    .locator('.agents-board')
    .getByRole('button', { name: /Nueva tarea|New background task/ })
    .click();
  const form = win.locator('.tasks-new');
  await form.waitFor({ timeout: 15_000 });
  await form.locator('textarea').fill('Arregla suma() en suma.js');
  // Auto: project edits need no approval; commands still ask.
  await form.locator('select').first().selectOption('auto');
  await form.getByLabel(/Resolver con varios modelos|Solve with several models/).check();
  const fields = form.locator('.tasks-bestof input');
  ok((await fields.count()) === 2, 'la opción muestra 2 campos de modelo');
  await form.getByRole('button', { name: /^\+ (Modelo|Model)$/ }).click();
  ok((await fields.count()) === 3, '«+ Modelo» agrega el tercero');
  await fields.nth(0).fill('mock/rapido');
  await fields.nth(1).fill('mock/cuidadoso');
  await fields.nth(2).fill('mock/caro');
  const launch = form.getByRole('button', { name: /Lanzar a 3 modelos|Launch to 3 models/ });
  ok(await launch.isEnabled(), 'el botón dice «Lanzar a 3 modelos»');
  await win.screenshot({ path: join(out, 'bestof-form.png') });
  await launch.click();

  // 2. Three tasks, one group.
  const created = await tasksUntil(win, (ts) => ts.length === 3, 15_000);
  ok(
    new Set(created.map((t) => t.bestOf?.group)).size === 1 &&
      created.map((t) => t.bestOf?.of).every((n) => n === 3),
    'se crearon 3 tareas del mismo grupo «mejor de 3»',
  );
  ok(
    created.map((t) => t.model).join() === 'mock/rapido,mock/cuidadoso,mock/caro',
    `cada una con su modelo (${created.map((t) => t.model).join(', ')})`,
  );
  ok(new Set(created.map((t) => t.baseCommit)).size === 1, 'las 3 parten del mismo commit');
  ok(new Set(created.map((t) => t.path)).size === 3, 'cada una con su propio worktree');

  // 3. The board: one card, a row per model; "caro" waits for approval on it.
  await win.keyboard.press('Escape');
  await openBoard();
  await win.waitForSelector('.agents-board .ab-columns', { timeout: 15_000 });
  await win.waitForFunction(
    () => document.querySelectorAll('.ab-col[data-state="waiting"] .ab-card').length === 1,
    null,
    { timeout: 30_000 },
  );
  const cards = win.locator('.ab-card[data-kind="task"]');
  ok((await cards.count()) === 1, 'el tablero muestra UNA sola tarjeta para las 3 tareas');
  const card = cards.first();
  ok(
    /Mejor de 3|Best of 3/.test(await card.locator('.ab-card-top').innerText()),
    'la tarjeta dice «Mejor de 3»',
  );
  const rows = card.locator('.ab-run');
  ok((await rows.count()) === 3, 'una fila por modelo');
  ok(
    /mock\/caro/.test(await card.locator('.ab-wait').first().innerText()),
    'la aprobación dice de qué modelo es (mock/caro · echo revisado)',
  );
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: join(out, 'bestof-waiting-card.png') });
  await win.screenshot({ path: join(out, 'bestof-waiting.png') });
  await card.getByRole('button', { name: /^(Aprobar|Approve)$/ }).click();

  // 4. All three end; the card goes to "Listo para revisar".
  const ended = await tasksUntil(win, (ts) => ts.every((t) => t.state === 'done'), 60_000);
  for (const t of ended)
    console.log(`  ${t.model}: ${JSON.stringify(t.stats)} · ${t.last ?? ''} ${t.error ?? ''}`);
  ok(true, 'aprobar en la tarjeta del grupo deja seguir a «caro»: las 3 terminaron');
  await win.waitForFunction(
    () => document.querySelectorAll('.ab-col[data-state="review"] .ab-card .ab-run').length === 3,
    null,
    { timeout: 15_000 },
  );
  ok(true, 'la tarjeta pasa a «Listo para revisar» con sus 3 filas');
  ok(
    [...seen].sort().join() === 'caro,cuidadoso,rapido',
    `el proveedor recibió la tarea en los 3 modelos (${[...seen].join(', ')})`,
  );
  const done = await win.evaluate(async () => (await window.omni.tasks.status()).tasks);
  const by = Object.fromEntries(done.map((t) => [t.model.split('/')[1], t]));
  ok(
    git('show', `${by.rapido.branch}:suma.js`).includes('a + b'),
    'la rama de «rapido» tiene su arreglo de suma.js',
  );
  ok(
    git('show', `${by.cuidadoso.branch}:suma.js`).includes('Number(a) + Number(b)'),
    'la rama de «cuidadoso» tiene su propio arreglo, distinto',
  );
  ok(by.caro.stats?.files === 0, '«caro» no cambió archivos');
  ok(
    readFileSync(join(proj, 'suma.js'), 'utf8').includes('a - b'),
    'tu carpeta sigue igual mientras eliges',
  );
  const rowButtons = async (i) =>
    (await rows.nth(i).locator('button').allTextContents()).map((s) => s.trim()).join(' / ');
  const r0 = await rowButtons(0);
  const r2 = await rowButtons(2);
  ok(
    /Ver diff|diff/i.test(r0) && /Unir|Merge/.test(r0),
    `la fila de «rapido» tiene Ver diff y Unir (${r0})`,
  );
  ok(!/diff|Unir|Merge/i.test(r2), `la de «caro» no (${r2 || 'solo abrir chat'})`);
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: join(out, 'bestof-review-card.png') });
  await win.screenshot({ path: join(out, 'bestof-review.png') });

  // Each row has its own diff.
  await rows
    .nth(1)
    .getByRole('button', { name: /Ver diff|View diff|Diff/ })
    .click();
  await win.waitForSelector('.ab-diff', { timeout: 15_000 });
  await win.waitForFunction(
    () => /Number\(a\) \+ Number\(b\)/.test(document.querySelector('.ab-diff')?.textContent ?? ''),
    null,
    {
      timeout: 15_000,
    },
  );
  ok(true, '«Ver diff» de «cuidadoso» muestra su cambio');
  await win.screenshot({ path: join(out, 'bestof-diff.png') });
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) {
    await win.screenshot({ path: join(out, 'bestof-failed.png') }).catch(() => undefined);
    const where = await win
      .evaluate(() =>
        [...document.querySelectorAll('.ab-col')].map(
          (c) =>
            `${c.dataset.state}:${c.querySelectorAll('.ab-card').length}/${c.querySelectorAll('.ab-run').length}`,
        ),
      )
      .catch(() => []);
    console.log('  columnas (tarjetas/filas):', where.join(' '));
    const snap = await win.evaluate(() => window.omni.agents.list()).catch((x) => String(x));
    console.log(
      '  tablero:',
      JSON.stringify(
        snap?.cards?.map?.((c) => [c.id, c.state, c.members?.map((m) => m.state)]) ?? snap,
      ),
    );
  }
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${out}`,
);
process.exit(failed ? 1 : 0);
