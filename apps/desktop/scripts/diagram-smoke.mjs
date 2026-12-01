// Fase 2.2b: end-to-end check of the agent's `diagram` tool in the real app, against a scripted
// OpenAI-compatible mock model (no API key). For each message the mock calls `diagram` once and
// then answers with the ```mermaid block the tool gave back, so the chat draws it:
//  1. class diagram of src saved as docs/diagramas/clases.svg (approval card, real file: an SVG
//     with SVG text labels, no <foreignObject>);
//  2. ER diagram of the Prisma schema + SQL saved as .png (drawn like svg_export: ×2, white);
//  3. sequence diagram of OrderService.place, not saved (no approval card), drawn in the chat;
//  4. architecture of the project (from the project map);
//  5. a broken Mermaid source of the model's own: the tool says why it does not draw.
// Usage (from apps/desktop, after `node build.mjs && npx vite build`):
//   node scripts/diagram-smoke.mjs [screenshots dir]
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'zs-diagram-smoke-'));
mkdirSync(shots, { recursive: true });

const text = (m) =>
  typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join('')
      : '';

/** What each message asks the tool for. */
const PLAN = [
  { key: 'clases', args: { type: 'class', source: 'src', out: 'docs/diagramas/clases.svg' } },
  { key: 'base de datos', args: { type: 'er', out: 'docs/diagramas/er.png' } },
  { key: 'secuencia', args: { type: 'sequence', source: 'OrderService.place' } },
  { key: 'arquitectura', args: { type: 'architecture' } },
  { key: 'roto', args: { type: 'class', mermaid: 'classDiagram\n  class A {\n    +x(' } },
];
/** Tool definitions and results the mock saw, per step. */
const seen = { tools: [], results: [] };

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
    if (!j.tools?.length) return say('Diagramas'); // titles and other side requests
    const msgs = j.messages;
    // The picture a tool returns comes back as a user message of its own: the request is the
    // last user message that names a step.
    const stepOf = (m) => (m.role === 'user' ? PLAN.find((p) => text(m).includes(p.key)) : null);
    const lastUser = msgs.findLastIndex((m) => !!stepOf(m));
    const step = lastUser >= 0 ? stepOf(msgs[lastUser]) : null;
    const after = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool');
    if (!step) return say('No entendí.');
    if (!after.length) {
      seen.tools.push(j.tools.map((t) => t.function?.name ?? t.name));
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `d_${Date.now()}`,
                  type: 'function',
                  function: { name: 'diagram', arguments: JSON.stringify(step.args) },
                },
              ],
            },
          },
        ],
      });
      return end('tool_calls');
    }
    // Tool results reach the model inside <untrusted …> … </untrusted>.
    const result = text(after.at(-1))
      .replace(/^<untrusted[^>]*>\n?/, '')
      .replace(/\n?<\/untrusted>\s*$/, '');
    seen.results.push({ step: step.key, result, images: JSON.stringify(msgs).includes('image') });
    const block = /```mermaid\n[^]*?\n```/.exec(result)?.[0];
    say(
      block
        ? `Listo (${step.key}):\n\n${block}\n`
        : `No se pudo (${step.key}): ${result.split('\n')[0]}`,
    );
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const home = mkdtempSync(join(tmpdir(), 'zs-diagram-home-'));
const proj = join(mkdtempSync(join(tmpdir(), 'zs-diagram-ws-')), 'tienda');
const files = {
  'package.json': JSON.stringify({ name: 'tienda', main: 'dist/main.js' }),
  'src/main.ts': "import { startServer } from './server/http.js';\nstartServer();\n",
  'src/server/http.ts': `import { OrderService } from '../orders/service.js';
import { OrderRepo } from '../db/repo.js';
export async function startServer(): Promise<void> {
  const svc = new OrderService(new OrderRepo());
  await svc.place([]);
}
`,
  'src/orders/service.ts': `import type { Item, Order } from '../models.js';
import { OrderRepo } from '../db/repo.js';
import { validate } from './validate.js';
import { sendMail } from '../mail.js';
export class OrderService {
  constructor(private readonly repo: OrderRepo) {}
  async place(items: Item[]): Promise<Order> {
    validate(items);
    const order = await this.repo.save({ id: 'x', items });
    this.notify(order);
    return order;
  }
  private notify(o: Order): void {
    sendMail(o.id);
  }
}
`,
  'src/orders/validate.ts':
    "export function validate(items: unknown[]): void {\n  if (!items) throw new Error('x');\n}\n",
  'src/db/repo.ts': `import type { Order } from '../models.js';
export class OrderRepo {
  async save(o: Order): Promise<Order> {
    return o;
  }
}
`,
  'src/mail.ts': 'export const sendMail = (id: string) => console.log(id);\n',
  'src/models.ts': `export interface Item {
  sku: string;
  qty: number;
}
export interface Order {
  id: string;
  items: Item[];
  customer?: Customer;
}
export abstract class Entity {
  protected id = 0;
  abstract describe(): string;
}
export class Customer extends Entity {
  email = '';
  describe(): string {
    return this.email;
  }
}
`,
  'prisma/schema.prisma': `model User {
  id    Int    @id
  email String @unique
  posts Post[]
}
model Post {
  id       Int    @id
  title    String
  author   User   @relation(fields: [authorId], references: [id])
  authorId Int
}
`,
  'db/001.sql':
    'CREATE TABLE invoices (id int primary key, user_id int not null references "User"(id), total numeric(10,2));\n',
};
for (const [p, t] of Object.entries(files)) {
  mkdirSync(dirname(join(proj, p)), { recursive: true });
  writeFileSync(join(proj, p), t);
}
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
          vision: true,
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
const until = async (pred, what, ms = 30_000) => {
  const end = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};
