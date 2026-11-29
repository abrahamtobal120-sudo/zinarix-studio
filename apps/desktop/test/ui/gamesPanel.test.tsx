// @vitest-environment jsdom
// F4.13.6b: the Games panel and the scene viewer on the ui/ components.
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GamesPanel } from '../../src/renderer/components/games/GamesPanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

const workspace = { root: 'C:/w', name: 'w' } as never;

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  setState({ workspace });
});
afterEach(() => {
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F4.13.6b Games panel', () => {
  it('an empty folder shows the empty state with its action, and the template radios move with the arrows', async () => {
    setOmni({
      games: {
        status: vi.fn().mockResolvedValue({ state: 'ready', exe: 'godot', version: '4.3' }),
        scan: vi.fn().mockResolvedValue({ godot: [], others: [], web: [] }),
      },
    });
    render(<GamesPanel />);
    const create = await screen.findAllByRole('button', { name: /nuevo juego|new game/i });
    fireEvent.click(create[create.length - 1]!);
    const radios = await screen.findAllByRole('radio');
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radios[0]!, { key: 'ArrowDown' });
    expect(screen.getAllByRole('radio')[1]!.getAttribute('aria-checked')).toBe('true');
    // The name and folder fields have visible labels.
    expect(screen.getByLabelText(/nombre del juego|game name/i)).toBeTruthy();
    expect(screen.getByLabelText(/carpeta|folder/i)).toBeTruthy();
  });

  it('the files have no raw controls left', () => {
    for (const f of ['GamesPanel.tsx', 'SceneView.tsx']) {
      const src = readFileSync(`apps/desktop/src/renderer/components/games/${f}`, 'utf8');
      expect(src.match(/<(button|input|select|textarea)\b/g), f).toBeNull();
    }
  });
});
