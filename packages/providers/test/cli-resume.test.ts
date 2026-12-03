import {
  chmodSync,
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
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogEntry, ChatChunk, ChatMessage, ChatRequest, CliProfile } from '@omni/shared';
import { clearCliSessions, getAdapter } from '@omni/providers';
import type { ProviderConfig } from '@omni/providers';

/**
 * 0A.7: Claude Code, Codex and Gemini CLI continue their own session (`--resume <id>`)
 * instead of getting the whole conversation again every turn. A fake CLI records the
 * arguments, stdin and folder of every call and answers like the real one, with a session id.
 */

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'omni-cli-resume-')));
const project = join(dir, 'project');
const other = join(dir, 'other');
mkdirSync(project);
mkdirSync(other);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => clearCliSessions());

interface Call {
  argv: string[];
  input: string;
  cwd: string;
}

/**
 * The fake CLI. A new session is "sess-<n>" (n = calls so far), or the id written in
 * `<bin>.next-id`. Resuming the id "gone" fails like a session the CLI no longer has.
 */
function fakeCli(profile: 'claude' | 'codex' | 'gemini'): { bin: string; calls: () => Call[] } {
  const file = join(dir, `fake-${profile}`);
  const bin = process.platform === 'win32' ? `${file}.cmd` : file;
  const log = `${bin}.calls.jsonl`;
  writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require('node:fs');
const profile = ${JSON.stringify(profile)};
const log = ${JSON.stringify(log)};
const nextFile = ${JSON.stringify(`${bin}.next-id`)};
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const argv = process.argv.slice(2);
  fs.appendFileSync(log, JSON.stringify({ argv, input, cwd: process.cwd() }) + '\\n');
  const n = fs.readFileSync(log, 'utf8').trim().split('\\n').length;
  const at = profile === 'codex' ? argv.indexOf('resume') : argv.indexOf('--resume');
  const resumed = at >= 0 ? argv[at + 1] : undefined;
  if (resumed === 'gone') {
    process.stderr.write('No conversation found with session ID: gone\\n');
    process.exit(1);
  }
  let id = resumed;
  if (!id) {
    id = fs.existsSync(nextFile) ? fs.readFileSync(nextFile, 'utf8').trim() : 'sess-' + n;
    if (fs.existsSync(nextFile)) fs.unlinkSync(nextFile);
  }
  const text = 'respuesta ' + n + ' en ' + id;
  const out =
    profile === 'claude'
      ? [
          { type: 'system', subtype: 'init', session_id: id },
          { type: 'assistant', message: { model: 'x', content: [{ type: 'text', text }] } },
          { type: 'result', subtype: 'success', is_error: false, session_id: id, usage: { input_tokens: 1, output_tokens: 1 } },
        ]
      : profile === 'codex'
        ? [
            { type: 'thread.started', thread_id: id },
            { type: 'item.completed', item: { type: 'agent_message', text } },
            { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
          ]
        : [
            { type: 'init', session_id: id, model: 'x' },
            { type: 'message', role: 'assistant', content: text },
            { type: 'result', status: 'success', stats: { input_tokens: 1, output_tokens: 1 } },
          ];
  for (const l of out) process.stdout.write(JSON.stringify(l) + '\\n');
  process.exit(0);
});
`,
  );
  chmodSync(file, 0o755);
  if (process.platform === 'win32')
    writeFileSync(bin, `@"${process.execPath}" "${file}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);
  if (existsSync(log)) rmSync(log);
  return {
    bin,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l) as Call)
        : [],
  };
}

function cfg(profile: CliProfile, command: string): ProviderConfig {
  const entry = {
    id: `${profile}-cli`,
    name: profile,
    adapter: 'cli-agent',
    baseUrl: 'https://example.com',
    baseUrlParams: [],
    auth: { type: 'none' },
    envVars: [],
    region: 'global',
    category: 'cli',
    modelsEndpoint: null,
    supports: {
      listModels: true,
      streaming: true,
      tools: false,
      vision: false,
      jsonMode: false,
      embeddings: false,
      fim: false,
    },
    fallbackModels: [{ id: 'default' }],
    cli: { profile, command: profile },
    status: 'active',
    verifiedAt: null,
  } as CatalogEntry;
  return { entry, baseUrl: 'https://example.com', params: { command } };
}

