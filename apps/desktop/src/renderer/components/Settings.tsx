import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ThemeId } from '../../shared/api';
import { THEME_IDS } from '../../shared/api';
import { commands, defaultKeys, runCommand } from '../commands';
import { lang, t } from '../i18n';
import { fold, searchSettings, type SettingEntry, type SettingHit } from '../settingsSearch';
import {
  api,
  getState,
  refreshSettings,
  setState,
  setTheme,
  updatePrefs,
  useStore,
} from '../store';
import { THEMES } from '../themes';
import {
  activeExtTheme,
  extThemes,
  extensionsVersion,
  onExtensions,
  showExtTheme,
  type ExtThemeChoice,
} from '../extensions';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon, type IconName } from './Icon';
import { McpSection } from './McpSettings';
import { DocsSection, MemoriesSection } from './KnowledgeSettings';
import { HelperSettings } from './helper/HelperSettings';
import { CloudSection } from './CloudSettings';
import { BrowserSection } from './BrowserSettings';
import { SuggestionSettings } from './SuggestionSettings';
import { ModalShell } from './ModalShell';
import { tl } from '../layout/i18nLayout';
import { tl as tlsp } from '../i18nLsp';
import { OwnerKeysSection } from './OwnerKeys';
import { AccountSection, ta } from './AccountSection';
import { KeysSection } from './settings/KeysSection';
import { PhoneSection } from './settings/PhoneSection';
import { Toggle } from './settings/Toggle';

const close = () => setState({ modal: null });

const FONTS = [
  "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Menlo, Consolas, monospace",
  "'Fira Code', monospace",
  "'Cascadia Code', monospace",
  "'Source Code Pro', monospace",
  "'Ubuntu Mono', monospace",
  'Menlo, Monaco, monospace',
  'Consolas, monospace',
  'monospace',
];

type Section =
  | 'appearance'
  | 'editor'
  | 'ai'
  | 'memories'
  | 'docs'
  | 'mcp'
  | 'cloud'
  | 'browser'
  | 'phone'
  | 'account'
  | 'keys'
  /** Only for the app's owner: make and hand out license keys. */
  | 'owner';

/** B6: a color theme of an installed extension, next to the built-in ones. */
function ExtThemeCard({ th, active }: { th: ExtThemeChoice; active: boolean }) {
  return (
    <button
      className={`theme-card ${active ? 'on' : ''}`}
      title={th.extension}
      onClick={() => void showExtTheme(th.id)}
    >
      <span className="theme-preview" style={{ background: th.preview.bg }}>
        <span className="theme-side" style={{ background: th.preview.side }} />
        <span className="theme-lines">
          <span style={{ background: th.preview.accent, width: '55%' }} />
          <span style={{ background: th.preview.fg, width: '80%', opacity: 0.5 }} />
          <span style={{ background: th.preview.fg, width: '40%', opacity: 0.5 }} />
        </span>
      </span>
      <span className="theme-name">{th.label}</span>
    </button>
  );
}

function ThemeCard({ id, active }: { id: ThemeId; active: boolean }) {
  const th = THEMES[id];
  const v = (k: string, d: string) => th.vars[k] ?? d;
  const bg = v('--bg', th.dark ? '#1e1e1e' : '#ffffff');
  const side = v('--bg-2', th.dark ? '#252526' : '#f3f3f3');
  const accent = v('--accent', th.dark ? '#0e639c' : '#005fb8');
  const fg = v('--fg', th.dark ? '#cccccc' : '#333333');
  return (
    <button className={`theme-card ${active ? 'on' : ''}`} onClick={() => void setTheme(id)}>
      <span className="theme-preview" style={{ background: bg }}>
        <span className="theme-side" style={{ background: side }} />
        <span className="theme-lines">
          <span style={{ background: accent, width: '55%' }} />
          <span style={{ background: fg, width: '80%', opacity: 0.5 }} />
          <span style={{ background: fg, width: '40%', opacity: 0.5 }} />
        </span>
      </span>
      <span className="theme-name">{th.label}</span>
    </button>
  );
}

