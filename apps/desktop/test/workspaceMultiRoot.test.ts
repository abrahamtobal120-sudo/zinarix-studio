import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import { Agent, workspaceFoldersNote } from '../src/main/agent.js';
import {
  codeWorkspaceText,
  isCodeWorkspaceFile,
  parseCodeWorkspace,
  Workspace,
} from '../src/main/workspace.js';
import { workspaceDiskPath } from '../src/renderer/diskPath.js';

/**
 * 0B.5 multi-root: one window with several folders. The first keeps plain paths, the others
 * are "@name/…"; the explorer (readDir), search, file list and the agent see all of them.
 */

let tmp: string;
let web: string;
let api: string;

beforeEach(() => {
  // The long real path: a runner's TEMP can be a short 8.3 name (RUNNER~1) on Windows.
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'zx-multiroot-')));
  web = join(tmp, 'web');
  api = join(tmp, 'api');
  mkdirSync(join(web, 'src'), { recursive: true });
  mkdirSync(join(api, 'src'), { recursive: true });
  writeFileSync(join(web, 'src', 'app.ts'), 'export const where = "web"; // NEEDLE-WEB\n');
  writeFileSync(join(api, 'src', 'server.ts'), 'export const where = "api"; // NEEDLE-API\n');
  writeFileSync(join(api, 'README.md'), '# api\n');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('Workspace with several folders', () => {
  it('lists every folder, the first one first', () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    expect(ws.folders()).toEqual([
      { name: 'web', path: web, prefix: '' },
      { name: 'api', path: api, prefix: '@api' },
    ]);
  });

  it('resolves "@name/…" into the added folder and back', () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    expect(ws.resolve('@api/src/server.ts')).toBe(join(api, 'src', 'server.ts'));
    expect(ws.resolve('@api')).toBe(api);
    expect(ws.resolve('src/app.ts')).toBe(join(web, 'src', 'app.ts'));
    expect(ws.toRel(join(api, 'src', 'server.ts'))).toBe('@api/src/server.ts');
    expect(ws.toRel(api)).toBe('@api');
    expect(ws.toRel(join(web, 'src', 'app.ts'))).toBe('src/app.ts');
    expect(ws.isExtraPath('@api/x')).toBe(true);
    expect(ws.isExtraPath('src/x')).toBe(false);
    expect(ws.rootOf('@api/src')).toBe(api);
  });

  it('keeps an added folder closed off like the first one', () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    expect(() => ws.resolve('@api/../web/src/app.ts')).toThrow(/escapes/);
    expect(() => ws.resolve('@api/../../etc/passwd')).toThrow(/escapes/);
    expect(() => ws.resolve('../api/src/server.ts')).toThrow(/escapes/);
    // An "@name" that is not an added folder is an ordinary folder of the first one.
    expect(ws.resolve('@types/x.d.ts')).toBe(join(web, '@types', 'x.d.ts'));
  });

  it('the explorer reads each folder', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    expect((await ws.readDir('')).map((e) => e.path)).toEqual(['src']);
    expect((await ws.readDir('@api')).map((e) => e.path)).toEqual(['@api/src', '@api/README.md']);
    expect((await ws.readDir('@api/src')).map((e) => e.path)).toEqual(['@api/src/server.ts']);
  });

  it('reads and writes files of an added folder', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    expect((await ws.readFile('@api/src/server.ts')).content).toContain('NEEDLE-API');
    await ws.writeFile('@api/src/new.ts', 'x');
    expect(readFileSync(join(api, 'src', 'new.ts'), 'utf8')).toBe('x');
    await ws.createDir('@api/lib');
    expect(existsSync(join(api, 'lib'))).toBe(true);
  });

  it('the file list and the search cover every folder', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const files = await ws.listFiles();
    expect(files).toContain('src/app.ts');
    expect(files).toContain('@api/src/server.ts');
    expect(files).toContain('@api/README.md');
    const hits = await ws.search('NEEDLE-', false, true);
    expect(hits.map((h) => h.path).sort()).toEqual(['@api/src/server.ts', 'src/app.ts']);
  });

  it('adds and removes folders, with unique names and no overlaps', () => {
    const ws = new Workspace(web);
    const other = join(tmp, 'other', 'api');
    mkdirSync(other, { recursive: true });
    expect(ws.addFolder(api).prefix).toBe('@api');
    // Same name: a number is added.
    expect(ws.addFolder(other).prefix).toBe('@api-2');
    expect(() => ws.addFolder(api)).toThrow(/ya está abierta/);
    expect(() => ws.addFolder(web)).toThrow(/ya está abierta/);
    expect(() => ws.addFolder(join(web, 'src'))).toThrow(/dentro de otra/);
    expect(() => ws.addFolder(tmp)).toThrow(/dentro de otra/);
    expect(() => ws.addFolder(join(tmp, 'nope'))).toThrow(/No es una carpeta/);
    expect(ws.removeFolder('@api-2')).toBe(true);
    expect(ws.removeFolder('api')).toBe(true);
    expect(ws.removeFolder('api')).toBe(false);
    expect(ws.folders()).toHaveLength(1);
    expect(() => ws.resolve('@api/src/server.ts')).not.toThrow();
    // Gone: "@api" is a plain folder name of the first one again.
    expect(ws.resolve('@api/src/server.ts')).toBe(join(web, '@api', 'src', 'server.ts'));
  });

  it('tells the watcher which folder a change was in', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const seen: string[] = [];
    ws.watch((paths) => seen.push(...(paths ?? ['*'])));
    try {
      await new Promise((r) => setTimeout(r, 100));
      writeFileSync(join(api, 'src', 'changed.ts'), '1');
      for (let i = 0; i < 40 && !seen.some((p) => p.includes('changed.ts')); i++)
        await new Promise((r) => setTimeout(r, 100));
      expect(seen.some((p) => p === '@api/src/changed.ts' || p === '*')).toBe(true);
    } finally {
      ws.dispose();
    }
  });

  it('the renderer turns "@name/…" into the right path on disk', async () => {
    const info = await new Workspace(web, { extras: [{ path: api }] }).info();
    expect(info.folders).toHaveLength(2);
    expect(workspaceDiskPath(info, '@api/src/server.ts')).toBe(join(api, 'src', 'server.ts'));
    expect(workspaceDiskPath(info, '@api')).toBe(api);
    expect(workspaceDiskPath(info, 'src/app.ts')).toBe(join(web, 'src', 'app.ts'));
  });
});

