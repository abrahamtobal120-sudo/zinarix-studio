// @vitest-environment jsdom
// Redesign F4.1.3: the five menus of the message box ("+", rules, agent kit, mode and send) are
// ui/Menu: they open with the focus inside, the arrows reach every row (the two checkboxes of "+"
// too) and Esc gives the focus back to their button.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { WEB_TASK_DEFAULTS } from '../../src/shared/webTask';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActiveRulesView, AgentKitView } from '../../src/shared/api';
import type { ChatMode } from '../../src/shared/agentModes';
import { agentKitItems } from '../../src/renderer/components/AgentKitMenu';
import { ModeMenu } from '../../src/renderer/components/AgentPlan';
import { SendButton } from '../../src/renderer/components/ChatSendMenu';
import { AddMenu, rulesMenuItems } from '../../src/renderer/components/chat/Composer';

// Node's own localStorage is off in the tests: a small one in memory, before the modules load.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
// The phases panel and the games pull the editor in; the menu only needs the label of phases.
vi.mock('../../src/renderer/components/PhasesPanel', () => ({ ps: () => ({ menu: 'Fases' }) }));
vi.mock('../../src/renderer/components/OfflineGames', () => ({ OfflineGames: () => null }));

beforeAll(() => {
  // jsdom lacks what Radix' positioning and pointer code call.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(cleanup);

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const key = async (k: string) => {
  fireEvent.keyDown(document.activeElement!, { key: k });
  await tick();
};
const focusedRole = () => document.activeElement?.getAttribute('role');

/** Opens a menu from its button with Enter and returns the button. */
async function openFrom(name: string | RegExp) {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.keyDown(button, { key: 'Enter' });
  await screen.findByRole('menu');
  await tick();
  return button;
}

/** Walks the menu with ↓ until the focus stops moving (the last row); the rows reached. */
async function walk(roles: (string | null | undefined)[] = []): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    const text = document.activeElement?.textContent ?? '';
    if (seen.includes(text)) break;
    seen.push(text);
    roles.push(focusedRole());
    await key('ArrowDown');
  }
  return seen;
}

const rules = {
  enabled: true,
  tokens: 120,
  truncated: [],
  active: [{ path: 'AGENTS.md', reason: 'always', tokens: 120, description: '' }],
  available: [{ name: 'estilo', path: '.zinarix/rules/estilo.md', applies: 'manual', globs: [] }],
} as unknown as ActiveRulesView;

const kit = {
  agents: [{ name: 'revisor', description: 'Revisa', path: '.zinarix/agents/revisor.md' }],
  skills: [{ name: 'pruebas', description: 'Escribe pruebas', dir: '.zinarix/skills/pruebas' }],
  commands: [],
  hooks: [],
  hooksTrusted: false,
} as unknown as AgentKitView;

function Add(
  over: { onInsert?: (n: string) => void; onSaver?: () => void; onTerminal?: () => void } = {},
) {
  const [open, setOpen] = useState(false);
  const [saver, setSaver] = useState(false);
  return (
    <AddMenu
      open={open}
      onOpenChange={setOpen}
      terminals={[{ id: 1, n: 1, hasSelection: false } as never]}
      reasoning=""
      agentMode
      computerOn={false}
      webTaskOn={false}
      webTaskOpts={WEB_TASK_DEFAULTS}
      onWebTaskOpts={() => {}}
      onOpenWebTaskResults={() => {}}
      webTaskAvatar="none"
      onWebTaskAvatar={() => {}}
      saverOn={saver}
      progressOn
      onToggleProgress={() => {}}
      includeFile
      tasks={{ active: 0, waiting: 0 }}
      showTasks={false}
      kit={kit}
      kitItems={agentKitItems({
        kit,
        canEdit: false,
        onOpen: () => {},
        onInsert: over.onInsert ?? (() => {}),
        onCreate: () => {},
      })}
      rules={rules}
      rulesItems={rulesMenuItems({
        view: rules,
        readOnly: false,
        onOpen: () => {},
        onMention: () => {},
        onEdit: () => {},
        onInit: () => {},
      })}
      onAttachFile={() => {}}
      onPhases={() => {}}
      onAttachImage={() => {}}
      onStudio={() => {}}
      onReasoning={() => {}}
      onToggleComputer={() => {}}
      onToggleWebTask={() => {}}
      onToggleSaver={() => {
        setSaver((v) => !v);
        over.onSaver?.();
      }}
      onToggleIncludeFile={() => {}}
      onTasks={() => {}}
      onOpenTerminal={() => {}}
      onTerminal={over.onTerminal ?? (() => {})}
    />
  );
}

