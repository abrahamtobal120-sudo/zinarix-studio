// Walks the main screens of the app and reports UI defects it can measure:
// console errors, clipped text without an ellipsis, untranslated keys, "undefined"/"NaN"
// on screen, buttons without a name, broken images, popups outside the window and
// text below WCAG contrast, text under 10.5 px ("tiny") and pointer targets under 24 px without
// 24 px of room around them ("small", WCAG 2.5.8). Saves one screenshot per screen.
// node scripts/ui-audit.mjs <out-dir> [theme...] [--font-scale <n>] [--size <w>x<h>] [--text-spacing]
//                          [--large-targets] [--min-contrast <n>] [--forced-colors]
//   theme: any theme id (dark light hc-dark hc-light…)
//   --font-scale 200   Accessibility text size (prefs.fontScale, 80 … 200) set before the walk
//   --size 1280x800    size of the page (window content); the window minimum is lowered for it,
//                      as on a screen that size (the minimum never passes 90 % of the screen)
//   --text-spacing     forces WCAG 1.4.12 spacing: line-height 1.5, letter-spacing 0.12em,
//                      word-spacing 0.16em, paragraph spacing 2em
//   --large-targets    turns on the "large targets" preference; then every target must be 32 px
//                      (no spacing exception: WCAG 2.5.5, AAA)
//   --min-contrast 7   contrast normal text must reach (default 4.5, WCAG 1.4.3); large text
//                      needs 4.5 at 7 (WCAG 1.4.6, AAA) and 3 otherwise. Exits with code 1
//                      when a screen has "contrast".
//   --forced-colors    emulates a Windows contrast theme (forced-colors: active) and counts the
//                      controls left with nothing to see (no text, icon, border or outline):
//                      "invisible". Exits with code 1 when a screen has one.
//   --axe              also runs axe-core (wcag2a, wcag2aa, wcag21aa, wcag22aa) on every screen and
//                      writes <out-dir>/axe.json; exits with code 1 on a "serious" or "critical"
//                      violation (F8.1.2, see a11y-axe.mjs)
//   --freeze           repeatable screenshots (F8.1.1, see visual-regression.mjs): no motion, no
//                      text cursor, a fixed clock and fixed project / profile paths
// With --font-scale, --size or --text-spacing, exits with code 1 when a screen has "clipped",
// "outside" or "overlap". Always exits with code 1 when a screen has "small", or "unframed": in
// the themes hc-dark and hc-light, a control (not a row of a list or menu) without a line.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const scaleArg = flag('--font-scale');
const fontScale = scaleArg === undefined ? undefined : Number(scaleArg);
const sizeArg = flag('--size');
const spacingAt = argv.indexOf('--text-spacing');
const textSpacing = spacingAt >= 0;
if (textSpacing) argv.splice(spacingAt, 1);
const largeAt = argv.indexOf('--large-targets');
const largeTargets = largeAt >= 0;
if (largeTargets) argv.splice(largeAt, 1);
const targetMin = largeTargets ? 32 : 24;
const contrastArg = flag('--min-contrast');
const minContrast = contrastArg === undefined ? 4.5 : Number(contrastArg);
if (!(minContrast >= 3 && minContrast <= 21))
  throw new Error('--min-contrast must be a number from 3 to 21');
const minContrastBig = minContrast >= 7 ? 4.5 : 3;
const axeAt = argv.indexOf('--axe');
const axeOn = axeAt >= 0;
if (axeOn) argv.splice(axeAt, 1);
const freezeAt = argv.indexOf('--freeze');
const freeze = freezeAt >= 0;
if (freeze) argv.splice(freezeAt, 1);
const forcedAt = argv.indexOf('--forced-colors');
const forcedColors = forcedAt >= 0;
if (forcedColors) argv.splice(forcedAt, 1);
const size = sizeArg?.match(/^(\d+)x(\d+)$/)
  ? { width: Number(sizeArg.split('x')[0]), height: Number(sizeArg.split('x')[1]) }
  : undefined;
if (sizeArg && !size) throw new Error(`--size must look like 1280x800, not ${sizeArg}`);
if (fontScale !== undefined && !(fontScale >= 80 && fontScale <= 200))
  throw new Error('--font-scale must be a number from 80 to 200');
const strict = fontScale !== undefined || size !== undefined || textSpacing;
const out = resolve(argv[0] ?? join(tmpdir(), 'zs-audit'));
const themes = argv.slice(1).length ? argv.slice(1) : ['dark', 'light'];
mkdirSync(out, { recursive: true });

