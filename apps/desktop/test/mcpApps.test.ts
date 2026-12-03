// Fase 4.1d: MCP Apps (a server's interface in a sandboxed frame), deferred loading of MCP
// tools (find_mcp_tools) and a permission per MCP tool (allow / ask / block), against a real
// stdio MCP test server (fixtures/mcp-apps-server.mjs) and the agent's own loop.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatEventView } from '../src/shared/api.js';
import { Agent } from '../src/main/agent.js';
import { McpManager } from '../src/main/mcp.js';
import { Workspace } from '../src/main/workspace.js';
import {
  ALL_TOOLS,
  AppRpcError,
  FIND_MCP_TOOLS,
  MCP_APP_MIME,
  MCP_APPS_EXTENSION,
  MCP_APPS_PROTOCOL,
  appCspHeader,
  appCspOf,
  cspSources,
  deferMcpTools,
  handleAppMessage,
  messageText,
  permissionOf,
  searchTools,
  toolUiUri,
  toolVisibility,
  withPermission,
  type AppHostDeps,
  type McpToolSearchMode,
} from '../src/shared/mcpApps.js';

const server = fileURLToPath(new URL('./fixtures/mcp-apps-server.mjs', import.meta.url));

describe('4.1d permission per tool', () => {
  it('reads a tool, then the server default, then "ask"', () => {
    expect(permissionOf(undefined, 'x')).toBe('ask');
    expect(permissionOf({ x: 'allow' }, 'x')).toBe('allow');
    expect(permissionOf({ [ALL_TOOLS]: 'block' }, 'x')).toBe('block');
    expect(permissionOf({ [ALL_TOOLS]: 'block', x: 'allow' }, 'x')).toBe('allow');
    expect(permissionOf({ x: 'nonsense' }, 'x')).toBe('ask');
  });

  it('stores only what differs from the default, and the default resets the tools', () => {
    expect(withPermission({}, 'x', 'ask')).toEqual({});
    expect(withPermission({}, 'x', 'block')).toEqual({ x: 'block' });
    expect(withPermission({ x: 'block' }, 'x', 'ask')).toEqual({});
    expect(withPermission({ [ALL_TOOLS]: 'allow' }, 'x', 'ask')).toEqual({
      [ALL_TOOLS]: 'allow',
      x: 'ask',
    });
    expect(withPermission({ x: 'block', y: 'allow' }, ALL_TOOLS, 'allow')).toEqual({
      [ALL_TOOLS]: 'allow',
    });
    expect(withPermission({ x: 'block' }, ALL_TOOLS, 'ask')).toEqual({});
  });
});

