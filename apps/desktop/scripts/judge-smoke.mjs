// Fase 1.3b: end-to-end check of "Juez y comparación" in the real app, against a scripted
// OpenAI-compatible mock provider (three competing models plus a judge model):
//  1. a best-of-3 group from the API (rapido fixes suma(), raro breaks it another way, nada
//     changes nothing); the board shows its card with «Comparar y juzgar»;
//  2. the view runs the project's real tests (`npm test`, detected from package.json) in each
//     worktree and the judge model proposes a mix; table, verdict and side-by-side diffs;
//  3. «Aplicar la mezcla» gives the base run a follow-up with the plan and the other diff;
//  4. judging again with the rules only (no model) proposes rapido, and «Unir» merges it into
//     the user's branch.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/judge-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-judge-shots-'));
mkdirSync(out, { recursive: true });

const READ = { name: 'read_file', args: { path: 'suma.js' } };
const write = (content) => ({ name: 'write_file', args: { path: 'suma.js', content } });
const ANSWERS = {
  rapido: [READ, write('export const suma = (a, b) => a + b;\n')],
  raro: [READ, write('export const suma = (a, b) => a * b;\n')],
  nada: [READ],
};
const PLAN = 'Conserva la suma de rapido y agrega el comentario de raro.';
const VERDICT = {
  pick: 'mix',
  base: 1,
  from: [2],
  plan: PLAN,
  summary: 'rapido es el único cuyas pruebas pasan; raro multiplica en vez de sumar.',
  reasons: { 1: 'Correcto y mínimo.', 2: 'Multiplica: 2 pruebas fallan.', 3: 'No cambió nada.' },
};
/** What the judge model was asked, and every prompt the competing models got. */
const judgeAsked = [];
const prompts = [];

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({ data: [...Object.keys(ANSWERS), 'juez'].map((id) => ({ id })) }),
      );
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } });
      res.end('data: [DONE]\n\n');
    };
    if (j.model === 'juez') {
      judgeAsked.push(j.messages.map((m) => String(m.content ?? '')).join('\n'));
      send({ choices: [{ delta: { content: JSON.stringify(VERDICT) } }] });
      return end('stop');
    }
    const a = ANSWERS[j.model];
    if (!a || !j.tools?.length) {
      send({ choices: [{ delta: { content: 'Tarea' } }] });
      return end('stop');
    }
    const users = j.messages.filter((m) => m.role === 'user');
    prompts.push({ model: j.model, text: String(users.at(-1)?.content ?? '') });
    // Steps since the last user message (a follow-up starts again).
    const lastUser = j.messages.findLastIndex((m) => m.role === 'user');
    const step = j.messages.slice(lastUser).filter((m) => m.role === 'tool').length;
    const call = a[step];
    if (call) {
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${j.model}_${Date.now()}_${step}`,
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

// A git project with real tests (package.json "test": node check.mjs).
const home = mkdtempSync(join(tmpdir(), 'zs-judge-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-judge-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'suma.js'), 'export const suma = (a, b) => a - b;\n');
writeFileSync(
  join(proj, 'check.mjs'),
  [
    "import { suma } from './suma.js';",
    'const cases = [[2, 3, 5], [0, 0, 0], [-1, 1, 0]];',
    'let pass = 0, fail = 0;',
    'for (const [a, b, r] of cases) suma(a, b) === r ? pass++ : fail++;',
    "console.log('# pass ' + pass);",
    "console.log('# fail ' + fail);",
    'process.exit(fail ? 1 : 0);',
    '',
  ].join('\n'),
);
writeFileSync(
  join(proj, 'package.json'),
  JSON.stringify({ name: 'suma', type: 'module', scripts: { test: 'node check.mjs' } }, null, 2),
);
const git = (...a) => execFileSync('git', a, { cwd: proj, stdio: 'pipe' }).toString();
const id = ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com'];
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Prueba');
git('config', 'user.email', 'prueba@example.com');
git(...id, 'add', '.');
git(...id, 'commit', '-qm', 'inicio');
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
const tasksUntil = async (win, pred, ms) => {
  const end = Date.now() + ms;
  for (;;) {
    const tasks = await win.evaluate(async () => (await window.omni.tasks.status()).tasks);
    if (pred(tasks)) return tasks;
    if (Date.now() > end) throw new Error(`timeout: ${tasks.map((t) => t.state).join(', ')}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};
