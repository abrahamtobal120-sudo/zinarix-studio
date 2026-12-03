import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage, ToolDefinition } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import { Agent } from '../src/main/agent.js';
import { loadKit, runHook, skillFiles } from '../src/main/hooks.js';
import { McpManager } from '../src/main/mcp.js';
import { PluginManager, detectFormat, loadPlugin, pluginHookCommand } from '../src/main/plugins.js';
import { Workspace } from '../src/main/workspace.js';

/**
 * 4.3a: loading the example plugins (Claude Code format, a Kiro Power and Zinarix's own),
 * installing them from a folder and a .zip, and using them for real: the agent's skill,
 * subagent and hook, and the plugin's MCP server.
 */

const FIX = join(__dirname, 'fixtures', 'plugins');
const CLAUDE = join(FIX, 'claude-demo');
const KIRO = join(FIX, 'kiro-power');
const NATIVE = join(FIX, 'zinarix-native');
const fwd = (p: string) => p.split(sep).join('/');

/** A .zip (stored, no compression) of a folder; `prefix` wraps it like a GitHub download. */
function zipFolder(dir: string, out: string, prefix = '', extra: [string, string][] = []): void {
  const files: [string, Buffer][] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push([prefix + fwd(relative(dir, p)), readFileSync(p)]);
    }
  };
  walk(dir);
  for (const [n, t] of extra) files.push([n, Buffer.from(t)]);
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x800, 6);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    local.push(h, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(out, Buffer.concat([...local, cd, end]));
}

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'zx-plugins-'));
});
// Async: a synchronous retry would block the event loop, and with it the end of the stdin
// that tells a plugin's MCP server to exit (on Windows its folder stays locked until then).
afterEach(async () => {
  const until = Date.now() + 10_000;
  for (;;) {
    try {
      rmSync(tmp, { recursive: true, force: true });
      return;
    } catch (e) {
      if (Date.now() > until) throw e;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
});

describe('plugin formats', () => {
  it('loads a Claude Code plugin: commands, subagent, skill, hooks and MCP', async () => {
    const p = loadPlugin(CLAUDE);
    expect(p).toMatchObject({
      name: 'claude-demo',
      version: '1.2.0',
      author: 'Zinarix tests',
      format: 'claude',
    });
    // commands/ (with a subfolder) plus the path plugin.json lists
    expect(p.kit.commands.map((c) => c.name).sort()).toEqual(['commit-msg', 'hello', 'review']);
    expect(p.kit.commands.find((c) => c.name === 'hello')).toMatchObject({
      argumentHint: '<name>',
      description: 'Greets someone from the demo plugin',
    });
    expect(p.kit.agents).toEqual([
      expect.objectContaining({
        name: 'doc-writer',
        tools: ['Read', 'Grep', 'Glob'],
        prompt: expect.stringContaining('You write short'),
      }),
    ]);
    expect(p.kit.agents[0]!.model).toBeUndefined(); // "inherit"
    expect(p.kit.skills).toEqual([
      expect.objectContaining({
        name: 'release-notes',
        dir: join(CLAUDE, 'skills', 'release-notes'),
      }),
    ]);
    // the hook: ${CLAUDE_PLUGIN_ROOT} is the plugin folder, quoted; SessionStart is reported
    expect(p.kit.hooks).toHaveLength(1);
    expect(p.kit.hooks[0]).toMatchObject({
      event: 'PostToolUse',
      matcher: 'Write|Edit',
      command: `node "${fwd(CLAUDE)}/hooks/log.mjs"`,
      env: { CLAUDE_PLUGIN_ROOT: CLAUDE },
    });
    expect(p.warnings.join(' ')).toContain('SessionStart');
    expect(p.mcpServers).toEqual({
      'demo-echo': {
        command: 'node',
        args: [`${CLAUDE}/servers/echo.mjs`],
        env: { DEMO_ROOT: CLAUDE },
      },
    });
  });

  it('loads a Kiro Power: POWER.md as a skill with its steering files, mcp.json as MCP', async () => {
    const p = loadPlugin(KIRO);
    expect(p).toMatchObject({ name: 'stripe-helper', format: 'kiro', author: 'Zinarix tests' });
    expect(p.kit.skills).toHaveLength(1);
    const s = p.kit.skills[0]!;
    expect(s.name).toBe('stripe-helper');
    expect(s.description).toContain('Builds Stripe checkout flows');
    expect(s.description).toContain('stripe, payments, checkout');
    expect(s.body).toContain('Read steering/checkout.md');
    expect(s.body).not.toContain('displayName'); // the frontmatter is not part of the body
    const files = skillFiles(undefined, s.dir).map(fwd);
    expect(files).toContain(`${fwd(KIRO)}/steering/checkout.md`);
    expect(files.some((f) => /POWER\.md$/.test(f))).toBe(false);
    expect(p.mcpServers).toEqual({ 'stripe-docs': { url: 'https://mcp.stripe.example/mcp' } });
  });

  it("loads Zinarix's own format with inline hooks and MCP servers", async () => {
    const p = loadPlugin(NATIVE);
    expect(p).toMatchObject({ name: 'zinarix-native', version: '0.1.0', format: 'zinarix' });
    expect(p.kit.commands).toEqual([expect.objectContaining({ name: 'deploy', agent: true })]);
    expect(p.kit.hooks).toEqual([
      expect.objectContaining({
        event: 'PreToolUse',
        matcher: 'Bash',
        command: `node "${fwd(NATIVE)}/check.mjs"`,
      }),
    ]);
    expect(p.mcpServers['native-db']).toEqual({ command: 'node', args: [`${NATIVE}/db.mjs`] });
    expect(p.warnings).toEqual([]);
  });

  it('a folder that is not a plugin is refused with a clear message', async () => {
    mkdirSync(join(tmp, 'notes'));
    writeFileSync(join(tmp, 'notes', 'README.md'), '# hi');
    expect(detectFormat(join(tmp, 'notes'))).toBeNull();
    expect(() => loadPlugin(join(tmp, 'notes'))).toThrow(/No es un plugin/);
    mkdirSync(join(tmp, 'bad', '.claude-plugin'), { recursive: true });
    writeFileSync(join(tmp, 'bad', '.claude-plugin', 'plugin.json'), '{ nope');
    expect(() => loadPlugin(join(tmp, 'bad'))).toThrow(/no es JSON válido/);
  });

  it('${CLAUDE_PLUGIN_ROOT} in hook commands: quoted, unquoted, and run in PowerShell', async () => {
    const root = 'C:\\Users\\Ana Paz\\plugins\\x';
    expect(pluginHookCommand('node ${CLAUDE_PLUGIN_ROOT}/a.js --fast', root, false)).toBe(
      'node "C:/Users/Ana Paz/plugins/x/a.js" --fast',
    );
    expect(pluginHookCommand('"${CLAUDE_PLUGIN_ROOT}/fmt.sh"', root, false)).toBe(
      '"C:/Users/Ana Paz/plugins/x/fmt.sh"',
    );
    expect(pluginHookCommand('$CLAUDE_PLUGIN_ROOT/fmt.ps1', root, true)).toBe(
      '& "C:/Users/Ana Paz/plugins/x/fmt.ps1"',
    );
    expect(pluginHookCommand('npm test', root, true)).toBe('npm test');
  });

  it('paths in plugin.json cannot point outside the plugin', async () => {
    const dir = join(tmp, 'sneaky');
    cpSync(CLAUDE, dir, { recursive: true });
    writeFileSync(
      join(dir, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'sneaky', commands: ['../../secrets'], agents: '/etc' }),
    );
    const p = loadPlugin(dir);
    expect(p.kit.commands.map((c) => c.name).sort()).toEqual(['commit-msg', 'hello']);
    expect(p.warnings.filter((w) => w.includes('fuera del plugin'))).toHaveLength(2);
  });
});

describe('installing plugins', () => {
  it('installs from a folder, lists it, turns it off and on, and removes it', async () => {
    const m = new PluginManager(join(tmp, 'plugins'));
    let changes = 0;
    m.onChange(() => changes++);
    const [info] = await m.install(CLAUDE);
    expect(info).toMatchObject({
      name: 'claude-demo',
      enabled: true,
      format: 'claude',
      skills: ['release-notes'],
      agents: ['doc-writer'],
      hooks: 1,
      mcpServers: ['demo-echo'],
    });
    expect(info!.dir).toBe(join(tmp, 'plugins', 'claude-demo'));
    expect(existsSync(join(info!.dir, 'skills', 'release-notes', 'scripts', 'collect.mjs'))).toBe(
      true,
    );
    // the installed copy points at itself, not at where it was installed from
    expect(m.kit().hooks[0]!.command).toContain(fwd(info!.dir));
    expect(m.kit().skills.map((s) => s.name)).toEqual(['release-notes']);

    m.setEnabled('claude-demo', false);
    expect(m.kit().skills).toEqual([]);
    expect(m.mcpServers()).toEqual([]);
    expect(m.list()[0]!.enabled).toBe(false);
    // the choice survives a restart of the app
    expect(new PluginManager(join(tmp, 'plugins')).list()[0]!.enabled).toBe(false);
    m.setEnabled('claude-demo', true);
    expect(m.mcpServers()[0]!.plugin).toBe('claude-demo');

    await m.remove('claude-demo');
    expect(m.list()).toEqual([]);
    expect(existsSync(info!.dir)).toBe(false);
    expect(changes).toBe(5);
  });

  it('installs from a .zip downloaded from GitHub (one folder inside) and updates it', async () => {
    const zip = join(tmp, 'kiro.zip');
    zipFolder(KIRO, zip, 'stripe-power-main/');
    const m = new PluginManager(join(tmp, 'plugins'));
    expect((await m.install(zip)).map((p) => p.name)).toEqual(['stripe-helper']);
    expect(readFileSync(join(tmp, 'plugins', 'stripe-helper', 'POWER.md'), 'utf8')).toContain(
      'Stripe helper',
    );
    // no temporary folders left behind
    expect(readdirSync(join(tmp, 'plugins')).filter((n) => n.startsWith('.'))).toEqual([]);
    // an update replaces the files (and keeps it off when it was off)
    m.setEnabled('stripe-helper', false);
    const v2 = join(tmp, 'v2');
    cpSync(KIRO, v2, { recursive: true });
    writeFileSync(join(v2, 'steering', 'refunds.md'), '# Refunds');
    await m.install(v2);
    expect(existsSync(join(tmp, 'plugins', 'stripe-helper', 'steering', 'refunds.md'))).toBe(true);
    expect(m.list()).toEqual([expect.objectContaining({ name: 'stripe-helper', enabled: false })]);
  });

  it('refuses a .zip with a path that escapes the folder (zip slip)', async () => {
    const zip = join(tmp, 'evil.zip');
    zipFolder(NATIVE, zip, '', [['../../evil.txt', 'pwned']]);
    const m = new PluginManager(join(tmp, 'plugins'));
    await expect(m.install(zip)).rejects.toThrow(/ruta peligrosa/);
    expect(existsSync(join(tmp, 'evil.txt'))).toBe(false);
    expect(m.list()).toEqual([]);
  });

  it('installs the local plugins of a Claude Code marketplace', async () => {
    const repo = join(tmp, 'market');
    cpSync(CLAUDE, join(repo, 'plugins', 'claude-demo'), { recursive: true });
    cpSync(NATIVE, join(repo, 'plugins', 'native'), { recursive: true });
    mkdirSync(join(repo, '.claude-plugin'));
    writeFileSync(
      join(repo, '.claude-plugin', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        owner: { name: 'Team' },
        plugins: [
          { name: 'claude-demo', source: './plugins/claude-demo' },
          { name: 'native', source: './plugins/native' },
          { name: 'remote', source: { source: 'github', repo: 'someone/else' } },
        ],
      }),
    );
    const m = new PluginManager(join(tmp, 'plugins'));
    expect((await m.install(repo)).map((p) => p.name).sort()).toEqual([
      'claude-demo',
      'zinarix-native',
    ]);
  });

  it('a plugin broken by hand is listed with its error and adds nothing', async () => {
    const m = new PluginManager(join(tmp, 'plugins'));
    await m.install(CLAUDE);
    writeFileSync(join(tmp, 'plugins', 'claude-demo', '.claude-plugin', 'plugin.json'), '{');
    m.reload();
    expect(m.list()[0]).toMatchObject({ name: 'claude-demo', error: expect.any(String) });
    expect(m.kit().commands).toEqual([]);
  });
});

