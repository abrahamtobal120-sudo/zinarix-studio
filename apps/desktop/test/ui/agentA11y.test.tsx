// @vitest-environment jsdom
// Rediseño F6.2.3: what the agent does is said through the central announcer — an approval
// (what and its risk, urgent, the focus stays put), the end of a tool (detail, 'full'), a plan,
// a question and the end of a background task ('brief') — Alt+A goes to what waits for the user,
// and the computer-control bar's steps are said by the chat's window.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => <p>{text}</p>,
}));

import type { AppEvent } from '../../src/shared/api';
import type { TaskApprovalView, TaskView, TasksStatusView } from '../../src/shared/tasks';
import { resetAnnouncer, setAnnounceMode } from '../../src/renderer/announce';
import {
  approvalAction,
  approvalText,
  focusApproval,
  listenMainAnnouncements,
  resetAgentA11y,
  runAgentCommand,
  taa,
  toolWords,
  watchTasks,
} from '../../src/renderer/components/chat/agentA11y';
import { ToolCard } from '../../src/renderer/components/chat/ToolCard';
import { PlanBar } from '../../src/renderer/components/AgentPlan';
import type { ToolStep } from '../../src/renderer/components/chat/types';
import { localCommandFor, localShortcuts } from '../../src/renderer/localShortcuts';
import { BAR_LABELS, ComputerControlRun } from '../../src/main/computer/computerMode';

const read = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');
const polite = () => document.querySelector('[data-announce="polite"]')?.textContent ?? '';
const assertive = () => document.querySelector('[data-announce="assertive"]')?.textContent ?? '';
/** The announcer writes on the next frame. */
const frame = () => act(() => vi.advanceTimersByTime(40));
/** Past the 500 ms gap between two polite messages. */
const gap = () => act(() => vi.advanceTimersByTime(600));

let listeners: ((ev: AppEvent) => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  resetAnnouncer();
  resetAgentA11y();
  listeners = [];
  (window as unknown as { omni: unknown }).omni = {
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
    on: (fn: (ev: AppEvent) => void) => {
      listeners.push(fn);
      return () => undefined;
    },
  };
});

