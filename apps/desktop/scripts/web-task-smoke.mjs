// "Tarea web" end to end in the real app, with a local shop page and a scripted model:
//  1. the "+" menu turns "Tarea web" on (the switch reaches the agent through IPC);
//  2. the agent opens the shop, adds to the cart, fills a field and takes a screenshot
//     WITHOUT any approval;
//  3. "Pagar ahora" is a decisive step: an approval card appears; the script denies it and
//     the payment never reaches the shop;
//  4. the screenshots and the saved result are in Documentos/Varen/Tareas web (removed after).
// Run: node scripts/web-task-smoke.mjs  (after `pnpm build`)
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let port = 0;
const paid = [];
const PROMPT = 'compra los audífonos de la tienda de prueba';
const SHOP = `<!doctype html><html><head><title>Tienda demo</title></head>
<body style="font:16px sans-serif;padding:30px">
<h1>Audífonos inalámbricos</h1><p>Precio: $799</p>
<form action="/checkout" method="get"><button type="submit">Agregar al carrito</button></form>
</body></html>`;
const CHECKOUT = `<!doctype html><html><head><title>Pago</title></head>
<body style="font:16px sans-serif;padding:30px">
<h1>Tu carrito: audífonos $799</h1>
<form action="/pagado" method="get">
<label>Nombre <input name="nombre" placeholder="Nombre completo"></label>
<button type="submit">Pagar ahora</button>
</form></body></html>`;

const lastTool = (j) => j.messages.filter((m) => m.role === 'tool').at(-1)?.content ?? '';
const refOf = (text, re) =>
  Number(
    text
      .split('\n')
      .find((l) => re.test(l))
      ?.match(/^\[(\d+)\]/)?.[1],
  );
let system = '';
let optsSeen = false;
const results = [];
const steps = [
  () => [{ name: 'browser_open', args: { url: `http://127.0.0.1:${port}/tienda` } }],
  (j) => [
    { name: 'browser_click', args: { ref: refOf(lastTool(j), /^\[\d+\].*Agregar al carrito/) } },
  ],
  (j) => [
    {
      name: 'browser_type',
      args: { ref: refOf(lastTool(j), /^\[\d+\].*Nombre/), text: 'Ana Pérez' },
    },
  ],
  () => [{ name: 'browser_screenshot', args: { name: 'formulario' } }],
  (j) => [
    {
      name: 'browser_click',
      args: { ref: refOf(results.at(-2) ?? lastTool(j), /^\[\d+\].*Pagar ahora/) },
    },
  ],
  () => [{ name: 'save_result', args: { name: 'resumen.md', content: '# Carrito listo\n$799' } }],
];

