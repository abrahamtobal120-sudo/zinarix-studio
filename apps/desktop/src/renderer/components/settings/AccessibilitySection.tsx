import { useEffect, useId, useRef, useState } from 'react';
import type { Prefs, ThemeId } from '../../../shared/api';
import { announce } from '../../announce';
import {
  A11Y_KEYS,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  a11yDefaults,
  changedA11yKeys,
  contrastChoice,
  contrastPlan,
  type ContrastChoice,
} from '../../a11ySettings';
import { shortcutMap } from '../../commands';
import { confirmDialog } from '../../confirm';
import { t } from '../../i18n';
import { tl } from '../../layout/i18nLayout';
import { setTheme, updatePrefs, useStore } from '../../store';
import { Button, Input, Kbd, Select } from '../../ui';
import { Icon } from '../Icon';
import { tax } from './a11yStrings';
import { goToSetting } from './settingsNav';
import { SettingRow, Toggle } from './Toggle';
import './accessibility.css';

/** Applies one of the four "High contrast" choices: the saved theme and followSystemContrast. */
async function chooseContrast(choice: ContrastChoice, theme: ThemeId): Promise<void> {
  const plan = contrastPlan(choice, theme);
  await updatePrefs({ followSystemContrast: plan.followSystemContrast });
  if (plan.theme !== theme) await setTheme(plan.theme);
}

/**
 * The text size while the slider moves. Each write hands back the preferences as they were after
 * it, so with the arrow key held a late answer would put the slider back a step and the next key
 * would start from there. Here the slider shows its own value and the writes go one at a time,
 * the last one with the last value.
 */
function useFontScale(saved: number): [number, (v: number) => void] {
  const [shown, setShown] = useState(saved);
  const busy = useRef(false);
  const next = useRef<number | null>(null);
  useEffect(() => {
    if (!busy.current) setShown(saved);
  }, [saved]);
  const set = (v: number) => {
    setShown(v);
    next.current = v;
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        while (next.current !== null) {
          const value = next.current;
          next.current = null;
          await updatePrefs({ fontScale: value });
        }
      } finally {
        busy.current = false;
      }
    })();
  };
  return [shown, set];
}

/** A row that leads to a control of another section: its name, its help and the link. */
function LinkRow({
  label,
  hint,
  action,
  onClick,
}: {
  label: string;
  hint: string;
  action: string;
  onClick: () => void;
}) {
  const hintId = useId();
  return (
    <div className="settings-field a11y-link-row">
      <span className="settings-label">{label}</span>
      <span className="settings-hint" id={hintId}>
        {hint}
      </span>
      <Button
        size="sm"
        variant="secondary"
        aria-describedby={hintId}
        start={<Icon name="chevron" size={13} />}
        onClick={onClick}
      >
        {action}
      </Button>
    </div>
  );
}

/** The colors of state as they look now, each with its word (never color alone). */
function StateSample() {
  const chips: [string, string][] = [
    ['ok', tax('sampleOk')],
    ['warn', tax('sampleWarn')],
    ['danger', tax('sampleDanger')],
    ['add', tax('sampleAdd')],
    ['del', tax('sampleDel')],
  ];
  return (
    <ul className="a11y-sample" aria-label={tax('sample')}>
      {chips.map(([kind, word]) => (
        <li key={kind} className={`a11y-chip a11y-chip-${kind}`}>
          <span className="a11y-swatch" aria-hidden="true" />
          {word}
        </li>
      ))}
    </ul>
  );
}

/**
 * Rediseño F6.5.1: Settings → Accessibility. One control for each preference of table 0.7, in
 * five groups (seeing, motion, keyboard, screen reader, video), plus a reset of all of them.
 */
