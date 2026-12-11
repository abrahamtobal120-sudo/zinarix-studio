import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { ExtensionSearchItem, InstalledExtension } from '../../shared/devtools.js';
import { extensionRecipe, rustTarget } from './recipes.js';
import { parseVsix } from './vsix.js';

const API = 'https://open-vsx.org/api';
const MAX_VSIX = 80 * 1024 * 1024;
const MAX_ICON = 256 * 1024;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

type Fetch = typeof fetch;

async function readCapped(r: Response, max: number): Promise<Buffer> {
  const len = Number(r.headers.get('content-length') ?? 0);
  if (len > max) throw new Error('download too large');
  if (!r.body) return Buffer.from(await r.arrayBuffer());
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw new Error('download too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** Only Open VSX (and its file CDN) is ever contacted. */
export function openVsxUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'open-vsx.org' || u.hostname.endsWith('.open-vsx.org'))
    );
  } catch {
    return false;
  }
}

interface Meta {
  id: string;
  displayName: string;
  publisher: string;
  version: string;
  description: string;
  enabled: boolean;
  icon?: string;
  installedAt: number;
}

/**
 * Extensions from Open VSX (the open registry; Microsoft's marketplace only allows VS Code
 * itself). Installed into <userData>/extensions/<id>-<version>/ with only the manifest and
 * the files of contributions Varen can apply.
 */
export class ExtensionStore {
  readonly dir: string;
  private readonly mutations = new Map<string, Promise<unknown>>();
  constructor(
    userData: string,
    private readonly http: Fetch = fetch,
    private readonly pauseServer?: (id: string) => Promise<() => void>,
  ) {
    this.dir = join(userData, 'extensions');
  }

  private async getJson<T>(url: string): Promise<T> {
    const r = await this.http(url, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`Open VSX: HTTP ${r.status}`);
    return JSON.parse((await readCapped(r, 8 * 1024 * 1024)).toString('utf8')) as T;
  }

  async search(query: string): Promise<ExtensionSearchItem[]> {
    const q = new URLSearchParams({ query, size: '40', sortBy: 'relevance', sortOrder: 'desc' });
    const r = await this.getJson<{
      extensions?: {
        namespace: string;
        name: string;
        version: string;
        displayName?: string;
        description?: string;
        downloadCount?: number;
        files?: { icon?: string };
      }[];
    }>(`${API}/-/search?${q}`);
    return (r.extensions ?? []).map((e) => ({
      id: `${e.namespace}.${e.name}`,
      namespace: e.namespace,
      name: e.name,
      displayName: e.displayName || e.name,
      version: e.version,
      description: e.description ?? '',
      publisher: e.namespace,
      downloads: e.downloadCount ?? 0,
      iconUrl: e.files?.icon && openVsxUrl(e.files.icon) ? e.files.icon : undefined,
    }));
  }

  /** An Open VSX icon as a data URL (the renderer's CSP only allows data: images). */
  async icon(url: string): Promise<string | null> {
    if (!openVsxUrl(url)) return null;
    const r = await this.http(url);
    if (!r.ok) return null;
    const type = (r.headers.get('content-type') ?? 'image/png').split(';')[0]!.trim();
    if (!type.startsWith('image/')) return null;
    const buf = await readCapped(r, MAX_ICON);
    return `data:${type};base64,${buf.toString('base64')}`;
  }

  /**
   * 4.5a: whether Open VSX has an extension, without downloading it: its own spelling of the id
   * ("PKief.material-icon-theme" for "pkief.material-icon-theme"), newest version and name, or
   * null when it is not there (404). Network errors throw.
   */
  async info(
    namespace: string,
    name: string,
  ): Promise<{ namespace: string; name: string; version: string; displayName: string } | null> {
    if (!NAME_RE.test(namespace) || !NAME_RE.test(name)) return null;
    const r = await this.http(
      `${API}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      { headers: { accept: 'application/json' } },
    );
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Open VSX: HTTP ${r.status}`);
    const j = JSON.parse((await readCapped(r, 8 * 1024 * 1024)).toString('utf8')) as {
      namespace?: string;
      name?: string;
      version?: string;
      displayName?: string;
      error?: string;
    };
    if (!j.namespace || !j.name || !j.version || j.error) return null;
    return {
      namespace: j.namespace,
      name: j.name,
      version: j.version,
      displayName: j.displayName || j.name,
    };
  }