const until = async (pred, ms, what) => {
  const end = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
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

  // 1. A best-of-3 group (launching it from the form is covered by best-of-n-smoke.mjs).
  const runs = await win.evaluate(
    (folder) =>
      window.omni.tasks.bestOfN({
        folder,
        prompt: 'Arregla suma() en suma.js',
        models: ['mock/rapido', 'mock/raro', 'mock/nada'],
        mode: 'auto',
      }),
    proj,
  );
  const group = runs[0].bestOf.group;
  await tasksUntil(win, (ts) => ts.length === 3 && ts.every((t) => t.state === 'done'), 60_000);
  ok(true, 'las 3 corridas terminaron');
  await openBoard();
  await win.waitForSelector('.ab-col[data-state="review"] .ab-card', { timeout: 15_000 });
  const card = win.locator('.ab-card[data-kind="task"]').first();
  const compare = card.getByRole('button', { name: /Comparar y juzgar|Compare and judge/ });
  ok(await compare.isVisible(), 'la tarjeta «Mejor de 3» tiene «Comparar y juzgar»');
  await compare.click();

  // 2. The view: the detected command, then tests + judge.
  const view = win.locator('.bon');
  await view.waitFor({ timeout: 15_000 });
  const cmd = view.locator('.bon-command');
  await until(async () => (await cmd.inputValue()) === 'npm test', 10_000, 'comando detectado');
  ok(true, 'detectó el comando de pruebas del proyecto (npm test)');
  await view.locator('input[list="bon-models"]').fill('mock/juez');
  await view.getByRole('button', { name: /Correr pruebas y juzgar|Run tests and judge/ }).click();
  await until(
    async () => (await view.locator('.bon-verdict').count()) > 0,
    120_000,
    'veredicto del juez',
  );
  const report = await win.evaluate((g) => window.omni.tasks.judgeInfo(g), group);
  const r = report.report;
  for (const row of r.rows)
    console.log(
      `  ${row.model}: exit ${row.tests?.code} ${row.tests?.passed}/${row.tests?.failed} · ${row.files.join(',')}`,
    );
  ok(
    r.rows[0].tests?.ok && r.rows[0].tests.passed === 3,
    'las pruebas reales pasan en el worktree de rapido (3/3)',
  );
  ok(!r.rows[1].tests?.ok && r.rows[1].tests?.failed === 2, 'en el de raro fallan 2 (multiplica)');
  ok(!r.rows[2].tests?.ok && r.rows[2].files.length === 0, 'nada no cambió archivos');
  ok(
    judgeAsked.length === 1 &&
      judgeAsked[0].includes('a * b') &&
      judgeAsked[0].includes('3/3 pass'),
    'el modelo juez recibió los diffs y las pruebas',
  );
  ok(
    r.verdict?.pick === 'mix' && r.verdict.by === 'model' && r.verdict.judgeModel === 'mock/juez',
    'el juez propone una mezcla',
  );
  const table = view.locator('.bon-table');
  ok((await table.locator('tbody tr').count()) === 3, 'la tabla tiene una fila por modelo');
  const t0 = await table.locator('tbody tr').nth(0).innerText();
  ok(
    /3\/3 pasan|3\/3 pass/.test(t0) && /Base/.test(t0),
    `fila de rapido: ${t0.replace(/\s+/g, ' ')}`,
  );
  const verdictText = await view.locator('.bon-verdict').innerText();
  ok(verdictText.includes(PLAN), 'el veredicto muestra el plan de la mezcla');
  const cols = view.locator('.bon-col');
  ok((await cols.count()) === 3, 'los diffs van lado a lado, una columna por modelo');
  ok(
    (await cols.nth(0).innerText()).includes('a + b') &&
      (await cols.nth(1).innerText()).includes('a * b') &&
      /No cambió|did not change/.test(await cols.nth(2).innerText()),
    'cada columna muestra el cambio de su modelo en suma.js',
  );
  await win.screenshot({ path: join(out, 'judge-view.png') });
  await view.locator('.bon-verdict').screenshot({ path: join(out, 'judge-verdict.png') });

  // 3. Apply the mix: rapido continues with the plan and raro's diff.
  const before = prompts.length;
  await view.getByRole('button', { name: /Aplicar la mezcla|Apply the mix/ }).click();
  await win
    .locator('.confirm-dialog')
    .getByRole('button', { name: /Aceptar|Accept/ })
    .click();
  await until(async () => prompts.length > before, 30_000, 'seguimiento de la mezcla');
  const follow = prompts.slice(before).find((p) => p.model === 'rapido');
  ok(
    follow?.text.includes(PLAN) && follow.text.includes('a * b'),
    'la corrida base recibió el plan del juez y el diff de raro',
  );
  await tasksUntil(win, (ts) => ts.every((t) => t.state === 'done'), 60_000);
  ok(true, 'la corrida base terminó la mezcla');

  // 4. Judge again with the rules only: rapido wins; the user merges it.
  await view.getByRole('checkbox').uncheck();
  await view.getByRole('button', { name: /Volver a juzgar|Judge again/ }).click();
  await until(
    async () => {
      const x = await win.evaluate((g) => window.omni.tasks.judgeInfo(g), group);
      return x.report?.state === 'done' && x.report.verdict?.by === 'rules';
    },
    120_000,
    'veredicto por reglas',
  );
  ok(judgeAsked.length === 1, 'sin modelo: el juez no se volvió a consultar');
  await until(
    async () => /Ganador|Winner/.test(await view.locator('.bon-verdict').innerText()),
    10_000,
    'ganador en pantalla',
  );
  ok(
    /rapido/.test(await view.locator('.bon-verdict h2').innerText()),
    'por reglas gana rapido (sus pruebas pasan)',
  );
  await win.screenshot({ path: join(out, 'judge-rules.png') });
  await view
    .getByRole('button', { name: /Unir mock\/rapido|Merge mock\/rapido/ })
    .first()
    .click();
  await until(
    async () => readFileSync(join(proj, 'suma.js'), 'utf8').includes('a + b'),
    30_000,
    'unir rapido',
  );
  ok(true, '«Unir» llevó el arreglo de rapido a tu rama (suma.js tiene a + b)');
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(out, 'judge-failed.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${out}`,
);
process.exit(failed ? 1 : 0);
