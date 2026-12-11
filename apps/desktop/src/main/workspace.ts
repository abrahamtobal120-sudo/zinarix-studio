import { execFile, spawn } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, statSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DirEntry,
  FileBytes,
  FileContent,
  SearchHit,
  WorkspaceFolder,
  WorkspaceInfo,
} from '../shared/api.js';
import { parseJsonc } from '../shared/jsonc.js';
import { bin } from './bin.js';

const MAX_FILE = 10 * 1024 * 1024;
/** Largest slice readBytes hands back in one call (images are read in several). */
const MAX_CHUNK = 8 * 1024 * 1024;
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'target',
]);

/** 0B.5: most folders one window works on at once (the first one plus the added ones). */
export const MAX_FOLDERS = 10;

/** A folder added to the window next to the first one (multi-root). */
interface ExtraFolder {
  name: string;
  path: string;
}

/**
 * A folder the user explicitly opened. Every path coming from the renderer is resolved
 * against it and rejected if it escapes (path traversal, absolute paths, symlink tricks
 * are bounded by the same check on the resolved path).
 *
 * 0B.5 multi-root: more folders can sit next to the first one (a .code-workspace file, or
 * "Add folder"). The first folder keeps plain relative paths ("src/a.ts"), so everything that
 * knows one root keeps working; the others are reached as "@name/…" ("@api/src/b.ts"), with
 * the same checks against their own root.
 */
export class Workspace {
  private watcher: FSWatcher | undefined;
  private readonly extras: ExtraFolder[] = [];
  private readonly extraWatchers = new Map<string, FSWatcher>();
  private onChange: ((paths: string[] | null) => void) | undefined;
  /** Name of the first folder (a .code-workspace may give it one). */
  readonly name: string;
  /** The .code-workspace file the folders come from (undefined: a plain folder). */
  workspaceFile: string | undefined;

  constructor(
    readonly root: string,
    opts: {
      extras?: readonly { path: string; name?: string }[];
      /** The .code-workspace file this window opened, when it did. */
      file?: string;
      name?: string;
    } = {},
  ) {
    this.workspaceFile = opts.file;
    this.name = cleanName(opts.name ?? '') || basename(root) || root;
    for (const f of opts.extras ?? []) {
      try {
        this.addFolder(f.path, f.name);
      } catch {
        // gone, repeated or overlapping: the rest still opens
      }
    }
  }

  /** Every folder of the window, the first one first. */
  folders(): WorkspaceFolder[] {
    return [
      { name: this.name, path: this.root, prefix: '' },
      ...this.extras.map((e) => ({ name: e.name, path: e.path, prefix: `@${e.name}` })),
    ];
  }

  /** The added folders (what is saved for the next time). */
  extraFolders(): { path: string; name: string }[] {
    return this.extras.map((e) => ({ ...e }));
  }

  /**
   * Adds a folder to the window. It must exist and must not overlap one that is already open
   * (inside it or around it: the same file would show up twice). Returns its entry.
   */
  addFolder(path: string, name?: string): WorkspaceFolder {
    const abs = resolve(path);
    if (!isDir(abs)) throw new Error(`No es una carpeta: ${abs}`);
    if (this.extras.length + 1 >= MAX_FOLDERS)
      throw new Error(`Una ventana abre como mucho ${MAX_FOLDERS} carpetas.`);
    for (const f of [this.root, ...this.extras.map((e) => e.path)]) {
      if (samePath(f, abs)) throw new Error('Esa carpeta ya está abierta.');
      if (inside(f, abs) || inside(abs, f))
        throw new Error('Esa carpeta está dentro de otra que ya está abierta (o la contiene).');
    }
    const base = cleanName(name ?? '') || cleanName(basename(abs)) || 'carpeta';
    const taken = new Set([this.name, ...this.extras.map((e) => e.name)].map(lower));
    let unique = base;
    for (let n = 2; taken.has(lower(unique)); n++) unique = `${base}-${n}`;
    const extra = { name: unique, path: abs };
    this.extras.push(extra);
    this.watchExtra(extra);
    return { name: unique, path: abs, prefix: `@${unique}` };
  }

  /** Takes an added folder out of the window (by name, "@name" or path). The first stays. */
  removeFolder(which: string): boolean {
    const key = which.replace(/^@/, '');
    const i = this.extras.findIndex((e) => e.name === key || samePath(e.path, which));
    if (i < 0) return false;
    const gone = this.extras.splice(i, 1)[0]!;
    this.extraWatchers.get(gone.name)?.close();
    this.extraWatchers.delete(gone.name);
    return true;
  }

