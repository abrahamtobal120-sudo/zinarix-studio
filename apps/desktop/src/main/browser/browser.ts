import { WebContentsView, app, session, shell } from 'electron';
import type { BrowserWindow, Rectangle, Session } from 'electron';
import { BrowserData, rememberable } from './browserData.js';
import type { WebTaskElement } from '../../shared/webTask.js';

export interface BrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The page is in the bookmarks. */
  bookmarked?: boolean;
  /** Favicon of the site (data: URL), when known. */
  icon?: string;
  /** Something the page tried that the built-in browser sent elsewhere ("googleSignIn"). */
  notice?: 'googleSignIn';
  /** The last load of the page failed (network error, bad certificate…): what and where. */
  error?: BrowserLoadError;
}

/** A page that did not load: Chromium's net error code and name, and the address it tried. */
export interface BrowserLoadError {
  code: number;
  /** Chromium's name for it, such as ERR_CONNECTION_REFUSED. */
  reason: string;
  url: string;
}

export interface PageElement {
  ref: number;
  tag: string;
  role: string;
  label: string;
  href?: string;
  type?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  elements: PageElement[];
  truncated: boolean;
}

const PARTITION = 'persist:zinarix-browser';
/** Session (cookie store) of the user's tabs of the built-in browser. */
export const BROWSER_PARTITION = PARTITION;
/**
 * D9: the tabs an AI drives have a cookie store of their own. The user's logins and the
 * cookies imported from another browser stay in BROWSER_PARTITION, out of the agent's reach;
 * what the user signs in to inside an AI tab (it is a real page they can use) stays there.
 */
export const AI_BROWSER_PARTITION = 'persist:zinarix-ai-browser';
/** The session of a tab: the user's own, or the AI one. */
export const partitionFor = (owner: string | null): string =>
  owner === null ? PARTITION : AI_BROWSER_PARTITION;
/** Sessions already given the permission/download handlers. */
const configured = new WeakSet<Session>();
const NAV_TIMEOUT = 25_000;
/** Favicons bigger than this are not kept (a data: URL per site in the history file). */
const ICON_MAX_BYTES = 48 * 1024;

let store: BrowserData | null = null;
/**
 * History, bookmarks and favicons of the built-in browser (one file for every window), and
 * on quit: pending history and the cookie store written to disk, so logins survive.
 */
export function browserData(): BrowserData {
  if (store) return store;
  store = BrowserData.inDir(app.getPath('userData'));
  app.once('before-quit', () => {
    store?.flush();
    for (const p of [PARTITION, AI_BROWSER_PARTITION])
      void session
        .fromPartition(p)
        .cookies.flushStore()
        .catch(() => {});
  });
  return store;
}

/**
 * The user agent without the "Electron/x" and app tokens: several sites (Google sign-in
 * among them) refuse or degrade pages for an app that says it is not a regular browser.
 */
export function browserUserAgent(ua: string): string {
  return ua.replace(/ (?!(?:AppleWebKit|Chrome|Safari)\/)[^\s()]+\/[^\s()]+/g, '');
}

