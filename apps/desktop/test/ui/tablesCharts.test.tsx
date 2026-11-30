// @vitest-environment jsdom
// F6.2.6: data tables carry a caption and scoped headers; the canvas charts (video scopes and
// the serial plot) are images with a text summary refreshed at most once a second, and their
// labels follow --font-scale.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useThrottled } from '../../src/renderer/a11y';
import { SerialPlot } from '../../src/renderer/components/hardware/SerialPlot';
import { Scopes } from '../../src/renderer/components/video/Scopes';
import type { PlotData } from '../../src/shared/serialPlot';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

const RENDERER = join(__dirname, '../../src/renderer');

/**
 * Tables not yet given a caption and scoped headers (outside F6.2.6, which covers the five
 * files of the task). Shrink this list; never grow it.
 */
const PENDING = new Set([
  'components/BestOfN.tsx',
  'components/Markdown.tsx',
  'components/Plan.tsx',
  'components/Scanner.tsx',
  'components/SecuritySection.tsx',
  'components/SupabasePanel.tsx',
  'components/Usage.tsx',
  'components/notebook/NotebookView.tsx',
  'components/settings/KeysSection.tsx',
  'components/video/VideoStudio.tsx',
]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

/** Problems of the <table> blocks of a source file. */
function tableProblems(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<table\b[\s\S]*?<\/table>/g)) {
    const block = m[0];
    const line = src.slice(0, m.index).split('\n').length;
    if (!/<caption\b/.test(block)) out.push(`${line}: <table> without <caption>`);
    for (const th of block.matchAll(/<th\b[^>]*>/g))
      if (!/\bscope=/.test(th[0])) out.push(`${line}: <th> without scope`);
  }
  return out;
}

class FakeImageData {
  data: Uint8ClampedArray;
  constructor(
    public width: number,
    public height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

/** A 2D context that does nothing but remember the fonts set on it. */
function fakeContext(fonts: string[]) {
  const own: Record<string | symbol, unknown> = {};
  return new Proxy(own, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return () => ({ width: 12 });
      if (k === 'getImageData')
        return (_x: number, _y: number, w: number, h: number) => new FakeImageData(w, h);
      return () => undefined;
    },
    set(t, k, v) {
      if (k === 'font') fonts.push(String(v));
      t[k] = v;
      return true;
    },
  });
}

let fonts: string[];
beforeEach(() => {
  fonts = [];
  vi.stubGlobal('ImageData', FakeImageData);
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeContext(fonts) as never,
  );
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--font-scale');
});

describe('F6.2.6 data tables', () => {
  it('the checker catches a table without caption and a header without scope', () => {
    expect(tableProblems('<table><thead><tr><th>A</th></tr></thead></table>')).toEqual([
      '1: <table> without <caption>',
      '1: <th> without scope',
    ]);
    expect(
      tableProblems('<table><caption>T</caption><tr><th scope="col">A</th></tr></table>'),
    ).toEqual([]);
  });

  it('every <table> of the renderer has a caption and scoped headers (but the pending ones)', () => {
    const bad: string[] = [];
    const seen = new Set<string>();
    for (const f of tsxFiles(RENDERER)) {
      const rel = relative(RENDERER, f).replace(/\\/g, '/');
      const src = readFileSync(f, 'utf8');
      if (!/<table\b/.test(src)) continue;
      seen.add(rel);
      if (PENDING.has(rel)) continue;
      for (const p of tableProblems(src)) bad.push(`${rel}:${p}`);
    }
    expect(bad).toEqual([]);
    // The five files of the task are covered, and nothing stale stays in the pending list.
    for (const f of [
      'components/SuggestionSettings.tsx',
      'components/docker/DockerPanel.tsx',
      'components/GCloudPanel.tsx',
    ]) {
      expect(seen.has(f)).toBe(true);
      expect(PENDING.has(f)).toBe(false);
    }
    for (const f of PENDING) expect(seen.has(f), f).toBe(true);
  });
});

