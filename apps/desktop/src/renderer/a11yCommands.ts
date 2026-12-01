// Rediseño F6.5.1: palette commands of Accessibility. Any of them can get a shortcut in Settings.
import { contrastTheme, htmlAttrs, readSystem } from './a11yPrefs';
import { stepFontScale, toggledContrast, toggledMotion } from './a11ySettings';
import { tax } from './components/settings/a11yStrings';
import { goToSetting } from './components/settings/settingsNav';
import { getState, setTheme, toast, updatePrefs } from './store';
import { isDark } from './themes';

async function stepText(dir: 1 | -1): Promise<void> {
  const now = getState().prefs.fontScale;
  const next = stepFontScale(now, dir);
  if (next === now) return toast(tax(dir > 0 ? 'fontMax' : 'fontMin'));
  await updatePrefs({ fontScale: next });
  toast(tax('fontNow', { n: next }));
}

async function toggleContrast(): Promise<void> {
  const { prefs, settings } = getState();
  const theme = settings.theme;
  const shown = contrastTheme(theme, isDark(theme), prefs, readSystem());
  const plan = toggledContrast(theme, shown, isDark(theme));
  await updatePrefs({ followSystemContrast: plan.followSystemContrast });
  if (plan.theme !== theme) await setTheme(plan.theme);
  toast(tax(plan.on ? 'contrastOnNow' : 'contrastOffNow'));
}

async function toggleMotion(): Promise<void> {
  const prefs = getState().prefs;
  const reducing = htmlAttrs(prefs, readSystem()).attrs['data-motion'] === 'reduce';
  const next = toggledMotion(reducing);
  await updatePrefs({ reduceMotion: next });
  toast(tax(next === 'on' ? 'motionOnNow' : 'motionOffNow'));
}

export function a11yCommands(): { id: string; label: string; run: () => unknown }[] {
  return [
    { id: 'app.accessibility', label: tax('cmdOpen'), run: () => goToSetting('accessibility') },
    { id: 'a11y.textBigger', label: tax('cmdFontUp'), run: () => stepText(1) },
    { id: 'a11y.textSmaller', label: tax('cmdFontDown'), run: () => stepText(-1) },
    { id: 'a11y.toggleContrast', label: tax('cmdContrast'), run: toggleContrast },
    { id: 'a11y.toggleMotion', label: tax('cmdMotion'), run: toggleMotion },
  ];
}