describe('.code-workspace files', () => {
  it('reads relative, absolute and file:// folders, with names, comments and commas', () => {
    const lib = join(tmp, 'lib');
    mkdirSync(lib);
    const file = join(tmp, 'all.code-workspace');
    const text = `{
      // VS Code writes these files
      "folders": [
        { "path": "web" },
        { "path": ${JSON.stringify(api)}, "name": "Backend" },
        { "uri": ${JSON.stringify(pathToFileURL(lib).href)} },
        { "path": "missing" },
        { "path": "./web" },
      ],
      "settings": { "editor.tabSize": 2 },
    }`;
    expect(isCodeWorkspaceFile(file)).toBe(true);
    const cw = parseCodeWorkspace(text, file);
    expect(cw.folders).toEqual([{ path: web }, { path: api, name: 'Backend' }, { path: lib }]);
    expect(cw.missing).toEqual([join(tmp, 'missing'), web]);
    expect(cw.rest).toEqual({ settings: { 'editor.tabSize': 2 } });
    // Opened: the first is the main folder, the name from the file is the prefix.
    const ws = new Workspace(cw.folders[0]!.path, { extras: cw.folders.slice(1), file });
    expect(ws.folders().map((f) => f.prefix)).toEqual(['', '@Backend', '@lib']);
    expect(ws.resolve('@Backend/src/server.ts')).toBe(join(api, 'src', 'server.ts'));
  });

  it('refuses a file that is not a workspace', () => {
    expect(() => parseCodeWorkspace('[]', join(tmp, 'x.code-workspace'))).toThrow();
    expect(() => parseCodeWorkspace('{"settings":{}}', join(tmp, 'x.code-workspace'))).toThrow(
      /folders/,
    );
  });

  it('writes folders relative to the file and keeps the other settings', () => {
    const file = join(tmp, 'all.code-workspace');
    const text = codeWorkspaceText(
      [
        { path: web, name: 'web' },
        { path: api, name: 'Backend' },
      ],
      file,
      { settings: { a: 1 } },
    );
    expect(JSON.parse(text)).toEqual({
      folders: [{ path: 'web' }, { name: 'Backend', path: 'api' }],
      settings: { a: 1 },
    });
    // Round trip.
    writeFileSync(file, text);
    const back = parseCodeWorkspace(readFileSync(file, 'utf8'), file);
    expect(back.folders).toEqual([{ path: web }, { path: api, name: 'Backend' }]);
  });
});

