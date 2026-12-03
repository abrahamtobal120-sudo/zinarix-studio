// @vitest-environment jsdom
// Fase 2.2b: the agent's diagram tool. Architecture, class, ER and sequence diagrams written from
// the code (shared/diagrams.ts), checked with mermaid's real parser, and the tool in main
// (main/knowledge/diagramTool.ts) on a real folder: approval card, drawing, saving as .svg / .png
// (the svg_export path) / .mmd / .md, and errors.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blankCode,
  classDiagram,
  erDiagram,
  findEntry,
  indexFunctions,
  parseClasses,
  readSchema,
  sequenceDiagram,
  type SourceFile,
} from '../src/shared/diagrams.js';
import {
  DIAGRAM_TOOLS,
  diagramPreview,
  runDiagramTool,
} from '../src/main/knowledge/diagramTool.js';
import type { DiagramHost } from '../src/main/knowledge/diagramTool.js';
import { ProjectMapper } from '../src/main/knowledge/projectMap.js';
import { RepoMap } from '../src/main/knowledge/repoMap.js';
import type { Raster, RasterOpts } from '../src/main/media/svgRaster.js';
import { TOOL_GROUPS } from '../src/main/toolGroups.js';
import { Workspace } from '../src/main/workspace.js';

/** Mermaid's own parser: every generated diagram must be valid Mermaid. */
async function parses(text: string): Promise<void> {
  const m = (await import('mermaid')).default;
  m.initialize({ startOnLoad: false, securityLevel: 'strict' });
  await expect(m.parse(text)).resolves.toBeTruthy();
}

const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'shop', main: 'dist/main.js' }),
  'src/main.ts': "import { startServer } from './server/http.js';\nstartServer();\n",
  'src/server/http.ts': `import express from 'express';
import { OrderService } from '../orders/service.js';
import { OrderRepo } from '../db/repo.js';

// a comment with a call: ignored(1) and a "string with { brace"
export async function startServer(): Promise<void> {
  const svc = new OrderService(new OrderRepo());
  const re = /[{(]/g;
  await svc.place([]);
  await svc.place([]);
}
`,
  'src/orders/service.ts': `import type { Item, Order } from '../models.js';
import { OrderRepo } from '../db/repo.js';
import { validate } from './validate.js';
import { sendMail } from '../mail.js';

export class OrderService {
  private readonly cache: Map<string, Order> = new Map();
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
  'src/orders/validate.ts': `export function validate(items: unknown[]): void {
  if (!items) throw new Error('no items');
}
`,
  'src/db/repo.ts': `import type { Order } from '../models.js';
export class OrderRepo {
  async save(o: Order): Promise<Order> {
    return o;
  }
}
`,
  'src/mail.ts': `export const sendMail = (id: string) => log(id);
function log(s: string) {
  console.log(s);
}
`,
  'src/models.ts': `export interface Named {
  name(): string;
}
export abstract class Entity {
  protected id = 0;
  abstract describe(): string;
}
export interface Item {
  sku: string;
  qty: number;
}
export interface Order {
  id: string;
  items: Item[];
  customer?: Customer;
}
export class Customer extends Entity implements Named {
  static count = 0;
  private orders: Map<string, Order> = new Map();
  email: string
  constructor(public readonly first: string) {
    super();
  }
  name(): string {
    return this.first;
  }
  describe(): string {
    return 'c';
  }
}
export enum Status {
  Open = 'open',
  Paid = 'paid',
}
`,
  'app/models.py': `from django.db import models

class Team(models.Model):
    name = models.CharField(max_length=80, unique=True)

class Player(models.Model):
    team = models.ForeignKey(Team, on_delete=models.CASCADE, null=True)
    nick = models.CharField(max_length=40)
    friends = models.ManyToManyField('self')
`,
  'app/service.py': `from abc import ABC, abstractmethod

class Store(ABC):
    @abstractmethod
    def get(self, key: str) -> str: ...

class MemoryStore(Store):
    """A store in memory: def fake(self): not a method"""
    limit: int = 10

    def __init__(self, size: int):
        self.items = {}
        self.size: int = size

    def get(self, key: str) -> str:
        return self.items[key]

    def _evict(self):
        pass

def handle(req):
    store = MemoryStore(4)
    return lookup(store, req)

def lookup(store, req):
    return store.get(req)
`,
  'prisma/schema.prisma': `model User {
  id    Int     @id @default(autoincrement())
  email String  @unique
  posts Post[]
  tags  Tag[]
  role  Role
}

