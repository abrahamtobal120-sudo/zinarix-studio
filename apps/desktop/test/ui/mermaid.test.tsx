// @vitest-environment jsdom
// Fase 2.2a: ```mermaid blocks drawn as diagrams in the chat's Markdown and in the Markdown
// preview beside the editor. jsdom cannot measure text, so mermaid itself is a stand-in here
// (the real one runs in scripts/mermaid-smoke.mjs); DOMPurify, the cache, the queue and the
// components are the real ones.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

const calls: string[] = [];
const initialize = vi.fn();
vi.mock('mermaid', () => ({
  default: {
    initialize: (c: unknown) => initialize(c),
    render: async (id: string, src: string) => {
      calls.push(src);
      // What mermaid leaves in <body> while it measures.
      const tmp = document.createElement('div');
      tmp.id = `d${id}`;
      document.body.appendChild(tmp);
      if (src.includes('roto'))
        throw new Error('Parse error on line 2:\n...-->\n---^\nExpecting NODE');
      return {
        svg:
          `<svg id="${id}" aria-roledescription="flowchart"><style>#${id} .node{fill:red}</style>` +
          `<script>window.hacked=1</script>` +
          `<a href="https://evil.example"><text onclick="window.hacked=2">${src.split('\n')[1] ?? ''}</text></a>` +
          `<g marker-end="url(#${id}_arrow)"><foreignObject><div class="lbl" onmouseover="x()">nodo</div></foreignObject></g>` +
          `<image href="javascript:alert(1)"/></svg>`,
      };
    },
  },
}));
const docText = { value: '' };
const listeners = new Set<() => void>();
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/store', async (orig) => ({
  ...(await orig<typeof import('../../src/renderer/store')>()),
  getDoc: () => ({
    model: {
      getValue: () => docText.value,
      onDidChangeContent: (fn: () => void) => {
        listeners.add(fn);
        return { dispose: () => listeners.delete(fn) };
      },
    },
  }),
}));

const { diagramKind, isMermaidLang, renderMermaid, shortError, withoutElk } =
  await import('../../src/renderer/mermaid');
const { isMarkdownPath, previewText, setMdPreview, isMdPreviewOpen, toggleMdPreview } =
  await import('../../src/renderer/mdPreview');
const { Markdown } = await import('../../src/renderer/components/Markdown');
const { MarkdownPreview } = await import('../../src/renderer/components/MarkdownPreview');

afterEach(() => cleanup());

const FLOW = 'flowchart LR\n  A[Pedido] --> B[Pago]';

describe('mermaid: pure parts', () => {
  it('knows its fences, the kind of diagram and how to shorten an error', () => {
    expect(isMermaidLang('mermaid')).toBe(true);
    expect(isMermaidLang('MMD')).toBe(true);
    expect(isMermaidLang('ts')).toBe(false);
    expect(diagramKind(FLOW)).toBe('flowchart');
    expect(diagramKind('%% nota\n\nsequenceDiagram\n  A->>B: hola')).toBe('sequenceDiagram');
    expect(diagramKind('---\ntitle: Tienda\n---\nerDiagram\n  A ||--o{ B : tiene')).toBe(
      'erDiagram',
    );
    expect(diagramKind('')).toBe('');
    expect(shortError(new Error('a\n\nb\nc\nd\ne\nf\ng\nh'))).toBe('a\nb\nc\nd\ne\nf');
    expect(shortError('x'.repeat(900)).length).toBe(601);
    // ELK is not bundled: a diagram that asks for it is laid out with dagre.
    expect(withoutElk('---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A-->B')).toBe(
      '---\nconfig:\n  layout: dagre\n---\nflowchart LR\n  A-->B',
    );
    expect(withoutElk('%%{init: {"layout":"elk.mrtree"}}%%\ngraph TD')).toBe(
      '%%{init: {"layout":"dagre"}}%%\ngraph TD',
    );
    expect(withoutElk("%%{init: {'flowchart': {'defaultRenderer': 'elk'}}}%%")).toBe(
      "%%{init: {'flowchart': {'defaultRenderer': 'dagre'}}}%%",
    );
    expect(withoutElk('flowchart LR\n  elk[Un alce] --> layout')).toBe(
      'flowchart LR\n  elk[Un alce] --> layout',
    );
  });

  it('previews only .md files and leaves the front matter out', () => {
    expect(isMarkdownPath('docs/README.md')).toBe(true);
    expect(isMarkdownPath('a.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('a.mdx')).toBe(false);
    expect(isMarkdownPath(null)).toBe(false);
    expect(previewText('---\ntitle: x\n---\n# Hola')).toBe('# Hola');
    expect(previewText('# Hola\n---\nno')).toBe('# Hola\n---\nno');
    setMdPreview('a.md', true);
    expect(isMdPreviewOpen('a.md')).toBe(true);
    toggleMdPreview('a.md');
    expect(isMdPreviewOpen('a.md')).toBe(false);
  });
});

describe('renderMermaid', () => {
  it('sanitizes the SVG: no script, handlers, links or javascript: URLs; styles stay', async () => {
    const r = await renderMermaid(FLOW, true);
    expect('svg' in r).toBe(true);
    if (!('svg' in r)) return;
    expect(r.svg).toContain('<svg');
    expect(r.svg).toContain('<style>');
    expect(r.svg).toContain('A[Pedido] --&gt; B[Pago]');
    expect(r.svg).toContain('foreignObject');
    expect(r.svg).toContain('nodo');
    expect(r.svg).not.toMatch(/<script|onclick|onmouseover|evil\.example|javascript:/i);
    // Mermaid's scratch elements are gone from <body>.
    expect(document.getElementById(r.id)).toBeNull();
    expect(document.getElementById(`d${r.id}`)).toBeNull();
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: 'strict',
        theme: 'dark',
        startOnLoad: false,
        layout: 'dagre',
      }),
    );
  });

  it('serves the same diagram from the cache with fresh ids, draws again for the other theme', async () => {
    const before = calls.length;
    const a = await renderMermaid(FLOW, true);
    const b = await renderMermaid(FLOW, true);
    expect(calls.length).toBe(before);
    if (!('svg' in a) || !('svg' in b)) throw new Error('no svg');
    expect(a.id).not.toBe(b.id);
    expect(b.svg).toContain(`#${b.id} .node`);
    expect(b.svg).toContain(`url(#${b.id}_arrow)`);
    expect(b.svg).not.toContain(a.id);
    await renderMermaid(FLOW, false);
    expect(calls.length).toBe(before + 1);
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }));
  });

  it('returns mermaid’s error, short, and draws one diagram at a time', async () => {
    const r = await renderMermaid('flowchart LR\n  A --> roto -->', true);
    expect(r).toEqual({ error: 'Parse error on line 2:\n...-->\n---^\nExpecting NODE' });
    const many = await Promise.all(
      [1, 2, 3].map((n) => renderMermaid(`graph TD\n  N${n} --> M${n}`, true)),
    );
    expect(many.every((x) => 'svg' in x)).toBe(true);
    expect(calls.slice(-3)).toEqual([1, 2, 3].map((n) => `graph TD\n  N${n} --> M${n}`));
  });
});

