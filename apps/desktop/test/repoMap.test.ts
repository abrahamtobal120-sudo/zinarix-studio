import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RepoMap,
  estimateTokens,
  extractImports,
  extractSymbols,
  formatRepoMap,
  rankFiles,
} from '../src/main/knowledge/repoMap.js';
import { Workspace } from '../src/main/workspace.js';

const names = (path: string, src: string) => extractSymbols(path, src).map((s) => s.name);

describe('extractSymbols', () => {
  it('TypeScript: exports, classes, functions, types and arrow functions', () => {
    const src = `import { x } from './x.js';
export class Agent {}
export default class Main {}
export async function run(a: string) {}
export interface Opts { a: number }
export type Id = string;
export enum Color { Red }
export const handler = async (req: Request) => {};
export const LIMIT = 10;
function helper() {}
/* export class InComment {} */
`;
    const syms = extractSymbols('src/a.ts', src);
    expect(syms.map((s) => s.name)).toEqual([
      'Agent',
      'Main',
      'run',
      'Opts',
      'Id',
      'Color',
      'handler',
      'LIMIT',
      'helper',
    ]);
    expect(syms.find((s) => s.name === 'handler')?.kind).toBe('function');
    expect(syms.find((s) => s.name === 'LIMIT')?.kind).toBe('const');
    expect(syms.find((s) => s.name === 'Agent')?.kind).toBe('class');
  });

  it('Python: top-level classes and functions, private names left out', () => {
    const src = `"""
def in_docstring(): pass
"""
class User:
    def method(self): pass

async def fetch_user(id): pass
def _private(): pass
`;
    expect(names('app/models.py', src)).toEqual(['User', 'fetch_user']);
  });

  it('Go, Rust, Java, C#, Ruby, PHP and GDScript', () => {
    expect(
      names('main.go', 'type Server struct {}\nfunc (s *Server) Start() error {}\nfunc main() {}'),
    ).toEqual(['Server', 'Start']);
    expect(
      names('lib.rs', 'pub struct Cache {}\npub trait Store {}\npub async fn load() {}\nfn x() {}'),
    ).toEqual(['Cache', 'Store', 'load', 'x']);
    expect(
      names(
        'User.java',
        'public class User {\n    public String getName() {\n        return name;\n    }\n}',
      ),
    ).toEqual(['User', 'getName']);
    expect(
      names('Svc.cs', 'public sealed class Svc {\n    public async Task Run() {\n    }\n}'),
    ).toEqual(['Svc', 'Run']);
    expect(
      names('a.rb', 'module Billing\n  class Invoice\n    def total; end\n  end\nend'),
    ).toEqual(['Billing', 'Invoice', 'total']);
    expect(names('a.php', '<?php\nfinal class Cart {\n  public function add($x) {}\n}')).toEqual([
      'Cart',
      'add',
    ]);
    expect(names('player.gd', 'class_name Player\nsignal died\nfunc jump():\n\tpass')).toEqual([
      'Player',
      'died',
      'jump',
    ]);
  });

  it('ignores files that are not code and .d.ts files', () => {
    expect(extractSymbols('README.md', 'export class X {}')).toEqual([]);
    expect(extractSymbols('types.d.ts', 'export class X {}')).toEqual([]);
  });
});

describe('extractImports', () => {
  it('reads JS, Python and C imports', () => {
    expect(
      extractImports(
        'a.ts',
        `import { a } from './util.js';\nimport './side';\nexport * from "./more";\nconst b = require('lodash');`,
      ).sort(),
    ).toEqual(['./more', './side', './util.js', 'lodash']);
    expect(extractImports('a.py', 'from app.models import User\nimport os')).toEqual([
      'app.models',
      'os',
    ]);
    expect(extractImports('a.c', '#include "util.h"\n#include <stdio.h>')).toEqual([
      'util.h',
      'stdio.h',
    ]);
  });
});

