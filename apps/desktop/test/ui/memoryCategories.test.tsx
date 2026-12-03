// @vitest-environment jsdom
// Fase 2.4b: Settings › Memories by category (filter, groups, move) and the topics that are never
// saved (built-in on/off, own words, try a text, the warning while typing, deleting old ones).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEvent, MemorySensitiveView, MemoryView } from '../../src/shared/api';
import {
  cleanSensitive,
  guessCategory,
  SensitiveMemoryError,
  sensitiveMatch,
  type SensitiveSettings,
} from '../../src/shared/memoryCategories';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn(async () => true) }));

const { MemoriesSection } = await import('../../src/renderer/components/KnowledgeSettings');
const { clearToasts, ToastViewport } = await import('../../src/renderer/ui');

let mems: MemoryView[];
let settings: SensitiveSettings;
let knowledge: Record<string, ReturnType<typeof vi.fn>>;

const view = (): MemorySensitiveView => ({
  settings,
  matching: mems
    .map((m) => ({ m, hit: sensitiveMatch(m.text, settings) }))
    .filter((x) => x.hit)
    .map((x) => ({ id: x.m.id, topic: x.hit!.topic })),
});

beforeEach(() => {
  mems = [
    {
      id: 'a',
      text: 'Responde siempre en español',
      scope: 'global',
      created: 4,
      category: 'preferences',
    },
    { id: 'b', text: 'Usa pnpm, no npm', scope: 'global', created: 3, category: 'tools' },
    { id: 'c', text: 'Mi jefe se llama Ana', scope: 'global', created: 2, category: 'people' },
    { id: 'd', text: 'Mi ex se llama Laura', scope: 'global', created: 1, category: 'people' },
  ];
  settings = cleanSensitive({});
  knowledge = {
    memories: vi.fn(async () => mems),
    sensitive: vi.fn(async () => view()),
    setSensitive: vi.fn(async (s: SensitiveSettings) => {
      settings = cleanSensitive(s);
      return view();
    }),
    forgetSensitive: vi.fn(async () => {
      const ids = new Set(view().matching.map((m) => m.id));
      mems = mems.filter((m) => !ids.has(m.id));
      return ids.size;
    }),
    setMemoryCategory: vi.fn(async (id: string, category: MemoryView['category']) => {
      mems = mems.map((m) => (m.id === id ? { ...m, category } : m));
      return true;
    }),
    addMemory: vi.fn(async (text: string, scope: 'global' | 'project', category?: string) => {
      const hit = sensitiveMatch(text, settings);
      if (hit)
        throw new Error(`Error invoking remote method: ${new SensitiveMemoryError(hit).message}`);
      const m: MemoryView = {
        id: `n${mems.length}`,
        text,
        scope,
        created: 9,
        category: (category as MemoryView['category']) ?? guessCategory(text, scope),
      };
      mems = [m, ...mems];
      return m;
    }),
    updateMemory: vi.fn(async () => true),
    removeMemory: vi.fn(async () => true),
    tidyState: vi.fn(async () => ({ auto: true, running: false, proposals: [] })),
  };
  (window as unknown as { omni: unknown }).omni = {
    knowledge,
    on: (_cb: (ev: AppEvent) => void) => () => undefined,
  };
});
afterEach(() => {
  cleanup();
  clearToasts();
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('Fase 2.4b memory categories', () => {
  it('groups memories by category, filters and moves one', async () => {
    render(<MemoriesSection />);
    await screen.findByText('Usa pnpm, no npm');
    // Groups with a heading each, only the ones that have memories.
    expect(screen.getByRole('list', { name: 'People' }).querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByRole('list', { name: 'Tools' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Project' })).toBeNull();
    // The filter, with counts.
    fireEvent.click(screen.getByRole('radio', { name: 'Tools (1)' }));
    expect(screen.queryByText('Mi jefe se llama Ana')).toBeNull();
    expect(screen.getByText('Usa pnpm, no npm')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Project (0)' }));
    expect(screen.getByText('No memories in this category.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'All (4)' }));
    // Move "Usa pnpm" to preferences.
    const select = screen.getByRole('combobox', {
      name: 'Category of the memory: Usa pnpm, no npm',
    }) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'preferences' } });
    await waitFor(() =>
      expect(knowledge.setMemoryCategory).toHaveBeenCalledWith('b', 'preferences'),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Preferences' })).getByText('Usa pnpm, no npm'),
      ).toBeTruthy(),
    );
  });

  it('adds with a chosen or automatic category', async () => {
    render(<MemoriesSection />);
    await screen.findByText('Usa pnpm, no npm');
    const input = screen.getByRole('textbox', { name: /Always use pnpm/ });
    fireEvent.change(input, { target: { value: 'Usa Docker para la base de datos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(knowledge.addMemory).toHaveBeenCalledWith(
        'Usa Docker para la base de datos',
        'global',
        undefined,
      ),
    );
    fireEvent.change(input, { target: { value: 'Revisar los PR los lunes' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category of the memory' }), {
      target: { value: 'project' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(knowledge.addMemory).toHaveBeenCalledWith(
        'Revisar los PR los lunes',
        'global',
        'project',
      ),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Project' })).getByText('Revisar los PR los lunes'),
      ).toBeTruthy(),
    );
  });
});

describe('Fase 2.4b topics that are never saved', () => {
  it('warns while typing and does not let a sensitive memory be added', async () => {
    render(
      <>
        <MemoriesSection />
        <ToastViewport />
      </>,
    );
    await screen.findByText('Usa pnpm, no npm');
    const input = screen.getByRole('textbox', { name: /Always use pnpm/ });
    fireEvent.change(input, { target: { value: 'Tengo diabetes tipo 2' } });
    expect(
      screen.getByText('It will not be saved: it is about a topic that is never saved (Health).'),
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(knowledge.addMemory).not.toHaveBeenCalled();
  });

  it('turns topics on and off, adds own words, tries a text and deletes old memories', async () => {
    render(
      <>
        <MemoriesSection />
        <ToastViewport />
      </>,
    );
    const panel = (await screen.findByRole('region', {
      name: 'Topics that are never saved',
    })) as HTMLElement;
    const p = within(panel);
    // Every built-in topic is on by default.
    const health = p.getByRole('checkbox', { name: /^Health/ }) as HTMLInputElement;
    expect(health.checked).toBe(true);
    expect(p.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(health);
    await waitFor(() =>
      expect(knowledge.setSensitive).toHaveBeenLastCalledWith({ off: ['health'], custom: [] }),
    );
    await waitFor(() =>
      expect((p.getByRole('checkbox', { name: /^Health/ }) as HTMLInputElement).checked).toBe(
        false,
      ),
    );

    // Try a text.
    const trial = p.getByRole('textbox', { name: 'Try a text' });
    fireEvent.change(trial, { target: { value: 'Mi ex se llama Laura' } });
    expect(p.getByText('It would be saved.')).toBeTruthy();

    // An own topic: then the same text is blocked, and an old memory touches it.
    fireEvent.change(p.getByRole('textbox', { name: 'Your own topics' }), {
      target: { value: 'mi ex' },
    });
    fireEvent.click(p.getByRole('button', { name: 'Add topic' }));
    await waitFor(() =>
      expect(knowledge.setSensitive).toHaveBeenLastCalledWith({
        off: ['health'],
        custom: ['mi ex'],
      }),
    );
    await p.findByText('mi ex');
    expect(p.getByText('It would not be saved: your topic "mi ex" ("mi ex").')).toBeTruthy();
    expect(
      p.getByText('1 memory saved earlier touches these topics. It is no longer shown to the AI.'),
    ).toBeTruthy();
    // The old memory is marked in the list.
    expect(
      within(screen.getByRole('list', { name: 'People' })).getByText('Hidden from the AI'),
    ).toBeTruthy();
    fireEvent.click(p.getByRole('button', { name: 'Delete it' }));
    await waitFor(() => expect(knowledge.forgetSensitive).toHaveBeenCalled());
    await screen.findByText('1 memory deleted.');
    await waitFor(() => expect(p.queryByText(/saved earlier/)).toBeNull());

    // Remove the own topic.
    fireEvent.click(p.getByRole('button', { name: 'Remove "mi ex"' }));
    await waitFor(() =>
      expect(knowledge.setSensitive).toHaveBeenLastCalledWith({ off: ['health'], custom: [] }),
    );
  });

  it('a memory refused by main says which topic', async () => {
    settings = cleanSensitive({ off: [], custom: [] });
    render(
      <>
        <MemoriesSection />
        <ToastViewport />
      </>,
    );
    await screen.findByText('Usa pnpm, no npm');
    // The window did not know yet (e.g. another window added the topic): main refuses.
    settings = cleanSensitive({ off: [], custom: ['laura'] });
    fireEvent.change(screen.getByRole('textbox', { name: /Always use pnpm/ }), {
      target: { value: 'Laura revisa el diseño' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(
      'Not saved: your topic "laura" is one of the topics that are never saved.',
    );
  });
});
