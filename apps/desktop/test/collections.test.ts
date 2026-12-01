// Fase 2.3: context collections (.zinarix/collections/*.json) and "@carpeta/" mentions: the
// pure rules (names, validation, the size limit) and main reading a real folder.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLLECTION_MAX_CHARS,
  FOLDER_FILE_MAX_CHARS,
  assembleCollection,
  cleanCollection,
  cleanPath,
  collectionJson,
  collectionSlug,
  collectionSuggestions,
  fileBlock,
  findCollection,
  folderSuggestions,
  foldersOf,
  mentionedFolders,
  pickFolderFiles,
  type CollectionEntry,
  type ResolvedPart,
} from '../src/shared/collections.js';
import { mentionSource, parseMentions, stripMentions } from '../src/shared/mentions.js';
import { Collections, type CollectionSources } from '../src/main/collections.js';
import { Workspace } from '../src/main/workspace.js';

const entry = (
  slug: string,
  name: string,
  over: Partial<CollectionEntry> = {},
): CollectionEntry => ({
  slug,
  name,
  items: [],
  ...over,
});

describe('collections: names and validation', () => {
  it('turns a name into its file name and mention', () => {
    expect(collectionSlug('Pagos')).toBe('pagos');
    expect(collectionSlug('  Login y Registro ')).toBe('login-y-registro');
    expect(collectionSlug('Facturación (México)')).toBe('facturacion-mexico');
    expect(collectionSlug('¿?')).toBe('coleccion');
    expect(collectionSlug('a'.repeat(100))).toHaveLength(60);
  });

  it('keeps project paths inside the project', () => {
    expect(cleanPath('src\\pagos\\stripe.ts')).toBe('src/pagos/stripe.ts');
    expect(cleanPath('./src//api/')).toBe('src/api');
    expect(cleanPath('@backend/src')).toBe('@backend/src');
    for (const bad of ['../secret', 'src/../../x', '/etc/passwd', 'C:/Windows', '', '.', 'a?b'])
      expect(cleanPath(bad), bad).toBeNull();
  });

  it('cleans a collection: drops what makes no sense and duplicates', () => {
    const c = cleanCollection({
      name: '  Pagos   y cobros ',
      description: 'Todo lo de Stripe',
      items: [
        { type: 'file', path: 'src/pay.ts' },
        { type: 'file', path: './src/pay.ts' }, // same file
        { type: 'folder', path: '../outside' },
        { type: 'docs', source: 'stripe', page: 'https://docs.stripe.com/api' },
        { type: 'docs', source: 'stripe', page: 'javascript:alert(1)' },
        { type: 'docs', source: 'stripe', query: 'webhooks' },
        { type: 'note', text: '   ' },
        { type: 'note', text: 'Montos en centavos', title: 'Regla' },
        { type: 'link', url: 'ftp://x' },
        { type: 'link', url: 'https://stripe.com/docs/webhooks' },
        { type: 'script', path: 'x' },
        'nonsense',
      ],
    });
    expect(c.name).toBe('Pagos y cobros');
    expect(c.items).toEqual([
      { type: 'file', path: 'src/pay.ts' },
      { type: 'docs', source: 'stripe', page: 'https://docs.stripe.com/api' },
      { type: 'docs', source: 'stripe', query: 'webhooks' },
      { type: 'note', text: 'Montos en centavos', title: 'Regla' },
      { type: 'link', url: 'https://stripe.com/docs/webhooks' },
    ]);
    expect(() => cleanCollection({ items: [] })).toThrow(/name/);
    expect(() => cleanCollection(null)).toThrow();
    // what goes to disk: versioned, readable, ends with a newline
    const json = collectionJson(c);
    expect(JSON.parse(json)).toEqual({ version: 1, ...c });
    expect(json.endsWith('}\n')).toBe(true);
  });

  it('finds a collection by slug, name or the start of one', () => {
    const list = [
      entry('pagos', 'Pagos'),
      entry('login', 'Login'),
      entry('login-social', 'Login social'),
      entry('rota', 'rota', { error: 'Unexpected token' }),
    ];
    expect(findCollection('pagos', list)).toEqual({ found: list[0] });
    expect(findCollection('PAGOS', list)).toEqual({ found: list[0] });
    expect(findCollection('pag', list)).toEqual({ found: list[0] });
    expect(findCollection('login', list)).toEqual({ found: list[1] }); // exact beats prefix
    expect(findCollection('Login social', list)).toEqual({ found: list[2] });
    expect(findCollection('log', list)).toEqual({ ambiguous: [list[1], list[2]] });
    expect(findCollection('rota', list)).toEqual({ none: true }); // broken ones are not used
    expect(collectionSuggestions('', list).map((c) => c.slug)).toEqual([
      'login',
      'login-social',
      'pagos',
    ]);
    expect(collectionSuggestions('soc', list).map((c) => c.slug)).toEqual(['login-social']);
  });
});

