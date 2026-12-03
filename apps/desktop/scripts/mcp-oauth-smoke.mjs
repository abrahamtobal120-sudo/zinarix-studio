// Smoke of 4.1a in the real app: a remote MCP server protected with OAuth 2.1 (a local test
// server that is also its authorization server).
// Checks:
// 1. Settings → MCP shows the server as "falta iniciar sesión" with «Iniciar sesión», and
//    nothing is opened in the browser before the click.
// 2. The click opens the authorization page (shell.openExternal is replaced by a "browser"
//    that accepts after a moment: the real one is never opened), the row says it is waiting,
//    and then «conectado · 1 herramientas» and «Sesión iniciada · host».
// 3. Dynamic registration, PKCE S256, state and resource reached the server.
// 4. The tokens are not in plain text: mcp-oauth.json has none and the secret file is
//    encrypted (this run uses safeStorage, OMNI_NO_KEYCHAIN=1, to keep the keychain clean).
// 5. After restarting the app the server connects alone (refresh token from the store).
// 6. «Cerrar sesión» revokes the token and the server asks to sign in again; no page errors.
// Screenshots in %TEMP%\zs-mcp-oauth-smoke\shots.
//
// Run from apps/desktop after `node build.mjs` and `npx vite build`:
//   node scripts/mcp-oauth-smoke.mjs
import { _electron as electron } from 'playwright';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(tmpdir(), 'zs-mcp-oauth-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

// ---------------------------------------------------------------- the OAuth test server
const log = { registrations: 0, authorize: [], refresh: 0, revoked: [], pkceOk: 0 };
const clients = new Set();
const codes = new Map();
const access = new Set();
const refresh = new Set();
const readBody = (req) =>
  new Promise((ok) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => ok(s));
  });
const json = (res, code, v) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(v));
};
const issue = () => {
  const a = `at-${randomBytes(12).toString('hex')}`;
  const r = `rt-${randomBytes(12).toString('hex')}`;
  access.add(a);
  refresh.add(r);
  return { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r };
};
let base = '';
const server = createServer(async (req, res) => {
  const u = new URL(req.url, base);
  const issuer = `${base}/auth`;
  if (u.pathname === '/.well-known/oauth-protected-resource/mcp')
    return json(res, 200, {
      resource: `${base}/mcp`,
      authorization_servers: [issuer],
      scopes_supported: ['mcp:tools'],
    });
  if (u.pathname === '/.well-known/oauth-authorization-server/auth')
    return json(res, 200, {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      revocation_endpoint: `${issuer}/revoke`,
      code_challenge_methods_supported: ['S256'],
    });
  if (u.pathname === '/auth/register') {
    JSON.parse(await readBody(req));
    const id = `client-${++log.registrations}`;
    clients.add(id);
    return json(res, 201, { client_id: id, token_endpoint_auth_method: 'none' });
  }
  if (u.pathname === '/auth/authorize') {
    const q = u.searchParams;
    log.authorize.push(Object.fromEntries(q));
    if (!clients.has(q.get('client_id'))) return json(res, 400, { error: 'invalid_client' });
    const code = `code-${randomBytes(8).toString('hex')}`;
    codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
    const back = new URL(q.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', q.get('state'));
    back.searchParams.set('iss', issuer);
    res.writeHead(302, { location: back.toString() });
    return res.end();
  }
  if (u.pathname === '/auth/token') {
    const q = new URLSearchParams(await readBody(req));
    if (q.get('grant_type') === 'authorization_code') {
      const c = codes.get(q.get('code'));
      codes.delete(q.get('code'));
      const okPkce =
        c &&
        createHash('sha256').update(q.get('code_verifier')).digest('base64url') === c.challenge;
      if (!okPkce) return json(res, 400, { error: 'invalid_grant' });
      log.pkceOk++;
      return json(res, 200, issue());
    }
    if (q.get('grant_type') === 'refresh_token') {
      if (!refresh.delete(q.get('refresh_token')))
        return json(res, 400, { error: 'invalid_grant' });
      log.refresh++;
      return json(res, 200, issue());
    }
    return json(res, 400, { error: 'unsupported_grant_type' });
  }
  if (u.pathname === '/auth/revoke') {
    const q = new URLSearchParams(await readBody(req));
    log.revoked.push(q.get('token'));
    refresh.delete(q.get('token'));
    res.writeHead(200).end();
    return;
  }
  if (u.pathname === '/mcp') {
    if (req.method === 'DELETE') return res.writeHead(204).end();
    const tok = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!tok || !access.has(tok)) {
      res.writeHead(401, {
        'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"`,
      });
      return res.end();
    }
    const msg = JSON.parse(await readBody(req));
    if (msg.id === undefined) return res.writeHead(202).end();
    const result =
      msg.method === 'initialize'
        ? {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'demo' },
          }
        : msg.method === 'tools/list'
          ? { tools: [{ name: 'whoami', description: 'Quién eres para el servidor' }] }
          : { content: [{ type: 'text', text: 'ok' }] };
    return json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
  }
  res.writeHead(404).end();
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- helpers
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
    await sleep(150);
  }
  throw new Error(`tiempo agotado: ${what}`);
};