describe('F6.2.6 useThrottled', () => {
  it('changes at most once a second from the mount, and the last value always lands', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useThrottled(v, 1000), {
      initialProps: { v: 'a' },
    });
    expect(result.current).toBe('a');
    rerender({ v: 'b' });
    expect(result.current).toBe('a');
    act(() => void vi.advanceTimersByTime(1000));
    expect(result.current).toBe('b');
    rerender({ v: 'c' });
    rerender({ v: 'd' });
    expect(result.current).toBe('b');
    act(() => void vi.advanceTimersByTime(999));
    expect(result.current).toBe('b');
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBe('d');
  });
});

describe('F6.2.6 serial plot', () => {
  // The plot reads only series and samples of the PlotData class.
  const data = (values: number[]): PlotData =>
    ({
      series: ['temp'],
      samples: values.map((v, i) => ({ n: i, values: { temp: v } })),
    }) as unknown as PlotData;

  it('is an image whose name says min, max and last of each series, once a second', () => {
    vi.useFakeTimers();
    const { rerender } = render(<SerialPlot data={data([20, 25, 23.5])} tick={1} />);
    const img = screen.getByRole('img');
    const first = img.getAttribute('aria-label') ?? '';
    expect(first).toMatch(/temp: \S+ 20, \S+ 25, \S+ 23\.5/);
    rerender(<SerialPlot data={data([20, 25, 23.5, 30])} tick={2} />);
    expect(img.getAttribute('aria-label')).toBe(first);
    act(() => void vi.advanceTimersByTime(1000));
    expect(img.getAttribute('aria-label')).toMatch(/temp: \S+ 20, \S+ 30, \S+ 30/);
  });

  it('draws its numbers at 10 px × --font-scale', () => {
    document.documentElement.style.setProperty('--font-scale', '1.5');
    render(<SerialPlot data={data([1, 2])} tick={1} />);
    expect(fonts.at(-1)).toMatch(/^15px /);
  });
});

describe('F6.2.6 video scopes', () => {
  type Listener = (e: MessageEvent) => void;
  let workers: { listeners: Listener[] }[];

  beforeEach(() => {
    workers = [];
    vi.stubGlobal(
      'Worker',
      class {
        listeners: Listener[] = [];
        onerror: unknown = null;
        constructor() {
          workers.push(this);
        }
        addEventListener(_: string, l: Listener) {
          this.listeners.push(l);
        }
        removeEventListener(_: string, l: Listener) {
          this.listeners = this.listeners.filter((x) => x !== l);
        }
        postMessage() {}
        terminate() {}
      },
    );
  });

  const reply = (id: number, min: number, max: number, outPct: number) =>
    act(() => {
      for (const l of workers[0]!.listeners)
        l({
          data: {
            id,
            kind: 'waveform',
            cols: 1,
            bins: new Uint32Array(256),
            peak: 1,
            step: 1,
            ms: 1,
            stats: { min, max, mean: 100, belowPct: 0, abovePct: outPct, outPct, total: 1 },
          },
        } as MessageEvent);
    });

  it('the stage is an image whose name carries the luma numbers, once a second', () => {
    vi.useFakeTimers();
    render(<Scopes source={() => null} playing={false} />);
    const img = screen.getByRole('img');
    reply(1, 16, 235, 0.5);
    act(() => void vi.advanceTimersByTime(1000));
    const first = img.getAttribute('aria-label') ?? '';
    expect(first).toMatch(/16.*235.*0\.5/);
    reply(2, 4, 250, 12);
    expect(img.getAttribute('aria-label')).toBe(first);
    act(() => void vi.advanceTimersByTime(1000));
    expect(img.getAttribute('aria-label')).toMatch(/\b4\b.*250.*12/);
  });

  it('draws its labels at 10 px × --font-scale', () => {
    document.documentElement.style.setProperty('--font-scale', '2');
    render(<Scopes source={() => null} playing={false} />);
    reply(1, 16, 235, 0);
    expect(fonts.at(-1)).toMatch(/^20px /);
  });
});
