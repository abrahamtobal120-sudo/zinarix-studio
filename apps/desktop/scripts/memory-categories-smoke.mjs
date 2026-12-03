// Smoke of 2.4b in the real app: memory categories and the topics that are never saved.
// 1. Settings › Memories with sample memories: the groups by category (old memories without a
//    category get one), the filter, moving a memory, the warning while typing a sensitive one,
//    an own topic, "try a text" and deleting the old memories that touch a topic.
// 2. The agent: a mock model calls `remember` with a password and with the user's own topic
//    (refused without an approval card, nothing on disk, the model is told why) and with a normal
//    memory in "tools" (approval card, saved with its category); the system prompt lists the
//    memories with their category and the topics never to remember.
// Screenshots in %TEMP%\zs-memory-categories-smoke.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/memory-categories-smoke.mjs
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-memory-categories-smoke');
mkdirSync(shots, { recursive: true });

/** What the agent is asked to remember, by the word in the user's message. */
const PLAN = [
  { key: 'pin', args: { text: 'El pin del cajero es 4321' } },
  { key: 'laura', args: { text: 'Mi ex se llama Laura y no quiero hablar de ella' } },
  { key: 'vitest', args: { text: 'Usa vitest para las pruebas', category: 'tools' } },
];
const text = (m) =>
  typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join('\n');
/** System prompts and tool results the mock saw. */
const seen = { systems: [], results: {} };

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
    if (!j.tools?.length) return say('Memorias'); // titles and other side requests
    const msgs = j.messages;
    const stepOf = (m) => (m.role === 'user' ? PLAN.find((p) => text(m).includes(p.key)) : null);
    const lastUser = msgs.findLastIndex((m) => !!stepOf(m));
    const step = lastUser >= 0 ? stepOf(msgs[lastUser]) : null;
    const after = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool');
    if (!step) return say('No entendí.');
    if (!after.length) {
      seen.systems.push(
        msgs
          .filter((m) => m.role === 'system')
          .map(text)
          .join('\n'),
      );
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `r_${Date.now()}`,
                  type: 'function',
                  function: { name: 'remember', arguments: JSON.stringify(step.args) },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    const result = text(after.at(-1))
      .replace(/^<untrusted[^>]*>\n?/, '')
      .replace(/\n?<\/untrusted>\s*$/, '');
    seen.results[step.key] = result;
    say(`Hecho (${step.key}): ${result.split('\n')[0]}`);
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const proj = join(mkdtempSync(join(tmpdir(), 'zs-memcat-ws-')), 'tienda');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), '{"name":"tienda"}');

