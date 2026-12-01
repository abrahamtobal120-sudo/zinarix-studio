// @vitest-environment jsdom
// Rediseño F4.2.3: the agent's task list, ask_user questions, the plan bar and editor, and the
// phases panel and picker are built from ui/. The two progress bars are ui/ProgressBar, each task
// and subphase says its state in words besides its icon, the tasks panel uses the same
// QuestionCard as the chat, and the phases picker marks the chosen document with aria-selected.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import {
  PlanBar,
  PlanEditor,
  QuestionCard,
  TaskList,
} from '../../src/renderer/components/AgentPlan';
import {
  PhasesPanel,
  PhasesPicker,
  type PhasesState,
} from '../../src/renderer/components/PhasesPanel';
import { t } from '../../src/renderer/i18n';
import { ps } from '../../src/renderer/i18nPhases';
import type { PhasePlan } from '../../src/shared/phases';

afterEach(cleanup);

const todos = [
  { content: 'Leer', status: 'completed' as const },
  { content: 'Editar', status: 'completed' as const },
  { content: 'Probar', status: 'in_progress' as const, activeForm: 'Probando' },
  { content: 'Revisar', status: 'pending' as const },
  { content: 'Publicar', status: 'pending' as const },
];

describe('TaskList', () => {
  it('shows the progress as a ui/ProgressBar and each state in words', () => {
    const { container } = render(<TaskList todos={todos} live />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    expect(bar.getAttribute('data-ui')).toBe('progress');
    // The fill moves with transform, never with width.
    const fill = bar.querySelector('.ui-progress-fill') as HTMLElement;
    expect(fill.style.transform).toBe('scaleX(0.4)');
    expect(fill.style.width).toBe('');
    const items = container.querySelectorAll('.task-list-items li');
    expect(items).toHaveLength(5);
    expect(items[0]!.textContent).toContain(t('todoCompleted'));
    expect(items[2]!.textContent).toContain(t('todoInProgress'));
    expect(items[2]!.textContent).toContain('Probando');
    expect(items[4]!.textContent).toContain(t('todoPending'));
    // Three icons with different shapes.
    const icons = new Set([...items].map((li) => li.querySelector('svg')?.innerHTML));
    expect(icons.size).toBe(3);
  });

  it('folds and opens with a ui/Button that says whether it is open', () => {
    render(<TaskList todos={todos} live={false} />);
    const toggle = screen.getByRole('button', { name: new RegExp(t('tasksTitle')) });
    expect(toggle.getAttribute('data-ui')).toBe('button');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.task-list-items')).toBeNull();
  });
});

describe('QuestionCard', () => {
  const q = { question: '¿Qué base?', options: ['SQLite', 'Postgres'], multiple: false };

  it('answers with a click or with the number key, and focuses the first option', () => {
    const onAnswer = vi.fn();
    render(<QuestionCard q={q} onAnswer={onAnswer} />);
    const first = screen.getByRole('button', { name: /SQLite/ });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: '2' });
    expect(onAnswer).toHaveBeenLastCalledWith(['Postgres']);
    fireEvent.click(first);
    expect(onAnswer).toHaveBeenLastCalledWith(['SQLite']);
  });

  it('in the tasks panel: shows who asks and does not take the focus', () => {
    render(<QuestionCard q={q} context="Arreglar pruebas" autoFocus={false} onAnswer={() => {}} />);
    expect(screen.getByText('Arreglar pruebas')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('several options: ui/Checkbox, then the own answer and Send', () => {
    const onAnswer = vi.fn();
    render(<QuestionCard q={{ ...q, multiple: true }} onAnswer={onAnswer} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.getAttribute('data-ui')).toBe('checkbox');
    fireEvent.click(boxes[1]!);
    fireEvent.change(screen.getByRole('textbox', { name: t('askOther') }), {
      target: { value: 'MySQL' },
    });
    fireEvent.click(screen.getByRole('button', { name: t('askSend') }));
    expect(onAnswer).toHaveBeenCalledWith(['Postgres', 'MySQL']);
  });
});

describe('PlanBar and PlanEditor', () => {
  it('the four actions are ui/Button', () => {
    const fns = { onApprove: vi.fn(), onApproveAuto: vi.fn(), onEdit: vi.fn(), onReject: vi.fn() };
    render(<PlanBar {...fns} />);
    const group = screen.getByRole('group');
    const btns = within(group).getAllByRole('button');
    expect(btns).toHaveLength(4);
    for (const b of btns) expect(b.getAttribute('data-ui')).toBe('button');
    fireEvent.click(screen.getByRole('button', { name: t('planReject') }));
    expect(fns.onReject).toHaveBeenCalled();
  });

  it('the editor is a ui/Modal with its title; Ctrl+Enter runs the plan', () => {
    const onRun = vi.fn();
    render(<PlanEditor plan="1. Hacer" onRun={onRun} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: t('planEditTitle') });
    const box = within(dialog).getByRole('textbox');
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    expect(onRun).toHaveBeenCalledWith('1. Hacer', 'agent');
  });
});

function plan(): PhasePlan {
  return {
    source: 'docs/CAMBIOS.md',
    title: 'Cambios',
    created: '2026-11-29',
    phases: [
      {
        id: '1',
        title: 'Base',
        subphases: [
          { id: '1.1', title: 'Uno', detail: 'd', status: 'done' },
          { id: '1.2', title: 'Dos', detail: 'd', status: 'failed', summary: 'falló' },
          { id: '1.3', title: 'Tres', detail: 'd', status: 'pending' },
        ],
      },
    ],
  };
}

function phases(over: Partial<PhasesState> = {}): PhasesState {
  return {
    plan: plan(),
    analyzing: null,
    auto: true,
    setAuto: vi.fn(),
    picker: false,
    setPicker: vi.fn(),
    open: vi.fn(async () => {}),
    runNext: vi.fn(),
    runSub: vi.fn(),
    skip: vi.fn(),
    reset: vi.fn(),
    close: vi.fn(),
    onFinished: vi.fn(() => false),
    working: () => false,
    ...over,
  } as PhasesState;
}

describe('PhasesPanel', () => {
  it('progress as ui/ProgressBar, states in words, actions with names', () => {
    const s = phases();
    render(<PhasesPanel s={s} busy={false} />);
    const str = ps();
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('33');
    const subs = document.querySelectorAll('.phases-sub');
    expect(subs[0]!.textContent).toContain(str.status.done);
    expect(subs[1]!.textContent).toContain(str.status.failed);
    expect(subs[2]!.textContent).toContain(str.status.pending);
    fireEvent.click(screen.getByRole('button', { name: `${str.retry} 1.2` }));
    expect(s.runSub).toHaveBeenCalledWith('1.2');
    fireEvent.click(screen.getByRole('button', { name: `${str.redo} 1.1` }));
    expect(s.reset).toHaveBeenCalledWith('1.1');
    fireEvent.click(screen.getByRole('checkbox', { name: str.auto }));
    expect(s.setAuto).toHaveBeenCalledWith(false);
    const head = screen.getByRole('button', { name: /1\. Base/ });
    expect(head.getAttribute('aria-expanded')).toBe('true');
  });

  it('while the AI reads the document: an indeterminate bar and the close button', () => {
    const s = phases({ plan: null, analyzing: 'docs/CAMBIOS.md' });
    render(<PhasesPanel s={s} busy />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBeNull();
    expect(bar.classList.contains('is-indeterminate')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: ps().close }));
    expect(s.close).toHaveBeenCalled();
  });
});

describe('PhasesPicker', () => {
  it('marks the document Enter opens with aria-selected; the arrows move it', () => {
    const onPick = vi.fn();
    render(
      <PhasesPicker
        files={['README.md', 'docs/CAMBIOS.md', 'src/a.ts']}
        active="docs/CAMBIOS.md"
        onPick={onPick}
        onClose={() => {}}
      />,
    );
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['docs/CAMBIOS.md', 'README.md']);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    expect(options[1]!.getAttribute('aria-selected')).toBe('false');
    const box = screen.getByRole('textbox', { name: ps().pickFilter });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('README.md');
  });

  it('no .md in the project: an empty state with the action to create one', () => {
    render(<PhasesPicker files={['a.ts']} active={null} onPick={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText(ps().pickNone)).toBeTruthy();
    expect(screen.getByRole('button', { name: ps().pickNew })).toBeTruthy();
  });
});
