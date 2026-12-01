// @vitest-environment jsdom
// Rediseño F7.4.6: experimental flags. The registry, isFlagOn (developer mode off → the default,
// always), what is saved in prefs.flags, and the first two consumers: withViewTransition
// (viewTransitions) and the block fade of the chat while streaming (chatBlockFade).
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/renderer/store', () => ({
  getEditor: () => null,
  setState: () => {},
  toast: () => {},
}));
vi.mock('../src/renderer/components/Terminal', () => ({ runInTerminal: async () => {} }));
vi.mock('../src/renderer/highlight', () => ({ useCodeTokens: () => null }));
vi.mock('../src/renderer/confirm', () => ({ confirmDialog: async () => false }));
vi.mock('../src/renderer/links', () => ({ openLink: () => {} }));

import {
  FLAGS,
  FLAG_IDS,
  changedFlags,
  isFlagOn,
  withFlag,
  type FlagId,
  type FlagPrefs,
} from '../src/shared/flags';
import { DEFAULT_PREFS } from '../src/shared/api';
import { uiPrefsShape } from '../src/main/prefsSchema';
import { bindFlagPrefs, flagOn } from '../src/renderer/flagSource';
import { withViewTransition } from '../src/renderer/motion';
import { Markdown } from '../src/renderer/components/Markdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let prefs: FlagPrefs;
bindFlagPrefs(() => prefs);

