// Fase 2.1c: "@mapa" / "@wiki:modulo" in the chat and the project graph (pure parts), plus the
// mentions resolved in main on a real folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  matchModule,
  mentionModules,
  moduleMentionArg,
  moduleSuggestions,
  parseMentions,
  stripMentions,
} from '../src/shared/mentions.js';
import {
  assignLayers,
  edgePath,
  fileGraph,
  layoutGraph,
  moduleGraph,
  neighborhood,
  shortLabel,
  wikiDescription,
  type GraphNode,
} from '../src/shared/projectGraph.js';
import type { MapModule, ProjectMap } from '../src/shared/projectMap.js';
import { wikiPageNames } from '../src/shared/wiki.js';
import {
  MAP_MENTION_TOKENS,
  ProjectMapper,
  formatMapModule,
  mapMention,
} from '../src/main/knowledge/projectMap.js';
import type { Summarizer } from '../src/main/knowledge/projectMap.js';
import { estimateTokens, RepoMap } from '../src/main/knowledge/repoMap.js';
import { ProjectWiki, WIKI_MENTION_CHARS } from '../src/main/knowledge/wiki.js';
import { Workspace } from '../src/main/workspace.js';

const IDS = [
  '.',
  'apps/desktop/src/main',
  'apps/desktop/src/renderer',
  'apps/cli/src',
  'packages/core/src',
  'test',
];

describe('@mapa and @wiki mentions', () => {
  it('parses @mapa, @mapa:modulo, @wiki and @wiki:modulo, and strips them', () => {
    expect(parseMentions('explica @mapa por favor')).toEqual([{ kind: 'mapa' }]);
    expect(parseMentions('lee @wiki:apps/desktop/src/main.')).toEqual([
      { kind: 'wiki', arg: 'apps/desktop/src/main' },
    ]);
    expect(parseMentions('@wiki y @mapa:core, @wiki:_root')).toEqual([
      { kind: 'wiki' },
      { kind: 'mapa', arg: 'core' },
      { kind: 'wiki', arg: '_root' },
    ]);
    // a bad argument leaves the mention as plain text
    expect(parseMentions('@wiki:a<b> @wiki:')).toEqual([]);
    // inside a word or an e-mail it is not a mention
    expect(parseMentions('yo@wiki.com x@mapa')).toEqual([]);
    expect(stripMentions('@mapa ¿dónde se guardan los pedidos? @wiki:src/db')).toBe(
      '¿dónde se guardan los pedidos?',
    );
  });

  it('matchModule finds the module by folder, wiki page, end of folder or part of it', () => {
    expect(matchModule('apps/desktop/src/main', IDS)).toEqual({ id: 'apps/desktop/src/main' });
    expect(matchModule('Apps/Desktop/src/main/', IDS)).toEqual({ id: 'apps/desktop/src/main' });
    expect(matchModule('./apps\\cli\\src', IDS)).toEqual({ id: 'apps/cli/src' });
    // its wiki page, with or without .md
    expect(matchModule('apps-desktop-src-renderer', IDS)).toEqual({
      id: 'apps/desktop/src/renderer',
    });
    expect(matchModule('packages-core-src.md', IDS)).toEqual({ id: 'packages/core/src' });
    // the root
    for (const q of ['_root', '.', 'root', 'raíz'])
      expect(matchModule(q, IDS)).toEqual({ id: '.' });
    expect(matchModule('_root', ['src'])).toEqual({ candidates: [] });
    // the end of the folder, when only one ends like that
    expect(matchModule('main', IDS)).toEqual({ id: 'apps/desktop/src/main' });
    expect(matchModule('core/src', IDS)).toEqual({ id: 'packages/core/src' });
    // several end like that: the closest ones, shortest first
    expect(matchModule('src', IDS)).toEqual({
      candidates: ['apps/cli/src', 'packages/core/src'],
    });
    // contained, unique
    expect(matchModule('rend', IDS)).toEqual({ id: 'apps/desktop/src/renderer' });
    expect(matchModule('desktop', IDS)).toEqual({
      candidates: ['apps/desktop/src/main', 'apps/desktop/src/renderer'],
    });
    expect(matchModule('nada', IDS)).toEqual({ candidates: [] });
    expect(moduleMentionArg('.')).toBe('_root');
    expect(moduleMentionArg('src/db')).toBe('src/db');
    // every page name of the wiki leads back to its module
    for (const [id, page] of wikiPageNames(IDS)) expect(matchModule(page, IDS)).toEqual({ id });
  });

  it('lists the modules for the "@wiki:" menu, best matches first', () => {
    const mods = mentionModules({
      modules: [
        mod('apps/desktop/src/main', { summary: 'El proceso principal. Abre ventanas.' }),
        mod('.', { files: ['a.ts'] }),
        mod('packages/core/src'),
        mod('test', { kind: 'test' }),
      ],
    });
    expect(mods[0]).toEqual({
      id: 'apps/desktop/src/main',
      arg: 'apps/desktop/src/main',
      kind: 'code',
      files: 2,
      summary: 'El proceso principal.',
    });
    expect(mods[1]!.arg).toBe('_root');
    expect(moduleSuggestions('', mods, 2).map((m) => m.arg)).toEqual([
      'apps/desktop/src/main',
      '_root',
    ]);
    expect(moduleSuggestions('core', mods).map((m) => m.arg)).toEqual(['packages/core/src']);
    // starts with > a part starts with > contains
    expect(moduleSuggestions('t', mods).map((m) => m.arg)).toEqual([
      'test',
      'apps/desktop/src/main',
      '_root',
    ]);
    expect(moduleSuggestions('zzz', mods)).toEqual([]);
  });
});

