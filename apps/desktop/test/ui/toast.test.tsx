// @vitest-environment jsdom
// Rediseño F1.4.6: one notice system. The store's toast() feeds the stack of ui/Toast.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The store pulls in Monaco and the language client; neither loads outside the app.
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { getState, toast, toastError, toastOk } from '../../src/renderer/store';
import { MAX_TOASTS, ToastViewport, clearToasts } from '../../src/renderer/ui';

const RENDERER = join(__dirname, '../../src/renderer');

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.useRealTimers();
});

describe('store notices', () => {
  it('three in a row stack; the fourth pushes the oldest out', () => {
    render(<ToastViewport />);
    act(() => {
      toast('uno');
      toast('dos');
      toast('tres');
    });
    expect(MAX_TOASTS).toBe(3);
    expect(document.querySelectorAll('.ui-toast')).toHaveLength(3);
    for (const text of ['uno', 'dos', 'tres']) expect(screen.getByText(text)).toBeTruthy();

    act(() => toast('cuatro'));
    expect(document.querySelectorAll('.ui-toast')).toHaveLength(3);
    expect(screen.queryByText('uno')).toBeNull();
    for (const text of ['dos', 'tres', 'cuatro']) expect(screen.getByText(text)).toBeTruthy();
  });

  it('toastError goes to the assertive region; toast and toastOk to the polite one', () => {
    render(<ToastViewport />);
    act(() => {
      toast('Copiado');
      toastOk('Guardado');
      toastError('Sin conexión');
    });
    const assertive = document.querySelector('[aria-live="assertive"]')!;
    const polite = document.querySelector('[aria-live="polite"]')!;
    expect(assertive.getAttribute('role')).toBe('alert');
    expect(assertive.textContent).toContain('Sin conexión');
    expect(assertive.textContent).not.toContain('Copiado');
    expect(polite.textContent).toContain('Copiado');
    expect(polite.textContent).toContain('Guardado');
    expect(polite.textContent).not.toContain('Sin conexión');
    expect(screen.getByText('Sin conexión').closest('.ui-toast-error')).toBeTruthy();
    expect(screen.getByText('Guardado').closest('.ui-toast-ok')).toBeTruthy();
    expect(screen.getByText('Copiado').closest('.ui-toast-info')).toBeTruthy();
  });

  it('a notice leaves on its own', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    act(() => toast('Listo'));
    expect(screen.getByText('Listo')).toBeTruthy();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.queryByText('Listo')).toBeNull();
  });

  it('the viewport takes its texts from the caller', () => {
    render(<ToastViewport closeLabel="Close" label="Notifications" />);
    act(() => toast('Saved'));
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('the store no longer keeps the notice in its state', () => {
    expect('toast' in getState()).toBe(false);
  });
});

describe('old notice styles', () => {
  /** Every .css file under the renderer. */
  function cssFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = join(dir, e.name);
      if (e.isDirectory()) return cssFiles(full);
      return e.name.endsWith('.css') ? [full] : [];
    });
  }

  it('no stylesheet has a .toast or .toast-live rule left', () => {
    const offenders = cssFiles(RENDERER).filter((f) =>
      /\.toast(-live)?\b/.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('the stack sits at the bottom right and stays below the title bar', () => {
    const css = readFileSync(join(RENDERER, 'ui/ui.css'), 'utf8');
    const rule = css.slice(
      css.indexOf('.ui-toasts {'),
      css.indexOf('}', css.indexOf('.ui-toasts {')),
    );
    expect(rule).toMatch(/right:/);
    expect(rule).toMatch(/bottom:/);
    expect(rule).not.toMatch(/\btop:/);
    expect(rule).toMatch(/max-height:[^;]*var\(--safe-top\)/);
  });
});
