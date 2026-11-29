import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blockText,
  docsData,
  markdownBlocks,
  notionId,
  richText,
  spreadsheetId,
} from '../src/main/integrations/docsData.js';
import { integrationInfo } from '../src/shared/integrations.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ID = '0123456789abcdef0123456789abcdef';
const DASHED = '01234567-89ab-cdef-0123-456789abcdef';
const SHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-x';
const BASE = 'appABCDEFGHIJKLMN';

const ctx = (
  creds: Record<string, Record<string, string>> = {},
  google: string | null = 'ya29.TOKEN',
): IntegrationCtx => ({
  creds: (id) => creds[id] ?? null,
  google: { accessToken: vi.fn(async () => google) },
});
const NOTION_CTX = ctx({ notion: { token: 'ntn_SECRET' } });
const AIR_CTX = ctx({ airtable: { token: 'patSECRET' } });

type Call = { url: string; init: RequestInit };

/** fetch answering each call with the next body (the last one repeats). */
function stubFetch(...bodies: unknown[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const b = bodies[Math.min(calls.length, bodies.length - 1)];
      calls.push({ url, init });
      if (b instanceof Response) return b;
      return new Response(JSON.stringify(b ?? {}), { status: 200 });
    }),
  );
  return calls;
}
const hdr = (c: Call) => c.init.headers as Record<string, string>;
const body = (c: Call) => JSON.parse(String(c.init.body));

afterEach(() => vi.unstubAllGlobals());

describe('the module', () => {
  it('declares exactly the reads of the registry, short descriptions', () => {
    const reads = ['notion', 'sheets', 'airtable'].flatMap(
      (id) => integrationInfo(id as 'notion')!.tools!.read,
    );
    const writes = ['notion', 'sheets', 'airtable'].flatMap(
      (id) => integrationInfo(id as 'notion')!.tools!.write,
    );
    expect(new Set(docsData.readOnly)).toEqual(new Set(reads));
    expect(new Set(docsData.tools.map((t) => t.name))).toEqual(new Set([...reads, ...writes]));
    for (const t of docsData.tools) expect(t.description.length).toBeLessThan(300);
  });
});