afterEach(() => {
  prefs = undefined;
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

describe('the registry', () => {
  it('starts with the three flags of the redesign', () => {
    expect(FLAG_IDS).toEqual(['viewTransitions', 'chatBlockFade', 'perfOverlay']);
    expect(FLAGS.viewTransitions.default).toBe(true);
    expect(FLAGS.chatBlockFade.default).toBe(true);
    expect(FLAGS.perfOverlay.default).toBe(false);
  });

  it('every flag has its texts in both languages and fits the limits of prefs.flags', () => {
    expect(FLAG_IDS.length).toBeLessThanOrEqual(50);
    for (const id of FLAG_IDS) {
      const f = FLAGS[id];
      expect(id.length).toBeLessThanOrEqual(40);
      for (const text of [f.title, f.description]) {
        expect(text.es.trim()).not.toBe('');
        expect(text.en.trim()).not.toBe('');
      }
      expect(typeof f.needsReload).toBe('boolean');
    }
  });

  it('an id that is not in the registry does not compile', () => {
    // The call below is a type error: tsc (pnpm typecheck) fails the day it compiles, because
    // the @ts-expect-error would then be unused. It is never run.
    const typo = () =>
      // @ts-expect-error 'notAFlag' is not a FlagId
      isFlagOn('notAFlag', { devMode: true, flags: { notAFlag: true } });
    expect(typeof typo).toBe('function');
    const ids: FlagId[] = ['viewTransitions', 'chatBlockFade', 'perfOverlay'];
    expect(ids).toEqual(FLAG_IDS);
  });
});

describe('isFlagOn', () => {
  it('a flag turned on gives its default while developer mode is off', () => {
    const flags = { perfOverlay: true, viewTransitions: false, chatBlockFade: false };
    expect(isFlagOn('perfOverlay', { devMode: false, flags })).toBe(false);
    expect(isFlagOn('viewTransitions', { devMode: false, flags })).toBe(true);
    expect(isFlagOn('chatBlockFade', { devMode: false, flags })).toBe(true);
    // No preferences yet, or devMode missing, is the same as off.
    expect(isFlagOn('perfOverlay', undefined)).toBe(false);
    expect(isFlagOn('perfOverlay', { flags })).toBe(false);
  });

  it('with developer mode on it reads prefs.flags, and the default when unset', () => {
    const flags = { perfOverlay: true, viewTransitions: false };
    expect(isFlagOn('perfOverlay', { devMode: true, flags })).toBe(true);
    expect(isFlagOn('viewTransitions', { devMode: true, flags })).toBe(false);
    expect(isFlagOn('chatBlockFade', { devMode: true, flags })).toBe(true);
    expect(isFlagOn('chatBlockFade', { devMode: true })).toBe(true);
  });

  it('ignores a saved value that is not a boolean (a hand-edited settings.json)', () => {
    const flags = { perfOverlay: 'yes' } as unknown as Record<string, boolean>;
    expect(isFlagOn('perfOverlay', { devMode: true, flags })).toBe(false);
  });

  it('the default preferences leave every flag at its default', () => {
    expect(DEFAULT_PREFS.flags).toEqual({});
    for (const id of FLAG_IDS)
      expect(isFlagOn(id, { ...DEFAULT_PREFS, devMode: true })).toBe(FLAGS[id].default);
  });
});

describe('what is saved', () => {
  it('withFlag keeps only the values that differ from the default', () => {
    expect(withFlag({}, 'perfOverlay', true)).toEqual({ perfOverlay: true });
    expect(withFlag({ perfOverlay: true }, 'perfOverlay', false)).toEqual({});
    expect(withFlag({ perfOverlay: true }, 'viewTransitions', false)).toEqual({
      perfOverlay: true,
      viewTransitions: false,
    });
    // Setting a flag to its default removes it.
    expect(withFlag({ viewTransitions: false }, 'viewTransitions', true)).toEqual({});
  });

  it('withFlag drops ids that are no longer in the registry', () => {
    expect(withFlag({ oldFlag: true, perfOverlay: true }, 'chatBlockFade', false)).toEqual({
      perfOverlay: true,
      chatBlockFade: false,
    });
  });

  it('changedFlags lists what "Restablecer todos" would undo', () => {
    expect(changedFlags(undefined)).toEqual([]);
    expect(changedFlags({ flags: { perfOverlay: false, viewTransitions: true } })).toEqual([]);
    expect(changedFlags({ flags: { perfOverlay: true, chatBlockFade: false, x: true } })).toEqual([
      'chatBlockFade',
      'perfOverlay',
    ]);
  });

  it('what withFlag builds passes the preferences schema of the main process', () => {
    let flags: Record<string, boolean> = {};
    for (const id of FLAG_IDS) flags = withFlag(flags, id, !FLAGS[id].default);
    expect(uiPrefsShape.flags.safeParse(flags).success).toBe(true);
  });
});

describe('flagOn (the light reader for motion.ts and Markdown)', () => {
  it('follows the bound preferences, and the defaults with nothing bound', () => {
    expect(flagOn('perfOverlay')).toBe(false);
    prefs = { devMode: true, flags: { perfOverlay: true } };
    expect(flagOn('perfOverlay')).toBe(true);
    prefs = { devMode: false, flags: { perfOverlay: true } };
    expect(flagOn('perfOverlay')).toBe(false);
  });
});

describe('viewTransitions in withViewTransition', () => {
  const stub = () => {
    const start = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    (document as { startViewTransition?: unknown }).startViewTransition = start;
    return start;
  };

  it('uses the View Transition while the flag is on (its default)', () => {
    const start = stub();
    const update = vi.fn();
    void withViewTransition(update);
    expect(start).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('turned off with developer mode on, changes at once without one', () => {
    prefs = { devMode: true, flags: { viewTransitions: false } };
    const start = stub();
    const update = vi.fn();
    void withViewTransition(update);
    expect(start).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('turning developer mode off brings the transition back', () => {
    prefs = { devMode: false, flags: { viewTransitions: false } };
    const start = stub();
    void withViewTransition(() => {});
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe('chatBlockFade in the streaming of the chat', () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  const show = (text: string): HTMLElement => {
    if (!root) {
      host = document.createElement('div');
      document.body.append(host);
      root = createRoot(host);
    }
    act(() => root!.render(createElement(Markdown, { text, streaming: true })));
    return host.querySelector('.md') as HTMLElement;
  };
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
  });

  it('new blocks fade in while the flag is on (its default)', () => {
    show('Uno');
    const md = show('Uno\n\nDos');
    expect(md.children[1]!.classList.contains('md-in')).toBe(true);
  });

  it('turned off, new blocks appear without the fade', () => {
    prefs = { devMode: true, flags: { chatBlockFade: false } };
    show('Uno');
    const md = show('Uno\n\nDos');
    expect(md.children).toHaveLength(2);
    expect(md.querySelectorAll('.md-in')).toHaveLength(0);
  });
});