const answer = (closed: boolean) =>
  `Así fluye un pedido:\n\n\`\`\`mermaid\n${FLOW}\n${closed ? '```\n\nListo.' : ''}`;

describe('Markdown with a mermaid block', () => {
  it('shows the code while it streams, then the diagram; «Show code» goes back and forth', async () => {
    const { rerender, container } = render(<Markdown text={answer(false)} streaming />);
    expect(container.querySelector('.mmd-block')?.getAttribute('data-mermaid')).toBe('writing');
    expect(container.querySelector('.mmd-block pre')?.textContent).toContain('A[Pedido]');
    expect(container.querySelector('.mmd-svg svg')).toBeNull();

    rerender(<Markdown text={answer(true)} streaming={false} />);
    const img = await screen.findByRole('img', { name: 'Mermaid diagram (flowchart)' });
    await waitFor(() => expect(img.querySelector('svg')).not.toBeNull());
    expect(img.hidden).toBe(false);
    expect(container.querySelector('.mmd-block pre')).toBeNull();
    expect(img.innerHTML).not.toMatch(/<script|onclick/);
    expect((window as { hacked?: number }).hacked).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /Show code/ }));
    expect(img.hidden).toBe(true);
    expect(container.querySelector('.mmd-block pre')?.textContent).toContain('B[Pago]');
    fireEvent.click(screen.getByRole('button', { name: /Show diagram/ }));
    expect(img.hidden).toBe(false);
  });

  it('a diagram mermaid cannot read shows the error and the source', async () => {
    const { container } = render(
      <Markdown text={'- paso\n  ```mermaid\n  flowchart LR\n    A --> roto -->\n  ```'} />,
    );
    await waitFor(() =>
      expect(container.querySelector('.mmd-block')?.getAttribute('data-mermaid')).toBe('error'),
    );
    expect(container.querySelector('.mmd-error')?.textContent).toContain('Expecting NODE');
    expect(container.querySelector('.mmd-block > pre')?.textContent).toContain('A --> roto');
    expect(screen.queryByRole('button', { name: /Show code/ })).toBeNull();
  });
});

describe('MarkdownPreview', () => {
  it('renders the file being edited, diagrams included, and follows the typing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      docText.value = '---\ntitle: x\n---\n# Arquitectura\n\n```mermaid\n' + FLOW + '\n```\n';
      const onClose = vi.fn();
      const { container } = render(<MarkdownPreview path="docs/arq.md" onClose={onClose} />);
      expect(screen.getByRole('complementary', { name: 'Preview: arq.md' })).toBeTruthy();
      expect(container.querySelector('.md-h1')?.textContent).toBe('Arquitectura');
      expect(container.textContent).not.toContain('title: x');
      await waitFor(() => expect(container.querySelector('.mmd-svg svg')).not.toBeNull());

      docText.value = '# Arquitectura nueva';
      act(() => listeners.forEach((fn) => fn()));
      expect(container.querySelector('.md-h1')?.textContent).toBe('Arquitectura');
      await act(async () => void vi.advanceTimersByTime(250));
      expect(container.querySelector('.md-h1')?.textContent).toBe('Arquitectura nueva');
      expect(container.querySelector('.mmd-block')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Close the preview' }));
      expect(onClose).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
