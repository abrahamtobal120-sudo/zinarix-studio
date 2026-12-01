import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { diagramKind, isDarkUi, preloadMermaid, renderMermaid } from '../mermaid';
import type { MermaidResult } from '../mermaid';
import { useStore } from '../store';
import { CopyButton } from '../ui/Feedback';
import { Spinner } from '../ui/Spinner';
import { Icon } from './Icon';
import './mermaid.css';

/**
 * A ```mermaid block (Fase 2.2a): its code while it is still being written, then the diagram.
 * «Ver código» shows the source again; when mermaid cannot read it, the error and the source are
 * shown. Drawn again when the theme changes between dark and light.
 */
export function MermaidBlock({ code, done }: { code: string; done: boolean }) {
  const theme = useStore((s) => s.settings.theme);
  const contrast = useStore((s) => s.prefs.followSystemContrast);
  const [res, setRes] = useState<MermaidResult | null>(null);
  const [showCode, setShowCode] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!done) {
      preloadMermaid();
      return;
    }
    let alive = true;
    setRes(null);
    void renderMermaid(code, isDarkUi()).then((r) => alive && setRes(r));
    return () => {
      alive = false;
    };
  }, [code, done, theme, contrast]);

  // The SVG comes out of DOMPurify (see mermaid.ts); React never sees it.
  useLayoutEffect(() => {
    if (box.current) box.current.innerHTML = res && 'svg' in res ? res.svg : '';
  }, [res]);

  const drawn = done && res !== null && 'svg' in res;
  const failed = done && res !== null && 'error' in res;
  const kind = diagramKind(code);
  return (
    <div
      className="code-block mmd-block"
      data-mermaid={!done ? 'writing' : res ? (failed ? 'error' : 'ok') : 'drawing'}
    >
      <div className="code-head">
        <span className="code-lang">
          <Icon name="tree" size={12} />
          mermaid
        </span>
        {done && (
          <span className="code-actions">
            {drawn && (
              <button aria-pressed={showCode} onClick={() => setShowCode((v) => !v)}>
                <Icon name={showCode ? 'eye' : 'code'} size={12} />
                {showCode ? t('mmdShowDiagram') : t('mmdShowCode')}
              </button>
            )}
            <CopyButton text={code} showLabel iconSize={12} />
          </span>
        )}
      </div>
      {done && !res && (
        <div className="mmd-drawing" role="status">
          <Spinner size="sm" />
          {t('mmdDrawing')}
        </div>
      )}
      {failed && (
        <div className="mmd-error" role="note">
          <Icon name="warning" size={12} />
          <span>{t('mmdError')}</span>
          <pre>{res.error}</pre>
        </div>
      )}
      <div
        ref={box}
        className="mmd-svg"
        role="img"
        aria-label={t('mmdAria', { kind: kind || 'mermaid' })}
        hidden={!drawn || showCode}
      />
      {(!done || failed || showCode) && (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
