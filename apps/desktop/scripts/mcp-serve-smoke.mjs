// Smoke of 4.2a in the real app: Zinarix as an MCP server. An MCP client of the official SDK
// (@modelcontextprotocol/sdk, like Claude Code would) starts the real `omni mcp`
// (apps/cli/dist) on stdio in a project folder; the app is the one running here.
// Checks:
// 1. Settings → MCP: «Zinarix como servidor MCP», off by default (no bridge file).
// 2. Turned on: «Escuchando · N herramientas», the bridge file, how to add it to an agent.
// 3. The client gets the white list (browser, video, CAD, Godot, Blender, Docker, search, mail)
//    and Settings shows it connected with its name and folder.
// 4. cad_info runs without asking and sees the project's .scad.
// 5. docker_run waits: the status bar says «1 esperando permiso», the Agents board shows the
//    card «Claude Code (MCP)»; «Rechazar» → the client gets the refusal.
// 6. mail_accounts asks too (reading mail); «Siempre» → mail_folders does not ask again.
// 7. Turned off: the file goes, the client's list changes to zinarix_status only.
// 8. No page errors. Screenshots in %TEMP%\zs-mcp-serve-smoke\shots.
//
// Run from apps/desktop after `node build.mjs`, `npx vite build` and building apps/cli:
//   node scripts/mcp-serve-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