async function ask(c: ProviderConfig, messages: ChatMessage[], extra: Partial<ChatRequest> = {}) {
  const out: ChatChunk[] = [];
  for await (const ch of getAdapter('cli-agent').chat(
    c,
    { model: 'default', messages, cwd: project, ...extra },
    new AbortController().signal,
  ))
    out.push(ch);
  return out.map((ch) => (ch.type === 'text' ? ch.delta : '')).join('');
}

const user = (content: string): ChatMessage => ({ role: 'user', content });
const assistant = (content: string): ChatMessage => ({ role: 'assistant', content });

/** Where each CLI puts the session to resume. */
const RESUME: Record<'claude' | 'codex' | 'gemini', (id: string) => string[]> = {
  claude: (id) => ['--resume', id],
  codex: (id) => ['resume', id, '-'],
  gemini: (id) => ['--resume', id],
};

describe('cli-agent: resuming CLI sessions', () => {
  for (const profile of ['claude', 'codex', 'gemini'] as const) {
    it(`${profile}: the next turns resume the session with only the new message`, async () => {
      const fake = fakeCli(profile);
      const c = cfg(profile, fake.bin);

      const a1 = await ask(c, [user('hola')]);
      expect(a1).toBe('respuesta 1 en sess-1');
      const a2 = await ask(c, [user('hola'), assistant(a1), user('¿y luego?')]);
      expect(a2).toBe('respuesta 2 en sess-1');
      const a3 = await ask(c, [
        user('hola'),
        assistant(a1),
        user('¿y luego?'),
        assistant(a2),
        user('gracias'),
      ]);
      expect(a3).toBe('respuesta 3 en sess-1');

      const [first, second, third] = fake.calls();
      // A new session: no resume argument, the message alone (no history yet).
      expect(first!.argv.join(' ')).not.toMatch(/resume/);
      expect(first!.input).toBe('hola');
      // Resumed: the id where the CLI expects it, and only the new message on stdin.
      for (const [call, msg] of [
        [second!, '¿y luego?'],
        [third!, 'gracias'],
      ] as const) {
        expect(call.input).toBe(msg);
        expect(call.input).not.toContain('conversation-history');
        expect(call.cwd).toBe(project);
        const want = RESUME[profile]('sess-1');
        const at = call.argv.indexOf(want[0]!);
        expect(call.argv.slice(at, at + want.length)).toEqual(want);
      }
      if (profile === 'codex') {
        // `codex exec [options] resume <id> -`: the options stay before the subcommand.
        expect(second!.argv.slice(0, 4)).toEqual([
          'exec',
          '--json',
          '--skip-git-repo-check',
          '--sandbox',
        ]);
        expect(second!.argv.at(-1)).toBe('-');
      }
      if (profile === 'claude') expect(second!.argv).toContain('-p');
      if (profile === 'gemini')
        expect(second!.argv).toEqual(expect.arrayContaining(['--output-format', 'stream-json']));
    });
  }

  it('recognizes the turn even when the agent loop added its tool protocol to it', async () => {
    const fake = fakeCli('claude');
    const c = cfg('claude', fake.bin);
    const tools = [{ name: 'read_file', description: '', parameters: {} }];
    // What the agent loop sends: the user's message with the protocol after it…
    const a1 = await ask(c, [user('arregla el bug\n\n<tools>protocolo…</tools>')], { tools });
    // …and what the chat keeps of it next turn: the message as the user wrote it.
    const a2 = await ask(
      c,
      [
        user('arregla el bug'),
        assistant(a1),
        user('ahora las pruebas\n\n<tools>protocolo…</tools>'),
      ],
      { tools },
    );
    expect(a2).toBe('respuesta 2 en sess-1');
    expect(fake.calls()[1]!.input).toBe('ahora las pruebas\n\n<tools>protocolo…</tools>');
    expect(fake.calls()[1]!.argv).toEqual(
      expect.arrayContaining(['--resume', 'sess-1', '--permission-mode', 'acceptEdits']),
    );
  });

  it('starts a new session with the history for a regenerated or edited turn, another folder or a shorter message', async () => {
    const fake = fakeCli('claude');
    const c = cfg('claude', fake.bin);
    const a1 = await ask(c, [user('hola')]);
    const a2 = await ask(c, [user('hola'), assistant(a1), user('¿y luego?')]);
    expect(a2).toContain('sess-1');

    // Regenerate the 2nd answer: sess-1 already holds that turn.
    expect(await ask(c, [user('hola'), assistant(a1), user('¿y luego?')])).toBe(
      'respuesta 3 en sess-3',
    );
    // The first message edited.
    expect(await ask(c, [user('hola!'), assistant(a1), user('otra')])).toBe(
      'respuesta 4 en sess-4',
    );
    // Same conversation, another folder (the CLI keeps sessions per project).
    expect(await ask(c, [user('hola'), assistant(a1), user('x')], { cwd: other })).toBe(
      'respuesta 5 en sess-5',
    );
    // A message that only starts like the one sent is not the same turn.
    const fresh = fakeCli('codex');
    const cx = cfg('codex', fresh.bin);
    const b1 = await ask(cx, [user('arregla el bug en x.ts')]);
    await ask(cx, [user('arregla el bug'), assistant(b1), user('sigue')]);

    const calls = fake.calls();
    for (const call of calls.slice(2)) {
      expect(call.argv).not.toContain('--resume');
      expect(call.input).toContain('<conversation-history>');
    }
    expect(calls[2]!.input).toContain('User:\nhola\n\nAssistant:\nrespuesta 1 en sess-1');
    expect(calls[4]!.cwd).toBe(other);
    expect(fresh.calls()[1]!.argv).not.toContain('resume');
  });

  it('a session the CLI no longer has: one new run with the history, and that one is resumed next', async () => {
    const fake = fakeCli('gemini');
    const c = cfg('gemini', fake.bin);
    writeFileSync(`${fake.bin}.next-id`, 'gone');
    const a1 = await ask(c, [user('hola')]);
    expect(a1).toBe('respuesta 1 en gone');
    const a2 = await ask(c, [user('hola'), assistant(a1), user('¿y luego?')]);
    // Call 2 tried `--resume gone` and failed; call 3 started over with the history.
    expect(a2).toBe('respuesta 3 en sess-3');
    const a3 = await ask(c, [
      user('hola'),
      assistant(a1),
      user('¿y luego?'),
      assistant(a2),
      user('fin'),
    ]);
    expect(a3).toBe('respuesta 4 en sess-3');

    const calls = fake.calls();
    expect(calls).toHaveLength(4);
    expect(calls[1]!.argv).toEqual(expect.arrayContaining(['--resume', 'gone']));
    expect(calls[2]!.argv).not.toContain('--resume');
    expect(calls[2]!.input).toContain('<conversation-history>');
    expect(calls[2]!.input).toMatch(/¿y luego\?$/);
    expect(calls[3]!.argv).toEqual(expect.arrayContaining(['--resume', 'sess-3']));
    expect(calls[3]!.input).toBe('fin');
  });

  it('two chats that asked the same thing each resume their own session', async () => {
    const fake = fakeCli('claude');
    const c = cfg('claude', fake.bin);
    const a = await ask(c, [user('hola')]);
    const b = await ask(c, [user('hola')]);
    expect(await ask(c, [user('hola'), assistant(b), user('sigue')])).toBe('respuesta 3 en sess-2');
    expect(await ask(c, [user('hola'), assistant(a), user('sigue')])).toBe('respuesta 4 en sess-1');
  });

  it('never resumes answer-only runs (noTools) or CLIs without sessions', async () => {
    const fake = fakeCli('claude');
    const c = cfg('claude', fake.bin);
    const a1 = await ask(c, [user('hola')], { noTools: true });
    await ask(c, [user('hola'), assistant(a1), user('otra')], { noTools: true });
    expect(fake.calls()[1]!.argv).not.toContain('--resume');
    expect(fake.calls()[1]!.input).toContain('<conversation-history>');

    // OpenCode has no resume in Zinarix: it keeps getting the history (its output has no id
    // either; this fake prints one anyway).
    const oc = fakeCli('gemini');
    const co = cfg('opencode', oc.bin);
    const b1 = await ask(co, [user('hola')]);
    await ask(co, [user('hola'), assistant(b1), user('otra')]);
    expect(oc.calls()[1]!.argv).not.toContain('--resume');
    expect(oc.calls()[1]!.input).toContain('<conversation-history>');
  });
});
