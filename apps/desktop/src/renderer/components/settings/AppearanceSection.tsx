import { useMemo, useSyncExternalStore } from 'react';
import type { ThemeId } from '../../../shared/api';
import { THEME_IDS } from '../../../shared/api';
import { runCommand } from '../../commands';
import { lang, t } from '../../i18n';
import { setState, setTheme, updatePrefs, useStore } from '../../store';
import { THEMES } from '../../themes';
import {
  activeExtTheme,
  extThemes,
  extensionsVersion,
  onExtensions,
  showExtTheme,
  type ExtThemeChoice,
} from '../../extensions';
import { Icon } from '../Icon';
import { tl } from '../../layout/i18nLayout';
import { Toggle } from './Toggle';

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

/** Theme, language, interface size, window effects and the editor font. */
export function AppearanceSection() {
  const prefs = useStore((s) => s.prefs);
  const settings = useStore((s) => s.settings);
  // B6: the theme of an extension in use (and the list of them) changes outside the store.
  const extTheme = useSyncExternalStore(onExtensions, activeExtTheme);
  const extVersion = useSyncExternalStore(onExtensions, extensionsVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- extVersion is what changes the list
  const extChoices = useMemo(() => extThemes(), [extVersion]);
  return (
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
        <button className="small" onClick={() => setState({ sidebar: 'extensions', modal: null })}>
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
          {!FONTS.includes(prefs.fontFamily) && <option value="">{prefs.fontFamily}</option>}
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
  );
}
