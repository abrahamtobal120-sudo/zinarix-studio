// Smoke of 4.4a in the real app: external agents over ACP (main/acp.ts, AcpSession.tsx).
// The fake ACP agent (test/fixtures/acp/fake-agent.mjs) is added as the user's own agent
// in settings (acpAgents). Checks:
// 1. The palette command «Agente externo (ACP)» opens the Agents board and the launcher with
//    the five known agents (each found or «(no instalado)») and the user's one.
// 2. Starting it with «edita a.txt»: the session shows the permission with the diff; the
//    board card is in «Esperando permiso»; «Aprobar» on the board writes the file, and the
//    card goes to «Listo para revisar».
// 3. «Abrir chat» on the card opens the session: «Listo (yes).», «Cambios (1)».
// 4. «corre» → «Correr» in the session runs a command in a terminal: its output, exit code
//    and the cost.
// 5. The mode selector changes the agent's mode; «Deshacer» puts a.txt back.
// 6. «espera» → «Detener» cancels the waiting permission («permiso: cancelled»).
// 7. «Terminar sesión» closes it.
// 8. With a real agent: Gemini CLI (`gemini --acp`) when it is installed — the session
//    starts, gets an answer or asks to log in (reported, not a failure).
// 9. No page errors. Screenshots in %TEMP%\zs-acp-smoke\shots.
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/acp-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = join(tmpdir(), 'zs-acp-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const home = mkdtempSync(join(tmpdir(), 'zs-acp-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-acp-ws-')), 'proyecto');
mkdirSync(join(proj, '.git'), { recursive: true });
writeFileSync(join(proj, 'a.txt'), 'hola\n');
writeFileSync(join(proj, 'README.md'), '# Proyecto\n');
const fake = resolve('test/fixtures/acp/fake-agent.mjs');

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
    await sleep(200);
  }
  throw new Error(`tiempo agotado: ${what}`);
};

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
const errors = [];
let win;
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) });
try {
  win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1400, height: 950 }),
  );
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  await sleep(1000);
  await win.keyboard.press('Escape');
  await win.evaluate(
    ([node, script]) =>
      window.omni.app.setPrefs({
        acpAgents: [{ id: 'falso', name: 'Agente falso', command: node, args: [script] }],
      }),
    [process.execPath, fake],
  );
  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, c) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command: c,
        }),
      id,
    );

  // 1 ------------------------------------------------------------ launcher
  await command('agents.acp');
  const launch = win.locator('.acp-launch');
  await launch.waitFor({ timeout: 15_000 });
  ok(await win.locator('.agents-board').isVisible(), 'el comando abre el tablero de Agentes');
  const options = await launch.locator('select option').allTextContents();
  console.log('  agentes:', options.join(' | '));
  for (const name of ['Claude Code', 'Codex', 'Gemini CLI', 'Junie', 'OpenCode'])
    ok(
      options.some((o) => o.startsWith(name)),
      `el lanzador ofrece ${name}`,
    );
  ok(
    options.some((o) => o.startsWith('Agente falso (propio)')),
    'y el agente propio de settings.json',
  );
  await launch.locator('select').selectOption('falso');
  ok(
    (await launch.locator('.acp-cmd').textContent()).includes('fake-agent.mjs'),
    'muestra el comando que va a correr',
  );
  await launch.locator('textarea').fill('edita a.txt');
  await shot('01-lanzador');
  await launch.getByRole('button', { name: 'Iniciar', exact: true }).click();

  // 2 ------------------------------------------------------------ permission + board
  const session = win.locator('.acp-session');
  await session.waitFor({ timeout: 15_000 });
  const ask = session.locator('.acp-ask');
  await ask.waitFor({ timeout: 20_000 });
  ok(
    (await ask.locator('.acp-add').allTextContents()).some((l) =>
      l.includes('línea nueva del agente'),
    ),
    'la sesión pide permiso con el diff de a.txt',
  );
  ok(
    (await ask.locator('button').allTextContents()).join('|') ===
      'Permitir|Permitir siempre|Rechazar',
    'con las opciones del propio agente',
  );
  ok(readFileSync(join(proj, 'a.txt'), 'utf8') === 'hola\n', 'todavía no escribe nada');
  await shot('02-permiso-en-la-sesion');
  await win.keyboard.press('Escape');
  await session.waitFor({ state: 'detached' });
  const waitingCol = win.locator('.ab-col[data-state="waiting"]');
  const card = waitingCol.locator('.ab-card', { hasText: 'Agente falso' });
  await card.waitFor({ timeout: 10_000 });
  ok(
    (await card.textContent()).includes('edit_file'),
    'la tarjeta está en «Esperando permiso» con la edición',
  );
  await shot('03-tablero-esperando');
  await card.getByRole('button', { name: 'Aprobar', exact: true }).click();
  await until(
    async () => readFileSync(join(proj, 'a.txt'), 'utf8').includes('línea nueva'),
    'escribir a.txt',
  );
  ok(true, '«Aprobar» en el tablero: el agente escribió a.txt');
  const reviewCard = win
    .locator('.ab-col[data-state="review"]')
    .locator('.ab-card', { hasText: 'Agente falso' });
  await reviewCard.waitFor({ timeout: 10_000 });
  ok(true, 'la tarjeta pasa a «Listo para revisar»');
  await shot('04-tablero-revisar');

  // 3 ------------------------------------------------------------ open the session
  await reviewCard.getByRole('button', { name: /Abrir chat/ }).click();
  await session.waitFor({ timeout: 10_000 });
  await until(
    async () =>
      (await session.locator('.acp-agent').allTextContents()).join('').includes('Listo (yes).'),
    'respuesta',
  );
  ok(true, '«Abrir chat» abre la sesión con la respuesta del agente');
  ok(
    (await session.locator('.acp-side h3').textContent()).includes('Cambios (1)'),
    'la lista de cambios tiene a.txt',
  );

  // 4 ------------------------------------------------------------ terminal
  const compose = session.locator('.acp-compose textarea');
  await compose.fill('corre');
  await compose.press('Enter');
  await session.locator('.acp-ask').waitFor({ timeout: 15_000 });
  ok(
    (await session.locator('.acp-ask').textContent()).includes(
      "console.log('hola desde la terminal')",
    ),
    'el comando aparece en el permiso',
  );
  await session.locator('.acp-ask').getByRole('button', { name: 'Correr' }).click();
  await until(
    async () =>
      (await session.locator('.acp-term pre').allTextContents())
        .join('')
        .includes('hola desde la terminal'),
    'salida de la terminal',
  );
  ok(true, 'el comando corre en una terminal de Zinarix y se ve su salida');
  await until(
    async () =>
      (await session.locator('.acp-term-head').allTextContents()).join('').includes('código 3'),
    'código',
  );
  ok(true, 'con su código de salida');
  ok(
    (await session.locator('.acp-bar').textContent()).includes('Costo: 0.020 USD'),
    'y el costo que reporta el agente',
  );
  await shot('05-terminal');

  // 5 ------------------------------------------------------------ mode + undo
  await session.locator('.acp-mode select').selectOption('code');
  await until(
    async () => (await session.locator('.acp-mode select').inputValue()) === 'code',
    'modo',
  );
  ok(true, 'el selector cambia el modo del agente a «Código»');
  await session
    .locator('.acp-changes li', { hasText: 'a.txt' })
    .getByRole('button', { name: 'Deshacer' })
    .click();
  await win.locator('.confirm-dialog button', { hasText: 'Aceptar' }).click();
  await until(async () => readFileSync(join(proj, 'a.txt'), 'utf8') === 'hola\n', 'deshacer');
  ok(true, '«Deshacer» regresa a.txt a como estaba');
  await until(
    async () =>
      (await session.locator('.acp-changes li').first().textContent()).includes('deshecho'),
    'deshecho',
  );
  ok(true, 'y la lista lo marca «deshecho»');

  // 6 ------------------------------------------------------------ stop
  await compose.fill('espera');
  await compose.press('Enter');
  await session.locator('.acp-ask').waitFor({ timeout: 15_000 });
  await session.getByRole('button', { name: 'Detener' }).click();
  await until(
    async () =>
      (await session.locator('.acp-agent').allTextContents())
        .join('')
        .includes('permiso: cancelled'),
    'cancelado',
  );
  ok(true, '«Detener» cancela el turno y el permiso que esperaba');
  ok((await session.locator('.acp-ask').count()) === 0, 'ya no queda pregunta pendiente');
  await shot('06-detenido');

  // 7 ------------------------------------------------------------ end
  await session.getByRole('button', { name: 'Terminar sesión' }).click();
  await win.locator('.confirm-dialog button', { hasText: 'Aceptar' }).click();
  await until(
    async () => (await session.locator('.acp-bar').textContent()).includes('Cerrada'),
    'cerrada',
  );
  ok(true, '«Terminar sesión» la cierra');
  await win.keyboard.press('Escape');

  // 8 ------------------------------------------------------------ a real agent
  const agents = await win.evaluate(() => window.omni.acp.agents());
  const gemini = agents.find((a) => a.id === 'gemini');
  if (gemini?.found) {
    // Started with clicks, like the user: the launcher opens its session.
    await command('agents.acp');
    await launch.waitFor({ timeout: 15_000 });
    await launch.locator('select').selectOption('gemini');
    await launch
      .locator('textarea')
      .fill('Responde solo con la palabra: listo. No uses herramientas.');
    await launch.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await session.waitFor({ timeout: 15_000 });
    const id = (await win.evaluate(() => window.omni.acp.list())).find(
      (s) => s.agentId === 'gemini',
    )?.id;
    let last;
    await until(
      async () => {
        last = (await win.evaluate(() => window.omni.acp.list())).find((s) => s.id === id);
        return (
          last &&
          (last.state === 'auth' ||
            last.state === 'failed' ||
            (last.state === 'idle' && last.items.some((i) => i.kind === 'agent')))
        );
      },
      'Gemini CLI',
      180_000,
    ).catch(() => undefined);
    const said = last?.items
      .filter((i) => i.kind === 'agent')
      .map((i) => i.text)
      .join('');
    console.log(
      `  Gemini CLI real: estado ${last?.state}${last?.agentInfo ? ` · ${last.agentInfo.name} ${last.agentInfo.version ?? ''}` : ''}${said ? ` · respondió «${said.trim().slice(0, 80)}»` : ''}${last?.error ? ` · ${last.error.split('\n')[0]}` : ''}`,
    );
    ok(
      !!last && last.state !== 'starting' && last.state !== 'failed',
      'Gemini CLI real habla ACP con Zinarix (sesión abierta)',
    );
    if (last?.state === 'auth')
      console.log(
        `  métodos para iniciar sesión: ${last.authMethods.map((m) => m.name).join(' | ')}`,
      );
    await sleep(800);
    await shot('07-gemini-real');
    await win.keyboard.press('Escape');
    await win.evaluate((x) => window.omni.acp.close(x), id);
  } else console.log('  (Gemini CLI no está instalado: se salta el agente real)');

  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : String(e)}`);
  await shot('error').catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  await sleep(500);
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `\n${failed} fallaron` : '\nTodo bien');
console.log(`Capturas: ${shots}`);
if (existsSync(proj))
  rmSync(proj, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed ? 1 : 0);
