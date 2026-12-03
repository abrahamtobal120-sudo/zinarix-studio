// @vitest-environment jsdom
// Fase 4.1b: MCP resources in the chat's "@" menu ("@mcp:<server>:<uri>", read and watched as
// context) and MCP prompts as "/" commands ("/<server>:<prompt> args").
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpPromptView, McpResourceView } from '../../src/shared/mcpContext';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Problems', () => ({ currentProblems: () => [] }));
vi.mock('../../src/renderer/components/Terminal', () => ({
  activeTerminalId: () => null,
  terminalContext: () => null,
  terminalIdByNumber: () => null,
  runInTerminal: vi.fn(),
}));
vi.mock('../../src/renderer/commands', () => ({ runCommand: vi.fn() }));

const { suggestFor, mentionContext } = await import('../../src/renderer/components/chat/context');
const { runSlashCommand } = await import('../../src/renderer/components/chat/slash');
const { ResourceWatch } = await import('../../src/renderer/components/chat/mcpWatch');
const store = await import('../../src/renderer/store');

const RESOURCES: McpResourceView[] = [
  {
    server: 'notas',
    uri: 'docs://readme',
    name: 'readme',
    title: 'Léeme del proyecto',
    description: 'Cómo correr el proyecto\nmás',
    subscribable: true,
  },
  { server: 'notas', uri: 'note://counter', name: 'counter', subscribable: true },
];
const PROMPTS: McpPromptView[] = [
  {
    server: 'notas',
    name: 'resumir',
    command: 'resumir',
    title: 'Resumir un tema',
    arguments: [{ name: 'tema', required: true }, { name: 'tono' }],
  },
  { server: 'notas', name: 'code review', command: 'code_review', arguments: [] },
];

let mcp: Record<string, ReturnType<typeof vi.fn>>;
let toasts: string[];
beforeEach(() => {
  toasts = [];
  vi.spyOn(store, 'toast').mockImplementation(((m: string) => void toasts.push(m)) as never);
  mcp = {
    readResource: vi.fn(async (server: string, uri: string, watch?: boolean) => ({
      text: `${server}|${uri}`,
      name: uri,
      watched: watch === true,
    })),
    prompts: vi.fn(async () => PROMPTS),
    getPrompt: vi.fn(async (_s: string, command: string, args: Record<string, string>) => ({
      text: `${command}:${JSON.stringify(args)}`,
    })),
  };
  (window as unknown as { omni: unknown }).omni = { mcp };
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { omni?: unknown }).omni;
});

const src = (over = {}) => ({
  commands: [],
  skills: [],
  files: [],
  docNames: [],
  loadDocs: () => undefined,
  ...over,
});

describe('4.1b "@mcp:" in the chat', () => {
  it('offers @mcp, then the resources of the servers', () => {
    const top = suggestFor('@mc', 3, src())!;
    const special = top.items.find((i) => i.label === '@mcp')!;
    expect(special.insert).toBe('@mcp:');
    const loadMcp = vi.fn();
    expect(suggestFor('usa @mcp:', 9, src({ loadMcp }))).toBeNull();
    expect(loadMcp).toHaveBeenCalled();
    const s = suggestFor('usa @mcp:lée', 12, src({ mcpResources: RESOURCES, loadMcp }))!;
    expect(s.items).toEqual([
      {
        id: 'mcp:notas:docs://readme',
        label: '@mcp:notas:docs://readme',
        hint: 'Léeme del proyecto · Cómo correr el proyecto',
        special: true,
      },
    ]);
    expect(s.from).toBe(4);
  });

  it('reads a mentioned resource as context and watches it once', async () => {
    const watch = new ResourceWatch();
    const ctx = await mentionContext('explica @mcp:notas:docs://readme por favor', [], watch);
    expect(ctx).toEqual([{ source: 'mcp:notas:docs://readme', content: 'notas|docs://readme' }]);
    expect(mcp.readResource).toHaveBeenLastCalledWith('notas', 'docs://readme', true);
    expect(watch.has('notas', 'docs://readme')).toBe(true);
    // mentioned again: read again, not subscribed twice
    await mentionContext('otra vez @mcp:notas:docs://readme', [], watch);
    expect(mcp.readResource).toHaveBeenLastCalledWith('notas', 'docs://readme', false);
    // a server that fails: the mention stays as text and a toast says why
    mcp.readResource!.mockRejectedValueOnce(new Error('No hay un servidor MCP llamado "x".'));
    expect(await mentionContext('@mcp:x:a://b', [], watch)).toEqual([]);
    expect(toasts.at(-1)).toContain('@mcp:x:a://b');
  });
});