describe('@colección and @carpeta/ mentions', () => {
  it('parses @colección:x in its three spellings, and needs a name', () => {
    expect(parseMentions('usa @colección:Pagos para esto')).toEqual([
      { kind: 'coleccion', arg: 'Pagos' },
    ]);
    expect(parseMentions('@coleccion:pagos y @collection:login.')).toEqual([
      { kind: 'coleccion', arg: 'pagos' },
      { kind: 'coleccion', arg: 'login' },
    ]);
    expect(parseMentions('@COLECCIÓN:facturación')).toEqual([
      { kind: 'coleccion', arg: 'facturación' },
    ]);
    expect(parseMentions('una @colección sola')).toEqual([]);
    expect(parseMentions('@colección:a/b')).toEqual([]); // not a collection name
    expect(mentionSource({ kind: 'coleccion', arg: 'pagos' })).toBe('coleccion:pagos');
    expect(stripMentions('arregla @colección:pagos el cobro')).toBe('arregla el cobro');
    // the old mentions still work
    expect(parseMentions('@git @wiki:src')).toEqual([
      { kind: 'git' },
      { kind: 'wiki', arg: 'src' },
    ]);
  });

  it('finds the @carpeta/ mentions of the project', () => {
    const files = ['src/api/a.ts', 'src/api/b.ts', 'src/db.ts', 'README.md', '@web/app.ts'];
    expect(mentionedFolders('mira @src/api/ y @src/', files)).toEqual(['src/api', 'src']);
    expect(mentionedFolders('mira @src/api/, por favor', files)).toEqual(['src/api']);
    expect(mentionedFolders('todo @./', files)).toEqual(['.']);
    expect(mentionedFolders('@@web/ también', files)).toEqual(['@web']);
    // a file mention, an unknown folder or one outside are not folders
    expect(mentionedFolders('@src/db.ts @nada/ @../', files)).toEqual([]);
    expect(foldersOf(files)).toEqual(['@web', 'src', 'src/api']);
    expect(folderSuggestions('ap', foldersOf(files))).toEqual(['src/api']);
    expect(folderSuggestions('src', foldersOf(files))).toEqual(['src', 'src/api']);
    expect(folderSuggestions('', foldersOf(files))).toEqual([]);
  });

  it('picks the files of a folder within the limit, shallow ones and the README first', () => {
    const pick = pickFolderFiles(
      [
        { path: 'src/deep/x/y.ts', size: 100 },
        { path: 'src/z.ts', size: 100 },
        { path: 'src/README.md', size: 100 },
        { path: 'src/logo.png', size: 10 },
        { path: 'src/package-lock.json', size: 10 },
        { path: 'src/app.min.js', size: 10 },
        { path: 'src/huge.ts', size: FOLDER_FILE_MAX_CHARS + 1 },
        { path: 'src/a/b.ts', size: 900 },
      ],
      1000,
    );
    // b.ts does not fit after the first two; the smaller, deeper y.ts still does
    expect(pick.take).toEqual(['src/README.md', 'src/z.ts', 'src/deep/x/y.ts']);
    const why = Object.fromEntries(pick.skipped.map((s) => [s.path, s.reason]));
    expect(why).toMatchObject({
      'src/logo.png': 'binary',
      'src/package-lock.json': 'lockfile',
      'src/app.min.js': 'lockfile',
      'src/huge.ts': 'large',
      'src/a/b.ts': 'limit',
    });
    // the number of files is limited too
    const many = Array.from({ length: 10 }, (_, i) => ({ path: `f${i}.ts`, size: 1 }));
    expect(pickFolderFiles(many, 1e6, 3).take).toHaveLength(3);
  });

  it('puts a collection together: notes first, whole parts, what did not fit listed', () => {
    const parts: ResolvedPart[] = [
      {
        item: { type: 'file', path: 'a.ts' },
        label: 'a.ts',
        text: fileBlock('a.ts', 'x'.repeat(50)),
      },
      {
        item: { type: 'link', url: 'https://x.dev' },
        label: 'https://x.dev',
        text: 'page '.repeat(40),
      },
      { item: { type: 'note', text: 'Usa centavos' }, label: 'Usa centavos', text: 'Usa centavos' },
      { item: { type: 'file', path: 'gone.ts' }, label: 'gone.ts', error: 'ENOENT' },
    ];
    const a = assembleCollection({ name: 'Pagos', description: 'Cobros con Stripe' }, parts, 260);
    expect(a.text.startsWith('# Collection "Pagos"\nCobros con Stripe')).toBe(true);
    expect(a.text.indexOf('## Note: Usa centavos')).toBeLessThan(a.text.indexOf('### a.ts'));
    expect(a.text).toContain('```ts\n' + 'x'.repeat(50) + '\n```');
    expect(a.included).toBe(2);
    expect(a.omitted.map((o) => o.label)).toEqual(['gone.ts', 'https://x.dev']);
    expect(a.omitted[0]!.reason).toBe('ENOENT');
    expect(a.omitted[1]!.reason).toMatch(/size limit/);
    expect(a.text).toContain(
      'Left out of the collection:\n- gone.ts (ENOENT)\n- https://x.dev (size limit',
    );
    expect(a.text).not.toContain('page page');
    // a file with ``` inside gets a longer fence; a long one is cut and says so
    expect(fileBlock('r.md', 'a\n```js\nx\n```\n')).toContain('````markdown\n');
    expect(fileBlock('big.txt', 'y'.repeat(30), 10)).toContain('… (cut: 20 more characters)');
  });
});

