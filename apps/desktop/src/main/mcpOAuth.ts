/**
 * Fase 4.1a — OAuth 2.1 for remote (Streamable HTTP) MCP servers, as the MCP authorization
 * spec asks:
 *
 * 1. Discovery: the server's 401 carries `WWW-Authenticate: Bearer resource_metadata="…"`
 *    (else the well-known URIs are tried) → Protected Resource Metadata (RFC 9728) names the
 *    authorization server → its metadata (RFC 8414 / OpenID Connect discovery). Servers of
 *    the 2025-03-26 spec without resource metadata use their own origin as the authorization
 *    server (and its default /authorize, /token, /register when it has no metadata either).
 * 2. Dynamic Client Registration (RFC 7591) as a public native client, unless the config
 *    gives a client id ("oauth": { "clientId": … }).
 * 3. Authorization code + PKCE (S256), `state`, `resource` (RFC 8707) and a loopback
 *    redirect on 127.0.0.1 (RFC 8252), opened in the user's browser.
 * 4. Token renewal with the refresh token (rotated when the server sends a new one); a
 *    refused refresh token is dropped and the server asks to sign in again.
 *
 * Storage: the secrets (refresh token, client secret, and the access token only when there
 * is no refresh token) go to the system keychain through `TokenStore` (one entry per server).
 * What is not secret (endpoints, client id, expiry) is kept in `mcp-oauth.json`: the Windows
 * Credential Manager only takes small entries. Access tokens otherwise live in memory.
 *
 * This file has no Electron imports: main.ts injects the store and the browser opener.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/** `"oauth"` in a server of mcp.json (all optional). */
export interface McpOAuthOptions {
  /** A client registered by hand at the provider (for servers without dynamic registration). */
  clientId?: string;
  clientSecret?: string;
  /** Scopes to ask for (space separated), instead of the ones the server suggests. */
  scope?: string;
  /** Fixed loopback port for the redirect (when the client was registered with one). */
  callbackPort?: number;
}

/** One secret kept for a server (TokenStore in the app; a Map in tests). */
export interface SecretBox {
  get(): string | null;
  set(v: string): void;
  delete(): void;
}

export interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

export interface AuthServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  code_challenge_methods_supported?: string[];
  scopes_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}

export interface Discovery {
  /** The `resource` sent with every request (the MCP server's canonical URI). */
  resource: string;
  issuer: string;
  as: AuthServerMetadata;
  /** Scopes the server suggests (WWW-Authenticate first, else its metadata). */
  scope?: string;
  /** No resource metadata: a server of the 2025-03-26 spec. */
  legacy: boolean;
}

/** What is kept on disk (no secrets). */
interface OAuthMeta {
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  clientId: string;
  /** client_secret_basic | client_secret_post | none */
  authMethod: string;
  redirectUri: string;
  /** Registered by Zinarix (DCR), so it can be registered again (e.g. the port is taken). */
  registered: boolean;
  scope?: string;
  expiresAt?: number;
  signedInAt?: number;
}

/** What goes to the keychain. */
interface OAuthSecrets {
  /** refresh token */
  r?: string;
  /** client secret */
  s?: string;
  /** access token, only when there is no refresh token */
  a?: string;
}

export interface McpAuthStatus {
  signedIn: boolean;
  issuer?: string;
  scope?: string;
  expiresAt?: number;
}

type FetchFn = typeof fetch;

const HTTP_TIMEOUT = 15_000;
const LOGIN_TIMEOUT = 5 * 60_000;
/** Renew this long before the access token expires. */
const EARLY = 60_000;
export const CALLBACK_PATH = '/callback';

// ---------------------------------------------------------------- pure helpers

