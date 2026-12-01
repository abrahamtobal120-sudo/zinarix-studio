import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type TLSSocket } from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));

const { PhoneRemote, deviceName, lanAddress } = await import('../src/main/phone/phone.js');
type Remote = InstanceType<typeof PhoneRemote>;

const dirs: string[] = [];
const remotes: Remote[] = [];
afterEach(() => {
  for (const r of remotes.splice(0)) r.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function make(dir: string, tools?: ConstructorParameters<typeof PhoneRemote>[7]): Remote {
  const r = new PhoneRemote(
    () => undefined,
    () => undefined,
    { list: async () => [], pull: async () => '', open: async () => undefined },
    async () => true,
    () => join(dir, 'guard.json'),
    undefined,
    { file: () => join(dir, 'phone-remote.json'), seal: (s) => `S:${s}`, open: (s) => s.slice(2) },
    tools,
  );
  remotes.push(r);
  return r;
}

const ip = lanAddress();

/** Fingerprint pinned per host:port (as the Android app keeps it from the link). */
const pins = new Map<string, string>();

/** The status link (https://ip:port/#fp=…): base address, and its fingerprint is pinned. */
function lan(st: { url?: string }): string {
  const u = new URL(st.url!);
  expect(u.protocol).toBe('https:');
  const fp = new URLSearchParams(u.hash.slice(1)).get('fp') ?? '';
  expect(fp).toMatch(/^[0-9a-f]{64}$/);
  pins.set(u.host, fp);
  return `https://${u.host}`;
}

/** A TLS connection that only goes on if the server shows the pinned certificate. */
function pinnedSocket(host: string, port: number, fp: string): Promise<TLSSocket> {
  return new Promise((ok, fail) => {
    // Not checked against any authority: the certificate is accepted by its SHA-256 only.
    const s = connect({ host, port, rejectUnauthorized: false }, () => {
      const got = s.getPeerCertificate().fingerprint256.replace(/:/g, '').toLowerCase();
      if (got === fp) return ok(s);
      s.destroy();
      fail(new Error('certificate does not match the pinned one'));
    });
    s.on('error', fail);
  });
}

/**
 * fetch-like: https goes through the pinned socket (nothing is sent before the certificate
 * matched), http is plain fetch.
 */
async function get(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url);
  // Plain fetch, once more if the keep-alive socket of a closed connection was reused.
  if (u.protocol === 'http:') return fetch(url, init).catch(() => fetch(url, init));
  const fp = pins.get(u.host);
  if (!fp) throw new Error(`no pinned certificate for ${u.host}`);
  const sock = await pinnedSocket(u.hostname, Number(u.port), fp);
  return await new Promise<Response>((ok, fail) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: init.method ?? 'GET',
        headers: init.headers as Record<string, string> | undefined,
        createConnection: () => sock,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          sock.destroy();
          const body = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers))
            if (typeof v === 'string') headers.set(k, v);
          ok(
            new Response(res.statusCode === 204 || !body.length ? null : body, {
              status: res.statusCode,
              headers,
            }),
          );
        });
      },
    );
    req.on('error', fail);
    req.end(typeof init.body === 'string' ? init.body : undefined);
  });
}

