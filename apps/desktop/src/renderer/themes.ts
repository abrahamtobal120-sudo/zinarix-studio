import type { ThemeId } from '../shared/api';
import type { Key } from './i18n';
import { monaco } from './monaco';

/**
 * Color themes. Each one is a base (the dark or light block at the top of ui/tokens.css) plus CSS
 * variable overrides for the app chrome and a Monaco theme for the editor.
 */

/**
 * Variables every custom theme must set. A custom theme that inherits one of these from the
 * base stylesheet ends up with mixed colors (the base violet, a red that fails contrast on the
 * theme background, an unreadable status bar...), so the compiler requires all of them.
 */
export const REQUIRED_VARS = [
  '--bg',
  '--bg-2',
  '--bg-3',
  '--bg-4',
  '--activity',
  '--border',
  '--fg',
  '--fg-dim',
  '--fg-strong',
  '--accent',
  '--accent-hover',
  '--accent-fg',
  '--focus',
  '--sel',
  '--hover',
  '--status',
  '--status-fg',
  '--danger',
  '--ok',
  '--warn',
  '--info',
  '--code-bg',
  '--brand',
  '--brand-1',
  '--brand-2',
  '--brand-grad',
] as const;
export type RequiredVar = (typeof REQUIRED_VARS)[number];
export type ThemeVars = Record<RequiredVar, string>;

export interface ThemeDef {
  label: string;
  /** Translated name (i18n key); themes without one show `label` in every language. */
  labelKey?: Key;
  dark: boolean;
  /** Monaco theme the editor colors sit on. Default: vs-dark or vs, by `dark`. */
  monacoBase?: monaco.editor.BuiltinTheme;
  /** Overrides of the CSS variables declared in ui/tokens.css (:root). Empty for the base themes. */
  vars: Readonly<Record<string, string>>;
  /** Editor colors (Monaco), on top of vs / vs-dark. */
  editor: Record<string, string>;
  rules?: monaco.editor.ITokenThemeRule[];
}

/** A custom theme: same shape, but every required variable must be present. */
export interface CustomThemeDef extends ThemeDef {
  vars: ThemeVars & Readonly<Record<string, string>>;
}

export type CustomThemeId = Exclude<ThemeId, 'dark' | 'light'>;

const grad = (a: string, b: string): string => `linear-gradient(135deg, ${a}, ${b})`;

/**
 * Custom themes. Contrast rules (checked in test/themes.test.ts):
 * text colors (--fg, --fg-dim, --status-fg, --accent-text, --danger, --ok, --warn, --info)
 * >= 4.5:1 on every surface (--bg … --bg-4, --sel, --hover), --brand >= 4.5:1 on --bg,
 * --status-fg on --status and --accent-fg on --accent >= 4.5:1, --on-color (white unless the
 * theme says otherwise) on --brand-1/--brand-2 >= 4.5:1, --border and --focus >= 3:1 on --bg.
 * The two high contrast themes (hc-dark, hc-light) go further: text >= 7:1 on every surface,
 * --border equal to --fg and no shadows.
 */
