// Smoke of 4.2b in the real app: Zinarix as an MCP server over local HTTP with a token. An MCP
// client of the official SDK (@modelcontextprotocol/sdk, Streamable HTTP, like Claude Code with
// `--transport http`) talks to the app that runs here.
// Checks:
// 1. Settings → MCP: with «Exponer Zinarix por MCP» on, «También por HTTP local con token» is
//    off by default and nothing listens.
// 2. Turned on: «Escuchando en http://127.0.0.1:<port>/mcp», the token hidden («Mostrar» shows
//    the one in mcp-http.json), the configs for Claude Code and JSON.
// 3. Another port from Settings: it moves there.
// 4. Without the token: 401. With it, the SDK client lists the white list; Settings shows it
//    connected as «HTTP · Claude Code 9.9.9».
// 5. cad_info runs without asking and sees the project's .scad.
// 6. The white list is editable: unchecking docker_run and checking image_info changes the
//    client's list (it is told with list_changed).
// 7. docker_pull waits on the Agents board; «Rechazar» → the client gets the refusal.
// 8. «Regenerar»: the old token gets 401.
// 9. Turned off: nothing listens. No page errors. Screenshots in %TEMP%\zs-mcp-http-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/mcp-http-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

const root = join(tmpdir(), 'zs-mcp-http-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const home = mkdtempSync(join(tmpdir(), 'zs-mcphttp-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mcphttp-ws-')), 'taller');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'taller' }));
writeFileSync(join(proj, 'soporte.scad'), 'cube([20, 10, 5]);\n');
const tokenFile = join(home, 'mcp-http.json');
const PORT2 = 47931;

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
const text = (r) => (r.content ?? []).map((c) => c.text ?? '').join('\n');
const post = (url, token, body) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(
      body ?? {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'curl' } },
      },
    ),
  });
const refused = (url) =>
  post(url, 'x').then(
    () => false,
    () => true,
  );

