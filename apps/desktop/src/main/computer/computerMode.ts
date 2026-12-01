import { BrowserWindow, globalShortcut, nativeTheme, screen } from 'electron';
import type { Prefs, ThemeId } from '../../shared/api.js';
import type { ComputerRunHooks } from './computerTools.js';
import { LOGO_SVG } from '../zinarixLogo.js';

/**
 * "Controlar la compu" (full computer control) for one chat run: the first time the AI acts
 * on the screen, the Zinarix window gets out of the way (minimized, so the AI sees the
 * desktop and the user's programs) and a small always-on-top bar shows what the AI is doing
 * with Pause, Show chat and Stop. The window comes back when the AI needs the user (an
 * approval, a question) and when the run ends.
 *
 * The user stays in charge: moving the mouse while the AI works pauses it (until Continue),
 * Ctrl+Alt+Esc stops it from anywhere, and so does the mouse in the top-left corner.
 *
 * The bar never takes the focus (the AI types into the program below it) and is kept out of
 * screenshots where the OS allows it. While the AI acts, a thin glowing border around the
 * screen (click-through, also kept out of screenshots) says "the AI is driving" at a glance;
 * it goes away when the AI pauses or stops.
 */

const BAR_W = 640;
const BAR_H = 46;
/** Time the minimize animation gets before the AI's next screenshot. */
const HIDE_MS = 450;
/** The bar's fade out (its CSS: 150 ms, 70 % of --motion-medium) before the window goes. */
const BAR_LEAVE_MS = 160;
/** The cursor this far (screen px) from where the AI left it = the user took the mouse. */
const TAKEOVER_PX = 12;
/** Global shortcut that stops the AI from any program. */
export const STOP_ACCELERATOR = 'Control+Alt+Escape';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The bar's colors, from the app's theme. The bar is HTML in a window of its own, so it cannot
 * read ui/tokens.css: these are the values of the theme's tokens (renderer/themes.ts and the
 * dark/light blocks of ui/tokens.css), copied. `bg` is the theme's --bg; the text colors are
 * >= 4.5:1 on it, and so is `bg` on `danger` (the Stop button) and `accentFg` on `accent`.
 */
export interface BarLook {
  /** High contrast theme: no shadows or glow, every border visible. */
  hc: boolean;
  bg: string;
  fg: string;
  fgDim: string;
  accent: string;
  accentFg: string;
  danger: string;
  warn: string;
  border: string;
  focus: string;
}

const mk = (
  bg: string,
  fg: string,
  fgDim: string,
  accent: string,
  accentFg: string,
  danger: string,
  warn: string,
  border: string,
  focus: string,
  hc = false,
): BarLook => ({ hc, bg, fg, fgDim, accent, accentFg, danger, warn, border, focus });

// prettier-ignore
export const BAR_LOOKS: Record<ThemeId, BarLook> = {
  dark: mk('#1e1e1e', '#d4d4d4', '#a6a6a6', '#2f6fdb', '#ffffff', '#f48284', '#e0b341', '#696969', '#5b9bff'),
  light: mk('#ffffff', '#262626', '#5e5e5e', '#1f5fd0', '#ffffff', '#bc2b2b', '#796000', '#949494', '#1f5fd0'),
  midnight: mk('#0d1117', '#c9d1d9', '#9ca3ac', '#238636', '#ffffff', '#fa7e78', '#d29922', '#57626e', '#58a6ff'),
  dracula: mk('#282a36', '#f8f8f2', '#b1b5cc', '#bd93f9', '#1e1f29', '#ff9b9b', '#f1fa8c', '#6d7295', '#bd93f9'),
  monokai: mk('#272822', '#f8f8f2', '#bab6a2', '#a6e22e', '#1e1f1c', '#ff96ba', '#e6db74', '#73715d', '#e6db74'),
  nord: mk('#2e3440', '#d8dee9', '#b4bcca', '#4b6c94', '#ffffff', '#efaaaf', '#ebcb8b', '#707d98', '#88c0d0'),
  'solarized-light': mk('#fdf6e3', '#475b62', '#4f6067', '#1f6fa8', '#ffffff', '#b4221e', '#795800', '#9f8d62', '#1e6fa8'),
  'github-light': mk('#ffffff', '#24292f', '#57606a', '#1f883d', '#ffffff', '#cc212d', '#8f5f00', '#8497a9', '#0969da'),
  'hc-dark': mk('#000000', '#ffffff', '#e0e0e0', '#ffd400', '#000000', '#ffa3a3', '#ffb86b', '#ffffff', '#00e5ff', true),
  'hc-light': mk('#ffffff', '#000000', '#262626', '#0000c8', '#ffffff', '#8f0000', '#5c3600', '#000000', '#b5007f', true),
};

