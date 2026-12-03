import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import {
  GOAL_DEFAULTS,
  goalPrompt,
  goalSummary,
  testGoalChecks,
  testRunLabel,
  type GoalSpec,
  type GoalTestRun,
  type TestBaseline,
} from '../src/shared/agentKit.js';
import { summarize, type TestEvent, type TestResult } from '../src/shared/testing.js';
import { Agent, type GoalTestRunner } from '../src/main/agent.js';
import { TestManager } from '../src/main/testing.js';
import { Workspace } from '../src/main/workspace.js';

/** Fase 1.7b: "Hasta que pasen las pruebas": a goal whose check is the Test Explorer's tests. */

const TESTS_GOAL: GoalSpec = {
  condition: 'que pasen todas las pruebas del proyecto',
  commands: [],
  tests: true,
  ...GOAL_DEFAULTS,
};

const res = (fullName: string, status: TestResult['status'], message?: string): TestResult => ({
  file: 'suma.test.ts',
  fullName,
  status,
  ...(message ? { message } : {}),
});
const runOf = (results: TestResult[], extra: Partial<GoalTestRun> = {}): GoalTestRun => ({
  framework: 'vitest',
  cwd: '',
  summary: summarize('vitest', '', results, 10),
  ms: 10,
  ...extra,
});

describe('the tests as goal checks', () => {
  it('passes when every test passes, and says the counts', () => {
    const base: TestBaseline = new Map();
    const [c] = testGoalChecks([runOf([res('a', 'passed'), res('b', 'passed')])], base, 0);
    expect(c).toMatchObject({ command: 'pruebas (vitest)', code: 0 });
    expect(c!.output).toBe('2 pasan · 0 fallan · 0 se saltan');
    // Round 0 takes the baseline.
    expect(base.get('vitest:')).toEqual({ total: 2, skipped: 0 });
  });

  it('a failing test fails the check, with its name and message for the model', () => {
    const [c] = testGoalChecks(
      [runOf([res('suma > suma 2 y 3', 'failed', 'expected 0 to be 5'), res('b', 'passed')])],
      new Map(),
      0,
    );
    expect(c!.code).toBe(1);
    expect(c!.output).toContain('1 passed, 1 failed');
    expect(c!.output).toContain('✗ suma > suma 2 y 3');
    expect(c!.output).toContain('expected 0 to be 5');
  });

  it('a runner that cannot run, a run error or no test at all fail too', () => {
    const checks = testGoalChecks(
      [
        { framework: 'jest', cwd: 'web', problem: 'No encontré jest en node_modules.', ms: 0 },
        runOf([], { cwd: 'api' }),
        {
          framework: 'pytest',
          cwd: 'py',
          summary: summarize('pytest', 'py', [], 5, 'Cancelado.'),
          timedOut: true,
          ms: 5,
        },
      ],
      new Map(),
      0,
    );
    expect(checks.map((c) => c.code)).toEqual([1, 1, 1]);
    expect(checks[0]).toMatchObject({ command: 'pruebas (jest · web)' });
    expect(checks[0]!.output).toContain('No encontré jest');
    expect(checks[1]!.output).toContain('No corrió ninguna prueba');
    expect(checks[2]).toMatchObject({ timedOut: true, output: 'Cancelado.' });
  });

  it('deleting or skipping a broken test does not meet the goal', () => {
    const base: TestBaseline = new Map();
    testGoalChecks([runOf([res('a', 'passed'), res('b', 'failed', 'x')])], base, 0);
    const [fewer] = testGoalChecks([runOf([res('a', 'passed')])], base, 1);
    expect(fewer!.code).toBe(1);
    expect(fewer!.output).toContain('Hay menos pruebas que al empezar (2 → 1)');
    const [skipped] = testGoalChecks([runOf([res('a', 'passed'), res('b', 'skipped')])], base, 1);
    expect(skipped!.code).toBe(1);
    expect(skipped!.output).toContain('Hay más pruebas saltadas que al empezar (0 → 1)');
    // Fixing it (and adding a test) is fine; later rounds never move the baseline.
    const [fixed] = testGoalChecks(
      [runOf([res('a', 'passed'), res('b', 'passed'), res('c', 'passed')])],
      base,
      2,
    );
    expect(fixed!.code).toBe(0);
    expect(base.get('vitest:')).toEqual({ total: 2, skipped: 0 });
  });

  it('the prompt and the end say it is about the project tests', () => {
    const p = goalPrompt(TESTS_GOAL);
    expect(p).toContain('ALL the tests of the project');
    expect(p).toContain('there must not be fewer tests, nor more skipped ones');
    expect(p).not.toContain('all of them must exit with code 0');
    expect(goalSummary(TESTS_GOAL, { met: true, round: 2 })).toBe(
      '✅ Meta cumplida en la vuelta 2 de 5: pasan las pruebas del proyecto.',
    );
    // With commands too, both are listed.
    expect(goalPrompt({ ...TESTS_GOAL, commands: ['pnpm lint'] })).toContain('also runs');
    expect(testRunLabel({ framework: 'pytest', cwd: 'api' })).toBe('pruebas (pytest · api)');
  });
});

