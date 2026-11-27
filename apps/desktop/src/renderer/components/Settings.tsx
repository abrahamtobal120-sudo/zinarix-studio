import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { revealSetting, searchSettings, type SettingHit } from '../settingsSearch';
import { getState, setState, useStore } from '../store';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import {
  settingEntries,
  visibleSections,
  type SectionId,
  type SettingsSection,
} from './settings/sections';

const close = () => setState({ modal: null });

/** Same sections in the same order (the store hands a new array on every change). */
const sameSections = (a: SettingsSection[], b: SettingsSection[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The Settings dialog: search, the navigation of settings/sections.ts and the open section. */
export function SettingsPanel() {
  const shown = useStore(visibleSections, sameSections);
  const [section, setSection] = useState<SectionId>(() => {
    const m = getState().modal;
    return m?.kind === 'settings' && m.section ? (m.section as SectionId) : 'appearance';
  });
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Label to scroll to once the section it lives in has rendered. */
  const [reveal, setReveal] = useState<{ label: string; n: number } | null>(null);
  const searching = query.trim() !== '';
  // Built when the search starts; the labels do not change while the dialog is open.
  const entries = useMemo(
    () => (searching ? settingEntries(getState()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` is what changes the list
    [searching, shown],
  );
  const hits = useMemo(() => searchSettings(entries, query), [entries, query]);
  const openHit = (hit: SettingHit) => {
    setSection(hit.section as SectionId);
    if (hit.command) setFilter(hit.label);
    setReveal({ label: hit.label, n: Date.now() });
  };
  useEffect(() => {
    if (!reveal) return;
    let done = false;
    // Sections that load their data first (MCP, cloud…) draw their rows a moment later, and a
    // section shown for the first time loads its code first.
    const timers = [0, 150, 500, 1000].map((ms) =>
      setTimeout(() => {
        if (done) return;
        revealSetting(bodyRef.current, reveal.label);
        done = !!bodyRef.current?.querySelector('.settings-hit');
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [reveal]);
  const active = shown.find((x) => x.id === section);

  return (
    <ModalShell onClose={close} className="settings" labelledBy="settings-title">
      <nav className="settings-nav">
        <div className="settings-title" id="settings-title">
          <Icon name="settings" size={16} /> {t('settings')}
        </div>
        <input
          className="settings-search"
          type="search"
          role="combobox"
          aria-expanded={searching}
          aria-controls="settings-hits"
          aria-label={t('setSearch')}
          placeholder={t('setSearch')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPicked(0);
          }}
          onKeyDown={(e) => {
            if (!searching) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setPicked((p) => Math.max(0, Math.min(hits.length - 1, p + step)));
            } else if (e.key === 'Enter' && hits[picked]) {
              e.preventDefault();
              openHit(hits[picked]!);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
        {searching && (
          <div className="settings-hits" id="settings-hits" role="listbox">
            {hits.length === 0 && <p className="dim small">{t('setSearchNone')}</p>}
            {hits.map((hit, i) => (
              <button
                key={`${hit.section}:${hit.command ?? hit.label}`}
                role="option"
                aria-selected={i === picked}
                className={i === picked ? 'on' : ''}
                onClick={() => {
                  setPicked(i);
                  openHit(hit);
                }}
              >
                <span className="settings-hit-label">{hit.label}</span>
                <span className="settings-hit-section">{hit.sectionLabel}</span>
              </button>
            ))}
          </div>
        )}
        {!searching &&
          shown.map(({ id, label, icon }) => (
            <button key={id} className={section === id ? 'on' : ''} onClick={() => setSection(id)}>
              <Icon name={icon} size={16} /> {label()}
            </button>
          ))}
      </nav>
      <div className="settings-body" ref={bodyRef}>
        <button className="modal-x" onClick={close} aria-label={t('close')} title={t('close')}>
          <Icon name="close" size={16} />
        </button>
        {/* One barrier per section: a broken section leaves the navigation usable. */}
        <ErrorBoundary scope={`settings:${section}`} resetKey={section}>
          {active && <active.Component filter={filter} setFilter={setFilter} />}
        </ErrorBoundary>
      </div>
    </ModalShell>
  );
}
