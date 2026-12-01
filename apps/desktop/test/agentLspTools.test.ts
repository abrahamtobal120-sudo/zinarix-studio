import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import { Agent } from '../src/main/agent.js';
import { Workspace } from '../src/main/workspace.js';
import { TsServerPool } from '../src/main/lsp/tsserver.js';
import { suggestGroups } from '../src/main/toolGroups.js';
import {
  applyRenameEdits,
  findSymbol,
  lspBackend,
  type LspAccess,
} from '../src/main/lsp/agentLsp.js';

/**
 * 0A.4: go_to_definition, find_references, rename_symbol and get_diagnostics, through the
 * agent, on a small TypeScript project with the real tsserver (the one the app bundles).
 */

const tsserverPath = createRequire(import.meta.url).resolve('typescript/lib/tsserver.js');

interface Step {
  calls?: { name: string; args: Record<string, unknown> }[];
}

function fakeCore(home: string, steps: Step[], seen: ChatMessage[][]) {
  let i = 0;
  let n = 0;
  return {
    paths: { home },
    resolveModel: () => ({ provider: 'p', model: 'm' }),
    provider: (id: string) => ({
      id,
      name: 'P',
      adapter: 'openai-compatible',
      category: 'cloud',
      supports: { tools: true },
      fallbackModels: [],
    }),
    models: { find: () => undefined, list: async () => ({ models: [] }) },
    connectedProviders: async () => [{ id: 'p' }],
    providerConfig: async () => ({}),
    async *stream(req: { messages: ChatMessage[] }) {
      seen.push(structuredClone(req.messages));
      const s = steps[i++] ?? {};
      yield { type: 'start', provider: 'p', model: 'm' };
      for (const c of s.calls ?? [])
        yield { type: 'tool_call', id: `k${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      if (!s.calls) yield { type: 'text', delta: 'Listo.' };
      yield { type: 'cost', usd: 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      yield { type: 'done', stopReason: s.calls ? 'tool_use' : 'end_turn' };
    },
  } as unknown as OmniCore;
}

const USER_TS = `export interface User {
  id: number;
  name: string;
}

export function getUser(id: number): User {
  return { id, name: 'Ana' };
}
`;

const APP_TS = `import { getUser, type User } from './user';

const id = 1;
export const user: User = getUser(id);
export const shorthand = { id };
console.log(getUser(2).name);
`;

let root: string;
let ws: string;
const pool = new TsServerPool(() => ({ tsserverPath }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zx-lsp-'));
  ws = join(root, 'project');
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(
    join(ws, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        noEmit: true,
        lib: ['es2022', 'dom'],
      },
      include: ['src'],
    }),
  );
  writeFileSync(join(ws, 'src/user.ts'), USER_TS);
  writeFileSync(join(ws, 'src/app.ts'), APP_TS);
  writeFileSync(join(ws, 'src/broken.ts'), `export const n: number = 'text';\n`);
});

const roots: string[] = [];
afterEach(() => {
  roots.push(root);
});
afterAll(async () => {
  await pool.dispose();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 5 });
});

/** Runs one turn where the model makes these calls (one step each); returns what came back. */
async function run(calls: Step['calls'][], decide: 'approve' | 'deny' = 'approve') {
  const seen: ChatMessage[][] = [];
  const events: ChatEventView[] = [];
  const asked: string[] = [];
  const workspace = new Workspace(ws);
  const agent = new Agent(
    fakeCore(
      join(root, 'omni'),
      calls.map((c) => ({ calls: c })),
      seen,
    ),
    () => workspace,
  );
  agent.tsservers = pool;
  await agent.run({
    conversationId: 'c',
    userMessage: { role: 'user', content: 'go' },
    fallbackHistory: [],
    signal: new AbortController().signal,
    emit: (ev) => events.push(ev),
    ask: (id) => {
      asked.push(id);
      return Promise.resolve(decide);
    },
  });
  // The tool results of step i are in the request of step i + 1.
  const results = calls.map((_, i) => {
    const msgs = seen[i + 1] ?? [];
    return msgs
      .filter((m) => m.role === 'tool')
      .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
      .join('\n');
  });
  return { agent, events, asked, results, workspace };
}

const approvals = (events: ChatEventView[]) =>
  events.filter(
    (e): e is Extract<ChatEventView, { type: 'tool_approval' }> => e.type === 'tool_approval',
  );

describe('agent code tools on TypeScript (0A.4, real tsserver)', () => {
  it('goes to the definition of a symbol used in another file, without asking', async () => {
    const r = await run([
      [{ name: 'go_to_definition', args: { path: 'src/app.ts', symbol: 'getUser', line: 4 } }],
    ]);
    expect(r.asked).toHaveLength(0);
    expect(r.results[0]).toContain('src/user.ts:6:17');
    expect(r.results[0]).toContain('export function getUser(id: number): User {');
  }, 60_000);

  it('finds a line the model miscounted, and built-in declarations', async () => {
    const r = await run([
      [
        // getUser is on line 4, not 5: the nearby line is used.
        { name: 'go_to_definition', args: { path: 'src/app.ts', symbol: 'getUser', line: 5 } },
        { name: 'go_to_definition', args: { path: 'src/app.ts', symbol: 'console', line: 6 } },
      ],
    ]);
    expect(r.results[0]).toContain('found on line 4');
    expect(r.results[0]).toContain('src/user.ts:6:17');
    expect(r.results[0]).toMatch(/\(TypeScript built-in\) lib\.dom\.d\.ts:\d+/);
  }, 60_000);

  it('finds the real references, not text matches', async () => {
    writeFileSync(join(ws, 'src/other.ts'), `// getUser is mentioned here only in a comment\n`);
    const r = await run([
      [{ name: 'find_references', args: { path: 'src/user.ts', symbol: 'getUser', line: 6 } }],
    ]);
    const out = r.results[0]!;
    expect(out).toContain('4 references to "getUser" in 2 files');
    expect(out).toMatch(/src\/user\.ts\n {2}6:17 \[definition\]: export function getUser/);
    expect(out).toContain("1:10: import { getUser, type User } from './user';");
    expect(out).toContain('4:27: export const user: User = getUser(id);');
    expect(out).toContain('6:13: console.log(getUser(2).name);');
    expect(out).not.toContain('other.ts');
  }, 60_000);

  it('reports syntax and type errors with their code, and sees later changes on disk', async () => {
    const r = await run([
      [{ name: 'get_diagnostics', args: { paths: ['src/broken.ts', 'src/app.ts'] } }],
    ]);
    expect(r.results[0]).toContain('1 problems:');
    expect(r.results[0]).toMatch(
      /src\/broken\.ts:1:14: error: Type 'string' is not assignable to type 'number'\. \[2322\]/,
    );
    expect(r.results[0]).toContain('No problems in 1 other file(s).');

    // The same server (pool) after the file changed on disk: fixed, and a new error elsewhere.
    writeFileSync(join(ws, 'src/broken.ts'), `export const n: number = 1;\n`);
    writeFileSync(join(ws, 'src/user.ts'), USER_TS.replace("name: 'Ana'", 'name: 1'));
    const again = await run([
      [{ name: 'get_diagnostics', args: { paths: ['src/broken.ts', 'src/user.ts', 'nope.ts'] } }],
    ]);
    expect(again.results[0]).not.toContain('broken.ts:1');
    expect(again.results[0]).toMatch(/src\/user\.ts:7:\d+: error: Type 'number' is not assignable/);
    expect(again.results[0]).toContain('Not checked: nope.ts (does not exist)');
  }, 60_000);

  it('renames across files after approval, shows every file in the card and can be reverted', async () => {
    const r = await run([
      [
        {
          name: 'rename_symbol',
          args: { path: 'src/user.ts', symbol: 'getUser', line: 6, new_name: 'fetchUser' },
        },
      ],
      // A variable used as a shorthand property: { id } has to become { id: userId }.
      [
        {
          name: 'rename_symbol',
          args: { path: 'src/app.ts', symbol: 'id', line: 3, new_name: 'userId' },
        },
      ],
      // Without paths: the files changed in this conversation.
      [{ name: 'get_diagnostics', args: {} }],
    ]);
    const cards = approvals(r.events);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.preview?.action).toBe(
      'renombrar «getUser» → «fetchUser»: 4 cambios en 2 archivos',
    );
    expect(cards[0]!.preview?.after).toContain('// ── src/app.ts ──');
    expect(cards[0]!.preview?.after).toContain('export function fetchUser(');
    expect(cards[1]!.preview?.path).toBe('src/app.ts');

    const app = readFileSync(join(ws, 'src/app.ts'), 'utf8');
    expect(app).toContain("import { fetchUser, type User } from './user';");
    expect(app).toContain('const userId = 1;');
    expect(app).toContain('fetchUser(userId)');
    expect(app).toContain('export const shorthand = { id: userId };');
    expect(app).toContain('console.log(fetchUser(2).name);');
    expect(readFileSync(join(ws, 'src/user.ts'), 'utf8')).toContain('export function fetchUser(');
    // The property `id` of User and the parameter of getUser are other symbols: untouched.
    expect(readFileSync(join(ws, 'src/user.ts'), 'utf8')).toContain('return { id, name');

    expect(r.results[0]).toContain('Renamed "getUser" to "fetchUser": 4 changes in 2 files');
    expect(r.results[0]).toContain('No errors or warnings in 2 file(s).');
    expect(r.results[2]).toContain('No errors or warnings in 2 file(s).');

    const restored = await r.agent.revert('c', () => r.workspace);
    expect(restored.sort()).toEqual(['src/app.ts', 'src/user.ts']);
    expect(readFileSync(join(ws, 'src/app.ts'), 'utf8')).toBe(APP_TS);
    expect(readFileSync(join(ws, 'src/user.ts'), 'utf8')).toBe(USER_TS);
  }, 60_000);

  it('writes nothing when the rename is denied, invalid or impossible', async () => {
    const denied = await run(
      [
        [
          {
            name: 'rename_symbol',
            args: { path: 'src/user.ts', symbol: 'getUser', new_name: 'x' },
          },
        ],
      ],
      'deny',
    );
    expect(denied.results[0]).toContain('The user denied this action');
    const bad = await run([
      [
        { name: 'rename_symbol', args: { path: 'src/user.ts', symbol: 'getUser', new_name: '9a' } },
        {
          name: 'rename_symbol',
          args: { path: 'src/app.ts', symbol: 'console', new_name: 'log2' },
        },
        { name: 'go_to_definition', args: { path: 'src/app.ts', symbol: 'missing' } },
      ],
    ]);
    expect(bad.results[0]).toContain('"9a" is not a valid identifier.');
    expect(bad.results[0]).toMatch(/cannot rename|standard library/i);
    expect(bad.results[0]).toContain('"missing" does not appear in the file.');
    expect(readFileSync(join(ws, 'src/user.ts'), 'utf8')).toBe(USER_TS);
    expect(readFileSync(join(ws, 'src/app.ts'), 'utf8')).toBe(APP_TS);
  }, 60_000);
});

