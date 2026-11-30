// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  capture,
  cleanSize,
  defaultLayout,
  EDITOR_MIN_BESIDE_PANEL,
  keepArrangements,
  LAYOUT_VERSION,
  migrateLayout,
  panelSideWidth,
  PRESETS,
  PRESETS_VERSION,
  resetSpace,
  setSize,
  shellSizes,
  type ShellInput,
  SIDE_VIEWS,
  SPACES,
  switchSpace,
  type Arrangement,
} from '../src/shared/layout';
import {
  focusRegion,
  focusRegionById,
  focusStudioRegion,
  regionOf,
  trackRegionFocus,
} from '../src/renderer/layout/regions';

const right: Arrangement = {
  sidebar: 'git',
  panelOpen: true,
  panelPosition: 'right',
  chatOpen: false,
  studio: false,
};

describe('migrateLayout', () => {
  it('nothing saved → presets, starting in Código', () => {
    const m = migrateLayout(null);
    expect(m.from).toBe(0);
    expect(m.presetsChanged).toBe(false);
    expect(m.layout).toEqual(defaultLayout());
    expect(m.layout.space).toBe('code');
  });

  it('v1 (the loose localStorage keys) keeps the dragged sizes', () => {
    const m = migrateLayout(null, { side: '312', chat: '540', panel: '300' });
    expect(m.from).toBe(1);
    expect(m.layout.version).toBe(LAYOUT_VERSION);
    expect(m.layout.sizes).toEqual({ side: 312, chat: 540, panel: 300, panelSide: null });
    expect(m.layout.spaces).toEqual(defaultLayout().spaces);
  });

  it('v1 values the old code ignored are ignored here too', () => {
    // Before Fase 17 App.tsx only used side >= 160, chat >= 280, panel >= 100.
    const m = migrateLayout(null, { side: '20', chat: 'abc', panel: '' });
    expect(m.from).toBe(0);
    expect(m.layout.sizes).toEqual({ side: null, chat: null, panel: null, panelSide: null });
  });

  it('a v2 layout survives a save/load round trip', () => {
    let l = defaultLayout();
    l = switchSpace(l, right, 'video').layout;
    l = setSize(l, 'panelSide', 500);
    l = { ...l, zen: true, density: 'compact' };
    const back = migrateLayout(JSON.parse(JSON.stringify(l)));
    expect(back.layout).toEqual(l);
    expect(back.from).toBe(2);
    expect(back.presetsChanged).toBe(false);
  });

  it('a broken field falls back to its preset and keeps the rest', () => {
    const raw = {
      version: 2,
      presets: PRESETS_VERSION,
      space: 'nope',
      spaces: {
        code: { ...right, sidebar: 'not-a-view', panelPosition: 'left' },
        video: 'garbage',
      },
      sizes: { side: -5, chat: 'wide', panel: 99999, panelSide: Number.NaN },
      zen: 'yes',
      density: 'tiny',
    };
    const { layout } = migrateLayout(raw);
    expect(layout.space).toBe('code');
    expect(layout.spaces.code).toEqual({ ...right, sidebar: 'explorer', panelPosition: 'bottom' });
    expect(layout.spaces.video).toEqual(PRESETS.video);
    expect(layout.sizes).toEqual({ side: null, chat: null, panel: 4000, panelSide: null });
    expect(layout.zen).toBe(false);
    expect(layout.density).toBe('comfortable');
  });

  it('a closed side bar (null) is kept, not replaced by the preset', () => {
    const l = defaultLayout();
    l.spaces.code = { ...l.spaces.code, sidebar: null };
    expect(migrateLayout(JSON.parse(JSON.stringify(l))).layout.spaces.code.sidebar).toBeNull();
  });

  it('a layout from a newer Zinarix keeps what this version knows', () => {
    const raw = {
      ...JSON.parse(JSON.stringify(defaultLayout())),
      version: 7,
      space: 'cloud',
      futureThing: { a: 1 },
    };
    const m = migrateLayout(raw);
    expect(m.from).toBe(7);
    expect(m.layout.version).toBe(LAYOUT_VERSION);
    expect(m.layout.space).toBe('cloud');
  });

  it('never throws on junk', () => {
    for (const junk of [undefined, 42, 'x', [], [1, 2], { version: 2, spaces: null, sizes: 3 }])
      expect(() => migrateLayout(junk)).not.toThrow();
  });
});