describe('4.1d MCP Apps: the pure part', () => {
  it('finds the view of a tool (nested key and the deprecated flat one) and its visibility', () => {
    expect(toolUiUri({ _meta: { ui: { resourceUri: 'ui://a/b' } } })).toBe('ui://a/b');
    expect(toolUiUri({ _meta: { 'ui/resourceUri': 'ui://a/c' } })).toBe('ui://a/c');
    expect(toolUiUri({ _meta: { ui: { resourceUri: 'https://evil/x' } } })).toBeNull();
    expect(toolUiUri({})).toBeNull();
    expect(toolVisibility({})).toEqual({ model: true, app: true });
    expect(toolVisibility({ _meta: { ui: { visibility: ['app'] } } })).toEqual({
      model: false,
      app: true,
    });
    expect(toolVisibility({ _meta: { ui: { visibility: ['model'] } } })).toEqual({
      model: true,
      app: false,
    });
    expect(toolVisibility({ _meta: { ui: { visibility: [] } } })).toEqual({
      model: true,
      app: true,
    });
  });

  it('builds a CSP with no network by default and only clean declared origins', () => {
    const none = appCspHeader();
    expect(none).toContain("default-src 'none'");
    expect(none).toContain("connect-src 'none'");
    expect(none).toContain("frame-src 'none'");
    expect(none).toContain("script-src 'unsafe-inline'");
    expect(none).not.toContain("'self'");
    expect(
      cspSources([
        'https://api.x.com',
        'https://*.cdn.com/',
        'wss://live.x.com:8443',
        'http://insecure.com',
        '*',
        "'unsafe-eval'",
        'javascript:alert(1)',
        'https://a.com; script-src *',
        42,
      ]),
    ).toEqual(['https://api.x.com', 'https://*.cdn.com', 'wss://live.x.com:8443']);
    const csp = appCspOf({
      ui: {
        csp: { connectDomains: ['https://api.x.com', '*'], resourceDomains: ['https://c.io'] },
      },
    });
    const h = appCspHeader(csp);
    expect(h).toContain('connect-src https://api.x.com');
    expect(h).toContain("script-src 'unsafe-inline' https://c.io");
    expect(h).not.toMatch(/connect-src[^;]*\*/);
  });

  it('answers the messages of a view and refuses the rest', async () => {
    const seen: string[] = [];
    const deps: AppHostDeps = {
      callTool: async (name, args) => {
        seen.push(`call:${name}:${JSON.stringify(args)}`);
        return { content: [] };
      },
      readResource: async (uri) => {
        seen.push(`read:${uri}`);
        return { contents: [] };
      },
      openLink: async (url) => {
        seen.push(`open:${url}`);
        return url.includes('ok');
      },
      message: (t) => seen.push(`msg:${t}`),
      size: (h) => seen.push(`size:${h}`),
      ready: () => seen.push('ready'),
      hostContext: () => ({ theme: 'dark' }),
    };
    const init = (await handleAppMessage(
      { jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} },
      deps,
    )) as Record<string, unknown>;
    expect(init.protocolVersion).toBe(MCP_APPS_PROTOCOL);
    expect(init.hostContext).toEqual({ theme: 'dark' });
    expect(init.hostInfo).toMatchObject({ name: 'zinarix-studio' });
    await handleAppMessage({ method: 'ui/notifications/initialized' }, deps);
    await handleAppMessage(
      { method: 'ui/notifications/size-changed', params: { height: 321 } },
      deps,
    );
    await handleAppMessage(
      { id: 2, method: 'tools/call', params: { name: 'more', arguments: { n: 1 } } },
      deps,
    );
    await handleAppMessage({ id: 3, method: 'resources/read', params: { uri: 'ui://x' } }, deps);
    await handleAppMessage(
      {
        id: 4,
        method: 'ui/message',
        params: { role: 'user', content: [{ type: 'text', text: 'hola' }] },
      },
      deps,
    );
    await handleAppMessage(
      { id: 5, method: 'ui/open-link', params: { url: 'https://ok.com' } },
      deps,
    );
    expect(seen).toEqual([
      'ready',
      'size:321',
      'call:more:{"n":1}',
      'read:ui://x',
      'msg:hola',
      'open:https://ok.com',
    ]);
    const fails = async (m: Parameters<typeof handleAppMessage>[0]) => {
      try {
        await handleAppMessage(m, deps);
        return null;
      } catch (e) {
        return e instanceof AppRpcError ? e.code : 'other';
      }
    };
    expect(await fails({ id: 6, method: 'ui/open-link', params: { url: 'file:///c:/x' } })).toBe(
      -32602,
    );
    expect(await fails({ id: 7, method: 'ui/open-link', params: { url: 'https://no.com' } })).toBe(
      -1,
    );
    expect(await fails({ id: 8, method: 'tools/call', params: {} })).toBe(-32602);
    expect(await fails({ id: 9, method: 'sampling/createMessage', params: {} })).toBe(-32601);
    expect(await fails({ id: 10, method: 'ui/message', params: { content: [] } })).toBe(-32602);
    expect(
      await handleAppMessage(
        { id: 11, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } },
        deps,
      ),
    ).toEqual({ mode: 'inline' });
    expect(
      await handleAppMessage({ method: 'notifications/message', params: {} }, deps),
    ).toBeUndefined();
    expect(messageText({ content: { type: 'text', text: 'uno' } })).toBe('uno');
  });
});