const LIGHT_THEMES: ReadonlySet<ThemeId> = new Set(['light', 'solarized-light', 'github-light']);

/** How the bar looks for the saved theme and preferences (same rules as the app's window). */
export function barAppearance(
  theme: ThemeId | undefined,
  prefs: Pick<Prefs, 'followSystemContrast' | 'reduceMotion'>,
  systemHighContrast = systemHc(),
): { look: BarLook; reduceMotion: boolean } {
  let id: ThemeId = theme && theme in BAR_LOOKS ? theme : 'dark';
  if (prefs.followSystemContrast && systemHighContrast && !BAR_LOOKS[id].hc)
    id = LIGHT_THEMES.has(id) ? 'hc-light' : 'hc-dark';
  // 'system' is left to the bar's own prefers-reduced-motion query.
  return { look: BAR_LOOKS[id], reduceMotion: prefs.reduceMotion === 'on' };
}

function systemHc(): boolean {
  try {
    return Boolean(nativeTheme?.shouldUseHighContrastColors);
  } catch {
    return false;
  }
}

// Icons of the bar's buttons (currentColor, so they follow the button's text).
const svg = (cls: string, body: string) =>
  `<svg class="ic ${cls}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${body}</svg>`;
const ICON_PAUSE = svg(
  'i-pause',
  '<rect x="4" y="3" width="3" height="10" rx="1"/><rect x="9" y="3" width="3" height="10" rx="1"/>',
);
const ICON_PLAY = svg(
  'i-play',
  '<path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.4-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z"/>',
);
const ICON_CHAT = svg(
  'i-chat',
  '<path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h8a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 12 11H7l-3 2.8V11a1.5 1.5 0 0 1-1.5-1.5z"/>',
);
const ICON_STOP = svg('i-stop', '<rect x="3.5" y="3.5" width="9" height="9" rx="1.5"/>');

