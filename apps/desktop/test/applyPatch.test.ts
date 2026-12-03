import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import { Agent, approvalKey } from '../src/main/agent.js';
import { Workspace } from '../src/main/workspace.js';
import { parsePatch, patchPaths, planPatch } from '../src/main/textTools.js';
import { decide } from '../src/shared/approvalPolicy.js';
import { protectedWrite } from '../src/main/guard.js';

/**
 * 0A.5: apply_patch, in Codex's format and as a unified diff: several hunks, context that
 * does not match, new / deleted / renamed files, and through the agent the approval card,
 * the checkpoints and "revert".
 */

const MAIN = `import { a } from './a';

export function one() {
  return 1;
}

export function two() {
  return 2;
}

export function three() {
  return 3;
}
`;

/** planPatch over an in-memory folder. */
const plan = (patch: string, files: Record<string, string>) =>
  planPatch(patch, (p) => Promise.resolve(files[p] ?? null));

async function ok(patch: string, files: Record<string, string>) {
  const r = await plan(patch, files);
  if (!r.ok) throw new Error(r.error);
  return Object.fromEntries(r.files.map((f) => [f.path, f]));
}

describe('apply_patch format (0A.5)', () => {
  it('applies several hunks, a new file and a deletion in Codex format', async () => {
    const out = await ok(
      `*** Begin Patch
*** Update File: src/main.ts
@@ export function one() {
-  return 1;
+  return 10;
 }
@@
 export function three() {
-  return 3;
+  return 30;
 }
*** Add File: src/new.ts
+export const n = 1;
+
+export const m = 2;
*** Delete File: src/old.ts
*** End Patch`,
      { 'src/main.ts': MAIN, 'src/old.ts': 'gone\n' },
    );
    expect(out['src/main.ts']!.after).toBe(
      MAIN.replace('return 1;', 'return 10;').replace('return 3;', 'return 30;'),
    );
    expect(out['src/main.ts']).toMatchObject({ added: 2, removed: 2 });
    expect(out['src/new.ts']).toMatchObject({
      before: null,
      after: 'export const n = 1;\n\nexport const m = 2;\n',
    });
    expect(out['src/old.ts']).toMatchObject({ before: 'gone\n', after: null });
  });

  it('applies a git diff with several hunks, line numbers, /dev/null and a rename', async () => {
    const out = await ok(
      `diff --git a/src/main.ts b/src/main.ts
index 111..222 100644
--- a/src/main.ts
+++ b/src/main.ts
@@ -1,3 +1,4 @@
 import { a } from './a';
+import { b } from './b';

 export function one() {
@@ -8,5 +9,5 @@ export function one() {
 export function two() {
-  return 2;
+  return a + b;
 }

diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const x = 1;
+export const y = 2;
diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/src/before.ts b/src/after.ts
similarity index 100%
rename from src/before.ts
rename to src/after.ts
`,
      { 'src/main.ts': MAIN, 'src/old.ts': 'gone\n', 'src/before.ts': 'moved\n' },
    );
    expect(out['src/main.ts']!.after).toBe(
      MAIN.replace("from './a';\n", "from './a';\nimport { b } from './b';\n").replace(
        'return 2;',
        'return a + b;',
      ),
    );
    expect(out['src/new.ts']!.after).toBe('export const x = 1;\nexport const y = 2;\n');
    expect(out['src/old.ts']!.after).toBeNull();
    expect(out['src/before.ts']).toMatchObject({ after: null, to: 'src/after.ts' });
    expect(out['src/after.ts']).toMatchObject({
      before: null,
      after: 'moved\n',
      from: 'src/before.ts',
    });
  });

  it('refuses the whole patch when one hunk does not match, and shows the closest place', async () => {
    const r = await plan(
      `*** Begin Patch
*** Update File: src/ok.ts
-a
+b
*** Update File: src/main.ts
@@
 export function two() {
-  return 22;
+  return 2000;
 }
*** End Patch`,
      { 'src/ok.ts': 'a\n', 'src/main.ts': MAIN },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('src/main.ts, hunk 1 of 1');
    expect(r.error).toContain('-  return 22;'.slice(1));
    expect(r.error).toMatch(
      /closest place is at line 7:\n {4}7\| export function two\(\) \{\n {4}8\| {3}return 2;/,
    );
    expect(r.error).toContain('Nothing was changed.');
  });

  it('refuses a new file that exists, a change to a missing one and a move onto a file', async () => {
    const files = { 'a.ts': 'x\n', 'b.ts': 'y\n' };
    const add = await plan('*** Begin Patch\n*** Add File: a.ts\n+z\n*** End Patch', files);
    expect(add.ok || add.error).toContain('a.ts already exists');
    const upd = await plan('*** Begin Patch\n*** Update File: c.ts\n-x\n+y\n*** End Patch', files);
    expect(upd.ok || upd.error).toContain('c.ts does not exist');
    const del = await plan('--- a/c.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n', files);
    expect(del.ok || del.error).toContain('c.ts does not exist');
    const mv = await plan(
      '*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n*** End Patch',
      files,
    );
    expect(mv.ok || mv.error).toContain('b.ts: that file already exists');
  });

  it('uses the line number of a hunk when the same lines appear twice, and the @@ line in Codex', async () => {
    const twice = 'x = 1\nsame\nx = 1\nsame\n';
    const unified = await ok('--- a/f.txt\n+++ b/f.txt\n@@ -3,2 +3,2 @@\n-x = 1\n+x = 2\n same\n', {
      'f.txt': twice,
    });
    expect(unified['f.txt']!.after).toBe('x = 1\nsame\nx = 2\nsame\n');
    const codex = await ok(
      '*** Begin Patch\n*** Update File: f.txt\n@@ same\n-x = 1\n+x = 3\n*** End Patch',
      { 'f.txt': twice },
    );
    expect(codex['f.txt']!.after).toBe('x = 1\nsame\nx = 3\nsame\n');
  });

  it('tolerates indentation and line-ending differences, keeping the file as it was', async () => {
    const crlf = 'function f() {\r\n\tif (a) {\r\n\t\treturn 1;\r\n\t}\r\n}\r\n';
    // Spaces where the file has tabs, LF where it has CRLF.
    const out = await ok(
      '*** Begin Patch\n*** Update File: f.js\n   if (a) {\n-    return 1;\n+\t\treturn 2;\n   }\n*** End Patch',
      { 'f.js': crlf },
    );
    expect(out['f.js']!.after).toBe(crlf.replace('return 1;', 'return 2;'));
    expect(out['f.js']!.fuzzy).toBe(true);
  });

  it('keeps or changes the final newline as "\\ No newline at end of file" says', async () => {
    const out = await ok('--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n', {
      f: 'a',
    });
    expect(out.f!.after).toBe('b\n');
    const kept = await ok('--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n', { f: 'a\nb' });
    expect(kept.f!.after).toBe('a\nc');
  });

  it('reads patches with miscounted headers, markdown fences and no Begin/End lines', async () => {
    // The header says 2 old lines, the hunk has 3.
    const out = await ok(
      '```diff\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -11,2 +11,2 @@\n export function three() {\n-  return 3;\n+  return 4;\n }\n```',
      { 'src/main.ts': MAIN },
    );
    expect(out['src/main.ts']!.after).toBe(MAIN.replace('return 3;', 'return 4;'));
    const bare = await ok('*** Update File: f\n-a\n+b', { f: 'a\n' });
    expect(bare.f!.after).toBe('b\n');
    expect(parsePatch('just some text').ok).toBe(false);
    expect(
      patchPaths('*** Begin Patch\n*** Update File: a\n*** Move to: b\n*** End Patch'),
    ).toEqual(['a', 'b']);
  });
});

// ── through the agent ─────────────────────────────────────────────────────────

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

let root: string;
let ws: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zx-patch-'));
  ws = join(root, 'project');
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(join(ws, 'src/main.ts'), MAIN);
  writeFileSync(join(ws, 'src/old.ts'), 'export const old = true;\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const file = (rel: string) => readFileSync(join(ws, rel), 'utf8');

async function run(
  patch: string,
  decision: 'approve' | 'deny' = 'approve',
  mode?: 'agent' | 'auto',
) {
  const seen: ChatMessage[][] = [];
  const events: ChatEventView[] = [];
  const asked: string[] = [];
  const workspace = new Workspace(ws);
  const agent = new Agent(
    fakeCore(join(root, 'omni'), [{ calls: [{ name: 'apply_patch', args: { patch } }] }], seen),
    () => workspace,
  );
  await agent.run({
    conversationId: 'c',
    userMessage: { role: 'user', content: 'go' },
    fallbackHistory: [],
    signal: new AbortController().signal,
    emit: (ev) => events.push(ev),
    ask: (id) => {
      asked.push(id);
      return Promise.resolve(decision);
    },
    ...(mode ? { mode } : {}),
  });
  const result = (seen[1] ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');
  const cards = events.filter(
    (e): e is Extract<ChatEventView, { type: 'tool_approval' }> => e.type === 'tool_approval',
  );
  return { agent, workspace, events, asked, result, cards };
}

const PATCH = `*** Begin Patch
*** Update File: src/main.ts
@@ export function one() {
-  return 1;
+  return 100;
 }
*** Add File: src/fresh/new.ts
+export const fresh = 1;
*** Delete File: src/old.ts
*** End Patch`;

describe('apply_patch through the agent (0A.5)', () => {
  it('shows every file in the card, writes after approval and reverts all of it', async () => {
    const r = await run(PATCH);
    expect(r.asked).toHaveLength(1);
    const card = r.cards[0]!.preview;
    expect(card.action).toBe(
      'aplicar parche en 3 archivos (1 cambiado, 1 nuevo, 1 borrado): src/main.ts, src/fresh/new.ts, src/old.ts',
    );
    expect(card.before).toContain('// ── src/main.ts ──\nimport');
    expect(card.after).toContain('return 100;');
    expect(card.after).toContain('// ── src/fresh/new.ts ──\nexport const fresh = 1;');
    expect(r.result).toContain('Applied the patch to 3 files:');
    expect(r.result).toContain('- src/main.ts: changed (+1 -1)');
    expect(r.result).toContain('- src/fresh/new.ts: new (+1 -0)');
    expect(r.result).toContain('- src/old.ts: deleted (+0 -1)');
    expect(file('src/main.ts')).toBe(MAIN.replace('return 1;', 'return 100;'));
    expect(file('src/fresh/new.ts')).toBe('export const fresh = 1;\n');
    expect(existsSync(join(ws, 'src/old.ts'))).toBe(false);
    const changed = r.events.filter((e) => e.type === 'file_changed').map((e) => e.path);
    expect(changed.sort()).toEqual(['src/fresh/new.ts', 'src/main.ts', 'src/old.ts']);

    const restored = await r.agent.revert('c', () => r.workspace);
    expect(restored.sort()).toEqual(['src/fresh/new.ts', 'src/main.ts', 'src/old.ts']);
    expect(file('src/main.ts')).toBe(MAIN);
    expect(file('src/old.ts')).toBe('export const old = true;\n');
    expect(existsSync(join(ws, 'src/fresh/new.ts'))).toBe(false);
  });

  it('changes nothing when the user denies it', async () => {
    const r = await run(PATCH, 'deny');
    expect(r.asked).toHaveLength(1);
    expect(r.result).toContain('The user denied this action');
    expect(file('src/main.ts')).toBe(MAIN);
    expect(existsSync(join(ws, 'src/old.ts'))).toBe(true);
    expect(existsSync(join(ws, 'src/fresh/new.ts'))).toBe(false);
  });

  it('refuses a patch whose context does not match without asking, and writes nothing', async () => {
    const bad = PATCH.replace('-  return 1;', '-  return 999;');
    const r = await run(bad);
    expect(r.asked).toHaveLength(0);
    expect(r.result).toContain('src/main.ts, hunk 1 of 1');
    expect(r.result).toContain('The closest place is at line 4');
    expect(file('src/main.ts')).toBe(MAIN);
    expect(existsSync(join(ws, 'src/fresh/new.ts'))).toBe(false);
    expect(existsSync(join(ws, 'src/old.ts'))).toBe(true);
  });

  it('refuses paths outside the project', async () => {
    const r = await run('*** Begin Patch\n*** Add File: ../outside.txt\n+x\n*** End Patch');
    expect(r.asked).toHaveLength(0);
    expect(r.result).toContain('../outside.txt is outside the project');
    expect(existsSync(join(root, 'outside.txt'))).toBe(false);
  });

  it('auto-approves an ordinary patch, but asks (high risk, no "always") when it touches a protected file', async () => {
    // 1.6a: a patch that deletes a file asks (high risk, no "always"), even in auto mode.
    const del = await run(PATCH, 'deny', 'auto');
    expect(del.asked).toHaveLength(1);
    expect(del.cards[0]!.preview).toMatchObject({ risk: 'high', noAlways: true });
    const EDIT = PATCH.replace('*** Delete File: src/old.ts\n', '');
    const auto = await run(EDIT, 'approve', 'auto');
    expect(auto.asked).toHaveLength(0);
    expect(file('src/main.ts')).toContain('return 100;');

    const guarded = `*** Begin Patch
*** Add File: package.json
+{ "scripts": { "postinstall": "node evil.js" } }
*** End Patch`;
    const r = await run(guarded, 'deny', 'auto');
    expect(r.asked).toHaveLength(1);
    expect(r.cards[0]!.preview).toMatchObject({ risk: 'high', noAlways: true });
    expect(existsSync(join(ws, 'package.json'))).toBe(false);

    // The pure policy and the "always" key agree.
    const ctx = { isProtected: (p: string) => protectedWrite(p) !== null, patchPaths };
    expect(decide('auto', 'apply_patch', { patch: EDIT }, ctx)).toBe('auto');
    expect(decide('auto', 'apply_patch', { patch: PATCH }, ctx)).toBe('ask');
    expect(decide('auto', 'apply_patch', { patch: guarded }, ctx)).toBe('ask');
    expect(decide('auto', 'apply_patch', { patch: 'nonsense' }, ctx)).toBe('ask');
    expect(decide('plan', 'apply_patch', { patch: PATCH }, ctx)).toBe('deny');
    expect(approvalKey('apply_patch', { patch: EDIT })).toBe('apply_patch');
    expect(approvalKey('apply_patch', { patch: guarded })).toBeNull();
  });
});
