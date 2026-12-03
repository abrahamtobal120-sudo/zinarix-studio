// Fase 1.1d: end-to-end check of approving from the "Agentes" board, with 3 background tasks
// at the same time against a scripted OpenAI-compatible mock model (no API key, no Ollama):
//  1. three tasks run in parallel and each one asks to run a git command;
//  2. the status bar counts the 3 approvals waiting;
//  3. on the board, without opening any chat: "Siempre" for one, "Aprobar" for another and
//     "Rechazar" for `git push`, which (approvalPolicy.alwaysAsks) offers no "Siempre";
//  4. the counter goes down to 0 and hides, the model gets the result (or the refusal) of
//     each command and the three tasks end.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/agents-board-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-board-shots-'));
mkdirSync(out, { recursive: true });

/** What each task asks to run (its prompt carries the key). */
const COMMANDS = {
  'TAREA-A': 'git status',
  'TAREA-B': 'git log --oneline -1',
  'TAREA-C': 'git push origin HEAD',
};
/** The tool result the model got for each task, once it comes back. */
const results = {};

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'tablero' }] }));
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const users = j.messages.filter((m) => m.role === 'user').map((m) => String(m.content));
    const key = Object.keys(COMMANDS).find((k) => users.some((u) => u.includes(k)));
    const tool = j.messages.filter((m) => m.role === 'tool').at(-1);
    if (!key) {
      // Titles and other side requests.
      send({ choices: [{ delta: { content: 'Tarea' } }] });
      return end('stop');
    }
    if (!tool) {
      send({ choices: [{ delta: { content: `Voy a correr ${COMMANDS[key]}.` } }] });
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${key}`,
                  type: 'function',
                  function: {
                    name: 'run_command',
                    arguments: JSON.stringify({ command: COMMANDS[key] }),
                  },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    results[key] = String(tool.content);
    send({ choices: [{ delta: { content: `${key} lista.` } }] });
    end('stop');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

// A git project with one commit, and a profile that only knows the mock model.
const home = mkdtempSync(join(tmpdir(), 'zs-board-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-board-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'README.md'), '# Proyecto de prueba del tablero\n');
const git = (...a) => execFileSync('git', a, { cwd: proj, stdio: 'pipe' });
git('init', '-q', '-b', 'main');
git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', 'add', '.');
git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', 'commit', '-qm', 'inicio');
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/tablero',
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
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1600, height: 1000 }),
  );
  // The first-run questionnaire may show up late: skip it whenever it does.
  await win.evaluate(() =>
    setInterval(() => {
      const skip = [...document.querySelectorAll('button')].find((b) =>
        /^(Saltar|Skip)$/.test(b.textContent?.trim() ?? ''),
      );
      skip?.click();
    }, 300),
  );
  const counter = win.locator('.status-bar .status-agents');
  const counterIs = (n) =>
    win.waitForFunction(
      (n) => {
        const el = document.querySelector('.status-bar .status-agents');
        return n === 0 ? !el : el?.textContent?.trim() === String(n);
      },
      n,
      { timeout: 30_000 },
    );

  // 1. Three tasks at the same time.
  ok((await counter.count()) === 0, 'sin aprobaciones, la barra de estado no muestra el contador');
  const ids = await win.evaluate(
    async ({ proj, keys }) => {
      const out = [];
      for (const k of keys)
        out.push(
          (
            await window.omni.tasks.create({
              folder: proj,
              prompt: `${k}: revisa el repositorio con git`,
              model: 'mock/tablero',
              mode: 'agent',
            })
          ).id,
        );
      return out;
    },
    { proj, keys: Object.keys(COMMANDS) },
  );
  ok(ids.length === 3, 'se crearon 3 tareas en segundo plano');

  // 2. The counter.
  await counterIs(3);
  ok(true, 'la barra de estado cuenta 3 aprobaciones pendientes');
  const running = await win.evaluate(async () =>
    (await window.omni.tasks.status()).tasks.map((t) => t.state),
  );
  ok(
    running.length === 3 && running.every((s) => s === 'waiting'),
    `las 3 tareas esperan a la vez (${running.join(', ')})`,
  );
  await win.screenshot({ path: join(out, 'board-counter.png') });

  // 3. Answer them on the board.
  await counter.click();
  await win.waitForSelector('.agents-board .ab-columns', { timeout: 15_000 });
  const waiting = win.locator('.ab-col[data-state="waiting"] .ab-card');
  await win.waitForFunction(
    () => document.querySelectorAll('.ab-col[data-state="waiting"] .ab-card').length === 3,
    null,
    { timeout: 15_000 },
  );
  ok(
    (await waiting.count()) === 3,
    'el contador abre el tablero con 3 tarjetas en «Esperando permiso»',
  );
  await win.screenshot({ path: join(out, 'board-waiting.png') });

  const group = (cmd) => win.locator(`.ab-approve[role="group"][aria-label$="${cmd}"]`);
  const buttons = async (cmd) =>
    (await group(cmd).locator('button').allTextContents()).map((s) => s.trim());
  const pushButtons = await buttons(COMMANDS['TAREA-C']);
  ok(
    pushButtons.length === 2 && !pushButtons.some((b) => /Siempre|Always/.test(b)),
    `git push no ofrece «Siempre» (${pushButtons.join(' / ')})`,
  );
  const statusButtons = await buttons(COMMANDS['TAREA-A']);
  ok(
    statusButtons.length === 3,
    `git status ofrece Aprobar / Siempre / Rechazar (${statusButtons.join(' / ')})`,
  );

  await group(COMMANDS['TAREA-A'])
    .getByRole('button', { name: /^(Siempre|Always)$/ })
    .click();
  await counterIs(2);
  ok(true, '«Siempre» en la tarea A: el contador baja a 2');
  await group(COMMANDS['TAREA-B'])
    .getByRole('button', { name: /^(Aprobar|Approve)$/ })
    .click();
  await counterIs(1);
  ok(true, '«Aprobar» en la tarea B: el contador baja a 1');
  await group(COMMANDS['TAREA-C'])
    .getByRole('button', { name: /^(Rechazar|Deny)$/ })
    .click();
  await counterIs(0);
  ok(true, '«Rechazar» en la tarea C: el contador llega a 0 y se oculta');

  // 4. The tasks get their answers and end.
  await win.waitForFunction(
    async () =>
      (await window.omni.tasks.status()).tasks.every(
        (t) => !['queued', 'working', 'waiting'].includes(t.state),
      ),
    null,
    { timeout: 60_000, polling: 500 },
  );
  const final = await win.evaluate(async () =>
    (await window.omni.tasks.status()).tasks.map((t) => ({
      title: t.title,
      state: t.state,
      last: t.last,
    })),
  );
  console.log('  estados finales:', final.map((t) => t.state).join(', '));
  ok(
    final.every((t) => t.state === 'done'),
    'las 3 tareas terminaron',
  );
  ok(
    /On branch|En la rama|nothing to commit|nada para hacer commit/i.test(results['TAREA-A'] ?? ''),
    'el modelo recibió la salida de git status (A)',
  );
  ok(/inicio/.test(results['TAREA-B'] ?? ''), 'el modelo recibió la salida de git log (B)');
  ok(
    /denied|rechaz/i.test(results['TAREA-C'] ?? ''),
    'el modelo recibió el rechazo de git push (C) y no se ejecutó',
  );
  await win.waitForFunction(
    () => document.querySelectorAll('.ab-col[data-state="waiting"] .ab-card').length === 0,
    null,
    { timeout: 15_000 },
  );
  ok(true, 'ninguna tarjeta queda en «Esperando permiso»');
  await win.screenshot({ path: join(out, 'board-done.png') });
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${out}`,
);
process.exit(failed ? 1 : 0);