// ---------------- In the real agent loop: a simulated model, a real Vitest project ----------------

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

interface Step {
  text?: string;
  calls?: { name: string; args: Record<string, unknown> }[];
}

function fakeCore(home: string, steps: Step[], seen: ChatMessage[][]) {
  let n = 0;
  return {
    paths: { home },
    resolveModel: () => ({ provider: 'a', model: 'agent' }),
    provider: (id: string) => ({
      id,
      name: id.toUpperCase(),
      adapter: 'openai-compatible',
      category: 'cloud',
      supports: { tools: true },
      fallbackModels: [],
    }),
    models: { find: () => undefined, list: async () => ({ models: [] }) },
    connectedProviders: async () => [],
    providerConfig: async (id: string) => ({ id }),
    async *stream(req: { messages: ChatMessage[] }) {
      seen.push(structuredClone(req.messages));
      const s = steps.shift() ?? { text: 'listo' };
      yield { type: 'start', provider: 'a', model: 'agent' };
      if (s.text) yield { type: 'text', delta: s.text };
      for (const c of s.calls ?? [])
        yield { type: 'tool_call', id: `k${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'cost', usd: 0.01, inputTokens: 10, outputTokens: 10, latencyMs: 1 };
      yield { type: 'done', stopReason: s.calls ? 'tool_use' : 'end_turn' };
    },
  } as unknown as OmniCore;
}

const BROKEN = 'export const suma = (a: number, b: number): number => 0;\n';
const FIXED = 'export const suma = (a: number, b: number): number => a + b;\n';
const TEST = [
  "import { describe, expect, it } from 'vitest';",
  "import { suma } from './suma';",
  "describe('suma', () => {",
  "  it('suma 2 y 3', () => expect(suma(2, 3)).toBe(5));",
  "  it('suma con cero', () => expect(suma(0, 0)).toBe(0));",
  '});',
  '',
].join('\n');
const SKIPPED = TEST.replace("it('suma 2 y 3'", "it.skip('suma 2 y 3'");

describe('"Hasta que pasen las pruebas" in the agent loop', () => {
  let root: string;
  let home: string;
  beforeEach(() => {
    // The real path: Vitest reports files by it and results are matched by path.
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'zx-until-')));
    home = mkdtempSync(join(tmpdir(), 'zx-until-home-'));
    symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'), 'junction');
    writeFileSync(join(root, 'package.json'), '{"type":"module","devDependencies":{"vitest":"*"}}');
    writeFileSync(join(root, 'suma.ts'), BROKEN);
    writeFileSync(join(root, 'suma.test.ts'), TEST);
  });
  afterEach(() => {
    // Remove the link itself first: never walk into the repo's node_modules.
    const link = join(root, 'node_modules');
    try {
      unlinkSync(link);
    } catch {
      rmdirSync(link);
    }
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  async function run(steps: Step[], tests?: () => GoalTestRunner | undefined) {
    const seen: ChatMessage[][] = [];
    const workspace = new Workspace(root);
    const agent = new Agent(fakeCore(home, steps, seen), () => workspace);
    const events: ChatEventView[] = [];
    const answer = await agent.run({
      conversationId: 'conv-1',
      turn: 'req-1',
      model: 'a/agent',
      mode: 'auto',
      userMessage: { role: 'user', content: goalPrompt(TESTS_GOAL) },
      fallbackHistory: [],
      signal: new AbortController().signal,
      emit: (ev) => events.push(ev),
      ask: () => Promise.resolve('approve'),
      goal: TESTS_GOAL,
      ...(tests ? { scope: { workspace: () => workspace, tests } } : {}),
    });
    const results = events.filter(
      (e): e is Extract<ChatEventView, { type: 'tool_result' }> => e.type === 'tool_result',
    );
    const summaries = events
      .filter(
        (e): e is Extract<ChatEventView, { type: 'tool_call' }> =>
          e.type === 'tool_call' && e.name === 'goal_check',
      )
      .map((c) => results.find((r) => r.id === c.id)?.summary);
    return { answer, events, seen, summaries };
  }
  const write = (path: string, content: string): Step => ({
    calls: [{ name: 'write_file', args: { path, content } }],
  });
  const lastUser = (msgs: ChatMessage[]) =>
    String([...msgs].reverse().find((m) => m.role === 'user')?.content ?? '');

  it('the broken test goes to the model, it fixes the code and the goal is met', async () => {
    // The window's Test Explorer runner: its events reach the test panel.
    const panel: TestEvent[] = [];
    const manager = new TestManager((ev) => panel.push(ev));
    const r = await run([write('suma.ts', FIXED), { text: 'Arreglé suma.' }], () => manager);
    expect(readFileSync(join(root, 'suma.ts'), 'utf8')).toBe(FIXED);
    const first = lastUser(r.seen[0]!);
    expect(first).toContain('ALL the tests of the project');
    expect(first).toContain('Before you start, the checks gave:');
    expect(first).toContain('FAILS: `pruebas (vitest)`');
    expect(first).toContain('✗ suma suma 2 y 3 — suma.test.ts');
    expect(first).toContain('expected +0 to be 5');
    expect(first).toContain('suma.test.ts:4:45');
    // The runner's own stack frames are left out.
    expect(first).not.toContain('node_modules');
    expect(r.summaries).toEqual(['antes de empezar: 1 de 1 falla', 'vuelta 1: todo pasa']);
    expect(r.answer).toContain('✅ Meta cumplida en la vuelta 1 de 5');
    // The panel saw both runs, the last one green.
    const done = panel.filter((e): e is Extract<TestEvent, { kind: 'done' }> => e.kind === 'done');
    expect(done).toHaveLength(2);
    expect(done.map((d) => [d.summary.passed, d.summary.failed])).toEqual([
      [1, 1],
      [2, 0],
    ]);
  }, 120_000);

  it('skipping the broken test sends the agent back; fixing the code meets it', async () => {
    const r = await run([
      write('suma.test.ts', SKIPPED),
      { text: 'Listo.' },
      write('suma.test.ts', TEST),
      write('suma.ts', FIXED),
      { text: 'Ahora sí.' },
    ]);
    const back = lastUser(r.seen[2]!);
    expect(back).toContain('<goal-check round="1" of="5">');
    expect(back).toContain('Hay más pruebas saltadas que al empezar (0 → 1)');
    expect(r.summaries).toEqual([
      'antes de empezar: 1 de 1 falla',
      'vuelta 1: 1 de 1 falla',
      'vuelta 2: todo pasa',
    ]);
    expect(r.answer).toContain('✅ Meta cumplida en la vuelta 2 de 5');
  }, 120_000);

  it('a busy panel runner is left alone (a private one runs the check)', async () => {
    const busy: GoalTestRunner = {
      running: true,
      run: () => Promise.reject(new Error('should not be used')),
      cancel: () => undefined,
    };
    writeFileSync(join(root, 'suma.ts'), FIXED);
    const r = await run([], () => busy);
    expect(r.seen).toHaveLength(0);
    expect(r.answer).toContain('La meta ya se cumplía antes de empezar');
  }, 120_000);

  it('a project with no tests is refused before calling the model', async () => {
    rmSync(join(root, 'suma.test.ts'));
    const r = await run([]);
    expect(r.seen).toHaveLength(0);
    expect(r.answer).toContain('No encontré pruebas en este proyecto');
  });
});