export function barHtml(labels: ComputerBarLabels, look: BarLook, reduceMotion: boolean): string {
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  // Every color of the bar comes from `look` (the logo is the brand's own image).
  const vars = `--bg:${look.bg};--fg:${look.fg};--fg-dim:${look.fgDim};--accent:${look.accent};--accent-fg:${look.accentFg};--danger:${look.danger};--warn:${look.warn};--border:${look.border};--focus:${look.focus}`;
  const shadow = look.hc
    ? 'none'
    : 'inset 0 0 0 1px color-mix(in srgb,var(--accent) 22%,transparent),inset 0 0 14px color-mix(in srgb,var(--accent) 30%,transparent)';
  return `<!doctype html><html lang="${labels.lang}"${reduceMotion ? ' class="rm"' : ''}><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
/* Motion: the same values as the app's tokens (ui/tokens.css), which this window cannot read.
   220ms = --motion-medium (enter), 150ms = 70 % of it (exit), 140ms = --motion-short (step text),
   360ms = --motion-long (nudge); the curves are --ease-standard/enter/exit/spring. */
:root{${vars};--ease-enter:cubic-bezier(0,0,0,1);--ease-exit:cubic-bezier(.3,0,1,1);--ease-spring:cubic-bezier(.34,1.4,.64,1);--dy:8px;--hs:1.08}
html.rm{--dy:0px;--hs:1}
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:12px/1.2 "Segoe UI",system-ui,sans-serif;user-select:none}
.bar{box-sizing:border-box;height:100%;display:flex;align-items:center;gap:6px;padding:0 6px 0 12px;
 background:var(--bg);color:var(--fg);border:${look.hc ? 2 : 1}px solid var(--accent);border-radius:10px;-webkit-app-region:drag;box-shadow:${shadow};
 animation:enter 220ms var(--ease-enter) both}
.leaving .bar{animation:leave 150ms var(--ease-exit) forwards}
@keyframes enter{from{opacity:0;transform:translateY(calc(-1 * var(--dy)))}}
@keyframes leave{to{opacity:0}}
.paused .bar{border-color:var(--warn);box-shadow:none}
.logo{position:relative;width:28px;height:28px;flex:none;margin-right:2px}
.logo svg{width:28px;height:28px;display:block}
/* States in color and shape: acting = beating dot, waiting for the user = still ring,
   paused = two still bars. */
.dot{position:absolute;right:-2px;bottom:-2px;box-sizing:border-box;width:12px;height:12px;border-radius:50%;background:var(--danger);border:2px solid var(--bg);animation:p 1.4s ease-in-out infinite}
.waiting .dot{background:var(--bg);border:2px solid var(--accent);box-shadow:0 0 0 2px var(--bg);animation:none}
.paused .dot{width:10px;border-radius:1px;border:none;background:linear-gradient(90deg,var(--warn) 0 35%,transparent 35% 65%,var(--warn) 65%);box-shadow:0 0 0 2px var(--bg);animation:none}
@keyframes p{50%{opacity:.35}}
.txt{flex:1;min-width:0;display:flex;flex-direction:column}
b{font-weight:700;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}
.paused b{color:var(--warn)}
.stw{position:relative;min-width:0;margin-top:2px}
.stw>span{display:block;color:var(--fg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fresh{animation:fadein 140ms var(--ease-enter)}
.stw>.old{position:absolute;left:0;top:0;right:0;animation:fadeout 140ms var(--ease-exit) forwards}
@keyframes fadein{from{opacity:0}}
@keyframes fadeout{to{opacity:0}}
button{-webkit-app-region:no-drag;font:inherit;display:inline-flex;align-items:center;gap:6px;min-height:30px;box-sizing:border-box;border-radius:6px;padding:0 10px;cursor:pointer;
 border:1px solid var(--border);background:transparent;color:var(--fg);white-space:nowrap}
button:hover{background:color-mix(in srgb,var(--fg) 10%,transparent)}
button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.ic{width:14px;height:14px;flex:none;fill:currentColor}
.i-play,.paused .i-pause{display:none}
.paused .i-play{display:block}
.paused #pause{background:var(--accent);border-color:var(--accent);color:var(--accent-fg);font-weight:600}
#pause{position:relative}
#pause.nudge::after{content:"";position:absolute;inset:-4px;border-radius:9px;border:2px solid var(--accent);pointer-events:none;animation:nudge 360ms var(--ease-spring) 2 both}
@keyframes nudge{0%{opacity:0;transform:scale(1)}50%{opacity:1;transform:scale(var(--hs))}100%{opacity:0;transform:scale(1)}}
#stop{background:var(--danger);border-color:var(--danger);color:var(--bg);font-weight:600}
#stop:hover{background:color-mix(in srgb,var(--danger) 88%,var(--fg))}
kbd{font:inherit;font-size:11px;font-weight:400;padding:1px 4px;border-radius:4px;border:1px solid currentColor}
/* Reduced motion (the system's or Zinarix's): fades only, and the dot stops beating. */
html.rm .dot{animation:none}
@media (prefers-reduced-motion:reduce){:root{--dy:0px;--hs:1}.dot{animation:none}}
</style></head><body><div class="bar" role="group" aria-label="${esc(labels.title)}">
<span class="logo" aria-hidden="true">${LOGO_SVG}<span class="dot"></span></span>
<div class="txt"><b id="ti">${esc(labels.title)}</b><span class="stw"><span id="st" role="status" aria-live="polite">${esc(labels.starting)}</span></span></div>
<button id="pause" title="${esc(labels.pauseHint)}">${ICON_PAUSE}${ICON_PLAY}<span class="l">${esc(labels.pause)}</span></button>
<button id="show" title="${esc(labels.showHint)}">${ICON_CHAT}<span>${esc(labels.show)}</span></button>
<button id="stop" title="${esc(labels.stopHint)}" aria-keyshortcuts="Control+Alt+Escape">${ICON_STOP}<span>${esc(labels.stop)}</span><kbd>${esc(labels.stopKey)}</kbd></button>
</div><script>
const $=(i)=>document.getElementById(i);
const say=(w)=>{document.title='zx:'+w+':'+Date.now()};
$('stop').onclick=()=>say('stop');
$('show').onclick=()=>say('show');
$('pause').onclick=()=>say(document.body.classList.contains('paused')?'resume':'pause');
const replay=(el,c)=>{el.classList.remove(c);void el.offsetWidth;el.classList.add(c)};
// The step line cross-fades: the old text (hidden from screen readers) fades over the new one.
const setSt=(t)=>{const st=$('st');if(st.textContent===t)return;
 const old=document.createElement('span');old.className='old';old.setAttribute('aria-hidden','true');old.textContent=st.textContent;
 st.parentNode.appendChild(old);old.addEventListener('animationend',()=>old.remove());setTimeout(()=>old.remove(),400);
 st.textContent=t;replay(st,'fresh')};
window.zxStatus=setSt;
window.zxPaused=(on,title,status,btn,hint,takeover)=>{document.body.classList.toggle('paused',on);
 $('ti').textContent=title;setSt(status);
 const b=$('pause');b.querySelector('.l').textContent=btn;b.title=hint;
 if(on&&takeover)replay(b,'nudge');else b.classList.remove('nudge')};
window.zxWaiting=(on,status)=>{document.body.classList.toggle('waiting',on);setSt(status)};
window.zxLeave=()=>document.body.classList.add('leaving');
</script></body></html>`;
}

