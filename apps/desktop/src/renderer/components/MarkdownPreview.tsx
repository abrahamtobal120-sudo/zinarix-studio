import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { t } from '../i18n';
import { Sash } from '../layout/Sash';
import { previewText } from '../mdPreview';
import { getDoc } from '../store';
import { IconButton } from '../ui/Button';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import './chat/turns.css';
import './markdown-preview.css';

const WIDTH_KEY = 'zs.mdPreview.width';

/**
 * The preview of a Markdown file beside its code (Fase 2.2a): the same renderer as the chat, so
 * ```mermaid blocks come out as diagrams. Follows the text being typed (what is in the editor,
 * saved or not). Synchronized scrolling is for Fase 7.1d.
 */
export function MarkdownPreview({ path, onClose }: { path: string; onClose: () => void }) {
  const pane = useRef<HTMLElement>(null);
  const [text, setText] = useState(() => getDoc(path)?.model.getValue() ?? '');
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 0);

  useEffect(() => {
    const doc = getDoc(path);
    if (!doc) return;
    setText(doc.model.getValue());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = doc.model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setText(doc.model.getValue()), 200);
    });
    return () => {
      clearTimeout(timer);
      sub.dispose();
    };
  }, [path]);

  useEffect(() => {
    if (width) localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
  }, [width]);

  const name = path.split('/').pop() ?? path;
  const body = previewText(text);
  return (
    <aside
      ref={pane}
      className="md-preview-pane"
      style={width ? ({ '--md-preview-w': `${width}px` } as CSSProperties) : undefined}
      aria-label={t('mdPreviewTitle', { name })}
    >
      <Sash
        dir="x"
        className="md-preview-split"
        label={t('mdPreview')}
        onStart={() => {
          const w = pane.current?.getBoundingClientRect().width;
          if (w) setWidth(w);
        }}
        onDrag={(delta) => {
          const area = pane.current?.parentElement?.clientWidth ?? Infinity;
          setWidth((w) => Math.min(area - 200, Math.max(240, w - delta)));
        }}
      />
      <div className="md-preview-head">
        <Icon name="eye" size={12} />
        <strong className="md-preview-title">{t('mdPreviewTitle', { name })}</strong>
        <IconButton
          size="sm"
          aria-label={t('mdPreviewClose')}
          icon={<Icon name="close" size={12} />}
          onClick={onClose}
        />
      </div>
      <div className="md-preview-body">
        {body.trim() ? (
          <Markdown text={body} />
        ) : (
          <p className="md-preview-empty">{t('mdPreviewEmpty')}</p>
        )}
      </div>
    </aside>
  );
}