/** Parameters of a `WWW-Authenticate: Bearer …` header (RFC 6750 / RFC 9728). */
export function parseWwwAuthenticate(h: string | null | undefined): {
  bearer: boolean;
  resourceMetadata?: string;
  scope?: string;
  error?: string;
  errorDescription?: string;
} {
  if (!h) return { bearer: false };
  const bearer = /(^|[\s,])Bearer(\s|$)/i.test(h);
  const params: Record<string, string> = {};
  for (const m of h.matchAll(/([A-Za-z_][\w-]*)\s*=\s*("((?:[^"\\]|\\.)*)"|[^\s,]+)/g)) {
    const key = m[1]!.toLowerCase();
    const value = m[3] !== undefined ? m[3].replace(/\\(.)/g, '$1') : m[2]!;
    if (!(key in params)) params[key] = value;
  }
  return {
    bearer,
    ...(params.resource_metadata ? { resourceMetadata: params.resource_metadata } : {}),
    ...(params.scope ? { scope: params.scope } : {}),
    ...(params.error ? { error: params.error } : {}),
    ...(params.error_description ? { errorDescription: params.error_description } : {}),
  };
}

/** The canonical URI of an MCP server: lower-case scheme and host, no fragment, no lone "/". */
export function canonicalResource(url: string): string {
  const u = new URL(url);
  u.hash = '';
  const s = u.toString();
  return u.pathname === '/' && !u.search ? s.replace(/\/$/, '') : s;
}

/** https, or plain http only to this computer (local test and dev servers). */
export function safeEndpoint(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return (
      u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname)
    );
  } catch {
    return false;
  }
}

/** Where the protected resource metadata may be (RFC 9728 §3.1), most specific first. */
export function resourceMetadataUrls(serverUrl: string): string[] {
  const u = new URL(serverUrl);
  const path = u.pathname.replace(/\/$/, '');
  const out: string[] = [];
  if (path) out.push(`${u.origin}/.well-known/oauth-protected-resource${path}`);
  out.push(`${u.origin}/.well-known/oauth-protected-resource`);
  return out;
}

/** Where an authorization server's metadata may be (RFC 8414 + OIDC, as the MCP spec lists). */
export function authServerMetadataUrls(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/$/, '');
  if (!path)
    return [
      `${u.origin}/.well-known/oauth-authorization-server`,
      `${u.origin}/.well-known/openid-configuration`,
    ];
  return [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
    `${u.origin}${path}/.well-known/openid-configuration`,
  ];
}

/** PKCE (RFC 7636): a random verifier and its S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** Key of a server in the stores: a hash of its canonical URI. */
export function serverKey(serverUrl: string): string {
  return createHash('sha256').update(canonicalResource(serverUrl)).digest('hex').slice(0, 24);
}

/** Does the resource in the metadata cover this server (same origin, path prefix)? */
function covers(resource: string, serverUrl: string): boolean {
  try {
    const r = new URL(resource);
    const s = new URL(serverUrl);
    if (r.origin !== s.origin) return false;
    const rp = r.pathname.replace(/\/$/, '');
    return s.pathname === rp || s.pathname.startsWith(`${rp}/`) || rp === '';
  } catch {
    return false;
  }
}

