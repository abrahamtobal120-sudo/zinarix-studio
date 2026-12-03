/**
 * 2.5b: the hidden browser of web_fetch, for pages drawn by JavaScript.
 *
 * A window that is never shown, in its own in-memory session (no cookies or logins of the
 * user's browser, nothing kept on disk, wiped after every read): sandboxed, no Node, no
 * preload, no permissions, no downloads, no pop-ups, no images, muted. While it loads, the
 * page may only go to the site being read or sites approved in the conversation; other
 * navigations are stopped. Returns the HTML once the text stops changing.
 */
import { BrowserWindow, session } from 'electron';
import type { Session } from 'electron';
import { isMetadataAddress } from './system.js';
import { siteOfUrl } from '../shared/webFetch.js';
import type { RenderOpts, RenderedPage } from './webFetch.js';

const PARTITION = 'zinarix-webfetch';
const LOAD_TIMEOUT_MS = 20_000;
/** After the load: wait until the text stops growing, at most this long. */
const SETTLE_MS = 4000;
/**
 * One hidden window at a time: they share the session, which is wiped after every read, so
 * a second one would lose its cookies halfway. Rare enough that the wait does not matter.
 */
const MAX_PARALLEL = 1;

let configured: Session | null = null;
let running = 0;
const queue: (() => void)[] = [];

function setup(): Session {
  const ses = session.fromPartition(PARTITION, { cache: false });
  if (configured === ses) return ses;
  configured = ses;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  // No request to the cloud metadata service, by any spelling of its address.
  ses.webRequest.onBeforeRequest((d, cb) => {
    let cancel = false;
    try {
      const u = new URL(d.url);
      cancel =
        !/^(https?|data|blob):$/.test(u.protocol) ||
        ((u.protocol === 'http:' || u.protocol === 'https:') && isMetadataAddress(u.hostname));
    } catch {
      cancel = true;
    }
    cb({ cancel });
  });
  return ses;
}

async function slot(): Promise<() => void> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  running++;
  return () => {
    running--;
    queue.shift()?.();
  };
}

export async function renderHidden(url: string, opts: RenderOpts): Promise<RenderedPage> {
  const release = await slot();
  const ses = setup();
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      images: false,
      spellcheck: false,
      backgroundThrottling: false,
      webgl: false,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  let blocked: string | null = null;
  const guard = (e: Electron.Event, to: string) => {
    if (!/^https?:/i.test(to) || !opts.allowSite(siteOfUrl(to))) {
      blocked ??= to;
      e.preventDefault();
    }
  };
  wc.on('will-navigate', (e, to) => guard(e, to));
  wc.on('will-redirect', (e, to, _inPlace, isMainFrame) => {
    if (isMainFrame) guard(e, to);
  });
  const abort = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  opts.signal.addEventListener('abort', abort, { once: true });
  try {
    await Promise.race([
      wc.loadURL(url).catch((e: Error) => {
        // A load stopped by the guard, or aborted by a script's own navigation, still
        // leaves a document to read; a real failure (DNS, TLS) has none.
        if (!/ERR_ABORTED/.test(e.message)) throw e;
      }),
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error('la página no terminó de cargar en 20 s')), LOAD_TIMEOUT_MS),
      ),
    ]);
    if (opts.signal.aborted) throw new Error('cancelado');
    // Scripts keep drawing after "load": wait until the text stops changing.
    let last = -1;
    let stable = 0;
    const until = Date.now() + SETTLE_MS;
    while (Date.now() < until && stable < 2) {
      await new Promise((r) => setTimeout(r, 300));
      if (win.isDestroyed()) throw new Error('cancelado');
      const len = Number(
        await wc.executeJavaScript('document.body ? document.body.innerText.length : 0', true),
      );
      stable = len > 0 && len === last ? stable + 1 : 0;
      last = len;
    }
    const html = String(await wc.executeJavaScript('document.documentElement.outerHTML', true));
    const final = wc.getURL() || url;
    if (blocked && !html.trim())
      throw new Error(`la página quiso ir a ${blocked}, un sitio no aprobado`);
    return { url: final, html };
  } finally {
    opts.signal.removeEventListener('abort', abort);
    abort();
    await ses.clearStorageData().catch(() => {});
    release();
  }
}