/**
 * What the search box of the dialog looks through: every setting with its visible label (the
 * dialog scrolls to the row with that text), plus words people type that the label lacks.
 */
function settingEntries(isOwner: boolean): SettingEntry[] {
  const out: SettingEntry[] = [];
  const add = (
    section: Section,
    sectionLabel: string,
    rows: [label: string, hint?: string, keywords?: string][],
  ) => {
    for (const [label, hint, keywords] of rows) {
      out.push({ section, sectionLabel, label, hint, keywords });
    }
  };
  add('appearance', t('setAppearance'), [
    [t('setTheme'), undefined, 'theme tema color dark light oscuro claro'],
    [t('setLanguage'), t('setLanguageHint'), 'language idioma español english inglés'],
    [t('setUiZoom'), t('setUiZoomHint'), 'zoom scale escala tamaño interfaz'],
    [tl('lyWindowEffects'), tl('lyWindowEffectsHint'), 'animations animaciones blur transparencia'],
    [t('setFontSize'), undefined, 'font size fuente letra tamaño'],
    [t('setFontFamily'), undefined, 'font family fuente letra tipografía'],
  ]);
  add('editor', t('setEditor'), [
    [t('setTabSize'), undefined, 'tab indent sangría espacios tabulación'],
    [t('setWordWrap'), undefined, 'word wrap ajuste de línea'],
    [t('setMinimap'), undefined, 'minimap minimapa'],
    [t('setLineNumbers'), undefined, 'line numbers números de línea'],
    [t('setFormatOnSave'), t('setFormatOnSaveHint'), 'format prettier formatear'],
    [t('setAutoSave'), t('setAutoSaveHint'), 'autosave guardado automático'],
  ]);
  add('ai', t('setAi'), [
    [t('setInline'), t('setInlineHint'), 'autocomplete autocompletado copilot ghost text tab'],
    [t('setInlineModel'), undefined, 'model modelo autocomplete'],
    [tlsp('nextEditSetting'), tlsp('nextEditSettingHint'), 'next edit siguiente edición'],
    [tlsp('autoImportSetting'), tlsp('autoImportSettingHint'), 'import importar'],
    [t('setRules'), t('setRulesHint'), 'rules reglas agents.md instrucciones'],
    [t('setLocalOnly'), t('setLocalOnlyHint'), 'local offline privacy privacidad ollama'],
    [t('hlpSetTitle'), undefined, 'helper ayudante assistant'],
  ]);
  add('mcp', 'MCP', [['MCP', undefined, 'servers servidores tools herramientas plugins']]);
  add('memories', t('setMemories'), [
    [t('setMemories'), undefined, 'memory memoria recordar remember'],
  ]);
  add('docs', t('setDocsNav'), [
    [t('setDocs'), undefined, 'docs documentation documentación index indexar'],
    [t('setEmbed'), undefined, 'embeddings semantic search búsqueda semántica'],
  ]);
  add('cloud', t('cloudTitle'), [
    [t('cloudTitle'), undefined, 'sync sincronizar backup respaldo cuenta account'],
  ]);
  add('browser', t('setBrowser'), [
    [t('browserCookiesTitle'), undefined, 'cookies sesión login'],
    [t('browserCookiesDirectTitle'), undefined, 'cookies'],
    [t('browserDataTitle'), undefined, 'clear data borrar datos caché cache historial'],
  ]);
  add('phone', t('phoneTitle'), [
    [t('phoneEnable'), t('phoneEnableHint'), 'phone celular móvil remote remoto qr'],
    [t('botsTitle'), undefined, 'telegram discord bot'],
  ]);
  add('account', ta('title'), [
    [
      ta('title'),
      ta('lead'),
      'login sign in register cuenta sesión registrarse usuario contraseña',
    ],
    [ta('licenses'), undefined, 'license licencia clave key plan pro'],
    [ta('messages'), undefined, 'avisos noticias news notice'],
  ]);
  if (isOwner) {
    const owner = lang === 'en' ? 'Keys (owner)' : 'Claves (dueño)';
    add('owner', owner, [[owner, undefined, 'license licencia keys claves']]);
  }
  const defaults = defaultKeys();
  const custom = getState().prefs.keybindings;
  for (const c of commands()) {
    if (c.id === 'app.requestClose') continue;
    out.push({
      section: 'keys',
      sectionLabel: t('shortcuts'),
      label: c.label,
      keywords: custom[c.id] ?? defaults[c.id] ?? '',
      command: c.id,
    });
  }
  return out;
}