export interface ComputerBarLabels {
  lang: 'es' | 'en';
  title: string;
  starting: string;
  /** "Paso {n}: {what}" */
  step: string;
  stop: string;
  stopHint: string;
  /** The stop shortcut, shown on the Stop button. */
  stopKey: string;
  show: string;
  showHint: string;
  pause: string;
  pauseHint: string;
  resume: string;
  resumeHint: string;
  pausedTitle: string;
  /** Paused with the button (or "Ver chat"). */
  pausedByUser: string;
  /** Paused because the user moved the mouse. */
  pausedTakeover: string;
  /** The AI waits for an answer in the chat. */
  waiting: string;
}

export const BAR_LABELS: Record<'es' | 'en', ComputerBarLabels> = {
  es: {
    lang: 'es',
    title: 'Zinarix Studio AI navegando…',
    starting: 'Empezando…',
    step: 'Paso {n}: {what}',
    stop: 'Detener',
    stopHint:
      'Detiene a la IA (también: Ctrl+Alt+Esc o mover el mouse a la esquina de arriba a la izquierda)',
    stopKey: 'Ctrl+Alt+Esc',
    show: 'Ver chat',
    showHint: 'Pausa a la IA y muestra la ventana de Zinarix',
    pause: 'Pausar',
    pauseHint: 'Pausa a la IA para que uses tu compu (también: mover el mouse)',
    resume: 'Continuar',
    resumeHint: 'La IA sigue desde donde quedó la pantalla',
    pausedTitle: 'Zinarix Studio AI en pausa',
    pausedByUser: 'Pulsa Continuar cuando quieras que siga.',
    pausedTakeover: 'Moviste el mouse. Pulsa Continuar cuando quieras que siga.',
    waiting: 'Espera tu respuesta en el chat.',
  },
  en: {
    lang: 'en',
    title: 'Zinarix Studio AI navigating…',
    starting: 'Starting…',
    step: 'Step {n}: {what}',
    stop: 'Stop',
    stopHint: 'Stops the AI (or Ctrl+Alt+Esc, or move the mouse to the top-left corner)',
    stopKey: 'Ctrl+Alt+Esc',
    show: 'Show chat',
    showHint: 'Pauses the AI and shows the Zinarix window',
    pause: 'Pause',
    pauseHint: 'Pauses the AI so you can use your computer (moving the mouse does too)',
    resume: 'Continue',
    resumeHint: 'The AI goes on from what is on screen now',
    pausedTitle: 'Zinarix Studio AI is paused',
    pausedByUser: 'Press Continue when you want it to go on.',
    pausedTakeover: 'You moved the mouse. Press Continue when you want it to go on.',
    waiting: 'Waiting for your answer in the chat.',
  },
};

/**
 * The name the bar shows for the AI: the app's own name (its edition), with "AI" when the
 * name does not already say it ("Zinarix Studio" → "Zinarix Studio AI").
 */
export function aiName(productName: string): string {
  const name = productName.trim() || 'Zinarix Studio';
  return /\bAI\b/.test(name) ? name : `${name} AI`;
}