// A small project so every screen has something to show.
// --freeze: the same paths every run (they show in the title bar and the panels).
const fixedDir = (name) => {
  const d = join(tmpdir(), 'zs-vr', name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  return d;
};
const proj = freeze ? fixedDir('demo') : mkdtempSync(join(tmpdir(), 'zs-audit-proj-'));
const files = {
  'package.json': JSON.stringify(
    { name: 'demo', scripts: { test: 'vitest run', dev: 'vite' } },
    null,
    2,
  ),
  'README.md': '# Demo\n\nUn proyecto de prueba con **Markdown**.\n\n- uno\n- dos\n',
  'src/index.ts': 'export function sum(a: number, b: number): number {\n  return a + b;\n}\n',
  'src/app.tsx': 'export const App = () => <div>Hola</div>;\n',
  'src/util.test.ts':
    "import { sum } from './index';\ntest('sum', () => expect(sum(1, 2)).toBe(3));\n",
  // Files for the newer viewers: Godot scene, OpenSCAD, mesh and G-code.
  'project.godot': '[application]\nconfig/name="Demo"\nrun/main_scene="res://main.tscn"\n',
  'main.tscn':
    '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n' +
    '[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n\n' +
    '[node name="Player" type="CharacterBody2D" parent="."]\nposition = Vector2(120, 80)\n\n' +
    '[node name="Sky" type="ColorRect" parent="."]\ncolor = Color(0.2, 0.4, 0.9, 1)\n',
  'main.gd': 'extends Node2D\n\nfunc _ready() -> void:\n\tprint($Player.position)\n',
  // The vector editor (.svg) and the notebook (.ipynb).
  'logo.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">' +
    '<rect id="fondo" x="0" y="0" width="200" height="120" fill="#1e3a8a"/>' +
    '<circle id="sol" cx="60" cy="60" r="30" fill="#f59e0b"/>' +
    '<text id="nombre" x="100" y="70" fill="#ffffff" font-size="24">Demo</text></svg>\n',
  'demo.ipynb': JSON.stringify(
    {
      cells: [
        { cell_type: 'markdown', metadata: {}, source: ['# Cuaderno\n', 'Texto de prueba.'] },
        {
          cell_type: 'code',
          metadata: {},
          execution_count: 1,
          source: ['print(1 + 2)'],
          outputs: [{ output_type: 'stream', name: 'stdout', text: ['3\n'] }],
        },
      ],
      metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1,
  ),
  'caja.scad':
    'ancho = 40; // [10:1:120]\nalto = 20; // [5:1:60]\nhueca = true;\n\n' +
    'difference() {\n  cube([ancho, ancho, alto]);\n  if (hueca) translate([2, 2, 2]) cube([ancho - 4, ancho - 4, alto]);\n}\n',
  'pieza.stl': (() => {
    const v = [
      [0, 0, 0],
      [20, 0, 0],
      [20, 20, 0],
      [0, 20, 0],
      [0, 0, 20],
      [20, 0, 20],
      [20, 20, 20],
      [0, 20, 20],
    ];
    const f = [
      [0, 2, 1],
      [0, 3, 2],
      [4, 5, 6],
      [4, 6, 7],
      [0, 1, 5],
      [0, 5, 4],
      [1, 2, 6],
      [1, 6, 5],
      [2, 3, 7],
      [2, 7, 6],
      [3, 0, 4],
      [3, 4, 7],
    ];
    const t = f.map(
      (x) =>
        ' facet normal 0 0 0\n  outer loop\n' +
        x.map((i) => `   vertex ${v[i].join(' ')}\n`).join('') +
        '  endloop\n endfacet\n',
    );
    return `solid cubo\n${t.join('')}endsolid cubo\n`;
  })(),
  'pieza.gcode': (() => {
    const l = [';FLAVOR:Marlin', 'M104 S210', 'M140 S60', 'G28', 'G92 E0'];
    let e = 0;
    for (let z = 1; z <= 20; z++) {
      l.push(
        `;LAYER_CHANGE`,
        `;Z:${(z * 0.2).toFixed(1)}`,
        `G1 Z${(z * 0.2).toFixed(1)} F600`,
        ';TYPE:Perimeter',
      );
      for (const [x, y] of [
        [100, 100],
        [120, 100],
        [120, 120],
        [100, 120],
        [100, 100],
      ])
        l.push(`G1 X${x} Y${y} E${(e += 0.8).toFixed(3)} F1800`);
    }
    return l.join('\n') + '\n';
  })(),
};
for (const [p, c] of Object.entries(files)) {
  mkdirSync(join(proj, p, '..'), { recursive: true });
  writeFileSync(join(proj, p), c);
}
// A small real PNG (a gradient with a circle) for the image viewer/editor.
{
  const w = 160;
  const h = 120;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const inC = (x - 80) ** 2 + (y - 60) ** 2 < 900;
      raw[o] = inC ? 230 : 40 + x;
      raw[o + 1] = inC ? 120 : 60 + y;
      raw[o + 2] = inC ? 40 : 160;
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  writeFileSync(
    join(proj, 'foto.png'),
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
const gitDate = freeze
  ? { GIT_AUTHOR_DATE: '2026-11-24T09:00:00', GIT_COMMITTER_DATE: '2026-11-24T09:00:00' }
  : {};
const git = (...a) =>
  execFileSync('git', a, { cwd: proj, stdio: 'ignore', env: { ...process.env, ...gitDate } });
git('init', '-q');
git('-c', 'user.email=a@b.c', '-c', 'user.name=audit', 'add', '.');
git('-c', 'user.email=a@b.c', '-c', 'user.name=audit', 'commit', '-qm', 'init');
writeFileSync(join(proj, 'src/index.ts'), files['src/index.ts'] + '\nexport const two = 2;\n');

const home = freeze ? fixedDir('home') : mkdtempSync(join(tmpdir(), 'zs-audit-home-'));
const app = await electron.launch({
  executablePath: 'node_modules/electron/dist/electron',
  args: ['.', proj, `--user-data-dir=${join(home, 'ud')}`],
  env: { ...process.env, OMNI_HOME: home, OMNI_NO_KEYCHAIN: '1' },
});
// Taken now: after close() (or a crash) app.process() is gone, and the tree still has to go.
const appPid = app.process().pid;
const win = await app.firstWindow();
await win.setViewportSize?.({ width: 1440, height: 900 }).catch(() => {});
/** The frozen clock of --freeze (the dates on screen: history, usage, "hace 2 min"). */
const FROZEN = new Date('2026-11-25T10:00:00');
if (freeze) await win.clock.setFixedTime(FROZEN);
// A Windows contrast theme, emulated for the page (it stays across reloads).
if (forcedColors) await win.emulateMedia({ forcedColors: 'active' });
// --freeze: the system asks for reduced motion (the app follows it, as data-motion="reduce").
if (freeze) await win.emulateMedia({ reducedMotion: 'reduce' });
// --freeze: no live AI. A local Ollama would otherwise answer the code review the walk starts
// and its text (different every run) would show on later screens. Its calls fail at once, the
// same way on every run; the model list read at start stays as it was.
if (freeze)
  await app.evaluate(() => {
    const real = globalThis.fetch;
    globalThis.fetch = (url, ...rest) =>
      /:(11434|1234)\//.test(String(url?.url ?? url))
        ? Promise.reject(new Error('ui-audit --freeze: no live AI'))
        : real(url, ...rest);
  });
/** Puts the page at --size: lowers the window minimum (as a screen that size would) and resizes. */
const fitWindow = async () => {
  if (!size) return;
  const got = await app.evaluate(({ BrowserWindow }, s) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w.isMaximized()) w.unmaximize();
    w.setMinimumSize(Math.min(s.width, 800), Math.min(s.height, 500));
    w.setContentSize(s.width, s.height);
    return w.getContentSize();
  }, size);
  // Playwright's page size (set to 1440×900 above) wins over the window's: it follows too.
  await win.setViewportSize?.(size).catch(() => {});
  await win.waitForTimeout(300);
  const inner = await win.evaluate(() => [innerWidth, innerHeight]);
  if (Math.abs(inner[0] - size.width) > 2 || Math.abs(inner[1] - size.height) > 2)
    console.log(`size: asked ${size.width}x${size.height}, window ${got}, page ${inner}`);
};
/** WCAG 1.4.12 text spacing, forced on everything but the code editor and the terminal. */
const SPACING = `
  :where(body *:not(.monaco-editor *, .xterm *)) {
    line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important;
  }
  :where(p:not(.monaco-editor *)) { margin-bottom: 2em !important; }`;
/** --freeze: no blinking text cursors (inputs, Monaco, xterm) and no running animation. */
const FREEZE_CSS = `
  * { caret-color: transparent !important; }
  .monaco-editor .cursors-layer, .xterm-cursor-layer, .xterm .xterm-cursor { visibility: hidden !important; }
  *, *::before, *::after { animation-play-state: paused !important; animation-delay: -1ms !important; transition: none !important; }`;
const setup = async () => {
  await fitWindow();
  if (textSpacing) await win.addStyleTag({ content: SPACING });
  if (freeze) await win.addStyleTag({ content: FREEZE_CSS });
};
/** --axe: axe-core's source, injected into the page once per load. */
const axeSource = axeOn
  ? readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
  : '';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const axeResults = [];
const runAxe = async (name) => {
  if (!(await win.evaluate(() => typeof window.axe === 'object'))) await win.evaluate(axeSource);
  // With Mica / vibrancy the bars are see-through and the system's material shows behind the
  // page, which axe cannot see (it assumes white: "1.4:1" on the title bar). Behind them goes
  // the theme's background instead, as inspect() measures it.
  await win.evaluate(() => {
    if (document.getElementById('audit-axe-backdrop')) return;
    const st = document.createElement('style');
    st.id = 'audit-axe-backdrop';
    st.textContent = 'html { background: var(--bg) !important; }';
    document.head.append(st);
  });
  const r = await win.evaluate(
    (tags) =>
      window.axe
        .run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
        .then((res) =>
          res.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.slice(0, 8).map((n) => ({
              target: n.target.join(' '),
              html: n.html.slice(0, 160),
              summary: (n.failureSummary ?? '').slice(0, 300),
            })),
            count: v.nodes.length,
          })),
        ),
    AXE_TAGS,
  );
  axeResults.push({ screen: name, violations: r });
  const grave = r.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (r.length)
    console.log(
      `  axe ${name}: ${r.length} reglas (${grave.length} graves): ` +
        r.map((v) => `${v.id}/${v.impact}×${v.count}`).join(', '),
    );
};
if (fontScale !== undefined || largeTargets) {
  await win.waitForSelector('.status-bar', { timeout: 30000 });
  await win.evaluate(
    (p) => window.omni.app.setPrefs(p),
    fontScale === undefined ? { largeTargets } : { fontScale, largeTargets },
  );
}
await fitWindow();
let screen = 'start';
const logs = [];
win.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning')
    logs.push({ screen, type: m.type(), text: m.text().slice(0, 300) });
});
win.on('pageerror', (e) =>
  logs.push({ screen, type: 'pageerror', text: String(e.stack ?? e).slice(0, 500) }),
);