const home = mkdtempSync(join(tmpdir(), 'zs-mcp-oauth-home-'));
const launch = async () => {
  const app = await electron.launch({
    executablePath: 'node_modules/electron/dist/electron',
    args: ['.'],
    env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1', ZINARIX_NO_INTRO: '' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1400, height: 1000 }),
  );
  await sleep(1200);
  await win.keyboard.press('Escape');
  await win.evaluate(() =>
    document.querySelectorAll('.onboarding-backdrop').forEach((e) => e.remove()),
  );
  // The "browser": records the URL, waits a moment (the user reading the consent page),
  // then accepts by following the redirect back to Zinarix.
  await app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (url) => {
      globalThis.__opened.push(url);
      setTimeout(async () => {
        const r = await fetch(url, { redirect: 'manual' });
        const loc = r.headers.get('location');
        if (loc) await (await fetch(loc)).text();
      }, 1500);
    };
  });
  return { app, win, errors };
};

const openMcpSettings = async (app, win) => {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items) => {
      for (const it of items) {
        if (it.label === 'Ajustes…') return it;
        const sub = it.submenu && find(it.submenu.items);
        if (sub) return sub;
      }
      return null;
    };
    find(Menu.getApplicationMenu()?.items ?? []).click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await win.locator('.settings-nav-item', { hasText: 'MCP' }).click();
  await win.locator('.mcp-server').first().waitFor({ timeout: 15_000 });
};