/** The bar's labels with the edition's name: "Zinarix Studio AI navegando…". */
export function barLabelsFor(lang: 'es' | 'en', productName: string): ComputerBarLabels {
  const name = aiName(productName);
  const base = BAR_LABELS[lang];
  return lang === 'en'
    ? { ...base, title: `${name} navigating…`, pausedTitle: `${name} is paused` }
    : { ...base, title: `${name} navegando…`, pausedTitle: `${name} en pausa` };
}

/** Note for the AI after a pause (the action it asked for is not carried out). */
export const PAUSE_NOTE =
  'The user paused you (they used the computer meanwhile) and has now pressed Continue. The screen may have changed, so this action was NOT carried out: take a new screenshot and go on from what you see.';

/** Platform pieces, swappable in tests. */
export interface ComputerModeDeps {
  /** Cursor in screen units; null = unknown (no takeover check). */
  cursor?: () => Promise<{ x: number; y: number } | null>;
  makeBar?: (run: ComputerControlRun) => BarHandle;
  registerStop?: (cb: () => void) => (() => void) | null;
  /** The bar's colors (the app's theme; default: dark). */
  look?: BarLook;
  /** The user asked for reduced motion in Zinarix. */
  reduceMotion?: boolean;
  /**
   * F6.2.3: says a change of the bar in the chat's window (screen readers). The bar itself
   * never takes the focus: it would take the keyboard from the program being controlled.
   */
  speak?: (text: string) => void;
}

/** What the run needs from the floating bar. */
export interface BarHandle {
  status(text: string): void;
  paused(on: boolean, takeover: boolean): void;
  /** The AI waits for the user (an approval, a question); off on its next action. */
  waiting?(on: boolean): void;
  destroy(): void;
}

/** The window the run minimizes (a BrowserWindow in the app). */
export interface RunWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  minimize(): void;
  restore(): void;
  show(): void;
  focus(): void;
}

export class ComputerControlRun implements ComputerRunHooks {
  private bar?: BarHandle;
  /** The Zinarix window is minimized by this run (to bring it back afterwards). */
  private hidden = false;
  private ended = false;
  private steps = 0;
  private lastStatus?: string;
  /** The bar says the AI waits for the user. */
  private waiting = false;
  /** Where the AI left the cursor after its last action (screen units). */
  private lastPos: { x: number; y: number } | null = null;
  private pauseWait?: { promise: Promise<void>; resolve: () => void };
  private unregister?: (() => void) | null;

  constructor(
    private readonly win: RunWindow,
    private readonly stop: () => void,
    private readonly labels: ComputerBarLabels = BAR_LABELS.es,
    private readonly deps: ComputerModeDeps = {},
  ) {}

  get isPaused(): boolean {
    return Boolean(this.pauseWait);
  }

  /** Before every computer_* action: waits out a pause, then the window out of the way. */
  async before(signal?: AbortSignal, looksOnly = false): Promise<string | undefined> {
    if (this.ended) return undefined;
    this.showBar();
    if (this.waiting) {
      this.waiting = false;
      this.bar?.waiting?.(false);
    }
    let note: string | undefined;
    // The user took the mouse since the AI's last action: pause until they say so.
    if (!this.pauseWait && this.lastPos && this.deps.cursor) {
      const now = await this.deps.cursor().catch(() => null);
      if (now && Math.hypot(now.x - this.lastPos.x, now.y - this.lastPos.y) > TAKEOVER_PX)
        this.pause(true);
    }
    if (this.pauseWait) {
      await Promise.race([
        this.pauseWait.promise,
        new Promise<void>((r) => {
          if (signal?.aborted) r();
          signal?.addEventListener('abort', () => r(), { once: true });
        }),
      ]);
      if (this.ended || signal?.aborted) return undefined;
      if (!looksOnly) note = PAUSE_NOTE;
    }
    if (!this.hidden && !this.win.isDestroyed() && !this.win.isMinimized()) {
      this.hidden = true;
      this.win.minimize();
      await sleep(HIDE_MS);
    }
    return note;
  }

  /** After an action with the mouse or keyboard: where the AI left the cursor. */
  async after(): Promise<void> {
    if (this.ended || !this.deps.cursor) return;
    this.lastPos = await this.deps.cursor().catch(() => null);
  }