  /** Which folder a workspace path is in: "@api/src/x" → the added folder "api". */
  private split(rel: string): { base: string; rest: string; prefix: string } {
    if (rel.startsWith('@') && this.extras.length) {
      const cut = rel.search(/[\\/]/);
      const head = (cut < 0 ? rel : rel.slice(0, cut)).slice(1);
      const extra = this.extras.find((e) => e.name === head);
      if (extra)
        return { base: extra.path, rest: cut < 0 ? '' : rel.slice(cut + 1), prefix: `@${head}` };
    }
    return { base: this.root, rest: rel, prefix: '' };
  }

  /** The path is in an added folder ("@name/…"), not in the first one. */
  isExtraPath(rel: string): boolean {
    return this.split(rel).prefix !== '';
  }

  /** Absolute folder that holds a workspace path (the first folder or an added one). */
  rootOf(rel: string): string {
    return this.split(rel).base;
  }

  resolve(rel: string): string {
    if (isAbsolute(rel)) throw new Error('absolute paths are not allowed');
    const { base, rest } = this.split(rel);
    const abs = resolve(base, rest);
    if (!inside(base, abs)) throw new Error('path escapes the workspace');
    // A symlink inside the project must not lead outside it (a cloned repo can ship one
    // pointing at ~/.ssh or ~/.bashrc). Checked on the real path of the longest existing
    // prefix, so new files under a linked folder are caught too.
    const real = realish(abs);
    if (real === null || !inside(realRoot(base), real))
      throw new Error('path escapes the workspace (symbolic link)');
    return abs;
  }

  /** Workspace path of an absolute one ("@name/…" inside an added folder). */
  toRel(abs: string): string {
    if (!inside(this.root, abs))
      for (const e of this.extras)
        if (inside(e.path, abs)) {
          const r = relative(e.path, abs).split(sep).join('/');
          return r ? `@${e.name}/${r}` : `@${e.name}`;
        }
    return relative(this.root, abs).split(sep).join('/');
  }

  async info(): Promise<WorkspaceInfo> {
    const file = this.workspaceFile;
    return {
      root: this.root,
      name: file ? basename(file).replace(/\.code-workspace$/i, '') : this.name,
      branch: await gitBranch(this.root),
      folders: this.folders(),
      ...(file ? { workspaceFile: file } : {}),
    };
  }

  async readDir(rel: string): Promise<DirEntry[]> {
    const abs = this.resolve(rel);
    const entries = await readdir(abs, { withFileTypes: true });
    return entries
      .filter((e) => e.name !== '.git')
      .map((e) => ({ name: e.name, path: this.toRel(join(abs, e.name)), dir: e.isDirectory() }))
      .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  }

  async readFile(rel: string): Promise<FileContent> {
    const abs = this.resolve(rel);
    const s = await stat(abs);
    if (s.size > MAX_FILE) return { content: '', binary: false, tooLarge: true };
    const buf = await readFile(abs);
    const probe = buf.subarray(0, 8000);
    if (probe.includes(0)) return { content: '', binary: true, tooLarge: false };
    return { content: buf.toString('utf8'), binary: false, tooLarge: false };
  }

  /** A slice of any file (binary or huge), for the image, hex and large-file viewers. */
  async readBytes(rel: string, offset: number, length: number): Promise<FileBytes> {
    const abs = this.resolve(rel);
    const fh = await open(abs, 'r');
    try {
      const { size } = await fh.stat();
      const start = Math.min(offset, size);
      const n = Math.max(0, Math.min(length, MAX_CHUNK, size - start));
      const bytes = new Uint8Array(n);
      let done = 0;
      while (done < n) {
        const { bytesRead } = await fh.read(bytes, done, n - done, start + done);
        if (bytesRead === 0) break;
        done += bytesRead;
      }
      return { bytes: done === n ? bytes : bytes.subarray(0, done), size };
    } finally {
      await fh.close();
    }
  }

  async writeFile(rel: string, content: string): Promise<void> {
    await writeFile(this.resolve(rel), content, 'utf8');
  }

  /** Binary write (the image editor saving a picture). */
  async writeBytes(rel: string, bytes: Uint8Array): Promise<void> {
    await writeFile(this.resolve(rel), bytes);
  }

  async createFile(rel: string): Promise<void> {
    const abs = this.resolve(rel);
    const fh = await open(abs, 'wx');
    await fh.close();
  }

  async createDir(rel: string): Promise<void> {
    await mkdir(this.resolve(rel), { recursive: false });
  }