await win.waitForSelector('.status-bar', { timeout: 30000 });
await win.waitForTimeout(2500);
await win.keyboard.press('Escape');

const cmd = (command) =>
  app.evaluate(
    ({ BrowserWindow }, command) =>
      BrowserWindow.getAllWindows()[0].webContents.send('omni:event', { type: 'command', command }),
    command,
  );

/** Everything measured in the page. */
const inspect = () =>
  win.evaluate(() => {
    const { targetMin, large, minContrast, minContrastBig, forced } = window.__auditTargets;
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
    };
    const path = (el) => {
      const parts = [];
      for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
        const c = [...e.classList].slice(0, 2).join('.');
        parts.unshift(e.tagName.toLowerCase() + (c ? '.' + c : ''));
      }
      return parts.join(' > ');
    };
    const ownText = (el) =>
      [...el.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join('')
        .trim();
    const parse = (c) => {
      // color-mix() computes to color(srgb r g b / a), with channels from 0 to 1.
      const srgb = c.match(/^color\(srgb ([^)]+)\)/);
      if (srgb) {
        const [r, g, b, a = 1] = srgb[1].split(/[ /]+/).filter(Boolean).map(Number);
        return { r: r * 255, g: g * 255, b: b * 255, a };
      }
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1]
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return { r, g, b, a };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (
          s.backgroundImage !== 'none' &&
          !s.backgroundImage.startsWith('linear-gradient(transparent')
        )
          return null;
        const c = parse(s.backgroundColor);
        if (c && c.a > 0) {
          layers.push(c);
          if (c.a >= 1) break;
        }
      }
      let base = { r: 255, g: 255, b: 255 };
      if (layers.length && layers[layers.length - 1].a >= 1) base = layers.pop();
      else return null;
      for (const c of layers.reverse())
        base = {
          r: c.r * c.a + base.r * (1 - c.a),
          g: c.g * c.a + base.g * (1 - c.a),
          b: c.b * c.a + base.b * (1 - c.a),
        };
      return base;
    };
    const all = [...document.querySelectorAll('body *')].filter(
      (el) => !el.closest('.monaco-editor, .xterm, canvas, svg, iframe, webview') && vis(el),
    );
    // Everything a person can act on, or that a screen reader lists as a control, needs a name.
    const NAMED =
      'button, [role="button"], a[href], input:not([type=hidden]), select, textarea, ' +
      '[role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], ' +
      '[role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="spinbutton"], ' +
      '[role="combobox"], [role="textbox"], [role="searchbox"], [role="option"], ' +
      '[role="treeitem"], [role="link"], [role="img"], [role="dialog"], [role="alertdialog"]';
    const HIDDEN_ROLE = '[role="presentation"], [role="none"]';
    // Text a screen reader would read: no aria-hidden parts.
    const readText = (el) => {
      let t = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3) t += n.textContent;
        else if (n.nodeType === 1) {
          if (n.getAttribute('aria-hidden') === 'true') continue;
          if (n.tagName === 'IMG') t += n.getAttribute('alt') ?? '';
          else if (n.getAttribute('aria-label')) t += n.getAttribute('aria-label');
          else t += readText(n);
        }
      }
      return t;
    };
    const byIds = (ids) =>
      ids
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((e) => e.getAttribute('aria-label') || e.textContent)
        .join(' ')
        .trim();
    const nameOf = (el) =>
      (el.getAttribute('aria-label') || '').trim() ||
      (el.getAttribute('aria-labelledby') && byIds(el.getAttribute('aria-labelledby'))) ||
      (el.tagName === 'INPUT' &&
        ['button', 'submit', 'reset'].includes(el.type) &&
        (el.value || el.type).trim()) ||
      (el.labels &&
        [...el.labels]
          .map((l) => l.textContent)
          .join(' ')
          .trim()) ||
      (!el.matches('input, select, textarea, [role="dialog"], [role="alertdialog"]') &&
        readText(el).trim()) ||
      (el.getAttribute('alt') || '').trim() ||
      (el.getAttribute('placeholder') || '').trim();
    const W = innerWidth;
    const H = innerHeight;
    // Text only for screen readers (1 px, clipped on purpose).
    const srOnly = (el, s) =>
      (s.clip && s.clip !== 'auto') ||
      /inset\(50%\)/.test(s.clipPath) ||
      el.getBoundingClientRect().width <= 1 ||
      el.getBoundingClientRect().height <= 1;
    // The nearest ancestor that clips an axis, and whether it scrolls (then nothing is lost).
    const clipper = (el, axis) => {
      for (let e = el.parentElement; e; e = e.parentElement) {
        const o = getComputedStyle(e)[axis === 'x' ? 'overflowX' : 'overflowY'];
        if (o === 'visible') continue;
        return { box: e, scrolls: o === 'auto' || o === 'scroll' };
      }
      return null;
    };
    const found = {
      clipped: [],
      badText: [],
      unnamed: [],
      titleOnly: [],
      images: [],
      svg: [],
      outside: [],
      contrast: [],
      tiny: [],
      small: [],
      sash: [],
      overlap: [],
      invisible: [],
      unframed: [],
    };
    for (const el of all) {
      const text = ownText(el);
      const s = getComputedStyle(el);
      if (text) {
        if (
          // Code on show (a value in the developer panel's state tree, a code block) may say null,
          // and a decorative glyph hidden from readers (the notebook's "{x}") is not text.
          !el.closest('code, pre, [aria-hidden="true"]') &&
          (/\b(undefined|NaN|\[object Object\]|null)\b/.test(text) ||
            /^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)*\.[a-z]*[A-Z][a-zA-Z]*$/.test(text) ||
            /(^|[^$])\{\{?\w+\}?\}/.test(text))
        )
          found.badText.push({ at: path(el), text: text.slice(0, 80) });
        const hidden = s.overflow !== 'visible' || s.overflowX !== 'visible';
        if (
          hidden &&
          !srOnly(el, s) &&
          el.scrollWidth > el.clientWidth + 2 &&
          s.textOverflow !== 'ellipsis' &&
          s.whiteSpace !== 'normal' &&
          !['auto', 'scroll'].includes(s.overflowX)
        )
          found.clipped.push({
            at: path(el),
            text: text.slice(0, 60),
            w: el.clientWidth,
            need: el.scrollWidth,
          });
        // Wrapped text in a box too short for it (a fixed height that does not grow with the text).
        else if (
          ['hidden', 'clip'].includes(s.overflowY) &&
          s.display !== 'inline' &&
          !srOnly(el, s) &&
          s.webkitLineClamp === 'none' &&
          el.scrollHeight > el.clientHeight + 2
        )
          found.clipped.push({
            at: path(el) + ' (alto)',
            text: text.slice(0, 60),
            h: el.clientHeight,
            need: el.scrollHeight,
          });
        const fg = parse(s.color);
        const bg = bgOf(el);
        if (fg && bg && !el.closest('[disabled], [aria-disabled="true"], .disabled')) {
          const f = {
            r: fg.r * fg.a + bg.r * (1 - fg.a),
            g: fg.g * fg.a + bg.g * (1 - fg.a),
            b: fg.b * fg.a + bg.b * (1 - fg.a),
          };
          const [a, b] = [lum(f), lum(bg)].sort((x, y) => y - x);
          const ratio = (a + 0.05) / (b + 0.05);
          const size = parseFloat(s.fontSize);
          const big = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
          // A color sample (forced-color-adjust: none, inherited: 24-contrast.css) shows a real
          // color as content, like a text style or a sticker in the color it will have.
          if (ratio < (big ? minContrastBig : minContrast) && s.forcedColorAdjust !== 'none')
            found.contrast.push({
              at: path(el),
              text: text.slice(0, 40),
              ratio: Math.round(ratio * 100) / 100,
              size,
            });
        }
        if (parseFloat(s.fontSize) < 10.5)
          found.tiny.push({ at: path(el), text: text.slice(0, 40), size: s.fontSize });
      }
      if (el.matches(NAMED) && !el.closest('[aria-hidden="true"], [inert]')) {
        if (!nameOf(el))
          (el.getAttribute('title') ? found.titleOnly : found.unnamed).push({
            at: path(el),
            title: el.getAttribute('title'),
          });
      }
      if (el.tagName === 'IMG') {
        if (el.complete && el.naturalWidth === 0)
          found.images.push({ at: path(el), src: el.getAttribute('src')?.slice(0, 80) });
        // alt="" marks a decorative picture; no alt at all is a picture with no name.
        if (
          !el.hasAttribute('alt') &&
          !el.closest('[aria-hidden="true"]') &&
          !el.matches(HIDDEN_ROLE)
        )
          found.unnamed.push({ at: path(el) + ' (img sin alt)', title: el.getAttribute('title') });
      }
      if (
        ['fixed', 'absolute'].includes(s.position) &&
        s.zIndex !== 'auto' &&
        Number(s.zIndex) >= 10
      ) {
        const r = el.getBoundingClientRect();
        if (r.right > W + 1 || r.bottom > H + 1 || r.left < -1 || r.top < -1)
          found.outside.push({
            at: path(el),
            rect: [r.left, r.top, r.right, r.bottom].map(Math.round),
          });
      }
      // Text or a control that its container cuts off (a box that does not scroll), or that ends
      // up past the edge of the window with nothing to scroll to it.
      if ((text || el.matches(NAMED)) && !srOnly(el, s)) {
        const r = el.getBoundingClientRect();
        const label = (text || nameOf(el) || '').slice(0, 50);
        let cut = false;
        for (const axis of ['x', 'y']) {
          const [lo, hi] = axis === 'x' ? [r.left, r.right] : [r.top, r.bottom];
          let reachable = false;
          for (let c = clipper(el, axis); c; c = clipper(c.box, axis)) {
            if (c.box === document.documentElement || c.box === document.body) break;
            // A box that scrolls lets a person reach it; one with "…" says that text goes on.
            const cs = getComputedStyle(c.box);
            if (c.scrolls || (cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap')) {
              reachable = true;
              break;
            }
            const b = c.box.getBoundingClientRect();
            const [blo, bhi] =
              axis === 'x'
                ? [b.left + c.box.clientLeft, b.left + c.box.clientLeft + c.box.clientWidth]
                : [b.top + c.box.clientTop, b.top + c.box.clientTop + c.box.clientHeight];
            if (lo < blo - 2 || hi > bhi + 2) {
              found.clipped.push({
                at: path(el) + ` (cortado por ${path(c.box).split(' > ').pop()})`,
                text: label,
                axis,
                el: [Math.round(lo), Math.round(hi)],
                box: [Math.round(blo), Math.round(bhi)],
              });
              cut = true;
              break;
            }
          }
          if (cut) break;
          if (reachable) continue;
          const max = axis === 'x' ? W : H;
          if (lo < -2 || hi > max + 2) {
            found.outside.push({
              at: path(el),
              text: label,
              rect: [r.left, r.top, r.right, r.bottom].map(Math.round),
            });
            break;
          }
        }
      }
    }
    // Text painted over other text (a row too short for its text under the next row, a label
    // under a button). Probes the top and bottom of each line of an element's own text: what is
    // painted there must be the element, inside it, or around it. Popups and dialogs on top of
    // the page are left out, and so is what sits behind a modal dialog.
    const POPUP =
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], ' +
      '.ui-popover, .ui-toast, [popover]';
    const modal = document.querySelector('[aria-modal="true"]');
    const fixedLayer = (el) => {
      for (let e = el; e && e !== document.body; e = e.parentElement)
        if (getComputedStyle(e).position === 'fixed') return e;
      return null;
    };
    const inView = (el, x, y) => {
      if (x < 0 || y < 0 || Math.round(x) >= W || Math.round(y) >= H) return false;
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const b = e.getBoundingClientRect();
        // At least 1 px inside: boxes are snapped to whole pixels for hit testing, so a point
        // at 708.5 in a panel that ends at 708.8 already lands on the status bar below it.
        if (x < b.left + 1 || x > b.right - 1 || y < b.top + 1 || y > b.bottom - 1) return false;
      }
      return true;
    };
    for (const el of all) {
      if (!ownText(el) || srOnly(el, getComputedStyle(el))) continue;
      if (modal && !modal.contains(el)) continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      // The body of a closed <details> is not painted, whatever its box says.
      if (el.closest('details:not([open]) > :not(summary)')) continue;
      const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
      let hitOther = null;
      for (const r of lines.slice(0, 3)) {
        const x = r.left + Math.min(6, r.width / 2);
        for (const y of [r.top + r.height * 0.22, r.bottom - r.height * 0.22]) {
          if (!inView(el, x, y)) continue;
          const hit = document.elementFromPoint(x, y);
          if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
          if (hit.closest(POPUP) && !el.closest(POPUP)) continue;
          // A layer floating over the page (a studio, the help bubble) covers it on purpose.
          const layer = fixedLayer(hit);
          if (layer && !layer.contains(el)) continue;
          // Only text over text: the thing on top shows words of its own.
          const owner = hit.closest('*:not(svg *)');
          const words = [owner, ...owner.querySelectorAll('*')].some((e) => ownText(e));
          if (words) hitOther = owner;
        }
        if (hitOther) break;
      }
      if (hitOther)
        found.overlap.push({
          at: path(el),
          text: ownText(el).slice(0, 40),
          over: path(hitOther).split(' > ').slice(-2).join(' > '),
        });
    }
    // Pointer targets (WCAG 2.5.8). The area that takes the click is probed with elementFromPoint
    // on a targetMin square around the centre, so a ::after or padding that widens it counts.
    // A smaller target passes when a targetMin circle on its centre touches no other target and
    // no other small target's circle (the spacing exception); with large targets it does not.
    // Links inside a sentence are exempt (the inline exception), as are disabled controls and
    // what a layer covers (a studio over the whole window): only what a pointer can reach counts.
    // Separators (role="separator", the 4 px sashes) go to their own list, "sash": a 24 px grab
    // zone would cover the panel's scroll bar and the editor's breakpoint margin, and they move
    // with the arrow keys too. They are reported, not failed (README F6.3.4).
    const TARGET =
      'button, a[href], input:not([type=hidden]), select, textarea, summary, ' +
      '[role="button"], [role="tab"], [role="link"], [role="menuitem"], ' +
      '[role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], ' +
      '[role="switch"], [role="option"], [role="treeitem"], [role="slider"], [tabindex="0"]';
    const targets = all.filter((el) => {
      if (!el.matches(TARGET) || srOnly(el, getComputedStyle(el))) return false;
      if (el.closest('[disabled], [aria-disabled="true"], [aria-hidden="true"], [inert]'))
        return false;
      if (modal && !modal.contains(el)) return false;
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement)
        if (ownText(el.parentElement)) return false;
      // Reachable: its centre (moved inside the window) lands on it or on something inside it.
      const r = el.getBoundingClientRect();
      const x = Math.min(W - 1, Math.max(0, r.left + r.width / 2));
      const y = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
      if (!inView(el, x, y)) return true;
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit));
    });
    const half = targetMin / 2;
    // A checkbox or radio inside a <label> is clicked through the whole label: that is its target.
    const boxes = [
      ...new Set(
        targets.map((el) =>
          el.matches('input:is([type="checkbox"], [type="radio"])') && el.closest('label')
            ? el.closest('label')
            : el,
        ),
      ),
    ];
    const info = boxes.map((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let ok = r.width >= targetMin - 0.5 && r.height >= targetMin - 0.5;
      if (!ok) {
        // The 9 points of the square (corners a little inside, edge middles, centre). Points
        // outside the window or the boxes that clip the target are left out.
        let hits = 0;
        let seen = 0;
        for (const dx of [-half + 1, 0, half - 1])
          for (const dy of [-half + 1, 0, half - 1]) {
            const x = cx + dx;
            const y = cy + dy;
            if (!inView(el, x, y)) continue;
            // null: past the page's last pixel (Chromium rounds 899.5 up to 900 of 900).
            const hit = document.elementFromPoint(x, y);
            if (!hit) continue;
            seen++;
            if (hit === el || el.contains(hit)) hits++;
          }
        // Not in view at all (scrolled away inside its box): nothing to measure here.
        ok = hits === seen;
      }
      return { el, r, cx, cy, ok };
    });
    for (const a of info) {
      if (a.ok) continue;
      // The target too close to it (none with large targets: there size alone counts).
      let near = null;
      for (const b of info) {
        if (near || large) break;
        if (b === a || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if (!b.ok) {
          if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < targetMin - 0.5) near = b.el;
          continue;
        }
        const nx = Math.max(b.r.left, Math.min(a.cx, b.r.right));
        const ny = Math.max(b.r.top, Math.min(a.cy, b.r.bottom));
        if (Math.hypot(a.cx - nx, a.cy - ny) < half - 0.5) near = b.el;
      }
      if (large || near)
        found[a.el.getAttribute('role') === 'separator' ? 'sash' : 'small'].push({
          at: path(a.el),
          text: (nameOf(a.el) || '').slice(0, 40),
          size: `${Math.round(a.r.width)}x${Math.round(a.r.height)}`,
          near: near ? path(near).split(' > ').slice(-2).join(' > ') : undefined,
        });
    }
    // A line around a control: its own, or that of the box it fills (a bare input inside a
    // framed address bar, the message box). Transparent lines do not count.
    const line = (style, width, color) =>
      style !== 'none' && style !== 'hidden' && parseFloat(width) > 0 && parse(color)?.a > 0;
    const hasLine = (e) => {
      const s = getComputedStyle(e);
      return (
        line(s.outlineStyle, s.outlineWidth, s.outlineColor) ||
        ['Top', 'Right', 'Bottom', 'Left'].some((k) =>
          line(s[`border${k}Style`], s[`border${k}Width`], s[`border${k}Color`]),
        )
      );
    };
    const framed = (el) => {
      const r = el.getBoundingClientRect();
      return [el, el.parentElement, el.parentElement?.parentElement].some((e) => {
        if (!e || !hasLine(e)) return false;
        if (e === el) return true;
        // The frame is the control's own box (the input and the few buttons beside or under
        // it): at most 3 times its area.
        const b = e.getBoundingClientRect();
        return b.width * b.height <= r.width * r.height * 3;
      });
    };
    // Windows contrast themes paint every background in one system color: a control is still
    // seen through its text, an icon or picture, or a line around it.
    if (forced)
      for (const el of boxes) {
        const shown =
          (el.innerText || el.value || '').trim() ||
          [...el.querySelectorAll('svg, img, canvas, video')].some(vis);
        if (!framed(el) && !shown)
          found.invisible.push({ at: path(el), text: (nameOf(el) || '').slice(0, 40) });
      }
    // The app's high contrast themes (data-contrast="high"): every control has a line, text or
    // not (README F6.3.5, step 2). Rows of lists and menus are left out: their list has it.
    if (document.documentElement.dataset.contrast === 'high')
      for (const el of boxes) {
        if (
          !el.matches(
            'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], ' +
              '[role="radio"], input, select, textarea, summary',
          ) ||
          el.matches('[role="option"], [role="treeitem"], [role^="menuitem"], [role="separator"]')
        )
          continue;
        if (!framed(el))
          found.unframed.push({ at: path(el), text: (nameOf(el) || '').slice(0, 40) });
      }
    // An <svg> either says what it shows (role="img" and a name) or hides itself as decoration.
    for (const svg of document.querySelectorAll('svg')) {
      if (svg.parentElement?.closest('svg')) continue;
      if (svg.closest('.monaco-editor, .xterm, [aria-hidden="true"]')) continue;
      if (!vis(svg)) continue;
      if (svg.getAttribute('aria-hidden') === 'true' || svg.matches(HIDDEN_ROLE)) continue;
      // Inside a named control the svg is part of it (a screen reader reads the control's name).
      const ctl = svg.parentElement?.closest(NAMED);
      if (ctl && nameOf(ctl)) continue;
      const titled = svg.querySelector(':scope > title')?.textContent.trim();
      if (!(svg.getAttribute('role') === 'img' && (nameOf(svg) || titled)))
        found.svg.push({ at: path(svg), title: svg.getAttribute('role') || '' });
    }
    const dedupe = (arr) => {
      const seen = new Map();
      for (const x of arr) {
        const k = x.at + '|' + (x.text ?? x.title ?? '');
        if (!seen.has(k)) seen.set(k, x);
      }
      return [...seen.values()];
    };
    for (const k of Object.keys(found)) found[k] = dedupe(found[k]);
    return {
      theme: document.documentElement.dataset.theme,
      lang: document.documentElement.lang,
      ...found,
    };
  });