  /** What the AI just did, on the bar. */
  status(text: string): void {
    this.steps++;
    this.lastStatus = this.labels.step.replace('{n}', String(this.steps)).replace('{what}', text);
    if (!this.pauseWait) this.bar?.status(this.lastStatus);
    this.deps.speak?.(this.lastStatus);
  }

  /** The AI waits for the user (an approval, a question): the window comes back. */
  needUser(): void {
    this.lastPos = null;
    if (!this.ended && !this.waiting) {
      this.waiting = true;
      this.bar?.waiting?.(true);
      this.deps.speak?.(this.labels.waiting);
    }
    this.reveal();
  }

  pause(takeover = false): void {
    if (this.ended || this.pauseWait) return;
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    this.pauseWait = { promise, resolve };
    this.bar?.paused(true, takeover);
    const l = this.labels;
    this.deps.speak?.(`${l.pausedTitle}. ${takeover ? l.pausedTakeover : l.pausedByUser}`);
  }

  resume(): void {
    const w = this.pauseWait;
    if (!w) return;
    this.pauseWait = undefined;
    // From here the cursor is where the user left it: that is the new reference.
    this.lastPos = null;
    this.bar?.paused(false, false);
    this.deps.speak?.(this.labels.title);
    w.resolve();
  }

  /** "Ver chat": the window comes back and the AI waits (it would minimize it again). */
  showChat(): void {
    this.pause(false);
    this.reveal();
  }

  /** Stop from the bar or the shortcut. */
  stopRun(): void {
    this.stop();
    this.end();
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.unregister?.();
    this.unregister = undefined;
    this.bar?.destroy();
    this.bar = undefined;
    this.pauseWait?.resolve();
    this.pauseWait = undefined;
    this.reveal();
  }

  private reveal(): void {
    if (!this.hidden) return;
    this.hidden = false;
    if (this.win.isDestroyed()) return;
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  private showBar(): void {
    if (this.bar) return;
    this.bar = (this.deps.makeBar ?? electronBar)(this);
    this.unregister = (this.deps.registerStop ?? registerGlobalStop)(() => this.stopRun());
  }

  /** Labels the bar shows for a pause state. */
  pausedTexts(on: boolean, takeover: boolean) {
    const l = this.labels;
    return on
      ? [l.pausedTitle, takeover ? l.pausedTakeover : l.pausedByUser, l.resume, l.resumeHint]
      : [l.title, this.lastStatus ?? l.starting, l.pause, l.pauseHint];
  }

  get barLabels(): ComputerBarLabels {
    return this.labels;
  }

  get barLook(): { look: BarLook; reduceMotion: boolean } {
    return {
      look: this.deps.look ?? BAR_LOOKS.dark,
      reduceMotion: this.deps.reduceMotion ?? false,
    };
  }
}

/** Ctrl+Alt+Esc stops the AI from any program (null = another run or app has it). */
function registerGlobalStop(cb: () => void): (() => void) | null {
  try {
    if (globalShortcut.isRegistered(STOP_ACCELERATOR)) return null;
    if (!globalShortcut.register(STOP_ACCELERATOR, cb)) return null;
    return () => globalShortcut.unregister(STOP_ACCELERATOR);
  } catch {
    return null;
  }
}

/**
 * The glowing border around the screen while the AI acts: a transparent window over the
 * whole main monitor that lets every click through and never takes the focus. It is kept
 * out of screenshots where the OS allows it (Windows 10 2004+, macOS); elsewhere it is only
 * a thin line, so the AI's view of the screen barely changes.
 */
function glowHtml(thin: boolean): string {
  const glow = thin
    ? ''
    : 'box-shadow:inset 0 0 18px 4px rgba(47,107,255,.55),inset 0 0 42px 6px rgba(139,61,255,.22);';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;pointer-events:none}
.edge{position:fixed;inset:0;box-sizing:border-box;border:${thin ? 2 : 3}px solid transparent;
 border-image:linear-gradient(135deg,#38e1ff,#2f6bff 45%,#8b3dff) 1;${glow}
 animation:g 2.4s ease-in-out infinite}
@keyframes g{50%{opacity:.55}}
@media (prefers-reduced-motion:reduce){.edge{animation:none}}
</style></head><body><div class="edge"></div></body></html>`;
}

interface GlowHandle {
  show(): void;
  hide(): void;
  destroy(): void;
}

function electronGlow(): GlowHandle | null {
  try {
    const { bounds } = screen.getPrimaryDisplay();
    const glow = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      show: false,
      hasShadow: false,
      enableLargerThanScreen: true,
      title: 'Zinarix',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
        spellcheck: false,
      },
    });
    glow.setAlwaysOnTop(true, 'screen-saver');
    // Clicks, the wheel and the AI's own input go to the programs below.
    glow.setIgnoreMouseEvents(true);
    glow.setContentProtection(true);
    if (process.platform === 'darwin')
      glow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    glow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    glow.webContents.on('will-navigate', (e) => e.preventDefault());
    let want = true;
    let ready = false;
    glow.once('ready-to-show', () => {
      ready = true;
      if (want && !glow.isDestroyed()) {
        glow.setBounds(bounds);
        glow.showInactive();
      }
    });
    const thin = process.platform !== 'win32' && process.platform !== 'darwin';
    void glow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(glowHtml(thin))}`);
    return {
      show: () => {
        want = true;
        if (ready && !glow.isDestroyed() && !glow.isVisible()) glow.showInactive();
      },
      hide: () => {
        want = false;
        if (!glow.isDestroyed()) glow.hide();
      },
      destroy: () => {
        if (!glow.isDestroyed()) glow.destroy();
      },
    };
  } catch {
    return null; // no border: the bar still says the AI is acting
  }
}