function mod(id: string, over: Partial<MapModule> = {}): MapModule {
  return {
    id,
    kind: 'code',
    files: [`${id === '.' ? '' : `${id}/`}a.ts`, `${id === '.' ? '' : `${id}/`}b.ts`],
    langs: ['ts'],
    symbols: 3,
    top: [],
    uses: [],
    usedBy: [],
    packages: [],
    entries: [],
    fingerprint: 'x',
    ...over,
  };
}

/** A small map: app → (api, ui), api → db, ui → api, db → api (a cycle), tests → api. */
function sampleMap(): ProjectMap {
  const modules = [
    mod('src/app', { files: ['src/app/main.ts'], entries: ['src/app/main.ts'] }),
    mod('src/api', {
      files: ['src/api/a.ts', 'src/api/b.ts', 'src/api/c.ts'],
      uses: [{ id: 'src/db', count: 1 }],
      usedBy: [
        { id: 'src/app', count: 1 },
        { id: 'src/ui', count: 1 },
        { id: 'src/db', count: 1 },
        { id: 'test', count: 1 },
      ],
    }),
    mod('src/ui', { files: ['src/ui/view.ts'] }),
    mod('src/db', { files: ['src/db/client.ts'] }),
    mod('test', { kind: 'test', files: ['test/api.test.ts'] }),
  ];
  const edges: [string, string][] = [
    ['src/app/main.ts', 'src/api/a.ts'],
    ['src/app/main.ts', 'src/ui/view.ts'],
    ['src/ui/view.ts', 'src/api/b.ts'],
    ['src/api/a.ts', 'src/api/b.ts'],
    ['src/api/b.ts', 'src/api/c.ts'],
    ['src/api/c.ts', 'src/db/client.ts'],
    ['src/db/client.ts', 'src/api/a.ts'],
    ['test/api.test.ts', 'src/api/a.ts'],
  ];
  const owner = (f: string) => modules.find((m) => m.files.includes(f))!.id;
  const agg = new Map<string, { from: string; to: string; count: number }>();
  for (const [a, b] of edges) {
    const from = owner(a);
    const to = owner(b);
    if (from === to) continue;
    const k = `${from}>${to}`;
    const e = agg.get(k) ?? { from, to, count: 0 };
    e.count++;
    agg.set(k, e);
  }
  return {
    root: 'C:/shop',
    generatedAt: 0,
    files: 7,
    modules,
    edges,
    moduleEdges: [...agg.values()],
    entries: [{ path: 'src/app/main.ts', module: 'src/app', why: 'package.json main' }],
    flows: [
      { entry: 'src/app/main.ts', modules: ['src/app', 'src/api', 'src/ui', 'src/db'], reach: 6 },
    ],
    summaries: { made: 0, cached: 0, failed: 0, skipped: 0, model: '', cost: 0 },
  };
}