const results = [];
const visit = async (name, act, wait = 900) => {
  screen = name;
  try {
    await act();
  } catch (e) {
    logs.push({ screen, type: 'script', text: String(e).slice(0, 300) });
  }
  await win.waitForTimeout(wait);
  await win.screenshot({ path: join(out, `${name}.png`) });
  // The target size the page is measured against (inspect() takes no arguments).
  await win.evaluate((t) => (window.__auditTargets = t), {
    targetMin,
    large: largeTargets,
    minContrast,
    minContrastBig,
    forced: forcedColors,
  });
  const r = await inspect();
  if (axeOn)
    await runAxe(name).catch((e) =>
      logs.push({ screen, type: 'axe', text: String(e).slice(0, 300) }),
    );
  const themeHigh = await win.evaluate(() => document.documentElement.dataset.contrast === 'high');
  results.push({ screen: name, ...r });
  const n = (k) => r[k].length;
  console.log(
    `${name.padEnd(28)} clip ${n('clipped')} txt ${n('badText')} unnamed ${n('unnamed')} title ${n('titleOnly')} svg ${n('svg')} img ${n('images')} out ${n('outside')} overlap ${n('overlap')} contrast ${n('contrast')}${forcedColors ? ` inv ${n('invisible')}` : ''}${r.unframed.length || themeHigh ? ` unframed ${n('unframed')}` : ''} tiny ${n('tiny')} small ${n('small')} sash ${n('sash')}`,
  );
};
const esc = async () => {
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
};

