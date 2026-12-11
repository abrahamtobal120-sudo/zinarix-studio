import { Fragment, memo, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { confirmDialog } from '../confirm';
import { useCodeTokens } from '../highlight';
import { t } from '../i18n';
import { openLink, webMediaLink } from '../links';
import { getEditor, setState, toast } from '../store';
import { fileIcon } from './icons';
import { Icon } from './Icon';
import { runInTerminal } from './Terminal';
import { CopyButton } from '../ui/Feedback';
import { flagOn } from '../flagSource';
import { isMermaidLang } from '../mermaid';
import { MermaidBlock } from './MermaidBlock';
import { tcap } from '../tableStrings';

/**
 * Minimal, injection-safe Markdown: builds React elements (no innerHTML), so model output
 * can never execute script in the renderer. The one exception is a ```mermaid diagram, whose SVG
 * is sanitized with DOMPurify before it is shown (see ../mermaid.ts). Supports fences, headings, lists, quotes, tables,
 * inline code, bold, italics and links (http(s), opened in the built-in browser).
 *
 * Streaming (Redesign F5.3.3): every top-level block is its own memoized `Block`, keyed by its
 * place and compared by its source text, so while an answer streams only the block being
 * written renders again; the blocks above keep their DOM untouched. A block that appears while
 * streaming fades in once (`md-in`), and a thin caret follows the end of the last block until
 * the answer ends, when it fades out.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming,
}: {
  text: string;
  streaming?: boolean;
}) {
  const blocks: ReactNode[] = [];
  const lines = text.split('\n');
  let i = 0;
  let key = 0;
  /** `kind` + `src` say what the block draws: same place, same pair → same output. */
  const push = (kind: string, src: string, render: () => ReactNode): void => {
    blocks.push(<Block key={key++} kind={kind} src={src} streaming={streaming} render={render} />);
  };
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      const start = i;
      const code = readFence(lines, i);
      i = code.next;
      push('code', lines.slice(start, i).join('\n'), () => (
        <FenceBlock lang={code.lang} code={code.text} done={code.closed || !streaming} />
      ));
      continue;
    }
    if (HR.test(line)) {
      push('hr', line, () => <hr className="md-hr" />);
      i++;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      push('h', line, () => <div className={`md-h md-h${h[1]!.length}`}>{inline(h[2]!)}</div>);
      i++;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const start = i;
      const list = readList(lines, i, indentOf(line));
      i = list.next;
      push('list', lines.slice(start, i).join('\n'), () => (
        <List list={list} streaming={streaming} />
      ));
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_SEP.test(lines[i + 1] ?? '')) {
      const start = i;
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) rows.push(cells(lines[i++]!));
      push('table', lines.slice(start, i).join('\n'), () => (
        <div className="md-table">
          <table>
            <caption className="ui-sr-only">
              {tcap('markdown', { cols: head.map((c) => c.replace(/[*_`~]/g, '')).join(', ') })}
            </caption>
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j} scope="col">
                    <div className="md-cell">{inline(c)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j}>
                  {head.map((_, k) => (
                    <td key={k}>
                      <div className="md-cell">{inline(r[k] ?? '')}</div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ));
      continue;
    }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) q.push(lines[i++]!.replace(/^>\s?/, ''));
      const quote = q.join(' ');
      push('quote', quote, () => <blockquote>{inline(quote)}</blockquote>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^\s*```/.test(lines[i]!) &&
      !/^(#{1,6})\s/.test(lines[i]!) &&
      !LIST_ITEM.test(lines[i]!) &&
      !HR.test(lines[i]!) &&
      !/^>\s?/.test(lines[i]!) &&
      !(TABLE_ROW.test(lines[i]!) && TABLE_SEP.test(lines[i + 1] ?? ''))
    )
      para.push(lines[i++]!);
    // A bold line on its own ("**1. Step**") is a small label, set apart from the text under it.
    if (para.length > 1 && /^\*\*[^*]+\*\*:?$/.test(para[0]!.trim())) {
      const label = para.shift()!.trim();
      push('label', label, () => <p className="md-label">{inline(label)}</p>);
    }
    const body = para.join('\n');
    push('p', body, () => <p>{inline(body)}</p>);
  }
  const root = useRef<HTMLDivElement>(null);
  useBlockEntrance(root, streaming);
  const caretOut = useCaretOut(streaming);
  return (
    <div
      ref={root}
      className={`md${streaming ? ' md-streaming' : ''}${caretOut.on ? ' md-caret-out' : ''}`}
      onAnimationEnd={caretOut.ended}
    >
      {blocks}
    </div>
  );
});

/**
 * One top-level block of an answer. Rendered again only when its kind, its source or the
 * streaming state changes (`render` is a new closure every time and is left out of the comparison).
 */
const Block = memo(
  function Block({
    render,
  }: {
    kind: string;
    src: string;
    streaming?: boolean;
    render: () => ReactNode;
  }) {
    return <>{render()}</>;
  },
  (a, b) => a.kind === b.kind && a.src === b.src && a.streaming === b.streaming,
);

/**
 * Marks the blocks that appear while streaming with `md-in` (a fade of --motion-short). Each
 * element is looked at once: blocks already there when the message mounts, or that were there
 * before, are never marked again, so the text already written does not blink.
 */
function useBlockEntrance(root: { current: HTMLDivElement | null }, streaming?: boolean): void {
  const seen = useRef<WeakSet<Element> | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const set = (seen.current ??= new WeakSet());
    for (const child of el.children) {
      if (set.has(child)) continue;
      set.add(child);
      // F7.4.6: the developer panel can turn the fade off (flag chatBlockFade).
      if (streaming && flagOn('chatBlockFade')) child.classList.add('md-in');
    }
  });
}

/** After streaming the caret stays for one fade-out (`md-caret-out`) and then goes. */
function useCaretOut(streaming?: boolean): {
  on: boolean;
  ended: (e: { animationName: string }) => void;
} {
  const [on, setOn] = useState(false);
  const was = useRef(Boolean(streaming));
  useLayoutEffect(() => {
    if (streaming) setOn(false);
    else if (was.current) setOn(true);
    was.current = Boolean(streaming);
  }, [streaming]);
  return { on, ended: (e) => e.animationName === 'm-fade-out' && setOn(false) };
}

const FENCE = /^(\s*)```\s*([\w+#.-]*)\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;

/** A ``` fence starting at `start`; the body loses the fence's own indentation (fences inside lists). */
function readFence(lines: string[], start: number) {
  const [, pad = '', lang = ''] = FENCE.exec(lines[start]!)!;
  const code: string[] = [];
  let i = start + 1;
  while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) {
    const l = lines[i++]!;
    code.push(l.startsWith(pad) ? l.slice(pad.length) : l.trimStart());
  }
  const closed = i < lines.length;
  return { lang, text: code.join('\n'), closed, next: closed ? i + 1 : i };
}

type Fence = ReturnType<typeof readFence>;
/** What follows an item's first line: more text, a nested list or a code block. */
type ItemPart = { text: string } | { list: ParsedList } | { fence: Fence };
type ListItem = { text: string; parts: ItemPart[] };
type ParsedList = { ordered: boolean; start: number; items: ListItem[]; next: number };

/**
 * A list at `indent`: deeper items become nested lists, indented text continues the item and
 * indented fences stay inside it, so "1. … ```code``` 2. …" keeps its numbering.
 */
function readList(lines: string[], start: number, indent: number): ParsedList {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const ordered = /\d/.test(first[2]!);
  const list: ParsedList = {
    ordered,
    start: ordered ? parseInt(first[2]!, 10) : 1,
    items: [],
    next: start,
  };
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    const m = LIST_ITEM.exec(line);
    const ind = indentOf(line);
    if (m && ind === indent) {
      if (/\d/.test(m[2]!) !== ordered) break;
      list.items.push({ text: m[3]!, parts: [] });
      i++;
      continue;
    }
    const item = list.items[list.items.length - 1];
    if (!item) break;
    if (m && ind > indent) {
      const sub = readList(lines, i, ind);
      item.parts.push({ list: sub });
      i = sub.next;
      continue;
    }
    if (!line.trim()) {
      // A blank line ends the list unless the next line is still part of it.
      const nxt = lines[i + 1];
      if (
        nxt !== undefined &&
        nxt.trim() &&
        (indentOf(nxt) > indent || (LIST_ITEM.test(nxt) && indentOf(nxt) === indent))
      ) {
        i++;
        continue;
      }
      break;
    }
    if (ind <= indent) break;
    if (FENCE.test(line)) {
      const fence = readFence(lines, i);
      item.parts.push({ fence });
      i = fence.next;
      continue;
    }
    item.parts.push({ text: line.trim() });
    i++;
  }
  list.next = i;
  return list;
}

function List({ list, streaming }: { list: ParsedList; streaming?: boolean }) {
  const items = list.items.map((it, j) => (
    <li key={j}>
      {inline(it.text)}
      {it.parts.map((part, k) =>
        'list' in part ? (
          <List key={k} list={part.list} streaming={streaming} />
        ) : 'fence' in part ? (
          <FenceBlock
            key={k}
            lang={part.fence.lang}
            code={part.fence.text}
            done={part.fence.closed || !streaming}
          />
        ) : (
          <div key={k} className="md-li-text">
            {inline(part.text)}
          </div>
        ),
      )}
    </li>
  ));
  return list.ordered ? (
    <ol className="md-list" start={list.start}>
      {items}
    </ol>
  ) : (
    <ul className="md-list">{items}</ul>
  );
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** "| a | b |" → ["a", "b"] */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function inline(text: string): ReactNode {
  const out: ReactNode[] = [];
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\(https?:\/\/[^)\s]+\))|(https?:\/\/[^\s<>()[\]"'`]*[^\s<>()[\]"'`.,;:!?])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(<Fragment key={k++}>{text.slice(last, m.index)}</Fragment>);
    const s = m[0];
    if (m[1]) out.push(<code key={k++}>{s.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k++}>{s.slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={k++}>{s.slice(1, -1)}</em>);
    else {
      // A [label](url) link, or a bare address written in the text.
      const [, label, url] = m[5] ? [s, s, s] : /\[([^\]]+)\]\(([^)]+)\)/.exec(s)!;
      const media = url && webMediaLink(url);
      const preview = media && t(media.kind === 'image' ? 'linkViewImage' : 'linkViewVideo');
      const githubPreview =
        media &&
        media.url.startsWith('https://raw.githubusercontent.com/') &&
        url?.startsWith('https://github.com/');
      out.push(
        <Fragment key={k++}>
          {githubPreview && (
            <>
              <a href="#" onClick={(e) => (e.preventDefault(), openLink(url!, e))}>
                {label}
              </a>
              {' · '}
            </>
          )}
          <a
            href="#"
            title={`${url}
${t('linkOpenHint')}`}
            onClick={(e) => (e.preventDefault(), openLink(media ? media.url : url!, e))}
          >
            {preview ? (m[5] || githubPreview ? preview : `${preview} · ${label}`) : label}
          </a>
        </Fragment>,
      );
    }
    last = m.index + s.length;
  }
  if (last < text.length) out.push(<Fragment key={k++}>{text.slice(last)}</Fragment>);
  return out;
}

