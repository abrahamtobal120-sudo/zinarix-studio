import { useMemo, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { ThemeId } from '../../../shared/api';
import { THEME_IDS } from '../../../shared/api';
import { runCommand } from '../../commands';
import { lang, t } from '../../i18n';
import { setState, setTheme, updatePrefs, useStore } from '../../store';
import { scaledFontSize } from '../../a11yPrefs';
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
import { Button, Input, Select } from '../../ui';
import { SettingRow, Toggle } from './Toggle';
import { tax } from './a11yStrings';
import { goToSetting } from './settingsNav';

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

/** What a theme card draws: a small window in the theme's colors and its name. */
function ThemePreview({
  bg,
  side,
  accent,
  fg,
  name,
  active,
}: {
  bg: string;
  side: string;
  accent: string;
  fg: string;
  name: string;
  active: boolean;
}) {
  return (
    <>
      <span className="theme-preview" style={{ background: bg }}>
        <span className="theme-side" style={{ background: side }} />
        <span className="theme-lines">
          <span style={{ background: accent, width: '55%' }} />
          <span style={{ background: fg, width: '80%', opacity: 0.5 }} />
          <span style={{ background: fg, width: '40%', opacity: 0.5 }} />
        </span>
      </span>
      <span className="theme-name">
        {/* The chosen one carries a mark besides its border. */}
        {active && <Icon name="check" size={13} className="theme-check" />}
        {name}
      </span>
    </>
  );
}

/** B6: a color theme of an installed extension, next to the built-in ones. */
function ExtThemeCard({ th, active }: { th: ExtThemeChoice; active: boolean }) {
  return (
    <Button
      variant="ghost"
      role="radio"
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      className={`theme-card ${active ? 'on' : ''}`}
      title={th.extension}
      onClick={() => void showExtTheme(th.id)}
    >
      <ThemePreview
        bg={th.preview.bg}
        side={th.preview.side}
        accent={th.preview.accent}
        fg={th.preview.fg}
        name={th.label}
        active={active}
      />
    </Button>
  );
}

function ThemeCard({ id, active, first }: { id: ThemeId; active: boolean; first: boolean }) {
  const th = THEMES[id];
  const v = (k: string, d: string) => th.vars[k] ?? d;
  return (
    <Button
      variant="ghost"
      role="radio"
      aria-checked={active}
      tabIndex={active || first ? 0 : -1}
      className={`theme-card ${active ? 'on' : ''}`}
      onClick={() => void setTheme(id)}
    >
      <ThemePreview
        bg={v('--bg', th.dark ? '#1e1e1e' : '#ffffff')}
        side={v('--bg-2', th.dark ? '#252526' : '#f3f3f3')}
        accent={v('--accent', th.dark ? '#0e639c' : '#005fb8')}
        fg={v('--fg', th.dark ? '#cccccc' : '#333333')}
        name={th.labelKey ? t(th.labelKey) : th.label}
        active={active}
      />
    </Button>
  );
}

/** Arrow keys move along the theme cards and pick the one they land on, like any radio group. */
function radioKeys(e: KeyboardEvent<HTMLElement>): void {
  const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  const step = steps[e.key];
  if (!step) return;
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = cards.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next = cards[(at + step + cards.length) % cards.length];
  next?.focus();
  next?.click();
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
        <span className="dim small">{t('setQuizHint')}</span>
        <Button
          size="sm"
          start={<Icon name="refresh" size={13} />}
          onClick={() => setState({ modal: { kind: 'quiz' } })}
        >
          {t('setQuizRepeat')}
        </Button>
      </div>
      <h3 id="settings-theme">{t('setTheme')}</h3>
      <div
        className="theme-grid"
        role="radiogroup"
        aria-labelledby="settings-theme"
        onKeyDown={radioKeys}
      >
        {THEME_IDS.map((id, i) => (
          <ThemeCard
            key={id}
            id={id}
            active={!extTheme && settings.theme === id}
            // With no card chosen (an extension theme that is gone), Tab still reaches the group.
            first={i === 0 && !!extTheme && !extChoices.some((th) => th.id === extTheme)}
          />
        ))}
        {extChoices.map((th) => (
          <ExtThemeCard key={th.id} th={th} active={extTheme === th.id} />
        ))}
      </div>
      <div className="settings-more-themes">
        <Button
          size="sm"
          start={<Icon name="layers" size={13} />}
          onClick={() => setState({ sidebar: 'extensions', modal: null })}
        >
          {t('setMoreThemes')}
        </Button>
      </div>
      <h3>{t('setLanguage')}</h3>
      <SettingRow label={t('setLanguageHint')}>
        <Select
          value={lang}
          onChange={(e) => {
            // Two languages: picking the other one is the palette's "switch language".
            if (e.target.value !== lang) void runCommand('app.language');
          }}
          options={[
            { value: 'es', label: 'Español' },
            { value: 'en', label: 'English' },
          ]}
        />
      </SettingRow>
      <h3>{t('setUiZoom')}</h3>
      <SettingRow label={t('setUiZoomHint')}>
        {(p) => (
          <span className="settings-range">
            <Input
              {...p}
              className="settings-slider"
              type="range"
              min={50}
              max={300}
              step={5}
              value={prefs.uiZoom}
              onChange={(e) => void updatePrefs({ uiZoom: Number(e.target.value) })}
            />
            <b>{prefs.uiZoom}%</b>
          </span>
        )}
      </SettingRow>
      {/* F6.5.1: text size, contrast, color vision and the rest live in Accessibility. */}
      <div className="settings-quiz">
        <span className="dim small">{tax('fromAppearance')}</span>
        <Button
          size="sm"
          start={<Icon name="eye" size={13} />}
          onClick={() => goToSetting('accessibility')}
        >
          {tax('title')}
        </Button>
      </div>
      <Toggle
        label={tl('lyWindowEffects')}
        hint={tl('lyWindowEffectsHint')}
        checked={prefs.windowEffects !== false}
        onChange={(v) => void updatePrefs({ windowEffects: v })}
      />
      <h3>{t('setFont')}</h3>
      <SettingRow label={t('setFontSize')}>
        {(p) => (
          <span className="settings-range">
            <Input
              {...p}
              className="settings-slider"
              type="range"
              min={10}
              max={28}
              value={prefs.fontSize}
              onChange={(e) => void updatePrefs({ fontSize: Number(e.target.value) })}
            />
            <b>{prefs.fontSize}px</b>
          </span>
        )}
      </SettingRow>
      <SettingRow label={t('setFontFamily')}>
        <Select
          value={FONTS.includes(prefs.fontFamily) ? prefs.fontFamily : ''}
          onChange={(e) => void updatePrefs({ fontFamily: e.target.value })}
        >
          {!FONTS.includes(prefs.fontFamily) && <option value="">{prefs.fontFamily}</option>}
          {FONTS.map((f) => (
            <option key={f} value={f}>
              {f.split(',')[0]!.replace(/'/g, '')}
            </option>
          ))}
        </Select>
      </SettingRow>
      <div
        className="font-sample"
        // Rediseño F6.3.1: the sample shows the editor's size as it really looks (× fontScale).
        style={{ fontFamily: prefs.fontFamily, fontSize: scaledFontSize(prefs.fontSize, prefs) }}
      >
        {'const saludo = (nombre) => `Hola, ${nombre}!`; // => != === 0x1F'}
      </div>
    </>
  );
}
