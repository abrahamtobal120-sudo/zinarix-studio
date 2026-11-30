import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

// themes.ts imports the Monaco bundle (workers, DOM); the data under test does not need it.
const defineTheme = vi.fn();
const setTheme = vi.fn();
vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: { defineTheme, setTheme } } }));

const { CUSTOM_THEMES, REQUIRED_VARS, applyThemeColors, monacoTheme } =
  await import('../src/renderer/themes.js');
const { THEME_IDS } = await import('../src/shared/api.js');
const { PROVIDER_COLORS } = await import('../src/renderer/components/ProviderLogo.js');

function luminance(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = 4.5;
const UI = 3;
const HC = 7;

describe('custom themes', () => {
  for (const [id, th] of Object.entries(CUSTOM_THEMES)) {
    const v = th.vars as Record<string, string>;

    it(`${id} sets every required variable`, () => {
      for (const k of REQUIRED_VARS) expect(v[k], k).toBeTruthy();
    });

    it(`${id} meets WCAG AA on its main pairs`, () => {
      const pairs: [string, string, number][] = [
        ['--fg', '--bg', TEXT],
        ['--fg', '--bg-2', TEXT],
        ['--fg-dim', '--bg', TEXT],
        // Secondary text also sits on panels, cards and hovered rows, not only on --bg.
        ['--fg-dim', '--bg-2', TEXT],
        ['--fg-dim', '--bg-3', TEXT],
        ['--fg-dim', '--hover', TEXT],
        ['--danger', '--bg', TEXT],
        ['--ok', '--bg', TEXT],
        ['--warn', '--bg', TEXT],
        ['--info', '--bg', TEXT],
        ['--brand', '--bg', TEXT],
        ['--status-fg', '--status', TEXT],
        ['--accent-fg', '--accent', TEXT],
        ['--accent-fg', '--accent-hover', TEXT],
        ['--focus', '--bg', UI],
      ];
      for (const [fg, bg, min] of pairs) {
        expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
      }
      // Primary buttons draw --on-color (white, unless the theme changes it) on the brand gradient.
      const on = v['--on-color'] ?? '#ffffff';
      for (const k of ['--brand-1', '--brand-2']) {
        expect(contrast(on, v[k]!), `${on} on ${k}`).toBeGreaterThanOrEqual(TEXT);
      }
    });
  }
});

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
}

/** sRGB (0..1) to OKLCH. A gray has no hue of its own (CSS calls it "missing"): NaN here. */
function toOklch(hex: string): Rgb {
  const [r, g, b] = hexToRgb(hex).map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  return [L, C, C < 1e-4 ? NaN : (Math.atan2(B, A) * 180) / Math.PI];
}