let run = await launch();
try {
  const { app, win } = run;
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  await win.evaluate(
    (url) => window.omni.mcp.saveConfig(JSON.stringify({ mcpServers: { demo: { url } } }, null, 2)),
    `${base}/mcp`,
  );
  await openMcpSettings(app, win);
  const row = win.locator('.mcp-server', { hasText: 'demo' });

  // 1 ------------------------------------------------------------ waits for sign-in
  await until(async () => (await row.innerText()).includes('falta iniciar sesión'), 'estado auth');
  ok(true, 'el servidor queda en «falta iniciar sesión»');
  const loginBtn = row.getByRole('button', { name: 'Iniciar sesión' });
  ok(await loginBtn.isVisible(), 'hay botón «Iniciar sesión»');
  ok(
    (await row.innerText()).includes('llavero del sistema'),
    'explica que es OAuth y dónde quedan los tokens',
  );
  ok(
    (await app.evaluate(() => globalThis.__opened.length)) === 0 && log.authorize.length === 0,
    'no se abre el navegador antes del clic',
  );
  await win.screenshot({ path: join(shots, '1-falta-sesion.png') });

  // 2 ------------------------------------------------------------ signs in
  await loginBtn.click();
  await until(
    async () => (await row.innerText()).includes('Esperando a que inicies sesión'),
    'esperando',
  );
  ok(true, 'mientras tanto dice que espera al navegador, con «Cancelar»');
  ok(await row.getByRole('button', { name: 'Cancelar' }).isVisible(), 'botón «Cancelar» visible');
  await win.screenshot({ path: join(shots, '2-esperando.png') });
  await until(
    async () => (await row.innerText()).includes('conectado · 1 herramientas'),
    'conectado',
  );
  ok(true, 'después: «conectado · 1 herramientas»');
  const host = new URL(base).host;
  ok((await row.innerText()).includes(`Sesión iniciada · ${host}`), `«Sesión iniciada · ${host}»`);
  ok(await row.getByRole('button', { name: 'Cerrar sesión' }).isVisible(), 'botón «Cerrar sesión»');
  await row.getByRole('button', { name: 'Herramientas' }).click();
  ok((await row.innerText()).includes('whoami'), 'la herramienta del servidor aparece en la lista');
  await win.screenshot({ path: join(shots, '3-conectado.png') });
  const opened = await app.evaluate(() => globalThis.__opened);
  ok(
    opened.length === 1 && opened[0].startsWith(`${base}/auth/authorize?`),
    'se abrió una vez la página de autorización del servidor',
  );

  // 3 ------------------------------------------------------------ what reached the server
  const a = log.authorize[0] ?? {};
  ok(log.registrations === 1, 'registro dinámico del cliente (1 vez)');
  ok(
    a.code_challenge_method === 'S256' && log.pkceOk === 1,
    'PKCE S256 comprobado por el servidor',
  );
  ok(
    a.resource === `${base}/mcp` && /^[0-9a-f]{32}$/.test(a.state ?? ''),
    'resource y state en la petición',
  );
  ok(
    /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(a.redirect_uri ?? ''),
    'redirección loopback a 127.0.0.1',
  );

  // 4 ------------------------------------------------------------ storage
  const meta = readFileSync(join(userData, 'mcp-oauth.json'), 'utf8');
  ok(
    meta.includes('client-1') && !/at-|rt-/.test(meta),
    'mcp-oauth.json guarda el cliente pero ningún token',
  );
  const secretFiles = readdirSync(userData).filter((f) => /^mcp-oauth-[0-9a-f]+\.bin/.test(f));
  const raw = secretFiles.map((f) => readFileSync(join(userData, f), 'latin1')).join('');
  ok(
    secretFiles.length === 1 && !raw.includes('rt-'),
    'el refresh token está cifrado (no en texto plano)',
  );
  ok(
    !run.errors.length,
    `sin errores de página${run.errors.length ? `: ${run.errors.join(' | ')}` : ''}`,
  );
  await app.close();

  // 5 ------------------------------------------------------------ restart
  run = await launch();
  await openMcpSettings(run.app, run.win);
  const row2 = run.win.locator('.mcp-server', { hasText: 'demo' });
  await until(
    async () => (await row2.innerText()).includes('conectado · 1 herramientas'),
    'reconecta',
  );
  ok(
    log.authorize.length === 1 && log.refresh >= 1,
    'al reiniciar se conecta solo, renovando con el refresh token',
  );
  await run.win.screenshot({ path: join(shots, '4-reiniciado.png') });

  // 6 ------------------------------------------------------------ sign out
  await row2.getByRole('button', { name: 'Cerrar sesión' }).click();
  const dialog = run.win.locator('.confirm-backdrop');
  await dialog.waitFor({ timeout: 5000 });
  await run.win.screenshot({ path: join(shots, '5-confirmar-cierre.png') });
  await dialog.getByRole('button', { name: 'Cerrar sesión' }).click();
  await until(async () => (await row2.innerText()).includes('falta iniciar sesión'), 'cerrada');
  ok(
    log.revoked.length === 1 && log.revoked[0].startsWith('rt-'),
    'cerrar sesión revoca el refresh token',
  );
  ok(
    !readdirSync(userData).some((f) => /^mcp-oauth-[0-9a-f]+\.bin/.test(f)),
    'y borra el secreto guardado',
  );
  await run.win.screenshot({ path: join(shots, '6-sesion-cerrada.png') });
  ok(
    !run.errors.length,
    `sin errores de página${run.errors.length ? `: ${run.errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  failed++;
  console.log(`✗ ${e instanceof Error ? e.message : String(e)}`);
  await run.win.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await run.app.close().catch(() => undefined);
  server.close();
  server.closeAllConnections();
  if (existsSync(home)) rmSync(home, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo OK');
process.exit(failed ? 1 : 0);