  /**
   * 4.5a: an extension made here, not downloaded (the snippets imported from another editor):
   * only contributions Varen applies, replacing an earlier one with the same id.
   */
  async installLocal(
    meta: Omit<Meta, 'enabled' | 'installedAt' | 'icon'>,
    contributions: Pick<InstalledExtension, 'themes' | 'languages' | 'snippets'>,
  ): Promise<void> {
    if (!NAME_RE.test(meta.id) || !NAME_RE.test(meta.version)) throw new Error('invalid id');
    await this.removeAll(meta.id);
    const target = join(this.dir, `${meta.id}-${meta.version}`);
    await mkdir(target, { recursive: true });
    await writeFile(
      join(target, 'zinarix-meta.json'),
      JSON.stringify({ ...meta, enabled: true, installedAt: Date.now() } satisfies Meta),
    );
    await writeFile(
      join(target, 'zinarix-contributions.json'),
      JSON.stringify({ ...contributions, grammars: [], unsupported: [] }),
    );
  }

  /** 4.5a: the contributions of an installed extension as saved (for undoing an import). */
  async contributionsOf(
    id: string,
  ): Promise<{ meta: Meta; contributions: Record<string, unknown> } | null> {
    for (const d of await this.foldersOf(id)) {
      try {
        return {
          meta: JSON.parse(await readFile(join(this.dir, d, 'zinarix-meta.json'), 'utf8')) as Meta,
          contributions: JSON.parse(
            await readFile(join(this.dir, d, 'zinarix-contributions.json'), 'utf8'),
          ) as Record<string, unknown>,
        };
      } catch {
        // half-installed
      }
    }
    return null;
  }