describe('stability: the layout never changes by itself', () => {
  it('older presets → notice, arrangements untouched', () => {
    const saved = { ...defaultLayout(), presets: PRESETS_VERSION - 1 };
    saved.spaces.code = { ...right };
    const m = migrateLayout(JSON.parse(JSON.stringify(saved)));
    expect(m.presetsChanged).toBe(true);
    expect(m.layout.spaces.code).toEqual(right);
  });

  it('"Mantener la mía" clears the notice and keeps them', () => {
    const l = { ...defaultLayout(), presets: 0 };
    l.spaces.code = { ...right };
    const kept = keepArrangements(l);
    expect(kept.presets).toBe(PRESETS_VERSION);
    expect(kept.spaces.code).toEqual(right);
  });

  it('"Restablecer todo" applies the current presets', () => {
    const l = { ...defaultLayout(), presets: 0 };
    l.spaces.code = { ...right };
    const r = resetSpace(l, 'all');
    expect(r.presets).toBe(PRESETS_VERSION);
    expect(r.spaces).toEqual(defaultLayout().spaces);
  });
});

describe('workspaces', () => {
  it('each preset uses a real side view', () => {
    for (const id of SPACES) {
      const s = PRESETS[id].sidebar;
      if (s !== null) expect(SIDE_VIEWS).toContain(s);
    }
  });

  it('switching keeps what was on screen for the workspace it leaves', () => {
    const l = defaultLayout();
    const a = switchSpace(l, right, 'design');
    expect(a.layout.space).toBe('design');
    expect(a.layout.spaces.code).toEqual(right);
    expect(a.show).toEqual(PRESETS.design);
    const b = switchSpace(a.layout, a.show, 'code');
    expect(b.show).toEqual(right);
  });

  it('the arrangement returned is a copy', () => {
    const { layout, show } = switchSpace(defaultLayout(), PRESETS.code, 'video');
    show.chatOpen = false;
    expect(layout.spaces.video.chatOpen).toBe(true);
  });

  it('capture returns the same object when nothing changed', () => {
    const l = defaultLayout();
    expect(capture(l, { ...PRESETS.code })).toBe(l);
    expect(capture(l, right)).not.toBe(l);
  });

  it('reset puts one workspace back and leaves the others', () => {
    let l = switchSpace(defaultLayout(), right, 'design').layout;
    l = capture(l, { ...right, sidebar: 'mail' });
    const r = resetSpace(l, 'design');
    expect(r.spaces.design).toEqual(PRESETS.design);
    expect(r.spaces.code).toEqual(right);
  });
});

describe('sizes', () => {
  it('cleanSize clamps to the limits and rejects junk', () => {
    expect(cleanSize('side', 100)).toBeNull();
    expect(cleanSize('side', 5000)).toBe(900);
    expect(cleanSize('chat', 300.6)).toBe(301);
    expect(cleanSize('panel', Infinity)).toBeNull();
    expect(cleanSize('panel', '250')).toBe(250);
  });

  it('setSize returns the same layout for no change or a bad value', () => {
    const l = setSize(defaultLayout(), 'side', 300);
    expect(setSize(l, 'side', 300)).toBe(l);
    expect(setSize(l, 'side', 10)).toBe(l);
    expect(setSize(l, 'side', 320).sizes.side).toBe(320);
  });

  it('a panel at the right leaves the editor its room', () => {
    expect(panelSideWidth(500, 1200)).toBe(500);
    expect(panelSideWidth(2000, 1200)).toBe(1200 - EDITOR_MIN_BESIDE_PANEL);
    expect(panelSideWidth(null, 1000)).toBe(400);
    // A tiny window: the panel keeps its minimum even if the editor gets squeezed.
    expect(panelSideWidth(500, 300)).toBe(200);
  });
});

