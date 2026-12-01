import { useState } from 'react';
import type { DesignSelection, DesignSrc } from '../../../shared/design';
import { t } from '../../i18n';
import { Button, Textarea } from '../../ui';
import { Icon } from '../Icon';
import { tagName } from './names';

/**
 * Right column in live/built mode: what is selected and a box to ask the AI to change it
 * (the page is produced by the project's code, so the AI edits that code).
 */
export function LiveProps(props: {
  sel: DesignSelection | null;
  onAsk: (what: string) => void;
  onParent: (src: DesignSrc) => void;
}) {
  const { sel } = props;
  const [text, setText] = useState('');
  if (!sel) return <div className="dz-muted dz-pad">{t('dzLiveHint')}</div>;
  const ask = () => {
    if (!text.trim()) return;
    props.onAsk(text);
    setText('');
  };
  return (
    <div className="dz-live-props">
      <div className="dz-live-sel">
        <strong>{tagName(sel.tag)}</strong>
        {sel.text && <span> «{sel.text}»</span>}
      </div>
      {sel.parents.length > 0 && (
        <div className="dz-live-crumbs">
          {sel.parents
            .slice(0, 4)
            .reverse()
            .map((p) => (
              <Button
                key={p.src}
                variant="ghost"
                size="sm"
                onClick={() => props.onParent(p.src)}
                title={p.text}
              >
                {tagName(p.tag)}
              </Button>
            ))}
        </div>
      )}
      <p className="dz-muted">{t('dzLiveSelHint')}</p>
      <Textarea
        value={text}
        rows={4}
        aria-label={t('dzLiveAskLabel')}
        placeholder={t('dzLiveAskPh')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            ask();
          }
        }}
      />
      <div className="dz-live-chips" role="group" aria-label={t('dzLiveSuggestLabel')}>
        {t('dzLiveSuggest')
          .split(',')
          .map((s) => (
            <Button key={s} size="sm" onClick={() => setText(s)}>
              {s.replace(/:\s*$/, '')}
            </Button>
          ))}
      </div>
      <Button
        variant="primary"
        disabled={!text.trim()}
        start={<Icon name="message" size={14} />}
        onClick={ask}
      >
        {t('dzAskAiDo')}
      </Button>
    </div>
  );
}
