// Smoke of 2.2a in the real app: ```mermaid blocks drawn as diagrams in the chat (the SVG with
// its labels, «Ver código») and in the Markdown preview beside the editor
// (several kinds of diagram, a broken one, typing a new one, dark → light theme). Also checks
// that mermaid is loaded only when the first diagram shows up and that nothing goes to the
// internet. Screenshots in %TEMP%\zs-mermaid-smoke.
//
// The model is a local OpenAI-compatible mock. Run from apps/desktop after `node build.mjs` and
// `npx vite build`: node scripts/mermaid-smoke.mjs
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = join(tmpdir(), 'zs-mermaid-smoke');
mkdirSync(shots, { recursive: true });

const FENCE = '```';
const ANSWER_HEAD = `Así fluye un pedido en la tienda:\n\n${FENCE}mermaid\nflowchart LR\n`;
const ANSWER_TAIL =
  '  A[Cliente] --> B{¿Hay stock?}\n  B -- sí --> C[Pedido]\n  B -- no --> D[Aviso]\n  C --> E[(Base de datos)]\n' +
  `${FENCE}\n\nEl pedido se guarda al final.`;

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'buzon' }] }));
    }
    const all = JSON.stringify(JSON.parse(body).messages);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (/Reply with the title only/.test(all)) {
      send({ choices: [{ delta: { content: 'Flujo' } }] });
    } else {
      // (the "being written" state of the block is covered by test/ui/mermaid.test.tsx)
      send({ choices: [{ delta: { content: ANSWER_HEAD } }] });
      send({ choices: [{ delta: { content: ANSWER_TAIL } }] });
    }
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 40 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-mermaid-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-mermaid-ws-')), 'tienda');
mkdirSync(join(proj, 'docs'), { recursive: true });
writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'tienda' }));
writeFileSync(
  join(proj, 'docs', 'arquitectura.md'),
  [
    '---',
    'title: Arquitectura',
    '---',
    '# Arquitectura de la tienda',
    '',
    'Cómo se conectan las piezas.',
    '',
    `${FENCE}mermaid`,
    'flowchart TD',
    '  web[Web] --> api[API]',
    '  api --> db[(Postgres)]',
    FENCE,
    '',
    '## Un pedido',
    '',
    `${FENCE}mermaid`,
    'sequenceDiagram',
    '  Cliente->>API: POST /pedidos',
    '  API->>DB: insert',
    '  DB-->>API: ok',
    '  API-->>Cliente: 201',
    FENCE,
    '',
    '## Datos',
    '',
    `${FENCE}mermaid`,
    'erDiagram',
    '  CLIENTE ||--o{ PEDIDO : hace',
    '  PEDIDO ||--|{ LINEA : tiene',
    FENCE,
    '',
    '## Con ELK',
    '',
    '```mermaid',
    '---',
    'config:',
    '  layout: elk',
    '---',
    'flowchart LR',
    '  carrito[Carrito] --> pago[Pago]',
    '```',
    '',
    '## Roto',
    '',
    `${FENCE}mermaid`,
    'flowchart LR',
    '  A --> --> B',
    FENCE,
    '',
  ].join('\n'),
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
    await sleep(200);
  }
  throw new Error(`tiempo agotado: ${what}`);
};
try {
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1500, height: 900 }).catch(() => undefined);
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  /** Every URL the window asks for (scripts, chunks, images, fetches). */
  const requests = [];
  win.on('request', (r) => requests.push(r.url()));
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
  await sleep(1500);
  const mermaidChunk = (u) => /mermaid/i.test(u.split('/').pop() ?? '');
  ok(!requests.some(mermaidChunk), 'al abrir la app mermaid no se carga (carga diferida)');

  // 1. Chat: the answer streams a ```mermaid block: first its code, then the diagram.
  const box = win.locator('.chat-session:visible .chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await box.click();
  await box.fill('Dibuja el flujo de un pedido');
  await box.press('Enter');
  const chatBlock = win.locator('.chat-session:visible .mmd-block').last();
  await until(async () => (await chatBlock.count()) > 0, 'aparece el bloque mermaid');
  await win.screenshot({ path: join(shots, '1-chat.png') });
  const chatSvg = chatBlock.locator('.mmd-svg svg');
  await until(
    async () => (await chatBlock.getAttribute('data-mermaid')) === 'ok',
    'el diagrama',
    30_000,
  );
  const svgText = await chatSvg.textContent();
  ok(
    ['Cliente', '¿Hay stock?', 'Pedido', 'Aviso', 'Base de datos'].every((w) =>
      svgText.includes(w),
    ),
    `al terminar, el chat dibuja el diagrama con sus nodos («${svgText.replace(/\s+/g, ' ').slice(0, 60)}»)`,
  );
  const size = await chatSvg.boundingBox();
  ok(
    size && size.width > 200 && size.height > 60,
    `con tamaño real (${Math.round(size?.width)}×${Math.round(size?.height)})`,
  );
  const labelBox = await chatSvg
    .locator('text=Pedido')
    .first()
    .boundingBox()
    .catch(() => null);
  ok(
    labelBox && labelBox.width > 10,
    'y las etiquetas de los nodos se ven (no quedan vacías al sanear)',
  );
  ok(
    (await chatBlock.locator('.mmd-svg').getAttribute('aria-label')) ===
      'Diagrama de Mermaid (flowchart)',
    'el diagrama tiene nombre accesible',
  );
  ok(requests.some(mermaidChunk), 'mermaid se cargó con el primer diagrama');
  await chatBlock.scrollIntoViewIfNeeded();
  await sleep(400);
  await win.screenshot({ path: join(shots, '2-chat-diagram.png') });
  await chatBlock.locator('button', { hasText: 'Ver código' }).click();
  ok(
    (await chatBlock.locator('pre').innerText()).includes('A[Cliente]') &&
      !(await chatBlock.locator('.mmd-svg').isVisible()),
    '«Ver código» muestra el código del diagrama',
  );
  await chatBlock.locator('button', { hasText: 'Ver diagrama' }).click();
  ok(await chatBlock.locator('.mmd-svg').isVisible(), '«Ver diagrama» vuelve al dibujo');

  // 2. The Markdown preview beside the editor.
  await win.locator('.tree-row', { hasText: 'docs' }).first().click();
  await win.locator('.tree-row', { hasText: 'arquitectura.md' }).first().click();
  const previewBtn = win.locator('.crumb-action', { hasText: 'Vista previa' });
  await previewBtn.waitFor({ timeout: 15_000 });
  ok(true, 'un .md abierto tiene el botón «Vista previa» en la barra de migas');
  await previewBtn.click();
  const pane = win.locator('.md-preview-pane');
  await pane.waitFor({ timeout: 15_000 });
  await until(
    async () => (await pane.locator('.mmd-block[data-mermaid="ok"]').count()) === 4,
    'los 4 diagramas de la vista previa',
  );
  ok(
    true,
    'la vista previa dibuja los 4 diagramas (flujo, secuencia, entidad-relación y uno que pide ELK)',
  );
  const elk = await pane.locator('.mmd-block').nth(3).locator('.mmd-svg').textContent();
  ok(
    elk.includes('Carrito') && elk.includes('Pago'),
    'el que pide «layout: elk» se dibuja igual (con dagre)',
  );
  const kinds = await pane
    .locator('.mmd-svg')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  ok(
    ['flowchart', 'sequenceDiagram', 'erDiagram'].every((k) => kinds.some((x) => x?.includes(k))),
    `de cada tipo: ${kinds.join(', ')}`,
  );
  const err = await pane
    .locator('.mmd-error')
    .innerText()
    .catch(() => '');
  ok(
    (await pane.locator('.mmd-block[data-mermaid="error"]').count()) === 1 && /error/i.test(err),
    `el diagrama roto muestra el error y su código («${err.replace(/\s+/g, ' ').slice(0, 70)}…»)`,
  );
  ok(
    (await pane.locator('.md-h1').innerText()) === 'Arquitectura de la tienda' &&
      !(await pane.innerText()).includes('title: Arquitectura'),
    'el resto del Markdown se ve con formato y sin el front matter',
  );
  const seqText = await pane.locator('.mmd-svg').nth(1).textContent();
  ok(
    seqText.includes('POST /pedidos') && seqText.includes('Cliente'),
    'el de secuencia trae sus mensajes',
  );
  await win.screenshot({ path: join(shots, '3-preview.png') });
  await pane.locator('.mmd-block').nth(1).scrollIntoViewIfNeeded();
  await sleep(300);
  await win.screenshot({ path: join(shots, '4-preview-sequence.png') });

  // 3. Typing a new diagram in the editor: the preview follows (without saving).
  await win.locator('.editor-host .monaco-editor .view-lines').first().click();
  await win.keyboard.press('Control+End');
  await win.keyboard.insertText(
    `\n${FENCE}mermaid\npie title Ventas por canal\n  "Web" : 60\n  "Tienda" : 40\n${FENCE}\n`,
  );
  await until(
    async () => (await pane.locator('.mmd-block[data-mermaid="ok"]').count()) === 5,
    'el diagrama nuevo en la vista previa',
    20_000,
  );
  const pie = await pane.locator('.mmd-svg').last().textContent();
  ok(
    pie.includes('Ventas por canal') && pie.includes('Web'),
    'lo que se escribe en el editor aparece en la vista previa (un pie nuevo)',
  );
  await pane.locator('.mmd-block').last().scrollIntoViewIfNeeded();
  await sleep(300);
  await win.screenshot({ path: join(shots, '5-preview-typed.png') });

  // 4. Light theme: the diagrams are drawn again with light colours.
  const bgOf = () =>
    pane
      .locator('.mmd-svg svg')
      .first()
      .evaluate((svg) => {
        const node = svg.querySelector('.node rect, .node polygon, rect.basic, rect');
        return node ? getComputedStyle(node).fill : '';
      });
  const darkFill = await bgOf();
  await command('view.toggleTheme');
  await until(
    async () => (await bgOf()) !== darkFill && (await bgOf()) !== '',
    'se redibuja en claro',
    20_000,
  );
  ok(true, `con el tema claro se redibuja con otros colores (${darkFill} → ${await bgOf()})`);
  await sleep(400);
  await win.screenshot({ path: join(shots, '6-preview-light.png') });
  await command('view.toggleTheme');

  // 5. The palette command closes it.
  await command('markdown.preview');
  await until(async () => (await pane.count()) === 0, 'se cierra la vista previa', 5000);
  ok(true, 'el comando «Markdown: mostrar u ocultar la vista previa» la cierra');

  // Nothing went to the internet: only the app itself and the local mock.
  const outside = requests.filter(
    (u) =>
      /^https?:/i.test(u) && !u.startsWith(base) && !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(u),
  );
  ok(
    outside.length === 0,
    `ninguna petición a internet (${outside.slice(0, 3).join(', ') || 'ninguna'})`,
  );
  ok(
    !errors.some((e) => /mermaid|dompurify|svg/i.test(e)),
    `sin errores de la página por los diagramas${errors.length ? ` (otros: ${errors.slice(0, 2).join(' | ')})` : ''}`,
  );
} catch (e) {
  failed++;
  console.log(`✗ ${e.message}`);
  const win = app.windows()[0];
  await win?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien');
process.exit(failed ? 1 : 0);