afterEach(() => {
  cleanup();
  resetAnnouncer();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function step(over: Partial<ToolStep> = {}): ToolStep {
  return {
    kind: 'tool',
    id: 'c1',
    name: 'run_command',
    args: { command: 'npm install' },
    status: 'approval',
    preview: { command: 'npm install', risk: 'medium' },
    ...over,
  };
}

const card = (s: ToolStep) => (
  <ToolCard step={s} rid="r1" onDecide={() => {}} onAnswer={() => {}} />
);

describe('what an approval says', () => {
  it('names the action in words, with its detail cut short', () => {
    expect(toolWords('read_file')).toMatch(/^(read file|leer archivo)$/);
    expect(toolWords('docker_ps')).toBe('docker ps');
    expect(approvalAction(step())).toBe(`${toolWords('run_command')}: npm install`);
    const long = approvalAction(step({ preview: { command: 'x'.repeat(200) } }));
    expect(long.length).toBeLessThan(120);
    expect(long.endsWith('…')).toBe(true);
    expect(
      approvalAction(
        step({
          name: 'delegate_to_ai',
          preview: { delegate: { model: 'openai/gpt-x', mode: 'agent' } },
        }),
      ),
    ).toBe(taa('delegate', { model: 'gpt-x' }));
  });

  it('says the risk: high, medium, or low when the action has none', () => {
    expect(approvalText(step())).toBe(
      taa('approval', { action: approvalAction(step()), risk: taa('riskMedium') }),
    );
    expect(approvalText(step({ preview: { risk: 'high' } }))).toContain(taa('riskHigh'));
    expect(approvalText(step({ preview: {} }))).toContain(taa('riskLow'));
  });
});

describe('the tool card', () => {
  it('an approval is said once, urgent, with Alt+A, and the focus stays where it was', () => {
    const before = document.createElement('button');
    document.body.appendChild(before);
    before.focus();
    const { unmount } = render(card(step()));
    frame();
    expect(assertive()).toBe(`${approvalText(step())} ${taa('approvalKeys', { keys: 'Alt+A' })}`);
    expect(document.activeElement).toBe(before);
    // Drawn again (switching chats): quiet.
    unmount();
    document.querySelector('[data-announce="assertive"]')!.textContent = '';
    render(card(step()));
    frame();
    expect(assertive()).toBe('');
  });

  it('the row is a group, not an alert, and the card is named by what is asked (A-06)', () => {
    const { container } = render(card(step()));
    const el = container.querySelector('.tool-card') as HTMLElement;
    expect(el.getAttribute('aria-label')).toBe(approvalText(step()));
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(read('src/renderer/components/chat/ApprovalRow.tsx')).not.toMatch(/'alert'/);
  });

  it('the end of a tool is detail: said only with announcements on "full"', () => {
    const run = step({ id: 'c2', status: 'running', preview: undefined });
    const { rerender } = render(card(run));
    rerender(card({ ...run, status: 'ok' }));
    frame();
    expect(polite()).toBe('');

    setAnnounceMode('full');
    const fail = step({ id: 'c3', name: 'read_file', status: 'running', preview: undefined });
    const r2 = render(card(fail));
    r2.rerender(card({ ...fail, status: 'error' }));
    frame();
    expect(polite()).toBe(taa('toolError', { tool: toolWords('read_file') }));
  });

  it('a card from the history, drawn already done, says nothing', () => {
    setAnnounceMode('full');
    render(card(step({ id: 'c4', status: 'ok' })));
    frame();
    expect(polite() + assertive()).toBe('');
  });

  it('a quick tool first drawn already done in a live answer is said, once', () => {
    setAnnounceMode('full');
    const quick = step({ id: 'c6', name: 'read_file', status: 'ok', preview: undefined });
    const live = (s: ToolStep) => (
      <ToolCard step={s} rid="r1" live onDecide={() => {}} onAnswer={() => {}} />
    );
    const r = render(live(quick));
    frame();
    expect(polite()).toBe(taa('toolOk', { tool: toolWords('read_file') }));
    r.unmount();
    document.querySelector('[data-announce="polite"]')!.textContent = '';
    gap();
    render(live(quick));
    frame();
    expect(polite()).toBe('');
  });

  it('a question of the agent is said (brief)', () => {
    const ask = step({
      id: 'c5',
      name: 'ask_user',
      preview: {
        question: { question: '¿Qué base de datos?', options: ['A', 'B'], multiple: false },
      },
    });
    render(card(ask));
    frame();
    expect(polite()).toBe(taa('question', { question: '¿Qué base de datos?' }));
    expect(assertive()).toBe('');
  });
});

describe('a plan', () => {
  const bar = (over: { state?: 'approved'; announceKey?: string }) => (
    <PlanBar
      onApprove={() => {}}
      onApproveAuto={() => {}}
      onEdit={() => {}}
      onReject={() => {}}
      {...over}
    />
  );

  it('proposed in front of the user: said once', () => {
    const { rerender } = render(bar({ announceKey: 't1' }));
    frame();
    expect(polite()).toBe(taa('plan'));
    document.querySelector('[data-announce="polite"]')!.textContent = '';
    gap();
    rerender(bar({ announceKey: 't1' }));
    frame();
    expect(polite()).toBe('');
  });

  it('from the history (no key) or already decided: quiet', () => {
    render(bar({}));
    render(bar({ state: 'approved', announceKey: 't2' }));
    frame();
    expect(polite()).toBe('');
  });
});

describe('background tasks', () => {
  const task = (over: Partial<TaskView>): TaskView =>
    ({ id: 'k1', title: 'Arreglar login', state: 'working', pending: [], ...over }) as TaskView;
  const status = (...tasks: TaskView[]) => ({ tasks }) as unknown as TasksStatusView;

  it('the first status is not news', () => {
    watchTasks(status(task({ state: 'done' })), true);
    watchTasks(status(task({ state: 'done' })));
    frame();
    expect(polite() + assertive()).toBe('');
  });

  it('a new approval is urgent, with what and the risk; said once by several chats', () => {
    watchTasks(status(task({})), true);
    const s = status(
      task({
        state: 'waiting',
        pending: [
          {
            id: 'p1',
            name: 'run_command',
            detail: 'rm -rf dist',
            risk: 'high',
          } as TaskApprovalView,
        ],
      }),
    );
    watchTasks(s);
    watchTasks(s);
    frame();
    expect(assertive()).toBe(
      taa('taskApproval', {
        task: 'Arreglar login',
        action: `${toolWords('run_command')}: rm -rf dist`,
        risk: taa('riskHigh'),
      }),
    );
  });

  it('a question, and a task that ends (done, failed), are said; a cancelled one is not', () => {
    watchTasks(
      status(task({}), task({ id: 'k2', title: 'B' }), task({ id: 'k3', title: 'C' })),
      true,
    );
    watchTasks(
      status(
        task({
          pending: [
            {
              id: 'q',
              name: 'ask_user',
              detail: '',
              question: { question: '¿Sí?', options: [], multiple: false },
            },
          ],
        }),
        task({ id: 'k2', title: 'B' }),
        task({ id: 'k3', title: 'C' }),
      ),
    );
    frame();
    expect(polite()).toBe(taa('taskQuestion', { task: 'Arreglar login', question: '¿Sí?' }));
    gap();
    watchTasks(
      status(
        task({ state: 'done' }),
        task({ id: 'k2', title: 'B' }),
        task({ id: 'k3', title: 'C' }),
      ),
    );
    frame();
    expect(polite()).toBe(taa('taskDone', { task: 'Arreglar login' }));
    gap();
    watchTasks(
      status(
        task({ state: 'done' }),
        task({ id: 'k2', title: 'B', state: 'cancelled' }),
        task({ id: 'k3', title: 'C' }),
      ),
    );
    frame();
    expect(polite()).toBe(taa('taskDone', { task: 'Arreglar login' }));
    gap();
    watchTasks(
      status(
        task({ state: 'done' }),
        task({ id: 'k2', title: 'B', state: 'cancelled' }),
        task({ id: 'k3', title: 'C', state: 'failed' }),
      ),
    );
    frame();
    expect(polite()).toBe(taa('taskFailed', { task: 'C' }));
  });
});

describe('Alt+A', () => {
  it('is a local shortcut of the chat, changeable in Settings', () => {
    const s = localShortcuts().find((x) => x.id === 'agent.focusApproval');
    expect(s).toMatchObject({ when: 'chat', keys: 'Alt+A' });
    const ev = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', altKey: true });
    expect(localCommandFor(ev, 'chat')).toBe('agent.focusApproval');
  });

  it('takes the focus to the pending approval of the chat, from anywhere in it', () => {
    const { container } = render(
      <div className="chat-session" id="chat-pane-x">
        <textarea data-chat-input aria-label="box" />
        <div className="chat-scroll">{card(step({ id: 'c9' }))}</div>
      </div>,
    );
    const box = container.querySelector('textarea')!;
    box.focus();
    expect(runAgentCommand('agent.focusApproval', box)).toBe(true);
    expect(document.activeElement).toBe(container.querySelector('.tool-card'));
    expect(runAgentCommand('chat.prevTurn', box)).toBe(false);
  });

  it('goes to the first option of a question, or the first button of a plan', () => {
    const { container } = render(
      <div className="chat-session">
        <button>before</button>
        <PlanBar
          onApprove={() => {}}
          onApproveAuto={() => {}}
          onEdit={() => {}}
          onReject={() => {}}
        />
      </div>,
    );
    focusApproval(container.querySelector('button'));
    expect(document.activeElement?.closest('.plan-bar')).not.toBeNull();
  });

  it('says so when nothing waits', () => {
    const { container } = render(
      <div className="chat-session">
        <button>x</button>
      </div>,
    );
    expect(focusApproval(container.querySelector('button'))).toBe(false);
    frame();
    expect(polite()).toBe(taa('noApproval'));
  });

  it('Chat.tsx runs it on the whole chat, not only on the message box', () => {
    const chat = read('src/renderer/components/Chat.tsx');
    const root = chat.slice(
      chat.indexOf('id={`chat-pane-${id}`}'),
      chat.indexOf('{(split || ownFolder)'),
    );
    expect(root).toContain('runAgentCommand(localCommandFor(e.nativeEvent, ');
  });
});

describe('the computer-control bar', () => {
  it('every step, pause, resume and wait is said in the chat window', () => {
    const said: string[] = [];
    const win = {
      isDestroyed: () => false,
      isMinimized: () => true,
      minimize() {},
      restore() {},
      show() {},
      focus() {},
    };
    const run = new ComputerControlRun(win, () => {}, BAR_LABELS.es, {
      makeBar: () => ({ status() {}, paused() {}, waiting() {}, destroy() {} }),
      registerStop: () => null,
      speak: (t) => said.push(t),
    });
    run.status('abrir Excel');
    run.pause(true);
    run.resume();
    run.needUser();
    expect(said).toEqual([
      'Paso 1: abrir Excel',
      `${BAR_LABELS.es.pausedTitle}. ${BAR_LABELS.es.pausedTakeover}`,
      BAR_LABELS.es.title,
      BAR_LABELS.es.waiting,
    ]);
  });

  it('main sends it to the window; the bar still never takes the focus', () => {
    expect(read('src/main/main.ts')).toMatch(
      /speak: \(text\) => send\(w, \{ type: 'announce', text \}\)/,
    );
    expect(read('src/main/computer/computerMode.ts')).toMatch(/focusable: false/);
  });

  it('the window says what main asks', () => {
    listenMainAnnouncements();
    listenMainAnnouncements();
    expect(listeners).toHaveLength(1);
    listeners[0]!({ type: 'announce', text: 'Paso 2: clic' });
    frame();
    expect(polite()).toBe('Paso 2: clic');
  });

  it('the help explains why the bar takes no focus, and Alt+A', () => {
    const guide = read('knowledge/guia-zinarix.md');
    expect(guide).toMatch(/barra no recibe el foco/);
    expect(guide).toMatch(/\*\*Alt\+A\*\*/);
  });
});

it('keydown on a chat runs Alt+A (fireEvent)', () => {
  const { container } = render(
    <div className="chat-session">
      <div
        onKeyDown={(e) => {
          if (runAgentCommand(localCommandFor(e.nativeEvent, 'chat'), e.target as Element))
            e.preventDefault();
        }}
      >
        <button>in</button>
        {card(step({ id: 'c10' }))}
      </div>
    </div>,
  );
  const b = container.querySelector('button')!;
  b.focus();
  fireEvent.keyDown(b, { key: 'a', code: 'KeyA', altKey: true });
  expect(document.activeElement).toBe(container.querySelector('.tool-card'));
});
