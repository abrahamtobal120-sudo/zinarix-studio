// @vitest-environment jsdom
// Rediseño F5.3.2: switching chats animates only the session that comes on screen.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chatEnters, playChatEnters } from '../src/renderer/components/chat/switchMotion';

const ids = ['a', 'b', 'c'];

describe('chatEnters', () => {
  it('slides from the side of the new tab', () => {
    expect(
      chatEnters({ active: 'a', split: null, ids }, { active: 'c', split: null, ids }),
    ).toEqual([{ id: 'c', kind: 'right' }]);
    expect(
      chatEnters({ active: 'c', split: null, ids }, { active: 'a', split: null, ids }),
    ).toEqual([{ id: 'a', kind: 'left' }]);
  });

  it('a new chat (appended) comes from the right; closing one brings its neighbour', () => {
    expect(
      chatEnters(
        { active: 'c', split: null, ids },
        { active: 'd', split: null, ids: [...ids, 'd'] },
      ),
    ).toEqual([{ id: 'd', kind: 'right' }]);
    // "c" closed: "b" (on its left) takes its place.
    expect(
      chatEnters({ active: 'c', split: null, ids }, { active: 'b', split: null, ids: ['a', 'b'] }),
    ).toEqual([{ id: 'b', kind: 'left' }]);
  });

  it('nothing moves when nothing changes, or when the chat was already shown', () => {
    expect(
      chatEnters({ active: 'a', split: null, ids }, { active: 'a', split: null, ids }),
    ).toEqual([]);
    // Split a | b, then b goes to the main pane: it was already on screen.
    expect(chatEnters({ active: 'a', split: 'b', ids }, { active: 'b', split: null, ids })).toEqual(
      [],
    );
  });

  it('the split pane enters as "split"; changing its chat slides by tab', () => {
    expect(chatEnters({ active: 'a', split: null, ids }, { active: 'a', split: 'b', ids })).toEqual(
      [{ id: 'b', kind: 'split' }],
    );
    expect(chatEnters({ active: 'a', split: 'c', ids }, { active: 'a', split: 'b', ids })).toEqual([
      { id: 'b', kind: 'left' },
    ]);
  });
});

describe('playChatEnters', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  const pane = (id: string) => {
    const el = document.createElement('div');
    el.id = `chat-pane-${id}`;
    const child = document.createElement('div');
    el.append(child);
    document.body.append(el);
    return { el, child };
  };
  const end = (target: Element) => {
    const e = new Event('animationend', { bubbles: true });
    target.dispatchEvent(e);
  };

  it('marks the entering session and unmarks it when its own animation ends', () => {
    const { el, child } = pane('a');
    playChatEnters([{ id: 'a', kind: 'right' }]);
    expect(el.getAttribute('data-chat-enter')).toBe('right');
    end(child); // an animation inside bubbles up: not the session's own
    expect(el.getAttribute('data-chat-enter')).toBe('right');
    end(el);
    expect(el.hasAttribute('data-chat-enter')).toBe(false);
  });

  it('20 fast switches leave one mark at most, on the last chat', () => {
    const a = pane('a').el;
    const b = pane('b').el;
    for (let i = 0; i < 20; i++)
      playChatEnters([{ id: i % 2 ? 'a' : 'b', kind: i % 2 ? 'left' : 'right' }]);
    expect(document.querySelectorAll('[data-chat-enter]')).toHaveLength(1);
    expect(a.getAttribute('data-chat-enter')).toBe('left');
    expect(b.hasAttribute('data-chat-enter')).toBe(false);
    end(a);
    expect(document.querySelectorAll('[data-chat-enter]')).toHaveLength(0);
  });
});

describe('the CSS', () => {
  const css = readFileSync(
    join(__dirname, '../src/renderer/components/chat/turns.css'),
    'utf8',
  ).replace(/\r\n/g, '\n');
  it('uses the motion library and tokens, 4px of travel', () => {
    expect(css).toMatch(
      /\[data-chat-enter\] \{\s*--motion-distance: 4px;\s*animation: m-slide-in-right var\(--motion-short\) var\(--ease-enter\) both;/,
    );
    expect(css).toMatch(/\[data-chat-enter='left'\] \{\s*animation-name: m-slide-in-left;/);
    expect(css).toMatch(/\[data-chat-enter='split'\] \{[^}]*var\(--motion-medium\)/);
  });
});
