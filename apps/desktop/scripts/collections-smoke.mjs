// Smoke of 2.3 in the real app: the context collections panel (a collection that came through
// git is listed; a new one is made with a file, a folder, a note and a link, saved in
// .zinarix/collections and measured), and in the chat "@colección:pagos" and "@carpeta/"
// (the "@" menu, what travels to the model, the size limit of a big folder), with
// screenshots in %TEMP%\zs-collections-smoke.
//
// The model is a local OpenAI-compatible mock (it records what it is asked); the link is a
// page served by the same mock. Run from apps/desktop after `node build.mjs` and
// `npx vite build`: node scripts/collections-smoke.mjs
import { _electron as electron } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-collections-smoke');
mkdirSync(shots, { recursive: true });

/** The chat requests the mock got (their messages as JSON). */
const asked = [];
const server = createServer((req, res) => {
  if (req.url === '/guia') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(
      '<html><head><title>Guía de cobros</title></head><body><p>Reintenta los cobros fallidos tres veces.</p></body></html>',
    );
  }
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const all = JSON.stringify(JSON.parse(body).messages);
    if (!/Reply with the title only/.test(all)) asked.push(all);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ choices: [{ delta: { content: 'Respuesta del chat.' } }] });
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 80, completion_tokens: 12 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-col-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-col-ws-')), 'tienda');
const write = (rel, text) => {
  mkdirSync(join(proj, rel, '..'), { recursive: true });
  writeFileSync(join(proj, rel), text);
};
write('package.json', JSON.stringify({ name: 'tienda' }));
write('src/main.ts', "import { cobrar } from './pagos/cobro.js';\ncobrar(100);\n");
write(
  'src/pagos/cobro.ts',
  'export function cobrar(centavos: number) {\n  return { ok: true, centavos };\n}\n',
);
write('src/pagos/README.md', '# Pagos\n\nCobros con tarjeta.\n');
write('src/pagos/proveedores/stripe.ts', 'export const STRIPE_VERSION = "2026-01";\n');
write('src/login/sesion.ts', 'export const SESION_HORAS = 12;\n');
// a big folder: 40 files of 8 KB (more than the 120 000 characters of "@carpeta/")
for (let i = 0; i < 40; i++)
  write(
    `datos/tabla${String(i).padStart(2, '0')}.ts`,
    `export const T${i} = "${'x'.repeat(8000)}";\n`,
  );
