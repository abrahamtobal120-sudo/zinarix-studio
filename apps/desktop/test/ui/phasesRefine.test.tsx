// @vitest-environment jsdom
// Modo Fases: asking the chat to change the plan ("make it 5 phases") after the analysis used
// to be ignored, because only the answer to the analysis prompt was read. A plan in a later
// answer now replaces the one shown while no subphase has started.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, string>();
const toasts: string[] = [];
vi.mock('../../src/renderer/store', () => ({
  api: () => ({
    workspace: {
      createDir: async () => undefined,
      writeFile: async (p: string, c: string) => void files.set(p, c),
      readFile: async (p: string) => {
        const c = files.get(p);
        if (c === undefined) throw new Error('missing');
        return { binary: false, content: c };
      },
    },
  }),
  openFile: () => undefined,
  toast: (m: string) => void toasts.push(m),
}));

import { usePhases } from '../../src/renderer/components/PhasesPanel';
import { analyzePrompt } from '../../src/shared/phases';

const planJson = (n: number) =>
  '```json\n' +
  JSON.stringify({
    title: `Plan ${n}`,
    phases: Array.from({ length: n }, (_, i) => ({
      title: `Fase ${i + 1}`,
      subphases: [{ title: 'Sub', detail: 'x' }],
    })),
  }) +
  '\n```';

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

describe('usePhases: refining the plan in the chat', () => {
  beforeEach(() => {
    files.clear();
    toasts.length = 0;
    files.set('docs/PLAN.md', '# Plan\n## Algo\n');
  });

  async function analyzed(n: number) {
    const send = vi.fn();
    const h = renderHook(() => usePhases({ root: 'C:/p', chatMode: 'agent', send }));
    await act(async () => h.result.current.open('docs/PLAN.md'));
    act(() => {
      h.result.current.onFinished(analyzePrompt('docs/PLAN.md'), planJson(n), false, false);
    });
    expect(h.result.current.plan?.phases).toHaveLength(n);
    return { h, send };
  }

  it('a plan in a follow-up answer replaces the one shown and is saved', async () => {
    const { h } = await analyzed(20);
    let handled = true;
    act(() => {
      handled = h.result.current.onFinished('muy largo, max 5 fases', planJson(5), false, false);
    });
    expect(handled).toBe(false);
    expect(h.result.current.plan?.phases).toHaveLength(5);
    expect(h.result.current.plan?.source).toBe('docs/PLAN.md');
    await flush();
    expect(JSON.parse(files.get('.zinarix/fases/docs-PLAN.json')!).phases).toHaveLength(5);
    expect(toasts.at(-1)).toMatch(/5/);
  });

  it('an answer without a plan, or a stopped one, leaves the plan as it was', async () => {
    const { h } = await analyzed(3);
    act(() => void h.result.current.onFinished('¿por qué?', 'Porque sí.', false, false));
    act(() => void h.result.current.onFinished('otra', planJson(2), false, true));
    expect(h.result.current.plan?.phases).toHaveLength(3);
  });

  it('once a subphase has run, later answers do not replace the plan', async () => {
    const { h, send } = await analyzed(3);
    act(() => h.result.current.runNext());
    const sub = h.result.current.plan!.phases[0]!.subphases[0]!;
    expect(sub.status).toBe('running');
    act(() => {
      const prompt = send.mock.calls.at(-1)![0] as string;
      expect(h.result.current.onFinished(prompt, 'Hecho.\nRESULTADO: OK listo', false, false)).toBe(
        true,
      );
    });
    expect(h.result.current.plan!.phases[0]!.subphases[0]!.status).toBe('done');
    act(() => void h.result.current.onFinished('cámbialo', planJson(2), false, false));
    expect(h.result.current.plan?.phases).toHaveLength(3);
  });
});
