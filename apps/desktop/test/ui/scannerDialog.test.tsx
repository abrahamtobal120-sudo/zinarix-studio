// @vitest-environment jsdom
// F4.7.1: the port scanner dialog on ui/ controls. The authorization gate for public targets and
// the scan itself behave as before.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scanner } from '../../src/renderer/components/Scanner';
import { SecurityCenter } from '../../src/renderer/components/SecurityCenter';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn() }));

type Ev = { type: string; requestId: string; done: number; total: number };

function setup() {
  let emit: (ev: Ev) => void = () => {};
  let finish: (v: unknown) => void = () => {};
  const scan = vi.fn(
    (id: string, _opts?: unknown) =>
      new Promise((res) => {
        finish = res;
        emit({ type: 'scan:progress', requestId: id, done: 1, total: 4 });
      }),
  );
  (window as unknown as { omni: unknown }).omni = {
    on: (fn: (ev: Ev) => void) => {
      emit = fn;
      return () => {};
    },
    security: { scan, scanAbort: vi.fn() },
  };
  return { scan, finish: (v: unknown) => finish(v) };
}

afterEach(() => cleanup());

describe('Scanner dialog (F4.7.1)', () => {
  it('a public target needs the authorization box before scanning', () => {
    const { scan } = setup();
    render(<Scanner />);
    fireEvent.change(screen.getByLabelText(/objetivo|target/i), {
      target: { value: 'example.com' },
    });
    const runBtn = screen.getByRole('button', { name: /escanear|scan/i });
    expect((runBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /autoriz|authoriz|permission/i }));
    expect((runBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(runBtn);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('presets are a radio group and the scan shows a ProgressBar', async () => {
    const { scan, finish } = setup();
    render(<Scanner />);
    const group = screen.getByRole('radiogroup');
    const radios = group.querySelectorAll('[role="radio"]');
    expect(radios.length).toBe(5);
    fireEvent.click(radios[2]!);
    expect(radios[2]!.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /escanear|scan/i }));
    const bar = await screen.findByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('25');
    expect(scan.mock.calls[0]![1]).toMatchObject({
      ports: '80,443,3000,5000,5173,8000,8080,8443,8888',
    });
    await act(async () => finish({ hosts: [], scannedPorts: 9 }));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  });
});

describe('SecurityCenter (F4.7.1)', () => {
  it('uses ui/ controls only', () => {
    (window as unknown as { omni: unknown }).omni = {};
    const { container } = render(<SecurityCenter />);
    expect(container.ownerDocument.querySelectorAll('button:not([data-ui])').length).toBe(0);
    expect(container.ownerDocument.querySelectorAll('input:not([data-ui])').length).toBe(0);
    expect(screen.getByRole('button', { name: /cerrar|close/i })).toBeTruthy();
  });
});