export const CUSTOM_THEMES: Record<CustomThemeId, CustomThemeDef> = {
  midnight: {
    label: 'Medianoche',
    dark: true,
    vars: {
      '--bg': '#0d1117',
      '--bg-2': '#161b22',
      '--bg-3': '#1c2230',
      '--bg-4': '#262f3f',
      '--activity': '#0b0f16',
      '--border': '#57626e',
      '--fg': '#c9d1d9',
      '--fg-dim': '#9ca3ac',
      '--fg-strong': '#f0f6fc',
      '--accent': '#238636',
      '--accent-hover': '#1f7a31',
      '--accent-fg': '#ffffff',
      '--focus': '#58a6ff',
      '--sel': '#1f3a5f',
      '--hover': '#1b2230',
      '--status': '#1f6feb',
      '--status-fg': '#ffffff',
      '--danger': '#fa7e78',
      '--ok': '#3fb950',
      '--warn': '#d29922',
      '--info': '#58a6ff',
      '--code-bg': '#010409',
      '--brand': '#58a6ff',
      '--brand-1': '#1f6feb',
      '--brand-2': '#1a7f37',
      '--brand-grad': grad('#1f6feb', '#1a7f37'),
    },
    editor: {
      'editor.background': '#0d1117',
      'editor.lineHighlightBackground': '#161b22',
      'editorGutter.background': '#0d1117',
      'minimap.background': '#0d1117',
    },
  },
  dracula: {
    label: 'Drácula',
    dark: true,
    vars: {
      '--bg': '#282a36',
      '--bg-2': '#21222c',
      '--bg-3': '#2f3241',
      '--bg-4': '#44475a',
      '--activity': '#191a21',
      '--border': '#6d7295',
      '--fg': '#f8f8f2',
      '--fg-dim': '#b1b5cc',
      '--fg-strong': '#ffffff',
      '--accent': '#bd93f9',
      '--accent-hover': '#caa9fa',
      '--accent-fg': '#1e1f29',
      '--focus': '#bd93f9',
      '--sel': '#44475a',
      '--hover': '#343746',
      '--status': '#6272a4',
      '--status-fg': '#ffffff',
      '--danger': '#ff9b9b',
      '--ok': '#50fa7b',
      '--warn': '#f1fa8c',
      '--info': '#8be9fd',
      '--code-bg': '#1e1f29',
      '--brand': '#bd93f9',
      '--brand-1': '#8a4fd6',
      '--brand-2': '#b03d82',
      '--brand-grad': grad('#8a4fd6', '#b03d82'),
    },
    editor: {
      'editor.background': '#282a36',
      'editor.foreground': '#f8f8f2',
      'editor.lineHighlightBackground': '#44475a75',
      'editor.selectionBackground': '#44475a',
      'editorCursor.foreground': '#f8f8f0',
    },
    rules: [
      { token: 'comment', foreground: '6272a4', fontStyle: 'italic' },
      { token: 'string', foreground: 'f1fa8c' },
      { token: 'keyword', foreground: 'ff79c6' },
      { token: 'number', foreground: 'bd93f9' },
      { token: 'type', foreground: '8be9fd', fontStyle: 'italic' },
      { token: 'identifier.function', foreground: '50fa7b' },
    ],
  },
  monokai: {
    label: 'Monokai',
    dark: true,
    vars: {
      '--bg': '#272822',
      '--bg-2': '#1e1f1c',
      '--bg-3': '#2f302a',
      '--bg-4': '#3e3d32',
      '--activity': '#171814',
      '--border': '#73715d',
      '--fg': '#f8f8f2',
      '--fg-dim': '#bab6a2',
      '--fg-strong': '#ffffff',
      '--accent': '#a6e22e',
      '--accent-hover': '#b6f23e',
      '--accent-fg': '#1e1f1c',
      '--focus': '#e6db74',
      '--sel': '#49483e',
      '--hover': '#33342c',
      '--status': '#75715e',
      '--status-fg': '#f8f8f2',
      '--danger': '#ff96ba',
      '--ok': '#a6e22e',
      '--warn': '#e6db74',
      '--info': '#66d9ef',
      '--code-bg': '#1e1f1c',
      '--brand': '#ae81ff',
      '--brand-1': '#8c5ad9',
      '--brand-2': '#3f7a8a',
      '--brand-grad': grad('#8c5ad9', '#3f7a8a'),
    },
    editor: {
      'editor.background': '#272822',
      'editor.foreground': '#f8f8f2',
      'editor.lineHighlightBackground': '#3e3d32',
      'editor.selectionBackground': '#49483e',
    },
    rules: [
      { token: 'comment', foreground: '75715e' },
      { token: 'string', foreground: 'e6db74' },
      { token: 'keyword', foreground: 'f92672' },
      { token: 'number', foreground: 'ae81ff' },
      { token: 'type', foreground: '66d9ef', fontStyle: 'italic' },
    ],
  },
  nord: {
    label: 'Nord',
    dark: true,
    vars: {
      '--bg': '#2e3440',
      '--bg-2': '#272c36',
      '--bg-3': '#343b48',
      '--bg-4': '#3b4252',
      '--activity': '#242933',
      '--border': '#707d98',
      '--fg': '#d8dee9',
      // Light enough for 4.5:1 on every surface, --sel included (#a0aabc was 3.69:1 there).
      '--fg-dim': '#b4bcca',
      '--fg-strong': '#eceff4',
      '--accent': '#4b6c94',
      '--accent-hover': '#56789f',
      '--accent-fg': '#ffffff',
      '--focus': '#88c0d0',
      '--sel': '#434c5e',
      '--hover': '#353c4a',
      '--status': '#4c566a',
      '--status-fg': '#ffffff',
      '--danger': '#efaaaf',
      '--ok': '#abc496',
      '--warn': '#ebcb8b',
      '--info': '#8fc4d3',
      '--code-bg': '#242933',
      '--brand': '#88c0d0',
      '--brand-1': '#4b6c94',
      '--brand-2': '#3f7a8a',
      '--brand-grad': grad('#4b6c94', '#3f7a8a'),
      // The shared mix of --accent and --fg-strong stays under 4.5:1 on --sel here.
      '--accent-text': '#b2c0d2',
    },
    editor: {
      'editor.background': '#2e3440',
      'editor.foreground': '#d8dee9',
      'editor.lineHighlightBackground': '#3b4252',
      'editor.selectionBackground': '#434c5e',
    },
    rules: [
      { token: 'comment', foreground: '616e88', fontStyle: 'italic' },
      { token: 'string', foreground: 'a3be8c' },
      { token: 'keyword', foreground: '81a1c1' },
      { token: 'number', foreground: 'b48ead' },
      { token: 'type', foreground: '8fbcbb' },
    ],
  },
  'solarized-light': {
    label: 'Solarized claro',
    dark: false,
    vars: {
      '--bg': '#fdf6e3',
      '--bg-2': '#eee8d5',
      '--bg-3': '#e8e1cc',
      '--bg-4': '#ddd6c1',
      '--activity': '#e8e1cc',
      '--border': '#9f8d62',
      // Dark enough for 4.5:1 on every surface, hover fills and selected rows included
      // (#475b62 / #4f6067 gave 4.05–4.49:1 there in the F8 audit; #54666d was 4.13:1 on --bg-4).
      '--fg': '#3b4d53',
      '--fg-dim': '#43555c',
      '--fg-strong': '#073642',
      '--accent': '#1f6fa8',
      '--accent-hover': '#1a5f91',
      '--accent-fg': '#ffffff',
      '--focus': '#1e6fa8',
      '--sel': '#eee8d5',
      '--hover': '#efe8d3',
      '--status': '#b58900',
      '--status-fg': '#002b36',
      '--danger': '#b4221e',
      '--ok': '#4e6400',
      '--warn': '#795800',
      '--info': '#1a5f91',
      '--code-bg': '#f5efdc',
      '--brand': '#5a5fb5',
      '--brand-1': '#5a5fb5',
      '--brand-2': '#1f6fa8',
      '--brand-grad': grad('#5a5fb5', '#1f6fa8'),
    },
    editor: {
      'editor.background': '#fdf6e3',
      'editor.foreground': '#586e75',
      'editor.lineHighlightBackground': '#eee8d5',
      'editor.selectionBackground': '#e3dcc6',
    },
    rules: [
      { token: 'comment', foreground: '93a1a1', fontStyle: 'italic' },
      { token: 'string', foreground: '2aa198' },
      { token: 'keyword', foreground: '859900' },
      { token: 'number', foreground: 'd33682' },
      { token: 'type', foreground: 'b58900' },
    ],
  },
  'github-light': {
    label: 'GitHub claro',
    dark: false,
    vars: {
      '--bg': '#ffffff',
      '--bg-2': '#f6f8fa',
      '--bg-3': '#eff2f5',
      '--bg-4': '#e6eaef',
      '--activity': '#f6f8fa',
      '--border': '#8497a9',
      '--fg': '#24292f',
      '--fg-dim': '#57606a',
      '--fg-strong': '#1f2328',
      '--accent': '#1f883d',
      '--accent-hover': '#1a7f37',
      '--accent-fg': '#ffffff',
      '--focus': '#0969da',
      '--sel': '#ddf4ff',
      '--hover': '#eaeef2',
      // Light bar with dark text: --status-fg is also text on the panels, where white vanished.
      '--status': '#e8eaed',
      '--status-fg': '#24292f',
      '--danger': '#cc212d',
      '--ok': '#197934',
      '--warn': '#8f5f00',
      '--info': '#0965d3',
      '--code-bg': '#f6f8fa',
      '--brand': '#8250df',
      '--brand-1': '#8250df',
      '--brand-2': '#0969da',
      '--brand-grad': grad('#8250df', '#0969da'),
    },
    editor: { 'editor.lineHighlightBackground': '#f6f8fa' },
    rules: [
      { token: 'comment', foreground: '6e7781' },
      { token: 'string', foreground: '0a3069' },
      { token: 'keyword', foreground: 'cf222e' },
      { token: 'number', foreground: '0550ae' },
      { token: 'type', foreground: '953800' },
    ],
  },
  'hc-dark': {
    label: 'Alto contraste oscuro',
    labelKey: 'themeHcDark',
    dark: true,
    monacoBase: 'hc-black',
    vars: {
      '--bg': '#000000',
      '--bg-2': '#000000',
      '--bg-3': '#0d0d0d',
      '--bg-4': '#1a1a1a',
      '--activity': '#000000',
      '--border': '#ffffff',
      '--fg': '#ffffff',
      '--fg-dim': '#e0e0e0',
      '--fg-strong': '#ffffff',
      '--accent': '#ffd400',
      '--accent-hover': '#ffe14d',
      '--accent-fg': '#000000',
      '--focus': '#00e5ff',
      '--sel': '#002b33',
      '--hover': '#1f1f1f',
      '--status': '#000000',
      '--status-fg': '#ffffff',
      '--danger': '#ffa3a3',
      '--ok': '#6dff9c',
      '--warn': '#ffb86b',
      '--info': '#7cd4ff',
      '--code-bg': '#000000',
      '--brand': '#ffd400',
      // Fills are light in this theme (yellow, pale red and green), so the text on them is black.
      '--on-color': '#000000',
      // The solid fills of destructive buttons and "local" badges follow: light, with black text.
      '--danger-solid': '#ffa3a3',
      '--success-solid': '#6dff9c',
      '--brand-1': '#ffd400',
      '--brand-2': '#ffd400',
      '--brand-grad': grad('#ffd400', '#ffd400'),
      // The accent is already a text color here (14.6:1 on black); no mix with --fg-strong.
      '--accent-text': '#ffd400',
      '--ring': '0 0 0 2px var(--focus)',
      // xterm lifts any program color under 7:1 (WCAG 1.4.6).
      '--term-min-contrast': '7',
      // Provider colors behind white initials go 30 % darker: 8.4:1 or more (WCAG 1.4.6).
      '--id-fill-keep': '70%',
      // No shadows: the borders separate the surfaces.
      '--shadow-color': 'transparent',
      '--shadow': 'none',
      '--elev': 'none',
    },
    // Monaco's own hc-black leaves these tokens under 7:1 (its comments: 5.3:1);
    // the same hues, darker or lighter, reach it (F6.3.5).
    rules: [
      { token: 'invalid', foreground: 'ffa3a3' },
      { token: 'comment', foreground: '7ca668' },
      { token: 'tag.id.pug', foreground: '8fb3e8' },
      { token: 'tag.class.pug', foreground: '8fb3e8' },
      { token: 'string.sql', foreground: 'ff8c8c' },
      { token: 'operator.sql', foreground: 'a8b8c8' },
      { token: 'operator.swift', foreground: 'b0b0b0' },
      { token: 'predefined.sql', foreground: 'ff8cff' },
    ],
    editor: {
      'editor.background': '#000000',
      'editor.foreground': '#ffffff',
      'editorGutter.background': '#000000',
      'minimap.background': '#000000',
    },
  },
  'hc-light': {
    label: 'Alto contraste claro',
    labelKey: 'themeHcLight',
    dark: false,
    monacoBase: 'hc-light',
    vars: {
      '--bg': '#ffffff',
      '--bg-2': '#ffffff',
      '--bg-3': '#f5f5f5',
      '--bg-4': '#ebebeb',
      '--activity': '#ffffff',
      '--border': '#000000',
      '--fg': '#000000',
      '--fg-dim': '#262626',
      '--fg-strong': '#000000',
      '--accent': '#0000c8',
      '--accent-hover': '#00009e',
      '--accent-fg': '#ffffff',
      '--focus': '#b5007f',
      '--sel': '#d6e4ff',
      '--hover': '#e8e8e8',
      '--status': '#ffffff',
      '--status-fg': '#000000',
      '--danger': '#8f0000',
      '--ok': '#004d14',
      '--warn': '#5c3600',
      '--info': '#003a80',
      '--code-bg': '#ffffff',
      '--brand': '#0000c8',
      '--brand-1': '#0000c8',
      '--brand-2': '#0000c8',
      '--brand-grad': grad('#0000c8', '#0000c8'),
      '--accent-text': '#0000c8',
      // Solid fills with white text: the theme's own dark red and green (10:1 and more).
      '--danger-solid': '#8f0000',
      '--success-solid': '#004d14',
      '--ring': '0 0 0 2px var(--focus)',
      '--term-min-contrast': '7',
      '--id-fill-keep': '70%',
      '--shadow-color': 'transparent',
      '--shadow': 'none',
      '--elev': 'none',
    },
    // Monaco's own hc-light leaves these tokens under 7:1 (its comments: 5.1:1);
    // the same hues, darker or lighter, reach it (F6.3.5).
    rules: [
      { token: 'invalid', foreground: '8f0000' },
      { token: 'variable.predefined', foreground: '2b3f7a' },
      { token: 'constant', foreground: '990000' },
      { token: 'comment', foreground: '005a00' },
      { token: 'number', foreground: '05603e' },
      { token: 'annotation', foreground: '4d4d4d' },
      { token: 'type', foreground: '005555' },
      { token: 'tag.id.pug', foreground: '2b4a80' },
      { token: 'tag.class.pug', foreground: '2b4a80' },
      { token: 'metatag', foreground: 'a00000' },
      { token: 'metatag.content.html', foreground: '8f0000' },
      { token: 'metatag.html', foreground: '4d4d4d' },
      { token: 'metatag.xml', foreground: '4d4d4d' },
      { token: 'string.sql', foreground: '8f0000' },
      { token: 'keyword.flow', foreground: '7a0099' },
      { token: 'operator.sql', foreground: '4a5560' },
      { token: 'operator.swift', foreground: '4d4d4d' },
      { token: 'predefined.sql', foreground: '800080' },
    ],
    editor: {
      'editor.background': '#ffffff',
      'editor.foreground': '#000000',
    },
  },
};

