// @vitest-environment jsdom
// Rediseño F7.4.9: the dialog before the diagnostic bundle is saved. One checkbox per section
// plus "incluir atajos", the size main measured for what is chosen, "Ver contenido" (the JSON
// in a read-only tab) and "Guardar…" (main asks where); failures are said, never silent.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
  return mem;
});

// Monaco does not load outside the app (the store imports it).
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
const said = vi.hoisted(() => [] as { text: string; urgent: boolean }[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return {
    ...real,
    announce: (text: string, o?: { urgent?: boolean }) =>
      void said.push({ text, urgent: !!o?.urgent }),
  };
});
const shown = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/components/dev/bundleTab', () => ({
  BUNDLE_TAB: '::dev/zinarix-diagnostico.json',
  openBundleText: async (text: string) => void shown.push(text),
}));

import { DEV_BUNDLE_SECTIONS, type DevBundleOptions } from '../../src/shared/api';
import { formatBytes } from '../../src/renderer/components/dev/BundleDialog';
import { ToolsPanel } from '../../src/renderer/components/dev/ToolsPanel';
import { tdev, type KeyDev } from '../../src/renderer/components/dev/devStrings';
import { getState, setState } from '../../src/renderer/store';

/** What reached `dev:exportBundle`. */
let asked: DevBundleOptions[];
let failPreview: boolean;
let failSave: boolean;
let savePath: string | null;

const TEXT = '{"format":"zinarix-diagnostic"}';
const BYTES = 12_345;

beforeEach(() => {
  asked = [];
  failPreview = false;
  failSave = false;
  savePath = 'C:/Docs/zinarix-diagnostico-2026-11-30.json';
  said.length = 0;
  shown.length = 0;
  (window as unknown as { omni: unknown }).omni = {
    app: { relaunch: async () => undefined },
    dev: {
      exportBundle: async (o: DevBundleOptions) => {
        asked.push(o);
        if (o.preview) {
          if (failPreview) throw new Error('refused');
          return { path: null, bytes: BYTES, text: TEXT };
        }
        if (failSave) throw new Error('disk full');
        return { path: savePath, bytes: savePath ? BYTES : 0 };
      },
    },
    on: () => () => undefined,
  };
  act(() => setState({ prefs: { ...getState().prefs, devMode: true } }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mem.clear();
});

const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const label = (s: string) => tdev(`dbSec_${s}` as KeyDev);
const sizeText = () => tdev('dbSize', { size: formatBytes(BYTES) });

async function openDialog() {
  render(<ToolsPanel />);
  fireEvent.click(btn(tdev('dbExport')));
  await screen.findByRole('dialog', { name: tdev('dbDialogTitle') });
  await screen.findByText(sizeText());
}

describe('diagnostic bundle dialog (F7.4.9)', () => {
  it('lists the 9 sections, all chosen, and the size main measured', async () => {
    await openDialog();
    for (const s of DEV_BUNDLE_SECTIONS) expect(box(label(s)).checked).toBe(true);
    expect(box(tdev('dbKeybindings')).checked).toBe(true);
    expect(screen.getByText(tdev('dbNever'))).toBeTruthy();
    const first = asked[0]!;
    expect(first).toMatchObject({ sections: [...DEV_BUNDLE_SECTIONS], keybindings: true });
    expect(first.preview).toBe(true);
    // The window's own parts travel with the request (the layout and the last perf measure).
    expect(first.layout).toBeTypeOf('object');
    expect(first.perf).toBeTypeOf('object');
  });

  it('a section unticked is measured again without it; atajos follow preferences', async () => {
    await openDialog();
    fireEvent.click(box(label('log')));
    await waitFor(() => expect(asked.at(-1)!.sections).not.toContain('log'));
    fireEvent.click(box(tdev('dbKeybindings')));
    await waitFor(() => expect(asked.at(-1)!.keybindings).toBe(false));
    fireEvent.click(box(label('prefs')));
    await waitFor(() => expect(box(tdev('dbKeybindings')).disabled).toBe(true));
  });

  it('with nothing chosen it says so and cannot be saved or viewed', async () => {
    await openDialog();
    for (const s of DEV_BUNDLE_SECTIONS) fireEvent.click(box(label(s)));
    expect(await screen.findByText(tdev('dbNone'))).toBeTruthy();
    expect(btn(tdev('dbSave')).disabled).toBe(true);
    expect(btn(tdev('dbView')).disabled).toBe(true);
  });

  it('"Ver contenido" opens the JSON main built in the read-only tab', async () => {
    await openDialog();
    fireEvent.click(btn(tdev('dbView')));
    await waitFor(() => expect(shown).toEqual([TEXT]));
    expect(asked.at(-1)!.preview).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said.some((x) => x.text === tdev('dbOpened'))).toBe(true);
  });

  it('"Guardar…" asks main to save; cancelling keeps the dialog, saving says where', async () => {
    savePath = null;
    await openDialog();
    fireEvent.click(btn(tdev('dbSave')));
    await waitFor(() => expect(asked.at(-1)!.preview).toBeUndefined());
    expect(screen.getByRole('dialog')).toBeTruthy();
    savePath = 'C:/Docs/b.json';
    fireEvent.click(btn(tdev('dbSave')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said.some((x) => x.text === tdev('dbSaved', { path: 'C:/Docs/b.json' }))).toBe(true);
  });

  it('a failure to measure offers Reintentar; a failure to save is an alert', async () => {
    failPreview = true;
    render(<ToolsPanel />);
    fireEvent.click(btn(tdev('dbExport')));
    expect(await screen.findByText(tdev('dbPrepareError'))).toBeTruthy();
    failPreview = false;
    fireEvent.click(btn(tdev('dbRetry')));
    await screen.findByText(sizeText());
    failSave = true;
    fireEvent.click(btn(tdev('dbSave')));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(tdev('dbSaveError'));
    expect(said.some((x) => x.text === tdev('dbSaveError') && x.urgent)).toBe(true);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('formatBytes', () => {
    expect(formatBytes(500)).toMatch(/^500 B$/);
    expect(formatBytes(2048)).toMatch(/^2 KB$/);
    expect(formatBytes(3 * 1024 * 1024)).toMatch(/^3 MB$/);
  });
});
