// @vitest-environment jsdom
// Rediseño F2.1.2: one chat message that cannot be drawn becomes one line with "Copy text";
// the other messages (and what sits below the list, like the message box) stay.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));
// A message whose text is "BOOM" breaks while drawing.
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => {
    if (text === 'BOOM') throw new Error('bad markdown');
    return <p>{text}</p>;
  },
}));

import { TurnView } from '../../src/renderer/components/chat/TurnView';
import type { Turn, TurnActions } from '../../src/renderer/components/chat/types';

const actions = new Proxy({}, { get: () => () => undefined }) as TurnActions;
const turn = (id: string, text: string): Turn => ({
  id,
  role: 'assistant',
  content: text,
  parts: [{ kind: 'text', text }] as Turn['parts'],
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  (window as unknown as { omni: unknown }).omni = {
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TurnView barrier', () => {
  it('a broken message leaves the others and the message box in place', () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const turns = [turn('a', 'first answer'), turn('b', 'BOOM'), turn('c', 'third answer')];
    render(
      <div>
        {turns.map((t) => (
          <TurnView
            key={t.id}
            turn={t}
            live={false}
            last={false}
            canEdit={false}
            idle
            defaultModel={null}
            agentMode={false}
            actions={actions}
          />
        ))}
        <textarea aria-label="composer" />
      </div>,
    );
    expect(screen.getByText('first answer')).toBeTruthy();
    expect(screen.getByText('third answer')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'composer' })).toBeTruthy();
    const line = screen.getByRole('alert');
    expect(line.className).toContain('error-boundary-compact');
    expect(line.textContent).toMatch(
      /no se pudo mostrar este mensaje|could not show this message/i,
    );
    // The compact line does not steal the focus (the user may be typing).
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: /copiar texto|copy text/i }));
    expect(writeText).toHaveBeenCalledWith('BOOM');
  });
});