describe('collections on a real folder (main)', () => {
  let dir: string;
  let ws: Workspace;
  const sources: CollectionSources = {
    docsPage: vi.fn(async (source: string, url: string) =>
      source === 'stripe' && url === 'https://docs.stripe.com/webhooks'
        ? '# Webhooks\n\nVerifica la firma con el secreto del endpoint.'
        : null,
    ),
    docsSearch: vi.fn(async (query: string) => [
      { title: 'Idempotencia', source: 'https://docs.stripe.com/idempotency', text: `(${query})` },
    ]),
    web: vi.fn(async (url: string) => `${url}\n\nTexto de la página.`),
  };
  let col: Collections;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zs-collections-'));
    mkdirSync(join(dir, 'src', 'pagos', 'proveedores'), { recursive: true });
    writeFileSync(join(dir, 'src', 'pagos', 'cobro.ts'), 'export const cobrar = () => 1;\n');
    writeFileSync(join(dir, 'src', 'pagos', 'README.md'), '# Pagos\n');
    writeFileSync(
      join(dir, 'src', 'pagos', 'proveedores', 'stripe.ts'),
      'export const stripe = {};\n',
    );
    writeFileSync(join(dir, 'src', 'pagos', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    writeFileSync(join(dir, 'src', 'main.ts'), 'import "./pagos/cobro";\n');
    ws = new Workspace(dir);
    col = new Collections(sources);
  });
  afterEach(() => {
    ws.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  it('saves, lists, renames and deletes collections in .zinarix/collections', async () => {
    expect(await col.list(ws)).toEqual([]);
    const saved = await col.save(ws, {
      name: 'Pagos',
      description: 'Cobros',
      items: [{ type: 'file', path: 'src/pagos/cobro.ts' }],
    });
    expect(saved.slug).toBe('pagos');
    const file = join(dir, '.zinarix', 'collections', 'pagos.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, name: 'Pagos' });
    await expect(col.save(ws, { name: 'pagos', items: [] })).rejects.toThrow(/already/);
    // saving again under its own name is fine
    await col.save(ws, { name: 'Pagos', items: [] }, 'pagos');
    // renaming moves the file
    const moved = await col.save(ws, { name: 'Pagos y cobros', items: [] }, 'pagos');
    expect(moved.slug).toBe('pagos-y-cobros');
    expect(existsSync(file)).toBe(false);
    expect((await col.list(ws)).map((c) => c.slug)).toEqual(['pagos-y-cobros']);
    // a broken JSON (a bad merge) is listed with its error instead of hiding the others
    writeFileSync(join(dir, '.zinarix', 'collections', 'rota.json'), '{ "name": ');
    const list = await col.list(ws);
    expect(list.find((c) => c.slug === 'rota')!.error).toBeTruthy();
    expect(await col.remove(ws, 'pagos-y-cobros')).toBe(true);
    expect(await col.remove(ws, 'pagos-y-cobros')).toBe(false);
  });

  it('@colección:x brings files, folders, docs, notes and links, and says what failed', async () => {
    await col.save(ws, {
      name: 'Pagos',
      description: 'Cómo cobramos',
      items: [
        { type: 'file', path: 'src/main.ts' },
        { type: 'folder', path: 'src/pagos' },
        { type: 'docs', source: 'stripe', page: 'https://docs.stripe.com/webhooks' },
        { type: 'docs', source: 'stripe' },
        { type: 'note', title: 'Regla', text: 'Montos en centavos.' },
        { type: 'link', url: 'https://example.com/guia' },
        { type: 'file', path: 'src/borrado.ts' },
      ],
    });
    const text = await col.mention(ws, 'pag', '¿cómo reintento un cobro?');
    expect(text.startsWith('# Collection "Pagos"\nCómo cobramos')).toBe(true);
    expect(text).toContain('## Note: Regla\nMontos en centavos.');
    expect(text).toContain('### src/main.ts\n```ts\nimport "./pagos/cobro";\n```');
    // the folder: README first, sub-folders after, binaries left out
    expect(text).toContain(
      '## Folder: src/pagos/\n# Folder src/pagos/\n4 files, 3 included below.',
    );
    expect(text.indexOf('### src/pagos/README.md')).toBeLessThan(
      text.indexOf('### src/pagos/proveedores/stripe.ts'),
    );
    expect(text).toContain('- src/pagos/logo.png (binary)');
    expect(text).toContain('Verifica la firma con el secreto del endpoint.');
    // a docs item without a page searches with the message's question
    expect(sources.docsSearch).toHaveBeenCalledWith('¿cómo reintento un cobro?', 'stripe');
    expect(text).toContain('(¿cómo reintento un cobro?)');
    expect(text).toContain('## Link: https://example.com/guia\nhttps://example.com/guia');
    expect(text).toMatch(/Left out of the collection:\n- src\/borrado\.ts \(/);
    // notes come before code
    expect(text.indexOf('## Note: Regla')).toBeLessThan(text.indexOf('### src/main.ts'));
    await expect(col.mention(ws, 'nada')).rejects.toThrow(/no collection "nada".*pagos/);
    const size = await col.preview(ws, 'pagos');
    expect(size.included).toBe(6);
    expect(size.omitted).toHaveLength(1);
    expect(size.tokens).toBe(Math.ceil(size.chars / 4));
    expect(size.chars).toBeLessThan(COLLECTION_MAX_CHARS);
  });

  it('@carpeta/ stays within its limit and never leaves the project', async () => {
    mkdirSync(join(dir, 'big'));
    for (let i = 0; i < 30; i++)
      writeFileSync(join(dir, 'big', `f${String(i).padStart(2, '0')}.ts`), 'x'.repeat(10_000));
    const text = await col.folder(ws, 'big');
    expect(text.startsWith('# Folder big/\n30 files, 11 included below.')).toBe(true);
    expect(text.length).toBeLessThan(125_000);
    expect(text).toContain('- big/f11.ts (size limit)');
    expect(text).toContain('Left out (read them with your tools if you need them):');
    // the whole project
    expect(await col.folder(ws, '.')).toContain('### src/main.ts');
    await expect(col.folder(ws, 'nada')).rejects.toThrow(/no files/);
    await expect(col.folder(ws, '../')).rejects.toThrow();
  });

  it('a collection pointing outside the project reads nothing from there', async () => {
    const outside = join(dir, '..', `zs-secret-${process.pid}.txt`);
    writeFileSync(outside, 'SECRET');
    try {
      // written by hand (or by someone else through git): the bad item is dropped on read
      mkdirSync(join(dir, '.zinarix', 'collections'), { recursive: true });
      writeFileSync(
        join(dir, '.zinarix', 'collections', 'mala.json'),
        JSON.stringify({
          name: 'Mala',
          items: [
            { type: 'file', path: `../zs-secret-${process.pid}.txt` },
            { type: 'note', text: 'ok' },
          ],
        }),
      );
      const text = await col.mention(ws, 'mala');
      expect(text).not.toContain('SECRET');
      expect(text).toContain('ok');
    } finally {
      rmSync(outside, { force: true });
    }
  });
});
