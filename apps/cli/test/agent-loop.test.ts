import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OmniEvent, StreamRequest } from '@omni/core';
import { mockServer, sse } from '../../../tests/helpers/mock-server.js';

/**
 * 0A.6 — `omni agent` runs the same agent loop as the desktop app (runAgentLoop of
 * @omni/core). The provider is simulated: in process (a scripted stream) and end to end (the
 * built CLI against a fake OpenAI-compatible server).
 */

type Step = OmniEvent[];
const fake = vi.hoisted(() => ({
  steps: [] as OmniEvent[][],
  requests: [] as StreamRequest[],
}));

vi.mock('../src/context.js', () => ({
  omni: () => ({
    async *stream(req: StreamRequest) {
      fake.requests.push(structuredClone(req));
      const step = fake.steps.shift() ?? [{ type: 'text', delta: 'done' }];
      yield { type: 'start', provider: 'fake', model: 'm' } as OmniEvent;
      yield* step;
      yield { type: 'cost', usd: 0.001, inputTokens: 10, outputTokens: 5, latencyMs: 1 };
      if (!step.some((e) => e.type === 'done'))
        yield { type: 'done', stopReason: 'end_turn' } as OmniEvent;
    },
  }),
  interruptSignal: () => new AbortController().signal,
}));
vi.mock('../src/io.js', async (orig) => ({
  ...(await orig<typeof import('../src/io.js')>()),
  readStdin: async () => '',
}));

const { runAgentCli } = await import('../src/commands/agent.js');

const text = (delta: string): OmniEvent => ({ type: 'text', delta });
const cut = (delta: string): Step => [text(delta), { type: 'done', stopReason: 'max_tokens' }];

describe('omni agent on the shared loop (in process)', () => {
  let dir: string;
  let stdout: string;
  let stderr: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'omni-loop-'));
    writeFileSync(join(dir, 'notes.txt'), 'the answer is 42\n');
    fake.steps = [];
    fake.requests = [];
    stdout = '';
    stderr = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((c: string | Uint8Array) => {
      stdout += String(c);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((c: string | Uint8Array) => {
      stderr += String(c);
      return true;
    });
    process.exitCode = undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('switches to the text protocol, edits a file and continues a cut-off answer', async () => {
    fake.steps = [
      // A small model writes its call as JSON in the answer instead of calling the tool.
      [text('{"name": "read_file", "arguments": {"path": "notes.txt"}}')],
      // From here on the tools go as text: the model answers with a <tool_call> block.
      [
        text(
          'Fixing it.\n<tool_call>\n{"name": "edit_file", "arguments": {"path": "notes.txt", "old_string": "42", "new_string": "43"}}\n</tool_call>',
        ),
      ],
      cut('Changed the answer'),
      [text(' to 43.')],
    ];
    await runAgentCli([], {
      prompt: 'make the answer 43',
      approve: 'auto-edit',
      cwd: dir,
      json: true,
      hooks: false,
    });
    expect(process.exitCode).toBe(0);
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('the answer is 43\n');
    const out = JSON.parse(stdout) as Record<string, unknown>;
    expect(out).toMatchObject({
      ok: true,
      stop: 'done',
      steps: 4,
      model: 'fake/m',
      text: 'Changed the answer to 43.',
      filesChanged: ['notes.txt'],
      usage: { inputTokens: 40, outputTokens: 20 },
    });
    expect((out.tools as { name: string; ok: boolean }[]).map((t) => [t.name, t.ok])).toEqual([
      ['read_file', true],
      ['edit_file', true],
    ]);
    // Native tools on the first request only; then the protocol in the system prompt.
    expect(fake.requests[0]!.tools?.length).toBeGreaterThan(0);
    expect(fake.requests[1]!.tools).toBeUndefined();
    expect(String(fake.requests[1]!.messages[0]!.content)).toContain('<tool_call>');
    expect(String(fake.requests[3]!.messages.at(-1)!.content)).toContain('cut off');
    expect(stderr).toBe('');
  });

  it('stops a model stuck on one call with the shared repeat guard', async () => {
    const read: Step = [
      { type: 'tool_call', id: 'c', name: 'read_file', argsDelta: '{"path":"notes.txt"}' },
      { type: 'done', stopReason: 'tool_use' },
    ];
    fake.steps = Array.from({ length: 8 }, () => read);
    await runAgentCli([], {
      prompt: 'read it',
      approve: 'read-only',
      cwd: dir,
      streamJson: true,
      hooks: false,
    });
    const events = stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { type: string; [k: string]: unknown });
    const result = events.at(-1)!;
    expect(result).toMatchObject({ type: 'result', ok: false, stop: 'error', steps: 6 });
    expect(String(result.error)).toContain('same read_file call 6 times');
    expect(events.filter((e) => e.type === 'step')).toHaveLength(6);
    expect(String(fake.requests[3]!.messages.at(-1)!.content)).toContain(
      'this exact call 3 times in a row',
    );
    expect(process.exitCode).not.toBe(0);
  });
});

