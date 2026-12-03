/**
 * Fase 4.1a — OAuth 2.1 + PKCE for remote MCP servers, against a local OAuth test server
 * that is both a protected MCP server and its authorization server (resource metadata,
 * RFC 8414 metadata, dynamic registration, authorize, token with rotation, revocation).
 * The "browser" follows the authorization redirect like a user who accepts.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// TokenStore falls back to safeStorage only without a keychain; tests never reach Electron.
vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => false } }));

import { McpManager, parseMcpConfig, secretValues, usesOAuth } from '../src/main/mcp.js';
import {
  McpOAuth,
  authServerMetadataUrls,
  canonicalResource,
  listenCallback,
  parseWwwAuthenticate,
  pkcePair,
  resourceMetadataUrls,
  safeEndpoint,
  serverKey,
  type SecretBox,
} from '../src/main/mcpOAuth.js';

// ---------------------------------------------------------------- the test OAuth server

interface FakeOptions {
  /** Seconds an access token lives. */
  accessTtl?: number;
  /** No registration endpoint (a client registered by hand is needed). */
  noRegistration?: boolean;
  /** Clients known without registration. */
  clients?: string[];
  /** Metadata without S256. */
  noS256?: boolean;
  /** Metadata whose issuer is another server. */
  wrongIssuer?: boolean;
  /** Resource metadata that names another resource. */
  otherResource?: boolean;
  /** `iss` in the redirect is another server (mix-up attack). */
  wrongIss?: boolean;
  /** Scope a tool call needs (403 insufficient_scope otherwise). */
  callNeedsScope?: string;
}

async function body(req: IncomingMessage): Promise<string> {
  let s = '';
  for await (const c of req) s += String(c);
  return s;
}

