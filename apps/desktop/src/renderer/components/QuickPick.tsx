import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import type { ReactNode } from 'react';
import { Modal } from '../ui';

export interface PickItem {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  group?: string;
  render?: ReactNode;
}

/** Fuzzy subsequence score; higher is better, -1 = no match. */
export function fuzzy(query: string, text: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const s = text.toLowerCase();
  const direct = s.indexOf(q);
  if (direct >= 0) return 1000 - direct - s.length * 0.01;
  let score = 0;
  let pos = -1;
  for (const ch of q) {
    const next = s.indexOf(ch, pos + 1);
    if (next < 0) return -1;
    score += next === pos + 1 ? 5 : 1;
    pos = next;
  }
  return score - s.length * 0.01;
}

export function QuickPick({
  placeholder,
  items,
  onPick,
  onClose,
  footer,
  initial = '',
  limit = 200,
  renderItem,
}: {
  placeholder: string;
  items: PickItem[];
  onPick: (item: PickItem) => void;
  onClose: () => void;
  footer?: ReactNode;
  initial?: string;
  limit?: number;
  /** Custom row renderer that can use the current query (e.g. to highlight matches). */
  renderItem?: (item: PickItem, query: string) => ReactNode;
}) {
  const [query, setQuery] = useState(initial);
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const optId = (i: number) => `${uid}-opt-${i}`;

  const filtered = useMemo(() => {
    if (!query) return items.slice(0, limit);
    return items
      .map((it) => ({
        it,
        s: Math.max(
          fuzzy(query, it.label),
          fuzzy(query, `${it.group ?? ''} ${it.detail ?? ''}`) - 50,
        ),
      }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.it);
  }, [items, query, limit]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector('.pick-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  return (
    <Modal
      bare
      portal={false}
      size="md"
      onClose={onClose}
      className="quick-pick"
      labelledBy={`${uid}-title`}
    >
      <h2 id={`${uid}-title`} className="ui-sr-only">
        {placeholder}
      </h2>
      <input
        autoFocus
        role="combobox"
        aria-expanded={true}
        aria-autocomplete="list"
        aria-controls={`${uid}-list`}
        aria-activedescendant={filtered[index] ? optId(index) : undefined}
        aria-label={placeholder}
        value={query}
        placeholder={placeholder}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Esc is the dialog's: it closes from anywhere inside it.
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex((i) => Math.min(i + 1, filtered.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && filtered[index]) onPick(filtered[index]!);
        }}
      />
      <div
        className="pick-list"
        ref={list}
        id={`${uid}-list`}
        role="listbox"
        aria-label={placeholder}
      >
        {filtered.map((it, i) => (
          <div key={it.id} role="presentation">
            {it.group && (i === 0 || filtered[i - 1]!.group !== it.group) && !query && (
              <div className="pick-group" role="presentation">
                {it.group}
              </div>
            )}
            <div
              id={optId(i)}
              role="option"
              aria-selected={i === index}
              className={`pick-item ${i === index ? 'active' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => onPick(it)}
            >
              {renderItem?.(it, query) ?? it.render ?? (
                <>
                  <span className="pick-label">{it.label}</span>
                  {it.detail && <span className="pick-detail">{it.detail}</span>}
                  {it.hint && <span className="pick-hint">{it.hint}</span>}
                </>
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="pick-empty" role="status">
            {t('noResults')}
          </div>
        )}
      </div>
      {footer && <div className="pick-footer">{footer}</div>}
    </Modal>
  );
}
