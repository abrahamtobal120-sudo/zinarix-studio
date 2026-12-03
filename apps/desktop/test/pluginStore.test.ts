import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyCatalogSignature } from '@omni/core';
import { McpManager } from '../src/main/mcp.js';
import type { SecretBox } from '../src/main/mcpOAuth.js';
import { PluginManager } from '../src/main/plugins.js';
import { PluginStore, parseStoreCatalog, storeEntryIssues } from '../src/main/pluginStore.js';
import {
  compareVersions,
  searchStore,
  type StoreCatalog,
  type StoreEntry,
} from '../src/shared/pluginStore.js';

/**
 * 4.3b: the plugin store. The real catalog/plugins.json is signed and every entry installs;
 * a catalog that fails the signature (or is older) is never used; one click installs; the
 * keys asked for at install go to the keychain and reach the MCP server; a .zip must match
 * the SHA-256 the signed catalog pins; updates keep the values.
 */

const REPO = join(__dirname, '..', '..', '..');
const REAL = join(REPO, 'catalog', 'plugins.json');
const REAL_PUB = readFileSync(join(REPO, 'catalog', 'keys', 'catalog.pub'), 'utf8');
const SERVER = join(__dirname, 'fixtures', 'store', 'keyed-server.mjs');
const fwd = (p: string) => p.split(sep).join('/');