for (const theme of themes) {
  // view.toggleTheme only goes between dark and light, so any other theme (hc-dark, hc-light…)
  // is saved through the API and the window reloads to paint it.
  await win.evaluate((t) => window.omni.ai.setTheme(t), theme);
  await win.reload();
  await win.waitForSelector('.status-bar', { timeout: 30000 });
  await win.waitForTimeout(1500);
  await setup();
  await win.keyboard.press('Escape');
  const painted = await win.evaluate(() => ({
    bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    scale: getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim(),
    target: getComputedStyle(document.documentElement).getPropertyValue('--target-min').trim(),
    size: `${innerWidth}x${innerHeight}`,
    forced: matchMedia('(forced-colors: active)').matches,
  }));
  console.log(
    `theme ${theme}: --bg ${painted.bg}  --font-scale ${painted.scale || '1'}  page ${painted.size}` +
      `  --target-min ${painted.target}` +
      (textSpacing ? '  text spacing 1.4.12' : '') +
      (contrastArg ? `  contrast ${minContrast}:1` : '') +
      (forcedColors ? `  forced-colors ${painted.forced}` : ''),
  );
  const p = (s) => `${theme}-${s}`;
  await visit(p('start'), async () => {});
  // view.explorer toggles the side bar: only send it when the Explorer is not already showing.
  await visit(p('explorer'), async () => {
    if (!(await win.locator('.explorer .tree-row').count())) await cmd('view.explorer');
  });
  const row = (name) =>
    win
      .locator('.explorer .tree-row', { has: win.locator(`.tree-label:text-is("${name}")`) })
      .first();
  await visit(
    p('file-ts'),
    async () => {
      if (!(await row('index.ts').count())) await row('src').click({ timeout: 5000 });
      await win.waitForTimeout(300);
      await row('index.ts').click({ timeout: 5000 });
    },
    1500,
  );
  await visit(p('file-md'), () => row('README.md').click({ timeout: 5000 }), 1200);
  await visit(p('search'), () => cmd('view.search'));
  await visit(p('git'), () => cmd('view.git'), 1500);
  await visit(p('run'), () => cmd('view.run'));
  await visit(p('debug'), () => cmd('view.debug'));
  await visit(p('problems'), () => cmd('view.problems'));
  await visit(p('terminal'), () => cmd('view.terminal'), 1500);
  await visit(p('chat'), () => cmd('view.chat'), 1200);
  await visit(p('chat-list'), () => cmd('chat.list'));
  await esc();
  await visit(p('palette'), () => cmd('palette'), 600);
  await esc();
  await visit(p('quickopen'), () => cmd('quickOpen'), 600);
  await esc();
  await visit(p('settings'), () => cmd('app.settings'), 1200);
  await esc();
  await visit(p('shortcuts'), () => cmd('help.shortcuts'));
  await esc();
  await visit(p('licenses'), () => cmd('help.licenses'), 1200);
  await esc();
  await visit(p('usage'), () => cmd('ai.usage'), 1200);
  await esc();
  await visit(p('providers'), () => cmd('ai.providers'), 1200);
  await esc();
  await visit(p('tests'), () => cmd('tests.open'), 1200);
  await esc();
  await visit(p('tasks'), () => cmd('tasks.run'), 900);
  await esc();
  await visit(p('vercel'), () => cmd('view.vercel'));
  await visit(p('supabase'), () => cmd('view.supabase'));
  await visit(p('gcloud'), () => cmd('view.gcloud'));
  await visit(p('mail'), () => cmd('view.mail'));
  await visit(p('watch'), () => cmd('view.watch'));
  await visit(p('design'), () => cmd('view.design'), 1500);
  await visit(p('playground'), () => cmd('view.playground'), 1200);
  await visit(p('compare'), () => cmd('view.playgroundCompare'), 1200);
  await visit(p('build'), () => cmd('view.build'), 1200);
  await visit(p('browser'), () => cmd('view.browser'), 1500);
  // Side panels added with the phases plan.
  for (const panel of ['graphics', 'docker', 'hardware', 'mobile', 'games', 'cad'])
    await visit(p(`panel-${panel}`), () => cmd(`${panel}.open`), 1500);
  if (!(await win.locator('.explorer .tree-row').count())) await cmd('view.explorer');
  await win.waitForTimeout(600);
  // Newer file viewers: Godot scene, OpenSCAD with its 3D view, mesh, G-code and image.
  for (const [name, wait] of [
    ['main.tscn', 1500],
    ['main.gd', 1500],
    ['caja.scad', 5000],
    ['pieza.stl', 2500],
    ['pieza.gcode', 2500],
    ['foto.png', 1500],
  ])
    await visit(
      p(`file-${name.replace('.', '-')}`),
      () => row(name).click({ timeout: 5000 }),
      wait,
    );
  // The picture editor and the paint view, both opened from the image viewer of foto.png.
  const imageTool = (re) =>
    win.locator('.image-tools button', { hasText: re }).first().click({ timeout: 5000 });
  await visit(p('image-editor'), () => imageTool(/^(Editar|Edit)/), 2000);
  // Esc does not leave the picture editor: its own button does.
  await win
    .getByRole('button', { name: /^(Cerrar editor|Close editor)$/ })
    .click({ timeout: 5000 })
    .catch(() => {});
  await win.waitForTimeout(600);
  await visit(
    p('paint'),
    async () => {
      if (!(await win.locator('.image-tools').count())) await row('foto.png').click();
      await win.waitForTimeout(800);
      await imageTool(/Pintar|Paint/);
    },
    2000,
  );
  await esc();
  // The vector editor (logo.svg) and the notebook (demo.ipynb).
  await visit(p('file-logo-svg'), () => row('logo.svg').click({ timeout: 5000 }), 2500);
  await visit(p('file-demo-ipynb'), () => row('demo.ipynb').click({ timeout: 5000 }), 2500);
  // Every section of Settings.
  await cmd('app.settings');
  await win.waitForTimeout(1200);
  const sections = win.locator('.settings-nav .settings-nav-item:not(.settings-json)');
  const nSections = await sections.count();
  for (let i = 0; i < nSections; i++)
    await visit(p(`settings-${i}`), () => sections.nth(i).click({ timeout: 5000 }), 1200);
  await esc();
  await visit(p('security'), () => cmd('security.center'), 1200);
  await esc();
  await visit(p('scanner'), () => cmd('security.scanner'), 1200);
  await esc();
  await visit(p('whatsnew'), () => cmd('app.whatsNew'), 900);
  await esc();
  await visit(p('review'), () => cmd('ai.review'), 1200);
  await esc();
  await visit(p('video'), () => cmd('video.toggle'), 2000);
  // Every tab of the Video Studio side panel (media, easy, audio, text, ..., ai, 3d).
  const tabs = win.locator('.vs-tabs [role="tab"]');
  const nTabs = await tabs.count();
  for (let i = 0; i < nTabs; i++) {
    await visit(p(`video-tab${i}`), () => tabs.nth(i).click({ timeout: 5000 }), 900);
  }
  // The full 3D studio, opened from the 3D tab.
  await visit(
    p('studio3d'),
    () => win.locator('.s3-panel button.s3-wide').click({ timeout: 5000 }),
    2500,
  );
  await esc();
  await win.waitForTimeout(400);
  await cmd('video.toggle');
  await win.waitForTimeout(600);
  await esc();
}