/** An error the user can act on by signing in again. */
export class McpAuthRequired extends Error {
  readonly needsAuth = true;
  constructor(
    message: string,
    readonly wwwAuthenticate: string | null = null,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- the client

export class McpOAuth {
  private readonly fetch: FetchFn;
  private readonly box: (key: string) => SecretBox;
  private readonly openUrl: (url: string) => void | Promise<void>;
  private readonly metaFile: string;
  private readonly loginTimeout: number;
  /** In-memory access tokens (key → token, expiry). */
  private readonly access = new Map<string, { token: string; until: number }>();
  /** The last WWW-Authenticate a server answered with (scope and metadata hints for login). */
  private readonly hints = new Map<string, string>();
  private readonly refreshing = new Map<string, Promise<string | null>>();
  private readonly logins = new Map<string, Promise<void>>();

  constructor(opts: {
    /** Folder of mcp-oauth.json (the app's data folder). */
    dir: string;
    box: (key: string) => SecretBox;
    openUrl: (url: string) => void | Promise<void>;
    fetch?: FetchFn;
    loginTimeout?: number;
  }) {
    this.metaFile = join(opts.dir, 'mcp-oauth.json');
    this.box = opts.box;
    this.openUrl = opts.openUrl;
    this.fetch = opts.fetch ?? ((...a) => fetch(...a));
    this.loginTimeout = opts.loginTimeout ?? LOGIN_TIMEOUT;
  }

  // ---------------------------------------------------------------- storage

  private readAllMeta(): Record<string, OAuthMeta> {
    try {
      if (!existsSync(this.metaFile)) return {};
      const v = JSON.parse(readFileSync(this.metaFile, 'utf8')) as unknown;
      return v && typeof v === 'object' ? (v as Record<string, OAuthMeta>) : {};
    } catch {
      return {};
    }
  }

  private meta(key: string): OAuthMeta | undefined {
    return this.readAllMeta()[key];
  }

  private saveMeta(key: string, m: OAuthMeta | undefined): void {
    const all = this.readAllMeta();
    if (m) all[key] = m;
    else delete all[key];
    writeFileSync(this.metaFile, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  }

  private secrets(key: string): OAuthSecrets {
    try {
      const v = this.box(key).get();
      return v ? (JSON.parse(v) as OAuthSecrets) : {};
    } catch {
      return {};
    }
  }

  private saveSecrets(key: string, s: OAuthSecrets): void {
    const clean: OAuthSecrets = {};
    if (s.r) clean.r = s.r;
    if (s.s) clean.s = s.s;
    if (s.a && !s.r) clean.a = s.a;
    if (Object.keys(clean).length) this.box(key).set(JSON.stringify(clean));
    else this.box(key).delete();
  }

  // ---------------------------------------------------------------- public API

  status(serverUrl: string): McpAuthStatus {
    const key = serverKey(serverUrl);
    const m = this.meta(key);
    if (!m) return { signedIn: false };
    const s = this.secrets(key);
    const signedIn = Boolean(s.r || s.a || this.access.get(key));
    return {
      signedIn,
      issuer: m.issuer,
      ...(m.scope ? { scope: m.scope } : {}),
      ...(m.expiresAt ? { expiresAt: m.expiresAt } : {}),
    };
  }

  /** Remembers what a server said when it refused a request (used by the next login). */
  noteChallenge(serverUrl: string, wwwAuthenticate: string | null): void {
    if (wwwAuthenticate) this.hints.set(serverKey(serverUrl), wwwAuthenticate);
  }

  /**
   * A valid access token for this server, renewed when it is about to expire; null when
   * there is none (never signed in, or the refresh token was refused).
   */
  async accessToken(serverUrl: string): Promise<string | null> {
    const key = serverKey(serverUrl);
    const hit = this.access.get(key);
    if (hit && hit.until > Date.now()) return hit.token;
    const m = this.meta(key);
    if (!m) return null;
    const s = this.secrets(key);
    if (s.r) return this.refresh(key, m, s);
    if (s.a && (!m.expiresAt || m.expiresAt - EARLY > Date.now())) {
      this.access.set(key, { token: s.a, until: m.expiresAt ? m.expiresAt - EARLY : Infinity });
      return s.a;
    }
    return null;
  }

  /**
   * After a 401: renews the token once (the server may have revoked it early). True when
   * there is a new token to retry with.
   */
  async unauthorized(serverUrl: string, wwwAuthenticate: string | null): Promise<boolean> {
    const key = serverKey(serverUrl);
    this.noteChallenge(serverUrl, wwwAuthenticate);
    const www = parseWwwAuthenticate(wwwAuthenticate);
    // insufficient_scope needs a new consent, not a new token.
    if (www.error === 'insufficient_scope') return false;
    const had = this.access.get(key)?.token;
    this.access.delete(key);
    const m = this.meta(key);
    const s = this.secrets(key);
    if (!m || !s.r) {
      if (s.a) this.saveSecrets(key, { ...s, a: undefined });
      return false;
    }
    const fresh = await this.refresh(key, m, s).catch(() => null);
    return Boolean(fresh && fresh !== had);
  }

  /** Finds the authorization server of an MCP server (step 1). */
  async discover(serverUrl: string, wwwAuthenticate?: string | null): Promise<Discovery> {
    const www = parseWwwAuthenticate(wwwAuthenticate ?? this.hints.get(serverKey(serverUrl)));
    let prm: ProtectedResourceMetadata | null = null;
    const tried = new Set<string>();
    const candidates = [
      ...(www.resourceMetadata && safeEndpoint(www.resourceMetadata) ? [www.resourceMetadata] : []),
      ...resourceMetadataUrls(serverUrl),
    ];
    for (const url of candidates) {
      if (tried.has(url)) continue;
      tried.add(url);
      prm = await this.getJson<ProtectedResourceMetadata>(url);
      if (prm) break;
    }
    let resource = canonicalResource(serverUrl);
    let issuer: string;
    let legacy = false;
    if (prm) {
      if (prm.resource) {
        if (!covers(prm.resource, serverUrl))
          throw new Error(
            `El servidor dice proteger otro recurso (${prm.resource}), no ${resource}: no se inicia sesión.`,
          );
        resource = prm.resource;
      }
      const first = prm.authorization_servers?.find((a) => typeof a === 'string');
      if (!first) throw new Error('El servidor MCP no dice cuál es su servidor de autorización.');
      issuer = first;
    } else {
      legacy = true;
      issuer = new URL(serverUrl).origin;
    }
    if (!safeEndpoint(issuer))
      throw new Error(`El servidor de autorización debe usar https: ${issuer}`);
    let as: AuthServerMetadata | null = null;
    for (const url of authServerMetadataUrls(issuer)) {
      as = await this.getJson<AuthServerMetadata>(url);
      if (as) break;
    }
    if (as) {
      // RFC 8414 §3.3: the metadata must belong to the server it was asked from.
      if (as.issuer && as.issuer.replace(/\/$/, '') !== issuer.replace(/\/$/, ''))
        throw new Error(
          `Los metadatos del servidor de autorización son de otro emisor (${as.issuer}).`,
        );
      as = { ...as, issuer: as.issuer || issuer };
    } else if (legacy) {
      // 2025-03-26 fallback: default endpoints at the server's origin.
      as = {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        registration_endpoint: `${issuer}/register`,
      };
    } else
      throw new Error(`No se encontraron los metadatos del servidor de autorización ${issuer}.`);
    for (const ep of [as.authorization_endpoint, as.token_endpoint]) {
      if (typeof ep !== 'string' || !safeEndpoint(ep))
        throw new Error(`Dirección de OAuth no segura o inválida: ${String(ep)}`);
    }
    if (as.registration_endpoint && !safeEndpoint(as.registration_endpoint))
      delete as.registration_endpoint;
    if (as.revocation_endpoint && !safeEndpoint(as.revocation_endpoint))
      delete as.revocation_endpoint;
    if (
      Array.isArray(as.code_challenge_methods_supported) &&
      !as.code_challenge_methods_supported.includes('S256')
    )
      throw new Error(
        'El servidor de autorización no admite PKCE con S256: no es seguro iniciar sesión.',
      );
    const scope =
      www.scope ?? (prm?.scopes_supported?.length ? prm.scopes_supported.join(' ') : undefined);
    return { resource, issuer: as.issuer, as, ...(scope ? { scope } : {}), legacy };
  }

  /**
   * Signs in: discovery, registration when needed, the browser with PKCE, and the code
   * exchange. One login per server at a time.
   */
  login(serverUrl: string, opts: McpOAuthOptions = {}, signal?: AbortSignal): Promise<void> {
    const key = serverKey(serverUrl);
    const running = this.logins.get(key);
    if (running) return running;
    const p = this.doLogin(key, serverUrl, opts, signal).finally(() => this.logins.delete(key));
    this.logins.set(key, p);
    return p;
  }

  /** Signs out: tells the server (best effort) and forgets the tokens. */
  async logout(serverUrl: string): Promise<void> {
    const key = serverKey(serverUrl);
    const m = this.meta(key);
    const s = this.secrets(key);
    this.access.delete(key);
    if (m?.revocationEndpoint && (s.r || s.a)) {
      const body = new URLSearchParams({
        token: s.r ?? s.a!,
        token_type_hint: s.r ? 'refresh_token' : 'access_token',
      });
      await this.post(m.revocationEndpoint, body, m, s).catch(() => undefined);
    }
    // The client registration is kept (no secret in it): the next login reuses it.
    if (m) this.saveMeta(key, { ...m, expiresAt: undefined, signedInAt: undefined });
    this.saveSecrets(key, { s: s.s });
  }

  // ---------------------------------------------------------------- internals

  private async getJson<T>(url: string): Promise<T | null> {
    try {
      const r = await this.fetch(url, {
        headers: { accept: 'application/json', 'mcp-protocol-version': '2025-06-18' },
        signal: AbortSignal.timeout(HTTP_TIMEOUT),
      });
      if (!r.ok) return null;
      const v = (await r.json()) as unknown;
      return v && typeof v === 'object' ? (v as T) : null;
    } catch {
      return null;
    }
  }

  private async doLogin(
    key: string,
    serverUrl: string,
    opts: McpOAuthOptions,
    signal?: AbortSignal,
  ): Promise<void> {
    const d = await this.discover(serverUrl);
    const old = this.meta(key);
    const oldSecrets = this.secrets(key);
    const scope = opts.scope ?? d.scope;
    const { verifier, challenge } = pkcePair();
    const state = randomBytes(16).toString('hex');

    // Reuse the registration when it is for this same authorization server.
    const reuse =
      old && old.issuer === d.issuer && (!opts.clientId || old.clientId === opts.clientId)
        ? old
        : undefined;
    const wantedPort =
      opts.callbackPort ?? (reuse ? Number(new URL(reuse.redirectUri).port) || 0 : 0);
    const cb = await listenCallback(wantedPort).catch(async (e: unknown) => {
      // The port of the old registration is taken: a new port means a new registration,
      // which only works when Zinarix registered the client itself.
      if (wantedPort && !opts.callbackPort && (!reuse || reuse.registered))
        return listenCallback(0);
      throw e;
    });
    try {
      let client: { id: string; secret?: string; authMethod: string; registered: boolean };
      if (opts.clientId) {
        client = {
          id: opts.clientId,
          ...(opts.clientSecret ? { secret: opts.clientSecret } : {}),
          authMethod: opts.clientSecret ? pickSecretMethod(d.as) : 'none',
          registered: false,
        };
      } else if (reuse && reuse.redirectUri === cb.redirectUri) {
        client = {
          id: reuse.clientId,
          ...(oldSecrets.s ? { secret: oldSecrets.s } : {}),
          authMethod: reuse.authMethod,
          registered: reuse.registered,
        };
      } else {
        client = await this.register(d.as, cb.redirectUri, scope);
      }

      const q = new URLSearchParams({
        response_type: 'code',
        client_id: client.id,
        redirect_uri: cb.redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        resource: d.resource,
        ...(scope ? { scope } : {}),
      });
      const sep = d.as.authorization_endpoint.includes('?') ? '&' : '?';
      const answer = cb.wait(state, d.issuer, this.loginTimeout, signal);
      // Awaited below; until then a refusal must not count as unhandled.
      answer.catch(() => undefined);
      await this.openUrl(`${d.as.authorization_endpoint}${sep}${q}`);
      const code = await answer;

      const meta: OAuthMeta = {
        resource: d.resource,
        issuer: d.issuer,
        authorizationEndpoint: d.as.authorization_endpoint,
        tokenEndpoint: d.as.token_endpoint,
        ...(d.as.revocation_endpoint ? { revocationEndpoint: d.as.revocation_endpoint } : {}),
        clientId: client.id,
        authMethod: client.authMethod,
        redirectUri: cb.redirectUri,
        registered: client.registered,
        ...(scope ? { scope } : {}),
      };
      const secrets: OAuthSecrets = client.secret ? { s: client.secret } : {};
      const j = await this.post(
        meta.tokenEndpoint,
        new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: cb.redirectUri,
          code_verifier: verifier,
          resource: d.resource,
        }),
        meta,
        secrets,
      );
      this.store(key, meta, secrets, j);
    } finally {
      cb.close();
    }
  }

  /** Dynamic Client Registration (RFC 7591) as a public native app. */
  private async register(
    as: AuthServerMetadata,
    redirectUri: string,
    scope: string | undefined,
  ): Promise<{ id: string; secret?: string; authMethod: string; registered: boolean }> {
    if (!as.registration_endpoint)
      throw new Error(
        'Este servidor no permite registrar Zinarix solo. Registra una aplicación en el proveedor y pon su id en mcp.json: "oauth": { "clientId": "…" } (redirección http://127.0.0.1:<puerto>/callback con "callbackPort").',
      );
    const r = await this.fetch(as.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Zinarix Studio',
        client_uri: 'https://zinarix-studio.vercel.app',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'native',
        ...(scope ? { scope } : {}),
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT),
    });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok || typeof j.client_id !== 'string')
      throw new Error(
        `No se pudo registrar Zinarix en el servidor de autorización (HTTP ${r.status}${j.error_description || j.error ? `: ${String(j.error_description ?? j.error)}` : ''}).`,
      );
    const secret = typeof j.client_secret === 'string' ? j.client_secret : undefined;
    const method =
      typeof j.token_endpoint_auth_method === 'string'
        ? j.token_endpoint_auth_method
        : secret
          ? 'client_secret_basic'
          : 'none';
    return { id: j.client_id, ...(secret ? { secret } : {}), authMethod: method, registered: true };
  }

  /** A POST to the token (or revocation) endpoint, with the client's authentication. */
  private async post(
    url: string,
    body: URLSearchParams,
    m: Pick<OAuthMeta, 'clientId' | 'authMethod'>,
    s: OAuthSecrets,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    };
    if (s.s && m.authMethod === 'client_secret_basic') {
      const enc = (x: string) => encodeURIComponent(x);
      headers.authorization = `Basic ${Buffer.from(`${enc(m.clientId)}:${enc(s.s)}`).toString('base64')}`;
    } else {
      body.set('client_id', m.clientId);
      if (s.s && m.authMethod === 'client_secret_post') body.set('client_secret', s.s);
    }
    const r = await this.fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(HTTP_TIMEOUT),
    });
    const text = await r.text();
    let j: Record<string, unknown> = {};
    try {
      j = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* not JSON */
    }
    if (!r.ok) {
      const err = new Error(
        `OAuth: ${String(j.error_description ?? j.error ?? `HTTP ${r.status}`)}`,
      ) as Error & { oauthError?: string };
      err.oauthError = typeof j.error === 'string' ? j.error : undefined;
      throw err;
    }
    return j;
  }

  /** Keeps a token response: refresh token (and secrets) in the keychain, the rest on disk. */
  private store(key: string, m: OAuthMeta, s: OAuthSecrets, j: Record<string, unknown>): string {
    const token = typeof j.access_token === 'string' ? j.access_token : '';
    if (!token) throw new Error('OAuth: el servidor no devolvió un token de acceso.');
    const type = typeof j.token_type === 'string' ? j.token_type : 'Bearer';
    if (type.toLowerCase() !== 'bearer')
      throw new Error(`OAuth: tipo de token no admitido (${type}).`);
    const ttl = Number(j.expires_in);
    const expiresAt = Number.isFinite(ttl) && ttl > 0 ? Date.now() + ttl * 1000 : undefined;
    const refresh = typeof j.refresh_token === 'string' ? j.refresh_token : s.r;
    this.saveSecrets(key, { s: s.s, r: refresh, a: refresh ? undefined : token });
    this.saveMeta(key, {
      ...m,
      ...(typeof j.scope === 'string' ? { scope: j.scope } : {}),
      expiresAt,
      signedInAt: m.signedInAt ?? Date.now(),
    });
    this.access.set(key, {
      token,
      until: expiresAt ? Math.max(expiresAt - EARLY, Date.now() + 1000) : Infinity,
    });
    return token;
  }

  /** Renews with the refresh token (one request at a time per server). */
  private refresh(key: string, m: OAuthMeta, s: OAuthSecrets): Promise<string | null> {
    const running = this.refreshing.get(key);
    if (running) return running;
    const p = (async () => {
      try {
        const j = await this.post(
          m.tokenEndpoint,
          new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: s.r!,
            resource: m.resource,
          }),
          m,
          s,
        );
        return this.store(key, m, s, j);
      } catch (e) {
        const code = (e as { oauthError?: string }).oauthError;
        if (
          code === 'invalid_grant' ||
          code === 'invalid_client' ||
          code === 'unauthorized_client'
        ) {
          // Revoked or expired: forget it, the user signs in again.
          this.access.delete(key);
          this.saveSecrets(key, { s: s.s });
          this.saveMeta(key, { ...m, expiresAt: undefined, signedInAt: undefined });
          return null;
        }
        throw e;
      }
    })().finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, p);
    return p;
  }
}

