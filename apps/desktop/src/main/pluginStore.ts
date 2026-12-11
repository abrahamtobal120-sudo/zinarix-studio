import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { verifyCatalogSignature } from '@omni/core';
import { z } from 'zod';
import {
  compareVersions,
  type StoreCatalog,
  type StoreEntry,
  type StoreInput,
  type StoreItem,
  type StoreStatus,
} from '../shared/pluginStore.js';
import { extractZip, loadPlugin, pluginRoots, type PluginManager } from './plugins.js';
import { npmPinned, type PluginReview } from '../shared/pluginScan.js';
import type { AcpAgentDef } from '../shared/acp.js';
import {
  acpAgentId,
  acpPlatformKey,
  acpReview,
  describeAcp,
  pickAcpDistribution,
  type AcpPick,
} from '../shared/acpStore.js';
import { installedAgentDef, type AcpInstaller, type InstalledAcp } from './acpStore.js';

/**
 * 4.3b — The plugin store. The catalog is catalog/plugins.json with its Ed25519 signature
 * (plugins.json.sig, the same key as providers.json: scripts/sign-catalog.mjs). The app ships
 * one; a newer one is downloaded from the repository and used only when its signature
 * verifies against the public key inside the app and its serial is not lower (no rollback).
 *
 * Installing: the values the plugin asks for are saved first (sensitive ones in the
 * keychain), then its files are built — a .zip downloaded and checked against the SHA-256 the
 * signed catalog pins, small text files, or a plugin with only MCP servers — and handed to
 * the PluginManager of 4.3a, which reads and copies them. "Update" does the same with the
 * newer catalog entry and keeps the values.
 *
 * No Electron here: main.ts gives it the folders, the public key and fetch.
 */

export const DEFAULT_CATALOG_URL =
  'https://raw.githubusercontent.com/abrahamtobal120-sudo/zinarix-studio/main/catalog/plugins.json';

/** Look for a newer catalog when the store opens, at most this often. */
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const MAX_CATALOG = 2 * 1024 * 1024;
const MAX_ZIP = 50 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_FILES_BYTES = 512 * 1024;
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const Input = z.object({
  key: z.string().regex(KEY_RE),
  title: z.string().min(1).max(80),
  description: z.string().max(400).optional(),
  sensitive: z.boolean().default(false),
  required: z.boolean().default(true),
  default: z.string().max(400).optional(),
  placeholder: z.string().max(120).optional(),
  url: z
    .string()
    .regex(/^https:\/\//)
    .max(400)
    .optional(),
});

const AcpArgs = z.array(z.string().max(200)).max(20);
const AcpEnv = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), z.string().max(400));

/** A relative path inside the plugin, with "/" (no "..", no absolute, no hidden git). */
function safeRel(p: string): boolean {
  if (!p || p.length > 200 || p.includes('\\') || p.startsWith('/') || /^[a-z]:/i.test(p))
    return false;
  const n = posix.normalize(p);
  return n === p && !n.startsWith('..') && !n.split('/').some((s) => s === '.git' || s === '..');
}