const root = join(tmpdir(), 'zs-mcp-serve-smoke');
const shots = join(root, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const cli = resolve('../cli/dist/index.js');
if (!existsSync(cli)) throw new Error(`Falta ${cli}: compila apps/cli primero.`);

const home = mkdtempSync(join(tmpdir(), 'zs-mcpserve-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mcpserve-ws-')), 'taller');
mkdirSync(proj, { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'taller' }));
writeFileSync(join(proj, 'soporte.scad'), 'cube([20, 10, 5]);\n');
const bridgeFile = join(home, 'mcp-bridge.json');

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

  // 1 ------------------------------------------------------------ Settings → MCP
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
  await openSettings();
  const section = win.locator('section.mcp-serve');
  await section.waitFor();
  const sw = section.getByRole('switch', { name: 'Exponer Zinarix por MCP' });
  ok(
    (await section.getByRole('heading').innerText()) === 'Zinarix como servidor MCP',
    'la sección «Zinarix como servidor MCP» está en Ajustes → MCP',
  );
  ok(!(await sw.isChecked()) && !existsSync(bridgeFile), 'viene apagada y sin archivo del puente');

  // The client starts before the app listens: it gets zinarix_status, then the list changes.
  let changes = 0;
  client = new Client({ name: 'claude-code', version: '9.9.9' });
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    changes++;
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp'],
      cwd: proj,
      env: { ...process.env, OMNI_HOME: home, ZINARIX_MCP_RETRY_MS: '300' },
      stderr: 'pipe',
    }),
  );
  const off = (await client.listTools()).tools.map((t) => t.name);
  ok(
    off.length === 1 && off[0] === 'zinarix_status',
    'apagado, omni mcp ofrece solo zinarix_status',
  );
  const st = await client.callTool({ name: 'zinarix_status', arguments: {} });
  ok(st.isError && /Exponer Zinarix por MCP/.test(text(st)), 'zinarix_status dice cómo activarlo');

  // 2 ------------------------------------------------------------ turned on
  await sw.check();
  await until(
    async () => /Escuchando · \d+ herramientas/.test(await section.innerText()),
    'escuchando',
  );
  ok(existsSync(bridgeFile), 'el archivo del puente existe');
  const sectionText = await section.innerText();
  ok(
    sectionText.includes('claude mcp add zinarix -- omni mcp') &&
      sectionText.includes('"command": "omni"'),
    'muestra cómo agregarlo a Claude Code y en JSON',
  );

  // 3 ------------------------------------------------------------ the client's list
  await until(async () => changes > 0, 'la lista cambió');
  const names = (await client.listTools()).tools.map((t) => t.name);
  ok(
    [
      'browser_open',
      'video_state',
      'cad_info',
      'godot_run',
      'blender_model',
      'docker_ps',
      'semantic_search',
      'mail_list',
    ].every((n) => names.includes(n)),
    `el cliente recibe la lista blanca (${names.length} herramientas)`,
  );
  ok(
    !['run_command', 'write_file', 'computer_click', 'zinarix_status'].some((n) =>
      names.includes(n),
    ),
    'sin comandos, archivos ni control de la compu',
  );
  await until(
    async () => (await section.innerText()).includes('Claude Code 9.9.9'),
    'conectado en Ajustes',
  );
  ok((await section.innerText()).includes(proj), 'Ajustes muestra la carpeta del agente');
  await section.scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, '1-ajustes.png') });

  // 4 ------------------------------------------------------------ a read runs on its own
  const cad = await client.callTool({ name: 'cad_info', arguments: {} });
  ok(!cad.isError && text(cad).includes('soporte.scad'), 'cad_info corre sin preguntar');

  // 5 ------------------------------------------------------------ approval on the board
  await win.keyboard.press('Escape');
  const run = client.callTool({
    name: 'docker_run',
    arguments: { image: 'alpine:3', name: 'zs-smoke', command: ['true'] },
  });
  const pendingItem = win.locator('.status-agents');
  await until(
    async () => (await pendingItem.getAttribute('aria-label')) === '1 esperando permiso',
    'contador',
  );
  ok(true, 'la barra de estado dice «1 esperando permiso»');
  await pendingItem.click();
  const card = win.locator('.ab-card', { hasText: 'Claude Code (MCP)' });
  await card.waitFor({ timeout: 15_000 });
  ok(
    (await card.innerText()).includes('docker_run') || (await card.innerText()).includes('alpine'),
    'la tarjeta «Claude Code (MCP)» espera docker_run',
  );
  await win.screenshot({ path: join(shots, '2-tablero.png') });
  ok(
    (await card.getByRole('button', { name: /Abrir/ }).count()) === 0,
    'la tarjeta no ofrece «Abrir el chat» (el agente es de otro programa)',
  );
  await card.getByRole('button', { name: 'Rechazar' }).click();
  const denied = await run;
  ok(denied.isError && /denied/.test(text(denied)), '«Rechazar» → el cliente recibe el rechazo');

  // 6 ------------------------------------------------------------ mail asks too
  const mail = client.callTool({ name: 'mail_accounts', arguments: {} });
  const mailWait = win.locator('.ab-card .ab-wait', { hasText: 'leer tu correo' });
  await mailWait.waitFor({ timeout: 15_000 });
  ok(true, 'leer el correo también pregunta («Claude Code quiere leer tu correo por MCP»)');
  await win.screenshot({ path: join(shots, '3-correo.png') });
  await mailWait.getByRole('button', { name: 'Siempre' }).click();
  const m1 = await mail;
  ok(!/denied/.test(text(m1)), 'con «Siempre» mail_accounts corre');
  const m2 = await client.callTool({ name: 'mail_folders', arguments: {} });
  const cleared = await until(
    async () => (await win.locator('.ab-wait').count()) === 0,
    'sin aprobaciones pendientes',
    5000,
  ).catch(async () => {
    console.log('DEBUG', await win.locator('.ab-wait').first().innerText());
    await win.screenshot({ path: join(shots, 'debug-wait.png') });
    return false;
  });
  ok(
    !/denied/.test(text(m2)) && /No email account/.test(text(m2)) && cleared,
    'mail_folders ya no pregunta en esta conexión (corre y dice que no hay cuenta)',
  );

  // 7 ------------------------------------------------------------ turned off
  await openSettings();
  await section.waitFor();
  const before = changes;
  await section.getByRole('switch', { name: 'Exponer Zinarix por MCP' }).uncheck();
  await until(async () => !existsSync(bridgeFile), 'el archivo se borra');
  ok(true, 'apagado, el archivo del puente se borra');
  await until(async () => changes > before, 'la lista cambia otra vez');
  const after = (await client.listTools()).tools.map((t) => t.name);
  ok(
    after.length === 1 && after[0] === 'zinarix_status',
    'el cliente vuelve a solo zinarix_status',
  );
  await win.screenshot({ path: join(shots, '4-apagado.png') });

  // 8 ------------------------------------------------------------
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