  async rename(from: string, to: string): Promise<void> {
    const dest = this.resolve(to);
    if (existsSync(dest)) throw new Error('destination already exists');
    await rename(this.resolve(from), dest);
  }

  /**
   * Lists project files (quick open, search by name, agent tree/glob). Uses ripgrep when
   * installed so .gitignore is respected; otherwise walks the folder skipping heavy dirs.
   * With several folders the added ones follow the first, as "@name/…".
   */
  async listFiles(limit = 20000): Promise<string[]> {
    const out = await listIn(this.root, limit);
    for (const e of this.extras) {
      if (out.length >= limit) break;
      for (const p of await listIn(e.path, limit - out.length)) out.push(`@${e.name}/${p}`);
    }
    return out;
  }

  /** Global search: ripgrep when installed (respects .gitignore), JS fallback otherwise. */
  async search(
    query: string,
    regex: boolean,
    caseSensitive: boolean,
    limit = 2000,
  ): Promise<SearchHit[]> {
    if (!query) return [];
    const hits: SearchHit[] = [];
    // Every folder of the window, the first one first.
    for (const f of this.folders()) {
      if (hits.length >= limit) break;
      hits.push(...(await this.searchIn(f, query, regex, caseSensitive, limit - hits.length)));
    }
    return hits;
  }

  /** File paths for bulk replacement, independent of the preview's line limit. */
  async searchPaths(query: string, regex: boolean, caseSensitive: boolean): Promise<string[]> {
    if (!query) return [];
    const paths: string[] = [];
    for (const folder of this.folders()) {
      const prefix = folder.prefix ? `${folder.prefix}/` : '';
      const args = [
        '--files-with-matches',
        '--null',
        caseSensitive ? '--case-sensitive' : '--ignore-case',
      ];
      if (!regex) args.push('--fixed-strings');
      args.push('--', query, '.');
      const matches = await new Promise<string[] | undefined>((resolve, reject) => {
        const child = spawn(bin('rg'), args, {
          cwd: folder.path,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const files: string[] = [];
        let pending = '';
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          const parts = (pending + chunk).split('\0');
          pending = parts.pop()!;
          for (const part of parts)
            files.push(
              part
                .replace(/^\.[\\/]/, '')
                .split(sep)
                .join('/'),
            );
        });
        child.on('error', (error: NodeJS.ErrnoException) =>
          error.code === 'ENOENT' ? resolve(undefined) : reject(error),
        );
        child.on('close', (code) =>
          code === 0 || code === 1 ? resolve(files) : reject(new Error(`rg ${code}`)),
        );
      });
      if (matches) {
        for (const path of matches) paths.push(prefix + path);
        continue;
      }
      const pattern = new RegExp(
        regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        caseSensitive ? 'm' : 'im',
      );
      for (const rel of await listIn(folder.path, Infinity)) {
        const path = prefix + rel;
        const file = await this.readFile(path).catch(() => undefined);
        if (file && !file.binary && !file.tooLarge && pattern.test(file.content)) paths.push(path);
      }
    }
    return paths;
  }

  private async searchIn(
    f: WorkspaceFolder,
    query: string,
    regex: boolean,
    caseSensitive: boolean,
    limit: number,
  ): Promise<SearchHit[]> {
    const pre = f.prefix ? `${f.prefix}/` : '';
    const rg = await ripgrep(f.path, query, regex, caseSensitive, limit).catch(() => undefined);
    if (rg) return rg.map((h) => ({ ...h, path: pre + h.path.split(sep).join('/') }));
    const re = new RegExp(
      regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      caseSensitive ? '' : 'i',
    );
    const hits: SearchHit[] = [];
    for (const rel of await listIn(f.path, 20000)) {
      if (hits.length >= limit) break;
      const path = pre + rel;
      const file = await this.readFile(path).catch(() => undefined);
      if (!file || file.binary || file.tooLarge) continue;
      file.content.split('\n').forEach((text, i) => {
        const m = re.exec(text);
        if (m && hits.length < limit)
          hits.push({ path, line: i + 1, column: m.index + 1, text: text.slice(0, 300) });
      });
    }
    return hits;
  }

  /**
   * Calls `onChange` (debounced) when something under the root changes, with the paths that
   * changed (relative, "/" separated). `null` = too many to list, or the platform did not
   * say which: the listener then checks everything it has open. Added folders are watched
   * too (their paths come as "@name/…").
   */
  watch(onChange: (paths: string[] | null) => void): void {
    this.onChange = onChange;
    this.watcher = watchTree(this.root, '', onChange);
    for (const e of this.extras) this.watchExtra(e);
  }