function electronBar(run: ComputerControlRun): BarHandle {
  // The border first, so the bar sits above it.
  const glow = electronGlow();
  const area = screen.getPrimaryDisplay().workArea;
  const w = Math.min(BAR_W, area.width - 20);
  const bar = new BrowserWindow({
    width: w,
    height: BAR_H,
    x: Math.round(area.x + (area.width - w) / 2),
    y: area.y + 10,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    hasShadow: !run.barLook.look.hc,
    title: 'Zinarix',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      spellcheck: false,
    },
  });
  bar.setAlwaysOnTop(true, 'screen-saver');
  // Out of the AI's screenshots (Windows 10 2004+ and macOS); elsewhere it shows as a box.
  bar.setContentProtection(true);
  bar.on('closed', () => glow?.destroy());
  bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  bar.webContents.on('will-navigate', (e) => e.preventDefault());
  bar.on('page-title-updated', (e, title) => {
    e.preventDefault();
    const m = /^zx:(stop|show|pause|resume):/.exec(title)?.[1];
    if (m === 'stop') run.stopRun();
    else if (m === 'show') run.showChat();
    else if (m === 'pause') run.pause(false);
    else if (m === 'resume') run.resume();
  });
  bar.once('ready-to-show', () => bar.showInactive());
  void bar.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(barHtml(run.barLabels, run.barLook.look, run.barLook.reduceMotion))}`,
  );
  const js = (code: string) => {
    if (bar.isDestroyed()) return;
    void bar.webContents.executeJavaScript(code).catch(() => undefined);
  };
  return {
    status: (text) => js(`window.zxStatus && window.zxStatus(${JSON.stringify(text)})`),
    paused: (on, takeover) => {
      // The border only while the AI is acting: off during a pause.
      if (on) glow?.hide();
      else glow?.show();
      js(
        `window.zxPaused && window.zxPaused(${JSON.stringify(on)}, ${run
          .pausedTexts(on, takeover)
          .map((s) => JSON.stringify(s))
          .join(', ')}, ${JSON.stringify(takeover)})`,
      );
    },
    waiting: (on) =>
      js(
        `window.zxWaiting && window.zxWaiting(${JSON.stringify(on)}, ${JSON.stringify(
          on ? run.barLabels.waiting : run.pausedTexts(false, false)[1],
        )})`,
      ),
    destroy: () => {
      glow?.destroy();
      if (bar.isDestroyed()) return;
      // The run is already over: the bar takes no more clicks and fades out (150 ms) first.
      bar.setIgnoreMouseEvents(true);
      js('window.zxLeave && window.zxLeave()');
      setTimeout(() => {
        if (!bar.isDestroyed()) bar.destroy();
      }, BAR_LEAVE_MS);
    },
  };
}
