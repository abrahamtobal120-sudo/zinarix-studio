import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../i18n';
import { revealSetting, searchSettings, type SettingHit } from '../settingsSearch';
import { getState, openSettingsJson, setState, useStore } from '../store';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import { ModalCloseButton } from '../ui/Modal';
import { Button, Input } from '../ui';
import {
  settingEntries,
  visibleSections,
  type SectionId,
  type SettingsSection,
} from './settings/sections';
import { onGoToSetting } from './settings/settingsNav';

const close = () => setState({ modal: null });

/** Same sections in the same order (the store hands a new array on every change). */
const sameSections = (a: SettingsSection[], b: SettingsSection[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** ↑/↓ (and Home/End) move the focus along the section buttons; Enter or Space opens one. */
function navKeys(e: KeyboardEvent<HTMLElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = [
    ...e.currentTarget.querySelectorAll<HTMLElement>(
      // The settings.json button is no section: Tab reaches it.
      '.settings-nav-item:not(.settings-json)',
    ),
  ];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const last = items.length - 1;
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? last
        : e.key === 'ArrowDown'
          ? (at + 1) % items.length
          : (at - 1 + items.length) % items.length;
  items[next]?.focus();
}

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
  const [reveal, setReveal] = useState<{ label: string; n: number; focus?: boolean } | null>(null);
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
    // F6.5.2: the focus follows to the setting found, so a screen reader hears where it went.
    setReveal({ label: hit.label, n: Date.now(), focus: true });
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
        const row = bodyRef.current?.querySelector<HTMLElement>('.settings-hit');
        done = !!row;
        if (row && reveal.focus)
          (
            row.querySelector<HTMLElement>('input, select, button, [role="slider"], [tabindex]') ??
            row
          ).focus();
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [reveal]);
  // F6.5.1: links between sections (Accessibility → Shortcuts…) and commands while it is open.
  useEffect(
    () =>
      onGoToSetting((id, label) => {
        setQuery('');
        setSection(id);
        if (label) setReveal({ label, n: Date.now() });
        else
          requestAnimationFrame(() => {
            if (bodyRef.current) bodyRef.current.scrollTop = 0;
          });
        // The link that was clicked is gone: the focus goes to the row it named (once the
        // section has loaded and drawn it), else to the button of the section.
        for (const ms of [50, 300, 800, 1200]) {
          setTimeout(() => {
            const body = bodyRef.current;
            if (!body || (body.contains(document.activeElement) && document.activeElement !== body))
              return;
            const row = label ? body.querySelector('.settings-hit') : null;
            const target =
              row?.querySelector<HTMLElement>('input, select, button') ??
              document.querySelector<HTMLElement>('.settings-nav-item.on');
            target?.focus();
          }, ms);
        }
      }),
    [],
  );
  const active = shown.find((x) => x.id === section);

  return (
    <ModalShell onClose={close} className="settings" labelledBy="settings-title">
      <nav className="settings-nav" aria-label={t('settings')} onKeyDown={navKeys}>
        <div className="settings-title" id="settings-title">
          <Icon name="settings" size={16} /> {t('settings')}
        </div>
        <Input
          className="settings-search"
          type="search"
          role="combobox"
          aria-expanded={searching}
          aria-controls="settings-hits"
          aria-activedescendant={searching && hits[picked] ? `settings-hit-${picked}` : undefined}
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
              <Button
                key={`${hit.section}:${hit.command ?? hit.label}`}
                variant="ghost"
                role="option"
                id={`settings-hit-${i}`}
                aria-selected={i === picked}
                className={i === picked ? 'settings-hit-item on' : 'settings-hit-item'}
                onClick={() => {
                  setPicked(i);
                  openHit(hit);
                }}
              >
                <span className="settings-hit-label">{hit.label}</span>
                <span className="settings-hit-section">{hit.sectionLabel}</span>
              </Button>
            ))}
          </div>
        )}
        {!searching &&
          shown.map(({ id, label, icon }) => (
            <Button
              key={id}
              variant="ghost"
              className={section === id ? 'settings-nav-item on' : 'settings-nav-item'}
              aria-current={section === id ? 'page' : undefined}
              start={<Icon name={icon} size={16} />}
              onClick={() => setSection(id)}
            >
              {label()}
            </Button>
          ))}
        {/* 0B.2: the same preferences as JSON, in the editor (validated, with completion). */}
        <Button
          variant="ghost"
          className="settings-nav-item settings-json"
          start={<Icon name="code" size={16} />}
          onClick={() => void openSettingsJson()}
        >
          {t('editAsJson')}
        </Button>
      </nav>
      <div className="settings-body" ref={bodyRef}>
        <ModalCloseButton corner onClick={close} />
        {/* One barrier per section: a broken section leaves the navigation usable. */}
        <ErrorBoundary scope={`settings:${section}`} resetKey={section}>
          {active && <active.Component filter={filter} setFilter={setFilter} />}
        </ErrorBoundary>
      </div>
    </ModalShell>
  );
}