// a collection that came with the repository (through git)
write(
  '.zinarix/collections/login.json',
  JSON.stringify(
    {
      version: 1,
      name: 'Login',
      description: 'Sesiones de usuario',
      items: [
        { type: 'file', path: 'src/login/sesion.ts' },
        { type: 'note', text: 'Las sesiones duran 12 horas.' },
      ],
    },
    null,
    2,
  ),
);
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 30_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(250);
  }
  throw new Error(`tiempo agotado: ${what}`);
};
try {
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1500, height: 950 }).catch(() => undefined);
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await win.evaluate(() => {
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent?.trim() === 'Saltar') b.click();
    }, 300);
  });
  const command = (id) =>
    app.evaluate(
      ({ BrowserWindow }, command) =>
        BrowserWindow.getAllWindows()[0].webContents.send('omni:event', {
          type: 'command',
          command,
        }),
      id,
    );

  // 1. The panel lists the collection that came through git.
  await command('knowledge.collections');
  const panel = win.locator('[data-testid="collections-panel"]');
  await panel.waitFor({ timeout: 30_000 });
  const listed = panel.locator('.col-list-item', { hasText: 'Login' });
  await listed.waitFor({ timeout: 15_000 });
  ok(true, 'el panel lista la colección «Login» que vino con el repositorio');
  await listed.click();
  await until(
    async () => (await panel.getByLabel('Nombre').inputValue()) === 'Login',
    'se abre Login',
  );
  ok(
    (await panel.locator('.col-item').count()) === 2,
    `Login tiene sus 2 elementos (${await panel.locator('.col-item').allInnerTexts()})`,
  );

  // 2. A new collection "Pagos" with a file, a folder, a note and a link.
  await panel.getByRole('button', { name: 'Nueva colección' }).click();
  await panel.getByLabel('Nombre').fill('Pagos');
  await panel.getByLabel('Descripción').fill('Cómo cobramos en la tienda');
  ok(
    (await panel.locator('.col-mention').innerText()).includes('@colección:pagos'),
    'muestra la mención @colección:pagos',
  );
  const path = panel.getByLabel('Ruta en el proyecto');
  const add = panel.getByRole('button', { name: 'Agregar', exact: true });
  await path.fill('src/pagos/cobro.ts');
  await add.click();
  await panel.getByRole('radio', { name: 'Carpeta' }).click();
  await path.fill('src/pagos');
  await add.click();
  await panel.getByRole('radio', { name: 'Nota' }).click();
  await panel.getByLabel('Título (opcional)').fill('Regla');
  await panel.getByLabel('Nota', { exact: true }).fill('Los montos van en centavos.');
  await add.click();
  await panel.getByRole('radio', { name: 'Enlace' }).click();
  await panel.getByLabel('Dirección').fill(`${base}/guia`);
  await add.click();
  ok((await panel.locator('.col-item').count()) === 4, 'la colección tiene 4 elementos');
  await win.screenshot({ path: join(shots, '1-panel-editando.png') });
  await panel.getByRole('button', { name: 'Guardar' }).click();
  const file = join(proj, '.zinarix', 'collections', 'pagos.json');
  let json = null;
  await until(async () => {
    json = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    return !!json;
  }, 'se escribe pagos.json');
  ok(
    json.version === 1 &&
      json.name === 'Pagos' &&
      json.items.length === 4 &&
      json.items[1].type === 'folder' &&
      json.items[1].path === 'src/pagos',
    `se guardó .zinarix/collections/pagos.json (${json.items.map((i) => i.type).join(', ')})`,
  );
  await panel.getByRole('button', { name: 'Calcular el tamaño' }).click();
  const status = panel.getByRole('status');
  await status.waitFor({ timeout: 30_000 });
  const sizeText = await status.innerText();
  ok(/≈ [\d.,]+ tokens · 4 de 4 elementos/.test(sizeText), `calcula el tamaño: «${sizeText}»`);
  await sleep(300);
  await win.screenshot({ path: join(shots, '2-panel-guardada.png') });

  // 3. The "@" menu offers @colección and, after "@colección:", the collections.
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await box.click();
  await box.fill('');
  await box.pressSequentially('@colec');
  const menu = win.locator('.chat-suggest');
  await menu.waitFor({ timeout: 10_000 });
  const special = menu.locator('.chat-suggest-item', { hasText: '@colección' });
  await until(async () => (await special.count()) > 0, 'el menú ofrece @colección');
  ok(true, 'al escribir «@colec» el menú ofrece @colección');
  await special.first().click();
  ok((await box.inputValue()) === '@colección:', `completa «${await box.inputValue()}»`);
  const pagos = menu.locator('.chat-suggest-item', { hasText: '@colección:pagos' });
  await until(async () => (await pagos.count()) > 0, 'el menú lista las colecciones');
  ok(true, 'y el menú sigue abierto con las colecciones');
  const names = await menu.locator('.chat-suggest-label').allInnerTexts();
  ok(
    names.includes('@colección:login') && names.includes('@colección:pagos'),
    `lista las colecciones: ${names.join(', ')}`,
  );
  await sleep(300);
  await win.screenshot({ path: join(shots, '3-menu-colecciones.png') });
  await box.click();
  await box.press('End');
  await box.pressSequentially('p');
  await until(async () => (await pagos.count()) > 0, 'el menú vuelve');
  await pagos.first().click();
  ok(
    (await box.inputValue()) === '@colección:pagos ',
    `el menú completa la mención: «${await box.inputValue()}»`,
  );

  // 4. "@datos/" — the folder appears in the menu too.
  await sleep(300);
  await box.press('End');
  await box.pressSequentially('y @dat');
  const folder = menu.locator('.chat-suggest-item', { hasText: 'datos/' });
  await until(async () => (await folder.count()) > 0, 'el menú ofrece la carpeta datos/');
  ok(true, 'al escribir «@dat» el menú ofrece la carpeta «datos/»');
  await folder.first().click();
  await sleep(300);
  await box.press('End');
  await box.pressSequentially('¿cómo reintento un cobro?');
  ok(
    (await box.inputValue()) === '@colección:pagos y @datos/ ¿cómo reintento un cobro?',
    `mensaje: «${await box.inputValue()}»`,
  );
  await box.press('Enter');
  await until(async () => asked.length >= 1, 'el modelo recibe la pregunta');
  const first = asked[0];
  ok(
    first.includes('# Collection \\"Pagos\\"') && first.includes('Cómo cobramos en la tienda'),
    'el modelo recibe la colección con su descripción',
  );
  ok(
    first.includes('## Note: Regla') && first.includes('Los montos van en centavos.'),
    'con la nota',
  );
  ok(
    first.includes('### src/pagos/cobro.ts') && first.includes('export function cobrar'),
    'con el archivo',
  );
  ok(
    first.includes('# Folder src/pagos/') && first.includes('STRIPE_VERSION'),
    'con la carpeta src/pagos (y su subcarpeta)',
  );
  ok(
    first.includes('Guía de cobros') && first.includes('Reintenta los cobros fallidos'),
    'y con la página del enlace',
  );
  const folderPart = /# Folder datos\/\\n(\d+) files, (\d+) included below/.exec(first);
  ok(
    folderPart && folderPart[1] === '40' && Number(folderPart[2]) < 40,
    `«@datos/» respeta el límite: ${folderPart?.[2]} de ${folderPart?.[1]} archivos`,
  );
  ok(
    first.includes('Left out (read them with your tools if you need them)') &&
      first.includes('(size limit)'),
    'y le dice al modelo qué quedó fuera',
  );
  const chips = win.locator('.chat-session:visible .turn-context-item');
  await until(async () => (await chips.count()) >= 2, 'el turno muestra el contexto');
  const chipText = await chips.allInnerTexts();
  ok(
    chipText.some((c) => c.includes('@colección:pagos')) &&
      chipText.some((c) => c.includes('@datos/')),
    `el mensaje muestra lo que llevó: ${chipText.join(', ')}`,
  );
  await sleep(500);
  await win.screenshot({ path: join(shots, '4-chat-contexto.png') });

  // 5. The collection from git, typed by hand (by its name, with capitals).
  await until(
    async () => !(await win.locator('.chat-session:visible .chat-stop').count()),
    'el chat termina',
    10_000,
  ).catch(() => undefined);
  await box.click();
  await box.fill('@colección:Login ¿cuánto dura una sesión?');
  await box.press('Enter');
  // (the first message was big: the chat may compact the conversation before this one)
  const second = () =>
    asked.find((a) => a.includes('cuánto dura una sesión') && !a.includes('You are compacting'));
  await until(async () => !!second(), 'el modelo recibe la segunda pregunta', 60_000);
  ok(
    second().includes('# Collection \\"Login\\"') &&
      second().includes('SESION_HORAS = 12') &&
      second().includes('Las sesiones duran 12 horas.'),
    '«@colección:Login» trae la colección que vino con el repositorio',
  );
  const bad = await win.evaluate(() =>
    window.omni.collections.mention('coleccion', 'facturas', '').then(
      () => '',
      (e) => String(e.message ?? e),
    ),
  );
  ok(/facturas/.test(bad) && /login/.test(bad), `una que no existe da un aviso claro: «${bad}»`);
  ok(!errors.length, `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  failed++;
  console.error('✗', e);
  await (
    await app.firstWindow()
  )
    .screenshot({ path: join(shots, 'error.png') })
    .catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobaciones fallaron` : '\nTodo bien');
console.log(`capturas en ${shots}`);
process.exit(failed ? 1 : 0);
