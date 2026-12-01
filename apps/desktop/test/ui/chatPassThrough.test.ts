// @vitest-environment jsdom
// Shift+Tab in the chat box: leaves it when the focus came in from Tab / F6 and nothing was typed,
// changes the mode otherwise (after a click, a programmatic focus or typing).
import { describe, expect, it } from 'vitest';
import { passThroughTracker } from '../../src/renderer/components/chat/passThrough';

const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));

describe('chat passThrough', () => {
  it('passes after Tab or F6, not after a click or once typed', () => {
    const tr = passThroughTracker();
    tr.focused();
    expect(tr.passing).toBe(false); // programmatic focus or click
    key('Tab');
    tr.focused();
    expect(tr.passing).toBe(true);
    tr.typed();
    expect(tr.passing).toBe(false);
    key('F6');
    tr.focused();
    expect(tr.passing).toBe(true);
    key('a');
    tr.focused(); // F6 was less than 250 ms ago: still a keyboard arrival
    expect(tr.passing).toBe(true);
  });
});