/** PNG width and height from its IHDR chunk. */
const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });
try {
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.status-bar', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ x: 20, y: 20, width: 1500, height: 1000 }),
  );
  await win.evaluate(() => {
    window.__cards = [];
    setInterval(() => {
      for (const b of document.querySelectorAll('button'))
        if (/^(Saltar|Skip)$/.test(b.textContent?.trim() ?? '')) b.click();
      // The smoke approves every card, and remembers what each one said.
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
  const session = win.locator('.chat-session:visible').first();
  const box = session.locator('.chat-input textarea').first();
  await box.waitFor({ timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 1200));
  const answers = (key) => win.locator(`text=/(Listo|No se pudo) \\(${key}\\)/`).count();
  const ask = async (prompt, key) => {
    await box.click();
    await box.fill(prompt);
    await box.press('Enter');
    await until(async () => (await answers(key)) > 0, `respuesta a «${prompt}»`, 90_000);
    await new Promise((r) => setTimeout(r, 1500));
  };
  /** The diagram the last answer drew in the chat. */
  const lastDrawn = () =>
    session
      .locator('.mmd-block[data-mermaid="ok"] .mmd-svg svg')
      .last()
      .evaluate((svg) => ({ text: svg.textContent ?? '', w: svg.getBoundingClientRect().width }));

  // 1. Classes → SVG file.
  await ask('hazme un diagrama de clases de src y guárdalo en docs/diagramas/clases.svg', 'clases');
  ok(seen.tools[0]?.includes('diagram'), 'el mensaje con «diagrama» carga la herramienta diagram');
  const cards = await win.evaluate(() => window.__cards);
  ok(
    cards.length === 1 && /docs\/diagramas\/clases\.svg/.test(cards[0]),
    `tarjeta de aprobación para guardar el archivo (${JSON.stringify(cards[0]?.slice(0, 120))})`,
  );
  const svgPath = join(proj, 'docs/diagramas/clases.svg');
  const svg = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : '';
  ok(
    svg.startsWith('<?xml') && /<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg),
    'clases.svg es un SVG suelto',
  );
  ok(
    !/foreignObject/i.test(svg) && /<text/.test(svg),
    'con etiquetas de texto SVG (sin <foreignObject>)',
  );
  ok(
    ['OrderService', 'OrderRepo', 'Customer', 'Entity', 'place(items)'].every((w) =>
      svg.includes(w),
    ),
    'el SVG trae las clases y los métodos del código',
  );
  ok(
    /<svg[^>]+width="\d+"[^>]+height="\d+"|<svg[^>]+height="\d+"[^>]+width="\d+"/.test(svg),
    'con su tamaño en width/height',
  );
  const r1 = seen.results[0]?.result ?? '';
  ok(
    /^Diagram \(class\): 6 classes/.test(r1) && r1.includes('Saved docs/diagramas/clases.svg.'),
    'el modelo recibe el Mermaid y «Saved …»',
  );
  ok(seen.results[0]?.images, 'y la imagen dibujada, para revisarla');
  const d1 = await lastDrawn();
  ok(
    d1.text.includes('OrderService') && d1.w > 200,
    `el chat dibuja el diagrama de clases (${Math.round(d1.w)} px)`,
  );
  await session.locator('.mmd-block').last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'diagram-1-clases.png') });

  // 2. ER → PNG.
  await ask('diagrama de la base de datos en png', 'base de datos');
  const pngPath = join(proj, 'docs/diagramas/er.png');
  const png = existsSync(pngPath) ? readFileSync(pngPath) : Buffer.alloc(0);
  ok(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'er.png es un PNG');
  const r2 = seen.results[1]?.result ?? '';
  const said = /Saved docs\/diagramas\/er\.png \((\d+) × (\d+) px\)/.exec(r2);
  const size = png.length > 24 ? pngSize(png) : { width: 0, height: 0 };
  ok(
    !!said && size.width === Number(said[1]) && size.height === Number(said[2]),
    `del tamaño que dice (${size.width} × ${size.height})`,
  );
  ok(
    r2.includes('User ||--o{ Post : "author"') && r2.includes('User ||--o{ invoices : "user_id"'),
    'el ER junta Prisma y SQL con sus relaciones',
  );
  if (png.length) copyFileSync(pngPath, join(shots, 'er-exportado.png'));
  const d2 = await lastDrawn();
  ok(d2.text.includes('invoices'), 'el chat dibuja el ER');

  // 3. Sequence, not saved: no approval.
  const before = (await win.evaluate(() => window.__cards)).length;
  await ask('diagrama de secuencia de OrderService.place', 'secuencia');
  ok(
    (await win.evaluate(() => window.__cards)).length === before,
    'sin guardar no pide aprobación',
  );
  const r3 = seen.results[2]?.result ?? '';
  ok(
    r3.includes('P1->>+P2: validate()') && r3.includes('P1->>+P3: await save()'),
    'la secuencia sigue las llamadas del código',
  );
  const d3 = await lastDrawn();
  ok(d3.text.includes('OrderRepo') && d3.text.includes('save()'), 'el chat dibuja la secuencia');
  await session.locator('.mmd-block').last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'diagram-3-secuencia.png') });

  // 4. Architecture from the project map.
  await ask('diagrama de arquitectura del proyecto', 'arquitectura');
  const r4 = seen.results[3]?.result ?? '';
  ok(
    /^Diagram \(architecture\): \d+ modules/.test(r4) && r4.includes('m_src_orders --> m_src_db'),
    'la arquitectura sale del mapa del proyecto',
  );
  const d4 = await lastDrawn();
  ok(d4.text.includes('src/orders'), 'el chat dibuja la arquitectura');
  await session.locator('.mmd-block').last().scrollIntoViewIfNeeded();
  await win.screenshot({ path: join(shots, 'diagram-4-arquitectura.png') });

  // 5. The model's own broken Mermaid.
  await ask('dibuja este diagrama roto', 'roto');
  const r5 = seen.results[4]?.result ?? '';
  ok(
    /^Your Mermaid source does not draw: /.test(r5),
    `un Mermaid roto vuelve con el error (${r5.split('\n')[0].slice(0, 90)})`,
  );
  ok(
    errors.length === 0,
    `sin errores en la página${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  );
} catch (e) {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  failed++;
  const win = app.windows()[0];
  if (win) await win.screenshot({ path: join(shots, 'diagram-failed.png') }).catch(() => undefined);
  console.log(
    '  resultados:',
    JSON.stringify(
      seen.results.map((r) => r.result.slice(0, 300)),
      null,
      1,
    ),
  );
} finally {
  await app.close().catch(() => undefined);
  server.close();
}
console.log(
  failed ? `\n${failed} comprobación(es) fallaron` : '\nTodo bien.',
  `Capturas en ${shots}`,
);
process.exit(failed ? 1 : 0);