export const THEMES: Record<ThemeId, ThemeDef> = {
  // The editor sits on the same canvas as the start screen, terminal and chat thread.
  dark: {
    label: 'Oscuro',
    dark: true,
    vars: {},
    editor: {
      'editor.background': '#09090b',
      'editorGutter.background': '#09090b',
      'minimap.background': '#09090b',
      'editor.lineHighlightBackground': '#131317',
      'editor.lineHighlightBorder': '#00000000',
      // Monaco's default word highlight is too bright on this canvas: keyword colors drop under 4.5:1.
      'editor.wordHighlightBackground': '#5757574d',
      'editor.wordHighlightStrongBackground': '#5757574d',
      'editorLineNumber.foreground': '#7a7a84',
      'editorLineNumber.activeForeground': '#a1a1aa',
      'editorIndentGuide.background1': '#1f1f26',
      'editorWidget.background': '#18181f',
      'editorWidget.border': '#2a2a33',
      'editorSuggestWidget.background': '#18181f',
      'editorSuggestWidget.border': '#2a2a33',
      'editorHoverWidget.background': '#18181f',
      'editorHoverWidget.border': '#2a2a33',
      'scrollbarSlider.background': '#ffffff1a',
      'scrollbarSlider.hoverBackground': '#ffffff38',
      'scrollbarSlider.activeBackground': '#ffffff4d',
    },
  },
  light: { label: 'Claro', dark: false, vars: {}, editor: {} },
  ...CUSTOM_THEMES,
};