/** Fetches the favicon of a page once per site (through the page's own session). */
async function fetchIcon(ses: Session, pageUrl: string, iconUrl: string): Promise<boolean> {
  const data = browserData();
  if (data.hasIcon(pageUrl) || !/^https?:|^data:image\//i.test(iconUrl)) return false;
  try {
    if (iconUrl.startsWith('data:')) {
      if (iconUrl.length > ICON_MAX_BYTES * 1.4) return false;
      data.setIcon(pageUrl, iconUrl);
      return true;
    }
    const res = await ses.fetch(iconUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return false;
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim() || 'image/x-icon';
    if (!type.startsWith('image/')) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > ICON_MAX_BYTES) return false;
    data.setIcon(pageUrl, `data:${type};base64,${buf.toString('base64')}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs inside the page (isolated world): tags visible interactive elements with
 * data-zx-ref and returns the page text plus a compact element list for the model.
 */
const SNAPSHOT_JS = `(() => {
  const MAX_TEXT = 24000, MAX_EL = 250;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder ||
    el.title || el.alt || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
  document.querySelectorAll('[data-zx-ref]').forEach((e) => e.removeAttribute('data-zx-ref'));
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true],summary';
  const out = [];
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (out.length >= MAX_EL) break;
    if (!visible(el)) continue;
    const ref = ++n;
    el.setAttribute('data-zx-ref', String(ref));
    out.push({
      ref,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      label: label(el),
      href: el.tagName === 'A' ? el.href : undefined,
      type: el.type || undefined,
    });
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { url: location.href, title: document.title, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT, elements: out };
})()`;

/**
 * Password, payment, one-time-code and identity-number fields: the AI never types into
 * them. Source of a predicate evaluated inside the page (isolated world). A heuristic: it
 * looks at the type, the autocomplete hint, name/id and the visible hints, so a "show
 * password" toggle (type becomes text) or a field called "pin" or "otp" is still caught.
 */
export const SENSITIVE_FIELD_JS = `((el) => {
  const attr = (n) => String((el.getAttribute && el.getAttribute(n)) || el[n] || '');
  if (String(el.type || '').toLowerCase() === 'password') return true;
  if (/current-password|new-password|one-time-code|cc-/i.test(attr('autocomplete'))) return true;
  const ids = attr('name') + ' ' + attr('id');
  if (/pass|pwd|secret|token|card|cvv|cvc|iban|routing/i.test(ids)) return true;
  if (/(^|[^a-z])(pin|ssn|otp|tan|cvn|csc|curp|rfc|dni|nif|passcode)([^a-z]|$)/i.test(ids)) return true;
  const hint = attr('placeholder') + ' ' + attr('aria-label');
  return /password|contraseña|passcode|c[oó]digo de (verificaci[oó]n|seguridad)|one[- ]time|cvv|cvc|card number|n[uú]mero de tarjeta/i.test(hint);
})`;
const SENSITIVE = SENSITIVE_FIELD_JS;

/**
 * Where to click the element the AI picked, measured right before the click: the center of
 * its first visible box if nothing covers it there, or null when another element (a cookie
 * banner, a sticky header, an overlay) would get the click instead.
 */
const CLICK_POINT_JS = `(() => {
  const el = globalThis.__zxPicked;
  if (!el || !el.isConnected) return null;
  const boxes = [...el.getClientRects()].filter((r) => r.width >= 2 && r.height >= 2);
  for (const r of boxes.length ? boxes : [el.getBoundingClientRect()]) {
    const x = Math.round(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 2));
    const y = Math.round(Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 2));
    const top = document.elementFromPoint(x, y);
    if (top && (top === el || el.contains(top) || top.contains(el))) return { x, y };
  }
  return null;
})()`;

/** Fallback when the element can't be reached with the mouse: a DOM click on it. */
const DOM_CLICK_JS = `(() => {
  const el = globalThis.__zxPicked;
  if (!el || !el.isConnected) return false;
  if (typeof el.focus === 'function') el.focus();
  el.click();
  return true;
})()`;

/**
 * Right before typing: the focused element must still be the one the AI chose and must not
 * be sensitive. The page owns its DOM and can move the ref attribute, change an input's
 * type or put another field under the click point after the first check.
 */
const FOCUS_CHECK_JS = (ref: number) => `(() => {
  const el = document.activeElement;
  // Same node the AI picked (kept in this isolated world, out of the page's reach), not just
  // any node carrying the same data-zx-ref (the page can copy the attribute).
  if (!el || el !== globalThis.__zxPicked || el.getAttribute('data-zx-ref') !== '${ref}')
    return 'moved';
  return ${SENSITIVE}(el) ? 'sensitive' : 'ok';
})()`;

/**
 * "Tarea web": what an element is (text, kind, search box or cookie banner), so the agent
 * knows whether using it is a decisive step the user approves. Nothing on the page changes.
 */
const DESCRIBE_JS = (ref: number) => `(() => {
  const el = document.querySelector('[data-zx-ref="${ref}"]');
  if (!el) return null;
  const txt = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const label = txt(el.getAttribute('aria-label')) || txt(el.innerText) || txt(el.value) || txt(el.getAttribute('title')) || txt(el.getAttribute('alt'));
  const name = [el.getAttribute('name'), el.id, el.getAttribute('placeholder')].filter(Boolean).join(' ');
  const form = el.closest('form');
  const inSearch = Boolean(el.closest('[role="search"]')) || Boolean(form && /search|buscar|busca|query/i.test((form.getAttribute('action') || '') + ' ' + (form.getAttribute('role') || '') + ' ' + (form.id || '') + ' ' + (form.className || '')));
  let inConsent = false;
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const k = (n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + ' ' + (n.getAttribute('aria-label') || '');
    if (/cookie|consent|gdpr|onetrust|didomi|cmp-/i.test(k)) { inConsent = true; break; }
  }
  return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', type: el.getAttribute('type') || '', label: label.slice(0, 200), name: name.slice(0, 200), inSearch, inConsent };
})()`;

/**
 * Briefly outlines the element the AI is acting on, so the user can follow along. The
 * scroll is instant (a page with "scroll-behavior: smooth" would still be moving when the
 * click point is measured, and the click would land elsewhere).
 */
const HIGHLIGHT_JS = (ref: number) => `(() => {
  const el = document.querySelector('[data-zx-ref="${ref}"]');
  if (!el) return null;
  globalThis.__zxPicked = el;
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const prev = el.style.outline;
  el.style.outline = '3px solid #8b3dff';
  el.style.outlineOffset = '2px';
  setTimeout(() => { el.style.outline = prev; }, 1200);
  const r = el.getBoundingClientRect();
  const sensitive = ${SENSITIVE}(el);
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName.toLowerCase(), sensitive };
})()`;

export function normalizeUrl(input: string): string {
  const s = input.trim();
  if (!s) throw new Error('URL vacía');
  // "localhost:3000" or "example.com:8080/x" is a host and port, not a scheme ("localhost:").
  const local = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(:\d+)?([/?#]|$)/i.test(s);
  const host = /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(s);
  const withScheme = local
    ? `http://${s}` // local dev servers rarely have a certificate
    : host
      ? `https://${s}`
      : /^[a-z][a-z0-9+.-]*:/i.test(s)
        ? s
        : `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  const url = new URL(withScheme);
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error(`Solo se permiten páginas http(s), no ${url.protocol}`);
  return url.toString();
}

/** Host of a URL without "www." (the unit browser approvals are given for). */
/**
 * Google refuses to sign in inside embedded browsers ("This browser or app may not be
 * secure"), whatever the user agent says, so its sign-in pages are opened in the user's
 * own browser instead of showing that dead end.
 */
export function isGoogleSignIn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname.toLowerCase() === 'accounts.google.com';
  } catch {
    return false;
  }
}

export function siteOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** One page of the built-in browser: a user tab, or the tab of one AI conversation. */
export class BrowserTab {
  view: WebContentsView | null = null;
  /** Last time an AI acted on this tab (ms), to know who is driving what. */
  lastAgentAt = 0;
  /** Closed by the user (or pruned): it never gets a page again. */
  closed = false;
  /**
   * While the agent drives the page, navigations to sites it has no approval for are
   * stopped (a click, a script or a redirect could carry data to another site). The
   * user's own navigation (address bar, back, reload) lifts it.
   */
  private guard: ((site: string) => boolean) | null = null;
  private blockedUrl: string | null = null;
  private notice: BrowserState['notice'] = undefined;
  /** The last main-frame load failed (cleared when the next load starts). */
  private failed: BrowserLoadError | undefined = undefined;

  constructor(
    readonly id: string,
    /** Conversation (agent session) that owns the tab; null = the user's own tab. */
    readonly owner: string | null,
    public label: string,
    private readonly host: BrowserController,
  ) {}

  setGuard(allowed: ((site: string) => boolean) | null): void {
    this.guard = allowed;
  }

  /** The last navigation stopped by the guard, if any (cleared on read). */
  takeBlocked(): string | null {
    const u = this.blockedUrl;
    this.blockedUrl = null;
    return u;
  }

  /**
   * A Google sign-in page: stopped here and, in the user's own tab, opened in the system
   * browser (an AI's navigation never opens programs on its own). Returns true when stopped.
   */
  private divertSignIn(url: string): boolean {
    if (!isGoogleSignIn(url)) return false;
    if (this.owner === null) void shell.openExternal(url).catch(() => {});
    this.notice = 'googleSignIn';
    this.host.changed(this);
    return true;
  }

  private allowed(url: string): boolean {
    if (!this.guard || this.guard(siteOf(url))) return true;
    this.blockedUrl = url;
    return false;
  }

  ensure(): WebContentsView {
    if (this.closed)
      throw new Error(
        'Se cerró la pestaña del navegador de esta conversación. Usa browser_open para abrir la página otra vez.',
      );
    if (this.view && !this.view.webContents.isDestroyed()) return this.view;
    const partition = partitionFor(this.owner);
    const ses = session.fromPartition(partition);
    // The partition's session outlives the views: set it up once, not on every new view.
    if (!configured.has(ses)) {
      configured.add(ses);
      ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
      ses.setPermissionCheckHandler(() => false);
      ses.on('will-download', (e) => e.preventDefault());
      ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
    }
    const view = new WebContentsView({
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    view.setBackgroundColor('#ffffff');
    view.setBorderRadius(10);
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      // Links that open a new window: a new tab for the user; an AI keeps working in its own
      // tab (the same tab, behind its site guard).
      if (/^https?:/i.test(url)) {
        if (this.divertSignIn(url)) return { action: 'deny' };
        if (this.owner === null) this.host.openTab(url);
        else if (this.allowed(url)) wc.loadURL(url).catch(() => {});
      }
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => {
      if (!/^https?:/i.test(url) || !this.allowed(url) || this.divertSignIn(url))
        e.preventDefault();
    });
    wc.on('will-redirect', (e, url, _inPlace, isMainFrame) => {
      if (isMainFrame && (!/^https?:/i.test(url) || !this.allowed(url) || this.divertSignIn(url)))
        e.preventDefault();
    });
    // Any other page clears the notice.
    wc.on('did-navigate', () => {
      this.notice = undefined;
    });
    // A new load clears the last failure (before `emit` below sends the state).
    wc.on('did-start-loading', () => {
      this.failed = undefined;
    });
    const emit = () => this.host.changed(this);
    // ERR_ABORTED (-3) is a load replaced by another one (a redirect, the user typing again).
    wc.on('did-fail-load', (_e, code, reason, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      this.failed = { code, reason, url };
      emit();
    });
    for (const ev of [
      'did-start-loading',
      'did-stop-loading',
      'did-navigate',
      'did-navigate-in-page',
      'page-title-updated',
    ] as const) {
      wc.on(ev as 'did-start-loading', emit);
    }
    // The user's own tabs fill the history (an AI's pages are its work, not the user's
    // browsing, and would bury what the user visited).
    if (this.owner === null) {
      const data = browserData();
      wc.on('did-navigate', (_e, url) => data.visit(url, wc.getTitle()));
      wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
        if (isMainFrame) data.visit(url, wc.getTitle());
      });
      wc.on('page-title-updated', (_e, title) => data.retitle(wc.getURL(), title));
    }
    wc.on('page-favicon-updated', (_e, icons) => {
      const page = wc.getURL();
      const first = icons.find((u) => /\.(png|ico|svg)(\?|$)/i.test(u)) ?? icons[0];
      if (first && rememberable(page))
        void fetchIcon(wc.session, page, first).then((got) => got && emit());
    });
    // A real size even while hidden, so pages lay out and the agent can work in the background.
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    view.setVisible(false);
    this.host.attach(view);
    this.view = view;
    this.host.layout();
    return view;
  }

  state(): BrowserState {
    const wc = this.view?.webContents;
    if (!wc || wc.isDestroyed())
      return { url: '', title: '', loading: false, canGoBack: false, canGoForward: false };
    // A failed load may leave the previous address (or Chromium's error page) behind: the
    // address bar shows the one that failed, so "Reload" and the eye agree.
    const url = this.failed?.url ?? wc.getURL();
    const data = browserData();
    return {
      url: url === 'about:blank' ? '' : url,
      title: wc.getTitle(),
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      bookmarked: data.isBookmarked(url),
      icon: data.icon(url),
      notice: this.notice,
      error: this.failed,
    };
  }

  /** Opens the page (or the one that failed to load) in the system browser; web pages only. */
  openExternal(): void {
    const url = this.failed?.url ?? this.view?.webContents.getURL() ?? '';
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => {});
  }

  async navigate(input: string): Promise<BrowserState> {
    const url = normalizeUrl(input);
    const wc = this.ensure().webContents;
    if (this.divertSignIn(url)) {
      if (this.owner !== null)
        throw new Error(
          'Google no permite iniciar sesión en el navegador integrado. Pide al usuario que inicie sesión en su navegador normal.',
        );
      return this.state();
    }
    // The load promise never rejects (a late failure after the timeout won the race would
    // be an unhandled rejection); its error is checked only if it settled in time.
    const load = wc.loadURL(url).then(
      () => null,
      (e: unknown) => e,
    );
    const failure = await Promise.race([
      load,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT)),
    ]);
    // ERR_ABORTED happens on redirects/SPAs; the page usually still loads.
    if (failure && !String(failure).includes('ERR_ABORTED')) throw failure;
    await this.settle();
    return this.state();
  }

  /** Back to the start page (shown by the UI when no page is open). */
  home(): void {
    this.ensure()
      .webContents.loadURL('about:blank')
      .catch(() => {});
  }

  back(): void {
    const wc = this.ensure().webContents;
    if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  }

  forward(): void {
    const wc = this.ensure().webContents;
    if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  }

  reload(): void {
    this.ensure().webContents.reload();
  }

  stop(): void {
    const wc = this.view?.webContents;
    if (wc && !wc.isDestroyed()) wc.stop();
  }

  private async settle(ms = 600): Promise<void> {
    const wc = this.ensure().webContents;
    const start = Date.now();
    while (wc.isLoading() && Date.now() - start < NAV_TIMEOUT)
      await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => setTimeout(r, ms));
  }

  async snapshot(): Promise<PageSnapshot> {
    const wc = this.ensure().webContents;
    if (!wc.getURL() || wc.getURL() === 'about:blank')
      throw new Error('No hay ninguna página abierta. Usa browser_open primero.');
    await this.settle(200);
    return (await wc.executeJavaScriptInIsolatedWorld(999, [
      { code: SNAPSHOT_JS },
    ])) as PageSnapshot;
  }

  private async locate(
    ref: number,
  ): Promise<{ x: number; y: number; tag: string; sensitive: boolean }> {
    const wc = this.ensure().webContents;
    const hit = (await wc.executeJavaScriptInIsolatedWorld(999, [{ code: HIGHLIGHT_JS(ref) }])) as {
      x: number;
      y: number;
      tag: string;
      sensitive: boolean;
    } | null;
    if (!hit)
      throw new Error(
        `No existe el elemento [${ref}] en la página actual. Usa browser_read para ver la lista actualizada.`,
      );
    await new Promise((r) => setTimeout(r, 350));
    return hit;
  }

  /**
   * Real mouse click on the element (works with JS frameworks), at a point measured after
   * the scroll and checked to be the element itself; if something covers it, a DOM click.
   */
  async click(ref: number): Promise<BrowserState> {
    const wc = this.ensure().webContents;
    await this.locate(ref);
    const at = (await wc.executeJavaScriptInIsolatedWorld(999, [{ code: CLICK_POINT_JS }])) as {
      x: number;
      y: number;
    } | null;
    if (at) {
      const { x, y } = at;
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } else if (!(await wc.executeJavaScriptInIsolatedWorld(999, [{ code: DOM_CLICK_JS }])))
      throw new Error(
        `El elemento [${ref}] ya no está en la página. Usa browser_read para ver la lista actualizada.`,
      );
    await this.settle(900);
    return this.state();
  }

  /** Focuses a field and types like a user. Password and payment fields are refused. */
  async type(ref: number, text: string, submit: boolean): Promise<BrowserState> {
    const wc = this.ensure().webContents;
    const el = await this.locate(ref);
    if (el.sensitive)
      throw new Error(
        'Por seguridad, la IA no puede escribir en campos de contraseña o de pago. Pídele al usuario que lo haga.',
      );
    wc.sendInputEvent({ type: 'mouseDown', x: el.x, y: el.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: el.x, y: el.y, button: 'left', clickCount: 1 });
    await wc.executeJavaScriptInIsolatedWorld(999, [
      {
        code: `(() => { const el = document.querySelector('[data-zx-ref="${ref}"]'); if (el && 'select' in el) { el.focus(); el.select(); } })()`,
      },
    ]);
    const check = (await wc.executeJavaScriptInIsolatedWorld(999, [
      { code: FOCUS_CHECK_JS(ref) },
    ])) as string;
    if (check === 'sensitive')
      throw new Error(
        'Por seguridad, la IA no puede escribir en campos de contraseña o de pago. Pídele al usuario que lo haga.',
      );
    if (check !== 'ok')
      throw new Error(
        `El campo [${ref}] cambió o perdió el foco antes de escribir. Usa browser_read y vuelve a intentarlo.`,
      );
    await wc.insertText(text);
    if (submit) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'char', keyCode: '\r' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    }
    await this.settle(submit ? 1200 : 300);
    return this.state();
  }

  /** "Tarea web": what element [ref] is, without touching it (null = not on the page). */
  async describe(ref: number): Promise<WebTaskElement | null> {
    const wc = this.ensure().webContents;
    return (await wc.executeJavaScriptInIsolatedWorld(999, [
      { code: DESCRIBE_JS(ref) },
    ])) as WebTaskElement | null;
  }

  /** "Tarea web": a PNG of what the tab shows now. */
  async capture(): Promise<Buffer> {
    const img = await this.ensure().webContents.capturePage();
    if (img.isEmpty()) throw new Error('La página no se ve en este momento; vuelve a intentarlo.');
    return img.toPNG();
  }

  async scroll(direction: 'up' | 'down'): Promise<void> {
    const wc = this.ensure().webContents;
    await wc.executeJavaScriptInIsolatedWorld(999, [
      {
        code: `window.scrollBy({ top: ${direction === 'down' ? 1 : -1} * window.innerHeight * 0.85, behavior: 'instant' })`,
      },
    ]);
    await new Promise((r) => setTimeout(r, 300));
  }

  toView(): BrowserTabView {
    const st = this.state();
    return {
      id: this.id,
      title: st.title,
      url: st.url,
      loading: st.loading,
      icon: st.icon,
      owner: this.owner,
      label: this.label,
      ai: this.owner !== null,
    };
  }

  destroy(): void {
    this.closed = true;
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.host.detach(this.view);
      this.view.webContents.close();
    }
    this.view = null;
  }
}

export interface BrowserTabView {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  icon?: string;
  /** Conversation that owns the tab (null: the user's own tab). */
  owner: string | null;
  /** Who uses it: "Tú" or the AI model of that conversation. */
  label: string;
  ai: boolean;
}

/** More tabs than this: the oldest idle AI tab is closed. */
const MAX_TABS = 8;
/** An AI tab used this recently belongs to a conversation that may still be working. */
const BUSY_MS = 120_000;
/** An AI that acted on the visible tab this recently is still "driving" it. */
const DRIVING_MS = 5000;

/**
 * The embedded browser of one window: sandboxed WebContentsViews in their own session
 * partition (no Node, no preload, no downloads, no device permissions), one per tab.
 * Each AI conversation gets its own tab, so two agents working at the same time never
 * fight over the same page; all tabs share cookies (a login done by the user serves them).
 */
export class BrowserController {
  private readonly tabs = new Map<string, BrowserTab>();
  private activeId: string | null = null;
  private bounds: Rectangle | null = null;
  private visible = false;
  private seq = 0;

  constructor(
    private readonly win: () => BrowserWindow | undefined,
    private readonly onState: (s: BrowserState) => void,
    private readonly onShow: (tabId: string) => void = () => {},
    private readonly onTabs: (v: {
      tabs: BrowserTabView[];
      active: string | null;
    }) => void = () => {},
  ) {}

  /** @internal BrowserTab hooks. */
  attach(view: WebContentsView): void {
    this.win()?.contentView.addChildView(view);
  }
  detach(view: WebContentsView): void {
    try {
      this.win()?.contentView.removeChildView(view);
    } catch {
      // window already gone
    }
  }
  changed(tab: BrowserTab): void {
    if (tab.id === this.activeId) this.onState(tab.state());
    this.emitTabs();
  }

  private emitTabs(): void {
    this.onTabs(this.view());
  }

  view(): { tabs: BrowserTabView[]; active: string | null } {
    return { tabs: [...this.tabs.values()].map((t) => t.toView()), active: this.activeId };
  }

  private create(owner: string | null, label: string): BrowserTab {
    const tab = new BrowserTab(`t${++this.seq}`, owner, label, this);
    if (owner !== null) tab.lastAgentAt = Date.now();
    this.tabs.set(tab.id, tab);
    this.prune(tab);
    return tab;
  }

  /**
   * Keeps the number of live pages bounded: closes the oldest AI tab that nobody is looking
   * at and no AI used lately (never the one just opened). With none, the limit waits.
   */
  private prune(keep: BrowserTab): void {
    const now = Date.now();
    while (this.tabs.size > MAX_TABS) {
      const victim = [...this.tabs.values()]
        .filter(
          (t) =>
            t !== keep &&
            t.id !== this.activeId &&
            t.owner !== null &&
            now - t.lastAgentAt > BUSY_MS,
        )
        .sort((a, b) => a.lastAgentAt - b.lastAgentAt)[0];
      if (!victim) break;
      this.close(victim.id);
    }
  }

  /** The tab the user sees (a user tab is created when there is none). */
  active(): BrowserTab {
    const cur = this.activeId ? this.tabs.get(this.activeId) : undefined;
    if (cur) return cur;
    const first = this.tabs.values().next().value as BrowserTab | undefined;
    const tab = first ?? this.create(null, 'Tú');
    this.activeId = tab.id;
    this.layout();
    this.emitTabs();
    return tab;
  }

  /** The tab of one AI conversation (created on first use). */
  forOwner(owner: string, label: string): BrowserTab {
    for (const t of this.tabs.values())
      if (t.owner === owner) {
        if (label) t.label = label;
        return t;
      }
    const tab = this.create(owner, label || 'IA');
    // The very first tab becomes the visible one.
    if (!this.activeId) this.activeId = tab.id;
    this.emitTabs();
    return tab;
  }

  /**
   * An AI is about to act on its tab: show it, unless another AI is driving the visible
   * tab right now (two agents at once never yank the view back and forth).
   */
  reveal(tab: BrowserTab): void {
    const now = Date.now();
    const cur = this.activeId ? this.tabs.get(this.activeId) : undefined;
    tab.lastAgentAt = now;
    if (!cur || cur === tab || cur.owner === null || now - cur.lastAgentAt > DRIVING_MS)
      this.select(tab.id);
    this.onShow(tab.id);
  }

  select(id: string): void {
    if (!this.tabs.has(id)) return;
    this.activeId = id;
    this.layout();
    this.onState(this.state());
    this.emitTabs();
  }

  close(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const order = [...this.tabs.keys()];
    const idx = order.indexOf(id);
    tab.destroy();
    this.tabs.delete(id);
    if (this.activeId === id) {
      const rest = [...this.tabs.keys()];
      this.activeId = rest[Math.min(idx, rest.length - 1)] ?? null;
    }
    this.layout();
    this.onState(this.state());
    this.emitTabs();
  }

  /** A new, empty tab for the user. */
  newTab(): string {
    const tab = this.create(null, 'Tú');
    this.select(tab.id);
    return tab.id;
  }

  /**
   * A link of a user tab asked for a new window, or a link clicked elsewhere in the app
   * (chat, panels): it opens in a new user tab, or in the visible user tab if that one has
   * no page yet.
   */
  openTab(url: string): void {
    const cur = this.activeId ? this.tabs.get(this.activeId) : undefined;
    const tab = cur && cur.owner === null && !cur.state().url ? cur : this.create(null, 'Tú');
    this.select(tab.id);
    tab.navigate(url).catch(() => {});
  }

  /** Places the visible tab in the area the renderer reserved; null hides every page. */
  layout(): void {
    for (const t of this.tabs.values()) {
      if (!t.view || t.view.webContents.isDestroyed()) continue;
      const show = t.id === this.activeId && this.visible && this.bounds;
      if (show) t.view.setBounds(this.bounds!);
      t.view.setVisible(Boolean(show));
    }
  }

  state(): BrowserState {
    const cur = this.activeId ? this.tabs.get(this.activeId) : undefined;
    return (
      cur?.state() ?? { url: '', title: '', loading: false, canGoBack: false, canGoForward: false }
    );
  }

  /** Called by the renderer with the on-screen area reserved for the page. */
  setBounds(rect: Rectangle | null): void {
    this.visible = Boolean(rect && rect.width > 0 && rect.height > 0);
    if (rect && this.visible) this.bounds = rect;
    if (this.visible) this.active().ensure();
    this.layout();
  }

  // ---- the user's own navigation (address bar, buttons). It acts on the tab the user was
  // looking at (the renderer says which: an AI may have switched the view meanwhile).

  private userTarget(tabId: string | null): BrowserTab {
    return (tabId ? this.tabs.get(tabId) : undefined) ?? this.active();
  }

  /**
   * What the user types in the address bar opens in a tab of their own, never in an AI's:
   * a page the user opens (their bank, their mail) must not end up where an agent reads.
   */
  navigate(input: string, tabId: string | null = null): Promise<BrowserState> {
    let tab = this.userTarget(tabId);
    if (tab.owner !== null) {
      tab = [...this.tabs.values()].find((t) => t.owner === null) ?? this.create(null, 'Tú');
      this.select(tab.id);
    }
    tab.setGuard(null);
    return tab.navigate(input);
  }

  // Back, forward, reload and home stay within the tab's own history, so an AI tab keeps
  // its site guard.
  home(tabId: string | null = null): void {
    this.userTarget(tabId).home();
  }

  back(tabId: string | null = null): void {
    this.userTarget(tabId).back();
  }

  forward(tabId: string | null = null): void {
    this.userTarget(tabId).forward();
  }

  reload(tabId: string | null = null): void {
    this.userTarget(tabId).reload();
  }

  stop(tabId: string | null = null): void {
    this.userTarget(tabId).stop();
  }

  openExternal(tabId: string | null = null): void {
    this.userTarget(tabId).openExternal();
  }

  /** The bookmark star or the history panel changed something shown in the address bar. */
  refresh(): void {
    this.onState(this.state());
    this.emitTabs();
  }

  isVisible(): boolean {
    return this.visible;
  }

  destroy(): void {
    for (const t of this.tabs.values()) t.destroy();
    this.tabs.clear();
    this.activeId = null;
  }
}