describe('project graph (pure)', () => {
  it('moduleGraph leaves tests out unless asked, and keeps the arrows between drawn modules', () => {
    const map = sampleMap();
    const g = moduleGraph(map);
    expect(g.nodes.map((n) => n.id)).toEqual(['src/app', 'src/api', 'src/ui', 'src/db']);
    expect(g.nodes[0]).toMatchObject({ label: 'src/app', entry: true, size: 1 });
    expect(g.edges.some((e) => e.from === 'test')).toBe(false);
    expect(g.hidden).toBe(0);
    const withTests = moduleGraph(map, { tests: true });
    expect(withTests.nodes.map((n) => n.id)).toContain('test');
    expect(withTests.edges).toContainEqual({ from: 'test', to: 'src/api', count: 1 });
    // the limit keeps the first (most important) ones and counts the rest
    const small = moduleGraph(map, { max: 2 });
    expect(small.nodes.map((n) => n.id)).toEqual(['src/app', 'src/api']);
    expect(small.hidden).toBe(2);
    expect(small.edges).toEqual([{ from: 'src/app', to: 'src/api', count: 1 }]);
    expect(shortLabel('apps/desktop/src/main')).toBe('…/src/main');
    expect(
      moduleGraph({ ...map, modules: [mod('.')] }, { rootLabel: '(raíz)' }).nodes[0]!.label,
    ).toBe('(raíz)');
  });

  it('fileGraph draws the files of one module and the modules around it', () => {
    const g = fileGraph(sampleMap(), 'src/api');
    const ids = g.nodes.map((n) => n.id);
    expect(ids.slice(0, 3)).toEqual(['src/api/a.ts', 'src/api/b.ts', 'src/api/c.ts']);
    expect(g.nodes[0]).toMatchObject({ kind: 'file', label: 'a.ts' });
    // importers on one side, imported on the other; db both imports and is imported
    const nb = Object.fromEntries(
      g.nodes.filter((n) => n.kind === 'neighbor').map((n) => [n.id, n.importer]),
    );
    expect(nb).toEqual({
      'mod:src/app': true,
      'mod:src/ui': true,
      'mod:src/db': true,
      'mod:test': true,
    });
    expect(g.edges).toContainEqual({ from: 'src/api/a.ts', to: 'src/api/b.ts', count: 1 });
    expect(g.edges).toContainEqual({ from: 'src/api/c.ts', to: 'mod:src/db', count: 1 });
    expect(g.edges).toContainEqual({ from: 'mod:src/app', to: 'src/api/a.ts', count: 1 });
    // a module that is only imported goes on the right
    const ui = fileGraph(sampleMap(), 'src/ui');
    expect(ui.nodes.find((n) => n.id === 'mod:src/api')).toMatchObject({ importer: false });
    expect(fileGraph(sampleMap(), 'nope')).toEqual({ nodes: [], edges: [], hidden: 0 });
    // the file limit
    expect(fileGraph(sampleMap(), 'src/api', { max: 1 }).hidden).toBe(2);
  });

  it('assignLayers puts importers left of what they import, even with cycles', () => {
    const map = sampleMap();
    const g = moduleGraph(map);
    const layers = Object.fromEntries(
      g.nodes.map((n, i) => [n.id, assignLayers(g.nodes, g.edges)[i]]),
    );
    expect(layers['src/app']).toBe(0);
    expect(layers['src/ui']).toBe(1);
    // api is imported by ui (layer 1): it goes right of it
    expect(layers['src/api']).toBe(2);
    // api → db → api is a loop: one arrow is dropped, db ends right of api
    expect(layers['src/db']).toBe(3);
    // neighbours: importers in column 0, imported in the last one
    const fg = fileGraph(map, 'src/ui');
    const fl = assignLayers(fg.nodes, fg.edges);
    const at = (id: string) => fl[fg.nodes.findIndex((n) => n.id === id)];
    expect(at('mod:src/app')).toBe(0);
    expect(at('src/ui/view.ts')).toBe(1);
    expect(at('mod:src/api')).toBe(2);
    // a pure cycle still gets layers
    const ring: GraphNode[] = ['a', 'b', 'c'].map((id) => ({
      id,
      label: id,
      kind: 'code',
      size: 1,
      entry: false,
    }));
    const rl = assignLayers(ring, [
      { from: 'a', to: 'b', count: 1 },
      { from: 'b', to: 'c', count: 1 },
      { from: 'c', to: 'a', count: 1 },
    ]);
    expect(rl).toEqual([0, 1, 2]);
  });

  it('layoutGraph places every node once, columns left to right, and crosses less', () => {
    const g = moduleGraph(sampleMap());
    const l = layoutGraph(g, { colWidth: 200, rowHeight: 50, pad: 10 });
    expect(l.nodes).toHaveLength(4);
    const by = Object.fromEntries(l.nodes.map((n) => [n.id, n]));
    expect(by['src/app']!.x).toBeLessThan(by['src/ui']!.x);
    expect(by['src/ui']!.x).toBeLessThan(by['src/api']!.x);
    expect(l.width).toBe(10 * 2 + 3 * 200);
    // no two nodes at the same place
    expect(new Set(l.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(4);
    // a column with two nodes is ordered after their parents: b1 under a1, b2 under a2
    const nodes: GraphNode[] = ['a1', 'a2', 'b2', 'b1'].map((id) => ({
      id,
      label: id,
      kind: 'code',
      size: 1,
      entry: false,
    }));
    const lay = layoutGraph(
      {
        nodes,
        edges: [
          { from: 'a1', to: 'b1', count: 1 },
          { from: 'a2', to: 'b2', count: 1 },
        ],
      },
      { pad: 0 },
    );
    const y = Object.fromEntries(lay.nodes.map((n) => [n.id, n.y]));
    expect(y.b1).toBeLessThan(y.b2!);
    expect(layoutGraph({ nodes: [], edges: [] }).nodes).toEqual([]);
    // deterministic
    expect(layoutGraph(g)).toEqual(layoutGraph(g));
  });

  it('neighborhood and edgePath', () => {
    const g = moduleGraph(sampleMap());
    expect([...neighborhood(g.edges, 'src/db')].sort()).toEqual(['src/api', 'src/db']);
    expect(edgePath({ x: 0, y: 0 }, { x: 200, y: 100 }, 50)).toBe('M50,0 C100,0 100,100 150,100');
    expect(edgePath({ x: 0, y: 0 }, { x: 0, y: 60 }, 50)).toMatch(/^M50,0 C90,0 90,60 50,60$/);
  });

  it('wikiDescription takes the AI part of a wiki page for the side panel', () => {
    const page = (ai: string) =>
      `<!-- zinarix-wiki: {"module":"src/db"} -->\r\n# src/db\r\n\r\n<!-- zinarix-wiki:ai -->\r\n${ai}\r\n<!-- zinarix-wiki:/ai -->\r\n\r\n## Archivos\r\n- \`a.ts\`\r\n`;
    expect(
      wikiDescription(
        page('### Qué hace\nGuarda **pedidos** en `pg`.\n\nSe conecta con\nsrc/api.'),
      ),
    ).toBe('Guarda pedidos en pg. Se conecta con src/api.');
    expect(wikiDescription(page('_Descripción pendiente: todavía no hay una._'))).toBe('');
    expect(wikiDescription(page('_Test module: the AI does not describe tests._'))).toBe('');
    expect(wikiDescription('# sin marcas')).toBe('');
    const long = wikiDescription(
      page(Array.from({ length: 20 }, (_, i) => `Párrafo ${i} ${'x'.repeat(80)}.`).join('\n\n')),
    );
    expect(long.length).toBeLessThanOrEqual(700);
    expect(long.startsWith('Párrafo 0')).toBe(true);
  });

  it('formatMapModule tells one module in detail', () => {
    const map = sampleMap();
    const text = formatMapModule(map, map.modules[1]!);
    expect(text).toContain('Module src/api of shop');
    expect(text).toContain('- src/api/c.ts');
    expect(text).toContain('Uses (imports): src/db (1)');
    expect(text).toContain('Used by: src/app (1), src/ui (1), src/db (1), test (1)');
    expect(text).toContain(
      'Flows through it:\n- src/app/main.ts: src/app → src/api → src/ui → src/db',
    );
  });
});

describe('@mapa and @wiki resolved in main, on a real folder', () => {
  let dir: string;
  const write = (rel: string, text: string) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zs-graph-'));
    write('package.json', JSON.stringify({ name: 'shop', main: 'dist/main.js' }));
    write('src/main.ts', "import { startServer } from './server/http.js';\nstartServer();\n");
    write(
      'src/server/http.ts',
      "import express from 'express';\nimport { listOrders } from '../orders/orders.js';\nexport function startServer() {}\n",
    );
    write(
      'src/orders/orders.ts',
      "import { db } from '../db/client.js';\nexport function listOrders() {\n  return 1;\n}\n",
    );
    write('src/db/client.ts', "import pg from 'pg';\nexport const db = {};\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const make = () => {
    const repoMap = new RepoMap();
    const mapper = new ProjectMapper({ repoMap });
    return { mapper, wiki: new ProjectWiki(mapper, repoMap) };
  };

  it('@mapa brings the whole map, and @mapa:modulo one module', async () => {
    const { mapper } = make();
    const ws = new Workspace(dir);
    const all = await mapMention(mapper, ws, null);
    expect(all).toContain('Project map of');
    expect(all).toContain('Entry points:\n- src/main.ts');
    expect(all).toContain('## src/orders');
    expect(estimateTokens(all)).toBeLessThanOrEqual(MAP_MENTION_TOKENS);
    const one = await mapMention(mapper, ws, 'orders');
    expect(one).toContain('Module src/orders');
    expect(one).toContain('- src/orders/orders.ts');
    expect(one).toContain('Uses (imports): src/db (1)');
    await expect(mapMention(mapper, ws, 'pagos')).rejects.toThrow(/No hay un módulo «pagos»/);
    await expect(mapMention(mapper, ws, 'pagos', 'en')).rejects.toThrow(/no module "pagos"/);
  });

  it('@wiki needs a wiki; @wiki:modulo works without one (code part) and with one (its page)', async () => {
    const { wiki } = make();
    const ws = new Workspace(dir);
    await expect(wiki.mention(ws, null)).rejects.toThrow(/aún no tiene wiki/);
    // no wiki yet: the code part of the page, written now without a model
    const before = await wiki.mention(ws, 'src/orders');
    expect(before).toContain('# src/orders');
    expect(before).toContain('`src/orders/orders.ts` — `listOrders()`');
    expect(before).not.toContain('<!--');
    // part of the folder, unique
    await expect(wiki.mention(ws, 'src/o')).resolves.toContain('# src/orders');
    await expect(wiki.mention(ws, 'x')).rejects.toThrow(/No hay un módulo «x»/);

    // with a wiki: the page as written, AI text included; bare @wiki is the index
    const summarize: Summarizer = async (req) => ({
      text: `El módulo ${/^Module: (\S+)/m.exec(req.user)?.[1]} hace su parte.`,
      model: 'ollama/llama3.2:3b',
    });
    await wiki.update(ws, {
      summarize,
      model: 'ollama/llama3.2:3b',
      concurrency: 1,
      today: '2026-11-30',
    });
    const page = await wiki.mention(ws, 'src-orders');
    expect(page).toContain('El módulo src/orders hace su parte.');
    expect(page).not.toContain('zinarix-wiki');
    const index = await wiki.mention(ws, null);
    expect(index).toContain('src-orders.md');
    expect(index.length).toBeLessThanOrEqual(WIKI_MENTION_CHARS + 2);
  });
});