function fromOklch([L, C, H]: Rgb): string {
  const h = Number.isNaN(H) ? 0 : (H * Math.PI) / 180;
  const [A, B] = [C * Math.cos(h), C * Math.sin(h)];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    lin
      .map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
      .map((c) =>
        Math.round(Math.min(1, Math.max(0, c)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** color-mix(in oklch, a <share>, b), as the browser computes it (shorter hue arc). */
function mixOklch(a: string, b: string, share: number): string {
  const [x, y] = [toOklch(a), toOklch(b)];
  let [h1, h2] = [x[2], y[2]];
  if (Number.isNaN(h1)) h1 = h2;
  if (Number.isNaN(h2)) h2 = h1;
  if (h2 - h1 > 180) h1 += 360;
  else if (h2 - h1 < -180) h2 += 360;
  const at = (p: number, q: number) => p * share + q * (1 - share);
  return fromOklch([at(x[0], y[0]), at(x[1], y[1]), at(h1, h2)]);
}

const TOKENS_CSS = readFileSync(
  fileURLToPath(new URL('../src/renderer/ui/tokens.css', import.meta.url)),
  'utf8',
);

/** Share of --accent in `--accent-text: color-mix(in oklch, var(--accent) N%, var(--fg-strong))`. */
function accentTextShare(): number {
  const m =
    /--accent-text:\s*color-mix\(in oklch, var\(--accent\) (\d+)%, var\(--fg-strong\)\)/.exec(
      TOKENS_CSS,
    );
  expect(m, '--accent-text is no longer the mix this test knows how to compute').toBeTruthy();
  return Number(m![1]) / 100;
}

/** The hex colors of one base theme block of ui/tokens.css. */
function baseThemeVars(selector: string): Record<string, string> {
  const css = TOKENS_CSS;
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf('\n  }', start));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out[m[1]!] = m[2]!;
  return out;
}

/** The colors of a theme as the app resolves them: the base block plus the theme's overrides. */
function resolvedVars(id: string): Record<string, string> {
  const custom = (CUSTOM_THEMES as Record<string, { dark: boolean; vars: object }>)[id];
  const dark = custom ? custom.dark : id === 'dark';
  const v: Record<string, string> = {
    ...baseThemeVars(dark ? ":root[data-theme='dark']" : ":root[data-theme='light']"),
    ...(custom?.vars as Record<string, string> | undefined),
  };
  // Themes that do not set --accent-text take the mix declared in ui/tokens.css.
  v['--accent-text'] ??= mixOklch(v['--accent']!, v['--fg-strong']!, accentTextShare());
  return v;
}

describe('contrast in every theme (F1.3.3)', () => {
  const TEXT_VARS = [
    '--fg',
    '--fg-dim',
    '--status-fg',
    '--accent-text',
    '--danger',
    '--ok',
    '--warn',
    '--info',
  ];
  const SURFACES = ['--bg', '--bg-2', '--bg-3', '--bg-4', '--sel', '--hover'];

  it('covers the 10 themes', () => {
    expect(THEME_IDS).toHaveLength(10);
  });

  for (const id of THEME_IDS) {
    it(`${id}: text 4.5:1 on every surface, border and focus 3:1 on the background`, () => {
      const v = resolvedVars(id);
      const pairs: [string, string, number][] = [
        ...TEXT_VARS.flatMap((fg) =>
          SURFACES.map((bg): [string, string, number] => [fg, bg, TEXT]),
        ),
        ['--accent-fg', '--accent', TEXT],
        ['--accent-fg', '--accent-hover', TEXT],
        ['--border', '--bg', UI],
        ['--focus', '--bg', UI],
      ];
      const bad = pairs
        .map(([fg, bg, min]) => ({ fg, bg, min, got: contrast(v[fg]!, v[bg]!) }))
        .filter((x) => x.got < x.min)
        .map((x) => `${x.fg} ${v[x.fg]} on ${x.bg} ${v[x.bg]}: ${x.got.toFixed(2)} < ${x.min}`);
      expect(bad).toEqual([]);
    });
  }
});

// F6.3.3: in each color vision mode the state colors tell themselves apart by lightness too.
describe('color vision modes (F6.3.3)', () => {
  const CV_CSS = readFileSync(
    fileURLToPath(new URL('../src/renderer/styles/25-color-vision.css', import.meta.url)),
    'utf8',
  );
  const MODES = { protan: 'pd', deutan: 'pd', tritan: 't' } as const;

  it('protan and deutan take the blue / orange set, tritan the teal / magenta one', () => {
    const pd = /:root:is\(\[data-cv='protan'\], \[data-cv='deutan'\]\) \{([^}]*)\}/.exec(CV_CSS);
    const tr = /:root\[data-cv='tritan'\] \{([^}]*)\}/.exec(CV_CSS);
    for (const [m, set] of [
      [pd, 'pd'],
      [tr, 't'],
    ] as const) {
      expect(m, set).toBeTruthy();
      for (const k of ['ok', 'danger', 'warn'])
        expect(m![1]).toContain(`--${k}: var(--cv-${set}-${k}) !important;`);
      expect(m![1]).toMatch(/--diff-add: [^;]+!important;/);
      expect(m![1]).toMatch(/--diff-del: [^;]+!important;/);
    }
  });

  for (const [mode, set] of Object.entries(MODES))
    for (const id of THEME_IDS) {
      it(`${mode} in ${id}: --ok and --danger 0.15 apart in luminance, all 4.5:1 on --bg`, () => {
        const v = resolvedVars(id);
        const [ok, danger, warn] = ['ok', 'danger', 'warn'].map((k) => v[`--cv-${set}-${k}`]!);
        expect(Math.abs(luminance(ok!) - luminance(danger!))).toBeGreaterThanOrEqual(0.15);
        for (const c of [ok!, danger!, warn!])
          expect(contrast(c, v['--bg']!), `${c} on ${v['--bg']}`).toBeGreaterThanOrEqual(TEXT);
      });
    }
});

describe('high contrast themes', () => {
  for (const id of ['hc-dark', 'hc-light'] as const) {
    const v = CUSTOM_THEMES[id].vars as Record<string, string>;

    it(`${id} keeps text at 7:1 or more on every surface`, () => {
      const text = ['--fg', '--fg-dim', '--accent-text', '--danger', '--ok', '--warn', '--info'];
      for (const fg of text) {
        for (const bg of ['--bg', '--bg-2', '--bg-3', '--bg-4']) {
          expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(HC);
        }
      }
      expect(contrast(v['--accent-fg']!, v['--accent']!)).toBeGreaterThanOrEqual(HC);
      expect(contrast(v['--status-fg']!, v['--status']!)).toBeGreaterThanOrEqual(HC);
    });

    it(`${id} draws every border in the text color and has no shadows`, () => {
      expect(v['--border']).toBe(v['--fg']);
      expect(v['--shadow']).toBe('none');
      expect(v['--elev']).toBe('none');
      expect(v['--shadow-color']).toBe('transparent');
    });

    it(`${id} asks xterm to keep program colors at 7:1 (F6.3.5)`, () => {
      expect(v['--term-min-contrast']).toBe('7');
    });

    it(`${id} keeps the text of solid fills and provider initials at 7:1 (F6.3.5)`, () => {
      const on = v['--on-color'] ?? '#ffffff';
      expect(contrast(on, v['--danger-solid']!), 'danger-solid').toBeGreaterThanOrEqual(HC);
      expect(contrast(on, v['--success-solid']!), 'success-solid').toBeGreaterThanOrEqual(HC);
      // color-mix(in srgb, <provider color> --id-fill-keep, black) under white initials.
      const keep = parseFloat(v['--id-fill-keep']!) / 100;
      for (const c of PROVIDER_COLORS) {
        const dark =
          '#' +
          [1, 3, 5]
            .map((i) =>
              Math.round(parseInt(c.slice(i, i + 2), 16) * keep)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('');
        expect(contrast('#ffffff', dark), `${c} → ${dark}`).toBeGreaterThanOrEqual(HC);
      }
    });
  }

  it('keep every Monaco token at 7:1 or more over its high contrast base (F6.3.5)', () => {
    const src = readFileSync(
      fileURLToPath(
        new URL(
          '../node_modules/monaco-editor/esm/vs/editor/standalone/common/themes.js',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    for (const [base, id, bg] of [
      ['hc_black', 'hc-dark', '#000000'],
      ['hc_light', 'hc-light', '#ffffff'],
    ] as const) {
      const start = src.indexOf(`const ${base} =`);
      const block = src.slice(start, src.indexOf('};', start));
      const ours = new Map(
        (CUSTOM_THEMES[id].rules ?? []).map((r) => [r.token, r.foreground] as const),
      );
      let n = 0;
      for (const m of block.matchAll(/token: '([^']*)', foreground: '([0-9A-Fa-f]{6})'/g)) {
        const fg = ours.get(m[1]!) ?? m[2]!;
        expect(contrast(`#${fg}`, bg), `${id} ${m[1]} #${fg}`).toBeGreaterThanOrEqual(HC);
        n++;
      }
      expect(n).toBeGreaterThan(20);
    }
  });

  it('use the high contrast themes of Monaco as their base', () => {
    expect(monacoTheme('hc-dark')).toBe('zs-hc-dark');
    const base = (name: string) =>
      (defineTheme.mock.calls.find((c) => c[0] === name)?.[1] as { base: string }).base;
    expect(base('zs-hc-dark')).toBe('hc-black');
    expect(base('zs-hc-light')).toBe('hc-light');
    expect(base('zs-nord')).toBe('vs-dark');
    expect(base('zs-light')).toBe('vs');
  });
});

describe('applyThemeColors', () => {
  it('replaces the theme variables without wiping the rest of the style attribute', () => {
    const props = new Map<string, string>([['--font-scale', '1.2']]);
    const root = {
      dataset: {} as Record<string, string>,
      style: {
        setProperty: (k: string, val: string) => void props.set(k, val),
        removeProperty: (k: string) => void props.delete(k),
      },
    };
    vi.stubGlobal('document', { documentElement: root });
    vi.stubGlobal('window', { dispatchEvent: () => true });
    try {
      applyThemeColors('hc-dark');
      expect(root.dataset.theme).toBe('dark');
      expect(props.get('--bg')).toBe('#000000');
      // F6.3.5: the high contrast themes mark <html> so every control gets a line.
      expect(root.dataset.contrast).toBe('high');
      expect(props.get('--shadow')).toBe('none');
      expect(setTheme).toHaveBeenLastCalledWith('zs-hc-dark');

      // A base theme sets nothing: every variable of the previous theme goes away.
      applyThemeColors('light');
      expect(root.dataset.theme).toBe('light');
      expect([...props.keys()]).toEqual(['--font-scale']);
      expect(root.dataset.contrast).toBeUndefined();
      expect(props.get('--font-scale')).toBe('1.2');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