/** Fence names → file extension, so the code header shows the right file badge. */
const LANG_EXT: Record<string, string> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'py',
  rust: 'rs',
  golang: 'go',
  ruby: 'rb',
  csharp: 'cs',
  'c++': 'cpp',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  console: 'sh',
  powershell: 'ps1',
  markdown: 'md',
  yaml: 'yml',
  dockerfile: 'dockerfile',
  text: 'txt',
  '': 'txt',
};

/** A fenced block: ```mermaid is drawn as a diagram (Fase 2.2a), the rest is code. */
function FenceBlock({ lang, code, done }: { lang: string; code: string; done: boolean }) {
  return isMermaidLang(lang) ? (
    <MermaidBlock code={code} done={done} />
  ) : (
    <CodeBlock lang={lang} code={code} done={done} />
  );
}

const SHELL = /^(bash|sh|shell|zsh|console|terminal|powershell|ps1|cmd)$/i;

function CodeBlock({ lang, code, done }: { lang: string; code: string; done: boolean }) {
  const tokens = useCodeTokens(lang, code, !done);
  const insert = (replaceSelection: boolean) => {
    const ed = getEditor();
    const model = ed?.getModel();
    if (!ed || !model) return toast(t('noEditor'));
    const sel = ed.getSelection();
    if (!sel) return;
    const range = replaceSelection
      ? sel
      : {
          startLineNumber: sel.positionLineNumber,
          startColumn: sel.positionColumn,
          endLineNumber: sel.positionLineNumber,
          endColumn: sel.positionColumn,
        };
    ed.executeEdits('omni-chat', [{ range, text: code, forceMoveMarkers: true }]);
    ed.pushUndoStop();
    ed.focus();
  };
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">
          {fileIcon(`x.${LANG_EXT[lang.toLowerCase()] ?? lang.toLowerCase()}`)}
          {lang || 'text'}
        </span>
        {done && (
          <span className="code-actions">
            <CopyButton text={code} showLabel iconSize={12} />
            <button onClick={() => insert(false)}>
              <Icon name="insert" size={12} />
              {t('insert')}
            </button>
            <button onClick={() => insert(true)}>
              <Icon name="replace" size={12} />
              {t('replaceSel')}
            </button>
            {SHELL.test(lang) && (
              <button
                onClick={async () => {
                  // Code proposed by the AI: shown in full, with the danger style.
                  const ok = await confirmDialog(t('confirmRun', { cmd: code }), {
                    danger: true,
                    okLabel: t('runInTerminal'),
                  });
                  if (!ok) return;
                  setState({ panelOpen: true });
                  setTimeout(() => void runInTerminal(code), 300);
                }}
              >
                <Icon name="play" size={12} />
                {t('runInTerminal')}
              </button>
            )}
          </span>
        )}
      </div>
      <pre>
        <code>
          {tokens
            ? tokens.map((line, n) => (
                <Fragment key={n}>
                  {n > 0 && '\n'}
                  {line.map((tok, j) =>
                    tok.kind ? (
                      <span key={j} className={`syn-${tok.kind}`}>
                        {tok.text}
                      </span>
                    ) : (
                      tok.text
                    ),
                  )}
                </Fragment>
              ))
            : code}
        </code>
      </pre>
    </div>
  );
}
