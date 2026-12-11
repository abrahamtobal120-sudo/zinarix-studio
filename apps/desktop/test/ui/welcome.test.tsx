// @vitest-environment jsdom
// F3.2.4: the start screen has three blocks in reading order (Start, Recent, Useful shortcuts),
// a "Connect an AI" card only while no AI is connected, and an empty state with no recents.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { Welcome, shortPath } from '../../src/renderer/layout/Welcome';
import { getState, setState } from '../../src/renderer/store';
import { t } from '../../src/renderer/i18n';

const recent = vi.fn();
const many = Array.from({ length: 10 }, (_, i) => ({ path: `C:/p/proj${i}`, name: `proj${i}` }));

function setOmni() {
  const never = new Proxy({}, { get: () => () => new Promise(() => {}) });
  (window as unknown as { omni: unknown }).omni = {
    workspace: { recent, openDialog: vi.fn(() => Promise.resolve(null)) },
    app: never,
  };
}

beforeEach(() => {
  recent.mockReset();
  setOmni();
  setState({
    workspace: null,
    models: [],
    modal: null,
    settings: { ...getState().settings, defaultModel: null },
  });
});
afterEach(cleanup);

async function draw() {
  render(<Welcome />);
  await act(async () => {
    await Promise.resolve();
  });
}

describe('Welcome', () => {
  it('shows the three blocks in reading order and at most 8 recents', async () => {
    recent.mockResolvedValue(many);
    await draw();
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual([
      t('stStart'),
      t('stFirstDiff'),
      t('recentFolders'),
      t('stShortcuts'),
      t('stConnectTitle'),
    ]);
    const list = screen.getByRole('list', { name: t('recentFolders') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
    expect(within(list).getByText('C:/p/proj0')).toBeTruthy();
    const keys = screen.getByRole('list', { name: t('stShortcuts') });
    expect(within(keys).getAllByRole('listitem')).toHaveLength(5);
  });

  it('keeps Tab in reading order with project actions first', async () => {
    recent.mockResolvedValue(many.slice(0, 2));
    await draw();
    const stops = [...document.querySelectorAll<HTMLElement>('button, [tabindex]')].filter(
      (el) => el.tabIndex >= 0,
    );
    expect(stops.map((el) => el.textContent?.trim())).toEqual([
      t('openFolder'),
      t('gitClone'),
      t('stNewChat'),
      t('stRemoteAccess'),
      expect.stringContaining('proj0'),
      expect.stringContaining(t('welcomeQuickOpen')),
      t('connectProvider'),
    ]);
  });

  it('opens the setup for remote access from the start screen', async () => {
    recent.mockResolvedValue([]);
    await draw();
    fireEvent.click(screen.getByRole('button', { name: t('stRemoteAccess') }));
    expect(getState().modal).toEqual({ kind: 'settings', section: 'phone' });
  });

  it('drops the AI card once an AI is connected', async () => {
    recent.mockResolvedValue([]);
    setState({ settings: { ...getState().settings, defaultModel: 'ollama/qwen' } });
    await draw();
    expect(screen.queryByText(t('stConnectTitle'))).toBeNull();
  });

  it('shows an empty state with no recent folders', async () => {
    recent.mockResolvedValue([]);
    await draw();
    expect(screen.getByText(t('stNoRecent'))).toBeTruthy();
    expect(screen.queryByRole('list', { name: t('recentFolders') })).toBeNull();
  });

  it('highlights the Start block while files are dragged over it', async () => {
    recent.mockResolvedValue([]);
    await draw();
    const block = screen.getByRole('region', { name: t('stStart') });
    const files = { dataTransfer: { types: ['Files'] } };
    fireEvent.dragEnter(block, files);
    expect(block.classList.contains('is-over')).toBe(true);
    expect(within(block).getByText(t('dropRelease'))).toBeTruthy();
    fireEvent.dragLeave(block, files);
    expect(block.classList.contains('is-over')).toBe(false);
  });
});

describe('shortPath', () => {
  it('shows the home folder as ~ with / separators', () => {
    expect(shortPath('C:\\Users\\ana\\Downloads\\zinarix-studio')).toBe(
      '~/Downloads/zinarix-studio',
    );
    expect(shortPath('/home/ana/code/app')).toBe('~/code/app');
    expect(shortPath('/Users/ana')).toBe('~');
  });
  it('leaves other paths whole', () => {
    expect(shortPath('D:\\work\\app')).toBe('D:/work/app');
    expect(shortPath('/opt/app')).toBe('/opt/app');
  });
});
