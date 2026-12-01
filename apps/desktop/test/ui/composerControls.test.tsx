// @vitest-environment jsdom
// Redesign F4.1.4: the controls of the message box use ui/. The pills are Badges with a named
// remove button, the reasoning select has a label (A-11), the attachment and queue buttons are
// named IconButtons, and the "/" and "@" list has the ids the text area points at.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  PendingImages,
  Pill,
  QueuePanel,
  ReasoningSelect,
  SuggestList,
  suggestOptionId,
} from '../../src/renderer/components/chat/Composer';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/PhasesPanel', () => ({ ps: () => ({ menu: 'Fases' }) }));
vi.mock('../../src/renderer/components/OfflineGames', () => ({ OfflineGames: () => null }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

const rawControls = (root: HTMLElement) =>
  [...root.querySelectorAll('button, select, input, textarea')].filter(
    (el) => !el.hasAttribute('data-ui'),
  );

describe('message box controls (F4.1.4)', () => {
  it('a pill is a Badge with its icon and a remove button named after what it removes', () => {
    const onRemove = vi.fn();
    const { container } = render(
      <Pill icon={<span>i</span>} tone="ok" removeName="Ahorrador de tokens" onRemove={onRemove}>
        <span className="pill-label">Ahorro</span>
      </Pill>,
    );
    const badge = container.querySelector('.ui-badge.ui-badge-ok.chat-pill')!;
    expect(badge).toBeTruthy();
    expect(badge.querySelector('.ui-badge-icon')).toBeTruthy();
    const remove = within(badge as HTMLElement).getByRole('button', {
      name: /Ahorrador de tokens/,
    });
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledOnce();
    expect(rawControls(container)).toEqual([]);
  });

  it('a pill without onRemove has no remove button', () => {
    render(
      <Pill icon={<span>i</span>}>
        <span>3</span>
      </Pill>,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the reasoning select has a label and keeps the level', () => {
    const onChange = vi.fn();
    const { container } = render(<ReasoningSelect value="high" onChange={onChange} />);
    const select = screen.getByRole('combobox');
    expect(select.getAttribute('aria-label')).toBeTruthy();
    expect((select as HTMLSelectElement).value).toBe('high');
    fireEvent.change(select, { target: { value: 'low' } });
    expect(onChange).toHaveBeenCalledWith('low');
    expect(localStorage.getItem('zinarix.reasoning')).toBe('low');
    expect(rawControls(container)).toEqual([]);
  });

  it('the attachment and queue buttons are named ui/ buttons', () => {
    const { container } = render(
      <>
        <PendingImages
          images={[{ name: 'foto.png', mediaType: 'image/png', data: 'AA==' }]}
          onRemove={() => {}}
        />
        <QueuePanel
          queued={['uno', 'dos']}
          retry={{ at: Date.now() + 5000, n: 1 }}
          busy={false}
          onCancelRetry={() => {}}
          onSend={() => {}}
          onEdit={() => {}}
          onRemove={() => {}}
        />
      </>,
    );
    expect(screen.getByRole('button', { name: /foto\.png/ })).toBeTruthy();
    for (const b of screen.getAllByRole('button'))
      expect(b.getAttribute('aria-label')).toBeTruthy();
    expect(rawControls(container)).toEqual([]);
  });

  it('the "/" list has the id and the option ids the text area points at', () => {
    render(
      <SuggestList
        id="sg"
        suggest={{
          kind: 'slash',
          from: 0,
          to: 1,
          index: 1,
          items: [
            { id: 'init', label: '/init' },
            { id: 'help', label: '/help' },
          ],
        }}
        onPick={() => {}}
      />,
    );
    const list = screen.getByRole('listbox');
    expect(list.id).toBe('sg');
    expect(list.getAttribute('aria-label')).toBeTruthy();
    const active = document.getElementById(suggestOptionId('sg', 1))!;
    expect(active.getAttribute('role')).toBe('option');
    expect(active.getAttribute('aria-selected')).toBe('true');
  });
});