  private watchExtra(e: ExtraFolder): void {
    if (!this.onChange) return;
    const w = watchTree(e.path, `@${e.name}/`, this.onChange);
    if (w) this.extraWatchers.set(e.name, w);
  }

  dispose(): void {
    this.onChange = undefined;
    this.watcher?.close();
    for (const w of this.extraWatchers.values()) w.close();
    this.extraWatchers.clear();
  }
}

/** Recursive, debounced watcher of one folder; the paths get `prefix` in front. */
function watchTree(
  root: string,
  prefix: string,
  onChange: (paths: string[] | null) => void,
): FSWatcher | undefined {
  let timer: NodeJS.Timeout | undefined;
  let paths: Set<string> | null = new Set();
  const flush = () => {
    const batch = paths ? [...paths] : null;
    paths = new Set();
    onChange(batch);
  };
  try {
    return watch(root, { recursive: true }, (_ev, file) => {
      if (file && /(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(String(file))) return;
      if (!file) paths = null;
      else if (paths) {
        paths.add(prefix + String(file).replace(/\\/g, '/'));
        if (paths.size > MAX_WATCH_PATHS) paths = null;
      }
      clearTimeout(timer);
      timer = setTimeout(flush, 250);
    });
  } catch {
    // recursive watch unsupported: explorer refreshes on demand
    return undefined;
  }
}

/** Files of one folder, relative to it ("/" separated, sorted). */
async function listIn(root: string, limit: number): Promise<string[]> {
  const rg = await rgFiles(root, limit).catch(() => undefined);
  if (rg) return rg.map((p) => p.split(sep).join('/')).sort();
  // No ripgrep: in a git repo let git list them, so ignored folders (a 3 GB vendored
  // source tree, build output…) do not use up the limit before the project's own files.
  const git = await gitFiles(root, limit).catch(() => undefined);
  if (git) return git.filter((p) => existsSync(join(root, p))).sort();
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    if (out.length >= limit) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= limit) return;
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (!IGNORED_DIRS.has(e.name)) await walk(abs);
      } else if (e.isFile()) out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  await walk(root);
  return out.sort();
}

/** A folder name usable after "@": no separators, no "@", trimmed and not too long. */
function cleanName(name: string): string {
  return name
    .replace(/[\\/@:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
    .slice(0, 60);
}

const lower = (s: string) => s.toLowerCase();

function samePath(a: string, b: string): boolean {
  const x = resolve(a);
  const y = resolve(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? x.toLowerCase() === y.toLowerCase()
    : x === y;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// ---------------- .code-workspace files (VS Code's multi-root format) ----------------

/** A .code-workspace file read: absolute folders (the first = the main one) and the rest. */
export interface CodeWorkspace {
  folders: { path: string; name?: string }[];
  /** What else the file had (settings, extensions, launch…), kept when it is written back. */
  rest: Record<string, unknown>;
  /** Folders listed that do not exist (or repeat one): left out. */
  missing: string[];
}

export const isCodeWorkspaceFile = (p: string): boolean => /\.code-workspace$/i.test(p);

/**
 * Reads the text of a .code-workspace (JSON with comments and trailing commas). Folder paths
 * are relative to the file's own folder, absolute, or a file:// "uri".
 */
export function parseCodeWorkspace(text: string, file: string): CodeWorkspace {
  const data = parseJsonc<unknown>(text);
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('El archivo .code-workspace no es un objeto JSON.');
  const { folders, ...rest } = data as Record<string, unknown>;
  if (!Array.isArray(folders)) throw new Error('El archivo .code-workspace no tiene "folders".');
  const dir = dirname(resolve(file));
  const out: { path: string; name?: string }[] = [];
  const missing: string[] = [];
  for (const f of folders) {
    if (!f || typeof f !== 'object') continue;
    const o = f as { path?: unknown; uri?: unknown; name?: unknown };
    let abs: string | undefined;
    if (typeof o.path === 'string' && o.path.trim()) abs = resolve(dir, o.path.trim());
    else if (typeof o.uri === 'string' && o.uri.startsWith('file:')) {
      try {
        abs = fileURLToPath(o.uri);
      } catch {
        abs = undefined;
      }
    }
    if (!abs) continue;
    const at = abs;
    if (!isDir(at) || out.some((x) => samePath(x.path, at))) {
      missing.push(at);
      continue;
    }
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : undefined;
    out.push(name ? { path: at, name } : { path: at });
  }
  return { folders: out, rest, missing };
}

/**
 * Text of a .code-workspace with these folders (relative to the file when they share its
 * drive, "/" separated, as VS Code writes them) plus the rest of what the file had.
 */
export function codeWorkspaceText(
  folders: readonly { path: string; name?: string }[],
  file: string,
  rest: Record<string, unknown> = {},
): string {
  const dir = dirname(resolve(file));
  const list = folders.map((f) => {
    const r = relative(dir, f.path);
    const path = !r ? '.' : isAbsolute(r) ? f.path : r.split(sep).join('/');
    return f.name && f.name !== basename(f.path) ? { name: f.name, path } : { path };
  });
  return `${JSON.stringify({ folders: list, ...rest }, null, 2)}\n`;
}

/** A change batch with more paths than this is reported as "many" (a checkout, an install). */
const MAX_WATCH_PATHS = 300;

function inside(root: string, abs: string): boolean {
  const r = relative(root, abs);
  return !(r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r));
}

function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

/**
 * Real path of the longest existing prefix of `p`, plus the not-yet-existing rest.
 * null = a dangling symlink on the way (its target cannot be checked, so it is refused).
 */
function realish(p: string): string | null {
  let cur = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(cur), ...rest);
    } catch (e) {
      const parent = dirname(cur);
      // A dangling symlink (lstat works, realpath fails) must not be followed blindly.
      if (isLink(cur)) return null;
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || parent === cur) return p;
      rest.unshift(basename(cur));
      cur = parent;
    }
  }
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function gitBranch(cwd: string): Promise<string | null> {
  return new Promise((res) =>
    execFile(
      bin('git'),
      ['rev-parse', '--abbrev-ref', 'HEAD'],
      { cwd, timeout: 2000 },
      (err, stdout) => res(err ? null : stdout.trim() || null),
    ),
  );
}