const Source = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('zip'),
    // http only to this PC (tests and a local catalog); everything else must be https.
    url: z
      .string()
      .max(1000)
      .regex(/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.number().int().positive().max(MAX_ZIP).optional(),
  }),
  z.object({
    type: z.literal('files'),
    files: z
      .record(z.string(), z.string())
      .refine((f) => Object.keys(f).length > 0 && Object.keys(f).length <= MAX_FILES, {
        message: `entre 1 y ${MAX_FILES} archivos`,
      })
      .refine((f) => Object.keys(f).every(safeRel), { message: 'ruta de archivo no válida' })
      .refine(
        (f) =>
          !Object.keys(f).some((k) =>
            /^((?:Varen|zinarix)-plugin\.json|\.(?:Varen|zinarix)-plugin\/)/.test(k),
          ),
        {
          message: 'el manifiesto lo escribe la tienda',
        },
      )
      .refine(
        (f) => Object.values(f).reduce((n, t) => n + Buffer.byteLength(t), 0) <= MAX_FILES_BYTES,
        { message: 'archivos demasiado grandes' },
      ),
  }),
  z.object({
    type: z.literal('mcp'),
    servers: z
      .record(z.string().regex(/^[A-Za-z0-9._-]{1,40}$/), z.record(z.string(), z.unknown()))
      .refine((s) => Object.keys(s).length > 0, { message: 'sin servidores' }),
  }),
  // 4.4b: an ACP agent, as the official ACP registry describes it (npx / binary per platform),
  // but with exact npm versions and a SHA-256 for every archive.
  z.object({
    type: z.literal('acp'),
    agent: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
      .optional(),
    distribution: z
      .object({
        npx: z
          .object({
            package: z
              .string()
              .max(214)
              .regex(/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@[\w.+-]+$/)
              .refine(npmPinned, { message: 'el paquete npm debe tener una versión exacta' }),
            args: AcpArgs.optional(),
            env: AcpEnv.optional(),
          })
          .strict()
          .optional(),
        binary: z
          .record(
            z.string().regex(/^(windows|darwin|linux)-(x86_64|aarch64)(-musl)?$/),
            z
              .object({
                archive: z
                  .string()
                  .max(1000)
                  .regex(/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/),
                sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
                cmd: z
                  .string()
                  .max(200)
                  .refine((c) => safeRel(c.replace(/^\.\//, '')), {
                    message: 'el programa debe estar dentro del archivo',
                  }),
                args: AcpArgs.optional(),
                env: AcpEnv.optional(),
              })
              .strict(),
          )
          .optional(),
      })
      .strict()
      .refine((d) => !!d.npx || Object.keys(d.binary ?? {}).length > 0, {
        message: 'sin npx ni binary',
      }),
  }),
]);

const Entry = z
  .object({
    id: z.string().regex(ID_RE),
    name: z.string().min(1).max(80),
    description: z.string().min(1).max(600),
    author: z.string().min(1).max(80),
    version: z.string().regex(/^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?$/),
    kind: z.enum(['mcp', 'skill', 'plugin', 'acp']),
    categories: z.array(z.string().max(40)).max(8).default([]),
    keywords: z.array(z.string().max(40)).max(20).default([]),
    homepage: z
      .string()
      .regex(/^https:\/\//)
      .max(400)
      .optional(),
    license: z.string().max(60).optional(),
    requires: z.array(z.string().max(40)).max(6).optional(),
    inputs: z.array(Input).max(20).default([]),
    source: Source,
  })
  // An ACP agent is the 'acp' kind, and asks for nothing: it logs in on its own.
  .refine((e) => (e.kind === 'acp') === (e.source.type === 'acp'), {
    message: "kind 'acp' va con source 'acp'",
    path: ['kind'],
  })
  .refine((e) => e.source.type !== 'acp' || e.inputs.length === 0, {
    message: 'un agente ACP no pide valores',
    path: ['inputs'],
  });

const Catalog = z.object({
  version: z.literal(1),
  serial: z.number().int().nonnegative(),
  updated: z.string().max(40),
  plugins: z.array(z.unknown()).max(2000),
});

/**
 * Reads a catalog. One entry this build does not understand (a newer source type) is left
 * out instead of taking the whole store down; duplicated ids keep the first.
 */
export function parseStoreCatalog(text: string): { catalog: StoreCatalog; skipped: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`plugins.json no es JSON válido (${(e as Error).message})`);
  }
  const head = Catalog.safeParse(raw);
  if (!head.success)
    throw new Error(
      `plugins.json no es un catálogo válido: ${head.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
    );
  const plugins: StoreEntry[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const p of head.data.plugins) {
    const e = Entry.safeParse(p);
    const id = (p as { id?: unknown } | null)?.id;
    if (!e.success || seen.has(e.data.id)) {
      skipped.push(typeof id === 'string' ? id : '?');
      continue;
    }
    seen.add(e.data.id);
    plugins.push(e.data as StoreEntry);
  }
  return { catalog: { ...head.data, plugins } as StoreCatalog, skipped };
}

/** Why an entry would not validate (for scripts/check-catalog.mjs and the tests). */
export function storeEntryIssues(p: unknown): string[] {
  const e = Entry.safeParse(p);
  return e.success ? [] : e.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

/** "npx -y @scope/pkg", "https://host/mcp", "3 archivos" — what the card says it runs. */
export function describeSource(e: StoreEntry): string {
  const s = e.source;
  if (s.type === 'files') {
    const n = Object.keys(s.files).length;
    return `${n} ${n === 1 ? 'archivo' : 'archivos'}`;
  }
  if (s.type === 'zip')
    return `zip${s.size ? ` ${(s.size / 1024 / 1024).toFixed(1)} MB` : ''} · ${new URL(s.url).host}`;
  if (s.type === 'acp') {
    const bins = Object.keys(s.distribution.binary ?? {}).length;
    return [
      s.distribution.npx ? `npm ${s.distribution.npx.package}` : '',
      bins ? `${bins} ${bins === 1 ? 'binario' : 'binarios'}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return Object.values(s.servers)
    .map((cfg) => {
      if (typeof cfg.url === 'string') return cfg.url;
      const args = Array.isArray(cfg.args) ? cfg.args.filter((a) => typeof a === 'string') : [];
      // The values of ${user_config.X} are not shown, just the name.
      return [String(cfg.command ?? ''), ...args]
        .join(' ')
        .replace(/\$\{user_config\.([A-Za-z0-9_]+)\}/g, '<$1>');
    })
    .join(' · ');
}

