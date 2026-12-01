// @vitest-environment jsdom
// Rediseño F7.4.5: "Peticiones de IA" of the developer panel. It lists the requests the main
// process keeps (newest first), filters them by provider and status, sums them up, shows every
// field of the chosen one, clears them and copies them as JSON, and polls while it is mounted.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

// Monaco does not load outside the app (the store imports it).
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
const said = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return { ...real, announce: (text: string) => void said.push(text) };
});

import { RequestsViewer } from '../../src/renderer/components/dev/RequestsViewer';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import type { DevRequestView } from '../../src/shared/api';

const req = (over: Partial<DevRequestView>): DevRequestView => ({
  id: 'r',
  startedAt: Date.UTC(2026, 10, 30, 15, 4, 5),
  provider: 'ollama',
  model: 'qwen2.5:7b',
  role: 'chat',
  host: '127.0.0.1',
  status: 200,
  errorKind: null,
  durationMs: 1500,
  firstTokenMs: 320,
  inputTokens: 100,
  outputTokens: 20,
  cachedTokens: 0,
  costUsd: 0,
  streamed: true,
  toolCalls: 0,
  retries: 0,
  ...over,
});

const LIST = [
  req({ id: 'a', model: 'qwen2.5:7b' }),
  req({
    id: 'b',
    provider: 'openai',
    model: 'gpt-x',
    host: 'api.openai.com',
    status: 401,
    errorKind: 'auth',
    durationMs: 500,
    firstTokenMs: null,
    inputTokens: 0,
    outputTokens: 0,
  }),
  req({ id: 'c', provider: 'openai', model: 'gpt-y', costUsd: 0.0123, role: 'agent' }),
];

let data: DevRequestView[];
let fail: Error | null;
let calls: string[];
let copied: string[];

// Only the rows of the list (the filters' native <option>s have that role too).
const options = () => {
  const list = screen.queryByRole('listbox', { name: tdev('rqList') });
  return list ? within(list).queryAllByRole('option') : [];
};
const total = (k: string) => document.querySelector(`[data-req="${k}"]`)!.textContent;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  data = [...LIST];
  fail = null;
  calls = [];
  said.length = 0;
  copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t: string) => void copied.push(t) },
  });
  (window as unknown as { omni: unknown }).omni = {
    dev: {
      requests: async () => {
        calls.push('requests');
        if (fail) throw fail;
        return data;
      },
      requestsClear: async () => {
        calls.push('requestsClear');
        data = [];
      },
    },
    on: () => () => undefined,
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function shown(n = 3) {
  render(<RequestsViewer />);
  await waitFor(() => expect(options()).toHaveLength(n));
}

describe('requests viewer (F7.4.5)', () => {
  it('says what is never kept, and lists the requests newest first with their figures', async () => {
    await shown();
    expect(screen.getByText(tdev('rqPrivacy'))).toBeTruthy();
    const [first, second, third] = options();
    expect(first!.textContent).toContain('gpt-y');
    expect(second!.textContent).toContain(tdev('rqError'));
    expect(third!.textContent).toContain('qwen2.5:7b');
    expect(third!.textContent).toContain('200');
    expect(third!.textContent).toContain('1.5 s');
    expect(third!.textContent).toContain('320 ms');
    expect(third!.textContent).toContain('100 / 20');
    // The row is named with its time, model, status and duration (status in words).
    expect(second!.getAttribute('aria-label')).toContain(`${tdev('rqError')} · 401`);
    expect(total('count')).toBe('3');
    expect(total('errors')).toBe('1');
    expect(total('cost')).toBe('$0.0123');
  });

  it('filters by provider and by status, and the totals follow', async () => {
    await shown();
    fireEvent.change(screen.getByRole('combobox', { name: tdev('rqProvider') }), {
      target: { value: 'openai' },
    });
    expect(options()).toHaveLength(2);
    fireEvent.change(screen.getByRole('combobox', { name: tdev('rqStatus') }), {
      target: { value: 'error' },
    });
    expect(options()).toHaveLength(1);
    expect(total('count')).toBe('1');
    fireEvent.change(screen.getByRole('combobox', { name: tdev('rqProvider') }), {
      target: { value: 'ollama' },
    });
    expect(screen.getByText(tdev('rqNoMatch'))).toBeTruthy();
  });

  it('shows every field of the chosen request, by keyboard too', async () => {
    await shown();
    const list = screen.getByRole('listbox', { name: tdev('rqList') });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    const second = options()[1]!;
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(list.getAttribute('aria-activedescendant')).toBe(second.id);
    const detail = within(screen.getByRole('region', { name: tdev('rqDetail') }));
    expect(detail.getByText('api.openai.com')).toBeTruthy();
    expect(detail.getByText('auth')).toBeTruthy();
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.getByText(tdev('rqDetailEmpty'))).toBeTruthy();
    fireEvent.click(options()[0]!);
    expect(
      within(screen.getByRole('region', { name: tdev('rqDetail') })).getByText(tdev('rqRoleAgent')),
    ).toBeTruthy();
  });

  it('copies what is shown as JSON with only the allowed fields', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: tdev('rqCopy') }));
    await waitFor(() => expect(copied).toHaveLength(1));
    const got = JSON.parse(copied[0]!) as DevRequestView[];
    expect(got.map((r) => r.id)).toEqual(['c', 'b', 'a']);
    expect(Object.keys(got[0]!)).toHaveLength(17);
    expect(said).toContain(tdev('rqCopied', { n: 3 }));
  });

  it('"Limpiar" empties the queue in the main process', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: tdev('rqClear') }));
    await waitFor(() => expect(screen.getByText(tdev('rqEmpty'))).toBeTruthy());
    expect(calls).toContain('requestsClear');
    expect(said).toContain(tdev('rqCleared'));
  });

  it('a new request shows up on the next poll', async () => {
    await shown();
    data = [...LIST, req({ id: 'd', model: 'llama3' })];
    await waitFor(() => expect(options()).toHaveLength(4), { timeout: 3000 });
    expect(options()[0]!.textContent).toContain('llama3');
  });

  it('a failed read is an error with "Reintentar"', async () => {
    fail = new Error('dev mode is off');
    render(<RequestsViewer />);
    await waitFor(() => expect(screen.getByText(tdev('rqLoadFailed'))).toBeTruthy());
    fail = null;
    fireEvent.click(screen.getByRole('button', { name: /Reintentar|Retry/ }));
    await waitFor(() => expect(options()).toHaveLength(3));
  });

  it('stops asking once it is gone', async () => {
    const view = render(<RequestsViewer />);
    await waitFor(() => expect(options()).toHaveLength(3));
    view.unmount();
    const n = calls.length;
    await new Promise((r) => setTimeout(r, 1800));
    expect(calls.length).toBe(n);
  });
});