/**
 * B6: a theme from an installed extension, shown instead of the built-in one while it is set.
 * The built-in id stays in the settings; picking a built-in theme clears this.
 */
export interface ExtThemeOverride {
  id: string;
  dark: boolean;
  vars: Readonly<Record<string, string>>;
  editor: Record<string, string>;
  rules: monaco.editor.ITokenThemeRule[];
}
const EXT_MONACO = 'zs-ext';
/** The chosen extension theme, already converted, so the app starts with it (no flash). */
export const EXT_THEME_KEY = 'zs.extTheme';

function defineExt(th: ExtThemeOverride): void {
  monaco.editor.defineTheme(EXT_MONACO, {
    base: th.dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: th.rules,
    colors: th.editor,
  });
}

function savedExtTheme(): ExtThemeOverride | null {
  try {
    const raw = localStorage.getItem(EXT_THEME_KEY);
    if (!raw) return null;
    const th = JSON.parse(raw) as ExtThemeOverride;
    if (typeof th.id !== 'string' || typeof th.vars !== 'object' || !Array.isArray(th.rules))
      return null;
    defineExt(th);
    return th;
  } catch {
    // unreadable or a color Monaco refuses: the built-in theme is used
    return null;
  }
}
let extTheme: ExtThemeOverride | null = savedExtTheme();

