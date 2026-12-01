// @vitest-environment jsdom
// Redesign F1.4.10: List and ListRow.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IconButton, List, ListRow } from '../../src/renderer/ui';

const sheet = readFileSync(join(__dirname, '../../src/renderer/ui/list.css'), 'utf8');

afterEach(cleanup);

function three(onPress = vi.fn(), selected = -1) {
  render(
    <List aria-label="Archivos">
      {['a.ts', 'b.ts', 'c.ts'].map((name, i) => (
        <ListRow key={name} title={name} selected={i === selected} onPress={() => onPress(name)} />
      ))}
    </List>,
  );
  return screen.getAllByRole('option') as [HTMLElement, HTMLElement, HTMLElement];
}

describe('List', () => {
  it('is a listbox with one tab stop: the selected row, else the first', () => {
    const rows = three(vi.fn(), 1);
    expect(screen.getByRole('listbox', { name: 'Archivos' })).toBeTruthy();
    expect(rows.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(rows[1].getAttribute('aria-selected')).toBe('true');
    expect(rows[0].getAttribute('aria-selected')).toBe('false');
    cleanup();
    expect(three().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('arrows, Home and End move the focus between rows', () => {
    const rows = three();
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: 'ArrowDown' });
    fireEvent.keyDown(rows[2], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: 'Home' });
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.keyDown(rows[0], { key: 'End' });
    expect(document.activeElement).toBe(rows[2]);
    // The tab stop follows the focus.
    expect(rows.map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('skips disabled rows', () => {
    render(
      <List aria-label="x">
        <ListRow title="uno" />
        <ListRow title="dos" disabled />
        <ListRow title="tres" />
      </List>,
    );
    const [a, , c] = screen.getAllByRole('option') as [HTMLElement, HTMLElement, HTMLElement];
    a.focus();
    fireEvent.keyDown(a, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(c);
  });

  it('role="list" wraps each row in a listitem and marks the current one', () => {
    render(
      <List role="list" aria-label="Recientes">
        <ListRow title="uno" />
        <ListRow title="dos" selected />
      </List>,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'dos' }).getAttribute('aria-current')).toBe('true');
  });
});

describe('ListRow', () => {
  it('Enter and click call onPress; a disabled row does not', () => {
    const onPress = vi.fn();
    render(
      <List role="list">
        <ListRow title="plain" onPress={() => onPress('plain')} />
        <ListRow
          title="with actions"
          onPress={() => onPress('actions')}
          actions={<IconButton icon={<span>x</span>} label="Cerrar" />}
        />
        <ListRow title="off" disabled onPress={() => onPress('off')} />
      </List>,
    );
    const plain = screen.getByRole('button', { name: 'plain' });
    expect(plain.tagName).toBe('BUTTON');
    fireEvent.click(plain);
    // A native <button> turns Enter into a click; the row with actions does it in JS.
    const withActions = screen.getAllByRole('button').find((b) => b.tagName === 'DIV')!;
    fireEvent.keyDown(withActions, { key: 'Enter' });
    fireEvent.keyDown(withActions, { key: ' ' });
    fireEvent.click(screen.getByRole('button', { name: 'off' }));
    expect(onPress.mock.calls).toEqual([['plain'], ['actions'], ['actions']]);
  });

  it('the actions are reachable with Tab and do not press the row', () => {
    const onPress = vi.fn();
    const onClose = vi.fn();
    render(
      <List aria-label="Pestañas">
        <ListRow
          title="main.ts"
          subtitle="src"
          meta="3"
          icon={<span>i</span>}
          onPress={onPress}
          actions={<IconButton icon={<span>x</span>} label="Cerrar" onClick={onClose} />}
        />
      </List>,
    );
    const row = screen.getByRole('option');
    const close = screen.getByRole('button', { name: 'Cerrar' });
    expect(row.contains(close)).toBe(true);
    // The row is the list's tab stop and the action is the next one (not taken out of the order).
    expect(row.tabIndex).toBe(0);
    expect(close.tabIndex).toBe(0);
    expect(close.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    // The action only shows while the row is hovered or has the focus inside it.
    expect(sheet).toMatch(/\.ui-list-row:focus-within \.ui-list-row-actions/);
    close.focus();
    fireEvent.keyDown(close, { key: 'Enter' });
    fireEvent.keyDown(close, { key: 'ArrowDown' });
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(close);
  });

  it('is as tall as --row-h and indents by depth', () => {
    render(<ListRow title="hijo" depth={2} />);
    const row = screen.getByRole('button', { name: 'hijo' });
    expect(row.style.getPropertyValue('--ui-row-depth')).toBe('2');
    expect(sheet).toMatch(/\.ui-list-row \{[^}]*height: var\(--row-h\)/);
    // Only transform and opacity animate.
    expect(sheet).not.toMatch(/transition: (?!opacity|none|transform)/);
  });
});