async function fakeOAuthServer(opt: FakeOptions = {}) {
  const log = {
    registrations: [] as Record<string, unknown>[],
    authorize: [] as URLSearchParams[],
    token: [] as URLSearchParams[],
    revoked: [] as string[],
    mcpAuth: [] as string[],
    pkceOk: 0,
  };
  const clients = new Map<string, string[]>(); // client → redirect uris
  for (const c of opt.clients ?? []) clients.set(c, []);
  const codes = new Map<
    string,
    { client: string; redirect: string; challenge: string; resource: string; scope: string }
  >();
  const access = new Map<string, { until: number; scope: string; client: string }>();
  const refresh = new Map<string, { client: string; scope: string }>();
  let base = '';

  const issue = (client: string, scope: string) => {
    const a = `at-${randomBytes(12).toString('hex')}`;
    const r = `rt-${randomBytes(12).toString('hex')}`;
    access.set(a, { until: Date.now() + (opt.accessTtl ?? 3600) * 1000, scope, client });
    refresh.set(r, { client, scope });
    return {
      access_token: a,
      token_type: 'Bearer',
      expires_in: opt.accessTtl ?? 3600,
      refresh_token: r,
      scope,
    };
  };

  const json = (res: import('node:http').ServerResponse, code: number, v: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(v));
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '/', base);
      const issuer = `${base}/auth`;
      // ---- resource metadata (RFC 9728), path-inserted
      if (u.pathname === '/.well-known/oauth-protected-resource/mcp')
        return json(res, 200, {
          resource: opt.otherResource ? `${base}/other` : `${base}/mcp`,
          authorization_servers: [issuer],
          scopes_supported: ['mcp:tools'],
        });
      // ---- authorization server metadata (RFC 8414, issuer with a path)
      if (u.pathname === '/.well-known/oauth-authorization-server/auth')
        return json(res, 200, {
          issuer: opt.wrongIssuer ? 'https://evil.example' : issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          ...(opt.noRegistration ? {} : { registration_endpoint: `${issuer}/register` }),
          revocation_endpoint: `${issuer}/revoke`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: opt.noS256 ? ['plain'] : ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      if (u.pathname === '/auth/register' && req.method === 'POST') {
        const r = JSON.parse(await body(req)) as Record<string, unknown>;
        log.registrations.push(r);
        const uris = r.redirect_uris as string[];
        if (!uris?.every((x) => x.startsWith('http://127.0.0.1:')))
          return json(res, 400, { error: 'invalid_redirect_uri' });
        const id = `client-${log.registrations.length}`;
        clients.set(id, uris);
        return json(res, 201, { client_id: id, token_endpoint_auth_method: 'none', ...r });
      }
      if (u.pathname === '/auth/authorize') {
        const q = u.searchParams;
        log.authorize.push(q);
        const client = q.get('client_id') ?? '';
        const redirect = q.get('redirect_uri') ?? '';
        const known = clients.get(client);
        if (!known) return json(res, 400, { error: 'invalid_client' });
        if (known.length && !known.includes(redirect))
          return json(res, 400, { error: 'invalid_redirect_uri' });
        if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge'))
          return json(res, 400, { error: 'invalid_request', error_description: 'PKCE S256' });
        if (q.get('resource') !== `${base}/mcp`) return json(res, 400, { error: 'invalid_target' });
        const code = `code-${randomBytes(8).toString('hex')}`;
        codes.set(code, {
          client,
          redirect,
          challenge: q.get('code_challenge')!,
          resource: q.get('resource')!,
          scope: q.get('scope') ?? '',
        });
        const back = new URL(redirect);
        back.searchParams.set('code', code);
        back.searchParams.set('state', q.get('state') ?? '');
        back.searchParams.set('iss', opt.wrongIss ? 'https://evil.example' : issuer);
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }
      if (u.pathname === '/auth/token' && req.method === 'POST') {
        const q = new URLSearchParams(await body(req));
        log.token.push(q);
        if (q.get('resource') !== `${base}/mcp`) return json(res, 400, { error: 'invalid_target' });
        if (q.get('grant_type') === 'authorization_code') {
          const c = codes.get(q.get('code') ?? '');
          codes.delete(q.get('code') ?? '');
          if (!c || c.client !== q.get('client_id') || c.redirect !== q.get('redirect_uri'))
            return json(res, 400, { error: 'invalid_grant' });
          const verifier = q.get('code_verifier') ?? '';
          if (createHash('sha256').update(verifier).digest('base64url') !== c.challenge)
            return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE' });
          log.pkceOk++;
          return json(res, 200, issue(c.client, c.scope));
        }
        if (q.get('grant_type') === 'refresh_token') {
          const r = refresh.get(q.get('refresh_token') ?? '');
          if (!r || r.client !== q.get('client_id'))
            return json(res, 400, { error: 'invalid_grant' });
          refresh.delete(q.get('refresh_token')!); // rotation
          return json(res, 200, issue(r.client, r.scope));
        }
        return json(res, 400, { error: 'unsupported_grant_type' });
      }
      if (u.pathname === '/auth/revoke' && req.method === 'POST') {
        const q = new URLSearchParams(await body(req));
        log.revoked.push(q.get('token') ?? '');
        refresh.delete(q.get('token') ?? '');
        access.delete(q.get('token') ?? '');
        res.writeHead(200).end();
        return;
      }
      // ---- the protected MCP server
      if (u.pathname === '/mcp') {
        const h = req.headers.authorization ?? '';
        log.mcpAuth.push(h);
        const tok = /^Bearer (.+)$/.exec(h)?.[1];
        const a = tok ? access.get(tok) : undefined;
        const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"`;
        if (req.method === 'DELETE') return res.writeHead(204).end();
        if (!a || a.until < Date.now()) {
          res.writeHead(401, { 'www-authenticate': challenge, 'content-type': 'application/json' });
          return res.end('{"error":"invalid_token"}');
        }
        const msg = JSON.parse(await body(req)) as { id?: number; method: string };
        if (msg.id === undefined) return res.writeHead(202).end();
        if (
          msg.method === 'tools/call' &&
          opt.callNeedsScope &&
          !a.scope.split(' ').includes(opt.callNeedsScope)
        ) {
          res.writeHead(403, {
            'www-authenticate': `Bearer error="insufficient_scope", scope="mcp:tools ${opt.callNeedsScope}", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
          });
          return res.end();
        }
        const result =
          msg.method === 'initialize'
            ? {
                protocolVersion: '2025-06-18',
                capabilities: { tools: {} },
                serverInfo: { name: 'fake' },
              }
            : msg.method === 'tools/list'
              ? { tools: [{ name: 'whoami', inputSchema: { type: 'object', properties: {} } }] }
              : { content: [{ type: 'text', text: `client=${a.client} scope=${a.scope}` }] };
        return json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
      }
      res.writeHead(404).end();
    })().catch((e: unknown) => {
      res.writeHead(500).end(String(e));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    url: `${base}/mcp`,
    log,
    /** The server forgets every access token (revoked early, e.g. a password change). */
    dropAccess: () => access.clear(),
    /** …and every refresh token. */
    dropRefresh: () => refresh.clear(),
    refreshTokens: () => [...refresh.keys()],
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections();
        server.close(() => ok());
      }),
  };
}

// ---------------------------------------------------------------- helpers

const servers: { close(): Promise<void> }[] = [];
const managers: McpManager[] = [];
afterEach(async () => {
  for (const m of managers.splice(0)) m.shutdown();
  for (const s of servers.splice(0)) await s.close();
});

/** A user who accepts in the browser: follows the redirect back to Zinarix. */
const opened: string[] = [];
async function browser(url: string): Promise<void> {
  opened.push(url);
  const r = await fetch(url, { redirect: 'manual' });
  const loc = r.headers.get('location');
  if (loc) await (await fetch(loc)).text();
}

function memoryBoxes() {
  const data = new Map<string, string>();
  const box = (key: string): SecretBox => ({
    get: () => data.get(key) ?? null,
    set: (v) => void data.set(key, v),
    delete: () => void data.delete(key),
  });
  return { data, box };
}

async function setup(opt: FakeOptions = {}, oauthCfg?: Record<string, unknown>) {
  const fake = await fakeOAuthServer(opt);
  servers.push(fake);
  const dir = mkdtempSync(join(tmpdir(), 'zs-mcp-oauth-'));
  const boxes = memoryBoxes();
  const oauth = new McpOAuth({ dir, box: boxes.box, openUrl: browser, loginTimeout: 10_000 });
  const mgr = new McpManager(dir);
  managers.push(mgr);
  mgr.oauth = oauth;
  mgr.saveGlobal(
    JSON.stringify({
      mcpServers: { remoto: { url: fake.url, ...(oauthCfg ? { oauth: oauthCfg } : {}) } },
    }),
  );
  return { fake, dir, boxes, oauth, mgr };
}

const status = (mgr: McpManager) => mgr.status()[0]!;

// ---------------------------------------------------------------- pure parts

describe('mcpOAuth helpers', () => {
  it('reads WWW-Authenticate Bearer challenges', () => {
    expect(
      parseWwwAuthenticate(
        'Bearer realm="x", resource_metadata="https://a.example/.well-known/oauth-protected-resource/mcp", scope="files:read files:write"',
      ),
    ).toEqual({
      bearer: true,
      resourceMetadata: 'https://a.example/.well-known/oauth-protected-resource/mcp',
      scope: 'files:read files:write',
    });
    expect(parseWwwAuthenticate('Bearer error="insufficient_scope", scope=admin')).toMatchObject({
      error: 'insufficient_scope',
      scope: 'admin',
    });
    expect(parseWwwAuthenticate('Basic realm="x"').bearer).toBe(false);
    expect(parseWwwAuthenticate(null)).toEqual({ bearer: false });
  });

  it('builds the discovery URLs the MCP spec lists, in order', () => {
    expect(resourceMetadataUrls('https://a.example/public/mcp')).toEqual([
      'https://a.example/.well-known/oauth-protected-resource/public/mcp',
      'https://a.example/.well-known/oauth-protected-resource',
    ]);
    expect(authServerMetadataUrls('https://auth.example/tenant1')).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server/tenant1',
      'https://auth.example/.well-known/openid-configuration/tenant1',
      'https://auth.example/tenant1/.well-known/openid-configuration',
    ]);
    expect(authServerMetadataUrls('https://auth.example')).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server',
      'https://auth.example/.well-known/openid-configuration',
    ]);
  });

  it('canonical resource, safe endpoints, PKCE and keys', () => {
    expect(canonicalResource('HTTPS://MCP.Example.com/mcp#x')).toBe('https://mcp.example.com/mcp');
    expect(canonicalResource('https://mcp.example.com/')).toBe('https://mcp.example.com');
    expect(safeEndpoint('https://x.example/token')).toBe(true);
    expect(safeEndpoint('http://127.0.0.1:9/token')).toBe(true);
    expect(safeEndpoint('http://x.example/token')).toBe(false);
    expect(safeEndpoint('javascript:alert(1)')).toBe(false);
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[\w-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(pkcePair().verifier).not.toBe(verifier);
    expect(serverKey('https://a.example/mcp')).toBe(serverKey('https://A.example/mcp#frag'));
  });

  it('reads "oauth" in mcp.json and knows which servers use it', () => {
    const r = parseMcpConfig(
      JSON.stringify({
        mcpServers: {
          auto: { url: 'https://a.example/mcp' },
          fixed: {
            url: 'https://b.example/mcp',
            // zinarix-ignore: valor falso de la prueba
            oauth: { clientId: 'abc', clientSecret: 'super-secret-1', callbackPort: 33418 },
          },
          off: { url: 'https://c.example/mcp', oauth: false },
          header: { url: 'https://d.example/mcp', headers: { Authorization: 'Bearer xyz12345' } },
          bad: { url: 'https://e.example/mcp', oauth: { callbackPort: 80 } },
          local: { command: 'node' },
        },
      }),
    );
    expect(r.errors).toEqual([expect.stringContaining('callbackPort')]);
    expect(usesOAuth(r.servers.auto!)).toBe(true);
    expect(usesOAuth(r.servers.fixed!)).toBe(true);
    expect(usesOAuth(r.servers.off!)).toBe(false);
    expect(usesOAuth(r.servers.header!)).toBe(false);
    expect(usesOAuth(r.servers.local!)).toBe(false);
    expect(secretValues(r.servers.fixed!)).toContain('super-secret-1');
  });

  it('the loopback callback ignores a wrong state and rejects a wrong issuer', async () => {
    const cb = await listenCallback(0);
    try {
      const got = cb.wait('s1', 'https://as.example', 5000);
      await fetch(`${cb.redirectUri}?code=nope&state=other`);
      await fetch(`${cb.redirectUri}?code=yes&state=s1&iss=https://as.example`);
      await expect(got).resolves.toBe('yes');
    } finally {
      cb.close();
    }
    const cb2 = await listenCallback(0);
    try {
      const got = cb2.wait('s2', 'https://as.example', 5000);
      void fetch(`${cb2.redirectUri}?code=x&state=s2&iss=https://evil.example`);
      await expect(got).rejects.toThrow(/otro servidor/);
    } finally {
      cb2.close();
    }
  });
});

// ---------------------------------------------------------------- the whole flow

describe('OAuth 2.1 + PKCE against a local test server', () => {
  it('waits for sign-in, registers, signs in with PKCE and uses the tools', async () => {
    const { fake, dir, boxes, mgr } = await setup();
    expect(await mgr.tools(undefined)).toEqual([]);
    expect(status(mgr)).toMatchObject({ state: 'auth', auth: { signedIn: false } });
    // Nothing is opened in the browser until the user asks.
    expect(fake.log.authorize).toHaveLength(0);

    await mgr.login('global:remoto');
    const tools = await mgr.tools(undefined);
    expect(tools.map((t) => t.name)).toEqual(['mcp__remoto__whoami']);
    expect(status(mgr)).toMatchObject({
      state: 'connected',
      auth: { signedIn: true, issuer: `${fake.base}/auth`, scope: 'mcp:tools' },
    });
    const r = await mgr.call('mcp__remoto__whoami', {});
    expect(r.text).toBe('client=client-1 scope=mcp:tools');

    // Dynamic registration as a public native client with a loopback redirect.
    expect(fake.log.registrations).toHaveLength(1);
    expect(fake.log.registrations[0]).toMatchObject({
      client_name: 'Zinarix Studio',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
    });
    // Authorization request: PKCE S256, state, resource (RFC 8707) and the suggested scope.
    const a = fake.log.authorize[0]!;
    expect(a.get('code_challenge_method')).toBe('S256');
    expect(a.get('state')).toMatch(/^[0-9a-f]{32}$/);
    expect(a.get('resource')).toBe(fake.url);
    expect(a.get('scope')).toBe('mcp:tools');
    expect(a.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(fake.log.pkceOk).toBe(1);
    expect(opened[opened.length - 1]).toContain(`${fake.base}/auth/authorize?`);

    // Secrets in the keychain box; the file on disk has none.
    const secret = JSON.parse(boxes.data.get(serverKey(fake.url))!) as { r?: string; a?: string };
    expect(secret.r).toMatch(/^rt-/);
    expect(secret.a).toBeUndefined();
    const onDisk = readFileSync(join(dir, 'mcp-oauth.json'), 'utf8');
    expect(onDisk).toContain('client-1');
    expect(onDisk).not.toMatch(/rt-|at-/);
  });

  it('renews an expired token with the refresh token (rotated) and retries after a 401', async () => {
    const { fake, boxes, mgr, oauth } = await setup({ accessTtl: 1 });
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    const first = JSON.parse(boxes.data.get(serverKey(fake.url))!) as { r: string };

    // Expired: renewed before the request.
    await new Promise((r) => setTimeout(r, 1200));
    expect((await mgr.call('mcp__remoto__whoami', {})).isError).toBe(false);
    const refreshes = () => fake.log.token.filter((q) => q.get('grant_type') === 'refresh_token');
    expect(refreshes()).toHaveLength(1);
    expect(refreshes()[0]!.get('resource')).toBe(fake.url);
    const second = JSON.parse(boxes.data.get(serverKey(fake.url))!) as { r: string };
    expect(second.r).not.toBe(first.r);
    expect(fake.refreshTokens()).toEqual([second.r]);

    // Revoked early by the server: the 401 renews once and the call goes through.
    const oauth2 = oauth;
    expect(await oauth2.accessToken(fake.url)).toMatch(/^at-/);
    fake.dropAccess();
    const before = refreshes().length;
    expect((await mgr.call('mcp__remoto__whoami', {})).text).toContain('client=client-1');
    expect(refreshes().length).toBe(before + 1);
    expect(status(mgr).state).toBe('connected');
  });

  it('a refused refresh token goes back to "sign in"; signing in again reuses the client', async () => {
    const { fake, boxes, mgr } = await setup();
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    fake.dropAccess();
    fake.dropRefresh();
    await expect(mgr.call('mcp__remoto__whoami', {})).rejects.toThrow(/iniciar sesión/);
    expect(status(mgr)).toMatchObject({ state: 'auth', auth: { signedIn: false } });
    expect(boxes.data.get(serverKey(fake.url)) ?? null).toBeNull();

    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    expect(status(mgr).state).toBe('connected');
    expect(fake.log.registrations).toHaveLength(1);
    expect(fake.log.authorize.map((q) => q.get('client_id'))).toEqual(['client-1', 'client-1']);
  });

  it('a new session after restarting the app renews from the keychain alone', async () => {
    const { fake, dir, boxes, mgr } = await setup();
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    mgr.shutdown();
    // Same data folder and keychain, nothing in memory.
    const again = new McpManager(dir);
    managers.push(again);
    again.oauth = new McpOAuth({ dir, box: boxes.box, openUrl: browser });
    const tools = await again.tools(undefined);
    expect(tools).toHaveLength(1);
    expect(again.status()[0]!.state).toBe('connected');
    expect(fake.log.authorize).toHaveLength(1);
  });

  it('403 insufficient_scope asks to sign in again with the bigger scope', async () => {
    const { fake, mgr } = await setup({ callNeedsScope: 'files:write' });
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    await expect(mgr.call('mcp__remoto__whoami', {})).rejects.toThrow(/más permisos/);
    expect(status(mgr).state).toBe('auth');
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    expect(fake.log.authorize[1]!.get('scope')).toBe('mcp:tools files:write');
    expect((await mgr.call('mcp__remoto__whoami', {})).text).toContain('files:write');
  });

  it('signing out revokes the token and forgets it', async () => {
    const { fake, boxes, mgr } = await setup();
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    const { r } = JSON.parse(boxes.data.get(serverKey(fake.url))!) as { r: string };
    await mgr.logout('global:remoto');
    expect(fake.log.revoked).toEqual([r]);
    expect(boxes.data.has(serverKey(fake.url))).toBe(false);
    await mgr.tools(undefined);
    expect(status(mgr)).toMatchObject({ state: 'auth', auth: { signedIn: false } });
  });

  it('a client registered by hand (no dynamic registration) with a fixed port', async () => {
    const { fake, mgr } = await setup(
      { noRegistration: true, clients: ['mi-app'] },
      { clientId: 'mi-app', callbackPort: 38000 + Math.floor(Math.random() * 2000) },
    );
    await mgr.tools(undefined);
    await mgr.login('global:remoto');
    await mgr.tools(undefined);
    expect(status(mgr).state).toBe('connected');
    expect(fake.log.registrations).toHaveLength(0);
    expect(fake.log.authorize[0]!.get('client_id')).toBe('mi-app');
  });

  it('without dynamic registration nor a client id it says what to do', async () => {
    const { mgr } = await setup({ noRegistration: true });
    await mgr.tools(undefined);
    await expect(mgr.login('global:remoto')).rejects.toThrow(/clientId/);
  });

  it.each([
    [{ noS256: true }, /PKCE/],
    [{ wrongIssuer: true }, /otro emisor/],
    [{ otherResource: true }, /otro recurso/],
    [{ wrongIss: true }, /otro servidor de autorización/],
  ] as [FakeOptions, RegExp][])('refuses an unsafe server: %o', async (opt, err) => {
    const { fake, mgr } = await setup(opt);
    await mgr.tools(undefined);
    await expect(mgr.login('global:remoto')).rejects.toThrow(err);
    expect(fake.log.pkceOk).toBe(0);
    expect(status(mgr).state).toBe('auth');
  });

  it('an Authorization header in the config is used as is (no OAuth)', async () => {
    const fake = await fakeOAuthServer();
    servers.push(fake);
    const dir = mkdtempSync(join(tmpdir(), 'zs-mcp-oauth-'));
    const mgr = new McpManager(dir);
    managers.push(mgr);
    mgr.oauth = new McpOAuth({ dir, box: memoryBoxes().box, openUrl: browser });
    mgr.saveGlobal(
      JSON.stringify({
        mcpServers: { r: { url: fake.url, headers: { Authorization: 'Bearer wrong-token' } } },
      }),
    );
    await mgr.tools(undefined);
    expect(mgr.status()[0]!.state).toBe('error');
    expect(mgr.status()[0]!.auth).toBeUndefined();
    expect(fake.log.mcpAuth).toEqual(['Bearer wrong-token']);
  });

  it('a cancelled sign-in stops waiting for the browser', async () => {
    const fake = await fakeOAuthServer();
    servers.push(fake);
    const dir = mkdtempSync(join(tmpdir(), 'zs-mcp-oauth-'));
    // A user who never comes back from the browser.
    const oauth = new McpOAuth({ dir, box: memoryBoxes().box, openUrl: () => undefined });
    const ctrl = new AbortController();
    const p = oauth.login(fake.url, {}, ctrl.signal);
    setTimeout(() => ctrl.abort(), 300);
    await expect(p).rejects.toThrow(/cancelado/);
    expect(oauth.status(fake.url).signedIn).toBe(false);
  });
});

// ---------------------------------------------------------------- the real keychain

describe('tokens in the system keychain (TokenStore)', () => {
  it('keeps the refresh token in the keychain, not in a file', async () => {
    const { TokenStore } = await import('../src/main/token-store.js');
    const { Entry } = await import('@napi-rs/keyring');
    const { KeychainStore } = await import('@omni/core');
    if (!new KeychainStore('zinarix-studio').available()) {
      // Windows always has the Credential Manager: there the test must really run, unless the
      // keychain is turned off on purpose (OMNI_NO_KEYCHAIN, as in CI).
      if (!process.env.OMNI_NO_KEYCHAIN) expect(process.platform).not.toBe('win32');
      return;
    }
    const fake = await fakeOAuthServer();
    servers.push(fake);
    const dir = mkdtempSync(join(tmpdir(), 'zs-mcp-oauth-'));
    const tag = `test-${randomBytes(4).toString('hex')}`;
    const account = (key: string) => `mcp-oauth:${tag}:${key}`;
    const oauth = new McpOAuth({
      dir,
      box: (key) => new TokenStore(join(dir, `mcp-oauth-${key}.bin`), account(key)),
      openUrl: browser,
    });
    const key = serverKey(fake.url);
    try {
      await oauth.login(fake.url);
      const stored = new Entry('zinarix-studio', account(key)).getPassword();
      expect(stored).toBeTruthy();
      expect((JSON.parse(stored!) as { r: string }).r).toBe(fake.refreshTokens()[0]);
      expect(existsSync(join(dir, `mcp-oauth-${key}.bin`))).toBe(false);
      expect(existsSync(join(dir, `mcp-oauth-${key}.bin.local`))).toBe(false);
      expect(await oauth.accessToken(fake.url)).toMatch(/^at-/);
      // Signing out removes the keychain entry.
      await oauth.logout(fake.url);
      let left: string | null = null;
      try {
        left = new Entry('zinarix-studio', account(key)).getPassword() ?? null;
      } catch {
        left = null;
      }
      expect(left).toBeNull();
    } finally {
      try {
        new Entry('zinarix-studio', account(key)).deletePassword();
      } catch {
        /* already gone */
      }
    }
  });
});