describe.skipIf(!ip)('phone remote survives a restart', () => {
  it('keeps the paired phone, the link and the on switch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const a = make(dir);
    const st = await a.start();
    expect(st.running).toBe(true);
    const base = lan(st);
    const pair = await get(`${base}/api/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130',
      },
      body: JSON.stringify({ pin: st.pin }),
    });
    expect(pair.status).toBe(200);
    const { token } = (await pair.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}` };
    expect((await get(`${base}/api/me`, { headers: auth })).status).toBe(200);
    // The token itself is never written to disk, only its hash.
    expect(readFileSync(join(dir, 'phone-remote.json'), 'utf8')).not.toContain(token);
    const key = JSON.parse(readFileSync(join(dir, 'phone-remote.json'), 'utf8')).key as string;

    // Zinarix closes (not the user turning it off) and opens again.
    a.stop();
    remotes.splice(remotes.indexOf(a), 1);
    const b = make(dir);
    expect(b.wanted().enabled).toBe(true);
    const st2 = await b.start();
    // Same address (the fixed port, unless something else holds it on this machine).
    if (base.endsWith(':47390')) expect(lan(st2)).toBe(base);
    // Same certificate after a restart: the phone's pin still matches.
    expect(st2.fingerprint).toBe(st.fingerprint);
    const base2 = lan(st2);
    expect(st2.phones).toBe(1);
    expect(st2.devices![0]!.name).toBe('Pixel 8 · Chrome');
    const me = await get(`${base2}/api/me`, { headers: auth });
    expect(me.status).toBe(200);
    expect(JSON.parse(readFileSync(join(dir, 'phone-remote.json'), 'utf8')).key).toBe(key);

    // Renaming, then unpairing from the phone.
    expect(
      (
        await get(`${base2}/api/rename`, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Mi celular' }),
        })
      ).status,
    ).toBe(200);
    expect(b.devices()[0]!.name).toBe('Mi celular');
    await get(`${base2}/api/unpair`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect((await get(`${base2}/api/me`, { headers: auth })).status).toBe(401);

    // Turned off by the user: it stays off next time.
    b.stop(true);
    expect(make(dir).wanted().enabled).toBe(false);
  });

  it('serves the install manifest and checks the fixed tunnel settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const a = make(dir);
    const st = await a.start();
    const m = await get(`${lan(st)}/manifest.webmanifest`);
    expect(m.status).toBe(200);
    expect(((await m.json()) as { start_url: string }).start_url).toBe('/');
    await expect(a.setFixed({ host: 'not a host', token: 'x'.repeat(60) })).rejects.toThrow();
    await expect(a.setFixed({ host: 'z.example.com', token: 'short' })).rejects.toThrow();
    const ok = await a.setFixed({
      host: 'https://Z.Example.com/',
      token: `cloudflared tunnel run --token ${'eyJh'.padEnd(80, 'A')}`,
    });
    expect(ok.fixedHost).toBe('z.example.com');
    const saved = JSON.parse(readFileSync(join(dir, 'phone-remote.json'), 'utf8'));
    expect(saved.fixed.token.startsWith('S:eyJh')).toBe(true);
    expect((await a.setFixed(null)).fixedHost).toBeUndefined();
  });

  it('hands out the bundled Android app from this computer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const a = make(dir);
    const none = await a.start();
    const base = lan(none);
    expect(none.apkUrl).toBeUndefined();
    expect((await get(`${base}/Zinarix-Remote.apk`)).status).not.toBe(200);
    const apk = join(dir, 'Zinarix-Remote.apk');
    writeFileSync(apk, Buffer.from('PK\x03\x04 fake apk'));
    a.appApk = apk;
    // A phone browser downloads it: never offered over plain http on the network (anyone on
    // the Wi-Fi could swap it) unless the user allowed the browser without encryption.
    expect(a.status().apkUrl).toBeUndefined();
    const plainApk = await get(`http://${new URL(base).host}/Zinarix-Remote.apk`);
    expect(plainApk.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await plainApk.text()).toContain('Usa una conexión cifrada');
    const res = await get(`${base}/Zinarix-Remote.apk`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('PK\x03\x04 fake apk');
    // The panel (the Android app's user agent) links to it instead of GitHub.
    const app = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) ZinarixRemote/0.7.0' };
    expect(await (await get(`${base}/`, { headers: app })).text()).toContain(
      'const APP_APK = "/Zinarix-Remote.apk"',
    );
    const st = a.setLanBrowser(true);
    expect(st.apkUrl).toBe(`${st.browserUrl}/Zinarix-Remote.apk`);
    expect((await get(st.apkUrl!)).status).toBe(200);
  });
});