describe('4.1b MCP prompts as "/" commands', () => {
  const host = (over = {}) => {
    const sent: { prompt: string; agent: boolean }[] = [];
    const h = {
      commands: [],
      skills: [],
      files: [],
      busy: false,
      root: 'C:/p',
      ownFolder: undefined,
      clearInput: vi.fn(),
      send: (prompt: string, agent: boolean) => void sent.push({ prompt, agent }),
      sendGoal: vi.fn(),
      resetChat: vi.fn(),
      setAgentMode: vi.fn(),
      setChatMode: vi.fn(),
      openPhases: vi.fn(),
      pickPhases: vi.fn(),
      compact: vi.fn(),
      mcpPrompts: async () => PROMPTS,
      ...over,
    };
    return { h, sent };
  };

  it('lists them in the "/" menu with their arguments', () => {
    const loadMcp = vi.fn();
    const s = suggestFor('/notas', 6, src({ mcpPrompts: PROMPTS, loadMcp }))!;
    expect(loadMcp).toHaveBeenCalled();
    expect(s.items.map((i) => [i.label, i.hint])).toEqual([
      ['/notas:resumir', 'MCP prompt · <tema> [tono] · Resumir un tema'],
      ['/notas:code_review', 'MCP prompt'],
    ]);
    // by the prompt's own name too
    expect(suggestFor('/code', 5, src({ mcpPrompts: PROMPTS }))!.items.map((i) => i.label)).toEqual(
      ['/notas:code_review'],
    );
  });

  it('runs a prompt with its arguments and sends its message', async () => {
    const { h, sent } = host();
    expect(await runSlashCommand('/notas:resumir pagos tono=formal', h)).toBe(true);
    expect(mcp.getPrompt).toHaveBeenCalledWith('notas', 'resumir', {
      tema: 'pagos',
      tono: 'formal',
    });
    expect(sent).toEqual([{ prompt: 'resumir:{"tono":"formal","tema":"pagos"}', agent: false }]);
    expect(h.clearInput).toHaveBeenCalled();
    // any case, like the other "/" commands
    expect(await runSlashCommand('/Notas:Code_Review', h)).toBe(true);
    expect(mcp.getPrompt).toHaveBeenLastCalledWith('notas', 'code_review', {});
  });

  it('says how to use it when a required argument is missing, and keeps the text', async () => {
    const { h, sent } = host();
    expect(await runSlashCommand('/notas:resumir', h)).toBe(true);
    expect(sent).toEqual([]);
    expect(h.clearInput).not.toHaveBeenCalled();
    expect(toasts.at(-1)).toMatch(/tema.*\/notas:resumir <tema> \[tono\]/);
    expect(await runSlashCommand('/notas:resumir pagos color=rojo', h)).toBe(true);
    expect(toasts.at(-1)).toMatch(/color/);
    expect(mcp.getPrompt).not.toHaveBeenCalled();
  });

  it('sends the text as typed when no server has that prompt; a failure is a toast', async () => {
    const { h, sent } = host();
    expect(await runSlashCommand('/otro:cosa hola', h)).toBe(false);
    mcp.getPrompt!.mockRejectedValueOnce(new Error('Missing required argument: tema'));
    expect(await runSlashCommand('/notas:resumir x', h)).toBe(true);
    expect(sent).toEqual([]);
    expect(toasts.at(-1)).toMatch(/\/notas:resumir: .*Missing required argument/);
  });
});