describe('"+" menu', () => {
  it('opens with the focus inside and the arrows reach every row, checkboxes included', async () => {
    render(<Add />);
    const button = await openFrom(/añadir|add|\+/i);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true);
    const roles: (string | null | undefined)[] = [];
    const rows = await walk(roles);
    // Computer, web task, saver, progress, include file.
    expect(roles.filter((r) => r === 'menuitemcheckbox')).toHaveLength(5);
    expect(roles).toContain('menuitem');
    // Every row of the menu is reachable: the arrows visit as many rows as the menu has.
    const all = screen
      .getByRole('menu')
      .querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]');
    expect(rows).toHaveLength(all.length);
  });

  it('Esc closes it and gives the focus back to "+"', async () => {
    render(<Add />);
    const button = await openFrom(/añadir|add|\+/i);
    await key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('the token saver toggles without closing the menu', async () => {
    const onSaver = vi.fn();
    render(<Add onSaver={onSaver} />);
    await openFrom(/añadir|add|\+/i);
    const saver = screen
      .getAllByRole('menuitemcheckbox')
      .find((el) => /ahorrador|saver/i.test(el.textContent ?? ''))!;
    fireEvent.click(saver);
    await tick();
    expect(onSaver).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(saver.getAttribute('aria-checked')).toBe('true');
  });

  it('reasoning is a submenu of radio rows', async () => {
    render(<Add />);
    await openFrom(/añadir|add|\+/i);
    const sub = screen
      .getAllByRole('menuitem')
      .find(
        (el) =>
          el.getAttribute('aria-haspopup') === 'menu' &&
          /razonar|reason/i.test(el.textContent ?? ''),
      )!;
    sub.focus();
    await key('ArrowRight');
    const radios = await screen.findAllByRole('menuitemradio');
    expect(radios).toHaveLength(4);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
  });

  for (const [name, re] of [
    ['rules', /reglas|rules/i],
    ['agent kit', /kit/i],
  ] as const) {
    it(`the ${name} submenu opens with → with the focus inside and Esc goes back to "+"`, async () => {
      render(<Add />);
      const button = await openFrom(/añadir|add|\+/i);
      const sub = screen
        .getAllByRole('menuitem')
        .find(
          (el) => el.getAttribute('aria-haspopup') === 'menu' && re.test(el.textContent ?? ''),
        )!;
      expect(sub).toBeTruthy();
      sub.focus();
      await key('ArrowRight');
      const menus = await screen.findAllByRole('menu');
      expect(menus).toHaveLength(2);
      expect(menus[1]!.contains(document.activeElement)).toBe(true);
      await key('ArrowDown');
      expect(menus[1]!.contains(document.activeElement)).toBe(true);
      await key('Escape');
      await tick();
      expect(screen.queryAllByRole('menu')).toHaveLength(0);
      expect(document.activeElement).toBe(button);
    });
  }

  it('a row that puts the focus in the message box keeps it there when the menu closes', async () => {
    function WithBox() {
      const box = () => screen.getByRole('textbox', { name: 'caja' }).focus();
      return (
        <>
          <textarea aria-label="caja" />
          <Add onInsert={box} onTerminal={box} />
        </>
      );
    }
    render(<WithBox />);
    await openFrom(/añadir|add|\+/i);
    const row = screen
      .getAllByRole('menuitem')
      .find((el) => /terminal 1/i.test(el.textContent ?? ''))!;
    fireEvent.click(row);
    await tick();
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'caja' }));
  });
});

describe('mode menu', () => {
  function Mode() {
    const [mode, setMode] = useState<ChatMode>('agent');
    return <ModeMenu mode={mode} onChange={setMode} />;
  }

  it('lists the five modes as radio rows, arrows move and Esc returns to the pill', async () => {
    render(<Mode />);
    const pill = await openFrom(/agente|agent/i);
    const radios = screen.getAllByRole('menuitemradio');
    expect(radios).toHaveLength(5);
    expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true);
    expect(await walk()).toHaveLength(5);
    await key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });

  it('choosing a mode changes the pill', async () => {
    render(<Mode />);
    await openFrom(/agente|agent/i);
    const plan = screen
      .getAllByRole('menuitemradio')
      .find((r) => /plan/i.test(r.textContent ?? ''))!;
    fireEvent.click(plan);
    await tick();
    expect(screen.getByRole('button', { name: /plan/i })).toBeTruthy();
  });
});

describe('send menu', () => {
  it('↓ on the small button opens it with the focus inside; Esc returns to the button', async () => {
    const onParallel = vi.fn();
    render(
      <SendButton busy hasInput onSend={() => {}} onQueue={() => {}} onParallel={onParallel} />,
    );
    const more = screen.getByRole('button', { name: /más formas de enviar|more ways to send/i });
    more.focus();
    fireEvent.keyDown(more, { key: 'ArrowDown' });
    await screen.findByRole('menu');
    await tick();
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true);
    expect(await walk()).toHaveLength(3);
    await key('Escape');
    expect(document.activeElement).toBe(more);
  });

  it('without text there is no menu button', () => {
    render(
      <SendButton
        busy={false}
        hasInput={false}
        onSend={() => {}}
        onQueue={() => {}}
        onParallel={() => {}}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /más formas de enviar|more ways to send/i }),
    ).toBeNull();
  });
});
