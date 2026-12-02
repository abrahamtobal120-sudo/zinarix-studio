// @vitest-environment jsdom
// "Ver detalles de lo que hizo la IA": inside an open tool card, the exact arguments of the call,
// how long it took, who made it and the whole result (the card shows only its last part).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SHOWN_OUTPUT,
  ToolDetails,
  formatDuration,
  stepText,
} from '../../src/renderer/components/chat/ToolDetails';
import type { ToolStep } from '../../src/renderer/components/chat/types';

afterEach(cleanup);

const step = (over: Partial<ToolStep> = {}): ToolStep => ({
  kind: 'tool',
  id: 'c1',
  name: 'run_command',
  args: { command: 'npm test', cwd: 'apps' },
  status: 'ok',
  startedAt: 1000,
  endedAt: 5200,
  output: 'ok\nlisto',
  ...over,
});

function open(s: ToolStep) {
  const r = render(<ToolDetails step={s} />);
  const d = r.container.querySelector('details') as HTMLDetailsElement;
  d.open = true;
  fireEvent(d, new Event('toggle'));
  return r.container;
}

describe('ToolDetails', () => {
  it('formats durations', () => {
    expect(formatDuration(320)).toBe('320 ms');
    expect(formatDuration(4200)).toBe('4.2 s');
    expect(formatDuration(65_000)).toBe('1 min 05 s');
  });

  it('shows nothing until opened, then the arguments, the time and the result size', () => {
    const r = render(<ToolDetails step={step()} />);
    expect(r.container.querySelector('.tool-details-args')).toBeNull();
    cleanup();
    const c = open(step());
    expect(c.querySelector('.tool-details-args')?.textContent).toContain('"cwd": "apps"');
    expect(c.textContent).toContain('4.2 s');
    expect(c.textContent).toMatch(/8 characters · 2 lines/);
  });

  it('offers the whole result when the card only shows its end', () => {
    const big = 'a'.repeat(SHOWN_OUTPUT + 5);
    const c = open(step({ output: big }));
    expect(c.querySelector('.tool-details-full')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /show the full result/i }));
    expect(c.querySelector('.tool-details-full')?.textContent).toHaveLength(big.length);
  });

  it('says when there are no arguments and no output', () => {
    const c = open(step({ args: {}, output: undefined, endedAt: undefined, status: 'error' }));
    expect(c.textContent).toMatch(/no arguments/i);
    expect(c.textContent).toMatch(/returned no text/i);
  });

  it('copies the whole step as text', () => {
    const txt = stepText(step({ agent: 'openai/gpt', summary: 'salió 0' }));
    expect(txt).toContain('run_command (ok)');
    expect(txt).toContain('openai/gpt');
    expect(txt).toContain('"command": "npm test"');
    expect(txt).toContain('salió 0');
    expect(txt).toContain('listo');
  });
});