describe('Notion', () => {
  it('reads ids from bare ids and URLs', () => {
    expect(notionId(ID)).toBe(DASHED);
    expect(notionId(DASHED)).toBe(DASHED);
    expect(notionId(`https://www.notion.so/team/Mi-Pagina-${ID}?pvs=4`)).toBe(DASHED);
    expect(notionId(`https://www.notion.so/team/db?v=1&p=${ID}`)).toBe(DASHED);
    expect(() => notionId('../users')).toThrow(/no válida/);
    expect(() => notionId('https://evil.example/abc')).toThrow();
  });

  it('turns markdown into blocks', () => {
    const b = markdownBlocks(
      '# T\n## S\n### s\n- a\n* b\n1. c\n- [ ] d\n[x] e\n> q\n```ts\nlet x;\n```\n\ntexto\n---',
    );
    expect(b.map((x) => x.type)).toEqual([
      'heading_1',
      'heading_2',
      'heading_3',
      'bulleted_list_item',
      'bulleted_list_item',
      'numbered_list_item',
      'to_do',
      'to_do',
      'quote',
      'code',
      'paragraph',
      'divider',
    ]);
    expect((b[7]!.to_do as { checked: boolean }).checked).toBe(true);
    expect((b[9]!.code as { language: string }).language).toBe('typescript');
    expect(richText('x'.repeat(4500)).map((r) => r.text.content.length)).toEqual([2000, 2000, 500]);
    expect(
      blockText({
        id: '1',
        type: 'to_do',
        to_do: { checked: true, rich_text: [{ plain_text: 'y' }] },
      }),
    ).toBe('- [x] y');
  });

  it('notion_search posts the query with the Notion headers', async () => {
    const calls = stubFetch({
      results: [
        {
          object: 'page',
          id: DASHED,
          url: 'https://notion.so/x',
          properties: { Name: { type: 'title', title: [{ plain_text: 'Plan' }] } },
        },
      ],
    });
    const r = await docsData.run('notion_search', { query: 'plan', limit: 5 }, NOTION_CTX);
    expect(r.ok).toBe(true);
    expect(r.content).toContain('Plan');
    expect(calls[0]!.url).toBe('https://api.notion.com/v1/search');
    expect(calls[0]!.init.method).toBe('POST');
    expect(hdr(calls[0]!).Authorization).toBe('Bearer ntn_SECRET');
    expect(hdr(calls[0]!)['Notion-Version']).toBe('2022-06-28');
    expect(body(calls[0]!)).toEqual({ query: 'plan', page_size: 5 });
    expect(r.content).not.toContain('SECRET');
  });

  it('notion_read gets the page and pages through its blocks', async () => {
    const para = (t: string) => ({
      id: 'b',
      type: 'paragraph',
      paragraph: { rich_text: [{ plain_text: t }] },
    });
    const calls = stubFetch(
      {
        id: DASHED,
        properties: {
          Name: { type: 'title', title: [{ plain_text: 'Doc' }] },
          Estado: { type: 'status', status: { name: 'Hecho' } },
        },
      },
      { results: [para('uno')], has_more: true, next_cursor: 'CUR' },
      { results: [para('dos')], has_more: false },
    );
    const r = await docsData.run('notion_read', { page: ID }, NOTION_CTX);
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.notion.com/v1/pages/${DASHED}`,
      `https://api.notion.com/v1/blocks/${DASHED}/children?page_size=100`,
      `https://api.notion.com/v1/blocks/${DASHED}/children?page_size=100&start_cursor=CUR`,
    ]);
    expect(r.content).toContain('# Doc');
    expect(r.content).toContain('Estado: Hecho');
    expect(r.content).toMatch(/uno\ndos/);
  });

  it('notion_create_page sends 100 blocks and appends the rest', async () => {
    const calls = stubFetch({ id: 'new-page', url: 'https://notion.so/new' }, {});
    const content = Array.from({ length: 150 }, (_, i) => `- item ${i}`).join('\n');
    const r = await docsData.run(
      'notion_create_page',
      { parent: ID, title: 'Nueva', content },
      NOTION_CTX,
    );
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe('https://api.notion.com/v1/pages');
    const b = body(calls[0]!);
    expect(b.parent).toEqual({ page_id: DASHED });
    expect(b.properties.title.title[0].text.content).toBe('Nueva');
    expect(b.children).toHaveLength(100);
    expect(calls[1]!.url).toBe('https://api.notion.com/v1/blocks/new-page/children');
    expect(calls[1]!.init.method).toBe('PATCH');
    expect(body(calls[1]!).children).toHaveLength(50);
  });

  it('notion_append patches the children', async () => {
    const calls = stubFetch({});
    const r = await docsData.run('notion_append', { page: ID, content: 'hola' }, NOTION_CTX);
    expect(r.ok).toBe(true);
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(body(calls[0]!).children[0].type).toBe('paragraph');
  });

  it('says where to connect without a token, and never calls', async () => {
    const calls = stubFetch({});
    const r = await docsData.run('notion_search', { query: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Configuración → Integraciones → Notion/);
    expect(calls).toHaveLength(0);
  });
});

