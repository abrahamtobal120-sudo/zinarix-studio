import { useEffect, useId, useState } from 'react';
import type { KnowledgeHit } from '../../shared/api';
import { pressable } from '../a11y';
import { errText } from '../errText';
import { t } from '../i18n';
import { api, openFile, useStore } from '../store';
import { PanelState, Spinner } from '../ui';
import { fileIcon } from './icons';
import { Icon } from './Icon';

/** Search panel, "Significado" mode: the project's knowledge index (embeddings or BM25). */
export function SemanticResults({ query, nonce }: { query: string; nonce: number }) {
  const workspace = useStore((s) => s.workspace);
  const baseId = useId();
  const [hits, setHits] = useState<KnowledgeHit[]>([]);
  const [info, setInfo] = useState<{ semantic: boolean; files: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Retry" after a failure asks again without waiting for a new query.
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const q = query.trim();
    if (!workspace || q.length < 3) {
      setHits([]);
      setInfo(null);
      setError(null);
      return;
    }
    let live = true;
    // Longer pause than the text search: with an embedding model each query costs a call.
    const timer = setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const r = await api().knowledge.search(q, 25);
        if (!live) return;
        setHits(r.hits);
        setInfo({ semantic: r.semantic, files: r.files });
      } catch (e) {
        if (live) {
          setHits([]);
          setInfo(null);
          setError(t('searchMeaningError', { err: errText(e) }));
        }
      } finally {
        if (live) setBusy(false);
      }
    }, 600);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, workspace, nonce, retry]);

  return (
    <>
      <div className="sx-summary">
        {busy ? (
          <>
            <Spinner size="sm" /> <span className="dim">{t('searchIndexing')}</span>
          </>
        ) : !workspace ? (
          t('openFolder')
        ) : error ? (
          ''
        ) : info ? (
          // One inline run of text: as separate flex items each part would wrap in its own column.
          <span>
            {/* Hits are fragments; several can come from the same file. */}
            {t('filesFound', { n: new Set(hits.map((h) => h.source)).size })}
            <span className="dim">
              &nbsp;· {info.semantic ? t('searchSemantic') : t('searchLexical')} ·{' '}
              {t('searchIndexed', { n: info.files })}
            </span>
          </span>
        ) : (
          ''
        )}
      </div>
      <div className="sx-results">
        {!query.trim() && workspace && (
          <PanelState
            kind="empty"
            className="sx-state"
            icon={<Icon name="search" size={20} />}
            title={t('searchMeaningHint')}
          />
        )}
        {/* A failure is never drawn as "nothing found". */}
        {!busy && error && (
          <PanelState
            kind="error"
            className="sx-state"
            message={error}
            onRetry={() => setRetry((n) => n + 1)}
          />
        )}
        {busy && !hits.length && (
          <PanelState kind="loading" className="sx-state" label={t('searchIndexing')} />
        )}
        {!busy && !error && info && hits.length === 0 && (
          <PanelState
            kind="empty"
            className="sx-state"
            icon={<Icon name="search" size={20} />}
            title={t('searchMeaningNone')}
            hint={t('searchMeaningNoneHint')}
          />
        )}
        {hits.map((h, k) => {
          const i = h.source.lastIndexOf('/');
          const name = h.source.slice(i + 1);
          const dir = i > 0 ? h.source.slice(0, i) : '';
          const preview = h.text
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 3)
            .join('  ⏎ ')
            .slice(0, 220);
          const previewId = `${baseId}-${k}`;
          // One control per hit: the header and the preview open the same place, so they are one
          // button (named by the place, described by the preview), not a button and a mouse-only row.
          return (
            <div
              key={`${h.source}:${h.start}`}
              className="sx-group"
              title={`${h.source}:${h.start}-${h.end}`}
              aria-label={`${h.source}:${h.start}-${h.end}`}
              aria-describedby={previewId}
              {...pressable(() => void openFile(h.source, { line: h.start, column: 1 }))}
            >
              <div className="sx-filerow sx-head">
                <span className="sx-ficon">{fileIcon(h.source)}</span>
                <span className="sx-fname">{name}</span>
                <span className="sx-fdir">{dir}</span>
                <span className="sx-count">
                  {h.start}-{h.end}
                </span>
              </div>
              <div className="sx-hit">
                <span className="sx-text dim" id={previewId}>
                  {preview}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
