// @vitest-environment jsdom
// F4.14.2: the questionnaire and the welcome guide on ui/. Each step says "Step N of M" in words
// and with a ProgressBar, the focus goes to the step title when the step changes, the option
// cards are a radio group the arrows move through, and the whole questionnaire can be finished
// with the keyboard alone.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Some modules read localStorage when imported: a plain one before them.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    },
  });
});
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/monaco', () => ({ monaco: {}, languageFor: () => 'plaintext' }));

import { Questionnaire } from '../../src/renderer/components/Questionnaire';
import { Onboarding, UpdateBanner } from '../../src/renderer/components/Plan';
import { getProfile } from '../../src/renderer/profile';
import { setState } from '../../src/renderer/store';

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  // Every window.omni call answers with an empty object (apply() saves prefs through it).
  const fn = () => Promise.resolve({});
  const ns = new Proxy({}, { get: () => fn });
  (window as unknown as { omni: unknown }).omni = { ai: ns, app: ns, license: ns };
});

afterEach(() => cleanup());

const heading = () => document.activeElement as HTMLElement;
const enter = (el: Element) => fireEvent.keyDown(el, { key: 'Enter' });

describe('Questionnaire', () => {
  it('shows the step as text and as a progress bar', () => {
    render(<Questionnaire onDone={() => {}} />);
    expect(screen.getByText('Step 1 of 7')).toBeTruthy();
    const bar = screen.getByRole('progressbar', { name: 'Step 1 of 7' });
    expect(bar.getAttribute('aria-valuenow')).toBe('14');
  });

  it('moves the focus to the title of the new step, which says the step', () => {
    render(<Questionnaire onDone={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    const h = heading();
    expect(h.tagName).toBe('H2');
    expect(h.textContent).toBe('What do you want to do with Zinarix?');
    const said = document.getElementById(h.getAttribute('aria-describedby')!);
    expect(said?.textContent).toBe('Step 2 of 7');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('29');
  });

  it('moves and chooses with the arrows, Home and End in a group of cards', () => {
    render(<Questionnaire onDone={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Websites/ }));
    enter(heading());
    const group = screen.getByRole('radiogroup', {
      name: 'How much programming experience do you have?',
    });
    const radios = within(group).getAllByRole('radio');
    // One Tab stop: the chosen card ("A little").
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(radios[1]!, { key: 'ArrowRight' });
    expect(radios[2]!.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[2]!, { key: 'ArrowDown' });
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radios[0]!, { key: 'End' });
    expect(radios[2]!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radios[2]!, { key: 'Home' });
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('is finished with the keyboard alone', async () => {
    const onDone = vi.fn();
    render(<Questionnaire onDone={onDone} />);
    // Enter on a focused button presses it; Enter on a step title goes on.
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    enter(heading()); // no use picked: stays
    expect(heading().textContent).toBe('What do you want to do with Zinarix?');
    fireEvent.click(screen.getByRole('checkbox', { name: /Video and social media/ }));
    const first = screen.getByRole('heading', { name: 'What do you want to do with Zinarix?' });
    first.focus();
    enter(first);
    for (const title of [
      'How much programming experience do you have?',
      'How do you want to use AI?',
      'How much should the AI do on its own?',
      'Which look do you prefer?',
    ]) {
      expect(heading().textContent).toBe(title);
      const checked = within(screen.getByRole('radiogroup', { name: title }))
        .getAllByRole('radio')
        .find((r) => r.tabIndex === 0)!;
      fireEvent.keyDown(checked, { key: 'ArrowLeft' });
      expect(document.activeElement?.getAttribute('role')).toBe('radio');
      // Back to the title (Shift+Tab) and Enter goes on.
      const h = screen.getByRole('heading', { name: title });
      h.focus();
      enter(h);
    }
    expect(heading().textContent).toBe('This is how your app will look');
    expect(screen.getByText('Step 7 of 7')).toBeTruthy();
    await act(async () => {
      enter(heading());
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(getProfile()?.answers.uses).toEqual(['video']);
  });

  it('has no hand-made buttons left', () => {
    render(<Questionnaire onDone={() => {}} />);
    for (const b of document.querySelectorAll('.onboarding button')) {
      expect(b.getAttribute('data-ui')).toBe('button');
    }
  });
});

describe('Onboarding', () => {
  it('has the same steps: text, progress bar and focus on the title', () => {
    setState({ models: [] });
    render(<Onboarding />);
    expect(screen.getByRole('progressbar', { name: 'Step 1 of 4' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^(Start|Get started)/ }));
    const h = heading();
    expect(h.tagName).toBe('H2');
    expect(document.getElementById(h.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Step 2 of 4',
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    for (const b of document.querySelectorAll('.onboarding button')) {
      expect(b.getAttribute('data-ui')).toBe('button');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(heading().tagName).toBe('H1');
  });
});

describe('UpdateBanner', () => {
  it('closes with a named icon button', () => {
    setState({ update: { state: 'ready', version: '9.9.9' } as never });
    render(<UpdateBanner />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