describe('Google Sheets', () => {
  it('reads ids from URLs', () => {
    expect(spreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`)).toBe(SHEET);
    expect(spreadsheetId(SHEET)).toBe(SHEET);
    expect(() => spreadsheetId('../x')).toThrow();
  });

  it('sheets_read gets the range with the Google token', async () => {
    const calls = stubFetch({
      range: 'Hoja1!A1:B2',
      values: [
        ['a', 'b'],
        ['1', '2'],
      ],
    });
    const c = ctx();
    const r = await docsData.run('sheets_read', { spreadsheet: SHEET, range: 'Hoja1!A1:B2' }, c);
    expect(r.ok).toBe(true);
    expect(c.google!.accessToken).toHaveBeenCalledWith(
      'https://www.googleapis.com/auth/spreadsheets',
    );
    expect(calls[0]!.url).toBe(
      `https://sheets.googleapis.com/v4/spreadsheets/${SHEET}/values/Hoja1!A1%3AB2`,
    );
    expect(hdr(calls[0]!).Authorization).toBe('Bearer ya29.TOKEN');
    expect(r.content).toContain('a\tb\n1\t2');
  });

  it('sheets_write puts the rows with USER_ENTERED', async () => {
    const calls = stubFetch({ updatedRange: 'Hoja1!A1:B1', updatedCells: 2 });
    const r = await docsData.run(
      'sheets_write',
      { spreadsheet: SHEET, range: 'Hoja1!A1', values: [['x', 3]] },
      ctx(),
    );
    expect(r.ok).toBe(true);
    expect(calls[0]!.init.method).toBe('PUT');
    expect(calls[0]!.url).toMatch(/values\/Hoja1!A1\?valueInputOption=USER_ENTERED$/);
    expect(body(calls[0]!)).toEqual({
      range: 'Hoja1!A1',
      majorDimension: 'ROWS',
      values: [['x', 3]],
    });
  });

  it('asks to sign in with Google when there is no token', async () => {
    const calls = stubFetch({});
    const r = await docsData.run('sheets_read', { spreadsheet: SHEET, range: 'A1' }, ctx({}, null));
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Google Sheets/);
    expect(calls).toHaveLength(0);
  });

  it('refuses too many cells and flags formulas as high risk', () => {
    const big = Array.from({ length: 101 }, () => Array(100).fill(1));
    expect(
      docsData.preview('sheets_write', { spreadsheet: SHEET, range: 'A1', values: big }, ctx()),
    ).toEqual({ error: expect.stringMatching(/Demasiadas/) });
    const p = docsData.preview(
      'sheets_write',
      { spreadsheet: SHEET, range: 'A1', values: [['=IMPORTXML("x")']] },
      ctx(),
    ) as { risk: string; allowKey?: string };
    expect(p.risk).toBe('high');
    expect(p.allowKey).toBeUndefined();
  });
});

