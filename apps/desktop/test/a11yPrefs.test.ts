// @vitest-environment jsdom
// Redesign F1.5.2: the accessibility preferences on <html>.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyA11yPrefs,
  contrastTheme,
  htmlAttrs,
  readSystem,
  watchSystem,
  type A11yPrefs,
  type SystemA11y,
} from '../src/renderer/a11yPrefs';
import { getState, updatePrefs } from '../src/renderer/store';

// The store pulls in Monaco and the language client; neither loads outside the app.
vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../src/renderer/lsp', () => ({ lspSaved: () => {} }));

const BASE: A11yPrefs = {
  reduceMotion: 'system',
  fontScale: 100,
  colorVision: 'none',
  focusRing: 'normal',
  largeTargets: false,
  devMode: false,
};
const CALM: SystemA11y = { reducedMotion: false, highContrast: false };
const html = document.documentElement;

/** A fake matchMedia where `on` lists the queries that match. */
function fakeMedia(on: string[]) {
  const listeners: Array<() => void> = [];
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      matches: on.includes(q),
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    })),
  );
  return listeners;
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const a of [...html.attributes]) if (a.name !== 'lang') html.removeAttribute(a.name);
});

describe('htmlAttrs', () => {
  it('defaults: full motion, normal ring, scale 1, nothing else', () => {
    expect(htmlAttrs(BASE, CALM)).toEqual({
      attrs: {
        'data-motion': 'full',
        'data-cv': null,
        'data-focus': 'normal',
        'data-targets': null,
        'data-dev': null,
      },
      style: { '--font-scale': '1' },
    });
  });

  it('reduceMotion: on and off win; system follows the system', () => {
    const motion = (reduceMotion: A11yPrefs['reduceMotion'], reducedMotion: boolean) =>
      htmlAttrs({ ...BASE, reduceMotion }, { ...CALM, reducedMotion }).attrs['data-motion'];
    expect(motion('on', false)).toBe('reduce');
    expect(motion('off', true)).toBe('full');
    expect(motion('system', true)).toBe('reduce');
    expect(motion('system', false)).toBe('full');
  });

  it('fontScale becomes --font-scale, kept in 80–200', () => {
    const scale = (fontScale: number) =>
      htmlAttrs({ ...BASE, fontScale }, CALM).style['--font-scale'];
    expect(scale(150)).toBe('1.5');
    expect(scale(80)).toBe('0.8');
    expect(scale(500)).toBe('2');
    expect(scale(Number.NaN)).toBe('1');
  });

  it('colorVision, focusRing, largeTargets and devMode', () => {
    const a = htmlAttrs(
      { ...BASE, colorVision: 'tritan', focusRing: 'thick', largeTargets: true, devMode: true },
      CALM,
    ).attrs;
    expect(a['data-cv']).toBe('tritan');
    expect(a['data-focus']).toBe('thick');
    expect(a['data-targets']).toBe('large');
    expect(a['data-dev']).toBe('on');
  });
});

describe('contrastTheme (followSystemContrast)', () => {
  const HC: SystemA11y = { reducedMotion: false, highContrast: true };
  it('with system high contrast, a dark or light theme becomes hc-dark or hc-light', () => {
    expect(contrastTheme('dark', true, { followSystemContrast: true }, HC)).toBe('hc-dark');
    expect(contrastTheme('light', false, { followSystemContrast: true }, HC)).toBe('hc-light');
    expect(contrastTheme('hc-light', false, { followSystemContrast: true }, HC)).toBe('hc-light');
  });
  it('keeps the theme when the pref is off or the system does not ask', () => {
    expect(contrastTheme('dark', true, { followSystemContrast: false }, HC)).toBe('dark');
    expect(contrastTheme('light', false, { followSystemContrast: true }, CALM)).toBe('light');
  });
});

describe('readSystem', () => {
  it('reads reduced motion and both kinds of high contrast', () => {
    fakeMedia(['(prefers-reduced-motion: reduce)']);
    expect(readSystem()).toEqual({ reducedMotion: true, highContrast: false });
    fakeMedia(['(forced-colors: active)']);
    expect(readSystem().highContrast).toBe(true);
    fakeMedia(['(prefers-contrast: more)']);
    expect(readSystem().highContrast).toBe(true);
  });
});

describe('applyA11yPrefs', () => {
  beforeEach(() => {
    fakeMedia([]);
  });

  it('writes the attributes and the variable on <html>, and takes them back', () => {
    applyA11yPrefs({ ...BASE, reduceMotion: 'on', fontScale: 120, colorVision: 'protan' });
    expect(html.getAttribute('data-motion')).toBe('reduce');
    expect(html.getAttribute('data-cv')).toBe('protan');
    expect(html.style.getPropertyValue('--font-scale')).toBe('1.2');
    applyA11yPrefs(BASE);
    expect(html.getAttribute('data-motion')).toBe('full');
    expect(html.hasAttribute('data-cv')).toBe(false);
    expect(html.style.getPropertyValue('--font-scale')).toBe('1');
  });

  it("'system' uses matchMedia, and watchSystem re-applies when it changes", () => {
    const listeners = fakeMedia(['(prefers-reduced-motion: reduce)']);
    applyA11yPrefs(BASE);
    expect(html.getAttribute('data-motion')).toBe('reduce');
    const onChange = vi.fn();
    watchSystem(onChange);
    watchSystem(onChange);
    expect(listeners).toHaveLength(3);
    listeners[0]?.();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('store.updatePrefs', () => {
  it('reduceMotion \'on\' puts data-motion="reduce" without a reload', async () => {
    fakeMedia([]);
    const setPrefs = vi.fn(async (patch: object) => ({ ...getState().prefs, ...patch }));
    (window as unknown as { omni: unknown }).omni = { app: { setPrefs } };
    await updatePrefs({ reduceMotion: 'on' });
    expect(html.getAttribute('data-motion')).toBe('reduce');
    await updatePrefs({ reduceMotion: 'off', fontScale: 130 });
    expect(html.getAttribute('data-motion')).toBe('full');
    expect(html.style.getPropertyValue('--font-scale')).toBe('1.3');
    expect(setPrefs).toHaveBeenCalledTimes(2);
  });
});