// The report goes first: closing can hang (a native "close anyway?" question, a studio still
// busy), so the app gets 15 s to close and is killed after that.
writeFileSync(join(out, 'report.json'), JSON.stringify({ results, logs }, null, 2));
const closed = await Promise.race([
  app.close().then(() => true),
  new Promise((r) => setTimeout(() => r(false), 15000)),
]);
if (!closed) console.log('the app did not close in 15 s: killed');
// Helpers the app started (a headless Godot for GDScript, language servers) can outlive it and
// keep this script's pipes open: the whole process tree goes.
try {
  if (process.platform === 'win32')
    execFileSync('taskkill', ['/PID', String(appPid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(appPid);
} catch {
  // already gone
}
console.log(`\n${logs.length} console entries`);
for (const l of logs)
  console.log(`[${l.screen}] ${l.type}: ${l.text.replace(/\s+/g, ' ').slice(0, 220)}`);
console.log('report:', join(out, 'report.json'));
let axeGrave = 0;
if (axeOn) {
  writeFileSync(
    join(out, 'axe.json'),
    JSON.stringify({ tags: AXE_TAGS, themes, screens: axeResults }, null, 1),
  );
  const all = axeResults.flatMap((x) => x.violations.map((v) => ({ ...v, screen: x.screen })));
  axeGrave = all.filter((v) => v.impact === 'serious' || v.impact === 'critical').length;
  console.log(
    `axe: ${all.length} violaciones en ${axeResults.length} pantallas, ${axeGrave} graves (${join(out, 'axe.json')})`,
  );
}
const clipped = results.reduce((n, r) => n + r.clipped.length, 0);
const outside = results.reduce((n, r) => n + r.outside.length, 0);
const overlap = results.reduce((n, r) => n + r.overlap.length, 0);
const small = results.reduce((n, r) => n + r.small.length, 0);
const sash = results.reduce((n, r) => n + r.sash.length, 0);
const contrast = results.reduce((n, r) => n + r.contrast.length, 0);
const invisible = results.reduce((n, r) => n + r.invisible.length, 0);
const unframed = results.reduce((n, r) => n + r.unframed.length, 0);
console.log(
  `clipped ${clipped}  outside ${outside}  overlap ${overlap}  small ${small}  contrast ${contrast}` +
    (forcedColors ? `  invisible ${invisible}` : '') +
    `  unframed ${unframed}` +
    `  (sash ${sash})`,
);
for (const r of results)
  for (const k of [
    'clipped',
    'outside',
    'overlap',
    'small',
    'sash',
    ...(contrastArg ? ['contrast'] : []),
    'invisible',
    'unframed',
  ])
    for (const x of r[k])
      console.log(
        `  [${r.screen}] ${k}: ${x.at}  "${x.text ?? ''}"${x.size ? ' ' + x.size : ''}${x.ratio ? ` ${x.ratio}:1` : ''}${x.near ? ` (junto a ${x.near})` : ''}`,
      );
process.exit(
  (strict && clipped + outside + overlap > 0) ||
    small > 0 ||
    (contrastArg && contrast > 0) ||
    invisible + unframed > 0 ||
    axeGrave > 0
    ? 1
    : 0,
);