function rgFiles(cwd: string, limit: number): Promise<string[]> {
  return new Promise((res, rej) => {
    const child = spawn(bin('rg'), ['--files', '--hidden', '--glob', '!.git'], { cwd });
    const files: string[] = [];
    let buf = '';
    child.on('error', rej);
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) if (l && files.length < limit) files.push(l.replace(/^\.[\\/]/, ''));
      if (files.length >= limit) child.kill();
    });
    // rg exits 1 when there are no files: still a valid (empty) answer.
    child.on('close', (code) =>
      code === 0 || code === 1 || files.length ? res(files) : rej(new Error(`rg ${code}`)),
    );
  });
}

/** Tracked and untracked-but-not-ignored files of a git repo (paths relative to cwd). */
function gitFiles(cwd: string, limit: number): Promise<string[]> {
  return new Promise((res, rej) => {
    const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    const child = spawn(bin('git'), args, { cwd });
    const files = new Set<string>();
    let buf = '';
    child.on('error', rej);
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      const parts = buf.split('\0');
      buf = parts.pop() ?? '';
      for (const p of parts) if (p && files.size < limit) files.add(p);
      if (files.size >= limit) child.kill();
    });
    // 128 = not a git repo: the caller walks the folder instead.
    child.on('close', (code) =>
      code === 0 || files.size >= limit ? res([...files]) : rej(new Error(`git ${code}`)),
    );
  });
}

function ripgrep(
  cwd: string,
  query: string,
  regex: boolean,
  caseSensitive: boolean,
  limit: number,
): Promise<SearchHit[]> {
  return new Promise((res, rej) => {
    const args = [
      '--json',
      '--max-count',
      '200',
      caseSensitive ? '--case-sensitive' : '--ignore-case',
    ];
    if (!regex) args.push('--fixed-strings');
    args.push('--', query, '.');
    const child = spawn(bin('rg'), args, { cwd });
    const hits: SearchHit[] = [];
    let buf = '';
    child.on('error', rej);
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        try {
          const j = JSON.parse(line) as {
            type: string;
            data: {
              path: { text: string };
              line_number: number;
              lines: { text: string };
              submatches: { start: number }[];
            };
          };
          if (j.type === 'match' && hits.length < limit) {
            hits.push({
              path: j.data.path.text.replace(/^\.[\\/]/, ''),
              line: j.data.line_number,
              column: (j.data.submatches[0]?.start ?? 0) + 1,
              text: j.data.lines.text.replace(/\r?\n$/, '').slice(0, 300),
            });
          }
          if (hits.length >= limit) child.kill();
        } catch {
          // partial line
        }
      }
    });
    child.on('close', () => res(hits));
  });
}
