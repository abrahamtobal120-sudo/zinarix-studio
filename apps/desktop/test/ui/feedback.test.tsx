// @vitest-environment jsdom
// Redesign F1.4.9: Spinner, ProgressBar, Badge and Kbd.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Badge, Button, Kbd, ProgressBar, Spinner } from '../../src/renderer/ui';

const UI_DIR = join(__dirname, '../../src/renderer/ui');
const sheet = readFileSync(join(UI_DIR, 'feedback.css'), 'utf8');
/** The declarations of one rule, by its exact selector. */
const rule = (selector: string) => {
  const at = sheet.indexOf(`\n  ${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return sheet.slice(at, sheet.indexOf('}', at));
};

afterEach(cleanup);

describe('Spinner', () => {
  it('has three sizes and is decoration without a label', () => {
    const { container } = render(
      <>
        <Spinner size="sm" />
        <Spinner />
        <Spinner size="lg" />
      </>,
    );
    const rings = [...container.querySelectorAll('.ui-spinner')];
    expect(rings.map((r) => r.className)).toEqual([
      'ui-spinner ui-spinner-sm',
      'ui-spinner ui-spinner-md',
      'ui-spinner ui-spinner-lg',
    ]);
    expect(rings.every((r) => r.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('with a label it is a status that screen readers can read', () => {
    render(<Spinner label="Cargando archivos…" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Cargando archivos…');
    expect(status.querySelector('.ui-spinner')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('there is one @keyframes ui-spin in ui/, and the loading Button still gets its ring', () => {
    const all = readdirSync(UI_DIR)
      .filter((f) => f.endsWith('.css'))
      .map((f) => readFileSync(join(UI_DIR, f), 'utf8'))
      .join('\n');
    expect(all.match(/@keyframes ui-spin\b/g)).toHaveLength(1);
    expect(sheet).toContain('@keyframes ui-spin {');
    expect(rule('.ui-spinner')).toContain('animation: ui-spin ');
    render(<Button loading>Guardar</Button>);
    expect(screen.getByRole('button').querySelector('.ui-spinner')).toBeTruthy();
  });
});

describe('ProgressBar', () => {
  it('aria-valuenow reflects value, as a whole percentage', () => {
    const { rerender } = render(<ProgressBar label="Descarga" value={0.42} />);
    const bar = screen.getByRole('progressbar', { name: 'Descarga' });
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-valuenow')).toBe('42');
    const fill = bar.querySelector<HTMLElement>('.ui-progress-fill')!;
    expect(fill.style.transform).toBe('scaleX(0.42)');
    expect(fill.style.width).toBe('');

    rerender(<ProgressBar label="Descarga" value={1} />);
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect(fill.style.transform).toBe('scaleX(1)');
    expect(bar.className).toContain('is-complete');
  });

  it('clamps values outside 0–1', () => {
    const { rerender } = render(<ProgressBar label="x" value={-3} />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    rerender(<ProgressBar label="x" value={7} />);
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect(bar.querySelector<HTMLElement>('.ui-progress-fill')!.style.transform).toBe('scaleX(1)');
  });

  it('without a value it is indeterminate: no aria-valuenow', () => {
    const { rerender } = render(<ProgressBar label="Buscando" />);
    const bar = screen.getByRole('progressbar', { name: 'Buscando' });
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(bar.className).toContain('is-indeterminate');
    expect(bar.querySelector<HTMLElement>('.ui-progress-fill')!.style.transform).toBe('');
    rerender(<ProgressBar label="Buscando" value={null} />);
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    rerender(<ProgressBar label="Buscando" value={Number.NaN} />);
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('never animates width: the fill moves with transform from the left edge (M-02)', () => {
    const fill = rule('.ui-progress-fill');
    expect(fill).toContain('transform-origin: left;');
    expect(fill).toMatch(/transition: transform var\(--motion-[a-z]+\)/);
    // No transition or animation of feedback.css names `width`, and no keyframe sets it.
    const moving = [...sheet.matchAll(/(?:transition|animation)[a-z-]*:\s*([^;]+);/g)].map(
      (m) => m[1]!,
    );
    expect(moving.length).toBeGreaterThan(0);
    expect(moving.filter((d) => /\b(width|all)\b/.test(d))).toEqual([]);
    for (const frames of sheet.matchAll(/@keyframes [\w-]+ \{([\s\S]*?\}\s*)\}/g)) {
      const props = [...frames[1]!.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]);
      // F5.4.3: `stroke-dashoffset` draws the check of SuccessCheck. It only repaints a small
      // SVG path and never moves layout, so it is the one other property allowed here.
      expect(
        props.filter((p) => p !== 'transform' && p !== 'opacity' && p !== 'stroke-dashoffset'),
      ).toEqual([]);
    }
  });

  it('with reduced motion nothing travels (data-motion, which also carries the system setting)', () => {
    // F5.1.3: only the attribute decides, so the preference 'off' wins over the system.
    expect(sheet).not.toContain('prefers-reduced-motion');
    expect(rule(":root[data-motion='reduce'] .ui-progress-fill")).toContain('transition: none;');
    expect(
      rule(":root[data-motion='reduce'] .ui-progress.is-indeterminate .ui-progress-fill"),
    ).toContain('animation: ui-progress-fade ');
  });
});

describe('Badge', () => {
  it('has the five state tones (and keeps accent)', () => {
    const tones = ['neutral', 'info', 'ok', 'warn', 'danger', 'accent'] as const;
    render(
      <>
        {tones.map((tone) => (
          <Badge key={tone} tone={tone}>
            {tone}
          </Badge>
        ))}
      </>,
    );
    for (const tone of tones) {
      expect(screen.getByText(tone).className).toBe(`ui-badge ui-badge-${tone}`);
      expect(sheet).toContain(`.ui-badge-${tone} {`);
    }
  });

  it('draws an icon before the text, hidden from screen readers', () => {
    render(
      <Badge tone="danger" icon={<svg data-testid="ico" />} className="mine">
        2 errores
      </Badge>,
    );
    const badge = screen.getByText('2 errores');
    expect(badge.className).toBe('ui-badge ui-badge-danger mine');
    const icon = screen.getByTestId('ico').parentElement!;
    expect(icon.className).toBe('ui-badge-icon');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(badge.firstElementChild).toBe(icon);
  });

  it('without icon it renders only its content', () => {
    render(<Badge>Local</Badge>);
    expect(screen.getByText('Local').children).toHaveLength(0);
  });
});

describe('Kbd', () => {
  const keysOf = (el: HTMLElement) =>
    [...el.querySelectorAll('.ui-kbd-key')].map((k) => k.textContent);

  it('draws one key per part', () => {
    render(<Kbd keys="Ctrl+Shift+P" mac={false} className="mine" />);
    const kbd = screen.getByLabelText('Ctrl+Shift+P');
    expect(kbd.tagName).toBe('KBD');
    expect(kbd.className).toBe('ui-kbd mine');
    expect(keysOf(kbd)).toEqual(['Ctrl', 'Shift', 'P']);
  });

  it('on macOS shows ⌘ and the other modifier symbols, with readable names', () => {
    render(<Kbd keys="Ctrl+Shift+Alt+P" mac />);
    const kbd = screen.getByLabelText('Cmd+Shift+Option+P');
    expect(keysOf(kbd)).toEqual(['⌘', '⇧', '⌥', 'P']);
  });

  it('keeps the plus key and ignores stray spaces', () => {
    render(
      <>
        <Kbd keys="Ctrl++" mac={false} />
        <Kbd keys=" Ctrl + K " mac={false} />
      </>,
    );
    expect(keysOf(screen.getByLabelText('Ctrl++'))).toEqual(['Ctrl', '+']);
    expect(keysOf(screen.getByLabelText('Ctrl + K'))).toEqual(['Ctrl', 'K']);
  });

  it('follows the platform when `mac` is not given (not a Mac in the tests)', () => {
    render(<Kbd keys="Ctrl+S" />);
    expect(keysOf(screen.getByLabelText('Ctrl+S'))).toEqual(['Ctrl', 'S']);
  });
});