function pickSecretMethod(as: AuthServerMetadata): string {
  const m = as.token_endpoint_auth_methods_supported;
  if (Array.isArray(m) && !m.includes('client_secret_basic') && m.includes('client_secret_post'))
    return 'client_secret_post';
  return 'client_secret_basic';
}

// ---------------------------------------------------------------- loopback redirect

const PAGE = (ok: boolean, msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>Zinarix Studio</title>` +
  `<body style="font-family:system-ui;text-align:center;padding:4em">` +
  (ok
    ? '<h2>Listo ✔</h2><p>Ya puedes cerrar esta pestaña y volver a Zinarix Studio.</p>'
    : `<h2>No se pudo iniciar sesión</h2><p>${msg.replace(/[<>&"]/g, '')}</p><p>Vuelve a intentarlo desde Zinarix Studio.</p>`);

/** A one-shot HTTP server on 127.0.0.1 that receives the authorization code. */
export async function listenCallback(port: number): Promise<{
  redirectUri: string;
  wait(state: string, issuer: string, timeout: number, signal?: AbortSignal): Promise<string>;
  close(): void;
}> {
  let deliver: ((u: URL) => void) | undefined;
  /** Ends a wait still running (close() before the answer came). */
  let stop: (() => void) | undefined;
  const early: URL[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end();
      return;
    }
    const ok = Boolean(u.searchParams.get('code'));
    const msg = u.searchParams.get('error_description') ?? u.searchParams.get('error') ?? '';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(PAGE(ok, msg));
    if (deliver) deliver(u);
    else early.push(u);
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail);
      ok();
    });
  });
  const actual = (server.address() as AddressInfo).port;
  return {
    redirectUri: `http://127.0.0.1:${actual}${CALLBACK_PATH}`,
    wait: (state, issuer, timeout, signal) =>
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Se agotó el tiempo para iniciar sesión.')),
          timeout,
        );
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error('Inicio de sesión cancelado.'));
        };
        stop = onAbort;
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
        deliver = (u) => {
          // Another tab or page hitting the port with a wrong state is ignored, not fatal.
          if (u.searchParams.get('state') !== state) return;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          const iss = u.searchParams.get('iss');
          if (iss && iss.replace(/\/$/, '') !== issuer.replace(/\/$/, ''))
            return reject(new Error('La respuesta viene de otro servidor de autorización.'));
          const code = u.searchParams.get('code');
          if (code) return resolve(code);
          const err = u.searchParams.get('error') ?? 'access_denied';
          const desc = u.searchParams.get('error_description');
          reject(
            new Error(
              err === 'access_denied' ? 'Inicio de sesión rechazado.' : `OAuth: ${desc ?? err}`,
            ),
          );
        };
        for (const u of early.splice(0)) deliver(u);
      }),
    close: () => {
      stop?.();
      server.close();
      server.closeAllConnections?.();
    },
  };
}