const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
});
const errors = [];
let win;
let client;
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

  const openSettings = async () => {
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const find = (items) => {
        for (const it of items) {
          if (it.label === 'Ajustes…') return it;
          const sub = it.submenu && find(it.submenu.items);
          if (sub) return sub;
        }
        return null;
      };
      find(Menu.getApplicationMenu()?.items ?? []).click(
        undefined,
        BrowserWindow.getAllWindows()[0],
      );
    });
    await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  };

  // 1 ------------------------------------------------------------ HTTP off by default
  await openSettings();
  const section = win.locator('section.mcp-serve');
  await section.waitFor();
  await section.getByRole('switch', { name: 'Exponer Zinarix por MCP' }).check();
  await until(async () => /Escuchando · \d+ herramientas/.test(await section.innerText()), 'stdio');
  const httpSw = section.getByRole('switch', { name: 'También por HTTP local con token' });
  ok(!(await httpSw.isChecked()), '«También por HTTP local con token» viene apagado');
  ok(await refused('http://127.0.0.1:47821/mcp'), 'apagado, nada escucha en el puerto 47821');

  // 2 ------------------------------------------------------------ turned on
  await httpSw.check();
  await until(
    async () => (await section.innerText()).includes('Escuchando en http://127.0.0.1:47821/mcp'),
    'http escuchando',
  );
  ok(true, 'encendido: «Escuchando en http://127.0.0.1:47821/mcp»');
  const fileToken = JSON.parse(readFileSync(tokenFile, 'utf8')).token;
  const tokenCode = section.locator('code.mcp-serve-token');
  await until(async () => (await tokenCode.innerText()).endsWith(fileToken.slice(-4)), 'token');
  const masked = await tokenCode.innerText();
  ok(
    masked.startsWith('••••') && !masked.includes(fileToken),
    'el token se muestra oculto (solo los últimos 4)',
  );
  const before = await section.innerText();
  ok(
    before.includes('claude mcp add --transport http zinarix http://127.0.0.1:47821/mcp') &&
      before.includes('"type": "http"') &&
      !before.includes(fileToken),
    'muestra la config de Claude Code y JSON sin el token a la vista',
  );
  await section.getByRole('button', { name: 'Mostrar' }).click();
  ok((await tokenCode.innerText()) === fileToken, '«Mostrar» enseña el token de mcp-http.json');
  await section.getByRole('button', { name: 'Ocultar' }).click();

  // 3 ------------------------------------------------------------ another port
  const portInput = section.getByLabel('Puerto');
  await portInput.fill(String(PORT2));
  await portInput.press('Enter');
  const url = `http://127.0.0.1:${PORT2}/mcp`;
  await until(async () => (await section.innerText()).includes(`Escuchando en ${url}`), 'puerto');
  ok(await refused('http://127.0.0.1:47821/mcp'), `cambió al puerto ${PORT2} y dejó el anterior`);

  // 4 ------------------------------------------------------------ 401 and the SDK client
  const r401 = await post(url, '');
  ok(r401.status === 401, 'sin token contesta 401');
  ok((await post(url, 'f'.repeat(64))).status === 401, 'con un token equivocado, 401');
  let changes = 0;
  client = new Client({ name: 'claude-code', version: '9.9.9' });
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    changes++;
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${fileToken}` } },
    }),
  );
  const names = (await client.listTools()).tools.map((t) => t.name);
  ok(
    ['browser_open', 'video_state', 'cad_info', 'godot_run', 'docker_run', 'mail_list'].every((n) =>
      names.includes(n),
    ) && !names.includes('run_command'),
    `con el token lista las herramientas (${names.length})`,
  );
  await until(
    async () => /HTTP\s*Claude Code 9\.9\.9/.test(await section.innerText()),
    'conectado por HTTP en Ajustes',
  );
  ok(true, 'Ajustes lo muestra conectado: «HTTP · Claude Code 9.9.9»');

  // 5 ------------------------------------------------------------ a read runs on its own
  const cad = await client.callTool({ name: 'cad_info', arguments: {} });
  ok(!cad.isError && text(cad).includes('soporte.scad'), 'cad_info corre sin preguntar');

  // 6 ------------------------------------------------------------ editable white list
  const picker = section.locator('details.mcp-serve-tools');
  await picker.locator('summary').click();
  const dockerBox = picker.getByRole('checkbox', { name: 'docker_run' });
  const imageBox = picker.getByRole('checkbox', { name: /^image_info/ });
  ok(
    (await dockerBox.isChecked()) && !(await imageBox.isChecked()),
    'la lista: docker_run marcada, image_info (opcional) sin marcar',
  );
  await dockerBox.uncheck();
  await imageBox.check();
  await until(async () => changes >= 2, 'list_changed');
  const edited = (await client.listTools()).tools.map((t) => t.name);
  ok(
    !edited.includes('docker_run') && edited.includes('image_info'),
    'el cliente ve la lista editada (sin docker_run, con image_info)',
  );
  const gone = await client.callTool({ name: 'docker_run', arguments: { image: 'alpine:3' } });
  ok(gone.isError && /does not offer/.test(text(gone)), 'docker_run ya no se puede llamar');
  await picker.locator('fieldset', { hasText: 'Imágenes' }).scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '1-lista.png') });
  await section
    .getByRole('switch', { name: 'También por HTTP local con token' })
    .scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '2-http.png') });

  // 7 ------------------------------------------------------------ approval on the board
  await win.keyboard.press('Escape');
  const pull = client.callTool({ name: 'docker_pull', arguments: { image: 'alpine:3' } });
  const pendingItem = win.locator('.status-agents');
  await until(
    async () => (await pendingItem.getAttribute('aria-label')) === '1 esperando permiso',
    'contador',
  );
  await pendingItem.click();
  const card = win.locator('.ab-card', { hasText: 'Claude Code (MCP)' });
  await card.waitFor({ timeout: 15_000 });
  ok(true, 'docker_pull espera en el tablero Agentes («Claude Code (MCP)»)');
  await win.screenshot({ path: join(shots, '3-tablero.png') });
  await card.getByRole('button', { name: 'Rechazar' }).click();
  const denied = await pull;
  ok(denied.isError && /denied/.test(text(denied)), '«Rechazar» → el cliente recibe el rechazo');

  // 8 ------------------------------------------------------------ new token
  await openSettings();
  await section.waitFor();
  await section.getByRole('button', { name: 'Regenerar' }).click();
  await until(
    async () => JSON.parse(readFileSync(tokenFile, 'utf8')).token !== fileToken,
    'token nuevo',
  );
  const fresh = JSON.parse(readFileSync(tokenFile, 'utf8')).token;
  ok((await post(url, fileToken)).status === 401, '«Regenerar»: el token viejo da 401');
  ok((await post(url, fresh)).status === 200, 'y el nuevo entra');
  await until(
    async () => (await tokenCode.innerText()).endsWith(fresh.slice(-4)),
    'Ajustes muestra el nuevo',
  );
  ok(true, 'Ajustes muestra el token nuevo');

  // 9 ------------------------------------------------------------ turned off
  await section.getByRole('switch', { name: 'También por HTTP local con token' }).uncheck();
  await until(() => refused(url), 'apagado');
  ok(true, 'apagado, nada escucha');
  ok(existsSync(tokenFile), 'el token se guarda para la próxima vez');
  ok(errors.length === 0, `sin errores en la página${errors.length ? `: ${errors[0]}` : ''}`);
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.stack : e}`);
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => {});
} finally {
  await client?.close().catch(() => {});
  await app.close().catch(() => {});
}
console.log(failed ? `\n${failed} fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