export function AccessibilitySection() {
  const prefs = useStore((s) => s.prefs);
  const theme = useStore((s) => s.settings.theme);
  const [note, setNote] = useState('');
  const [fontScale, setFontScale] = useFontScale(prefs.fontScale);
  const keys = shortcutMap(prefs.keybindings);
  const contrast = contrastChoice(theme, prefs.followSystemContrast);
  const nav: [string, string][] = [
    [
      `${keys['view.focusNextRegion'] ?? 'F6'} / ${keys['view.focusPrevRegion'] ?? 'Shift+F6'}`,
      tax('navRegions'),
    ],
    [
      `${keys['chat.prevTurn'] ?? 'Alt+Up'} / ${keys['chat.nextTurn'] ?? 'Alt+Down'}`,
      tax('navTurns'),
    ],
    [keys['chat.focusInput'] ?? 'Alt+End', tax('navInput')],
    [keys['agent.focusApproval'] ?? 'Alt+A', tax('navApproval')],
  ];

  const testAnnounce = () => {
    if (prefs.announce === 'off') return setNote(tax('announceTestOff'));
    announce(tax('announceTestText'));
    setNote(tax('announceTestSent'));
  };

  const reset = async () => {
    const changed = changedA11yKeys(prefs);
    if (!changed.length) {
      setNote(tax('resetNothing'));
      announce(tax('resetNothing'));
      return;
    }
    const ok = await confirmDialog(tax('resetConfirm', { n: A11Y_KEYS.length }), {
      title: tax('reset'),
      okLabel: tax('reset'),
    });
    if (!ok) return;
    await updatePrefs(a11yDefaults());
    setNote(tax('resetDone'));
    announce(tax('resetDone'));
  };

  return (
    <div className="a11y-section">
      <p className="dim small a11y-intro">{tax('intro')}</p>

      <h3>{tax('groupSee')}</h3>
      <SettingRow label={tax('fontScale')} hint={tax('fontScaleHint')}>
        {(p) => (
          <span className="settings-range">
            <Input
              {...p}
              className="settings-slider"
              type="range"
              min={FONT_SCALE_MIN}
              max={FONT_SCALE_MAX}
              step={FONT_SCALE_STEP}
              value={fontScale}
              aria-valuetext={tax('fontScaleValue', { n: fontScale })}
              onChange={(e) => setFontScale(Number(e.target.value))}
            />
            <b>{tax('fontScaleValue', { n: fontScale })}</b>
          </span>
        )}
      </SettingRow>
      {/* Live preview: the text of the whole app follows --font-scale, this line too. */}
      <p className="a11y-preview">{tax('preview')}</p>
      <LinkRow
        label={tax('uiZoom')}
        hint={tax('uiZoomHint', { n: prefs.uiZoom })}
        action={tax('uiZoomGo')}
        onClick={() => goToSetting('appearance', t('setUiZoom'))}
      />
      <SettingRow label={tax('contrast')} hint={tax('contrastHint')}>
        <Select
          value={contrast}
          onChange={(e) => void chooseContrast(e.target.value as ContrastChoice, theme)}
          options={[
            { value: 'system', label: tax('contrastSystem') },
            { value: 'dark', label: tax('contrastDark') },
            { value: 'light', label: tax('contrastLight') },
            { value: 'off', label: tax('contrastOff') },
          ]}
        />
      </SettingRow>
      <SettingRow label={tax('colorVision')} hint={tax('colorVisionHint')}>
        <Select
          value={prefs.colorVision}
          onChange={(e) =>
            void updatePrefs({ colorVision: e.target.value as Prefs['colorVision'] })
          }
          options={[
            { value: 'none', label: tax('cvNone') },
            { value: 'protan', label: tax('cvProtan') },
            { value: 'deutan', label: tax('cvDeutan') },
            { value: 'tritan', label: tax('cvTritan') },
          ]}
        />
      </SettingRow>
      <StateSample />
      <Toggle
        label={tax('focusRing')}
        hint={tax('focusRingHint')}
        checked={prefs.focusRing === 'thick'}
        onChange={(v) => void updatePrefs({ focusRing: v ? 'thick' : 'normal' })}
      />
      <Toggle
        label={tax('largeTargets')}
        hint={tax('largeTargetsHint')}
        checked={prefs.largeTargets}
        onChange={(v) => void updatePrefs({ largeTargets: v })}
      />

      <h3>{tax('groupMotion')}</h3>
      <SettingRow label={tax('motion')} hint={tax('motionHint')}>
        <Select
          value={prefs.reduceMotion}
          onChange={(e) =>
            void updatePrefs({ reduceMotion: e.target.value as Prefs['reduceMotion'] })
          }
          options={[
            { value: 'system', label: tax('motionSystem') },
            { value: 'on', label: tax('motionOn') },
            { value: 'off', label: tax('motionOff') },
          ]}
        />
      </SettingRow>
      {/* The same setting as in Appearance. */}
      <Toggle
        label={tl('lyWindowEffects')}
        hint={tl('lyWindowEffectsHint')}
        checked={prefs.windowEffects !== false}
        onChange={(v) => void updatePrefs({ windowEffects: v })}
      />

      <h3>{tax('groupKeyboard')}</h3>
      <Toggle
        label={tax('singleKeys')}
        hint={tax('singleKeysHint')}
        checked={prefs.singleKeyShortcuts !== false}
        onChange={(v) => void updatePrefs({ singleKeyShortcuts: v })}
      />
      <LinkRow
        label={tax('keysLink')}
        hint={tax('keysLinkHint')}
        action={tax('keysGo')}
        onClick={() => goToSetting('keys')}
      />
      <h4 id="a11y-nav-keys">{tax('navKeys')}</h4>
      <dl className="a11y-keys" aria-labelledby="a11y-nav-keys">
        {nav.map(([combo, what]) => (
          <div key={what} className="a11y-key-row">
            <dt>
              {combo.split(' / ').map((k, i) => (
                <span key={k}>
                  {i > 0 && <span aria-hidden="true"> / </span>}
                  <Kbd keys={k} />
                </span>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>

      <h3>{tax('groupReader')}</h3>
      <SettingRow label={tax('announce')} hint={tax('announceHint')}>
        <Select
          value={prefs.announce}
          onChange={(e) => void updatePrefs({ announce: e.target.value as Prefs['announce'] })}
          options={[
            { value: 'off', label: tax('announceOff') },
            { value: 'brief', label: tax('announceBrief') },
            { value: 'full', label: tax('announceFull') },
          ]}
        />
      </SettingRow>
      <div className="a11y-actions">
        <Button
          size="sm"
          variant="secondary"
          start={<Icon name="play" size={13} />}
          onClick={testAnnounce}
        >
          {tax('announceTest')}
        </Button>
      </div>

      <h3>{tax('groupVideo')}</h3>
      <Toggle
        label={tax('captions')}
        hint={tax('captionsHint')}
        checked={prefs.captionsDefault}
        onChange={(v) => void updatePrefs({ captionsDefault: v })}
      />

      <div className="a11y-actions a11y-reset">
        <Button
          size="sm"
          variant="secondary"
          start={<Icon name="refresh" size={13} />}
          onClick={() => void reset()}
        >
          {tax('reset')}
        </Button>
      </div>
      {/* What the last button did, for the eyes (the screen reader hears the announcement). */}
      {note && <p className="dim small a11y-note">{note}</p>}
    </div>
  );
}
