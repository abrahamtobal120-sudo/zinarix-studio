// @vitest-environment jsdom
// Rediseño F5.4.3: success and error feedback. useFlash keeps its state 1.2 s; CopyButton turns
// its icon into a mark that pops, its name into "Copiado" and says it to screen readers, then
// goes back; the code blocks of the chat use it. The animations themselves are seen in the app.
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

vi.mock('../../src/renderer/store', () => ({
  getEditor: () => null,
  setState: () => {},
  toast: () => {},
}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: async () => {} }));
vi.mock('../../src/renderer/highlight', () => ({ useCodeTokens: () => null }));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: async () => false }));
vi.mock('../../src/renderer/links', () => ({ openLink: () => {} }));

import { CopyButton, FLASH_MS, SuccessCheck, useFlash } from '../../src/renderer/ui/Feedback';
import { Markdown } from '../../src/renderer/components/Markdown';
import { t } from '../../src/renderer/i18n';
import { resetAnnouncer } from '../../src/renderer/announce';

const writeText = vi.fn<(s: string) => Promise<void>>();

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetAnnouncer();
});

/** Clicks and lets the clipboard promise settle. */
const press = async (el: Element) => {
  await act(async () => {
    fireEvent.click(el);
    await Promise.resolve();
  });
};
const live = () => document.querySelector('[data-announce="polite"]');

describe('useFlash', () => {
  it('holds the state 1.2 s, and a new trigger restarts the wait', () => {
    const { result } = renderHook(() => useFlash());
    expect(result.current[0]).toBeNull();
    act(() => result.current[1]('ok'));
    expect(result.current[0]).toBe('ok');
    const k = result.current[2];
    act(() => vi.advanceTimersByTime(FLASH_MS - 200));
    act(() => result.current[1]('error'));
    expect(result.current[0]).toBe('error');
    expect(result.current[2]).not.toBe(k);
    act(() => vi.advanceTimersByTime(FLASH_MS - 1));
    expect(result.current[0]).toBe('error');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current[0]).toBeNull();
  });
});

describe('CopyButton', () => {
  it('changes its name to "Copiado", shows a popping mark, announces it and goes back', async () => {
    render(<CopyButton text="hola" />);
    const btn = screen.getByRole('button', { name: t('copy') });
    btn.focus();
    await press(btn);
    expect(writeText).toHaveBeenCalledWith('hola');
    expect(btn.getAttribute('aria-label')).toBe(t('copied'));
    expect(btn.querySelector('.ui-copy-mark.m-pop .ui-success-check')).not.toBeNull();
    act(() => vi.advanceTimersByTime(50));
    expect(live()?.textContent).toBe(t('copied'));
    expect(live()?.getAttribute('aria-live')).toBe('polite');
    // The same button keeps the focus all along.
    expect(document.activeElement).toBe(btn);
    act(() => vi.advanceTimersByTime(FLASH_MS));
    expect(btn.getAttribute('aria-label')).toBe(t('copy'));
    expect(btn.querySelector('.ui-copy-mark')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('with a visible label the text itself becomes "Copiado"', async () => {
    render(<CopyButton text={() => 'tarde'} showLabel labelClassName="turn-action-label" />);
    const btn = screen.getByRole('button', { name: t('copy') });
    await press(btn);
    expect(writeText).toHaveBeenCalledWith('tarde');
    expect(btn.getAttribute('aria-label')).toBeNull();
    expect(btn.querySelector('.turn-action-label')?.textContent).toBe(t('copied'));
    expect(screen.getByRole('button', { name: t('copied') })).toBe(btn);
  });

  it('a second copy pops the mark again', async () => {
    render(<CopyButton text="x" />);
    const btn = screen.getByRole('button');
    await press(btn);
    const mark = btn.querySelector('.ui-copy-mark');
    await press(btn);
    const again = btn.querySelector('.ui-copy-mark');
    expect(again).not.toBeNull();
    expect(again).not.toBe(mark);
  });

  it('a clipboard failure shakes and says so', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(<CopyButton text="x" />);
    const btn = screen.getByRole('button');
    await press(btn);
    expect(btn.getAttribute('aria-label')).toBe(t('copyFailed'));
    expect(btn.querySelector('.ui-copy-body.m-shake')).not.toBeNull();
    expect(btn.classList.contains('is-error')).toBe(true);
    act(() => vi.advanceTimersByTime(FLASH_MS));
    expect(btn.getAttribute('aria-label')).toBe(t('copy'));
  });
});

describe('SuccessCheck', () => {
  it('is one path of length 1 that draws itself, and only shows with reduced motion', () => {
    const { container } = render(<SuccessCheck />);
    const path = container.querySelector('.ui-success-check-path');
    expect(path?.getAttribute('pathLength')).toBe('1');
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const css = readFileSync(join(__dirname, '../../src/renderer/ui/feedback.css'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    expect(css).toMatch(/@keyframes ui-check-draw \{\s*from \{\s*stroke-dashoffset: 1;/);
    expect(css).toMatch(
      /html\[data-motion='reduce'\] \.ui-success-check-path \{\s*animation: none;/,
    );
    expect(css).toMatch(/\.ui-copy-mark \{[^}]*--m-ease: var\(--ease-spring\)/);
  });
});

describe('code blocks of the chat', () => {
  it('copying a code block shows the mark and goes back to the icon after 1.2 s', async () => {
    render(<Markdown text={'```js\nconst a = 1;\n```'} />);
    const btn = screen.getByRole('button', { name: t('copy') });
    await press(btn);
    expect(writeText).toHaveBeenCalledWith('const a = 1;');
    expect(btn.textContent).toBe(t('copied'));
    expect(btn.querySelector('.ui-success-check')).not.toBeNull();
    act(() => vi.advanceTimersByTime(FLASH_MS));
    expect(btn.textContent).toBe(t('copy'));
    expect(btn.querySelector('.ui-success-check')).toBeNull();
    expect(btn.querySelector('svg')).not.toBeNull();
  });
});
