// @vitest-environment jsdom
// Rediseño F5.3.3: while an answer streams only the block being written renders again; the
// blocks already there keep their DOM, new blocks fade in once and a caret follows the end.
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const openLink = vi.hoisted(() => vi.fn());
vi.mock('../src/renderer/store', () => ({
  api: () => ({ app: { openLink } }),
  getEditor: () => null,
  setState: () => {},
  toast: () => {},
}));
vi.mock('../src/renderer/components/Terminal', () => ({ runInTerminal: async () => {} }));
vi.mock('../src/renderer/highlight', () => ({ useCodeTokens: () => null }));
vi.mock('../src/renderer/confirm', () => ({ confirmDialog: async () => false }));
vi.mock('../src/renderer/extensions', () => ({ themedIcon: () => null }));

import { Markdown } from '../src/renderer/components/Markdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
const show = (text: string, streaming: boolean): HTMLElement => {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root!.render(createElement(Markdown, { text, streaming })));
  return host.querySelector('.md') as HTMLElement;
};

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

describe('Markdown while streaming', () => {
  it('opens the video directly when the preview link is clicked', () => {
    const url = 'https://example.com/clip.mp4?token=test';
    const link = show(`[Clip](${url})`, false).querySelector('a')!;
    expect(link.textContent).toMatch(/Ver video|Watch video/);
    act(() => link.click());
    expect(openLink).toHaveBeenCalledWith(url);
  });

  it('keeps the blocks already written and fades in only the new ones', () => {
    let md = show('Hola', true);
    const first = md.children[0]!;
    expect(first.classList.contains('md-in')).toBe(true);

    md = show('Hola mundo.\n\n- uno\n- dos', true);
    // Same element, same text node: the text written before is not redrawn.
    expect(md.children[0]).toBe(first);
    expect(first.textContent).toBe('Hola mundo.');
    const list = md.children[1]!;
    expect(list.tagName).toBe('UL');
    expect(list.classList.contains('md-in')).toBe(true);

    md = show('Hola mundo.\n\n- uno\n- dos\n\n```ts\nconst a = 1;', true);
    expect(md.children[0]).toBe(first);
    expect(md.children[1]).toBe(list);
    expect(md.children[2]!.classList.contains('code-block')).toBe(true);
    expect(md.children[2]!.classList.contains('md-in')).toBe(true);
  });

  it('a message loaded from the history does not animate', () => {
    const md = show('Uno.\n\nDos.\n\n- tres', false);
    expect(md.children).toHaveLength(3);
    expect(md.querySelectorAll('.md-in')).toHaveLength(0);
    expect(md.classList.contains('md-streaming')).toBe(false);
    expect(md.classList.contains('md-caret-out')).toBe(false);
  });

  it('shows the caret while streaming, fades it out at the end and then drops it', () => {
    let md = show('Hola', true);
    expect(md.classList.contains('md-streaming')).toBe(true);
    md = show('Hola mundo', false);
    expect(md.classList.contains('md-streaming')).toBe(false);
    expect(md.classList.contains('md-caret-out')).toBe(true);
    // Ending the streaming does not mark the blocks again.
    expect(md.children[0]!.classList.contains('md-in')).toBe(true);
    // Other animations ending (a block's fade) leave the caret alone; its own fade removes it.
    // jsdom has no AnimationEvent, so React listens to the prefixed name there: send both.
    const end = (name: string): void => {
      for (const type of ['animationend', 'webkitAnimationEnd']) {
        const ev = new Event(type, { bubbles: true });
        Object.defineProperty(ev, 'animationName', { value: name });
        act(() => void md.children[0]!.dispatchEvent(ev));
      }
    };
    end('m-fade-in');
    expect(md.classList.contains('md-caret-out')).toBe(true);
    end('m-fade-out');
    expect(md.classList.contains('md-caret-out')).toBe(false);
  });

  it('a paragraph that gains a bold label keeps its element', () => {
    let md = show('**Paso 1**', true);
    const p = md.children[0]!;
    md = show('**Paso 1**\nAbre el archivo.', true);
    expect(md.children[0]).toBe(p);
    expect(p.className).toContain('md-label');
    expect(md.children[1]!.textContent).toBe('Abre el archivo.');
    expect(md.children[1]!.classList.contains('md-in')).toBe(true);
  });
});

describe('the CSS of streaming', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/components/chat/turns.css'), 'utf8');
  const chat = readFileSync(join(__dirname, '../src/renderer/styles/06-chat.css'), 'utf8');

  it('new blocks fade in with --motion-short; the caret pulses and fades out', () => {
    expect(css).toMatch(
      /\.md > \.md-in \{\s*animation: m-fade-in var\(--motion-short\) var\(--ease-enter\)/,
    );
    expect(css).toMatch(/content: '';[^}]*animation: m-pulse/);
    expect(css).toMatch(/animation: m-fade-out var\(--motion-short\) var\(--ease-exit\)/);
  });

  it('the thinking dots use m-pulse one after the other, never smooth scrolling', () => {
    expect(chat).toMatch(/\.typing-dots span \{[^}]*animation: m-pulse/);
    expect(chat).toMatch(/\.typing-dots span:nth-child\(2\) \{\s*animation-delay/);
    expect(css + chat).not.toMatch(/scroll-behavior:\s*smooth/);
  });
});
