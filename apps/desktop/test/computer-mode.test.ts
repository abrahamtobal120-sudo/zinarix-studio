import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage, ToolDefinition } from '@omni/shared';
import type { ChatEventView, ToolDecision } from '../src/shared/api.js';
import { Agent } from '../src/main/agent.js';
import { Workspace } from '../src/main/workspace.js';
import {
  COMPUTER_MODE_NOTE,
  computerPreview,
  riskyOpen,
  type ComputerRunHooks,
  type ComputerService,
} from '../src/main/computer/computerTools.js';
import {
  BAR_LABELS,
  BAR_LOOKS,
  barAppearance,
  barHtml,
  ComputerControlRun,
  type BarLook,
} from '../src/main/computer/computerMode.js';
import { LOGO_SVG } from '../src/main/zinarixLogo.js';
import { THEME_IDS } from '../src/shared/api.js';

/** "Controlar la compu": the chat switch, with the real agent loop and a fake computer. */

type Call = { name: string; args: Record<string, unknown> };

function fakeCore(steps: Call[][]) {
  let step = 0;
  let n = 0;
  return {
    async *stream(_req: { tools?: ToolDefinition[]; messages: ChatMessage[] }) {
      for (const c of steps[step++] ?? [])
        yield { type: 'tool_call', id: `c${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'done', stopReason: 'stop' };
    },
  } as unknown as OmniCore;
}

function fakeComputer(log: string[]): ComputerService {
  return {
    unavailable: async () => null,
    screenshot: async () => ({ mediaType: 'image/jpeg', data: 'AAAA', width: 1280, height: 720 }),
    cursor: async () => ({ x: 500, y: 500 }),
    move: async (x, y) => void log.push(`move ${x},${y}`),
    click: async (x, y) => void log.push(`click ${x},${y}`),
    drag: async () => void log.push('drag'),
    scroll: async () => void log.push('scroll'),
    type: async (t) => void log.push(`type ${t}`),
    keys: async (c) => void log.push(`keys ${[...c.mods, c.key].join('+')}`),
    zoom: async (x, y, w, h) => (
      log.push(`zoom ${x},${y} ${w}x${h}`),
      { mediaType: 'image/png', data: 'BBBB', width: w * 2, height: h * 2 }
    ),
    open: async (t) =>
      void log.push(
        `open ${t.kind}:${t.kind === 'url' ? t.url : t.kind === 'file' ? t.path : t.name}`,
      ),
    windows: async () => [
      { id: '1', app: 'notepad', title: 'Sin título: Bloc de notas' },
      { id: '2', app: 'EXCEL', title: 'Ventas.xlsx - Excel' },
    ],
    focus: async (id) => (log.push(`focus ${id}`), true),
  };
}

function hooks(log: string[]): ComputerRunHooks {
  return {
    before: async () => void log.push('before'),
    after: async () => void log.push('after'),
    status: (t) => void log.push(`status ${t}`),
    needUser: () => void log.push('needUser'),
    end: () => void log.push('end'),
  };
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zx-computer-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function setup() {
  const log: string[] = [];
  const workspace = new Workspace(root);
  let core = fakeCore([]);
  const agent = new Agent(
    {
      // Each run plays the steps given to `turn`.
      stream: (req: never) => (core as unknown as { stream: (r: never) => unknown }).stream(req),
    } as unknown as OmniCore,
    () => workspace,
  );
  agent.userKitRoot = null;
  agent.computer = fakeComputer(log);
  const turn = async (calls: Call[], computer?: ComputerRunHooks) => {
    core = fakeCore([calls, []]);
    const asked: string[] = [];
    const events: ChatEventView[] = [];
    await agent.run({
      conversationId: 'conv',
      userMessage: { role: 'user', content: 'go' },
      fallbackHistory: [],
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
      ask: (id): Promise<ToolDecision> => {
        asked.push(id);
        return Promise.resolve('approve');
      },
      ...(computer ? { computer } : {}),
    });
    const results = events.flatMap((e) => (e.type === 'tool_result' ? [e] : []));
    return { asked, results };
  };
  return { log, turn, agent };
}

const click = { name: 'computer_click', args: { x: 100, y: 200 } };
const shot = { name: 'computer_screenshot', args: {} };

describe('Controlar la compu (chat switch)', () => {
  it('without the switch, seeing the screen and controlling it are approved', async () => {
    const { turn, log } = setup();
    const r = await turn([shot, click]);
    expect(r.asked).toHaveLength(2);
    expect(log).toContain('click 100,200');
  });

  it('with the switch on, acts without asking and reports each action', async () => {
    const { turn, log } = setup();
    const h: string[] = [];
    const r = await turn(
      [shot, click, { name: 'computer_type', args: { text: 'hola' } }],
      hooks(h),
    );
    expect(r.asked).toEqual([]);
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(log).toEqual(['click 100,200', 'type hola']);
    // The window gets out of the way before every action, and the bar shows what was done.
    expect(h.filter((x) => x === 'before')).toHaveLength(3);
    expect(h).toContain('status clic en 100,200');
    expect(h.indexOf('before')).toBeLessThan(h.indexOf('status pantalla capturada'));
  });

  it('still asks for delicate shortcuts', async () => {
    const { turn, log } = setup();
    const r = await turn([{ name: 'computer_key', args: { keys: 'alt+f4' } }], hooks([]));
    expect(r.asked).toHaveLength(1);
    expect(log).toEqual(['keys alt+f4']);
  });

  it('turning the switch off asks again', async () => {
    const { turn } = setup();
    expect((await turn([click], hooks([]))).asked).toEqual([]);
    expect((await turn([click])).asked).toHaveLength(1);
  });

  it('after a pause the old action is not carried out, and the bar learns where the mouse is', async () => {
    const { turn, log } = setup();
    const h: string[] = [];
    let first = true;
    const paused: ComputerRunHooks = {
      ...hooks(h),
      before: async (_s, looks) => {
        h.push(`before${looks ? ' looks' : ''}`);
        if (first && !looks) {
          first = false;
          return 'paused note';
        }
        return undefined;
      },
    };
    const r = await turn([click, shot, click], paused);
    expect(r.results[0]).toMatchObject({ ok: false });
    expect(log).toEqual(['click 100,200']);
    expect(h).toEqual([
      'before',
      'before looks',
      'status pantalla capturada',
      'before',
      'after',
      'status clic en 100,200',
    ]);
  });

  it('tells the model the switch is on and what is off limits', () => {
    expect(COMPUTER_MODE_NOTE).toMatch(/Controlar la compu/);
    expect(COMPUTER_MODE_NOTE).toMatch(/never click it/);
    expect(COMPUTER_MODE_NOTE).toMatch(/passwords/);
  });
});

describe('D4: consoles and outside text always ask', () => {
  const open = (target: string) => ({ name: 'computer_open', args: { target } });

  it('opening an ordinary program does not ask with the switch on', async () => {
    const { turn, log } = setup();
    const r = await turn([open('notepad'), open('https://example.com')], hooks([]));
    expect(r.asked).toEqual([]);
    expect(log).toEqual(['open app:notepad', 'open url:https://example.com']);
  });

  it('opening a terminal or the Run dialog asks every time, also with the switch on', async () => {
    const { turn, log } = setup();
    const calls = [
      open('cmd'),
      open('PowerShell'),
      open('wt.exe'),
      open('Windows Terminal'),
      { name: 'computer_key', args: { keys: 'win+r' } },
    ];
    const r = await turn(calls, hooks([]));
    expect(r.asked).toHaveLength(5);
    // Approving once does not unlock the next one.
    const again = await turn([open('cmd')], hooks([]));
    expect(again.asked).toHaveLength(1);
    expect(log.filter((l) => l.startsWith('open app:'))).toHaveLength(5);
  });

  it('after the model read outside text, opening anything asks; clicks do not', async () => {
    const { turn, agent } = setup();
    await turn([shot], hooks([]));
    const sessions = (agent as unknown as { sessions: Map<string, { external?: boolean }> })
      .sessions;
    sessions.get('conv')!.external = true;
    const r = await turn([open('notepad'), click], hooks([]));
    expect(r.asked).toHaveLength(1);
  });

  it('the card says why and offers no "always"', () => {
    const p = computerPreview('computer_open', { target: 'cmd' });
    expect(p.allowKey).toBeUndefined();
    expect(p.warning).toMatch(/terminal o consola/);
    expect(computerPreview('computer_open', { target: 'notepad' }).allowKey).toBeDefined();
    const ext = computerPreview('computer_open', { target: 'notepad' }, { external: true });
    expect(ext.allowKey).toBeUndefined();
    expect(ext.warning).toMatch(/contenido externo/);
    expect(riskyOpen({ kind: 'app', name: 'Excel' })).toBeNull();
    expect(riskyOpen({ kind: 'app', name: 'pwsh' })).not.toBeNull();
  });
});

describe('Controlar la compu: the bar wears the theme', () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x! + 0.05) / (y! + 0.05);
  };

  it('every color of barHtml comes from look', () => {
    for (const id of THEME_IDS) {
      const look: BarLook = BAR_LOOKS[id];
      const html = barHtml(BAR_LABELS.es, look, false).replace(LOGO_SVG, '');
      const allowed = new Set(Object.values(look).filter((v) => typeof v === 'string'));
      const hexes = html.match(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi) ?? [];
      expect(hexes.length).toBeGreaterThan(0);
      for (const h of hexes) expect(allowed, `${id}: ${h}`).toContain(h);
      expect(html).not.toMatch(/\b(?:rgba?|hsla?|oklch)\(/);
      if (look.hc) expect(html).not.toMatch(/box-shadow:inset/);
    }
  });

  it('text and buttons reach 4.5:1 in the 10 themes', () => {
    for (const id of THEME_IDS) {
      const l = BAR_LOOKS[id];
      for (const [fg, bg, what] of [
        [l.fg, l.bg, 'text'],
        [l.fgDim, l.bg, 'step'],
        [l.warn, l.bg, 'paused title'],
        [l.bg, l.danger, 'Stop'],
        [l.accentFg, l.accent, 'Continue'],
      ] as const)
        expect(ratio(fg, bg), `${id} ${what}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(l.border, l.bg), `${id} border`).toBeGreaterThanOrEqual(3);
      expect(ratio(l.focus, l.bg), `${id} focus`).toBeGreaterThanOrEqual(3);
    }
  });

  it('takes the saved theme, high contrast from the system and reduced motion', () => {
    const p = { followSystemContrast: true, reduceMotion: 'system' as const };
    expect(barAppearance('light', p, false)).toEqual({
      look: BAR_LOOKS.light,
      reduceMotion: false,
    });
    expect(barAppearance('hc-dark', p, false).look).toBe(BAR_LOOKS['hc-dark']);
    expect(barAppearance('github-light', p, true).look).toBe(BAR_LOOKS['hc-light']);
    expect(barAppearance('nord', p, true).look).toBe(BAR_LOOKS['hc-dark']);
    expect(barAppearance('nord', { ...p, followSystemContrast: false }, true).look).toBe(
      BAR_LOOKS.nord,
    );
    expect(barAppearance(undefined, { ...p, reduceMotion: 'on' }, false)).toEqual({
      look: BAR_LOOKS.dark,
      reduceMotion: true,
    });
    expect(barHtml(BAR_LABELS.es, BAR_LOOKS.light, false)).toContain('--bg:#ffffff');
    expect(barHtml(BAR_LABELS.es, BAR_LOOKS['hc-dark'], false)).toContain('--accent:#ffd400');
  });

  it('three named buttons with icons, a live step line and the stop shortcut', () => {
    const html = barHtml(BAR_LABELS.en, BAR_LOOKS.dark, false);
    expect(html).toContain('<html lang="en">');
    expect(html).toMatch(/<span id="st" role="status" aria-live="polite">Starting…<\/span>/);
    for (const id of ['pause', 'show', 'stop'])
      expect(html).toMatch(new RegExp(`<button id="${id}"[^>]*><svg class="ic`));
    expect(html).toMatch(/<button id="stop"[^>]*aria-keyshortcuts="Control\+Alt\+Escape"/);
    expect(html).toContain('<kbd>Ctrl+Alt+Esc</kbd>');
    expect(html).toMatch(/min-height:30px/);
    // The beat of the dot stops with reduced motion (the app's switch and the system's).
    expect(html).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^@]*\.dot\{animation:none\}/);
    expect(html).toContain('html.rm .dot{animation:none}');
    expect(barHtml(BAR_LABELS.es, BAR_LOOKS.dark, true)).toContain('<html lang="es" class="rm">');
  });
});

