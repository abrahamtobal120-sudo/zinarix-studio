// Fase 1.2a: end-to-end check of agent_message in the real app, with a scripted
// OpenAI-compatible mock model (no API key, no Ollama):
//  1. the task "Backend de pagos" asks to run `git status` and waits for approval;
//  2. the task "Frontend" calls agent_message(to: "backend de pagos") while the other works;
//  3. once the command is approved, the Backend's next step carries the message inside
//     <agent-messages>, from "Frontend";
//  4. a name that does not exist is refused, and the answer lists the agents.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/agent-inbox-smoke.mjs
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What the model of each task got back, by step. */
const seen = { BACK: [], FRONT: [] };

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
    const users = j.messages.filter((m) => m.role === 'user').map((m) => JSON.stringify(m.content));
    const who = users.some((u) => u.includes('ROL-BACK'))
      ? 'BACK'
      : users.some((u) => u.includes('ROL-FRONT'))
        ? 'FRONT'
        : null;
    const tools = j.messages.filter((m) => m.role === 'tool');
    // Titles and other side requests come without tools.
    if (!who || !j.tools?.length) {
      send({ choices: [{ delta: { content: 'Tarea' } }] });
      return end('stop');
    }
    seen[who].push({
      tools: tools.map((t) => String(t.content)),
      offered: (j.tools ?? []).map((t) => t.function?.name),
    });
    if (who === 'BACK') {
      if (!tools.length) {
        send(call('call_back', 'run_command', { command: 'git status' }));
        return end('tool_calls');
      }
      send({ choices: [{ delta: { content: 'Backend listo.' } }] });
      return end('stop');
    }
    // FRONT: one message to the backend, then one to a name that does not exist.
    if (tools.length === 0) {
      send(
        call('call_f1', 'agent_message', {
          to: 'backend de pagos',
          text: 'Cambié el tipo User en src/types.ts: ahora email es obligatorio.',
        }),
      );
      return end('tool_calls');
    }
    if (tools.length === 1) {
      send(call('call_f2', 'agent_message', { to: 'Diseño', text: 'hola' }));
      return end('tool_calls');
    }
    send({ choices: [{ delta: { content: 'Frontend listo.' } }] });
    end('stop');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-inbox-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-inbox-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'README.md'), '# Proyecto de prueba de mensajes\n');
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
  const tasks = () => win.evaluate(async () => (await window.omni.tasks.status()).tasks);
  const create = (prompt) =>
    win.evaluate(
      async ({ proj, prompt }) =>
        (
          await window.omni.tasks.create({
            folder: proj,
            prompt,
            model: 'mock/buzon',
            mode: 'agent',
          })
        ).id,
      { proj, prompt },
    );

  // 1. The backend works and waits for its command.
  const back = await create('Backend de pagos\nROL-BACK: revisa el repositorio');
  await until(
    async () => (await tasks()).find((t) => t.id === back)?.pending.length === 1,
    'el backend espera permiso',
  );
  ok(true, 'la tarea «Backend de pagos» espera permiso para git status');
  ok(
    seen.BACK[0]?.offered.includes('agent_message'),
    'el agente de la tarea tiene la herramienta agent_message',
  );

  // 2. The frontend writes to it.
  const front = await create('Frontend\nROL-FRONT: avisa al backend');
  await until(
    async () => (await tasks()).find((t) => t.id === front)?.state === 'done',
    'el frontend termina',
  );
  const sent = seen.FRONT[1]?.tools[0] ?? '';
  ok(
    /Message sent to "Backend de pagos"\. It is working now/.test(sent),
    'agent_message encontró «backend de pagos» por su nombre y dijo que lo lee en su siguiente paso',
  );
  const unknown = seen.FRONT[2]?.tools[1] ?? '';
  ok(
    /There is no agent called "Diseño"\. Agents now: .*"Backend de pagos"/.test(unknown),
    'un nombre que no existe se rechaza y lista los agentes',
  );

  // 3. Approve the backend: its next step reads the message.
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
    /<message from="Frontend"[^>]*>\s*Cambié el tipo User/.test(got),
    'el mensaje llega con su remitente «Frontend» y su texto',
  );
  ok(/On branch|En la rama|nothing to commit/i.test(got), 'junto a la salida de git status');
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
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.');
process.exit(failed ? 1 : 0);