const server = createServer((req, res) => {
  const html = (b) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(b);
  };
  if (req.url === '/tienda') return html(SHOP);
  if (req.url.startsWith('/checkout')) return html(CHECKOUT);
  if (req.url.startsWith('/pagado')) {
    paid.push(req.url);
    return html('<title>Pagado</title>Pagado');
  }
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'agente-demo' }] }));
    }
    if (!body) {
      res.writeHead(404);
      return res.end();
    }
    const j = JSON.parse(body);
    if (body.includes('turned on \\"Tarea web\\"')) system = 'Tarea web';
    if (
      body.includes('only payments and deletions') &&
      body.includes('stops after 10 minutes') &&
      body.includes('Budget: at most 1,000') &&
      body.includes('a comparison table') &&
      body.includes('lowest total price') &&
      body.includes('named you \\"Sof') &&
      body.includes('Skill \\"Compras\\"') &&
      // "Al terminar: borrador en mi correo" loads the mail tools for the agent.
      body.includes('"name":"mail_save_draft"')
    )
      optsSeen = true;
    const turn = j.messages.filter((m) => m.role === 'assistant' && m.tool_calls).length;
    if (turn > 0) results.push(lastTool(j));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (turn < steps.length) {
      const calls = steps[turn](j);
      send({
        choices: [
          {
            delta: {
              tool_calls: calls.map((c, i) => ({
                index: i,
                id: `call_${turn}_${i}`,
                function: { name: c.name, arguments: JSON.stringify(c.args) },
              })),
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    } else send({ choices: [{ delta: { content: 'Listo ✅' }, finish_reason: 'stop' }] });
    send({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } });
    res.end('data: [DONE]\n\n');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
port = server.address().port;

const home = mkdtempSync(join(tmpdir(), 'zs-webtask-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-ws-')), 'proyecto');
mkdirSync(proj);
writeFileSync(join(proj, 'README.md'), '# demo');
// A skill of the project's agent kit: it must show up in "Habilidad".
mkdirSync(join(proj, '.zinarix', 'skills', 'mi-tienda'), { recursive: true });
writeFileSync(
  join(proj, '.zinarix', 'skills', 'mi-tienda', 'SKILL.md'),
  '---\nname: mi-tienda\ndescription: Compra solo en la tienda de prueba\n---\nUsa siempre la tienda de prueba.\n',
);
writeFileSync(
  join(home, 'config.json'),
  JSON.stringify({
    defaultModel: 'mock/agente-demo',
    providers: { mock: {} },
    customProviders: [
      {
        id: 'mock',
        name: 'Mock',
        adapter: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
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
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1' },
});
const docs = await app.evaluate(({ app: a }) => a.getPath('documents'));
const win = await app.firstWindow();
await win.waitForSelector('.tree-row', { timeout: 30000 });
// A fresh profile may show the first-run questionnaire.
await win.evaluate(() => localStorage.setItem('zs.onboarded', '1'));
for (let i = 0; i < 6; i++) {
  await win.waitForTimeout(500);
  if (await win.locator('.modal-backdrop').count()) {
    if (i === 0) await win.screenshot({ path: join(tmpdir(), 'zs-webtask-modal.png') });
    await win.keyboard.press('Escape');
    await win.evaluate(() =>
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()),
    );
  }
}
await win.locator('.add-menu-btn').first().click();
await win.getByRole('menuitemcheckbox', { name: /Tarea web/ }).click();
await win.keyboard.press('Escape');
// Options: "Solo pagos y borrados" and a 10 minute limit, from the submenu.
const pickOption = async (name, sub) => {
  // The menu may still be closing from the last pick: open it until it says so.
  const plus = win.locator('.add-menu-btn').first();
  for (let i = 0; i < 5 && (await plus.getAttribute('aria-expanded')) !== 'true'; i++) {
    await win.waitForTimeout(300);
    await plus.click();
  }
  await win.getByRole('menuitem', { name: /Opciones de tarea web/ }).click();
  // Budget, compare and format live one level deeper.
  if (sub) await win.getByRole('menuitem', { name: sub }).click();
  await win.getByRole('menuitemradio', { name }).click();
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
};
await pickOption(/Solo pagos y borrados/);
await pickOption(/^10 min$/);
await pickOption(/^\$1[.,]?000$/, /Presupuesto máximo/);
await pickOption(/^Tabla comparativa$/, /Formato del resultado/);
await pickOption(/^Precio más bajo$/, /Dar prioridad a/);
await pickOption(/^Dejar un borrador en mi correo$/, /Al terminar/);
await pickOption(/^mi-tienda$/, /Habilidad/);
const kitPill = await win.locator('.webtask-pill').innerText();
await pickOption(/^Compras$/, /Habilidad/);
await pickOption(/^Ana \(caricatura\)$/, /Cara del asistente/);
// Rename the assistant: the menu row opens the app's text box.
{
  const plus = win.locator('.add-menu-btn').first();
  for (let i = 0; i < 5 && (await plus.getAttribute('aria-expanded')) !== 'true'; i++) {
    await win.waitForTimeout(300);
    await plus.click();
  }
  await win.getByRole('menuitem', { name: /Opciones de tarea web/ }).click();
  await win.getByRole('menuitem', { name: /Cambiar nombre/ }).click();
  const box = win.getByRole('dialog').locator('input').first();
  await box.fill('Sofía');
  await box.press('Enter');
  await win.waitForTimeout(400);
}
const namedTitle = await win.locator('.webtask-intro').innerText();
const faceInEmpty = await win.locator('.webtask-intro .wta svg').count();
const pill = await win.locator('.webtask-pill').count();
const pillText = await win.locator('.webtask-pill').innerText();
const examples = await win.locator('.webtask-examples button').count();
await win.screenshot({ path: join(tmpdir(), 'zs-webtask-empty.png') });
await win.locator('.chat-input textarea').fill(PROMPT);
await win.keyboard.press('Enter');

let typing = 0;
let approvals = 0;
let card = '';
for (let i = 0; i < 120 && !(await win.locator('text=Listo ✅').count()); i++) {
  typing ||= await win.locator('.wta-worker .wta.is-working').count();
  const pending = win.locator('.tool-card.approval');
  if (await pending.count()) {
    approvals++;
    card = await pending.first().innerText();
    await win.screenshot({ path: join(tmpdir(), 'zs-webtask-approval.png') });
    await win.locator('.tool-card.approval .tool-actions .approval-deny').first().click();
  }
  await win.waitForTimeout(500);
}
await app.close();
server.close();

const dir = join(docs, 'Varen', 'Tareas web');
const folder = existsSync(dir)
  ? readdirSync(dir)
      .filter((d) => d.endsWith('compra los audifonos de la tienda'))
      .map((d) => join(dir, d))
      .at(-1)
  : undefined;
const files = folder ? readdirSync(folder).sort() : [];
const checks = {
  'el interruptor aparece y muestra su etiqueta': pill === 1,
  'el chat vacío se presenta con el nombre': /Hola, soy Sofía/.test(namedTitle),
  'la cara animada aparece en el chat vacío': faceInEmpty === 1,
  'la cara teclea mientras la tarea trabaja': typing > 0,
  'los skills del kit aparecen en Habilidad': /mi-tienda/.test(kitPill),
  'la etiqueta muestra el límite de tiempo': /Sofía · Compras · 10 min/.test(pillText),
  'las opciones llegaron al modelo': optsSeen,
  'el chat vacío muestra ejemplos de tareas': examples >= 3,
  'la nota de "Tarea web" llegó al modelo (pasó por IPC)': /Tarea web/.test(system),
  'solo se pidió permiso una vez (el pago)': approvals === 1,
  'la tarjeta dice que es un paso decisivo': /Paso decisivo: comprar o pagar/.test(card),
  'el paso decisivo no ofrece "Aprobar siempre"': !/siempre/i.test(
    card.split('Rechazar')[0].split('pagar.png')[1] ?? '',
  ),
  'el pago nunca llegó a la tienda': paid.length === 0,
  'se guardó la captura del formulario': files.includes('formulario.png'),
  'se guardó la captura antes del pago': files.includes('antes de comprar o pagar.png'),
  'se guardó el resumen': files.includes('resumen.md'),
};
if (folder) rmSync(folder, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
for (const [k, ok] of Object.entries(checks)) console.log(`${ok ? '✓' : '✗'} ${k}`);
if (!Object.values(checks).every(Boolean)) {
  console.log({ approvals, card, paid, files, folder });
  console.log(results.map((r) => r.slice(0, 300)).join('\n---\n'));
  process.exit(1);
}