  async install(namespace: string, name: string): Promise<InstalledExtension> {
    if (!NAME_RE.test(namespace) || !NAME_RE.test(name)) throw new Error('invalid extension id');
    const id = `${namespace}.${name}`;
    const endpoint = `${API}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`;
    const platform = extensionRecipe(id)?.language === 'rust' ? rustTarget() : undefined;
    type PackageInfo = {
      namespace: string;
      name: string;
      version: string;
      displayName?: string;
      description?: string;
      files?: { download?: string };
      targetPlatform?: string;
    };
    const info = platform
      ? await this.getJson<PackageInfo>(`${endpoint}/${platform}/latest`).catch(() =>
          this.getJson<PackageInfo>(endpoint),
        )
      : await this.getJson<PackageInfo>(endpoint);
    const url = info.files?.download;
    if (!url || !openVsxUrl(url)) throw new Error('Open VSX did not give a download link.');
    if (!NAME_RE.test(info.version)) throw new Error('invalid version');
    const r = await this.http(url);
    if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
    const recipe = extensionRecipe(id);
    const recipeId =
      recipe?.language === 'rust' && (!platform || info.targetPlatform !== platform)
        ? undefined
        : id;
    const vsix = parseVsix(await readCapped(r, MAX_VSIX), recipeId);
    await mkdir(this.dir, { recursive: true });
    const staging = await mkdtemp(join(this.dir, '.stage-'));
    try {
      for (const [rel, data] of vsix.files) {
        const out = resolve(staging, rel);
        if (!out.startsWith(resolve(staging) + sep)) continue;
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, data);
        if (
          vsix.extra.languageServer === 'rust' &&
          rel === recipe?.path &&
          process.platform !== 'win32'
        )
          await chmod(out, 0o755);
      }
      return await this.mutate(id, async () => {
        const m = vsix.manifest;
        const previous = await this.contributionsOf(id);
        const meta: Meta = {
          id,
          displayName:
            info.displayName || (typeof m.displayName === 'string' ? m.displayName : name),
          publisher: typeof m.publisher === 'string' ? m.publisher : namespace,
          version: info.version,
          description: info.description ?? (typeof m.description === 'string' ? m.description : ''),
          enabled: previous?.meta.enabled ?? true,
          icon: vsix.icon,
          installedAt: Date.now(),
        };
        await writeFile(join(staging, 'zinarix-meta.json'), JSON.stringify(meta));
        await writeFile(
          join(staging, 'zinarix-contributions.json'),
          JSON.stringify({
            themes: vsix.themes,
            languages: vsix.languages,
            snippets: vsix.snippets,
            grammars: vsix.grammars,
            unsupported: vsix.unsupported,
            ...vsix.extra,
          }),
        );
        const target = join(this.dir, `${id}-${info.version}`);
        const backup = await mkdtemp(join(this.dir, '.backup-'));
        const moved: string[] = [];
        try {
          for (const folder of await this.foldersOf(id)) {
            await rename(join(this.dir, folder), join(backup, folder));
            moved.push(folder);
          }
          await rename(staging, target);
        } catch (error) {
          for (const folder of moved) await rename(join(backup, folder), join(this.dir, folder));
          await rm(backup, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
        await rm(backup, { recursive: true, force: true }).catch(() => undefined);
        return (await this.list()).find((extension) => extension.id === id)!;
      });
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  private async mutate<T>(id: string, mutation: () => Promise<T>): Promise<T> {
    const key = id.toLowerCase();
    const previous = this.mutations.get(key);
    const next = (async () => {
      await previous?.catch(() => undefined);
      const resume = await this.pauseServer?.(id);
      try {
        return await mutation();
      } finally {
        resume?.();
      }
    })();
    this.mutations.set(key, next);
    try {
      return await next;
    } finally {
      if (this.mutations.get(key) === next) this.mutations.delete(key);
    }
  }

  private async dirs(): Promise<string[]> {
    try {
      return (await readdir(this.dir, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => d.name);
    } catch {
      return [];
    }
  }

  /** Folders of one extension (by its meta id: "a.b-1.0" and "a.b-c-1.0" are different). */
  private async foldersOf(id: string): Promise<string[]> {
    const out: string[] = [];
    for (const d of await this.dirs()) {
      if (!d.toLowerCase().startsWith(`${id.toLowerCase()}-`) || !NAME_RE.test(d)) continue;
      try {
        const meta = JSON.parse(
          await readFile(join(this.dir, d, 'zinarix-meta.json'), 'utf8'),
        ) as Meta;
        if (meta.id.toLowerCase() === id.toLowerCase()) out.push(d);
      } catch {
        // half-installed: only if the rest of the name is a version
        if (/^\d/.test(d.slice(id.length + 1))) out.push(d);
      }
    }
    return out;
  }

  private async removeAll(id: string): Promise<void> {
    for (const d of await this.foldersOf(id))
      await rm(join(this.dir, d), { recursive: true, force: true });
  }

  async list(): Promise<InstalledExtension[]> {
    const out: InstalledExtension[] = [];
    for (const d of await this.dirs()) {
      try {
        const meta = JSON.parse(
          await readFile(join(this.dir, d, 'zinarix-meta.json'), 'utf8'),
        ) as Meta;
        const c = JSON.parse(
          await readFile(join(this.dir, d, 'zinarix-contributions.json'), 'utf8'),
        ) as Partial<InstalledExtension>;
        out.push({
          id: meta.id,
          displayName: meta.displayName,
          publisher: meta.publisher,
          version: meta.version,
          description: meta.description,
          enabled: meta.enabled,
          icon: meta.icon,
          themes: c.themes ?? [],
          languages: c.languages ?? [],
          snippets: c.snippets ?? [],
          grammars: c.grammars ?? [],
          unsupported: c.unsupported ?? [],
          iconThemes: c.iconThemes,
          keybindings: c.keybindings,
          jsonSchemas: c.jsonSchemas,
          editorDefaults: c.editorDefaults,
          languageServer: c.languageServer,
        });
      } catch {
        // half-installed folder: ignored
      }
    }
    return out.sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async serverFor(language: string): Promise<string | undefined> {
    const id =
      language === 'yaml'
        ? 'redhat.vscode-yaml'
        : language === 'rust'
          ? 'rust-lang.rust-analyzer'
          : undefined;
    if (!id) return undefined;
    const recipe = extensionRecipe(id)!;
    for (const dir of await this.dirs()) {
      if (!dir.toLowerCase().startsWith(`${id}-`)) continue;
      try {
        const meta = JSON.parse(
          await readFile(join(this.dir, dir, 'zinarix-meta.json'), 'utf8'),
        ) as Meta;
        if (!meta.enabled || meta.id.toLowerCase() !== id) continue;
        const { languageServer } = JSON.parse(
          await readFile(join(this.dir, dir, 'zinarix-contributions.json'), 'utf8'),
        ) as Partial<InstalledExtension>;
        if (languageServer === language) return join(this.dir, dir, ...recipe.path.split('/'));
      } catch {
        // Ignore incomplete installations.
      }
    }
    return undefined;
  }

  async uninstall(id: string): Promise<void> {
    if (!NAME_RE.test(id)) throw new Error('invalid extension id');
    await this.mutate(id, () => this.removeAll(id));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.mutate(id, async () => {
      for (const d of await this.foldersOf(id)) {
        const p = join(this.dir, d, 'zinarix-meta.json');
        try {
          const meta = JSON.parse(await readFile(p, 'utf8')) as Meta;
          meta.enabled = enabled;
          await writeFile(p, JSON.stringify(meta));
        } catch {
          // missing meta
        }
      }
    });
  }
}
