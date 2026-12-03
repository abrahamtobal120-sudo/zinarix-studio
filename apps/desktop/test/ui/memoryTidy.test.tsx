// @vitest-environment jsdom
// Fase 2.4a: the memory tidy-up list in Settings › Memories (choose, edit, apply, dismiss,
// review now, automatic on/off) and the notice that opens it after an automatic run.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryTidyState, MemoryView, AppEvent } from '../../src/shared/api';
import { tidyRules, type TidyMemory } from '../../src/shared/memoryTidy';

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

const { MemoryTidyPanel } =
  await import('../../src/renderer/components/memoryTidy/MemoryTidyPanel');
const { tidyNotice } = await import('../../src/renderer/components/memoryTidy/tidyNotice');
const { getState, setState } = await import('../../src/renderer/store');
const { clearToasts, ToastViewport } = await import('../../src/renderer/ui');

const NOW = Date.UTC(2026, 10, 30, 3);
const MEMS: MemoryView[] = [
  { id: 'a', text: 'Responde siempre en español.', scope: 'global', created: NOW - 9e8 },
  { id: 'b', text: 'responde siempre en Español', scope: 'global', created: NOW - 1e8 },
  { id: 'c', text: 'Usa npm para instalar.', scope: 'global', created: NOW - 9e8 },
  { id: 'd', text: 'Usa pnpm en todo.', scope: 'global', created: NOW - 1e8 },
];

let state: MemoryTidyState;
let listeners: ((ev: AppEvent) => void)[];
let knowledge: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  listeners = [];
  state = {
    auto: true,
    running: false,
    lastRun: NOW,
    proposals: tidyRules(MEMS as TidyMemory[], { now: NOW }),
  };
  knowledge = {
    tidyState: vi.fn(async () => state),
    tidyRun: vi.fn(async () => ({ ...state, lastModel: 'ollama/qwen2.5:3b' })),
    tidyApply: vi.fn(async (ids: string[]) => {
      state = { ...state, proposals: state.proposals.filter((p) => !ids.includes(p.id)) };
      return { applied: ids.length, skipped: 0, removed: ids.length, updated: 0 };
    }),
    tidyDismiss: vi.fn(async (ids: string[]) => {
      state = { ...state, proposals: state.proposals.filter((p) => !ids.includes(p.id)) };
    }),
    tidyAuto: vi.fn(async () => undefined),
  };
  (window as unknown as { omni: unknown }).omni = {
    knowledge,
    on: (cb: (ev: AppEvent) => void) => {
      listeners.push(cb);
      return () => undefined;
    },
  };
});
afterEach(() => {
  cleanup();
  clearToasts();
  setState({ modal: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('Fase 2.4a memory tidy-up list', () => {
  it('lists the proposals, all chosen, with what changes and why', async () => {
    render(<MemoryTidyPanel memories={MEMS} />);
    await screen.findByText('2 proposed changes');
    const items = screen.getAllByRole('listitem').filter((li) => li.querySelector('del, input'));
    expect(items.length).toBeGreaterThanOrEqual(2);
    // The duplicate: merge, the older one struck through, the result editable.
    expect(screen.getByText('They say the same.')).toBeTruthy();
    expect(screen.getByText('Merge')).toBeTruthy();
    expect((screen.getByText('Responde siempre en español.').tagName as string).toLowerCase()).toBe(
      'del',
    );
    expect((screen.getByLabelText('Text that stays') as HTMLInputElement).value).toBe(
      // Same words: the better written text stays (in the newest memory).
      'Responde siempre en español.',
    );
    // The contradiction quotes the newer memory.
    expect(screen.getByText('A newer one says otherwise: "Usa pnpm en todo".')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apply the chosen (2)' })).toBeTruthy();
  });

  it('applies the chosen ones with the edited text', async () => {
    render(<MemoryTidyPanel memories={MEMS} />);
    await screen.findByText('2 proposed changes');
    const merge = state.proposals.find((p) => p.kind === 'merge')!;
    const remove = state.proposals.find((p) => p.kind === 'remove')!;
    fireEvent.change(screen.getByLabelText('Text that stays'), {
      target: { value: 'Responde en español.' },
    });
    // Unchoose the contradiction.
    const contradiction = screen
      .getByText(/A newer one says otherwise/)
      .closest('li') as HTMLElement;
    fireEvent.click(within(contradiction).getByLabelText('Choose this change'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply the chosen (1)' }));
    await waitFor(() =>
      expect(knowledge.tidyApply).toHaveBeenCalledWith([merge.id], {
        [merge.id]: 'Responde en español.',
      }),
    );
    await screen.findByText('1 proposed changes');
    expect(screen.getByText(/A newer one says otherwise/)).toBeTruthy();
    expect(state.proposals.map((p) => p.id)).toEqual([remove.id]);
  });

  it('dismisses, reviews now, switches automatic runs and follows main', async () => {
    render(<MemoryTidyPanel memories={MEMS} />);
    await screen.findByText('2 proposed changes');
    fireEvent.click(screen.getByLabelText('Choose all'));
    expect(
      (screen.getByRole('button', { name: 'Apply the chosen (0)' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText('Choose all'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss the chosen' }));
    await waitFor(() => expect(knowledge.tidyDismiss).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/proposed changes/)).toBeNull());
    expect(screen.getByRole('status').textContent).toContain('Nothing to change.');

    fireEvent.click(screen.getByRole('button', { name: 'Review now' }));
    await waitFor(() => expect(knowledge.tidyRun).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('with ollama/qwen2.5:3b'),
    );

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(knowledge.tidyAuto).toHaveBeenCalledWith(false));

    // Main says a run is going and then that it failed with the model.
    act(() => {
      for (const l of listeners)
        l({
          type: 'memory:tidy',
          state: { ...state, running: true },
          fresh: 0,
        });
    });
    expect(screen.getByRole('button', { name: 'Reviewing…' })).toBeTruthy();
    act(() => {
      for (const l of listeners)
        l({
          type: 'memory:tidy',
          state: { ...state, running: false, error: 'timeout' },
          fresh: 0,
        });
    });
    expect(screen.getByText(/The model did not answer \(timeout\)/)).toBeTruthy();
  });

  it('an automatic run with news shows a notice that opens Settings › Memories', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    render(<ToastViewport />);
    tidyNotice(state, 0);
    expect(screen.queryByText(/proposed changes to your memories/)).toBeNull();
    act(() => tidyNotice(state, 2));
    await screen.findByText('There are 2 proposed changes to your memories.');
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(getState().modal).toEqual({ kind: 'settings', section: 'memories' });
    // With Settings open, no notice.
    clearToasts();
    act(() => tidyNotice(state, 2));
    expect(screen.queryByText(/proposed changes to your memories/)).toBeNull();
  });
});
