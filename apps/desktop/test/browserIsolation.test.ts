// D9 / Fase 3.2: the tabs an AI drives use a cookie store of their own, so the user's logins and
// the cookies imported from another browser never reach the agent.
import { describe, expect, it, vi } from 'vitest';

const made: { partition: string }[] = [];
const sessions = new Map<string, { cookies: Map<string, string> }>();
vi.mock('electron', () => {
  const ses = (p: string) => {
    if (!sessions.has(p)) sessions.set(p, { cookies: new Map() });
    const s = sessions.get(p)!;
    return {
      ...s,
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
      setUserAgent() {},
      getUserAgent: () => 'Mozilla/5.0 Chrome/1 Electron/1',
    };
  };
  class WebContentsView {
    webContents = new Proxy({}, { get: () => () => undefined });
    constructor(o: { webPreferences: { partition: string } }) {
      made.push({ partition: o.webPreferences.partition });
    }
    setBackgroundColor() {}
    setBorderRadius() {}
  }
  return {
    app: { getPath: () => '.', once() {} },
    session: { fromPartition: ses },
    shell: { openExternal: async () => {} },
    WebContentsView,
  };
});

const { AI_BROWSER_PARTITION, BROWSER_PARTITION, BrowserTab, partitionFor } =
  await import('../src/main/browser/browser.js');

describe('AI browser isolation', () => {
  it('gives AI tabs a cookie store apart from the user tabs', () => {
    expect(partitionFor(null)).toBe(BROWSER_PARTITION);
    expect(partitionFor('conv-1')).toBe(AI_BROWSER_PARTITION);
    expect(AI_BROWSER_PARTITION).not.toBe(BROWSER_PARTITION);
    const host = { changed() {}, openTab() {} } as never;
    try {
      new BrowserTab('t1', null, 'Tú', host).ensure();
    } catch {
      // the stand-in webContents is not a full page; only the partition matters here
    }
    try {
      new BrowserTab('t2', 'conv-1', 'IA', host).ensure();
    } catch {
      // same
    }
    expect(made.map((m) => m.partition)).toEqual([BROWSER_PARTITION, AI_BROWSER_PARTITION]);
    // A cookie in the user's store is not in the AI's.
    sessions.get(BROWSER_PARTITION)!.cookies.set('sid', 'secreto-del-usuario');
    expect(sessions.get(AI_BROWSER_PARTITION)!.cookies.has('sid')).toBe(false);
  });
});