function keypair(): { priv: KeyObject; pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { priv: privateKey, pub: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}

/** Writes `catalog` and its detached signature; returns the bytes and the signature. */
function writeSigned(file: string, catalog: unknown, priv: KeyObject) {
  const data = Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`);
  const sig = `${sign(null, data, priv).toString('base64')}\n`;
  writeFileSync(file, data);
  writeFileSync(`${file}.sig`, sig);
  return { data, sig };
}

/** A .zip (stored) of a folder. */
function zipFolder(dir: string): Buffer {
  const files: [string, Buffer][] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push([fwd(relative(dir, p)), readFileSync(p)]);
    }
  };
  walk(dir);
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x800, 6);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    local.push(h, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

/** A keychain in memory (what TokenStore is in the app). */
function memKeychain() {
  const mem = new Map<string, string>();
  const box = (account: string): SecretBox => ({
    get: () => mem.get(account) ?? null,
    set: (v: string) => void mem.set(account, v),
    delete: () => void mem.delete(account),
  });
  return { mem, box };
}

/** Every file under a folder, as text (to look for a key that must not be there). */
function allText(dir: string): string {
  if (!existsSync(dir)) return '';
  let out = '';
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) out += readFileSync(join(e.parentPath, e.name), 'utf8');
  return out;
}

const skillEntry: StoreEntry = {
  id: 'hello-skill',
  name: 'Hola',
  description: 'Una skill y un comando de prueba',
  author: 'Pruebas',
  version: '1.0.0',
  kind: 'skill',
  categories: ['Pruebas'],
  keywords: ['saludo'],
  inputs: [],
  source: {
    type: 'files',
    files: {
      'skills/hello/SKILL.md': '---\nname: hello\ndescription: Says hello\n---\nSay hello.\n',
      'commands/hi.md': '---\ndescription: Greets\n---\nGreet $ARGUMENTS\n',
    },
  },
};

const keyedEntry: StoreEntry = {
  id: 'keyed',
  name: 'Servidor con clave',
  description: 'Un servidor MCP que pide una clave de API',
  author: 'Pruebas',
  version: '1.0.0',
  kind: 'mcp',
  categories: ['Pruebas'],
  keywords: ['api'],
  inputs: [
    {
      key: 'api_key',
      title: 'Clave de la API',
      sensitive: true,
      required: true,
      url: 'https://example.com/keys',
    },
    { key: 'region', title: 'Región', sensitive: false, required: false, default: 'us' },
  ],
  source: {
    type: 'mcp',
    servers: {
      keyed: {
        command: process.execPath,
        args: [SERVER, '--region=${user_config.region}'],
        env: { DEMO_API_KEY: '${user_config.api_key}' },
      },
    },
  },
};

const catalogOf = (serial: number, plugins: StoreEntry[]): StoreCatalog => ({
  version: 1,
  serial,
  updated: `2026-11-${String(serial).padStart(2, '0')}`,
  plugins,
});

let tmp: string;
let http: Server;
let base: string;
/** What the local web server answers: path → body (or a status code). */
let routes: Map<string, Buffer | number>;

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'zs-store-'));
  routes = new Map();
  http = createServer((req, res) => {
    const r = routes.get(req.url ?? '');
    if (r === undefined || typeof r === 'number') {
      res.writeHead(typeof r === 'number' ? r : 404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(r);
  });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((ok) => http.close(() => ok()));
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** A store over a bundled catalog signed with `priv`. */
function makeStore(
  catalog: StoreCatalog,
  k: { priv: KeyObject; pub: string },
  opts: { box?: (a: string) => SecretBox; now?: () => number } = {},
) {
  const bundled = join(tmp, 'bundled');
  mkdirSync(bundled, { recursive: true });
  writeSigned(join(bundled, 'plugins.json'), catalog, k.priv);
  const plugins = new PluginManager(join(tmp, 'plugins'));
  if (opts.box) plugins.secrets = opts.box;
  const store = new PluginStore({
    plugins,
    dir: join(tmp, 'store'),
    bundledFile: join(bundled, 'plugins.json'),
    publicKey: k.pub,
    updateUrl: `${base}/catalog/plugins.json`,
    ...(opts.now ? { now: opts.now } : {}),
  });
  return { plugins, store };
}

describe('plugin store (4.3b)', () => {
  it('the real catalog/plugins.json is signed, valid, and every entry installs', async () => {
    const data = readFileSync(REAL);
    const sig = readFileSync(`${REAL}.sig`, 'utf8');
    expect(verifyCatalogSignature(data, sig, REAL_PUB)).toBe(true);
    // the signing script checks both catalogs
    const script = join(REPO, 'scripts', 'sign-catalog.mjs');
    const ok = spawnSync(process.execPath, [script, 'verify'], { encoding: 'utf8' });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/signature OK: .*providers\.json/);
    expect(ok.stdout).toMatch(/signature OK: .*plugins\.json/);
    // one byte changed and the signature no longer holds (script and app agree)
    const bad = join(tmp, 'plugins.json');
    writeFileSync(bad, data.toString('utf8').replace(/"serial": \d+/, '"serial": 99'));
    writeFileSync(`${bad}.sig`, sig);
    expect(verifyCatalogSignature(readFileSync(bad), sig, REAL_PUB)).toBe(false);
    const no = spawnSync(process.execPath, [script, 'verify', bad], { encoding: 'utf8' });
    expect(no.status).toBe(1);
    expect(no.stdout).toContain('signature INVALID');

    const { catalog, skipped } = parseStoreCatalog(data.toString('utf8'));
    expect(skipped).toEqual([]);
    const raw = JSON.parse(data.toString('utf8')) as { plugins: unknown[] };
    for (const p of raw.plugins) expect(storeEntryIssues(p)).toEqual([]);
    expect(catalog.plugins.length).toBeGreaterThanOrEqual(10);
    expect(new Set(catalog.plugins.map((p) => p.id)).size).toBe(catalog.plugins.length);
    // 4.4b: the ACP agents too (installed in acpStore.test.ts, not as plugins).
    expect(new Set(catalog.plugins.map((p) => p.kind))).toEqual(
      new Set(['mcp', 'skill', 'plugin', 'acp']),
    );
    const pluginIds = catalog.plugins.filter((p) => p.kind !== 'acp').map((p) => p.id);
    // every ${user_config.X} of a server is one of the entry's inputs
    for (const p of catalog.plugins)
      if (p.source.type === 'mcp') {
        const refs = [...JSON.stringify(p.source.servers).matchAll(/\$\{user_config\.(\w+)\}/g)];
        for (const m of refs) expect(p.inputs.map((i) => i.key)).toContain(m[1]);
        // keys go through env or headers, never on the command line (Settings shows it)
        for (const cfg of Object.values(p.source.servers))
          for (const i of p.inputs.filter((x) => x.sensitive))
            expect(JSON.stringify(cfg.args ?? [])).not.toContain(`user_config.${i.key}`);
      }

    // install every entry of the real catalog (no network: the servers are not started)
    const kc = memKeychain();
    const plugins = new PluginManager(join(tmp, 'plugins'));
    plugins.secrets = kc.box;
    const store = new PluginStore({
      plugins,
      dir: join(tmp, 'store'),
      bundledFile: REAL,
      publicKey: REAL_PUB,
      updateUrl: `${base}/nothing.json`,
    });
    const st = store.status();
    expect(st.source).toBe('bundled');
    expect(st.error).toBeUndefined();
    for (const it of st.items.filter((x) => x.kind !== 'acp')) {
      const values = Object.fromEntries(
        it.inputs
          .filter((i) => i.required && !i.default)
          .map((i) => [i.key, i.sensitive ? `secret-${it.id}-1234` : join(tmp, 'carpeta')]),
      );
      const info = await store.install(it.id, values);
      expect(info.name).toBe(it.id);
      expect(info.missing).toEqual([]);
    }
    const list = plugins.list();
    expect(list.filter((p) => p.error)).toEqual([]);
    expect(list.map((p) => p.name).sort()).toEqual(pluginIds.sort());
    expect(
      store
        .status()
        .items.filter((i) => i.kind !== 'acp')
        .every((i) => i.installed && !i.update),
    ).toBe(true);
    // the skills, commands and subagent of the file entries reach the agent's kit
    const kit = plugins.kit();
    expect(kit.skills.map((s) => s.name)).toContain('conventional-commits');
    expect(kit.commands.map((c) => c.name)).toEqual(expect.arrayContaining(['commit', 'revisar']));
    expect(kit.agents.map((a) => a.name)).toContain('revisor');
    // the MCP servers get the keys…
    const servers = Object.fromEntries(
      plugins.mcpServers().flatMap((p) => Object.entries(p.servers)),
    );
    expect(servers.github?.headers).toEqual({ Authorization: 'Bearer secret-github-mcp-1234' });
    expect((servers['brave-search']?.env as Record<string, string>).BRAVE_API_KEY).toBe(
      'secret-brave-search-1234',
    );
    expect(servers.filesystem?.args).toContain(join(tmp, 'carpeta'));
    // …but no key is written to a file: only the keychain has them
    const files = allText(join(tmp, 'plugins')) + allText(join(tmp, 'store'));
    expect(files).not.toContain('secret-');
    expect(kc.mem.get('plugin-config:stripe')).toContain('secret-stripe-1234');
  }, 60_000);

  it('a catalog that fails the signature is not used', () => {
    const k = keypair();
    const other = keypair();
    // signed with another key
    let { store } = makeStore(catalogOf(1, [skillEntry]), { priv: other.priv, pub: k.pub });
    let st = store.status();
    expect(st.items).toEqual([]);
    expect(st.error).toMatch(/firma/);
    // signed right, then edited
    rmSync(join(tmp, 'plugins'), { recursive: true, force: true });
    ({ store } = makeStore(catalogOf(1, [skillEntry]), k));
    expect(store.status().items.map((i) => i.id)).toEqual(['hello-skill']);
    const file = join(tmp, 'bundled', 'plugins.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('Una skill', 'Otra skill'));
    ({ store } = (() => {
      const plugins = new PluginManager(join(tmp, 'plugins'));
      return {
        store: new PluginStore({
          plugins,
          dir: join(tmp, 'store2'),
          bundledFile: file,
          publicKey: k.pub,
        }),
      };
    })());
    st = store.status();
    expect(st.items).toEqual([]);
    expect(st.error).toMatch(/firma/);
    // an entry this build does not understand is left out, the rest stays
    const parsed = parseStoreCatalog(
      JSON.stringify({
        ...catalogOf(1, [skillEntry]),
        plugins: [{ ...skillEntry, id: 'future', source: { type: 'docker' } }, skillEntry],
      }),
    );
    expect(parsed.catalog.plugins.map((p) => p.id)).toEqual(['hello-skill']);
    expect(parsed.skipped).toEqual(['future']);
    // file entries cannot write outside the plugin nor their own manifest
    for (const bad of ['../x.md', '/abs.md', 'a/../../x.md', 'zinarix-plugin.json', 'C:/x.md'])
      expect(
        storeEntryIssues({ ...skillEntry, source: { type: 'files', files: { [bad]: 'x' } } }),
      ).not.toEqual([]);
    // a zip from plain http is only allowed from this PC
    expect(
      storeEntryIssues({
        ...skillEntry,
        source: { type: 'zip', url: 'http://example.com/a.zip', sha256: 'a'.repeat(64) },
      }),
    ).not.toEqual([]);
  });

  it('looks for a newer catalog: signed and newer is used; bad signature, older or offline are not', async () => {
    const k = keypair();
    let now = 1_000_000;
    const { store } = makeStore(catalogOf(5, [skillEntry]), k, { now: () => now });
    expect(store.status()).toMatchObject({ source: 'bundled', serial: 5, stale: true });

    // newer and signed with the key in the app → used, and kept for the next start
    const v6 = writeSigned(
      join(tmp, 'v6.json'),
      catalogOf(6, [skillEntry, { ...keyedEntry }]),
      k.priv,
    );
    routes.set('/catalog/plugins.json', v6.data);
    routes.set('/catalog/plugins.json.sig', Buffer.from(v6.sig));
    let st = await store.refresh();
    expect(st).toMatchObject({ source: 'update', serial: 6, stale: false });
    expect(st.error).toBeUndefined();
    expect(st.items.map((i) => i.id)).toEqual(['hello-skill', 'keyed']);
    const again = new PluginStore({
      plugins: new PluginManager(join(tmp, 'plugins')),
      dir: join(tmp, 'store'),
      bundledFile: join(tmp, 'bundled', 'plugins.json'),
      publicKey: k.pub,
      now: () => now,
    });
    expect(again.status()).toMatchObject({ source: 'update', serial: 6, stale: false });

    // a tampered download (or signed by someone else) is refused; the current one stays
    routes.set(
      '/catalog/plugins.json',
      Buffer.from(v6.data.toString().replace('"serial": 6', '"serial": 7')),
    );
    st = await store.refresh();
    expect(st.error).toMatch(/firma/);
    expect(st.serial).toBe(6);
    const evil = keypair();
    const signedByOther = writeSigned(join(tmp, 'v9.json'), catalogOf(9, []), evil.priv);
    routes.set('/catalog/plugins.json', signedByOther.data);
    routes.set('/catalog/plugins.json.sig', Buffer.from(signedByOther.sig));
    st = await store.refresh();
    expect(st.error).toMatch(/firma/);
    expect(st.items).toHaveLength(2);

    // an older signed catalog is not taken back (rollback)
    const v4 = writeSigned(join(tmp, 'v4.json'), catalogOf(4, []), k.priv);
    routes.set('/catalog/plugins.json', v4.data);
    routes.set('/catalog/plugins.json.sig', Buffer.from(v4.sig));
    st = await store.refresh();
    expect(st.error).toMatch(/más viejo/);
    expect(st.serial).toBe(6);

    // offline / not published: says so, keeps working
    routes.clear();
    st = await store.refresh();
    expect(st.error).toMatch(/HTTP 404/);
    expect(st.items).toHaveLength(2);

    // it asks again after 6 hours
    expect(store.status().stale).toBe(false);
    now += 6 * 60 * 60 * 1000 + 1;
    expect(store.status().stale).toBe(true);
  });

  it('one click installs a skill and its command reaches the agent', async () => {
    const k = keypair();
    const { plugins, store } = makeStore(catalogOf(1, [skillEntry]), k);
    expect(store.status().items[0]!.installed).toBeUndefined();
    const info = await store.install('hello-skill');
    expect(info).toMatchObject({ name: 'hello-skill', version: '1.0.0', format: 'zinarix' });
    expect(plugins.kit().skills.map((s) => s.name)).toEqual(['hello']);
    expect(plugins.kit().commands.map((c) => c.name)).toEqual(['hi']);
    expect(store.status().items[0]).toMatchObject({
      installed: '1.0.0',
      update: false,
      enabled: true,
    });
    // removed from Settings → Plugins: the store shows it as not installed
    await plugins.remove('hello-skill');
    expect(store.status().items[0]!.installed).toBeUndefined();
    await expect(store.install('nope')).rejects.toThrow(/no tiene «nope»/);
  });

  it('asks for the key at install, keeps it in the keychain, and the MCP server gets it', async () => {
    const k = keypair();
    const kc = memKeychain();
    const { plugins, store } = makeStore(catalogOf(1, [keyedEntry]), k, { box: kc.box });
    // without the key nothing is installed
    await expect(store.install('keyed')).rejects.toThrow(/Falta: Clave de la API/);
    await expect(store.install('keyed', { api_key: '  ' })).rejects.toThrow(/Falta/);
    expect(plugins.list()).toEqual([]);
    expect(kc.mem.size).toBe(0);

    // zinarix-ignore: valor falso de la prueba
    const info = await store.install('keyed', { api_key: 'sk-test-123' });
    expect(info.missing).toEqual([]);
    expect(info.inputs.map((i) => i.key)).toEqual(['api_key', 'region']);
    // zinarix-ignore: valor falso de la prueba
    expect(JSON.parse(kc.mem.get('plugin-config:keyed')!)).toEqual({ api_key: 'sk-test-123' });
    expect(allText(join(tmp, 'plugins'))).not.toContain('sk-test-123');
    expect(store.status().items[0]).toMatchObject({
      installed: '1.0.0',
      saved: ['api_key'],
      values: {},
      missing: [],
    });

    const m = new McpManager(join(tmp, 'mcp'));
    mkdirSync(join(tmp, 'mcp'));
    m.plugins = plugins;
    plugins.onChange(() => m.sync());
    try {
      expect((await m.tools(undefined)).map((t) => t.name)).toEqual(['mcp__keyed__whoami']);
      expect((await m.call('mcp__keyed__whoami', {})).text).toContain('key=sk-test-123 region=us');
      // Configure: another region (plain, saved in plugins.json) and the same key
      store.configure('keyed', { region: 'eu' });
      await m.tools(undefined);
      expect((await m.call('mcp__keyed__whoami', {})).text).toContain('key=sk-test-123 region=eu');
      expect(store.status().items[0]!.values).toEqual({ region: 'eu' });
      // clearing the key: the server stops waiting for it (it would fail without it)
      store.configure('keyed', { api_key: null });
      expect(store.status().items[0]!.missing).toEqual(['api_key']);
      expect(await m.tools(undefined)).toEqual([]);
      // zinarix-ignore: valor falso de la prueba
      store.configure('keyed', { api_key: 'sk-new-456' });
      await m.tools(undefined);
      expect((await m.call('mcp__keyed__whoami', {})).text).toContain('key=sk-new-456');
      // removing the plugin takes its key out of the keychain
      await plugins.remove('keyed');
      expect(kc.mem.size).toBe(0);
      expect(m.status()).toEqual([]);
    } finally {
      m.shutdown();
    }
  }, 30_000);

  it('a .zip must match the SHA-256 the signed catalog pins', async () => {
    const k = keypair();
    const src = join(tmp, 'src', 'zipped');
    mkdirSync(join(src, 'skills', 'zipped-skill'), { recursive: true });
    writeFileSync(
      join(src, 'zinarix-plugin.json'),
      JSON.stringify({ name: 'zipped', version: '2.0.0', description: 'Desde un zip' }),
    );
    writeFileSync(
      join(src, 'skills', 'zipped-skill', 'SKILL.md'),
      '---\nname: zipped-skill\ndescription: From a zip\n---\nBody\n',
    );
    const zip = zipFolder(src);
    const sha = createHash('sha256').update(zip).digest('hex');
    routes.set('/z/zipped.zip', zip);
    const zipEntry = (over: Partial<StoreEntry> = {}, sha256 = sha): StoreEntry => ({
      ...skillEntry,
      id: 'zipped',
      name: 'Zip',
      version: '2.0.0',
      kind: 'plugin',
      source: { type: 'zip', url: `${base}/z/zipped.zip`, sha256, size: zip.length },
      ...over,
    });
    // another .zip behind the same address (or a changed one) is refused
    let { plugins, store } = makeStore(catalogOf(1, [zipEntry({}, 'b'.repeat(64))]), k);
    await expect(store.install('zipped')).rejects.toThrow(/SHA-256 distinto/);
    expect(plugins.list()).toEqual([]);
    expect(readdirSync(join(tmp, 'plugins')).filter((n) => n.startsWith('.'))).toEqual([]);
    // the plugin inside must be the one the catalog names
    ({ plugins, store } = makeStore(catalogOf(1, [zipEntry({ id: 'otro' })]), k));
    await expect(store.install('otro')).rejects.toThrow(/se llama «zipped», no «otro»/);
    expect(plugins.list()).toEqual([]);
    // the right one installs
    ({ plugins, store } = makeStore(catalogOf(1, [zipEntry()]), k));
    expect(store.status().items[0]!.runs).toMatch(/^zip .* 127\.0\.0\.1/);
    await store.install('zipped');
    expect(plugins.kit().skills.map((s) => s.name)).toEqual(['zipped-skill']);
    routes.delete('/z/zipped.zip');
  });

  it('updates keep the values; a new required value is asked for; update all', async () => {
    const k = keypair();
    const kc = memKeychain();
    const { plugins, store } = makeStore(catalogOf(1, [skillEntry, keyedEntry]), k, {
      box: kc.box,
    });
    await store.install('hello-skill');
    await store.install('keyed', { api_key: 'sk-keep', region: 'mx' });
    expect(store.status().items.filter((i) => i.update)).toEqual([]);

    const v2 = writeSigned(
      join(tmp, 'v2.json'),
      catalogOf(2, [
        {
          ...skillEntry,
          version: '1.1.0',
          source: {
            type: 'files',
            files: {
              ...(skillEntry.source as { files: Record<string, string> }).files,
              'commands/bye.md': '---\ndescription: Says bye\n---\nBye\n',
            },
          },
        },
        { ...keyedEntry, version: '1.0.1' },
      ]),
      k.priv,
    );
    routes.set('/catalog/plugins.json', v2.data);
    routes.set('/catalog/plugins.json.sig', Buffer.from(v2.sig));
    const st = await store.refresh();
    expect(st.items.map((i) => [i.id, i.installed, i.version, i.update])).toEqual([
      ['hello-skill', '1.0.0', '1.1.0', true],
      ['keyed', '1.0.0', '1.0.1', true],
    ]);
    // one update: values kept (the key in the keychain, the region in plugins.json)
    await store.update('keyed');
    const keyed = store.status().items.find((i) => i.id === 'keyed')!;
    expect(keyed).toMatchObject({ installed: '1.0.1', update: false, saved: ['api_key'] });
    expect(keyed.values).toEqual({ region: 'mx' });
    expect(JSON.parse(kc.mem.get('plugin-config:keyed')!)).toEqual({ api_key: 'sk-keep' });
    // update all: the rest
    expect(await store.updateAll()).toEqual({ updated: ['hello-skill'], failed: [] });
    expect(
      plugins
        .kit()
        .commands.map((c) => c.name)
        .sort(),
    ).toEqual(['bye', 'hi']);

    // a version that asks for a new required value cannot update without it
    const v3 = writeSigned(
      join(tmp, 'v3.json'),
      catalogOf(3, [
        {
          ...keyedEntry,
          version: '2.0.0',
          inputs: [
            ...keyedEntry.inputs,
            { key: 'project', title: 'Proyecto', sensitive: false, required: true },
          ],
        },
      ]),
      k.priv,
    );
    routes.set('/catalog/plugins.json', v3.data);
    routes.set('/catalog/plugins.json.sig', Buffer.from(v3.sig));
    await store.refresh();
    await expect(store.update('keyed')).rejects.toThrow(/Falta: Proyecto/);
    expect(store.status().items[0]!.installed).toBe('1.0.1');
    await store.install('keyed', { project: 'demo' });
    expect(store.status().items[0]).toMatchObject({ installed: '2.0.0', missing: [] });
    expect(JSON.parse(kc.mem.get('plugin-config:keyed')!)).toEqual({ api_key: 'sk-keep' });
  });

  it('search and version order', () => {
    const items = [skillEntry, keyedEntry].map((e) => ({
      ...e,
      requires: [],
      runs: '',
      update: e.id === 'keyed',
      conflict: false,
      missing: [],
      saved: [],
      values: {},
      ...(e.id === 'keyed' ? { installed: '0.9.0' } : {}),
    }));
    expect(searchStore(items, '').map((i) => i.id)).toEqual(['hello-skill', 'keyed']);
    expect(searchStore(items, 'SALUDO').map((i) => i.id)).toEqual(['hello-skill']);
    expect(searchStore(items, 'servidor clave').map((i) => i.id)).toEqual(['keyed']);
    expect(searchStore(items, 'region', 'all')).toEqual([]);
    expect(searchStore(items, 'pruebas').map((i) => i.id)).toEqual(['hello-skill', 'keyed']);
    expect(searchStore(items, '', 'mcp').map((i) => i.id)).toEqual(['keyed']);
    expect(searchStore(items, '', 'installed').map((i) => i.id)).toEqual(['keyed']);
    expect(searchStore(items, '', 'updates').map((i) => i.id)).toEqual(['keyed']);
    // accents do not matter
    expect(searchStore(items, 'pruébas')).toHaveLength(2);
    expect(compareVersions('1.10.0', '1.9.2')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('2.0.0-beta.1', '2.0.0')).toBe(-1);
    expect(compareVersions('v0.0.86', '0.0.9')).toBe(1);
  });
});