describe('4.1d deferred loading: the pure part', () => {
  it('defers when there are many tools or "always", never with "off"', () => {
    expect(deferMcpTools('auto', 10, 5000)).toBe(false);
    expect(deferMcpTools('auto', 26, 5000)).toBe(true);
    expect(deferMcpTools('auto', 5, 50_000)).toBe(true);
    expect(deferMcpTools('on', 1, 10)).toBe(true);
    expect(deferMcpTools('on', 0, 0)).toBe(false);
    expect(deferMcpTools('off', 500, 1e6)).toBe(false);
  });

  it('searches by name first, then description; select: picks exact names', () => {
    const list = [
      { name: 'mcp__gh__create_issue', description: 'Create an issue in a repository' },
      { name: 'mcp__gh__list_issues', description: 'List issues' },
      { name: 'mcp__slack__send_message', description: 'Send a message to a channel' },
      { name: 'mcp__slack__list_channels', description: 'List channels' },
      { name: 'mcp__notes__write', description: 'Create a note, like an issue but private' },
    ];
    expect(searchTools(list, 'create issue').map((t) => t.name)).toEqual([
      'mcp__gh__create_issue',
      'mcp__notes__write',
      'mcp__gh__list_issues',
    ]);
    expect(searchTools(list, 'mensaje message', 1).map((t) => t.name)).toEqual([
      'mcp__slack__send_message',
    ]);
    expect(
      searchTools(list, 'select:mcp__slack__list_channels,send_message').map((t) => t.name),
    ).toEqual(['mcp__slack__list_channels', 'mcp__slack__send_message']);
    expect(searchTools(list, 'zzz')).toEqual([]);
    expect(searchTools(list, '')).toEqual([]);
  });
});

/** A McpManager with the test server (args: "many", "net"). */
function manager(args: string[] = [], dir = mkdtempSync(join(tmpdir(), 'zx-mcpapps-'))) {
  writeFileSync(
    join(dir, 'mcp.json'),
    JSON.stringify({
      mcpServers: { ventas: { command: process.execPath, args: [server, ...args] } },
    }),
  );
  return { m: new McpManager(dir), dir };
}

