/**
 * "Avance de la IA": while the AI works, a cheap model turns the last steps (tool calls and the
 * "▸ Bash …" lines of CLI agents) into one plain sentence shown in the chat.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ProgressNarrator, cleanNote, narratorPrompt } from '../src/main/progressNarrator';
import { eventUpdate } from '../src/renderer/components/chat/stream';
import type { Turn } from '../src/renderer/components/chat/types';

const made: ProgressNarrator[] = [];
afterEach(() => made.splice(0).forEach((n) => n.stop()));

function narrator(answer: string | (() => Promise<string>), model = 'ollama/qwen2.5:3b') {
  const notes: string[] = [];
  const asked: { model: string; user: string }[] = [];
  const n = new ProgressNarrator({
    goal: 'Arregla el login',
    lang: 'es',
    pickModel: async () => model,
    complete: async (r) => {
      asked.push({ model: r.model, user: r.user });
      return typeof answer === 'string' ? answer : answer();
    },
    emit: (t) => notes.push(t),
    everyMs: 3_600_000,
    firstMs: 0,
  });
  made.push(n);
  return { n, notes, asked };
}

describe('ProgressNarrator', () => {
  it('turns tool calls and CLI "▸" lines into a note from the cheap model', async () => {
    const { n, notes, asked } = narrator(
      '"Revisó el formulario de login y ahora corre las pruebas."\n',
    );
    n.observe({ type: 'tool_call', id: '1', name: 'read_file', args: { path: 'src/login.ts' } });
    n.observe({ type: 'reasoning', delta: '▸ Bash npm te' });
    n.observe({ type: 'reasoning', delta: 'st\nalgo más\n' });
    await n.tick();
    expect(notes).toEqual(['Revisó el formulario de login y ahora corre las pruebas.']);
    expect(asked[0]!.model).toBe('ollama/qwen2.5:3b');
    expect(asked[0]!.user).toContain('read_file src/login.ts');
    expect(asked[0]!.user).toContain('Bash npm test');
    expect(asked[0]!.user).not.toContain('algo más');
  });

  it('stays quiet with nothing new, repeats nothing and stops at the end', async () => {
    const { n, notes, asked } = narrator('Sigue editando.');
    await n.tick();
    expect(asked).toHaveLength(0);
    n.observe({ type: 'tool_call', id: '1', name: 'edit_file', args: { path: 'a.ts' } });
    await n.tick();
    n.observe({ type: 'tool_call', id: '2', name: 'edit_file', args: { path: 'b.ts' } });
    await n.tick();
    expect(notes).toEqual(['Sigue editando.']);
    n.observe({ type: 'done', stopReason: 'end' });
    n.observe({ type: 'tool_call', id: '3', name: 'edit_file', args: { path: 'c.ts' } });
    await n.tick();
    expect(asked).toHaveLength(2);
  });

  it('without a cheap model, or after failures, it gives up silently', async () => {
    const none = narrator('x', '');
    none.n.observe({ type: 'tool_call', id: '1', name: 'run_command', args: { command: 'ls' } });
    await none.n.tick();
    expect(none.asked).toHaveLength(0);

    const bad = narrator(() => Promise.reject(new Error('429')));
    for (let i = 0; i < 4; i++) {
      bad.n.observe({ type: 'tool_call', id: String(i), name: 'run_command', args: {} });
      await bad.n.tick();
    }
    expect(bad.asked).toHaveLength(2);
    expect(bad.notes).toEqual([]);
  });

  it('cleans what the model wrote and asks in the language of the app', () => {
    expect(cleanNote('<think>hmm</think>\n\n- «Ya instaló todo.»\nOtra línea')).toBe(
      'Ya instaló todo.',
    );
    expect(cleanNote('   ')).toBe('');
    expect(narratorPrompt('en', 'Fix it', ['bash ls'], '', 'Old').system).toMatch(/ONE short/);
    expect(narratorPrompt('es', 'Arreglar', ['bash ls'], '', 'Antes').user).toContain(
      'Avance anterior (no lo repitas): Antes',
    );
  });

  it('the chat keeps every note of the answer', () => {
    let turn: Turn = { id: 't', role: 'assistant', content: '' };
    for (const text of ['Uno', 'Dos'])
      turn = eventUpdate({ type: 'progress', text }, () => '')!(turn);
    expect(turn.progress).toEqual(['Uno', 'Dos']);
  });
});
