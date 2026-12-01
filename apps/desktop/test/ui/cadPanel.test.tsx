// @vitest-environment jsdom
// F4.13.6a: the CAD panel and views on the ui/ components (RM recipe).
import { readdirSync, readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CadPanel } from '../../src/renderer/components/cad/CadPanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

const DIR = 'apps/desktop/src/renderer/components/cad';

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  setState({ workspace: { root: 'C:/proj', name: 'proj' } as never });
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F4.13.6a CAD', () => {
  it('no cad .tsx file has raw controls left', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const src = readFileSync(`${DIR}/${f}`, 'utf8');
      expect([f, src.match(/<(button|input|select|textarea)\b/g)]).toEqual([f, null]);
    }
  });

  it('the panel fields have visible labels and the files are buttons', async () => {
    setOmni({
      cad: {
        engines: vi.fn().mockResolvedValue({ native: null, builtin: true, blender: null }),
      },
      workspace: { listFiles: vi.fn().mockResolvedValue(['modelos/caja.scad']) },
      printers: { list: vi.fn().mockResolvedValue([]) },
    });
    render(<CadPanel />);
    expect(await screen.findByRole('button', { name: /caja\.scad/ })).toBeTruthy();
    expect(screen.getByLabelText(/^(plantilla|template)$/i).tagName).toBe('SELECT');
    expect(screen.getByLabelText(/^(archivo|file)$/i).tagName).toBe('INPUT');
    expect(screen.getByRole('button', { name: /^(buscar otra vez|look again)$/i })).toBeTruthy();
  });

  it('"Add printer" opens a form whose fields are labelled', async () => {
    setOmni({
      cad: {
        engines: vi.fn().mockResolvedValue({ native: null, builtin: true, blender: null }),
      },
      workspace: { listFiles: vi.fn().mockResolvedValue([]) },
      printers: { list: vi.fn().mockResolvedValue([]) },
    });
    render(<CadPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /impresora|printer/i }));
    expect(screen.getByLabelText(/^(dirección|address)$/i).tagName).toBe('INPUT');
    const save = screen.getByRole('button', { name: /^(guardar|save)$/i }) as HTMLButtonElement;
    expect(save.type).toBe('submit');
    expect(save.disabled).toBe(true);
  });

  it('a failed list of printers is an error with Retry, not "no printers"', async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error('EACCES'))
      .mockResolvedValue([
        { id: 'p1', name: 'Ender', kind: 'octoprint', url: 'http://x', hasKey: false },
      ]);
    setOmni({
      cad: {
        engines: vi.fn().mockResolvedValue({ native: null, builtin: true, blender: null }),
      },
      workspace: { listFiles: vi.fn().mockResolvedValue([]) },
      printers: { list, status: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    render(<CadPanel />);
    const alert = await screen.findByText(
      /no se pudo leer la lista de impresoras|could not read the list of printers/i,
    );
    expect(alert.closest('[role="alert"]')).toBeTruthy();
    expect(screen.queryByText(/agrega tu impresora|add your printer/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^(reintentar|retry)$/i }));
    expect(await screen.findByText('Ender')).toBeTruthy();
  });

  it('a folder without models shows the empty state', async () => {
    setOmni({
      cad: {
        engines: vi.fn().mockResolvedValue({ native: null, builtin: true, blender: null }),
      },
      workspace: { listFiles: vi.fn().mockResolvedValue(['a.txt']) },
      printers: { list: vi.fn().mockResolvedValue([]) },
    });
    const { container } = render(<CadPanel />);
    const empty = await screen.findByText(/no tiene modelos \(\.scad|has no models \(\.scad/i);
    expect(empty.closest('.ui-panel-state')).toBeTruthy();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