export function extThemeOverride(): ExtThemeOverride | null {
  return extTheme;
}

/** Sets (or clears, with null) the extension theme. Call applyThemeColors afterwards. */
export function setExtThemeOverride(th: ExtThemeOverride | null): void {
  if (th) defineExt(th);
  extTheme = th;
  try {
    if (th) localStorage.setItem(EXT_THEME_KEY, JSON.stringify(th));
    else localStorage.removeItem(EXT_THEME_KEY);
  } catch {
    // storage full or blocked: the theme still applies until the app closes
  }
}

/** Another window changed the extension theme: take the saved one. */
export function reloadExtThemeOverride(): void {
  extTheme = savedExtTheme();
}

export function isDark(id: ThemeId): boolean {
  if (extTheme) return extTheme.dark;
  return (THEMES[id] ?? THEMES.dark).dark;
}

let defined = false;
function defineMonacoThemes(): void {
  if (defined) return;
  defined = true;
  for (const [id, th] of Object.entries(THEMES)) {
    const base = th.monacoBase ?? (th.dark ? 'vs-dark' : 'vs');
    monaco.editor.defineTheme(`zs-${id}`, {
      base,
      inherit: true,
      // vs-dark paints predefined variables ($Player in GDScript, `self`…) #4864aa: 2.9:1 on
      // the dark editors (axe color-contrast, F8.1.2). A lighter blue of the same hue: 7:1.
      rules: [
        ...(base === 'vs-dark' ? [{ token: 'variable.predefined', foreground: '7aa8f0' }] : []),
        ...(th.rules ?? []),
      ],
      colors: th.editor,
    });
  }
}

