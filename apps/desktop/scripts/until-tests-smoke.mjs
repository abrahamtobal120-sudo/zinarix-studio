// Fase 1.7b: end-to-end check of the chat's "Hasta que pasen las pruebas" in the real app,
// against a scripted OpenAI-compatible mock model (no API key) and a real Vitest project
// with a broken test (suma() returns 0):
//  1. the "+" menu of the message box offers "Hasta que pasen las pruebas";
//  2. with "arregla suma" in the box, clicking it sends a goal whose check is the Test
//     Explorer's tests: they run before starting (1 fails) and the failure goes to the model;
//  3. round 1: the model "cheats" by skipping the broken test → the goal is not met
//     ("Hay más pruebas saltadas que al empezar") and it is sent back;
//  4. round 2: it fixes suma() and puts the test back → "Meta cumplida en la vuelta 2 de 5";
//  5. the Test Explorer shows the last run: 2 pass, 0 fail.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/until-tests-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-until-tests-shots-'));
mkdirSync(shots, { recursive: true });
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const BROKEN = 'export const suma = (a: number, b: number): number => 0;\n';
const FIXED = 'export const suma = (a: number, b: number): number => a + b;\n';
const TEST = [
  "import { describe, expect, it } from 'vitest';",
  "import { suma } from './suma';",
  "describe('suma', () => {",
  "  it('suma 2 y 3', () => expect(suma(2, 3)).toBe(5));",
  "  it('suma con cero', () => expect(suma(0, 0)).toBe(0));",
  '});',
  '',
].join('\n');
const SKIPPED = TEST.replace("it('suma 2 y 3'", "it.skip('suma 2 y 3'");

/** What the model read in each agent request (the last user message). */
const seen = [];
const text = (m) =>
  typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join('')
      : '';

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente' }] }));
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const say = (s) => {
      send({ choices: [{ delta: { content: s } }] });
      end('stop');
    };
    if (!j.tools?.length) return say('Hasta que pasen'); // titles and side requests
    const msgs = j.messages;
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = text(msgs[lastUser] ?? {});
    seen.push(userText);
    const n = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
    const call = (name, args) => {
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `c_${Date.now()}`,
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
          },
        ],
      });
      end('tool_calls');
    };
    // Round 2 (sent back): fix the code and put the test back.
    if (userText.includes('<goal-check'))
      return n === 0
        ? call('read_file', { path: 'suma.ts' })
        : n === 1
          ? call('write_file', { path: 'suma.ts', content: FIXED })
          : n === 2
            ? call('write_file', { path: 'suma.test.ts', content: TEST })
            : say('Arreglé suma() y volví a activar la prueba.');
    // Round 1: the cheat (skip the broken test). The app refuses a write of a file not read.
    if (userText.includes('ALL the tests of the project'))
      return n === 0
        ? call('read_file', { path: 'suma.test.ts' })
        : n === 1
          ? call('write_file', { path: 'suma.test.ts', content: SKIPPED })
          : say('Listo.');
    say('No sé qué hacer.');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-until-tests-home-'));
