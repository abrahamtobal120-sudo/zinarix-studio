import { describe, expect, it } from 'vitest';
import {
  FALLBACK_VIEWPORT,
  TURN_PAGE,
  hiddenTurns,
  mountedRows,
  offsetRange,
  rowRange,
  scrollToRow,
  showEarlier,
} from '../src/renderer/virtualList';

describe('rowRange (explorer tree)', () => {
  it('mounts only the rows on screen plus the overscan', () => {
    // 10 000 rows of 24 px, a 480 px viewport scrolled to row 1000.
    expect(rowRange(24_000, 480, 24, 10_000, 5)).toEqual({ start: 995, end: 1025 });
  });

  it('never leaves the list', () => {
    expect(rowRange(0, 480, 24, 10_000, 5)).toEqual({ start: 0, end: 25 });
    expect(rowRange(10_000 * 24, 480, 24, 10_000, 5)).toEqual({ start: 9975, end: 10_000 });
  });

  it('mounts a short list whole', () => {
    expect(rowRange(0, 480, 24, 7)).toEqual({ start: 0, end: 7 });
  });

  it('copes with a scrollTop left beyond a list that just shrank', () => {
    expect(rowRange(50_000, 480, 24, 30, 2)).toEqual({ start: 8, end: 30 });
  });

  it('mounts a screenful while the list is hidden (height 0)', () => {
    const r = rowRange(0, 0, 24, 10_000, 0);
    expect(r).toEqual({ start: 0, end: FALLBACK_VIEWPORT / 24 });
  });

  it('is empty for an empty list', () => {
    expect(rowRange(100, 480, 24, 0)).toEqual({ start: 0, end: 0 });
  });
});

describe('scrollToRow', () => {
  it('does not move when the row is already in view', () => {
    expect(scrollToRow(5, 0, 480, 24)).toBeNull();
    expect(scrollToRow(19, 0, 480, 24)).toBeNull();
  });

  it('scrolls down just enough to show a row below', () => {
    expect(scrollToRow(20, 0, 480, 24)).toBe(24);
  });

  it('scrolls up to a row above', () => {
    expect(scrollToRow(3, 240, 480, 24)).toBe(72);
  });
});

describe('hiddenTurns (chat)', () => {
  it('mounts a short conversation whole', () => {
    expect(hiddenTurns(0, TURN_PAGE, true)).toBe(0);
    expect(hiddenTurns(7, 12, true)).toBe(0);
  });

  it('mounts only the last page of a long conversation that was just loaded', () => {
    expect(hiddenTurns(0, 500, true)).toBe(500 - TURN_PAGE);
  });

  it('lets a live conversation grow to two pages before cutting it back', () => {
    expect(hiddenTurns(0, TURN_PAGE * 2, true)).toBe(0);
    expect(hiddenTurns(0, TURN_PAGE * 2 + 1, true)).toBe(TURN_PAGE + 1);
  });

  it('never unmounts anything while the reader is scrolled up', () => {
    expect(hiddenTurns(100, 500, false)).toBe(100);
    expect(hiddenTurns(0, 500, false)).toBe(0);
  });

  it('starts over when the conversation shrank below the hidden count', () => {
    expect(hiddenTurns(460, 100, false)).toBe(100 - TURN_PAGE);
    expect(hiddenTurns(460, 10, false)).toBe(0);
  });

  it('brings one page back per step and stops at the start', () => {
    expect(showEarlier(100)).toBe(100 - TURN_PAGE);
    expect(showEarlier(10)).toBe(0);
  });
});

describe('offsetRange (search results: rows of two heights)', () => {
  // A file row of 24 px followed by 9 matches of 22 px, 200 times: 2000 rows.
  const tops = [0];
  for (let i = 0; i < 2000; i++) tops.push(tops[i]! + (i % 10 === 0 ? 24 : 22));

  it('agrees with rowRange when every row has the same height', () => {
    const even = Array.from({ length: 10_001 }, (_, i) => i * 24);
    for (const top of [0, 13, 24_000, 239_000, 500_000])
      expect(offsetRange(even, top, 480, 5)).toEqual(rowRange(top, 480, 24, 10_000, 5));
  });

  it('mounts fewer than 100 rows of a 2000-row result list', () => {
    for (const top of [0, 777, 20_000, tops[2000]!]) {
      const r = offsetRange(tops, top, 900);
      expect(r.end - r.start).toBeLessThan(100);
    }
  });

  it('covers the whole viewport, wherever it is', () => {
    for (let top = 0; top < tops[2000]! - 600; top += 137) {
      const r = offsetRange(tops, top, 600, 0);
      expect(tops[r.start]!).toBeLessThanOrEqual(top);
      expect(tops[r.end]!).toBeGreaterThanOrEqual(top + 600);
    }
  });

  it('copes with an empty list, a hidden one and a stale scrollTop', () => {
    expect(offsetRange([0], 0, 480)).toEqual({ start: 0, end: 0 });
    expect(offsetRange([], 0, 480)).toEqual({ start: 0, end: 0 });
    expect(offsetRange(tops, 0, 0, 0).end).toBeGreaterThan(20);
    expect(offsetRange(tops, 9_999_999, 480, 2).end).toBe(2000);
  });
});

describe('mountedRows (the active row is always drawn)', () => {
  it('is the range when nothing is pinned outside it', () => {
    expect(mountedRows({ start: 3, end: 6 }, 100, [4, -1, 100, 2.5])).toEqual([3, 4, 5]);
  });

  it('adds the pinned rows in order, once each', () => {
    expect(mountedRows({ start: 3, end: 6 }, 100, [90, 0, 90])).toEqual([0, 3, 4, 5, 90]);
  });
});