// Rediseño F3.1.1: the named areas and F6 / Shift+F6 between them.
describe('regions', () => {
  const shell = (opts: { side?: boolean; panel?: boolean; chat?: boolean } = {}) => {
    document.body.innerHTML = `
      <header class="titlebar" aria-label="Title bar"><button id="menu">File</button></header>
      <div class="main-row">
        <nav class="activity-bar" aria-label="Activity bar"><button id="act">Explorer</button></nav>
        <aside data-region="side" aria-label="Side bar" ${opts.side === false ? 'style="display:none"' : ''}>
          <button id="side1">a</button><button id="side2">b</button>
        </aside>
        <main data-region="editor" aria-label="Editor">
          <button id="tab" disabled>x</button><button id="tab2">tab</button>
          <section data-region="panel" aria-label="Bottom panel" ${opts.panel === false ? 'hidden' : ''}>
            <button id="term">terminal</button>
          </section>
        </main>
        <aside data-region="chat" aria-label="Chat" ${opts.chat === false ? 'style="display:none"' : ''}>
          <textarea id="msg"></textarea>
        </aside>
      </div>
      <footer class="status-bar"><span>no controls</span></footer>`;
    trackRegionFocus();
  };
  const at = () => regionOf(document.activeElement);

  it('F6 goes activity → side → editor → panel → chat → status, and wraps', () => {
    shell();
    const seen = [1, 2, 3, 4, 5, 6, 7].map(() => focusRegion(1));
    expect(seen).toEqual(['activity', 'side', 'editor', 'panel', 'chat', 'status', 'activity']);
    expect(document.activeElement?.id).toBe('act');
  });

  it('Shift+F6 goes backwards; from nowhere it starts at the last area', () => {
    shell();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(focusRegion(-1)).toBe('status');
    expect(focusRegion(-1)).toBe('chat');
    expect(focusRegion(-1)).toBe('panel');
  });

  it('skips hidden areas', () => {
    shell({ side: false, panel: false, chat: false });
    expect([1, 2, 3, 4].map(() => focusRegion(1))).toEqual([
      'activity',
      'editor',
      'status',
      'activity',
    ]);
  });

  it('lands on the first control (not one of a nested area, nor a disabled one)', () => {
    shell();
    focusRegionById('editor');
    expect(document.activeElement?.id).toBe('tab2');
    expect(at()).toBe('editor');
    document.getElementById('term')!.focus();
    expect(at()).toBe('panel');
  });

  it('the chat starts at its message box, not at its tabs (F6.5.2)', () => {
    shell();
    const chat = document.querySelector('[data-region="chat"]')!;
    chat.insertAdjacentHTML('afterbegin', '<button id="chatTab">Chat 1</button>');
    document.getElementById('msg')!.setAttribute('data-chat-input', '');
    expect(focusRegionById('chat')).toBe(true);
    expect(document.activeElement?.id).toBe('msg');
    // Once the focus was elsewhere in the chat, F6 goes back there.
    document.getElementById('chatTab')!.focus();
    document.getElementById('act')!.focus();
    focusRegionById('chat');
    expect(document.activeElement?.id).toBe('chatTab');
  });

  it('with Video Studio open, F6 goes through its areas and starts the timeline at its clips (F6.5.2)', () => {
    shell();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div class="vs-root vs-in">
        <header class="vs-top"><button id="file">Archivo</button></header>
        <div class="vs-main"><div class="vs-left"><button id="import">Importar</button></div>
          <section class="vs-center"><button id="play">Reproducir</button></section>
          <section class="vs-right"><input id="vol" /></section></div>
        <section class="vs-bottom"><button id="split">Dividir</button>
          <div class="vs-clip" tabindex="-1" id="c0"></div><div class="vs-clip" tabindex="0" id="c1"></div></section>
      </div>`,
    );
    const seen = [1, 2, 3, 4, 5, 6].map(() => {
      focusRegion(1);
      return document.activeElement?.id;
    });
    expect(seen).toEqual(['file', 'import', 'play', 'vol', 'c1', 'file']);
    focusRegion(-1);
    expect(document.activeElement?.id).toBe('c1');
    // Back in an area, the focus returns where it was.
    document.getElementById('split')!.focus();
    focusRegion(1);
    focusRegion(-1);
    expect(document.activeElement?.id).toBe('split');
    document.querySelector('.vs-root')!.classList.remove('vs-in');
    expect(focusStudioRegion(1)).toBe(false);
  });

  it('an area without controls gets the focus itself', () => {
    shell();
    expect(focusRegionById('status')).toBe(true);
    expect(document.activeElement?.className).toBe('status-bar');
  });

  // Rediseño F3.1.1b: a screen reader lists seven named areas.
  it('every one of the seven areas of the shell carries a name', () => {
    const src = (f: string) => readFileSync(join(__dirname, '../src/renderer', f), 'utf8');
    const named = (code: string, tag: string) =>
      [...code.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].filter((m) =>
        m[0].includes('aria-label='),
      ).length;
    const app = src('App.tsx');
    expect(named(src('layout/TitleBar.tsx'), 'header')).toBe(1);
    expect(named(src('layout/ActivityBar.tsx'), 'nav')).toBe(1);
    expect(named(app, 'aside')).toBe(2); // side bar and chat
    expect(named(app, 'main')).toBe(1);
    expect(named(app, 'section')).toBe(1); // bottom panel
    expect(named(src('layout/StatusBar.tsx'), 'footer')).toBe(1);
  });

  it('comes back to the control that last had the focus in an area', () => {
    shell();
    document.getElementById('side2')!.focus();
    focusRegion(1);
    expect(at()).toBe('editor');
    focusRegion(-1);
    expect(document.activeElement?.id).toBe('side2');
  });
});

// Rediseño F3.1.2: the column sizes moved out of App.tsx keep every number.
describe('shellSizes', () => {
  const base = (winW: number, winH: number): ShellInput => ({
    winW,
    winH,
    sideW: 250,
    chatW: 500,
    panelH: 260,
    panelSideW: null,
    side: true,
    chat: true,
    chatSplit: false,
    chatList: false,
    zen: false,
  });

  it('1024 px: the side bar gives way so the editor keeps its room', () => {
    expect(shellSizes(base(1024, 728))).toEqual({
      sideHi: 216,
      sideShown: 216,
      chatLo: 280,
      chatHi: 600,
      chatShownW: 500,
      panelMax: 548,
      panelShownH: 260,
      centerW: 260,
      panelSideShown: 200,
    });
  });

  it('1440 px: the dragged sizes fit as they are', () => {
    expect(shellSizes(base(1440, 900))).toEqual({
      sideHi: 632,
      sideShown: 250,
      chatLo: 280,
      chatHi: 900,
      chatShownW: 500,
      panelMax: 720,
      panelShownH: 260,
      centerW: 642,
      panelSideShown: 257,
    });
  });

  it('2560 px: the limits stop at their maximum', () => {
    expect(shellSizes(base(2560, 1440))).toEqual({
      sideHi: 900,
      sideShown: 250,
      chatLo: 280,
      chatHi: 900,
      chatShownW: 500,
      panelMax: 1260,
      panelShownH: 260,
      centerW: 1762,
      panelSideShown: 705,
    });
  });

  it('matches the formula App.tsx used before, for every combination', () => {
    // The code as it was in App.tsx (with CENTER_MIN 360, PANEL_ROOM 180, PANEL_MIN 100).
    const before = (i: ShellInput) => {
      const room = i.winW - 48 - 360;
      const chatMin = (i.chatSplit ? 620 : 280) + (i.chatList ? 230 : 0);
      const sideHi = Math.max(
        160,
        Math.min(900, room - (i.chat ? Math.min(i.chatW, chatMin + 120) : 0)),
      );
      const sideShown = i.side ? Math.max(160, Math.min(i.sideW, sideHi)) : 0;
      const chatHi = Math.max(
        280,
        Math.min(i.chatSplit ? 1600 : 900, i.winW - 48 - sideShown - 160),
      );
      const chatLo = Math.min(chatMin, chatHi);
      const chatShownW = Math.min(chatHi, Math.max(chatLo, i.chatW));
      const panelMax = Math.max(100, i.winH - 180);
      const panelShownH = Math.max(100, Math.min(i.panelH, panelMax));
      const centerW = i.winW - (i.zen ? 0 : 48) - sideShown - (i.chat ? chatShownW : 0);
      const panelSideShown = panelSideWidth(i.panelSideW, centerW);
      return {
        sideHi,
        sideShown,
        chatLo,
        chatHi,
        chatShownW,
        panelMax,
        panelShownH,
        centerW,
        panelSideShown,
      };
    };
    const flags = [false, true];
    for (const winW of [800, 1024, 1366, 1440, 1920, 2560])
      for (const sideW of [160, 300, 900])
        for (const chatW of [280, 640, 1400])
          for (const side of flags)
            for (const chat of flags)
              for (const chatSplit of flags)
                for (const chatList of flags)
                  for (const zen of flags) {
                    const i: ShellInput = {
                      ...base(winW, 728),
                      sideW,
                      chatW,
                      panelH: 900,
                      panelSideW: sideW * 2,
                      side,
                      chat,
                      chatSplit,
                      chatList,
                      zen,
                    };
                    expect(shellSizes(i)).toEqual(before(i));
                  }
  });
});