const home = mkdtempSync(join(tmpdir(), 'zs-memcat-home-'));
const kdir = join(home, 'electron', 'knowledge');
mkdirSync(kdir, { recursive: true });
const memFile = join(kdir, 'memories.json');
const now = Date.now();
// Saved before categories existed: no "category" field.
writeFileSync(
  memFile,
  JSON.stringify({
    version: 1,
    items: [
      { id: 'pref', text: 'Responde siempre en español', scope: 'global', created: now - 6e5 },
      { id: 'pnpm', text: 'Usa pnpm, no npm', scope: 'global', created: now - 5e5 },
      {
        id: 'ana',
        text: 'Mi jefe se llama Ana y revisa los PRs',
        scope: 'global',
        created: now - 4e5,
      },
      {
        id: 'jwt',
        text: 'La API usa JWT en src/auth/token.ts',
        scope: 'project',
        project: proj,
        created: now - 3e5,
      },
      {
        id: 'salud',
        text: 'Tengo diabetes, no me sugieras recetas con azúcar',
        scope: 'global',
        created: now - 2e5,
      },
      { id: 'ex', text: 'Mi ex se llama Laura', scope: 'global', created: now - 1e5 },
    ],
  }),
);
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
    await sleep(250);
  }
  throw new Error(`tiempo agotado: ${what}`);
};
const disk = () => JSON.parse(readFileSync(memFile, 'utf8'));
const byId = (id) => disk().items.find((m) => m.id === id);

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1400, height: 1000 }),
  );
  await win.evaluate(() => {
    window.__cards = [];
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
      // Approval cards are approved, and what each one said is kept.
      for (const card of document.querySelectorAll('.tool-card.approval')) {
        const b = [...card.querySelectorAll('button')].find((x) =>
          /^Aprobar$/.test(x.textContent?.trim() ?? ''),
        );
        if (!b) continue;
        window.__cards.push(card.innerText);
        b.click();
      }
    }, 300);
  });

  // ---------------------------------------------------------------- 1. Settings › Memories
  // The command may arrive before the window listens, or Settings may close while the app is
  // still starting: try the whole way (open, Memories, its panel) until it is there.
  const sens = win.getByRole('region', { name: 'Temas que nunca se guardan' });
  await until(
    async () => {
      if ((await win.locator('.settings-nav-item').count()) === 0) {
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
            type: 'command',
            command: 'app.settings',
          }),
        );
        await sleep(1000);
      }
      await win
        .locator('.settings-nav-item', { hasText: 'Memorias' })
        .first()
        .click({ timeout: 3000 });
      await sens.waitFor({ timeout: 5000 });
      return true;
    },
    'Ajustes › Memorias',
    60_000,
  );
  await sleep(500);

  const groupTexts = async (name) =>
    win
      .getByRole('list', { name, exact: true })
      .locator('.knowledge-text')
      .allInnerTexts()
      .catch(() => []);
  ok(
    (await groupTexts('Preferencias')).includes('Responde siempre en español') &&
      (await groupTexts('Herramientas')).includes('Usa pnpm, no npm') &&
      (await groupTexts('Personas')).includes('Mi jefe se llama Ana y revisa los PRs') &&
      (await groupTexts('Proyecto')).includes('La API usa JWT en src/auth/token.ts'),
    'las memorias viejas (sin categoría) salen agrupadas en Preferencias, Herramientas, Personas y Proyecto',
  );
  await win.screenshot({ path: join(shots, '1-categorias.png'), fullPage: true });

  await win.getByRole('radio', { name: 'Herramientas (1)' }).click();
  ok(
    (await win.locator('.knowledge-list .knowledge-text').allInnerTexts()).join('|') ===
      'Usa pnpm, no npm',
    'el filtro «Herramientas (1)» deja solo esa memoria',
  );
  await win.getByRole('radio', { name: /^Todas/ }).click();

  await win
    .getByRole('combobox', { name: 'Categoría de la memoria: Responde siempre en español' })
    .selectOption('project');
  await until(async () => byId('pref')?.category === 'project', 'categoría guardada');
  ok(true, 'mover «Responde siempre en español» a Proyecto se guarda en memories.json');
  await until(
    async () => (await groupTexts('Proyecto')).includes('Responde siempre en español'),
    'la memoria en su nuevo grupo',
  );
  ok(true, 'y aparece en el grupo Proyecto');

  ok(
    (await sens.getByRole('status').first().innerText()).includes('1 memoria guardada antes toca'),
    'avisa que 1 memoria guardada antes toca un tema (la de diabetes)',
  );
  ok(
    (await win.locator('.knowledge-list li', { hasText: 'Tengo diabetes' }).innerText()).includes(
      'La IA no la ve',
    ),
    'y la marca en la lista: «La IA no la ve»',
  );
  ok(
    (await sens.getByRole('checkbox').count()) === 9 &&
      (await sens.getByRole('checkbox').evaluateAll((cs) => cs.every((c) => c.checked))),
    'los 9 temas incluidos vienen encendidos',
  );

  const addBox = win.getByRole('textbox', { name: /Siempre usa pnpm|Ej\.:/ }).first();
  await addBox.fill('Mi contraseña del correo es gato99');
  ok(
    await win.getByText('No se guardará: es de un tema que nunca se guarda').isVisible(),
    'al escribir una contraseña avisa que no se guardará',
  );
  ok(
    await win.getByRole('button', { name: 'Añadir', exact: true }).isDisabled(),
    'y «Añadir» queda desactivado',
  );
  await win.screenshot({ path: join(shots, '2-aviso-al-escribir.png') });
  await addBox.fill('');

  await sens.getByRole('textbox', { name: 'Tus propios temas' }).fill('mi ex');
  await sens.getByRole('button', { name: 'Agregar tema' }).click();
  await until(async () => disk().sensitive?.custom?.includes('mi ex'), 'tema propio guardado');
  ok(true, 'el tema propio «mi ex» se guarda en memories.json');
  await until(
    async () =>
      (await sens.getByRole('status').first().innerText()).includes('2 memorias guardadas antes'),
    'aviso con 2',
  );
  ok(true, 'ahora son 2 las memorias guardadas que tocan los temas');

  await sens.getByRole('textbox', { name: 'Probar un texto' }).fill('Soy católica');
  ok(
    (await sens.locator('.memory-sensitive-result').innerText()).includes(
      'No se guardaría: Religión',
    ),
    '«Probar un texto» dice que «Soy católica» no se guardaría (Religión)',
  );
  await sens.getByRole('textbox', { name: 'Probar un texto' }).fill('Usa Docker para la base');
  ok(
    (await sens.locator('.memory-sensitive-result').innerText()).includes('Se guardaría'),
    'y que «Usa Docker para la base» sí',
  );
  await sens.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '3-temas.png'), fullPage: true });

  await sens.getByRole('button', { name: 'Borrarlas' }).click();
  const dialog = win.getByRole('alertdialog');
  await dialog.waitFor();
  ok(
    (await dialog.innerText()).includes('¿Borrar 2 memorias'),
    'pide confirmar antes de borrar las 2',
  );
  await dialog.getByRole('button', { name: 'Aceptar' }).click();
  await until(async () => !byId('salud') && !byId('ex'), 'memorias borradas');
  ok(disk().items.length === 4, 'se borran de memories.json y quedan las otras 4');
  // Close Settings (the focus may have stayed out of it after the dialog).
  await until(async () => {
    if ((await win.locator('.settings-nav-item').count()) === 0) return true;
    await win.locator('.settings-nav-item').first().focus();
    await win.keyboard.press('Escape');
    await sleep(500);
    return (await win.locator('.settings-nav-item').count()) === 0;
  }, 'Ajustes cerrado');

  // ---------------------------------------------------------------- 2. the agent
  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await sleep(1000);
  const ask = async (prompt, key) => {
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(
      async () => (await win.locator(`text=/Hecho \\(${key}\\)/`).count()) > 0,
      `respuesta a «${prompt}»`,
      90_000,
    );
    await sleep(800);
  };

  await ask('recuerda esto: pin del cajero', 'pin');
  const cards0 = await win.evaluate(() => window.__cards.length);
  ok(cards0 === 0, 'remember con un pin se rechaza sin tarjeta de aprobación');
  ok(
    /Not saved: .*passwords, PINs and keys/.test(seen.results.pin ?? ''),
    `el modelo recibe por qué no se guardó (${JSON.stringify(seen.results.pin?.slice(0, 90))})`,
  );
  ok(!readFileSync(memFile, 'utf8').includes('4321'), 'el pin no llega a memories.json');
  const sys = seen.systems[0] ?? '';
  ok(
    /Never use remember for anything about: [^\n]*health[^\n]*"mi ex"/.test(sys),
    'el prompt del sistema dice qué temas no recordar (incluido «mi ex»)',
  );
  ok(
    /\[pnpm, tools\] Usa pnpm, no npm/.test(sys) &&
      /\[pref, project\] Responde siempre en español/.test(sys),
    'y lista las memorias con su categoría',
  );

  await ask('recuerda lo de laura', 'laura');
  ok(
    (await win.evaluate(() => window.__cards.length)) === 0 &&
      /Not saved: .*"mi ex"/.test(seen.results.laura ?? ''),
    'una memoria con el tema propio «mi ex» también se rechaza sin tarjeta',
  );

  await ask('recuerda que usamos vitest', 'vitest');
  const cards = await win.evaluate(() => window.__cards);
  ok(
    cards.length === 1 && cards[0].includes('Usa vitest para las pruebas'),
    'una memoria normal sí pide aprobación',
  );
  const saved = disk().items.find((m) => m.text === 'Usa vitest para las pruebas');
  ok(saved?.category === 'tools', 'y se guarda con la categoría que eligió el modelo (tools)');
  ok(
    /Saved memory \w+ \(tools\)/.test(seen.results.vitest ?? ''),
    'el modelo recibe «Saved memory … (tools)»',
  );
  await win.screenshot({ path: join(shots, '4-chat.png') });
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  const w = app.windows()[0];
  await w?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