model Post {
  id       Int   @id
  title    String
  author   User? @relation(fields: [authorId], references: [id])
  authorId Int?
}

model Tag {
  id    Int    @id
  users User[]
}

enum Role {
  ADMIN
  USER
}
`,
  'db/migrations/001_init.sql': `-- the first tables
CREATE TABLE IF NOT EXISTS "public"."customers" (
  id SERIAL PRIMARY KEY,
  email character varying(200) NOT NULL UNIQUE,
  total numeric(10, 2)
);
CREATE TABLE orders (
  id bigint NOT NULL,
  customer_id integer NOT NULL REFERENCES customers(id),
  note text, -- free text with a comma, and a ( paren
  PRIMARY KEY (id)
);
CREATE TABLE lines (id int primary key, order_id bigint, sku varchar(20));
CREATE TABLE tmp (x int);
`,
  'db/migrations/002_more.sql': `ALTER TABLE lines ADD CONSTRAINT fk_order FOREIGN KEY (order_id) REFERENCES orders (id);
DROP TABLE IF EXISTS tmp;
`,
  'java/Shop.java': `package shop;
public class Shop extends Base implements Runnable, Named {
  private final List<Item> items = new ArrayList<>();
  public static int count;
  public Shop(String name) { super(name); }
  @Override
  public void run() { }
  protected Map<String, Integer> stock(int min) throws IOException { return null; }
}
`,
  'cs/Cart.cs': `namespace Shop {
  public class Cart : BaseCart, IDisposable {
    public int Total { get; set; }
    private readonly List<Line> lines = new();
    public void Dispose()
    {
    }
  }
}
`,
};

const src = (path: string): SourceFile => ({ path, content: FILES[path]! });

describe('reading code', () => {
  it('blanks strings, comments and regex literals but keeps the shape', () => {
    const code = 'a("x{"); // b(\nconst r = /[{]/g; c(`t${d}`) /* e( */';
    const out = blankCode(code, 'c');
    expect(out).toHaveLength(code.length);
    expect(out).not.toMatch(/[bde]\(/);
    expect(out.split('{').length).toBe(1);
    expect(out).toContain('a(');
    expect(blankCode('x = "a#b" # c(\ny()', 'py')).toBe('x = "   "     \ny()');
    // in SQL "…" is an identifier, '…' a string
    expect(blankCode(`select "a" from t -- x\nwhere y = 'z,'`, 'sql')).toContain('"a"');
  });

  it('reads TS/JS classes and interfaces with members, generics and parameter properties', () => {
    const cs = parseClasses(src('src/models.ts'));
    const by = new Map(cs.map((c) => [c.name, c]));
    expect([...by.keys()]).toEqual(['Named', 'Entity', 'Item', 'Order', 'Customer', 'Status']);
    expect(by.get('Entity')!.kind).toBe('abstract');
    expect(by.get('Named')!.kind).toBe('interface');
    const cu = by.get('Customer')!;
    expect(cu.parents).toEqual(['Entity']);
    expect(cu.implements).toEqual(['Named']);
    const names = cu.members.map((m) => `${m.vis}${m.name}${m.kind === 'method' ? '()' : ''}`);
    expect(names).toEqual([
      '+count',
      '-orders',
      '+email',
      '+constructor()',
      '+first',
      '+name()',
      '+describe()',
    ]);
    expect(cu.members.find((m) => m.name === 'orders')!.type).toBe('Map~string, Order~');
    expect(cu.members.find((m) => m.name === 'count')!.isStatic).toBe(true);
    expect(by.get('Status')!.members.map((m) => m.name)).toEqual(['Open', 'Paid']);
    const svc = parseClasses(src('src/orders/service.ts'))[0]!;
    expect(svc.members.map((m) => m.name)).toEqual([
      'cache',
      'constructor',
      'repo',
      'place',
      'notify',
    ]);
    expect(svc.members.find((m) => m.name === 'notify')!.vis).toBe('-');
    expect(svc.members.find((m) => m.name === 'place')!).toMatchObject({
      params: ['items'],
      type: 'Promise~Order~',
    });
  });

  it('reads Python, Java and C# classes', () => {
    const py = parseClasses(src('app/service.py'));
    expect(py.map((c) => [c.name, c.kind, c.parents])).toEqual([
      ['Store', 'interface', []],
      ['MemoryStore', 'class', ['Store']],
    ]);
    const ms = py[1]!;
    expect(ms.members.map((m) => `${m.vis}${m.name}`)).toEqual([
      '+limit',
      '+items',
      '+size',
      '+__init__',
      '+get',
      '#_evict',
    ]);
    expect(ms.members.find((m) => m.name === 'get')).toMatchObject({
      params: ['key'],
      type: 'str',
    });
    expect(py[0]!.members[0]!.isAbstract).toBe(true);

    const java = parseClasses(src('java/Shop.java'))[0]!;
    expect(java.parents).toEqual(['Base']);
    expect(java.implements).toEqual(['Runnable', 'Named']);
    expect(java.members.map((m) => `${m.vis}${m.name}:${m.type ?? ''}`)).toEqual([
      '-items:List~Item~',
      '+count:int',
      '+Shop:',
      '+run:void',
      '#stock:Map~String, Integer~',
    ]);
    const cs = parseClasses(src('cs/Cart.cs'))[0]!;
    expect(cs.parents).toEqual(['BaseCart']);
    expect(cs.implements).toEqual(['IDisposable']);
    expect(cs.members.map((m) => m.name)).toEqual(['Total', 'lines', 'Dispose']);
  });
});

describe('diagrams', () => {
  it('class: inheritance, interfaces, associations, stereotypes, and valid Mermaid', async () => {
    const d = classDiagram(
      ['src/models.ts', 'src/orders/service.ts', 'src/db/repo.ts'].map(src),
      'src',
    );
    expect(d.title).toMatch(/^8 classes, \d+ relations from src$/);
    const t = d.mermaid;
    expect(t).toMatch(/^classDiagram/);
    expect(t).toContain('Entity <|-- Customer');
    expect(t).toContain('Named <|.. Customer');
    expect(t).toContain('Order --> "*" Item : items');
    expect(t).toContain('Order --> Customer : customer');
    expect(t).toContain('OrderService --> OrderRepo : repo');
    expect(t).toContain('<<interface>>');
    expect(t).toContain('<<abstract>>');
    expect(t).toContain('<<enumeration>>');
    expect(t).toContain('+count$');
    expect(t).toContain('+describe()* string');
    expect(t).toContain('+place(items) Promise~Order~');
    await parses(t);
    await parses(classDiagram(['app/service.py', 'java/Shop.java', 'cs/Cart.cs'].map(src)).mermaid);
    expect(classDiagram([src('src/main.ts')]).notes.join(' ')).toMatch(/No classes/);
  });

  it('er: Prisma, SQL migrations in order and Django models', async () => {
    const prisma = readSchema([src('prisma/schema.prisma')]);
    expect(prisma.tables.map((t) => t.name)).toEqual(['User', 'Post', 'Tag']);
    expect(prisma.tables[0]!.columns.map((c) => c.name)).toEqual(['id', 'email', 'role']);
    expect(prisma.relations).toEqual([
      { parent: 'User', child: 'Tag', card: '}o--o{', label: 'tags' },
      { parent: 'User', child: 'Post', card: '|o--o{', label: 'author' },
    ]);
    expect(prisma.tables[1]!.columns.find((c) => c.name === 'authorId')).toMatchObject({
      fk: true,
      nullable: true,
    });

    const sql = readSchema([src('db/migrations/002_more.sql'), src('db/migrations/001_init.sql')]);
    expect(sql.tables.map((t) => t.name)).toEqual(['customers', 'orders', 'lines']);
    const orders = sql.tables[1]!;
    expect(orders.columns.map((c) => [c.name, c.type, !!c.pk, !!c.fk])).toEqual([
      ['id', 'bigint', true, false],
      ['customer_id', 'integer', false, true],
      ['note', 'text', false, false],
    ]);
    expect(sql.tables[0]!.columns.map((c) => c.type)).toEqual([
      'SERIAL',
      'character_varying(200)',
      'numeric',
    ]);
    expect(sql.relations).toEqual([
      { parent: 'customers', child: 'orders', card: '||--o{', label: 'customer_id' },
      { parent: 'orders', child: 'lines', card: '|o--o{', label: 'order_id' },
    ]);

    const dj = readSchema([src('app/models.py')]);
    expect(dj.tables.map((t) => [t.name, t.columns.map((c) => c.name)])).toEqual([
      ['Team', ['id', 'name']],
      ['Player', ['id', 'team_id', 'nick']],
    ]);
    expect(dj.relations).toEqual([
      { parent: 'Team', child: 'Player', card: '|o--o{', label: 'team' },
      { parent: 'Player', child: 'Player', card: '}o--o{', label: 'friends' },
    ]);

    const d = erDiagram(
      [
        'prisma/schema.prisma',
        'db/migrations/001_init.sql',
        'db/migrations/002_more.sql',
        'app/models.py',
      ].map(src),
    );
    expect(d.title).toBe('8 tables, 6 relations');
    expect(d.mermaid).toContain('customers ||--o{ orders : "customer_id"');
    expect(d.mermaid).toContain('int id PK');
    expect(d.mermaid).toContain('character_varying(200) email UK');
    await parses(d.mermaid);
    expect(erDiagram([]).notes.join(' ')).toMatch(/Prisma/);
  });

  it('sequence: calls in order, into classes and files, with returns and depth', async () => {
    const ts = [
      'src/server/http.ts',
      'src/orders/service.ts',
      'src/orders/validate.ts',
      'src/db/repo.ts',
      'src/mail.ts',
    ].map(src);
    const idx = indexFunctions(ts);
    expect(idx.all.map((f) => f.key)).toEqual([
      'src/server/http.ts:startServer',
      'src/orders/service.ts:OrderService.constructor',
      'src/orders/service.ts:OrderService.place',
      'src/orders/service.ts:OrderService.notify',
      'src/orders/validate.ts:validate',
      'src/db/repo.ts:OrderRepo.save',
      'src/mail.ts:sendMail',
      'src/mail.ts:log',
    ]);
    expect(findEntry(idx, 'OrderService.place')).toMatchObject({ name: 'place' });
    expect(findEntry(idx, 'src/server/http.ts:startServer')).toMatchObject({ name: 'startServer' });
    expect(findEntry(idx, 'nope')).toMatchObject({ error: expect.stringMatching(/No function/) });

    const d = sequenceDiagram(ts, 'http.ts:startServer');
    if ('error' in d) throw new Error(d.error);
    expect(d.mermaid).toBe(
      [
        'sequenceDiagram',
        '  participant P1 as server/http',
        '  participant P2 as OrderService',
        '  participant P3 as orders/validate',
        '  participant P4 as OrderRepo',
        '  participant P5 as src/mail',
        '  Note over P1: startServer()',
        '  P1->>+P2: await place()',
        '  P2->>+P3: validate()',
        '  deactivate P3',
        '  P2->>+P4: await save()',
        '  P4-->>-P2: Order',
        '  P2->>P2: notify()',
        '  P2->>+P5: sendMail()',
        '  P5-->>-P2: return',
        '  P2-->>-P1: Order',
      ].join('\n'),
    );
    expect(d.title).toBe('startServer(): 5 calls between 5 participants');
    await parses(d.mermaid);
    // one level: place() is drawn, what it calls is not
    const one = sequenceDiagram(ts, 'startServer', 1);
    if ('error' in one) throw new Error(one.error);
    expect(one.mermaid).toContain('P1->>+P2: await place()');
    expect(one.mermaid).not.toContain('validate');

    // Read like a person would: imported or same-file functions, classes the file names; a
    // return type in braces is not the body; builtins and look-alikes are left out.
    const tricky: SourceFile[] = [
      {
        path: 'src/a.ts',
        content: `import { helper as h } from './lib/b.js';
import * as util from './util.js';
import { readFile } from 'node:fs/promises';
export function shape(): { a: number } {
  h();
  util.clean();
  readFile('x');
  [1].map((x) => x);
  Date.now();
  this.queue.get('k');
  return { a: 1 };
}
export async function load(): Promise<{
  rows: string[];
}[]> {
  return [];
}
`,
      },
      {
        path: 'src/lib/b.ts',
        content: 'export function helper() {}\nexport function clean() {}\n',
      },
      { path: 'src/util.ts', content: 'export function clean() {}\nexport function map() {}\n' },
      {
        path: 'src/other.ts',
        content: 'export function readFile() {}\nexport function now() {}\n',
      },
      {
        path: 'src/q.ts',
        content: 'export class JobQueue {\n  get(k: string) {\n    return k;\n  }\n}\n',
      },
    ];
    const tIdx = indexFunctions(tricky);
    const shape = tIdx.all.find((f) => f.name === 'shape')!;
    expect(shape.body).toMatch(/^\{\s*h\(\);/);
    // A Promise<…> type over several lines: no label (the arrow says "return"), not "Promise~".
    expect(tIdx.all.find((f) => f.name === 'load')).toMatchObject({ hasReturn: true });
    expect(tIdx.all.find((f) => f.name === 'load')!.returns).toBeUndefined();
    const td = sequenceDiagram(tricky, 'src/a.ts:shape');
    if ('error' in td) throw new Error(td.error);
    expect(td.mermaid.split('\n').filter((l) => l.includes('->>'))).toEqual([
      '  P1->>+P2: helper()',
      '  P1->>+P3: clean()',
    ]);

    const py = sequenceDiagram([src('app/service.py')], 'service.py:handle');
    if ('error' in py) throw new Error(py.error);
    expect(py.mermaid).toContain('P1->>P1: lookup()');
    expect(py.mermaid).toContain('P1->>+P2: get()');
    expect(py.mermaid).toContain('P2-->>-P1: str');
    await parses(py.mermaid);
  });
});

describe('the diagram tool on a real folder', () => {
  let dir: string;
  const mapper = new ProjectMapper({ repoMap: new RepoMap() });
  const drawn: string[] = [];
  const rasters: RasterOpts[] = [];
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120"><rect width="300" height="120"/></svg>';
  const host: DiagramHost = {
    map: (s) => mapper.build(s),
    render: async (source) => {
      drawn.push(source);
      return source.includes('BROKEN') ? { error: 'Parse error on line 2' } : { svg: SVG };
    },
  };
  const raster: Raster = async (_svg, o) => {
    rasters.push(o);
    return Buffer.from(`IMG${o.width}x${o.height}`);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'zs-diagram-'));
    for (const [p, text] of Object.entries(FILES)) {
      mkdirSync(join(dir, p, '..'), { recursive: true });
      writeFileSync(join(dir, p), text);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is one tool in its own group, asks only when it saves a file', () => {
    expect(DIAGRAM_TOOLS.map((t) => t.name)).toEqual(['diagram']);
    const g = TOOL_GROUPS.find((x) => x.id === 'diagram')!;
    expect(g.tools).toBe(DIAGRAM_TOOLS);
    expect(g.hint!.test('hazme un diagrama de clases')).toBe(true);
    expect(g.hint!.test('draw the ER of the database as mermaid')).toBe(true);
    expect(diagramPreview({ type: 'class' }, dir)).toBeNull();
    expect(diagramPreview({ type: 'nope' }, dir)).toEqual({
      error: expect.stringMatching(/"type"/),
    });
    expect(diagramPreview({ type: 'er', out: '../x.svg' }, dir)).toEqual({
      error: expect.stringMatching(/inside the open project/),
    });
    expect(diagramPreview({ type: 'er', out: 'x.gif' }, dir)).toEqual({
      error: expect.stringMatching(/\.svg, \.png/),
    });
    expect(diagramPreview({ type: 'er', source: 'prisma', out: 'docs/er.png' }, dir)).toMatchObject(
      {
        risk: 'medium',
        path: 'docs/er.png',
        command: 'er de prisma',
        allowKey: 'diagram:new',
      },
    );
    writeFileSync(join(dir, 'old.svg'), '<svg/>');
    expect(diagramPreview({ type: 'class', out: 'old.svg' }, dir)).toMatchObject({ risk: 'high' });
  });

  it('architecture from the project map, whole and around a module', async () => {
    const ws = new Workspace(dir);
    const r = await runDiagramTool(host, raster, { type: 'architecture' }, ws);
    expect(r.ok).toBe(true);
    expect(r.content).toMatch(/^Diagram \(architecture\): \d+ modules, \d+ import arrows\./);
    const text = /```mermaid\n([^]*?)\n```/.exec(r.content)![1]!;
    expect(text).toMatch(/^flowchart LR/);
    expect(text).toContain('src/orders · 2');
    expect(text).toMatch(/m_src_orders --> m_src_db/);
    expect(drawn.at(-1)).toBe(text);
    expect(r.image).toBeUndefined();
    await parses(text);

    const one = await runDiagramTool(host, raster, { type: 'architecture', source: 'db' }, ws);
    expect(one.content).toContain('around src/db');
    expect(one.content).toContain('style m_src_db stroke-width:3px');
    const bad = await runDiagramTool(host, raster, { type: 'architecture', source: 'pagos' }, ws);
    expect(bad).toMatchObject({ ok: false, content: 'No module "pagos" in the project map.' });
  });

  it('saves .svg, .png (like svg_export, ×2 on white) and .mmd / .md, and returns the picture', async () => {
    const ws = new Workspace(dir);
    const svg = await runDiagramTool(
      host,
      raster,
      { type: 'class', source: 'src', out: 'docs/d/classes.svg' },
      ws,
    );
    expect(svg).toMatchObject({ ok: true, changed: 'docs/d/classes.svg' });
    expect(readFileSync(join(dir, 'docs/d/classes.svg'), 'utf8')).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n${SVG}\n`,
    );
    // an image to save comes back as a picture for the model (svg_render's size)
    expect(svg.image).toMatchObject({ mediaType: 'image/png', width: 300, height: 120 });

    rasters.length = 0;
    const png = await runDiagramTool(
      host,
      raster,
      { type: 'er', out: 'docs/er.png', look: false },
      ws,
    );
    expect(png.ok).toBe(true);
    expect(png.content).toContain('Saved docs/er.png (600 × 240 px).');
    expect(png.content).toContain('customers ||--o{ orders');
    expect(rasters).toEqual([
      { width: 600, height: 240, mime: 'image/png', background: '#ffffff' },
    ]);
    expect(readFileSync(join(dir, 'docs/er.png'), 'utf8')).toBe('IMG600x240');
    expect(png.image).toBeUndefined();

    const jpg = await runDiagramTool(
      host,
      raster,
      { type: 'er', out: 'docs/er.jpg', width: 150, background: '#000000' },
      ws,
    );
    expect(jpg.content).toContain('(150 × 60 px)');
    expect(rasters.at(-2)).toEqual({
      width: 150,
      height: 60,
      mime: 'image/jpeg',
      background: '#000000',
    });

    const mmd = await runDiagramTool(
      undefined,
      null,
      { type: 'sequence', source: 'OrderService.place', out: 'docs/seq.mmd' },
      ws,
    );
    expect(mmd.ok).toBe(true);
    expect(readFileSync(join(dir, 'docs/seq.mmd'), 'utf8')).toMatch(
      /^sequenceDiagram\n[^]*P1->>\+P2: validate\(\)/,
    );
    const md = await runDiagramTool(
      undefined,
      null,
      { type: 'er', source: 'app/models.py', out: 'docs/er.md' },
      ws,
    );
    expect(md).toMatchObject({ ok: true, changed: 'docs/er.md' });
    expect(readFileSync(join(dir, 'docs/er.md'), 'utf8')).toMatch(
      /^# 2 tables, 2 relations from app\/models\.py\n\n```mermaid\nerDiagram\n/,
    );

    // look: true brings the picture without saving
    const look = await runDiagramTool(
      host,
      raster,
      { type: 'class', source: 'app', look: true },
      ws,
    );
    expect(look.image).toMatchObject({ width: 300, height: 120 });
    expect(look.changed).toBeUndefined();
  });

  it('draws your own Mermaid, and says when it does not draw', async () => {
    const ws = new Workspace(dir);
    const own = await runDiagramTool(
      host,
      raster,
      { type: 'architecture', mermaid: 'flowchart TD\n  a --> b', out: 'own.svg' },
      ws,
    );
    expect(own.ok).toBe(true);
    expect(drawn.at(-1)).toBe('flowchart TD\n  a --> b');
    expect(own.content).toContain('Diagram (architecture): your Mermaid source.');
    const broken = await runDiagramTool(
      host,
      raster,
      { type: 'class', mermaid: 'classDiagram\n BROKEN' },
      ws,
    );
    expect(broken).toMatchObject({ ok: false, summary: 'no se dibuja' });
    expect(broken.content).toMatch(/^Your Mermaid source does not draw: Parse error on line 2/);
    expect(existsSync(join(dir, 'BROKEN'))).toBe(false);
    // no window to draw: pictures cannot be saved, Mermaid text can
    const none = await runDiagramTool(undefined, raster, { type: 'class', out: 'x.png' }, ws);
    expect(none).toMatchObject({ ok: false, summary: 'no disponible' });
    const noFolder = await runDiagramTool(host, raster, { type: 'class' }, undefined);
    expect(noFolder).toMatchObject({ ok: false, summary: 'sin carpeta' });
    const missing = await runDiagramTool(host, raster, { type: 'class', source: 'nada' }, ws);
    expect(missing.content).toMatch(/nada was not found/);
    const seq = await runDiagramTool(host, raster, { type: 'sequence' }, ws);
    expect(seq.content).toMatch(/names the function/);
  });
});