/** The entry's inputs as Claude Code's userConfig (what the plugin manifest carries). */
function userConfig(inputs: StoreInput[]): Record<string, unknown> {
  return Object.fromEntries(
    inputs.map((i) => [
      i.key,
      {
        title: i.title,
        ...(i.description ? { description: i.description } : {}),
        sensitive: i.sensitive,
        required: i.required,
        ...(i.default ? { default: i.default } : {}),
        ...(i.placeholder ? { placeholder: i.placeholder } : {}),
        ...(i.url ? { url: i.url } : {}),
      },
    ]),
  );
}

async function readLimited(res: Response, max: number, what: string): Promise<Buffer> {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > max) throw new Error(`${what} es demasiado grande.`);
  if (!res.body) return Buffer.from(await res.arrayBuffer());
  const chunks: Buffer[] = [];
  let n = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel();
      throw new Error(`${what} es demasiado grande.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export interface PluginStoreOptions {
  plugins: PluginManager;
  /** Where the downloaded catalog and the store's records live. */
  dir: string;
  /** The catalog that comes with the app (plugins.json; its .sig next to it). */
  bundledFile: string;
  /** Ed25519 public key (PEM) the catalogs must be signed with. */
  publicKey: string;
  /** Where a newer catalog is looked for (its .sig is `${url}.sig`). */
  updateUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** 4.4b: installs the ACP agents of the catalog (without it they show as unavailable). */
  acp?: AcpInstaller;
  /** "windows-x86_64"… (default: this PC). */
  platformKey?: string;
  /** Finds a program (npm for npx agents). */
  which?: (command: string) => string | undefined;
}

interface StoreRecords {
  /** id → version installed from the store. */
  installed: Record<string, string>;
  /** 4.4b: id → the folder of the ACP agent installed from the store. */
  acp?: Record<string, string>;
  checkedAt?: number;
  error?: string;
}

export class PluginStore {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private records: StoreRecords = { installed: {} };
  private current: { catalog: StoreCatalog; source: 'bundled' | 'update' } | null = null;
  private readonly busy = new Set<string>();
  private refreshing: Promise<StoreStatus> | null = null;

  constructor(private readonly opts: PluginStoreOptions) {
    this.fetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    try {
      const v = JSON.parse(readFileSync(join(opts.dir, 'store.json'), 'utf8')) as StoreRecords;
      this.records = {
        installed:
          v.installed && typeof v.installed === 'object'
            ? Object.fromEntries(
                Object.entries(v.installed).filter(
                  (e): e is [string, string] => typeof e[1] === 'string',
                ),
              )
            : {},
        ...(v.acp && typeof v.acp === 'object'
          ? {
              acp: Object.fromEntries(
                Object.entries(v.acp).filter(
                  (e): e is [string, string] => typeof e[1] === 'string',
                ),
              ),
            }
          : {}),
        ...(typeof v.checkedAt === 'number' ? { checkedAt: v.checkedAt } : {}),
      };
    } catch {
      this.records = { installed: {} };
    }
  }

  private save(): void {
    try {
      mkdirSync(this.opts.dir, { recursive: true });
      const { error: _e, ...keep } = this.records;
      writeFileSync(join(this.opts.dir, 'store.json'), JSON.stringify(keep, null, 2), 'utf8');
    } catch {
      // read-only profile: kept for this run
    }
  }

  private verified(data: Buffer, sig: string): boolean {
    return verifyCatalogSignature(data, sig, this.opts.publicKey);
  }

  /** The catalog in use: the downloaded one when it verifies and is not older, else the app's. */
  catalog(): { catalog: StoreCatalog; source: 'bundled' | 'update' } {
    if (this.current) return this.current;
    let bundled: StoreCatalog = { version: 1, serial: 0, updated: '', plugins: [] };
    try {
      const data = readFileSync(this.opts.bundledFile);
      const sig = readFileSync(`${this.opts.bundledFile}.sig`, 'utf8');
      // Even the app's own copy must be signed: an edit without signing shows nothing.
      if (this.verified(data, sig)) bundled = parseStoreCatalog(data.toString('utf8')).catalog;
      else this.records.error = 'La firma del catálogo incluido no es válida.';
    } catch {
      // no catalog in this build
    }
    let use: { catalog: StoreCatalog; source: 'bundled' | 'update' } = {
      catalog: bundled,
      source: 'bundled',
    };
    const file = join(this.opts.dir, 'plugins.json');
    try {
      const data = readFileSync(file);
      const sig = readFileSync(`${file}.sig`, 'utf8');
      if (this.verified(data, sig)) {
        const got = parseStoreCatalog(data.toString('utf8')).catalog;
        if (got.serial >= bundled.serial) use = { catalog: got, source: 'update' };
      }
    } catch {
      // nothing downloaded yet
    }
    this.current = use;
    return use;
  }

  /** Downloads the newest signed catalog (only kept when it verifies and is not older). */
  refresh(): Promise<StoreStatus> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<StoreStatus> {
    const url = this.opts.updateUrl ?? DEFAULT_CATALOG_URL;
    this.records.checkedAt = this.now();
    delete this.records.error;
    try {
      const get = async (u: string, what: string) => {
        const res = await this.fetch(u, {
          signal: AbortSignal.timeout(15_000),
          headers: { 'cache-control': 'no-cache' },
        });
        if (res.status === 404)
          throw new Error('No hay un catálogo nuevo publicado (HTTP 404); se usa el actual.');
        if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`);
        return readLimited(res, MAX_CATALOG, what);
      };
      const [data, sig] = await Promise.all([get(url, 'catálogo'), get(`${url}.sig`, 'firma')]);
      if (!this.verified(data, sig.toString('utf8')))
        throw new Error(
          'La firma del catálogo descargado no es válida; se sigue usando el actual.',
        );
      const { catalog } = parseStoreCatalog(data.toString('utf8'));
      const now = this.catalog();
      if (catalog.serial < now.catalog.serial)
        throw new Error('El catálogo descargado es más viejo que el actual; no se usa.');
      mkdirSync(this.opts.dir, { recursive: true });
      const file = join(this.opts.dir, 'plugins.json');
      writeFileSync(file, data);
      writeFileSync(`${file}.sig`, sig);
      this.current = { catalog, source: 'update' };
    } catch (e) {
      this.records.error =
        e instanceof Error
          ? e.name === 'TimeoutError' || /fetch failed|ENOTFOUND|ECONNREFUSED/.test(e.message)
            ? 'Sin conexión: no se pudo buscar un catálogo nuevo.'
            : e.message
          : String(e);
    }
    this.save();
    return this.status();
  }

  private entry(id: string): StoreEntry {
    const e = this.catalog().catalog.plugins.find((p) => p.id === id);
    if (!e) throw new Error(`La tienda no tiene «${id}».`);
    return e;
  }

  /** The store as the screen shows it. */
  status(): StoreStatus {
    const { catalog, source } = this.catalog();
    const plugins = new Map(this.opts.plugins.list().map((p) => [p.name, p]));
    // A plugin from the store that was removed in Settings → Plugins is no longer installed.
    let dirty = false;
    for (const id of Object.keys(this.records.installed))
      if (!plugins.has(id)) {
        delete this.records.installed[id];
        dirty = true;
      }
    if (dirty) this.save();
    const items: StoreItem[] = catalog.plugins.map((e) => {
      if (e.source.type === 'acp') return this.acpItem(e);
      const p = plugins.get(e.id);
      const fromStore = p ? this.records.installed[e.id] : undefined;
      const installed = fromStore ? (p?.version ?? fromStore) : undefined;
      const vals = p ? this.opts.plugins.inputValues(e.id) : { values: {}, saved: [] };
      return {
        id: e.id,
        name: e.name,
        description: e.description,
        author: e.author,
        version: e.version,
        kind: e.kind,
        categories: e.categories,
        keywords: e.keywords,
        ...(e.homepage ? { homepage: e.homepage } : {}),
        ...(e.license ? { license: e.license } : {}),
        requires: e.requires ?? [],
        inputs: e.inputs,
        runs: describeSource(e),
        ...(installed ? { installed } : {}),
        update: !!installed && compareVersions(e.version, installed) > 0,
        conflict: !!p && !fromStore,
        ...(p ? { enabled: p.enabled } : {}),
        missing: p ? p.missing : [],
        saved: vals.saved,
        values: vals.values,
      };
    });
    const checkedAt = this.records.checkedAt;
    return {
      source,
      serial: catalog.serial,
      updated: catalog.updated,
      ...(checkedAt ? { checkedAt } : {}),
      stale: !checkedAt || this.now() - checkedAt > CHECK_EVERY,
      ...(this.records.error ? { error: this.records.error } : {}),
      items,
    };
  }

  /**
   * Installs (or updates) one entry. `values` are the answers to its inputs: undefined keeps
   * a saved one. Fails before touching anything when a required one has no value.
   */
  async install(
    id: string,
    values: Record<string, string | null | undefined> = {},
    opts: { acceptRisk?: boolean } = {},
  ) {
    const e = this.entry(id);
    if (e.source.type === 'acp') throw new Error(`«${e.name}» es un agente ACP: usa installAny.`);
    if (this.busy.has(id)) throw new Error(`«${e.name}» ya se está instalando.`);
    this.busy.add(id);
    const had = this.opts.plugins.list().some((p) => p.name === id);
    const before = had ? this.opts.plugins.inputValues(id) : { values: {}, saved: [] };
    const missing = e.inputs.filter((i) => {
      if (!i.required || i.default) return false;
      const v = values[i.key];
      if (v !== undefined) return !(v ?? '').trim();
      return i.sensitive ? !before.saved.includes(i.key) : !before.values[i.key];
    });
    if (missing.length) {
      this.busy.delete(id);
      throw new Error(`Falta: ${missing.map((i) => i.title).join(', ')}.`);
    }
    const tmp = join(this.opts.plugins.dir, `.tmp-${randomUUID()}`);
    try {
      // Values first: the plugin's MCP servers start (with them) as soon as it is installed.
      if (Object.keys(values).length) this.opts.plugins.setInputs(id, values, e.inputs);
      const root = await this.materialize(e, tmp);
      const [info] = await this.opts.plugins.install(root, opts);
      this.records.installed[id] = e.version;
      this.save();
      return info!;
    } catch (err) {
      // A first install that failed leaves no values behind.
      if (!had && Object.keys(values).length)
        try {
          this.opts.plugins.setInputs(
            id,
            Object.fromEntries(e.inputs.map((i) => [i.key, null])),
            e.inputs,
          );
        } catch {
          // nothing saved
        }
      throw err;
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      this.busy.delete(id);
    }
  }

  /**
   * 4.3c: the security review and context cost of an entry before installing it (its files
   * are built, or its .zip downloaded and checked, in a temporary folder).
   */
  async inspect(id: string): Promise<PluginReview> {
    const e = this.entry(id);
    if (e.source.type === 'acp') return acpReview(e, this.acpPick(e));
    const tmp = join(this.opts.plugins.dir, `.tmp-${randomUUID()}`);
    try {
      const root = await this.materialize(e, tmp);
      const [review] = await this.opts.plugins.inspect(root);
      return review!;
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  /** Installs a plugin or (4.4b) an ACP agent: what the screen calls. */
  async installAny(
    id: string,
    values: Record<string, string | null | undefined> = {},
    opts: { acceptRisk?: boolean } = {},
  ): Promise<{ kind: 'plugin' | 'acp'; name: string; version?: string }> {
    const e = this.entry(id);
    if (e.source.type === 'acp') {
      const got = await this.installAcp(e, opts);
      return { kind: 'acp', name: got.name, version: got.version };
    }
    const p = await this.install(id, values, opts);
    return { kind: 'plugin', name: p.name, ...(p.version ? { version: p.version } : {}) };
  }

  /** Updates one installed entry to the catalog's version (its values are kept). */
  update(id: string) {
    return this.installAny(id);
  }

  /** Updates every installed entry that has a newer version. */
  async updateAll(): Promise<{ updated: string[]; failed: { id: string; error: string }[] }> {
    const updated: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const it of this.status().items.filter((x) => x.update))
      try {
        await this.installAny(it.id);
        updated.push(it.id);
      } catch (e) {
        failed.push({ id: it.id, error: e instanceof Error ? e.message : String(e) });
      }
    return { updated, failed };
  }

  // ------------------------------------------------------------------ 4.4b: ACP agents

  private platformKey(): string {
    if (this.opts.platformKey) return this.opts.platformKey;
    const report = process.report?.getReport?.() as
      { header?: { glibcVersionRuntime?: string } } | undefined;
    const musl = process.platform === 'linux' && !report?.header?.glibcVersionRuntime;
    return acpPlatformKey(process.platform, process.arch, musl);
  }

  private acpPick(e: StoreEntry): AcpPick {
    if (e.source.type !== 'acp') return { unavailable: 'No es un agente ACP.' };
    if (!this.opts.acp) return { unavailable: 'Esta versión de Varen no instala agentes ACP.' };
    const hasNpm = !!this.opts.which?.('npm');
    return pickAcpDistribution(e.source.distribution, this.platformKey(), hasNpm);
  }

  /** The installed agent of an entry (its folder must still be there). */
  private acpInstalled(id: string): InstalledAcp | undefined {
    const dir = this.records.acp?.[id];
    return dir ? this.opts.acp?.read(dir) : undefined;
  }

  private acpItem(e: StoreEntry): StoreItem {
    const got = this.acpInstalled(e.id);
    const pick = this.acpPick(e);
    const agent = acpAgentId(e);
    return {
      id: e.id,
      name: e.name,
      description: e.description,
      author: e.author,
      version: e.version,
      kind: 'acp',
      categories: e.categories,
      keywords: e.keywords,
      ...(e.homepage ? { homepage: e.homepage } : {}),
      ...(e.license ? { license: e.license } : {}),
      // Installed with npm here (Claude Code on Windows): Node.js, even if other PCs get a build.
      requires: [
        ...(e.requires ?? []),
        ...(pick.via === 'npx' && !e.requires?.includes('Node.js') ? ['Node.js'] : []),
      ],
      inputs: [],
      runs: pick.via ? describeAcp(pick, agent) : describeSource(e),
      ...(got ? { installed: got.version } : {}),
      update: !!got && compareVersions(e.version, got.version) > 0,
      conflict: false,
      missing: [],
      saved: [],
      values: {},
      acp: {
        agent,
        ...(pick.via ? { via: pick.via } : { unavailable: pick.unavailable }),
        ...(got ? { command: [got.command, ...got.args].join(' ') } : {}),
      },
    };
  }

  private async installAcp(e: StoreEntry, opts: { acceptRisk?: boolean }) {
    if (this.busy.has(e.id)) throw new Error(`«${e.name}» ya se está instalando.`);
    const pick = this.acpPick(e);
    if (!pick.via) throw new Error(`No se puede instalar «${e.name}»: ${pick.unavailable}`);
    const review = acpReview(e, pick);
    if (review.risk === 'high' && !opts.acceptRisk)
      throw new Error(
        `«${e.name}» tiene riesgo alto: lee la revisión y confirma para instalarlo de todos modos.`,
      );
    this.busy.add(e.id);
    try {
      const got = await this.opts.acp!.install(e, pick);
      (this.records.acp ??= {})[e.id] = got.dir;
      this.save();
      return got;
    } finally {
      this.busy.delete(e.id);
    }
  }

  /** Removes an ACP agent installed from the store (plugins are removed in Settings → Plugins). */
  remove(id: string): void {
    const e = this.entry(id);
    if (e.source.type !== 'acp') throw new Error('Los plugins se quitan en Ajustes → Plugins.');
    if (this.busy.has(id)) throw new Error(`«${e.name}» se está instalando.`);
    this.opts.acp?.remove(acpAgentId(e));
    if (this.records.acp) delete this.records.acp[id];
    this.save();
  }

  /** The ACP agents installed from the store, for the launcher (mergeAgents). */
  acpAgents(): (AcpAgentDef & { store: string })[] {
    const out: (AcpAgentDef & { store: string })[] = [];
    for (const id of Object.keys(this.records.acp ?? {})) {
      const got = this.acpInstalled(id);
      if (got) out.push({ ...installedAgentDef(got), store: got.version });
    }
    return out;
  }

  /** Changes the values of an installed entry (Configure). */
  configure(id: string, values: Record<string, string | null | undefined>): void {
    const e = this.entry(id);
    this.opts.plugins.setInputs(id, values, e.inputs);
  }

  /** Writes the plugin folder of an entry into `tmp` and returns it. */
  private async materialize(e: StoreEntry, tmp: string): Promise<string> {
    const s = e.source;
    mkdirSync(tmp, { recursive: true });
    if (s.type === 'zip') {
      const res = await this.fetch(s.url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`No se pudo bajar «${e.name}»: HTTP ${res.status}`);
      const data = await readLimited(res, MAX_ZIP, `El .zip de «${e.name}»`);
      const sum = createHash('sha256').update(data).digest('hex');
      if (sum !== s.sha256)
        throw new Error(
          `El .zip de «${e.name}» no es el que firmó la tienda (SHA-256 distinto); no se instaló.`,
        );
      const zip = join(tmp, 'plugin.zip');
      writeFileSync(zip, data);
      const out = join(tmp, 'x');
      mkdirSync(out);
      extractZip(zip, out);
      const roots = pluginRoots(out);
      if (roots.length !== 1)
        throw new Error(
          `El .zip de «${e.name}» debe tener un solo plugin (tiene ${roots.length}).`,
        );
      const p = loadPlugin(roots[0]!);
      if (p.name !== e.id)
        throw new Error(`El plugin del .zip se llama «${p.name}», no «${e.id}»; no se instaló.`);
      return roots[0]!;
    }
    const root = join(tmp, e.id);
    mkdirSync(root, { recursive: true });
    const manifest: Record<string, unknown> = {
      name: e.id,
      version: e.version,
      description: e.description,
      author: e.author,
      ...(e.homepage ? { homepage: e.homepage } : {}),
      ...(e.license ? { license: e.license } : {}),
      ...(e.inputs.length ? { userConfig: userConfig(e.inputs) } : {}),
      ...(s.type === 'mcp' ? { mcpServers: s.servers } : {}),
    };
    writeFileSync(join(root, 'zinarix-plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    if (s.type === 'files')
      for (const [rel, text] of Object.entries(s.files)) {
        const abs = join(root, ...rel.split('/'));
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, text, 'utf8');
      }
    // Read it back now: a broken entry fails here, before anything is replaced.
    const p = loadPlugin(root);
    if (p.name !== e.id) throw new Error(`El plugin «${e.id}» no se pudo leer.`);
    return root;
  }
}