describe.skipIf(!ip)('phone remote: Zinarix settings', () => {
  it('reads and changes the settings, rejects the rest and obeys the switch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const patches: unknown[] = [];
    const view = { version: '1.0.0', theme: 'dark', prefs: { fontSize: 14 } };
    const a = make(dir, {
      config: {
        get: async () => view as never,
        set: async (p) => {
          patches.push(p);
          if (p.defaultModel === 'x/unknown') throw new Error('Modelo desconocido');
        },
      },
    });
    const st = await a.start();
    const base = lan(st);
    const pair = await get(`${base}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: st.pin }),
    });
    const { token } = (await pair.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const set = (body: unknown) =>
      get(`${base}/api/config`, { method: 'POST', headers: auth, body: JSON.stringify(body) });

    expect((await get(`${base}/api/caps`, { headers: auth }).then((r) => r.json())).config).toBe(
      true,
    );
    const g = await get(`${base}/api/config`, { headers: auth });
    expect(g.status).toBe(200);
    expect(((await g.json()) as { version: string }).version).toBe('1.0.0');
    expect((await get(`${base}/api/config`)).status).toBe(401);

    expect((await set({ theme: 'nord', prefs: { fontSize: 16, uiZoom: 125 } })).status).toBe(200);
    expect((await set({ role: { role: 'agent', ref: null } })).status).toBe(200);
    expect((await set({ budget: { provider: 'openai', monthly: 20 } })).status).toBe(200);
    expect(patches).toHaveLength(3);
    // Keys, shortcuts, commands and odd values stay on the computer.
    expect((await set({ prefs: { keybindings: {} } })).status).toBe(400);
    expect((await set({ prefs: { lspCommands: { py: 'calc.exe' } } })).status).toBe(400);
    expect((await set({ prefs: { uiZoom: 133 } })).status).toBe(400);
    expect((await set({ theme: 'hacker' })).status).toBe(400);
    expect((await set({ apiKey: 'sk-1' })).status).toBe(400);
    expect(patches).toHaveLength(3);
    const bad = await set({ defaultModel: 'x/unknown' });
    expect(bad.status).toBe(409);
    expect(((await bad.json()) as { error: string }).error).toBe('Modelo desconocido');

    // Turned off on the computer.
    a.setAllow({ files: true, terminal: true, git: true, config: false });
    expect((await get(`${base}/api/config`, { headers: auth })).status).toBe(403);
    expect((await set({ theme: 'dark' })).status).toBe(403);
    // The other switches keep it off.
    a.setAllow({ files: false, terminal: true, git: true });
    expect(a.allowed().config).toBe(false);
  });

  it('builds a page whose script parses and has the settings screen', async () => {
    const { phonePage } = await import('../src/main/phone/phonePage.js');
    for (const lang of ['es', 'en'] as const) {
      const html = phonePage('n0nce', lang);
      const js = html.slice(
        html.indexOf('<script nonce="n0nce">') + 22,
        html.lastIndexOf('</script>'),
      );
      expect(() => new Function(js)).not.toThrow();
      expect(js).toContain('async function openConfig()');
      expect(html).toContain('id="config2"');
    }
  });
});

describe('deviceName', () => {
  it('names common phones', () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1')).toBe(
      'iPhone · Safari',
    );
    expect(deviceName('Mozilla/5.0 (Linux; Android 10; K) Chrome/130 Mobile Safari/537.36')).toBe(
      'Android · Chrome',
    );
    expect(
      deviceName('Mozilla/5.0 (Linux; Android 13; SM-S911B) SamsungBrowser/23.0 Chrome/115'),
    ).toBe('SM-S911B · Samsung Internet');
  });
});

describe.skipIf(!ip)('D1: a stolen phone token is worth less', () => {
  async function paired(dir: string, tools?: Parameters<typeof make>[1]) {
    const a = make(dir, tools);
    const st = await a.start();
    const base = lan(st);
    const pair = await get(`${base}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: st.pin }),
    });
    const { token } = (await pair.json()) as { token: string };
    return {
      a,
      base,
      auth: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    };
  }

  it('gives no terminal until it is turned on at the computer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const terminals = { list: async () => [] } as never;
    const { a, base, auth } = await paired(dir, { terminals });
    const caps = () => get(`${base}/api/caps`, { headers: auth }).then((r) => r.json());
    expect(((await caps()) as { terminal: boolean }).terminal).toBe(false);
    a.setAllow({ files: true, terminal: true, git: true });
    expect(((await caps()) as { terminal: boolean }).terminal).toBe(true);
  });

  it('cannot switch a chat to full access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { base, auth } = await paired(dir);
    const act = (body: unknown) =>
      get(`${base}/api/action`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
    expect((await act({ kind: 'mode', mode: 'full' })).status).toBe(403);
    expect((await act({ kind: 'mode', mode: 'agent' })).status).toBe(200);
  });

  it('forgets a phone that was not used for 30 days', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { a, base, auth } = await paired(dir);
    expect((await get(`${base}/api/me`, { headers: auth })).status).toBe(200);
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 31 * 24 * 60 * 60 * 1000);
    try {
      expect((await get(`${base}/api/me`, { headers: auth })).status).toBe(401);
    } finally {
      spy.mockRestore();
    }
    expect(a.status().phones).toBe(0);
    expect((await get(`${base}/api/me`, { headers: auth })).status).toBe(401);
  });
});