/** Monaco theme name for an app theme (also used by the diff views). */
export function monacoTheme(id: ThemeId): string {
  defineMonacoThemes();
  if (extTheme) return EXT_MONACO;
  return `zs-${THEMES[id] ? id : 'dark'}`;
}

/** The variables the last applyThemeColors() wrote on <html>, to take back on the next one. */
let appliedVars: string[] = [];

/** Applies the app colors (CSS variables) and the editor theme. */
export function applyThemeColors(id: ThemeId): void {
  const th = extTheme ?? THEMES[id] ?? THEMES.dark;
  const root = document.documentElement;
  root.dataset.theme = th.dark ? 'dark' : 'light';
  // The high contrast themes draw a line around every control (24-contrast.css, F6.3.5).
  if (!extTheme && (id === 'hc-dark' || id === 'hc-light')) root.dataset.contrast = 'high';
  else delete root.dataset.contrast;
  // Only the previous theme's variables: the style attribute also carries other settings
  // (--font-scale), which a theme change must not wipe.
  for (const k of appliedVars) root.style.removeProperty(k);
  appliedVars = Object.keys(th.vars);
  for (const [k, v] of Object.entries(th.vars)) root.style.setProperty(k, v);
  monaco.editor.setTheme(monacoTheme(id));
  // Canvas views (the 3D viewport) can't read CSS variables live: tell them to repaint.
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Fired on window after the app colors change. */
export const THEME_EVENT = 'zs-theme-change';