/** Scrolls the open section to the row with this label and flashes it once. */
function revealSetting(body: HTMLElement | null, label: string): void {
  if (!body) return;
  const want = fold(label).trim();
  const rows = body.querySelectorAll<HTMLElement>(
    '.settings-label, .settings-field > span:first-child, h3, h4, .settings-sub button, .keys-table td:first-child',
  );
  for (const el of rows) {
    const text = fold(el.textContent ?? '').trim();
    if (text !== want && !text.startsWith(want)) continue;
    const row =
      el.closest<HTMLElement>('.settings-toggle, .settings-field, .settings-sub, tr') ?? el;
    row.scrollIntoView({ block: 'center' });
    row.classList.remove('settings-hit');
    void row.offsetWidth;
    row.classList.add('settings-hit');
    setTimeout(() => row.classList.remove('settings-hit'), 1800);
    return;
  }
}

export function SettingsPanel() {
  const prefs = useStore((s) => s.prefs);
  const settings = useStore((s) => s.settings);
  // B6: the theme of an extension in use (and the list of them) changes outside the store.
  const extTheme = useSyncExternalStore(onExtensions, activeExtTheme);
  const extVersion = useSyncExternalStore(onExtensions, extensionsVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- extVersion is what changes the list
  const extChoices = useMemo(() => extThemes(), [extVersion]);
  const isOwner = useStore((s) => s.license.plan === 'owner');
  const [section, setSection] = useState<Section>(() => {
    const m = getState().modal;
    return m?.kind === 'settings' && m.section ? (m.section as Section) : 'appearance';
  });
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Label to scroll to once the section it lives in has rendered. */
  const [reveal, setReveal] = useState<{ label: string; n: number } | null>(null);
  const searching = query.trim() !== '';
  // Built when the search starts; the labels do not change while the dialog is open.
  const entries = useMemo(() => (searching ? settingEntries(isOwner) : []), [searching, isOwner]);
  const hits = useMemo(() => searchSettings(entries, query), [entries, query]);
  const openHit = (hit: SettingHit) => {
    setSection(hit.section as Section);
    if (hit.command) setFilter(hit.label);
    setReveal({ label: hit.label, n: Date.now() });
  };
  useEffect(() => {
    if (!reveal) return;
    let done = false;
    // Sections that load their data first (MCP, cloud…) draw their rows a moment later.
    const timers = [0, 150, 500].map((ms) =>
      setTimeout(() => {
        if (done) return;
        revealSetting(bodyRef.current, reveal.label);
        done = !!bodyRef.current?.querySelector('.settings-hit');
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [reveal]);

  const nav = (id: Section, label: string, icon: IconName) => (
    <button className={section === id ? 'on' : ''} onClick={() => setSection(id)}>
      <Icon name={icon} size={16} /> {label}
    </button>
  );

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
        {!searching && (
          <>
            {nav('appearance', t('setAppearance'), 'palette')}
            {nav('editor', t('setEditor'), 'edit')}
            {nav('ai', t('setAi'), 'agent')}
            {nav('mcp', 'MCP', 'plug')}
            {nav('memories', t('setMemories'), 'archive')}
            {nav('docs', t('setDocsNav'), 'books')}
            {nav('cloud', t('cloudTitle'), 'cloud')}
            {nav('browser', t('setBrowser'), 'globe')}
            {nav('phone', t('phoneTitle'), 'smartphone')}
            {nav('account', ta('title'), 'users')}
            {nav('keys', t('shortcuts'), 'keyboard')}
            {isOwner && nav('owner', lang === 'en' ? 'Keys (owner)' : 'Claves (dueño)', 'key')}
          </>
        )}
      </nav>
      <div className="settings-body" ref={bodyRef}>
        <button className="modal-x" onClick={close} aria-label={t('close')} title={t('close')}>
          <Icon name="close" size={16} />
        </button>
        {/* One barrier per section: a broken section leaves the navigation usable. */}
        <ErrorBoundary scope={`settings:${section}`} resetKey={section}>
          {section === 'appearance' && (
            <>
              <div className="settings-quiz">
                <span className="dim small">
                  {lang === 'en'
                    ? 'Answer the getting started questions again to adapt the panels and the help to you.'
                    : 'Responde otra vez las preguntas de inicio para adaptar los paneles y la ayuda a ti.'}
                </span>
                <button className="small" onClick={() => setState({ modal: { kind: 'quiz' } })}>
                  <Icon name="refresh" size={13} />{' '}
                  {lang === 'en' ? 'Repeat questionnaire' : 'Repetir cuestionario'}
                </button>
              </div>
              <h3>{t('setTheme')}</h3>
              <div className="theme-grid">
                {THEME_IDS.map((id) => (
                  <ThemeCard key={id} id={id} active={!extTheme && settings.theme === id} />
                ))}
                {extChoices.map((th) => (
                  <ExtThemeCard key={th.id} th={th} active={extTheme === th.id} />
                ))}
              </div>
              <div style={{ marginTop: 8 }}>
                <button
                  className="small"
                  onClick={() => setState({ sidebar: 'extensions', modal: null })}
                >
                  <Icon name="layers" size={13} /> {lang === 'en' ? 'More themes…' : 'Más temas…'}
                </button>
              </div>
              <h3>{t('setLanguage')}</h3>
              <label className="settings-field">
                <span>{t('setLanguageHint')}</span>
                <select
                  value={lang}
                  onChange={(e) => {
                    // Two languages: picking the other one is the palette's "switch language".
                    if (e.target.value !== lang) void runCommand('app.language');
                  }}
                >
                  <option value="es">Español</option>
                  <option value="en">English</option>
                </select>
              </label>
              <h3>{t('setUiZoom')}</h3>
              <label className="settings-field">
                <span>{t('setUiZoomHint')}</span>
                <span className="settings-range">
                  <input
                    type="range"
                    min={50}
                    max={300}
                    step={5}
                    value={prefs.uiZoom}
                    onChange={(e) => void updatePrefs({ uiZoom: Number(e.target.value) })}
                  />
                  <b>{prefs.uiZoom}%</b>
                </span>
              </label>
              <Toggle
                label={tl('lyWindowEffects')}
                hint={tl('lyWindowEffectsHint')}
                checked={prefs.windowEffects !== false}
                onChange={(v) => void updatePrefs({ windowEffects: v })}
              />
              <h3>{t('setFont')}</h3>
              <label className="settings-field">
                <span>{t('setFontSize')}</span>
                <span className="settings-range">
                  <input
                    type="range"
                    min={10}
                    max={28}
                    value={prefs.fontSize}
                    onChange={(e) => void updatePrefs({ fontSize: Number(e.target.value) })}
                  />
                  <b>{prefs.fontSize}px</b>
                </span>
              </label>
              <label className="settings-field">
                <span>{t('setFontFamily')}</span>
                <select
                  value={FONTS.includes(prefs.fontFamily) ? prefs.fontFamily : ''}
                  onChange={(e) => void updatePrefs({ fontFamily: e.target.value })}
                >
                  {!FONTS.includes(prefs.fontFamily) && (
                    <option value="">{prefs.fontFamily}</option>
                  )}
                  {FONTS.map((f) => (
                    <option key={f} value={f}>
                      {f.split(',')[0]!.replace(/'/g, '')}
                    </option>
                  ))}
                </select>
              </label>
              <div
                className="font-sample"
                style={{ fontFamily: prefs.fontFamily, fontSize: prefs.fontSize }}
              >
                {'const saludo = (nombre) => `Hola, ${nombre}!`; // => != === 0x1F'}
              </div>
            </>
          )}

          {section === 'editor' && (
            <>
              <h3>{t('setEditor')}</h3>
              <label className="settings-field">
                <span>{t('setTabSize')}</span>
                <select
                  value={prefs.tabSize}
                  onChange={(e) => void updatePrefs({ tabSize: Number(e.target.value) })}
                >
                  {[2, 4, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <Toggle
                label={t('setWordWrap')}
                checked={prefs.wordWrap}
                onChange={(v) => void updatePrefs({ wordWrap: v })}
              />
              <Toggle
                label={t('setMinimap')}
                checked={prefs.minimap}
                onChange={(v) => void updatePrefs({ minimap: v })}
              />
              <Toggle
                label={t('setLineNumbers')}
                checked={prefs.lineNumbers}
                onChange={(v) => void updatePrefs({ lineNumbers: v })}
              />
              <Toggle
                label={t('setFormatOnSave')}
                hint={t('setFormatOnSaveHint')}
                checked={prefs.formatOnSave}
                onChange={(v) => void updatePrefs({ formatOnSave: v })}
              />
              <Toggle
                label={t('setAutoSave')}
                hint={t('setAutoSaveHint')}
                checked={prefs.autoSave}
                onChange={(v) => void updatePrefs({ autoSave: v })}
              />
            </>
          )}

          {section === 'ai' && (
            <>
              <h3>{t('setAi')}</h3>
              <Toggle
                label={t('setInline')}
                hint={t('setInlineHint')}
                checked={prefs.inlineCompletions}
                onChange={(v) => void updatePrefs({ inlineCompletions: v })}
              />
              <div className="settings-sub">
                <button onClick={() => setState({ modal: { kind: 'models', role: 'inline' } })}>
                  {t('setInlineModel')}:{' '}
                  {settings.roles.inline ?? settings.defaultModel ?? t('noModel')}
                </button>
              </div>
              <SuggestionSettings />
              <Toggle
                label={t('setRules')}
                hint={t('setRulesHint')}
                checked={prefs.projectRules}
                onChange={(v) => void updatePrefs({ projectRules: v })}
              />
              <div className="settings-sub">
                <button onClick={() => (close(), void runCommand('ai.rules'))}>
                  <Icon name="scroll" size={13} /> {t('rulesEdit')}
                </button>
              </div>
              <Toggle
                label={t('setLocalOnly')}
                hint={t('setLocalOnlyHint')}
                checked={settings.localOnly}
                onChange={async (v) => {
                  await api().ai.setLocalOnly(v);
                  await refreshSettings();
                }}
              />
              <HelperSettings />
            </>
          )}

          {section === 'memories' && <MemoriesSection />}
          {section === 'docs' && <DocsSection />}
          {section === 'mcp' && <McpSection />}
          {section === 'cloud' && <CloudSection />}
          {section === 'browser' && <BrowserSection />}

          {section === 'phone' && <PhoneSection />}
          {section === 'account' && <AccountSection />}

          {section === 'owner' && isOwner && <OwnerKeysSection />}

          {section === 'keys' && <KeysSection filter={filter} setFilter={setFilter} />}
        </ErrorBoundary>
      </div>
    </ModalShell>
  );
}
