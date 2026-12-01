// @vitest-environment jsdom
// Rediseño F6.2.2: the chat for screen readers — no live region on the message list, the start /
// end / error of an answer through the announcer, one named <article> per message, and
// Alt+↑ / Alt+↓ / Alt+End to move between them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => <p>{text}</p>,
}));

import { resetAnnouncer, setAnnounceMode } from '../../src/renderer/announce';
import {
  announceAnswerEnd,
  announceAnswerStart,
  clock,
  moveTurnFocus,
  runTurnCommand,
  speakable,
  tca,
  turnLabel,
} from '../../src/renderer/components/chat/chatA11y';
import { TurnView } from '../../src/renderer/components/chat/TurnView';
import type { Turn, TurnActions } from '../../src/renderer/components/chat/types';
import { localCommandFor, localShortcuts } from '../../src/renderer/localShortcuts';

const src = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf8');
const actions = new Proxy({}, { get: () => () => undefined }) as TurnActions;
const AT = new Date(2026, 10, 30, 14, 32).getTime();

const polite = () => document.querySelector('[data-announce="polite"]')?.textContent ?? '';
const assertive = () => document.querySelector('[data-announce="assertive"]')?.textContent ?? '';
/** The announcer writes on the next frame. */
const frame = () => act(() => vi.advanceTimersByTime(40));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  resetAnnouncer();
  (window as unknown as { omni: unknown }).omni = {
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
  };
});