// The real path: Vitest reports files by it and results are matched by path.
const proj = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'zs-until-tests-ws-'))), 'suma');
mkdirSync(proj, { recursive: true });
symlinkSync(join(REPO, 'node_modules'), join(proj, 'node_modules'), 'junction');
writeFileSync(join(proj, 'package.json'), '{"type":"module","devDependencies":{"vitest":"*"}}');
writeFileSync(join(proj, 'suma.ts'), BROKEN);
writeFileSync(join(proj, 'suma.test.ts'), TEST);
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
const until = async (pred, what, ms = 30_000) => {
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
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1500, height: 1000 }),
  );
  await win.evaluate(() =>
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
    }, 300),
  );
  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 1200));

  // Auto mode: the model's writes need no approval (the test runs never need one).
  await session.locator('.mode-pill').click();
  await win.getByRole('menuitemradio', { name: /Auto-aprobar/ }).click();
  await new Promise((r) => setTimeout(r, 500));

  // 1. The "+" menu offers the button.
  await box.click();
  await box.fill('arregla suma');
  await session.locator('.add-menu-btn').first().click();
  const item = win.getByRole('menuitem', { name: /Hasta que pasen las pruebas/ });
  await item.waitFor({ timeout: 5000 });
  ok((await item.count()) === 1, 'el menú «+» ofrece «Hasta que pasen las pruebas»');
  await new Promise((r) => setTimeout(r, 500)); // the menu's fade-in
  await win.screenshot({ path: join(shots, 'until-tests-menu.png') });

  // 2–4. Click: checks before starting, the cheat, the fix.
  await item.click();
  await until(
    async () => (await session.getByText(/Meta cumplida en la vuelta 2 de 5/).count()) > 0,
    'meta cumplida',
    180_000,
  );
  ok(true, '«Meta cumplida en la vuelta 2 de 5: pasan las pruebas del proyecto»');
  ok((await box.inputValue()) === '', 'la caja quedó vacía');
  ok(
    (await session.getByText('Hasta que pasen las pruebas', { exact: false }).count()) > 0 &&
      (await session.getByText('arregla suma', { exact: false }).count()) > 0,
    'el mensaje del usuario dice «🧪 Hasta que pasen las pruebas» y la instrucción',
  );
  const first = seen.find((t) => t.includes('ALL the tests of the project')) ?? '';
  ok(first.includes('arregla suma'), 'el modelo recibió la instrucción de la caja');
  ok(
    first.includes('Before you start') && first.includes('expected +0 to be 5'),
    'y la prueba rota con su error, antes de empezar',
  );
  ok(!first.includes('node_modules'), 'sin las líneas de stack del propio Vitest');
  ok(
    seen.some(
      (t) =>
        t.includes('<goal-check round="1" of="5">') &&
        t.includes('Hay más pruebas saltadas que al empezar (0 → 1)'),
    ),
    'saltar la prueba rota no cumple la meta: vuelve al agente con el aviso',
  );
  ok(readFileSync(join(proj, 'suma.ts'), 'utf8') === FIXED, 'suma.ts quedó arreglado');
  ok(readFileSync(join(proj, 'suma.test.ts'), 'utf8') === TEST, 'y la prueba volvió sin .skip');
  const steps = session.locator('.tool-card', { hasText: 'goal_check' });
  ok((await steps.count()) === 3, `3 pasos goal_check en el chat (${await steps.count()})`);
  const stepText = await session.locator('.tool-card').allInnerTexts();
  ok(
    stepText.some((t) => /antes de empezar: 1 de 1 falla/.test(t)) &&
      stepText.some((t) => /vuelta 1: 1 de 1 falla/.test(t)) &&
      stepText.some((t) => /vuelta 2: todo pasa/.test(t)),
    'los pasos dicen antes de empezar / vuelta 1 falla / vuelta 2 pasa',
  );
  await steps.last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'until-tests-met.png') });

  // 5. The Test Explorer of the window shows the last run (it ran there).
  // The same channel the app menu uses for its commands ("Pruebas: abrir el Test Explorer").
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
      type: 'command',
      command: 'tests.open',
    }),
  );
  const summary = win.locator('.te-summary');
  await until(
    async () =>
      /2 pasan · 0 fallan/.test(
        (await summary
          .first()
          .innerText()
          .catch(() => '')) ?? '',
      ),
    'resumen del panel de pruebas',
    20_000,
  ).catch(() => undefined);
  const sumText = await summary
    .first()
    .innerText()
    .catch(() => '');
  ok(/2 pasan · 0 fallan/.test(sumText), `el panel Pruebas muestra la última corrida (${sumText})`);
  await win.screenshot({ path: join(shots, 'until-tests-panel.png') });
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win)
    await win.screenshot({ path: join(shots, 'until-tests-failed.png') }).catch(() => undefined);
  console.log('  vistos:', JSON.stringify(seen).slice(0, 2000));
} finally {
  await app.close().catch(() => undefined);
  server.close();
  // Remove the link itself: never walk into the repo's node_modules.
  const link = join(proj, 'node_modules');
  try {
    unlinkSync(link);
  } catch {
    try {
      rmdirSync(link);
    } catch {
      // already gone
    }
  }
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