const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));

describe.skipIf(!existsSync(CLI))('omni agent end to end with a simulated provider', () => {
  let home: string;
  let project: string;
  let server: Awaited<ReturnType<typeof mockServer>>;
  const chat: { messages: { role: string; content: string }[]; tools?: unknown[] }[] = [];

  const run = (args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], {
        cwd: project,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: home,
          OMNI_HOME: home,
          OMNI_NO_KEYCHAIN: '1',
          OMNI_VAULT_PASSWORD: 'test-master-pw',
          NO_COLOR: '1',
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('close', (code) => resolve({ code, stdout, stderr }));
      child.stdin.end('');
    });

  const call = (id: string, name: string, args: Record<string, unknown>) => [
    {
      data: {
        id: 'x',
        object: 'chat.completion.chunk',
        model: 'm',
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id,
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            },
          },
        ],
      },
    },
    {
      data: {
        id: 'x',
        object: 'chat.completion.chunk',
        model: 'm',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      },
    },
    '[DONE]',
  ];
  const say = (content: string, finish = 'stop') => [
    {
      data: {
        id: 'x',
        object: 'chat.completion.chunk',
        model: 'm',
        choices: [{ index: 0, delta: { content } }],
      },
    },
    {
      data: {
        id: 'x',
        object: 'chat.completion.chunk',
        model: 'm',
        choices: [{ index: 0, delta: {}, finish_reason: finish }],
      },
    },
    '[DONE]',
  ];

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'omni-loop-home-'));
    project = mkdtempSync(join(tmpdir(), 'omni-loop-proj-'));
    writeFileSync(join(project, 'price.ts'), 'export const price = 10;\n');
    const script = [
      call('c1', 'read_file', { path: 'price.ts' }),
      call('c2', 'edit_file', { path: 'price.ts', old_string: '10', new_string: '12' }),
      say('Raised the price', 'length'),
      say(' to 12.'),
    ];
    server = await mockServer((req, res) => {
      if (!req.url.includes('chat/completions')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'm' }] }));
        return;
      }
      chat.push(JSON.parse(req.body) as (typeof chat)[number]);
      sse(res, script.shift() ?? say('nothing left'));
    });
    const add = await run([
      'providers',
      'add-custom',
      '--id',
      'fake',
      '--base-url',
      server.url,
      '--no-auth',
      '--local',
    ]);
    if (add.code !== 0) throw new Error(`add-custom failed: ${add.stderr}`);
  });
  afterAll(async () => {
    await server?.close();
  });

  it('edits a file at auto-edit and streams the events as NDJSON', async () => {
    const r = await run([
      'agent',
      '-p',
      'raise the price to 12',
      '-m',
      'fake/m',
      '--approve',
      'auto-edit',
      '--stream-json',
    ]);
    expect(r.code).toBe(0);
    expect(readFileSync(join(project, 'price.ts'), 'utf8')).toBe('export const price = 12;\n');
    const events = r.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { type: string; [k: string]: unknown });
    expect(events[0]).toMatchObject({ type: 'start', approve: 'auto-edit' });
    expect(events.filter((e) => e.type === 'tool_call').map((e) => e.name)).toEqual([
      'read_file',
      'edit_file',
    ]);
    expect(events).toContainEqual({ type: 'file_changed', path: 'price.ts' });
    expect(events).toContainEqual({
      type: 'notice',
      message: 'the answer hit the output limit: continuing',
    });
    expect(events.at(-1)).toMatchObject({
      type: 'result',
      ok: true,
      stop: 'done',
      steps: 4,
      text: 'Raised the price to 12.',
      filesChanged: ['price.ts'],
    });
    // The edit's result went back to the model as a tool message, then the continuation.
    expect(JSON.stringify(chat[2]!.messages)).toContain('price.ts');
    expect(chat[3]!.messages.at(-1)!.content).toContain('cut off by the output limit');
  });
});
