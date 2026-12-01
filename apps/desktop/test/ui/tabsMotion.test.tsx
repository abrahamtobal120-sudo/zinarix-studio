// @vitest-environment jsdom
// Redesign F5.2.2: the motion of Tabs. jsdom has no layout, so the boxes are faked: tab `n`
// (0-based, by its value "t<n>") sits at n * 100 and is 100 wide.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from '../../src/renderer/ui';

const TABS_CSS = readFileSync(join(__dirname, '../../src/renderer/ui/tabs.css'), 'utf8');

const spies: { mockRestore(): void }[] = [];
beforeEach(() => {
  const indexOf = (el: HTMLElement) =>
    el.classList.contains('ui-tab') ? [...el.parentElement!.children].indexOf(el) : -1;
  spies.push(
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return Math.max(0, indexOf(this)) * 100;
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return indexOf(this) >= 0 ? 100 : 0;
    }),
  );
});
afterEach(() => {
  cleanup();
  for (const s of spies.splice(0)) s.mockRestore();
});

function Many({ count = 12 }: { count?: number }) {
  const [open, setOpen] = useState(Array.from({ length: count }, (_, i) => `t${i}`));
  return (
    <Tabs
      label="Archivos"
      onClose={(v) => setOpen((list) => list.filter((x) => x !== v))}
      onReorder={(v, index) =>
        setOpen((list) => {
          const next = list.filter((x) => x !== v);
          next.splice(index, 0, v);
          return next;
        })
      }
      items={open.map((v) => ({ value: v, label: v, content: `Panel ${v}`, closable: true }))}
    />
  );
}

const indicator = () => document.querySelector<HTMLElement>('.ui-tabs-indicator')!;
const names = () => screen.getAllByRole('tab').map((t) => t.textContent);

describe('Tabs motion', () => {
  it('one indicator follows the selected tab with translateX and scaleX', () => {
    render(<Many count={3} />);
    expect(document.querySelectorAll('.ui-tabs-indicator')).toHaveLength(1);
    expect(indicator().getAttribute('aria-hidden')).toBe('true');
    expect(indicator().style.transform).toBe('translateX(0px) scaleX(100)');
    expect(document.querySelector('.ui-tabs-list')!.hasAttribute('data-indicator')).toBe(true);
    const third = screen.getAllByRole('tab')[2]!;
    fireEvent.mouseDown(third);
    expect(third.getAttribute('aria-selected')).toBe('true');
    expect(indicator().style.transform).toBe('translateX(200px) scaleX(100)');
  });

  it('the indicator CSS animates only transform, never left or width', () => {
    const rules = TABS_CSS.match(/\.ui-tabs-indicator[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      const transition = /transition:([^;]*);/.exec(r)?.[1] ?? '';
      expect(transition).not.toMatch(/\b(left|width|all)\b/);
    }
    expect(TABS_CSS).toMatch(/\.ui-tabs-indicator[^{]*\{[^}]*transition: transform/);
  });

  it('closing 10 tabs in a row with Ctrl+W leaves no gap', () => {
    render(<Many />);
    for (let i = 0; i < 10; i++) {
      const active = document.activeElement as HTMLElement;
      const tab =
        active?.getAttribute('role') === 'tab'
          ? active
          : screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!;
      tab.focus();
      fireEvent.keyDown(tab, { key: 'w', ctrlKey: true });
    }
    expect(names()).toEqual(['t10', 't11']);
    // Every tab left is a direct, consecutive child of the list: no hole and no stray box.
    const wraps = [...document.querySelectorAll('.ui-tab')];
    expect(wraps).toHaveLength(2);
    expect(
      wraps.every((w) => !w.hasAttribute('style') || !(w as HTMLElement).style.transform),
    ).toBe(true);
    expect(indicator().style.transform).toBe('translateX(0px) scaleX(100)');
    expect(screen.getByRole('tabpanel').textContent).toBe('Panel t10');
  });

  it('dragging a tab past its neighbors reorders it', () => {
    render(<Many count={4} />);
    const wrap = screen.getAllByRole('tab')[0]!.parentElement!;
    act(() => {
      fireEvent.pointerDown(wrap, { button: 0, pointerId: 1, clientX: 10 });
      fireEvent.pointerMove(wrap, { pointerId: 1, clientX: 30 });
    });
    expect(wrap.hasAttribute('data-dragged')).toBe(true);
    expect(wrap.style.transform).toBe('translateX(20px)');
    act(() => fireEvent.pointerMove(wrap, { pointerId: 1, clientX: 230 }));
    // The two neighbors it passed step aside by one tab.
    const shifted = screen.getAllByRole('tab').map((t) => t.parentElement!.style.transform);
    expect(shifted).toEqual(['translateX(220px)', 'translateX(-100px)', 'translateX(-100px)', '']);
    act(() => fireEvent.pointerUp(wrap, { pointerId: 1, clientX: 230 }));
    expect(names()).toEqual(['t1', 't2', 't0', 't3']);
    for (const t of screen.getAllByRole('tab')) expect(t.parentElement!.style.transform).toBe('');
  });

  it('a short press does not drag', () => {
    render(<Many count={3} />);
    const wrap = screen.getAllByRole('tab')[1]!.parentElement!;
    fireEvent.pointerDown(wrap, { button: 0, pointerId: 1, clientX: 10 });
    fireEvent.pointerMove(wrap, { pointerId: 1, clientX: 12 });
    fireEvent.pointerUp(wrap, { pointerId: 1, clientX: 12 });
    expect(wrap.hasAttribute('data-dragged')).toBe(false);
    expect(names()).toEqual(['t0', 't1', 't2']);
  });
});
