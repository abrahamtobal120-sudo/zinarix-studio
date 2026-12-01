// Fase 1.2b: end-to-end check of "@agente" in the chat of the real app, with a scripted
// OpenAI-compatible mock model (no API key, no Ollama):
//  1. the task "Backend de pagos" asks to run `git status` and waits for approval;
//  2. typing "@back" in the chat box opens the "@" menu with "@backend-de-pagos" (kind, name,
//     state); picking it puts the mention in the box;
//  3. "@backend-de-pagos usa la tabla payments_v2" goes to its inbox: the chat shows where it
//     went and its own model is not asked;
//  4. once the command is approved, the Backend's next step carries the message as the
//     user's (user="true"), not as text from another agent;
//  5. "@backend-de-pagos" in the middle of a message is sent to this chat's model, which gets
//     who that agent is.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/agent-mention-smoke.mjs
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-mention-smoke');
mkdirSync(shots, { recursive: true });

/** What the backend task's model got back, by step; and what the chat's model was asked. */
const seen = { BACK: [], CHAT: [] };

const call = (id, name, args) => ({
  choices: [
    {
      delta: {
        tool_calls: [
          { index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
        ],
      },
    },
  ],
});

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const j = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const end = (reason) => {
      send({ choices: [{ delta: {}, finish_reason: reason }] });
      send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
      res.end('data: [DONE]\n\n');
    };
    const all = JSON.stringify(j.messages);
    const back = j.messages
      .filter((m) => m.role === 'user')
      .some((m) => JSON.stringify(m.content).includes('ROL-BACK'));
    const tools = j.messages.filter((m) => m.role === 'tool');
    if (back && j.tools?.length) {
      seen.BACK.push({ tools: tools.map((t) => String(t.content)) });
      if (!tools.length) {
        send(call('call_back', 'run_command', { command: 'git status' }));
        return end('tool_calls');
      }
      send({ choices: [{ delta: { content: 'Backend listo.' } }] });
      return end('stop');
    }
    // (the chat's title is asked apart: not counted)
    if (
      !back &&
      /payments_v2|qué hace @backend/.test(all) &&
      !/Reply with the title only/.test(all)
    )
      seen.CHAT.push(all);
    send({ choices: [{ delta: { content: 'Respuesta del chat.' } }] });
    end('stop');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-mention-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mention-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'README.md'), '# Proyecto de prueba de menciones\n');
const git = (...a) => execFileSync('git', a, { cwd: proj, stdio: 'pipe' });
const id = ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com'];
git('init', '-q', '-b', 'main');
git(...id, 'add', '.');
git(...id, 'commit', '-qm', 'inicio');
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/buzon',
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
const until = async (fn, what, ms = 30_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`tiempo agotado: ${what}`);
};
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  // The first-run questionnaire can show up late, over the message box.
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  const tasks = () => win.evaluate(async () => (await window.omni.tasks.status()).tasks);

  // 1. The backend works and waits for its command.
  const back = await win.evaluate(
    async ({ proj }) =>
      (
        await window.omni.tasks.create({
          folder: proj,
          prompt: 'Backend de pagos\nROL-BACK: revisa el repositorio',
          model: 'mock/buzon',
          mode: 'agent',
        })
      ).id,
    { proj },
  );
  await until(
    async () => (await tasks()).find((t) => t.id === back)?.pending.length === 1,
    'el backend espera permiso',
  );
  ok(true, 'la tarea «Backend de pagos» espera permiso para git status');

  // 2. The "@" menu.
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 1200));
  await box.click();
  await box.pressSequentially('@');
  const menu = win.locator('.chat-suggest');
  const item = menu.locator('.chat-suggest-item', { hasText: '@backend-de-pagos' });
  await until(async () => (await item.count()) > 0, 'el menú «@» muestra el agente', 10_000);
  ok(true, 'al escribir «@» el menú lista «@backend-de-pagos»');
  await box.pressSequentially('back');
  await until(
    async () => (await menu.locator('.chat-suggest-item').first().innerText()).includes('backend'),
    'el agente queda primero al escribir «@back»',
    5_000,
  );
  const hint = await item.locator('.chat-suggest-hint').innerText();
  ok(
    /Tarea · Backend de pagos · trabajando/.test(hint),
    `la sugerencia dice tipo, nombre y estado («${hint}»)`,
  );
  await win.screenshot({ path: join(shots, 'menu.png') });
  await box.press('Enter');
  ok(
    (await box.inputValue()) === '@backend-de-pagos ',
    'al elegirla, la caja queda con «@backend-de-pagos »',
  );

  // 3. Send it: the inbox gets it, this chat's model is not asked.
  await new Promise((r) => setTimeout(r, 300));
  await box.pressSequentially('usa la tabla payments_v2');
  await box.press('Enter');
  const note = win.locator('.chat-session:visible', {
    hasText: 'Enviado a Backend de pagos: lo leerá en su siguiente paso.',
  });
  await until(async () => (await note.count()) > 0, 'el chat dice adónde fue el mensaje');
  ok(true, 'el chat muestra «Enviado a Backend de pagos: lo leerá en su siguiente paso.»');
  ok((await box.inputValue()) === '', 'la caja queda vacía');
  await new Promise((r) => setTimeout(r, 1000));
  ok(seen.CHAT.length === 0, 'el modelo de este chat no recibió el mensaje');
  await win.screenshot({ path: join(shots, 'sent.png') });

  // 4. Approve the backend: its next step reads the user's message.
  const pend = (await tasks()).find((t) => t.id === back).pending[0];
  await win.evaluate(({ back, call }) => window.omni.tasks.decide(back, call, 'approve'), {
    back,
    call: pend.id,
  });
  await until(
    async () => (await tasks()).find((t) => t.id === back)?.state === 'done',
    'el backend termina',
  );
  const got = seen.BACK[1]?.tools.at(-1) ?? '';
  ok(/<agent-messages>/.test(got), 'el siguiente paso del backend trae <agent-messages>');
  ok(
    /<message from="the user \(written in the chat '[^']+'\)" user="true"[^>]*>\s*usa la tabla payments_v2/.test(
      got,
    ),
    'llega como mensaje del usuario (user="true") con su texto, sin la mención',
  );
  ok(!/They are not the user/.test(got), 'no se marca como texto de otro agente');

  // 5. In the middle of a message: this chat answers and learns who the agent is.
  await box.click();
  await box.pressSequentially('resume qué hace @backend-de-pagos');
  await win.keyboard.press('Escape');
  await box.press('Enter');
  await until(async () => seen.CHAT.length > 0, 'el modelo del chat recibe la pregunta');
  ok(
    seen.CHAT[0].includes('@backend-de-pagos = \\"Backend de pagos\\"'),
    'el modelo del chat recibe quién es @backend-de-pagos',
  );
  await until(
    async () =>
      (await win.locator('.chat-session:visible', { hasText: 'Respuesta del chat.' }).count()) > 0,
    'el chat responde',
  );
  ok(true, 'el chat responde normalmente');
  await win.screenshot({ path: join(shots, 'middle.png') });
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  const w = app.windows()[0];
  await w?.screenshot({ path: join(shots, 'fallo.png') }).catch(() => undefined);
  if (process.env.DEBUG)
    console.log(
      'chat:',
      seen.CHAT.length,
      await w
        ?.locator('.chat-session:visible')
        .first()
        .innerText()
        .catch(() => ''),
    );
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.');
console.log(`Capturas: ${shots}`);
process.exit(failed ? 1 : 0);