describe('rankFiles and formatRepoMap', () => {
  const files = [
    {
      path: 'src/leaf.ts',
      symbols: [{ name: 'leaf', kind: 'function' as const }],
      imports: ['./util.js'],
    },
    { path: 'src/util.ts', symbols: [{ name: 'util', kind: 'function' as const }], imports: [] },
    {
      path: 'src/other.ts',
      symbols: [{ name: 'other', kind: 'function' as const }],
      imports: ['./util.js'],
    },
    {
      path: 'test/util.test.ts',
      symbols: [{ name: 't', kind: 'function' as const }],
      imports: ['../src/util.js'],
    },
    { path: 'src/empty.ts', symbols: [], imports: [] },
  ];

  it('puts the most imported file first and tests last, and drops files without symbols', () => {
    const ranked = rankFiles(files).map((f) => f.path);
    expect(ranked[0]).toBe('src/util.ts');
    expect(ranked[ranked.length - 1]).toBe('test/util.test.ts');
    expect(ranked).not.toContain('src/empty.ts');
  });

  it('keeps within the token budget and says how many files were left out', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      path: `src/module${i}.ts`,
      symbols: [{ name: `functionNumber${i}`, kind: 'function' as const }],
      imports: [],
    }));
    const text = formatRepoMap(rankFiles(many), 200);
    expect(estimateTokens(text)).toBeLessThan(230);
    expect(text).toMatch(/\(\+\d+ more files with symbols not shown\)$/);
  });

  it('shows functions with () and classes with "class"', () => {
    const text = formatRepoMap([
      {
        path: 'a.ts',
        symbols: [
          { name: 'A', kind: 'class' },
          { name: 'go', kind: 'function' },
          { name: 'T', kind: 'type' },
        ],
        imports: [],
      },
    ]);
    expect(text).toBe('a.ts: class A, go(), T');
  });

  it('counts an import for the file it really points to, not every file with that name', () => {
    const fn = (name: string) => [{ name, kind: 'function' as const }];
    const ranked = rankFiles([
      { path: 'web/store.ts', symbols: fn('webStore'), imports: [] },
      { path: 'app/store.ts', symbols: fn('appStore'), imports: [] },
      { path: 'app/a.ts', symbols: fn('a'), imports: ['./store.js'] },
      { path: 'app/b.ts', symbols: fn('b'), imports: ['./store'] },
      { path: 'pkg/models.py', symbols: fn('User'), imports: [] },
      { path: 'pkg/views.py', symbols: fn('view'), imports: ['.models'] },
      { path: 'other/api.py', symbols: fn('api'), imports: ['pkg.models'] },
    ]).map((f) => f.path);
    expect(ranked.slice(0, 2).sort()).toEqual(['app/store.ts', 'pkg/models.py']);
    expect(ranked.indexOf('web/store.ts')).toBeGreaterThan(ranked.indexOf('app/store.ts'));
  });
});

describe('RepoMap on a sample project', () => {
  let dir: string;
  const write = (rel: string, text: string) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zs-repomap-'));
    write('src/db.ts', 'export class Database {}\nexport function connect() {}\n');
    write('src/users.ts', "import { Database } from './db.js';\nexport function listUsers() {}\n");
    write('src/orders.ts', "import { connect } from './db.js';\nexport function listOrders() {}\n");
    write('src/main.ts', "import { listUsers } from './users.js';\nfunction start() {}\n");
    write('scripts/seed.py', 'def seed():\n    pass\n');
    write('node_modules/pkg/index.js', 'export function hidden() {}\n');
    write('generated/out.ts', 'export function generatedThing() {}\n');
    write('.gitignore', 'generated/\n');
    write('README.md', '# Sample\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the symbols, ranks the shared module first and honours .gitignore', async () => {
    const ws = new Workspace(dir);
    const map = new RepoMap();
    const text = await map.text(ws);
    const lines = text.split('\n');
    expect(lines[0]).toBe('src/db.ts: class Database, connect()');
    expect(text).toContain('src/users.ts: listUsers()');
    expect(text).toContain('src/main.ts: start()');
    expect(text).toContain('scripts/seed.py: seed()');
    expect(text).not.toContain('hidden');
    expect(text).not.toContain('generatedThing');
    expect(text).not.toContain('README');
  });

  it('re-reads only changed files and the prompt block wraps the map', async () => {
    const ws = new Workspace(dir);
    const map = new RepoMap({ refreshMs: 0 });
    await map.text(ws);
    write('src/users.ts', "import { Database } from './db.js';\nexport function removeUser() {}\n");
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dir, 'src/users.ts'), later, later);
    const block = await map.promptBlock(ws);
    expect(block).toContain('<repo-map>');
    expect(block).toContain('src/users.ts: removeUser()');
    expect(block).not.toContain('listUsers');
    expect(block.trim().endsWith('</repo-map>')).toBe(true);
  });

  it('gives an empty block for a folder without code', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'zs-repomap-empty-'));
    try {
      writeFileSync(join(empty, 'notes.txt'), 'hola');
      expect(await new RepoMap().promptBlock(new Workspace(empty))).toBe('');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