// ---------------- the agent sees every folder ----------------

type Call = { name: string; args: Record<string, unknown> };

function fakeCore(home: string, turns: Call[][], seen: ChatMessage[][], systems: string[]) {
  let step = 0;
  let n = 0;
  return {
    paths: { home },
    async *stream(req: { messages: ChatMessage[] }) {
      seen.push(structuredClone(req.messages));
      for (const m of req.messages)
        if (m.role === 'system') systems.push(JSON.stringify(m.content));
      for (const c of turns[step++] ?? [])
        yield { type: 'tool_call', id: `c${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'done', stopReason: 'stop' };
    },
  } as unknown as OmniCore;
}

async function runAgent(workspace: Workspace, turns: Call[][]) {
  const seen: ChatMessage[][] = [];
  const systems: string[] = [];
  const events: ChatEventView[] = [];
  const agent = new Agent(fakeCore(join(tmp, 'omni'), turns, seen, systems), () => workspace);
  await agent.run({
    conversationId: 'c',
    userMessage: { role: 'user', content: 'go' },
    fallbackHistory: [],
    signal: new AbortController().signal,
    emit: (ev) => events.push(ev),
    ask: () => Promise.resolve('approve'),
  });
  const results = (seen.at(-1) ?? []).filter((m) => m.role === 'tool').map((m) => m.content);
  return { results, systems };
}

describe('the agent in a multi-root window', () => {
  beforeEach(() => {
    process.env.ZINARIX_AGENT_EDIT_UNREAD = 'allow';
  });
  afterEach(() => {
    delete process.env.ZINARIX_AGENT_EDIT_UNREAD;
  });

  it('is told about the folders and their prefixes', () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const note = workspaceFoldersNote(ws);
    expect(note).toContain('<workspace-folders>');
    expect(note).toContain(`@api/ → api (${api})`);
    expect(note).toContain(web);
    // One folder: nothing to say.
    expect(workspaceFoldersNote(new Workspace(web))).toBe('');
  });

  it('reads, searches, lists and edits files in every folder', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const r = await runAgent(ws, [
      [
        { name: 'read_file', args: { path: '@api/src/server.ts' } },
        { name: 'search', args: { query: 'NEEDLE-' } },
        { name: 'glob', args: { pattern: '**/*.ts' } },
        { name: 'list_dir', args: { path: '@api' } },
      ],
      [{ name: 'write_file', args: { path: '@api/src/added.ts', content: 'export {};\n' } }],
    ]);
    const all = r.results.join('\n');
    expect(all).toContain('NEEDLE-API');
    expect(all).toContain('@api/src/server.ts:1:');
    expect(all).toContain('src/app.ts:1:');
    expect(all).toContain('@api/README.md');
    expect(readFileSync(join(api, 'src', 'added.ts'), 'utf8')).toBe('export {};\n');
    expect(r.systems.some((s) => s.includes('<workspace-folders>'))).toBe(true);
  });

  it('runs a command in an added folder with cwd "@name"', async () => {
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const cmd = 'node -e "console.log(process.cwd())"';
    const r = await runAgent(ws, [[{ name: 'run_command', args: { command: cmd, cwd: '@api' } }]]);
    expect(r.results.join('\n').toLowerCase()).toContain(api.toLowerCase());
  });

  it('cannot leave an added folder', async () => {
    writeFileSync(join(tmp, 'secret.txt'), 'OUTSIDE-SECRET');
    const ws = new Workspace(web, { extras: [{ path: api }] });
    const r = await runAgent(ws, [[{ name: 'read_file', args: { path: '@api/../secret.txt' } }]]);
    expect(r.results.join('\n')).not.toContain('OUTSIDE-SECRET');
  });
});