describe('4.1d McpManager with a stdio MCP server', () => {
  it('declares MCP Apps, hides app-only tools from the agent and draws the views', async () => {
    const { m } = manager();
    try {
      const defs = await m.tools(undefined);
      const names = defs.map((d) => d.name);
      expect(names).toContain('mcp__ventas__show_sales');
      expect(names).toContain('mcp__ventas__secret_report');
      expect(names).not.toContain('mcp__ventas__chart_data');
      // The capability Zinarix declared in initialize.
      const caps = JSON.parse((await m.call('mcp__ventas__caps', {})).text) as {
        extensions?: Record<string, { mimeTypes: string[] }>;
      };
      expect(caps.extensions?.[MCP_APPS_EXTENSION]).toEqual({ mimeTypes: [MCP_APP_MIME] });
      // Settings: which tools have a view and which only the view may call.
      const st = m.status()[0]!;
      const by = Object.fromEntries(st.tools.map((t) => [t.name, t]));
      expect(by.show_sales).toMatchObject({ app: true, permission: 'ask' });
      expect(by.old_sales).toMatchObject({ app: true });
      expect(by.chart_data).toMatchObject({ appOnly: true });
      expect(by.delete_all?.app).toBeUndefined();
      expect(st.permission).toBe('ask');

      // A call with a view: the HTML is kept under a token with the call's input and result.
      const r = await m.call('mcp__ventas__show_sales', { region: 'norte' });
      const view = await m.appFor('mcp__ventas__show_sales', { region: 'norte' }, r.raw);
      expect(view).toMatchObject({
        server: 'ventas',
        tool: 'show_sales',
        title: 'Ventas por región',
        prefersBorder: true,
        connect: [],
      });
      const page = m.appPage(view!.token)!;
      expect(page.html).toContain('ui/initialize');
      expect(page.csp).toContain("connect-src 'none'");
      const data = m.appData(view!.token)!;
      expect(data.input).toEqual({ region: 'norte' });
      expect(data.result).toMatchObject({ structuredContent: { values: [12, 30, 21] } });
      // The deprecated key works too; a resource that is not HTML draws nothing.
      expect(await m.appFor('mcp__ventas__old_sales', {}, {})).not.toBeNull();
      expect(await m.appFor('mcp__ventas__bad_ui', {}, {})).toBeNull();
      expect(await m.appFor('mcp__ventas__delete_all', {}, {})).toBeNull();
      expect(m.appPage('00000000-0000-0000-0000-000000000000')).toBeNull();

      // The view calls tools of its server: app-visible ones only, "ask" asks first.
      expect(await m.appCall(view!.token, 'chart_data', { n: 1 }, false)).toEqual({
        needsConfirm: true,
      });
      const more = (await m.appCall(view!.token, 'chart_data', { n: 1 }, true)) as {
        result: { structuredContent: { values: number[] } };
      };
      expect(more.result.structuredContent.values).toHaveLength(4);
      await expect(m.appCall(view!.token, 'secret_report', {}, true)).rejects.toThrow(
        /no se puede llamar desde la interfaz/,
      );
      await expect(m.appCall(view!.token, 'nope', {}, true)).rejects.toThrow(/no tiene/);
      await expect(
        m.appCall('00000000-0000-0000-0000-000000000000', 'chart_data', {}, true),
      ).rejects.toThrow(/ya no está disponible/);
      const read = (await m.appRead(view!.token, 'ui://ventas/chart')) as {
        contents: { mimeType: string }[];
      };
      expect(read.contents[0]!.mimeType).toBe(MCP_APP_MIME);
    } finally {
      m.shutdown();
    }
  });

  it('serves the CSP the view declared, without the bad origins', async () => {
    const { m } = manager(['net']);
    try {
      await m.tools(undefined);
      const r = await m.call('mcp__ventas__show_sales', {});
      const view = (await m.appFor('mcp__ventas__show_sales', {}, r.raw))!;
      expect(view.connect).toEqual(['https://api.ventas.example']);
      const csp = m.appPage(view.token)!.csp;
      expect(csp).toContain('connect-src https://api.ventas.example;');
      expect(csp).toContain('img-src data: blob: https://cdn.ventas.example');
      expect(csp).not.toContain('javascript:');
    } finally {
      m.shutdown();
    }
  });

  it('allows, asks or blocks per tool, and remembers it', async () => {
    const { m, dir } = manager();
    try {
      await m.tools(undefined);
      const r = await m.call('mcp__ventas__show_sales', {});
      const view = (await m.appFor('mcp__ventas__show_sales', {}, r.raw))!;
      m.setToolPermission('global:ventas', 'delete_all', 'block');
      // Blocked: not offered to the agent, not callable by the agent nor by the view.
      expect((await m.tools(undefined)).map((d) => d.name)).not.toContain(
        'mcp__ventas__delete_all',
      );
      await expect(m.appCall(view.token, 'delete_all', {}, true)).rejects.toThrow(/Bloqueaste/);
      // "Allow" for all the server's tools: the view's calls no longer ask, and choosing the
      // default resets the tools' own choices (delete_all is not blocked anymore).
      m.setToolPermission('global:ventas', ALL_TOOLS, 'allow');
      expect(await m.appCall(view.token, 'chart_data', {}, false)).toHaveProperty('result');
      expect(m.status()[0]!.permission).toBe('allow');
      expect(m.status()[0]!.tools.find((t) => t.name === 'delete_all')!.permission).toBe('allow');
      m.setToolPermission('global:ventas', 'secret_report', 'block');
      const saved = JSON.parse(readFileSync(join(dir, 'mcp-tool-permissions.json'), 'utf8'));
      expect(saved).toEqual({ 'global:ventas': { [ALL_TOOLS]: 'allow', secret_report: 'block' } });
      expect(() => m.setToolPermission('global:otro', 'x', 'allow')).toThrow(/ya no está/);
      // A new manager (the app restarted) reads them back.
      m.shutdown();
      const again = new McpManager(dir);
      try {
        const names = (await again.tools(undefined)).map((d) => d.name);
        expect(names).not.toContain('mcp__ventas__secret_report');
        expect(names).toContain('mcp__ventas__delete_all');
        await expect(again.call('mcp__ventas__nope', {})).rejects.toThrow(/Unknown MCP tool/);
      } finally {
        again.shutdown();
      }
    } finally {
      m.shutdown();
    }
  });
});

// ---------------------------------------------------------------- the agent's loop

interface Step {
  calls?: { name: string; args: Record<string, unknown> }[];
  text?: string;
}

