// Fase 4.1b: MCP resources (list, read, subscribe), prompts and roots, against a real stdio
// MCP test server (fixtures/mcp-resources-server.mjs) run with node.
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { McpManager, rootsOf } from '../src/main/mcp.js';
import {
  parsePromptArgs,
  promptHint,
  promptText,
  promptUsage,
  resourceSuggestions,
  resourceText,
  splitResourceArg,
  type McpPromptView,
  type McpResourceView,
} from '../src/shared/mcpContext.js';
import { parseMentions, stripMentions } from '../src/shared/mentions.js';
import { ResourceWatch, staleResourceContext } from '../src/renderer/components/chat/mcpWatch.js';

const server = fileURLToPath(new URL('./fixtures/mcp-resources-server.mjs', import.meta.url));

async function until<T>(fn: () => Promise<T> | T, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('4.1b pure parts', () => {
  it('parses "@mcp:<server>:<uri>" mentions', () => {
    const ms = parseMentions('mira @mcp:notas:docs://readme y @mcp:fs:file:///C:/a/b.txt.');
    expect(ms).toEqual([
      { kind: 'mcp', arg: 'notas:docs://readme' },
      { kind: 'mcp', arg: 'fs:file:///C:/a/b.txt' },
    ]);
    // bare "@mcp" and a bad server name are plain text
    expect(parseMentions('hola @mcp y @mcp:mal nombre:x')).toEqual([]);
    expect(stripMentions('resume @mcp:notas:docs://readme por favor')).toBe('resume por favor');
    expect(splitResourceArg('notas:docs://readme')).toEqual({
      server: 'notas',
      uri: 'docs://readme',
    });
    expect(splitResourceArg('sin-uri')).toBeNull();
  });

  it('reads prompt arguments by name, in order, quoted, and says what is missing', () => {
    const defs = [{ name: 'tema', required: true }, { name: 'tono' }];
    expect(parsePromptArgs('pagos formal', defs)).toEqual({
      args: { tema: 'pagos', tono: 'formal' },
    });
    expect(parsePromptArgs('tono=casual "el login nuevo"', defs)).toEqual({
      args: { tono: 'casual', tema: 'el login nuevo' },
    });
    expect(parsePromptArgs('tema="a b" tono=\'muy serio\'', defs)).toEqual({
      args: { tema: 'a b', tono: 'muy serio' },
    });
    // the last free argument takes the rest
    expect(parsePromptArgs('pagos muy formal y breve', defs)).toEqual({
      args: { tema: 'pagos', tono: 'muy formal y breve' },
    });
    expect(parsePromptArgs('', defs)).toEqual({ missing: ['tema'] });
    expect(parsePromptArgs('tono=x', defs)).toEqual({ missing: ['tema'] });
    expect(parsePromptArgs('color=rojo pagos', defs)).toEqual({ unknown: ['color'] });
    // a single argument takes the whole text
    expect(parsePromptArgs('src/a b.ts', [{ name: 'archivo', required: true }])).toEqual({
      args: { archivo: 'src/a b.ts' },
    });
    expect(parsePromptArgs('', [])).toEqual({ args: {} });
    const p: McpPromptView = {
      server: 'notas',
      name: 'resumir',
      command: 'resumir',
      description: 'Resume un tema\nmás',
      arguments: [{ name: 'tema', required: true }, { name: 'tono' }],
    };
    expect(promptUsage(p)).toBe('/notas:resumir <tema> [tono]');
    expect(promptHint(p)).toBe('<tema> [tono] · Resume un tema');
  });

  it('turns resources and prompt messages into text', () => {
    expect(resourceText({ contents: [{ uri: 'a', text: 'hola' }] })).toBe('hola');
    const json = Buffer.from('{"a":"ñ"}').toString('base64');
    expect(
      resourceText({ contents: [{ uri: 'a', mimeType: 'application/json', blob: json }] }),
    ).toBe('{"a":"ñ"}');
    expect(
      resourceText({ contents: [{ uri: 'i', mimeType: 'image/png', blob: 'iVBORw0KGgo=' }] }),
    ).toMatch(/binary content \(image\/png\), about 8 bytes/);
    expect(
      resourceText({
        contents: [
          { uri: 'x://1', text: 'uno' },
          { uri: 'x://2', text: 'dos' },
        ],
      }),
    ).toBe('## x://1\n\nuno\n\n## x://2\n\ndos');
    expect(resourceText({ contents: [] })).toBe('(empty resource)');
    expect(resourceText({ contents: [{ text: 'x'.repeat(50) }] }, 10)).toMatch(
      /40 more characters cut/,
    );

    expect(
      promptText({ messages: [{ role: 'user', content: { type: 'text', text: 'Hola' } }] }),
    ).toBe('Hola');
    const multi = promptText({
      messages: [
        { role: 'user', content: { type: 'text', text: 'Revisa' } },
        { role: 'assistant', content: { type: 'text', text: 'Vale' } },
        { role: 'user', content: { type: 'image', mimeType: 'image/png', data: 'x' } },
      ],
    });
    expect(multi).toBe(
      'User:\nRevisa\n\nAssistant:\nVale\n\nUser:\n[image image/png not included]',
    );
    expect(promptText({})).toBe('');
  });

  it('suggests resources by URI, name and title', () => {
    const r = (uri: string, name: string, title?: string): McpResourceView => ({
      server: 'notas',
      uri,
      name,
      ...(title ? { title } : {}),
      subscribable: true,
    });
    const list = [
      r('docs://readme', 'readme', 'Léeme'),
      r('docs://config.json', 'config'),
      r('img://logo', 'logo'),
    ];
    expect(resourceSuggestions('', list).map((x) => x.uri)).toEqual([
      'img://logo',
      'docs://readme',
      'docs://config.json',
    ]);
    expect(resourceSuggestions('notas:docs', list).map((x) => x.uri)).toEqual([
      'docs://readme',
      'docs://config.json',
    ]);
    expect(resourceSuggestions('lée', list).map((x) => x.uri)).toEqual(['docs://readme']);
    expect(resourceSuggestions('nada', list)).toEqual([]);
  });

  it('makes roots from the window folders as file:// URIs', () => {
    const a = mkdtempSync(join(tmpdir(), 'zx-root-'));
    expect(rootsOf([{ path: a, name: 'web' }, { path: a }])).toEqual([
      { uri: pathToFileURL(a).href, name: 'web' },
    ]);
    expect(rootsOf([])).toEqual([]);
  });
});

describe('4.1b McpManager with a stdio server that has resources, prompts and roots', () => {
  it('lists, reads, subscribes, runs prompts, answers roots and gives the agent read_resource', async () => {
    const m = new McpManager(mkdtempSync(join(tmpdir(), 'zx-mcp-')));
    const web = mkdtempSync(join(tmpdir(), 'zx-web-'));
    const api = join(web, '..', `zx-api-${Date.now()}`);
    mkdirSync(api);
    let folders = [{ path: web, name: 'web' }];
    m.rootFolders = (root) => (root === web ? folders : []);
    const updates: string[] = [];
    m.onResourceUpdated((s, uri) => updates.push(`${s}:${uri}`));
    m.saveGlobal(
      JSON.stringify({ mcpServers: { notas: { command: process.execPath, args: [server] } } }),
    );
    const read = async (uri: string) => (await m.readResource('notas', uri)).text;
    try {
      // --- resources/list (two pages) and status
      const list = await m.resources(web);
      expect(list.map((r) => r.uri)).toEqual([
        'docs://readme',
        'docs://config.json',
        'img://logo',
        'note://counter',
        'test://roots',
        'test://subs',
        'test://log',
        'test://add',
      ]);
      expect(list[0]).toEqual({
        server: 'notas',
        uri: 'docs://readme',
        name: 'readme',
        title: 'Léeme del proyecto',
        mimeType: 'text/markdown',
        subscribable: true,
      });
      // a server with no tools at all still connects
      expect(m.status(web)[0]).toMatchObject({
        state: 'connected',
        tools: [],
        resources: 8,
        prompts: 3,
      });
      // the client declared roots (with listChanged) in initialize
      const log = JSON.parse(await read('test://log')) as string[];
      expect(log.slice(0, 3)).toEqual([
        'initialize',
        // 4.1d: MCP Apps are declared too.
        'caps:{"roots":{"listChanged":true},"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}',
        'notifications/initialized',
      ]);

      // --- roots: asked after "initialized", answered with the window's folders
      const roots1 = await until(
        async () => JSON.parse(await read('test://roots')) as { roots: unknown; asked: number },
        (v) => v.asked >= 1,
      );
      expect(roots1.roots).toEqual([{ uri: pathToFileURL(web).href, name: 'web' }]);
      // a folder is added to the window: roots/list_changed, and the server asks again
      folders = [...folders, { path: api, name: 'api' }];
      m.rootsChanged(web);
      m.rootsChanged('C:/otra-ventana'); // another window's folders: nothing to tell
      const roots2 = await until(
        async () => JSON.parse(await read('test://roots')) as { roots: unknown; asked: number },
        (v) => v.asked >= 2,
      );
      expect(roots2.asked).toBe(2);
      expect(roots2.roots).toEqual([
        { uri: pathToFileURL(web).href, name: 'web' },
        { uri: pathToFileURL(api).href, name: 'api' },
      ]);

      // --- resources/read: text, JSON blob decoded, an image named only
      expect(await m.readResource('notas', 'docs://readme')).toEqual({
        text: '# Proyecto\nUsa pnpm.',
        name: 'Léeme del proyecto',
        watched: false,
      });
      expect(await read('docs://config.json')).toBe('{"puerto":8080,"nombre":"ñandú"}');
      expect(await read('img://logo')).toMatch(/^\[binary content \(image\/png\)/);
      await expect(read('docs://nope')).rejects.toThrow(/Resource not found/);
      await expect(m.readResource('otro', 'docs://readme')).rejects.toThrow(
        /No hay un servidor MCP llamado "otro"/,
      );

      // --- subscribe: two chats watch the counter; its change reaches them
      const w1 = await m.readResource('notas', 'note://counter', true);
      expect(w1).toMatchObject({ text: 'counter=0', watched: true });
      await m.readResource('notas', 'note://counter', true);
      await until(
        () => updates,
        (u) => u.length > 0,
      );
      await new Promise((r) => setTimeout(r, 100));
      // only the watched URI (the server also sent one for docs://readme)
      expect(updates).toEqual(['notas:note://counter']);
      expect(await read('note://counter')).toBe('counter=1');
      expect(JSON.parse(await read('test://subs'))).toEqual(['note://counter']);
      // one chat stops watching: still subscribed for the other one
      await m.unwatchResource('notas', 'note://counter');
      expect(JSON.parse(await read('test://subs'))).toEqual(['note://counter']);
      await m.unwatchResource('notas', 'note://counter');
      expect(JSON.parse(await read('test://subs'))).toEqual([]);
      expect(
        (JSON.parse(await read('test://log')) as string[]).filter((x) => x.includes('subscribe')),
      ).toEqual(['resources/subscribe', 'resources/unsubscribe']);

      // --- resources/list_changed: the list is read again
      await read('test://add');
      const more = await until(
        () => m.resources(web),
        (l) => l.some((r) => r.uri === 'docs://extra'),
      );
      expect(more.some((r) => r.uri === 'docs://extra')).toBe(true);

      // --- prompts: as "/" commands, with arguments
      const prompts = await m.prompts(web);
      expect(prompts.map((p) => `${p.server}:${p.command}`)).toEqual([
        'notas:resumir',
        'notas:saludo',
        'notas:code_review',
      ]);
      expect(prompts[0]).toMatchObject({
        name: 'resumir',
        title: 'Resumir un tema',
        arguments: [
          { name: 'tema', description: 'Qué resumir', required: true },
          { name: 'tono', description: 'formal o casual' },
        ],
      });
      expect(prompts[2]!.name).toBe('code review');
      expect(await m.getPrompt('notas', 'resumir', { tema: 'pagos', tono: 'formal' })).toEqual({
        text: 'Resume «pagos» en tono formal.',
        description: 'Resumen',
      });
      // typed in another case, like the other "/" commands
      expect((await m.getPrompt('notas', 'SALUDO', {})).text).toBe('Hola, ¿qué tal?');
      expect((await m.getPrompt('notas', 'code_review', { archivo: 'src/a.ts' })).text).toBe(
        'User:\nRevisa src/a.ts.\n\nUser:\n[docs://readme]\n# Reglas\n\nAssistant:\nClaro, ¿qué te preocupa?\n\nUser:\n[image image/png not included]',
      );
      await expect(m.getPrompt('notas', 'resumir', {})).rejects.toThrow(
        /Missing required argument: tema/,
      );
      await expect(m.getPrompt('notas', 'nada', {})).rejects.toThrow(/no tiene el prompt "nada"/);

      // --- the agent: a read-only read_resource tool with the list in its description
      const tools = await m.tools(web);
      expect(tools.map((t) => t.name)).toEqual(['mcp__notas__read_resource']);
      expect(tools[0]!.description).toContain('docs://readme — Léeme del proyecto');
      const b = m.binding('mcp__notas__read_resource')!;
      expect(b.builtin).toBe('read_resource');
      expect(b.tool.annotations?.readOnlyHint).toBe(true);
      const listed = await m.call('mcp__notas__read_resource', {});
      expect(listed.text.split('\n')).toContain('docs://readme\tLéeme del proyecto\ttext/markdown');
      expect(await m.call('mcp__notas__read_resource', { uri: 'docs://readme' })).toEqual({
        text: '# Proyecto\nUsa pnpm.',
        isError: false,
      });

      // --- a subscription survives a restart of the server
      await m.readResource('notas', 'docs://readme', true);
      m.restart('global:notas');
      const subs = await until(
        async () => {
          await m.resources(web);
          return (await read('test://subs').catch(() => '[]')) as string;
        },
        (t) => t.includes('docs://readme'),
      );
      expect(JSON.parse(subs)).toEqual(['docs://readme']);
    } finally {
      m.shutdown();
    }
  }, 30_000);

  it('answers no roots without a folder', async () => {
    const m = new McpManager(mkdtempSync(join(tmpdir(), 'zx-mcp-')));
    m.saveGlobal(
      JSON.stringify({ mcpServers: { notas: { command: process.execPath, args: [server] } } }),
    );
    try {
      await m.resources(undefined);
      const r = await until(
        async () =>
          JSON.parse((await m.readResource('notas', 'test://roots')).text) as {
            roots: unknown;
            asked: number;
          },
        (v) => v.asked >= 1,
      );
      expect(r.roots).toEqual([]);
    } finally {
      m.shutdown();
    }
  }, 15_000);
});

describe('4.1b the chat watches the resources it mentioned', () => {
  it('sends the new version of a changed resource with the next message', async () => {
    const w = new ResourceWatch();
    w.add('notas', 'note://counter');
    w.add('notas', 'docs://readme');
    expect(w.has('notas', 'note://counter')).toBe(true);
    expect(w.markUpdated('notas', 'img://logo')).toBe(false); // not watched
    expect(w.markUpdated('notas', 'note://counter')).toBe(true);
    expect(w.markUpdated('notas', 'docs://readme')).toBe(true);
    const reads: string[] = [];
    // docs://readme was mentioned again in this message: already current, not twice
    const ctx = await staleResourceContext(
      w,
      [{ source: 'mcp:notas:docs://readme', content: 'x' }],
      async (s, uri) => {
        reads.push(uri);
        return { text: `${s}:${uri}=nuevo` };
      },
    );
    expect(ctx).toEqual([
      { source: 'mcp:notas:note://counter', content: 'notas:note://counter=nuevo' },
    ]);
    expect(reads).toEqual(['note://counter']);
    // nothing changed since: nothing more
    expect(await staleResourceContext(w, [], async () => ({ text: 'x' }))).toEqual([]);
    // a server that fails now: left out
    w.markUpdated('notas', 'note://counter');
    expect(
      await staleResourceContext(w, [], async () => {
        throw new Error('down');
      }),
    ).toEqual([]);
    expect(w.dispose()).toEqual([
      { server: 'notas', uri: 'note://counter' },
      { server: 'notas', uri: 'docs://readme' },
    ]);
    expect(w.has('notas', 'note://counter')).toBe(false);
  });
});
