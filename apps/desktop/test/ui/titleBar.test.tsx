// @vitest-environment jsdom
// Rediseño F3.1.4: the title bar's command center pill (where it goes, what it shows, what it opens).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/commands', () => ({
  defaultKeys: () => ({ palette: 'Ctrl+Shift+P' }),
}));

import {
  PILL_COMPACT,
  PILL_MAX,
  PILL_MIN,
  TitleBar,
  pillPlace,
} from '../../src/renderer/layout/TitleBar';
import { tl } from '../../src/renderer/layout/i18nLayout';
import { getState, setState } from '../../src/renderer/store';

beforeAll(() => {
  (window as unknown as { omni: unknown }).omni = {
    app: {
      platform: 'win32',
      menuBar: () => Promise.resolve(['Archivo', 'Editar']),
      popupMenu: () => Promise.resolve(),
    },
  };
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('pillPlace', () => {
  it('is centered on the window when it fits', () => {
    expect(pillPlace(1440, 300, 1290)).toEqual({ x: 720 - PILL_MAX / 2, w: PILL_MAX });
  });

  it('moves aside so it never covers the menus or − □ ×', () => {
    // Menus end at 600: centered it would start at 302, so it starts after them.
    expect(pillPlace(1024, 600, 880)).toEqual({ x: 600, w: 280 });
    // Close to the right edge, the window controls win too.
    const p = pillPlace(1024, 100, 500)!;
    expect(p.x + p.w).toBeLessThanOrEqual(500);
    expect(p.x).toBeGreaterThanOrEqual(100);
  });

  it('shrinks, then hides', () => {
    expect(pillPlace(800, 400, 400 + PILL_MIN)?.w).toBe(PILL_MIN);
    expect(pillPlace(800, 400, 400 + PILL_MIN - 1)).toBeNull();
  });

  it('respects the 80 px of the macOS traffic lights', () => {
    // On macOS the bar's left padding (80 px) is where the free stretch starts.
    const p = pillPlace(500, 88, 492)!;
    expect(p.x).toBeGreaterThanOrEqual(88);
  });
});

describe('TitleBar', () => {
  it('is a named header; the pill shows folder · branch and the palette shortcut', async () => {
    setState({
      workspace: { root: 'C:/p/zinarix', name: 'zinarix', branch: 'main' } as never,
    });
    // jsdom has no layout: give the bar a width so the pill has room.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('titlebar') ? 1440 : 0;
      },
    });
    await act(async () => {
      render(<TitleBar />);
    });
    const header = screen.getByRole('banner', { name: tl('lyTitleBar') });
    const pill = header.querySelector<HTMLButtonElement>('.titlebar-pill')!;
    expect(pill.textContent).toContain('zinarix · main');
    expect(pill.querySelector('.ui-kbd')?.getAttribute('aria-label')).toBe('Ctrl+Shift+P');
    expect(pill.getAttribute('aria-label')).toMatch(/^zinarix · main · /);
    expect(header.getAttribute('title')).toBeNull();
    expect(Number.parseFloat(pill.style.width)).toBeGreaterThanOrEqual(PILL_COMPACT);
    fireEvent.click(pill);
    expect(getState().modal).toEqual({ kind: 'palette' });
  });

  it('with no room the pill hides and the title moves to the bar', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 100,
    });
    await act(async () => {
      render(<TitleBar />);
    });
    const header = screen.getByRole('banner');
    expect(header.querySelector('.titlebar-pill')).toBeNull();
    expect(header.getAttribute('title')).toBe('zinarix · main');
  });

  it('the pill does not drag the window; the bar does', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../../src/renderer/layout/titlebar.css'),
      'utf8',
    );
    const rule = /\.titlebar-pill \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/-webkit-app-region:\s*no-drag/);
    expect(/\.titlebar \{([^}]*)\}/.exec(css)?.[1]).toMatch(/-webkit-app-region:\s*drag/);
  });
});