describe('code tool helpers', () => {
  it('loads the code group by itself in TS/JS folders and when the message asks for it', () => {
    expect(suggestGroups('arregla el bug', ws)).toContain('code');
    const py = join(root, 'py');
    mkdirSync(py);
    writeFileSync(join(py, 'main.py'), 'print(1)\n');
    expect(suggestGroups('arregla el bug', py)).not.toContain('code');
    expect(suggestGroups('renombra la función load a fetch', py)).toContain('code');
    expect(suggestGroups('¿dónde se define Config?', py)).toContain('code');
  });

  it('finds the symbol on the line, near it, or its first appearance', () => {
    const text = 'const a = 1;\nfoo(a);\n\nbar.foo(a, foo);\n';
    expect(findSymbol(text, 'foo', 4)).toEqual({ at: { line: 4, col: 5 } });
    expect(findSymbol(text, 'foo', 4, 12)).toEqual({ at: { line: 4, col: 12 } });
    expect(findSymbol(text, 'bar.foo()', 4)).toEqual({ at: { line: 4, col: 5 } });
    expect(findSymbol(text, 'a', 3)).toEqual({ at: { line: 2, col: 5 }, note: 'found on line 2' });
    expect(findSymbol(text, 'fo')).toBe('"fo" does not appear in the file.');
    expect(findSymbol('const $x = ñame;', 'ñame')).toMatchObject({ at: { line: 1, col: 12 } });
  });

  it('applies edits from the end so earlier positions stay right', () => {
    const text = 'let id = 1;\nf({ id });\n';
    const out = applyRenameEdits(text, [
      { start: { line: 1, col: 5 }, end: { line: 1, col: 7 }, newText: 'userId' },
      { start: { line: 2, col: 5 }, end: { line: 2, col: 7 }, newText: 'id: userId' },
    ]);
    expect(out).toBe('let userId = 1;\nf({ id: userId });\n');
  });

  it('reads 0-based LSP answers (other languages) as 1-based places', async () => {
    writeFileSync(join(ws, 'main.py'), 'def hi():\n    pass\n\nhi()\n');
    const uri = pathToFileURL(join(ws, 'main.py')).href;
    const asked: { method: string; params: unknown }[] = [];
    const lsp: LspAccess = {
      query: async (path, _text, method, params) => {
        asked.push({ method, params: params('file:///x') });
        expect(path).toBe('main.py');
        if (method === 'textDocument/definition')
          return [
            {
              targetUri: uri,
              targetSelectionRange: {
                start: { line: 0, character: 4 },
                end: { line: 0, character: 6 },
              },
            },
          ];
        return {
          documentChanges: [
            {
              textDocument: { uri, version: 1 },
              edits: [
                {
                  range: { start: { line: 0, character: 4 }, end: { line: 0, character: 6 } },
                  newText: 'hello',
                },
                {
                  range: { start: { line: 3, character: 0 }, end: { line: 3, character: 2 } },
                  newText: 'hello',
                },
              ],
            },
          ],
        };
      },
      diagnosticsFor: async () => [],
    };
    const b = lspBackend(ws, lsp);
    const defs = await b.definition(join(ws, 'main.py'), { line: 4, col: 1 });
    expect(asked[0]!.params).toEqual({
      textDocument: { uri: 'file:///x' },
      position: { line: 3, character: 0 },
    });
    expect(defs[0]).toMatchObject({ start: { line: 1, col: 5 } });
    const r = await b.rename(join(ws, 'main.py'), { line: 4, col: 1 }, 'hello');
    expect(
      r.ok && applyRenameEdits(readFileSync(join(ws, 'main.py'), 'utf8'), r.files[0]!.edits),
    ).toBe('def hello():\n    pass\n\nhello()\n');
  });
});
