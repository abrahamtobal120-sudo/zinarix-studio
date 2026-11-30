// @vitest-environment jsdom
// Rediseño F6.2.1: the central announcer. Two live regions (polite and assertive), the three
// levels of prefs.announce, the same text said twice, and one non-urgent message every 500 ms.
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCE_GAP_MS,
  AnnounceRegions,
  announce,
  getAnnounceMode,
  resetAnnouncer,
  setAnnounceMode,
  shouldAnnounce,
} from '../src/renderer/announce';
import { announceFeedback } from '../src/renderer/ui/Feedback';

const polite = () => document.querySelector<HTMLElement>('[data-announce="polite"]');
const assertive = () => document.querySelector<HTMLElement>('[data-announce="assertive"]');
/** Lets the "next frame" write happen (jsdom's rAF runs on the fake clock, ~16 ms). */
const frame = () => act(() => vi.advanceTimersByTime(20));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  resetAnnouncer();
  vi.useRealTimers();
});

describe('regions', () => {
  it('App mounts one polite and one assertive region, hidden from view and empty', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    const p = polite()!;
    const a = assertive()!;
    expect(p.getAttribute('aria-live')).toBe('polite');
    expect(p.getAttribute('role')).toBe('status');
    expect(a.getAttribute('aria-live')).toBe('assertive');
    expect(a.getAttribute('role')).toBe('alert');
    for (const el of [p, a]) {
      expect(el.className).toContain('ui-sr-only');
      expect(el.getAttribute('aria-atomic')).toBe('true');
      expect(el.textContent).toBe('');
    }
    expect(document.querySelectorAll('[data-announce]').length).toBe(2);
  });

  it('writes into the mounted regions, not new ones', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Guardado');
    announce('Error al guardar', { urgent: true });
    frame();
    expect(polite()!.textContent).toBe('Guardado');
    expect(assertive()!.textContent).toBe('Error al guardar');
    expect(document.querySelectorAll('[data-announce]').length).toBe(2);
  });

  it('follows the mode it is given (prefs.announce)', () => {
    const { rerender } = render(createElement(AnnounceRegions, { mode: 'off' }));
    expect(getAnnounceMode()).toBe('off');
    rerender(createElement(AnnounceRegions, { mode: 'full' }));
    expect(getAnnounceMode()).toBe('full');
  });

  it('without the mounted regions (other windows, tests) it makes its own', () => {
    announce('Hola');
    frame();
    expect(polite()!.textContent).toBe('Hola');
  });

  it('announceFeedback goes through the central announcer', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announceFeedback('Copiado');
    frame();
    expect(polite()!.textContent).toBe('Copiado');
  });
});

describe('levels', () => {
  it.each([
    ['off', false, false, true],
    ['brief', true, false, true],
    ['full', true, true, true],
  ] as const)('%s: brief %s, full %s, urgent %s', (mode, brief, full, urgent) => {
    expect(shouldAnnounce({}, mode)).toBe(brief);
    expect(shouldAnnounce({ level: 'brief' }, mode)).toBe(brief);
    expect(shouldAnnounce({ level: 'full' }, mode)).toBe(full);
    expect(shouldAnnounce({ urgent: true }, mode)).toBe(urgent);
    expect(shouldAnnounce({ urgent: true, level: 'full' }, mode)).toBe(urgent);
  });

  it('off: says nothing but what is urgent', () => {
    render(createElement(AnnounceRegions, { mode: 'off' }));
    announce('Guardado');
    frame();
    expect(polite()!.textContent).toBe('');
    announce('No se pudo guardar', { urgent: true });
    frame();
    expect(assertive()!.textContent).toBe('No se pudo guardar');
  });

  it('brief: skips the full messages', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Detalle extra', { level: 'full' });
    frame();
    expect(polite()!.textContent).toBe('');
    announce('Guardado', { level: 'brief' });
    frame();
    expect(polite()!.textContent).toBe('Guardado');
  });

  it('full: says everything', () => {
    render(createElement(AnnounceRegions, { mode: 'full' }));
    announce('Detalle extra', { level: 'full' });
    frame();
    expect(polite()!.textContent).toBe('Detalle extra');
  });

  it('turning it off drops a message that was waiting', () => {
    setAnnounceMode('brief');
    announce('Uno');
    announce('Dos');
    setAnnounceMode('off');
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS + 50));
    expect(polite()!.textContent).toBe('Uno');
  });

  it('empty text says nothing', () => {
    announce('   ');
    frame();
    expect(polite()).toBeNull();
  });
});

describe('repeating', () => {
  it('the same text twice is emptied and written again on the next frame', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Copiado');
    frame();
    expect(polite()!.textContent).toBe('Copiado');
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS));
    announce('Copiado');
    // Right away the region is empty, so the reader sees a change…
    expect(polite()!.textContent).toBe('');
    frame();
    // …and on the next frame the words come back.
    expect(polite()!.textContent).toBe('Copiado');
  });

  it('urgent repeats the same way', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Falló', { urgent: true });
    frame();
    announce('Falló', { urgent: true });
    expect(assertive()!.textContent).toBe('');
    frame();
    expect(assertive()!.textContent).toBe('Falló');
  });
});

describe('rate limit', () => {
  it('one non-urgent message every 500 ms; the last one wins', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Uno');
    frame();
    announce('Dos');
    announce('Tres');
    announce('Cuatro');
    act(() => vi.advanceTimersByTime(100));
    expect(polite()!.textContent).toBe('Uno');
    // Dos and Tres are never said: only the newest held message goes out.
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS - 100 - 20 + 5));
    expect(polite()!.textContent).toBe('');
    frame();
    expect(polite()!.textContent).toBe('Cuatro');
    // Long after, a new message goes out at once (on the next frame).
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS * 2));
    announce('Cinco');
    frame();
    expect(polite()!.textContent).toBe('Cinco');
  });

  it('the held message waits the rest of the gap, not a whole new one', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Uno');
    act(() => vi.advanceTimersByTime(400));
    announce('Dos');
    act(() => vi.advanceTimersByTime(80));
    expect(polite()!.textContent).toBe('Uno');
    act(() => vi.advanceTimersByTime(20 + 20));
    expect(polite()!.textContent).toBe('Dos');
  });

  it('urgent messages are never held back', () => {
    render(createElement(AnnounceRegions, { mode: 'brief' }));
    announce('Uno');
    announce('Dos');
    announce('¡Error!', { urgent: true });
    frame();
    expect(assertive()!.textContent).toBe('¡Error!');
    expect(polite()!.textContent).toBe('Uno');
    act(() => vi.advanceTimersByTime(ANNOUNCE_GAP_MS));
    expect(polite()!.textContent).toBe('Dos');
  });
});
