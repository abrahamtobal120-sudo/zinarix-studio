// @vitest-environment jsdom
// F3.1.6: the status bar is two named toolbars ("Project" and "Editor and AI"), each one Tab
// stop with ←/→/Home/End, every item a named button, problem counters with spoken text.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// i18n and the workspace switcher read localStorage when they load, before any test hook runs.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  // Every api().x.y() answers with a promise that never settles: the bar only needs to draw.
  const never = new Proxy({}, { get: () => () => new Promise(() => {}) });
  (globalThis as { omni?: unknown }).omni = {
    workspace: never,
    scene3d: never,
    lsp: never,
    app: never,
    // Fase 1.1d: the agents counter listens to main and asks for the count.
    agents: never,
    on: () => () => undefined,
  };
});
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Problems', () => ({
  useProblemCounts: () => ({ errors: 2, warnings: 1 }),
}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));

import { StatusBar } from '../../src/renderer/layout/StatusBar';
import { setState, getState } from '../../src/renderer/store';
import { t } from '../../src/renderer/i18n';
import { tl } from '../../src/renderer/layout/i18nLayout';

beforeAll(() => {
  setState({
    workspace: { root: '/p', name: 'proyecto', branch: 'main' },
    settings: { ...getState().settings, defaultModel: 'openai/gpt-5', todayUsd: 0.5 },
  });
});
afterEach(cleanup);

const items = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>('.status-item')];

describe('StatusBar', () => {
  it('has two named toolbars inside the footer', () => {
    render(<StatusBar />);
    // Rediseño F3.1.1b: the footer is a named region too.
    expect(screen.getByRole('contentinfo', { name: tl('lyStatusBar') })).toBeTruthy();
    expect(screen.getByRole('toolbar', { name: t('sbProject') })).toBeTruthy();
    expect(screen.getByRole('toolbar', { name: t('sbEditorAi') })).toBeTruthy();
  });

  it('gives each toolbar a single Tab stop and moves with the arrows', () => {
    render(<StatusBar />);
    const left = screen.getByRole('toolbar', { name: t('sbProject') });
    const list = items(left).filter((el) => !el.matches(':disabled'));
    expect(list.length).toBeGreaterThan(2);
    expect(list.filter((el) => el.tabIndex === 0)).toEqual([list[0]]);
    act(() => list[0]!.focus());
    fireEvent.keyDown(list[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(list[1]);
    expect(list[1]!.tabIndex).toBe(0);
    expect(list[0]!.tabIndex).toBe(-1);
    fireEvent.keyDown(list[1]!, { key: 'End' });
    expect(document.activeElement).toBe(list[list.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(list[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(list[list.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(list[0]);
  });

  it('names every item and says the problem counts in words', () => {
    render(<StatusBar />);
    for (const el of items(screen.getByRole('contentinfo'))) {
      expect(el.tagName === 'BUTTON' || el.getAttribute('role') === 'button').toBe(true);
      expect((el.getAttribute('aria-label') ?? el.textContent ?? '').trim()).not.toBe('');
    }
    expect(
      screen.getByRole('button', {
        name: `${t('sbErrorN', { n: 2 })}, ${t('sbWarning1')}`,
      }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /proyecto/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /main/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /gpt-5/ })).toBeTruthy();
  });

  it('keeps folder, branch, problems and model out of the overflow order', () => {
    render(<StatusBar />);
    const bar = screen.getByRole('contentinfo');
    const prio = [...bar.querySelectorAll<HTMLElement>('[data-prio]')].map((el) => el.dataset.prio);
    // Usage (3) and the workspace switcher (4) are there with no file open.
    expect(prio).toEqual(expect.arrayContaining(['3', '4']));
    for (const name of [/proyecto/, /main/, /gpt-5/]) {
      expect(screen.getByRole('button', { name }).closest('[data-prio]')).toBeNull();
    }
  });
});