describe('Controlar la compu: the bar moves (F5.3.5)', () => {
  const html = barHtml(BAR_LABELS.es, BAR_LOOKS.dark, false);

  it('enters sliding 8px down with a fade, leaves with a fade, cross-fades the step', () => {
    expect(html).toContain('--dy:8px');
    expect(html).toMatch(/\.bar\{[^}]*animation:enter 220ms var\(--ease-enter\) both\}/);
    expect(html).toContain(
      '@keyframes enter{from{opacity:0;transform:translateY(calc(-1 * var(--dy)))}}',
    );
    expect(html).toMatch(/\.leaving \.bar\{animation:leave 150ms var\(--ease-exit\) forwards\}/);
    expect(html).toContain('@keyframes leave{to{opacity:0}}');
    expect(html).toContain('.fresh{animation:fadein 140ms var(--ease-enter)}');
    expect(html).toMatch(/\.old\{[^}]*animation:fadeout 140ms/);
    // The old text that fades out is not read twice.
    expect(html).toContain("old.setAttribute('aria-hidden','true')");
    expect(html).toContain('window.zxLeave=');
  });

  it('acting, waiting and paused differ in shape, not only in color', () => {
    // Acting: a round dot that beats.
    expect(html).toMatch(/\.dot\{[^}]*border-radius:50%[^}]*animation:p 1\.4s/);
    // Waiting for the user: a still, hollow ring.
    expect(html).toMatch(
      /\.waiting \.dot\{background:var\(--bg\);border:2px solid var\(--accent\)[^}]*animation:none\}/,
    );
    // Paused: two still bars.
    expect(html).toMatch(
      /\.paused \.dot\{[^}]*border-radius:1px[^}]*linear-gradient\(90deg,var\(--warn\) 0 35%,transparent 35% 65%,var\(--warn\) 65%\)[^}]*animation:none\}/,
    );
  });

  it('a pause because the user took the mouse nudges Continue once', () => {
    expect(html).toMatch(
      /#pause\.nudge::after\{[^}]*animation:nudge 360ms var\(--ease-spring\) 2 both\}/,
    );
    expect(html).toContain("if(on&&takeover)replay(b,'nudge')");
  });

  it('with reduced motion only fades are left', () => {
    expect(html).toContain('html.rm{--dy:0px;--hs:1}');
    expect(html).toContain('@media (prefers-reduced-motion:reduce){:root{--dy:0px;--hs:1}');
    // Every keyframe moves only opacity, or transform through --dy / --hs (0 and 1 when reduced).
    for (const k of html.match(/@keyframes [a-z]+\{.*?\}\}/g) ?? []) {
      const props = [...k.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
      expect(
        props.every((p) => p === 'opacity' || p === 'transform'),
        k,
      ).toBe(true);
      for (const t of k.match(/transform:[^;}]*/g) ?? [])
        expect(t).toMatch(/var\(--(dy|hs)\)|scale\(1\)$/);
    }
  });

  it('the bar learns when the AI waits for the user, until its next action', async () => {
    const log: string[] = [];
    const win = {
      isDestroyed: () => false,
      isMinimized: () => false,
      minimize: () => undefined,
      restore: () => undefined,
      show: () => undefined,
      focus: () => undefined,
    };
    const run = new ComputerControlRun(win, () => undefined, BAR_LABELS.es, {
      makeBar: () => ({
        status: () => undefined,
        paused: () => undefined,
        waiting: (on) => void log.push(`waiting ${on}`),
        destroy: () => void log.push('destroyed'),
      }),
      registerStop: () => null,
    });
    await run.before(undefined, true);
    run.needUser();
    run.needUser();
    expect(log).toEqual(['waiting true']);
    await run.before(undefined, true);
    expect(log).toEqual(['waiting true', 'waiting false']);
    run.end();
    expect(log.at(-1)).toBe('destroyed');
    expect(BAR_LABELS.en.waiting).toMatch(/Waiting/);
  });
});