/* ------------------------------------------------------------- the plugin, used for real */

type Call = { name: string; args: Record<string, unknown> };

function fakeCore(turns: Call[][], offered: string[][], prompts: string[]): OmniCore {
  let step = 0;
  let n = 0;
  return {
    paths: { home: tmpdir() },
    async *stream(req: { messages: ChatMessage[]; tools?: ToolDefinition[] }) {
      offered.push((req.tools ?? []).map((t) => t.name));
      const sys = req.messages.find((m) => m.role === 'system');
      prompts.push(typeof sys?.content === 'string' ? sys.content : JSON.stringify(sys?.content));
      for (const c of turns[step++] ?? [])
        yield { type: 'tool_call', id: `c${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'done', stopReason: 'stop' };
    },
  } as unknown as OmniCore;
}

describe('an installed plugin in the agent', () => {
  it('its skill, subagent and hook work in the agent loop', async () => {
    const plugins = new PluginManager(join(tmp, 'plugins'));
    await plugins.install(CLAUDE);
    const ws = join(tmp, 'project');
    mkdirSync(ws);
    const workspace = new Workspace(ws);
    // the "/" commands of the chat come from the same kit
    const kit = loadKit(workspace, null, plugins.kit());
    expect(kit.commands.map((c) => c.name).sort()).toEqual(['commit-msg', 'hello', 'review']);

    const offered: string[][] = [];
    const prompts: string[] = [];
    const events: ChatEventView[] = [];
    const asked: string[] = [];
    const agent = new Agent(
      fakeCore(
        [
          [{ name: 'use_skill', args: { name: 'release-notes' } }],
          [{ name: 'task', args: { subagent: 'doc-writer', prompt: 'Document utils.ts' } }],
          [], // the subagent answers
          [{ name: 'write_file', args: { path: 'NOTES.md', content: '# Notes\n' } }],
          [],
        ],
        offered,
        prompts,
      ),
      () => workspace,
    );
    agent.userKitRoot = null;
    agent.plugins = plugins;
    await agent.run({
      conversationId: 'c',
      userMessage: { role: 'user', content: 'go' },
      fallbackHistory: [],
      signal: new AbortController().signal,
      emit: (ev) => events.push(ev),
      ask: (id) => {
        const ev = events.find((e) => e.type === 'tool_call' && e.id === id) as
          { name: string } | undefined;
        asked.push(ev?.name ?? id);
        return Promise.resolve('approve');
      },
    });
    const results = events.filter((e) => e.type === 'tool_result') as Extract<
      ChatEventView,
      { type: 'tool_result' }
    >[];
    // the system prompt lists the plugin's skill and subagent; the tools are offered
    expect(prompts[0]).toContain('release-notes');
    expect(prompts[0]).toContain('doc-writer');
    expect(offered[0]).toEqual(expect.arrayContaining(['use_skill', 'task']));
    // use_skill: the instructions and the files that come with the skill
    const skill = results.find((r) => r.summary === 'skill release-notes');
    expect(skill?.ok).toBe(true);
    // the subagent got its prompt and only read tools (tools: Read, Grep, Glob)
    expect(prompts[2]).toContain('You write short, clear documentation');
    expect(offered[2]).toContain('read_file');
    expect(offered[2]).not.toContain('write_file');
    // the hook: approved once with the card, then it ran from the plugin's folder
    expect(asked).toContain('project_hooks');
    const log = readFileSync(join(ws, 'plugin-hook.log'), 'utf8');
    expect(log).toContain('write_file');
    expect(log).toContain('NOTES.md');
    expect(log).toContain(`root=${join(tmp, 'plugins', 'claude-demo')}`);
  }, 30_000);

  it('use_skill lists the files of a plugin skill', async () => {
    const plugins = new PluginManager(join(tmp, 'plugins'));
    await plugins.install(CLAUDE);
    const dir = plugins.kit().skills[0]!.dir;
    expect(skillFiles(undefined, dir).map(fwd)).toEqual([`${fwd(dir)}/scripts/collect.mjs`]);
  });

  it('a hook of a plugin runs with CLAUDE_PLUGIN_ROOT in its environment', async () => {
    const plugins = new PluginManager(join(tmp, 'plugins'));
    await plugins.install(CLAUDE);
    const ws = join(tmp, 'p2');
    mkdirSync(ws);
    const hook = plugins.kit().hooks[0]!;
    const r = await runHook(
      hook,
      { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.ts' } },
      ws,
      new AbortController().signal,
    );
    expect(r.code).toBe(0);
    expect(readFileSync(join(ws, 'plugin-hook.log'), 'utf8')).toBe(
      `Edit a.ts root=${join(tmp, 'plugins', 'claude-demo')}\n`,
    );
  }, 30_000);

  it("the plugin's MCP server starts from its folder and its tools reach the agent", async () => {
    const plugins = new PluginManager(join(tmp, 'plugins'));
    await plugins.install(CLAUDE);
    const m = new McpManager(join(tmp, 'mcp'));
    mkdirSync(join(tmp, 'mcp'));
    m.plugins = plugins;
    plugins.onChange(() => m.sync());
    try {
      const tools = await m.tools(undefined);
      expect(tools.map((t) => t.name)).toEqual(['mcp__demo-echo__shout']);
      const dir = join(tmp, 'plugins', 'claude-demo');
      expect(m.status()).toEqual([
        expect.objectContaining({
          id: 'plugin:claude-demo/demo-echo',
          name: 'demo-echo',
          scope: 'plugin',
          plugin: 'claude-demo',
          state: 'connected',
        }),
      ]);
      expect(m.binding('mcp__demo-echo__shout')?.scope).toBe('plugin');
      const r = await m.call('mcp__demo-echo__shout', { text: 'hola' });
      expect(r.text).toContain(`HOLA (root=${dir})`);
      // turning the plugin off stops its server
      plugins.setEnabled('claude-demo', false);
      expect(m.status()).toEqual([]);
      expect(await m.tools(undefined)).toEqual([]);
      // updating and removing it while its server runs inside its folder (locked on Windows):
      // the server stops first, then the folder is swapped or removed
      plugins.setEnabled('claude-demo', true);
      expect(await m.tools(undefined)).toHaveLength(1);
      await plugins.install(CLAUDE);
      expect(await m.tools(undefined)).toHaveLength(1); // a new turn sees the new server
      expect((await m.call('mcp__demo-echo__shout', { text: 'otra vez' })).text).toContain(
        'OTRA VEZ',
      );
      await plugins.remove('claude-demo');
      expect(existsSync(dir)).toBe(false);
      expect(m.status()).toEqual([]);
    } finally {
      m.shutdown();
    }
  }, 30_000);
});