describe.skipIf(!ip)('D1: HTTPS with the certificate pinned at pairing', () => {
  async function started(dir: string) {
    const a = make(dir);
    const st = await a.start();
    const base = lan(st);
    const port = Number(new URL(base).port);
    const pair = await get(`${base}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: st.pin }),
    });
    expect(pair.status).toBe(200);
    const { token } = (await pair.json()) as { token: string };
    return { a, st, base, port, token, auth: { Authorization: `Bearer ${token}` } };
  }

  it('the link carries the fingerprint of the saved certificate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { st } = await started(dir);
    const saved = JSON.parse(readFileSync(join(dir, 'phone-cert.json'), 'utf8')) as {
      cert: string;
    };
    const x = new X509Certificate(saved.cert);
    expect(x.fingerprint256.replace(/:/g, '').toLowerCase()).toBe(st.fingerprint);
    expect(st.url).toBe(`https://${ip}:${new URL(st.url!).port}/#fp=${st.fingerprint}`);
  });

  it('works over HTTPS with the pinned fingerprint and refuses another certificate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { base, port, auth } = await started(dir);
    const me = await get(`${base}/api/me`, { headers: auth });
    expect(me.status).toBe(200);
    // A client that pinned a different certificate sends nothing.
    await expect(pinnedSocket(ip!, port, 'ab'.repeat(32))).rejects.toThrow(/pinned/);
  });

  it('plain http on the network gets the notice, never data', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { base, auth, token } = await started(dir);
    const http = `http://${new URL(base).host}`;
    const page = await get(`${http}/`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Usa una conexión cifrada');
    expect(html).not.toContain('<script');
    for (const path of ['/api/me', '/api/caps', '/api/repos', `/api/events?token=${token}`]) {
      const r = await get(`${http}${path}`, { headers: auth });
      expect(r.status).toBe(426);
      expect(Object.keys((await r.json()) as object).sort()).toEqual(['error', 'https']);
    }
    // Not even pairing (the PIN would travel in the clear).
    const pair = await get(`${http}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '000000' }),
    });
    expect(pair.status).toBe(426);
    // A browser over the HTTPS of the network gets the notice too (the panel is for the app).
    expect(await (await get(`${base}/`)).text()).toContain('Usa una conexión cifrada');
  });

  it('the tunnel still reaches it over plain http on 127.0.0.1', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { port } = await started(dir);
    const r = await get(`http://127.0.0.1:${port}/`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<script nonce=');
  });

  it('the opt-in keeps plain http for the browser on the network', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { a, base, auth } = await started(dir);
    const http = `http://${new URL(base).host}`;
    expect(a.status().lanBrowser).toBe(false);
    const on = a.setLanBrowser(true);
    expect(on.browserUrl).toBe(http);
    expect(JSON.parse(readFileSync(join(dir, 'phone-remote.json'), 'utf8')).lanBrowser).toBe(true);
    expect(await (await get(`${http}/`)).text()).toContain('<script nonce=');
    expect((await get(`${http}/api/me`, { headers: auth })).status).toBe(200);
    a.setLanBrowser(false);
    expect((await get(`${http}/api/me`, { headers: auth })).status).toBe(426);
  });

  it('a new certificate makes every phone pair again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-phone-'));
    dirs.push(dir);
    const { a, st, base, port, auth } = await started(dir);
    const old = st.fingerprint!;
    const now = a.regenerateCert();
    expect(now.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(now.fingerprint).not.toBe(old);
    expect(now.phones).toBe(0);
    // The phone that pinned the old one refuses the server now…
    await expect(pinnedSocket(ip!, port, old)).rejects.toThrow(/pinned/);
    // …and with the new link its old token is no longer paired.
    expect(lan(now)).toBe(base);
    expect((await get(`${base}/api/me`, { headers: auth })).status).toBe(401);
    // Kept on disk: a restart serves the new one.
    a.stop();
    remotes.splice(remotes.indexOf(a), 1);
    expect((await make(dir).start()).fingerprint).toBe(now.fingerprint);
  });
});