afterEach(() => {
  cleanup();
  resetAnnouncer();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the message list is not a live region', () => {
  it('Chat.tsx keeps role="log" without aria-live or aria-busy', () => {
    const chat = src('components/Chat.tsx');
    const log = chat.slice(chat.indexOf('className="chat-scroll"'), chat.indexOf('ref={scroller}'));
    expect(log).toContain('role="log"');
    expect(log).not.toMatch(/aria-live|aria-busy/);
  });

  it('a failed answer is not an alert of its own (the announcer says it once)', () => {
    expect(src('components/chat/TurnView.tsx')).not.toMatch(/turn-error"\s+role="alert"/);
  });
});

describe('announcements of an answer', () => {
  it('start: "<model> está respondiendo", without the provider', () => {
    announceAnswerStart('anthropic/claude-x');
    frame();
    expect(polite()).toBe(tca('responding', { model: 'claude-x' }));
  });

  it('end: "Respuesta lista", naming the chat when it is another one', () => {
    announceAnswerEnd({ id: 'a', role: 'assistant', content: 'Hola' });
    frame();
    expect(polite()).toBe(tca('ready'));
    vi.advanceTimersByTime(600);
    announceAnswerEnd({ id: 'a', role: 'assistant', content: 'Hola' }, 'Mi otro chat');
    frame();
    expect(polite()).toBe(tca('readyIn', { chat: 'Mi otro chat' }));
  });

  it('with announcements on "full", the end says the start of the text too', () => {
    setAnnounceMode('full');
    announceAnswerEnd({ id: 'a', role: 'assistant', content: '**Hola**, ver `x`.' });
    frame();
    expect(polite()).toBe(`${tca('ready')}. Hola, ver x.`);
  });

  it('a failure is urgent, also with announcements off', () => {
    setAnnounceMode('off');
    announceAnswerEnd({ id: 'a', role: 'assistant', content: '', error: 'Sin conexión' });
    frame();
    expect(assertive()).toBe(tca('failed', { error: 'Sin conexión' }));
    expect(polite()).toBe('');
  });

  it('a stopped answer says nothing', () => {
    announceAnswerEnd({ id: 'a', role: 'assistant', content: 'medio', stopped: true });
    frame();
    expect(polite()).toBe('');
  });
});

describe('speakable', () => {
  it('cuts at 500 characters on a word and says it goes on', () => {
    const out = speakable('palabra '.repeat(200));
    expect(out.length).toBeLessThanOrEqual(510);
    expect(out.endsWith(tca('more'))).toBe(true);
    expect(out.slice(0, -tca('more').length)).toMatch(/palabra $/);
  });

  it('names code blocks instead of reading them, and drops Markdown marks', () => {
    expect(speakable('# Título\n- uno\n```js\nconst a = 1;\n```\n[enlace](http://x)')).toBe(
      `Título uno ${tca('code')} enlace`,
    );
    expect(speakable('snake_case_name')).toBe('snake_case_name');
  });
});

function renderTurns(turns: Turn[]) {
  return render(
    <div className="chat-session" id="chat-pane-c1">
      <div className="chat-scroll" role="log">
        {turns.map((t) => (
          <TurnView
            key={t.id}
            turn={t}
            live={false}
            last={false}
            canEdit={false}
            idle
            defaultModel="openai/gpt-x"
            agentMode={false}
            actions={actions}
          />
        ))}
      </div>
      <textarea data-chat-input aria-label="composer" />
    </div>,
  );
}

const TURNS: Turn[] = [
  { id: 'u1', role: 'user', content: 'pregunta', at: AT },
  { id: 'a1', role: 'assistant', content: 'respuesta', model: 'anthropic/claude-x', at: AT },
  { id: 'u2', role: 'user', content: 'otra' },
  { id: 'a2', role: 'assistant', content: 'otra respuesta', error: 'falló' },
];

describe('one named article per message', () => {
  it('"Tú, 14:32" and "<model>, 14:32"; without a time, just who', () => {
    renderTurns(TURNS);
    const arts = screen.getAllByRole('article');
    expect(arts.map((a) => a.getAttribute('aria-label'))).toEqual([
      `${tca('you')}, ${clock(AT)}`,
      `claude-x, ${clock(AT)}`,
      tca('you'),
      'gpt-x',
    ]);
    expect(arts.every((a) => a.tabIndex === -1)).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('turnLabel falls back to "Respuesta" with no model at all', () => {
    expect(turnLabel({ id: 'x', role: 'assistant', content: '' })).toBe(tca('assistant'));
  });
});

describe('Alt+↑ / Alt+↓ / Alt+End', () => {
  it('are local shortcuts of the chat (listed in Settings, changeable)', () => {
    const ids = localShortcuts()
      .filter((s) => s.when === 'chat')
      .map((s) => [s.id, s.keys]);
    expect(ids).toEqual(
      expect.arrayContaining([
        ['chat.prevTurn', 'Alt+Up'],
        ['chat.nextTurn', 'Alt+Down'],
        ['chat.focusInput', 'Alt+End'],
      ]),
    );
    const key = (k: string) => new KeyboardEvent('keydown', { key: k, altKey: true });
    expect(localCommandFor(key('ArrowUp'), 'chat')).toBe('chat.prevTurn');
    expect(localCommandFor(key('ArrowDown'), 'chat')).toBe('chat.nextTurn');
    expect(localCommandFor(key('End'), 'chat')).toBe('chat.focusInput');
  });

  it('walk the messages from the box and back to it', () => {
    renderTurns(TURNS);
    const arts = screen.getAllByRole('article');
    const box = screen.getByLabelText('composer');
    box.focus();
    expect(moveTurnFocus(-1)).toBe(true);
    expect(document.activeElement).toBe(arts[3]);
    moveTurnFocus(-1);
    moveTurnFocus(-1);
    moveTurnFocus(-1);
    expect(document.activeElement).toBe(arts[0]);
    // The first one stays (nothing above it).
    expect(moveTurnFocus(-1)).toBe(false);
    expect(document.activeElement).toBe(arts[0]);
    moveTurnFocus(1);
    expect(document.activeElement).toBe(arts[1]);
    // Alt+End: back to the box from anywhere in the chat.
    expect(runTurnCommand('chat.focusInput', arts[1])).toBe(true);
    expect(document.activeElement).toBe(box);
    // Past the last message, ↓ goes back to the box too.
    arts[3]!.focus();
    moveTurnFocus(1);
    expect(document.activeElement).toBe(box);
  });

  it('from a button inside a message, ↑ goes to the message before it', () => {
    renderTurns(TURNS);
    const arts = screen.getAllByRole('article');
    const copy = arts[1]!.querySelector('button')!;
    copy.focus();
    moveTurnFocus(-1);
    expect(document.activeElement).toBe(arts[0]);
  });

  it('other commands are not theirs', () => {
    expect(runTurnCommand('chat.stop')).toBe(false);
    expect(runTurnCommand(null)).toBe(false);
  });
});