/** A model that follows a script and records the tools each request offered. */
function fakeCore(home: string, steps: Step[], offered: string[][], results: string[]) {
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
    async *stream(req: { tools?: { name: string }[]; messages: { content: unknown }[] }) {
      offered.push((req.tools ?? []).map((t) => t.name));
      const lastMsg = req.messages[req.messages.length - 1];
      results.push(JSON.stringify(lastMsg?.content ?? ''));
      const s = steps[i++] ?? { text: 'Listo.' };
      yield { type: 'start', provider: 'p', model: 'm' };
      if (s.text) yield { type: 'text', delta: s.text };
      for (const c of s.calls ?? [])
        yield { type: 'tool_call', id: `k${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'cost', usd: 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      yield { type: 'done', stopReason: s.calls ? 'tool_use' : 'end_turn' };
    },
  } as unknown as OmniCore;
}

async function runAgent(
  m: McpManager,
  steps: Step[],
  mode: McpToolSearchMode = 'auto',
): Promise<{ offered: string[][]; events: ChatEventView[]; results: string[] }> {
  const root = mkdtempSync(join(tmpdir(), 'zx-mcpapps-agent-'));
  const ws = join(root, 'project');
  mkdirSync(ws);
  const workspace = new Workspace(ws);
  const offered: string[][] = [];
  const results: string[] = [];
  const events: ChatEventView[] = [];
  const agent = new Agent(fakeCore(join(root, 'omni'), steps, offered, results), () => workspace);
  agent.mcp = m;
  agent.mcpToolSearch = () => mode;
  await agent.run({
    conversationId: 'c',
    userMessage: { role: 'user', content: 'go' },
    fallbackHistory: [],
    signal: new AbortController().signal,
    emit: (ev) => events.push(ev),
    ask: () => Promise.resolve('approve'),
  });
  return { offered, events, results };
}

describe('4.1d in the agent', () => {
  it('with many MCP tools offers find_mcp_tools, then only the tools it loaded', async () => {
    const { m } = manager(['many']);
    try {
      const r = await runAgent(m, [
        { calls: [{ name: FIND_MCP_TOOLS, args: { query: 'create issue' } }] },
        { calls: [{ name: 'mcp__ventas__create_issue', args: { title: 'Bug' } }] },
      ]);
      const mcpIn = (names: string[]) => names.filter((x) => x.startsWith('mcp__'));
      expect(r.offered[0]).toContain(FIND_MCP_TOOLS);
      expect(mcpIn(r.offered[0]!)).toEqual([]);
      // find_mcp_tools loaded the best match (first) and its definition reached the model.
      expect(mcpIn(r.offered[1]!)[0]).toBe('mcp__ventas__create_issue');
      expect(mcpIn(r.offered[1]!).length).toBeLessThanOrEqual(8);
      expect(r.results[1]).toContain('mcp__ventas__create_issue');
      expect(r.results[1]).toContain('title');
      // The loaded tool ran, with its approval card ("ask" is the default).
      expect(
        r.events.some((e) => e.type === 'tool_approval' && e.name === 'mcp__ventas__create_issue'),
      ).toBe(true);
      expect(r.results[2]).toContain('create_issue ok');
      // A tool the model knows by name but never loaded still runs (and gets loaded).
      const again = await runAgent(m, [
        { calls: [{ name: 'mcp__ventas__send_message', args: { text: 'hola' } }] },
      ]);
      expect(again.results[1]).toContain('send_message ok');
    } finally {
      m.shutdown();
    }
  });

  it('lists every MCP tool when there are few, or with "off"', async () => {
    const few = manager();
    const many = manager(['many']);
    try {
      const a = await runAgent(few.m, [{ text: 'ok' }]);
      expect(a.offered[0]).not.toContain(FIND_MCP_TOOLS);
      expect(a.offered[0]).toContain('mcp__ventas__show_sales');
      const b = await runAgent(many.m, [{ text: 'ok' }], 'off');
      expect(b.offered[0]).not.toContain(FIND_MCP_TOOLS);
      expect(b.offered[0]!.filter((x) => x.startsWith('mcp__')).length).toBeGreaterThan(40);
      const c = await runAgent(few.m, [{ text: 'ok' }], 'on');
      expect(c.offered[0]).toContain(FIND_MCP_TOOLS);
    } finally {
      few.m.shutdown();
      many.m.shutdown();
    }
  });

  it('an allowed tool runs without the card and its view reaches the chat', async () => {
    const { m } = manager();
    try {
      await m.tools(undefined);
      m.setToolPermission('global:ventas', 'show_sales', 'allow');
      const r = await runAgent(m, [
        { calls: [{ name: 'mcp__ventas__show_sales', args: { region: 'sur' } }] },
      ]);
      expect(r.events.some((e) => e.type === 'tool_approval')).toBe(false);
      const app = r.events.find((e) => e.type === 'tool_app');
      expect(app).toMatchObject({ app: { server: 'ventas', tool: 'show_sales' } });
      expect(r.results[1]).toContain("sees this tool's interface");
      // A blocked tool is not offered at all.
      m.setToolPermission('global:ventas', 'delete_all', 'block');
      const b = await runAgent(m, [{ text: 'ok' }]);
      expect(b.offered[0]).not.toContain('mcp__ventas__delete_all');
      expect(b.offered[0]).toContain('mcp__ventas__show_sales');
    } finally {
      m.shutdown();
    }
  });
});