describe('Airtable', () => {
  it('lists bases, tables and records', async () => {
    let calls = stubFetch({ bases: [{ id: BASE, name: 'CRM', permissionLevel: 'create' }] });
    let r = await docsData.run('airtable_bases', {}, AIR_CTX);
    expect(r.content).toContain('CRM');
    expect(calls[0]!.url).toBe('https://api.airtable.com/v0/meta/bases');
    expect(hdr(calls[0]!).Authorization).toBe('Bearer patSECRET');

    calls = stubFetch({
      tables: [
        {
          id: 'tbl1',
          name: 'Clientes',
          fields: [{ id: 'f', name: 'Nombre', type: 'singleLineText' }],
        },
      ],
    });
    r = await docsData.run('airtable_tables', { base: BASE }, AIR_CTX);
    expect(calls[0]!.url).toBe(`https://api.airtable.com/v0/meta/bases/${BASE}/tables`);
    expect(r.content).toContain('Nombre [singleLineText]');

    calls = stubFetch({ records: [{ id: 'recA', fields: { Nombre: 'Ana' } }] });
    r = await docsData.run(
      'airtable_records',
      { base: BASE, table: 'Mis clientes', view: 'Todos', formula: "{Estado}='Activo'", limit: 5 },
      AIR_CTX,
    );
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe(`/v0/${BASE}/Mis%20clientes`);
    expect(u.searchParams.get('maxRecords')).toBe('5');
    expect(u.searchParams.get('view')).toBe('Todos');
    expect(u.searchParams.get('filterByFormula')).toBe("{Estado}='Activo'");
    expect(r.content).toContain('Ana');
  });

  it('creates in chunks of 10 and updates with PATCH', async () => {
    const calls = stubFetch({ records: [{ id: 'recX' }] });
    const records = Array.from({ length: 23 }, (_, i) => ({ Nombre: `n${i}` }));
    const r = await docsData.run(
      'airtable_create',
      { base: BASE, table: 'tbl1', records },
      AIR_CTX,
    );
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls[0]!.init.method).toBe('POST');
    expect(body(calls[0]!).records).toHaveLength(10);
    expect(body(calls[2]!).records).toHaveLength(3);
    expect(body(calls[0]!).records[0]).toEqual({ fields: { Nombre: 'n0' } });

    const up = stubFetch({ records: [{ id: 'recABCDEFGHIJKLMN' }] });
    await docsData.run(
      'airtable_update',
      { base: BASE, table: 'tbl1', records: [{ id: 'recABCDEFGHIJKLMN', fields: { A: 1 } }] },
      AIR_CTX,
    );
    expect(up[0]!.init.method).toBe('PATCH');
    expect(body(up[0]!)).toEqual({ records: [{ id: 'recABCDEFGHIJKLMN', fields: { A: 1 } }] });
  });

  it('refuses bad base ids and record ids', async () => {
    const calls = stubFetch({});
    expect((await docsData.run('airtable_tables', { base: '../x' }, AIR_CTX)).ok).toBe(false);
    expect(
      docsData.preview(
        'airtable_update',
        { base: BASE, table: 't', records: [{ id: 'nope', fields: { a: 1 } }] },
        AIR_CTX,
      ),
    ).toEqual({ error: expect.any(String) });
    expect(calls).toHaveLength(0);
  });
});

describe('approval cards', () => {
  it('reads need none; every write shows what is sent and has no "always"', () => {
    for (const n of docsData.readOnly) expect(docsData.preview(n, {}, ctx())).toBeNull();
    const cards = [
      docsData.preview('notion_create_page', { parent: ID, title: 'T', content: '- a' }, ctx()),
      docsData.preview('notion_append', { page: ID, content: 'hola' }, ctx()),
      docsData.preview('sheets_write', { spreadsheet: SHEET, range: 'A1', values: [['v']] }, ctx()),
      docsData.preview('airtable_create', { base: BASE, table: 't', records: [{ a: 1 }] }, ctx()),
    ] as { risk: string; command: string; allowKey?: string }[];
    for (const c of cards) {
      expect(['medium', 'high']).toContain(c.risk);
      expect(c.allowKey).toBeUndefined();
      expect(c.command.length).toBeGreaterThan(0);
    }
    expect(cards[1]!.command).toBe('hola');
    expect(docsData.preview('notion_append', { page: ID, content: '' }, ctx())).toEqual({
      error: expect.any(String),
    });
    expect(docsData.preview('notion_create_page', { parent: 'x', title: 'T' }, ctx())).toEqual({
      error: expect.any(String),
    });
  });
});

describe('Probar conexión', () => {
  it('notion, sheets and airtable make one read call', async () => {
    let calls = stubFetch({ name: 'Zinarix', bot: { workspace_name: 'Equipo' } });
    expect(await docsData.tests.notion!(NOTION_CTX)).toContain('Zinarix');
    expect(calls[0]!.url).toBe('https://api.notion.com/v1/users/me');
    expect(await docsData.tests.sheets!(ctx())).toMatch(/Google/);
    await expect(docsData.tests.sheets!(ctx({}, null))).rejects.toThrow(/Google Sheets/);
    calls = stubFetch({ id: 'usr1', email: 'a@b.c' });
    expect(await docsData.tests.airtable!(AIR_CTX)).toContain('a@b.c');
    expect(calls[0]!.url).toBe('https://api.airtable.com/v0/meta/whoami');
    await expect(docsData.tests.airtable!(ctx())).rejects.toThrow(/Airtable/);
  });
});
