import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AcpAgentDef } from '../shared/acp.js';
import { acpAgentId, npmName, type AcpPick } from '../shared/acpStore.js';
import type { StoreEntry } from '../shared/pluginStore.js';
import { launchSpec } from './acp.js';
import { extractZip } from './plugins.js';

/**
 * 4.4b — Installs the ACP agents of the store. Each one lives in its own folder of Zinarix
 * (<dir>/<agent>/<version>/), never in the user's global npm or PATH:
 *
 * - npm: `npm install --prefix <folder> <package@exact>` and the package's program is run
 *   with node (a .js bin) or directly (an .exe bin);
 * - binary: the archive for this platform is downloaded, must match the SHA-256 the signed
 *   catalog pins, and is unpacked (.zip here, .tar.* with the system's tar).
 *
 * A new version is built in a temporary folder and only then takes the place of the old one,
 * so a failed update leaves the agent working. No Electron: main.ts passes the folder, fetch
 * and how programs are found (tests pass a fake npm: the "simulated install").
 */

export interface InstalledAcp {
  /** The store entry. */
  id: string;
  /** Its id in the launcher. */
  agent: string;
  name: string;
  version: string;
  via: 'npx' | 'binary';
  command: string;
  args: string[];
  env?: Record<string, string>;
  homepage?: string;
  /** The folder it lives in. */
  dir: string;
}

export interface RunResult {
  code: number | null;
  output: string;
}

export interface AcpInstallerOptions {
  /** Where the agents are installed. */
  dir: string;
  fetch?: typeof fetch;
  /** Finds a program on PATH (findExecutable). */
  which: (command: string) => string | undefined;
  /** Runs a program (npm, tar) in a folder. Default: spawn without a shell. */
  run?: (file: string, args: string[], cwd: string) => Promise<RunResult>;
}

const MAX_ARCHIVE = 400 * 1024 * 1024;
const META = 'zinarix-acp.json';
const ARCHIVE_RE = /\.(zip|tar\.gz|tgz|tar\.bz2|tbz2)$/i;

/** spawn without a shell, the output kept (the end of it), a time limit. */
export function runProgram(
  file: string,
  args: string[],
  cwd: string,
  timeoutMs = 10 * 60_000,
): Promise<RunResult> {
  return new Promise((res) => {
    let output = '';
    const keep = (b: Buffer) => {
      output = (output + b.toString('utf8')).slice(-20_000);
    };
    let l: ReturnType<typeof launchSpec>;
    try {
      l = launchSpec(file, args);
    } catch (e) {
      res({ code: -1, output: (e as Error).message });
      return;
    }
    const child = spawn(l.file, l.args, {
      cwd,
      windowsHide: true,
      windowsVerbatimArguments: l.verbatim,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false' },
    });
    const timer = setTimeout(() => {
      output += '\n(se acabó el tiempo)';
      child.kill();
    }, timeoutMs);
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (e) => {
      clearTimeout(timer);
      res({ code: -1, output: `${output}\n${e.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      res({ code, output });
    });
  });
}

function inside(root: string, p: string): boolean {
  const r = relative(resolve(root), resolve(p));
  return !!r && !r.startsWith('..') && !isAbsolute(r);
}

function lastLines(text: string, n = 6): string {
  return text.trim().split(/\r?\n/).filter(Boolean).slice(-n).join('\n');
}

/** The program of an installed npm package: [command, ...args before the agent's]. */
export function npmProgram(
  prefix: string,
  spec: string,
  which: (c: string) => string | undefined,
): { command: string; pre: string[] } {
  const name = npmName(spec);
  const pkgDir = join(prefix, 'node_modules', ...name.split('/'));
  let pkg: { bin?: string | Record<string, string>; name?: string };
  try {
    pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as typeof pkg;
  } catch {
    throw new Error(`npm no dejó instalado ${name}.`);
  }
  const bins: Record<string, string> =
    typeof pkg.bin === 'string'
      ? { [name.split('/').pop()!]: pkg.bin }
      : pkg.bin && typeof pkg.bin === 'object'
        ? pkg.bin
        : {};
  const names = Object.keys(bins);
  if (!names.length) throw new Error(`${name} no trae ningún programa (bin).`);
  const short = name.split('/').pop()!;
  const pick = names.length === 1 ? names[0]! : (names.find((n) => n === short) ?? names[0]!);
  const file = resolve(pkgDir, bins[pick]!);
  if (!inside(pkgDir, file) || !existsSync(file))
    throw new Error(`El programa «${pick}» de ${name} no está donde dice su package.json.`);
  if (/\.exe$/i.test(file) || (process.platform !== 'win32' && !/\.[cm]?js$/i.test(file))) {
    // A native program (opencode's bin is an .exe): run it directly unless it is a node script.
    const head = readFileSync(file).subarray(0, 64).toString('utf8');
    if (!/^#!.*\bnode\b/.test(head)) return { command: file, pre: [] };
  }
  const node = which('node');
  if (!node) throw new Error('Necesita Node.js instalado: https://nodejs.org');
  return { command: 'node', pre: [file] };
}

export class AcpInstaller {
  private readonly fetch: typeof fetch;
  private readonly run: (file: string, args: string[], cwd: string) => Promise<RunResult>;

  constructor(private readonly opts: AcpInstallerOptions) {
    this.fetch = opts.fetch ?? fetch;
    this.run = opts.run ?? ((f, a, c) => runProgram(f, a, c));
  }

  /** The installed agent of a store entry, read from its folder. */
  read(dir: string): InstalledAcp | undefined {
    try {
      const m = JSON.parse(readFileSync(join(dir, META), 'utf8')) as InstalledAcp;
      if (typeof m.command !== 'string' || !Array.isArray(m.args)) return undefined;
      return { ...m, dir };
    } catch {
      return undefined;
    }
  }

  /** Installs `pick` (from pickAcpDistribution) of entry `e`. */
  async install(e: StoreEntry, pick: AcpPick): Promise<InstalledAcp> {
    if (!pick.via) throw new Error(pick.unavailable);
    const agent = acpAgentId(e);
    const base = join(this.opts.dir, agent);
    const tmp = join(base, `.tmp-${randomUUID()}`);
    mkdirSync(tmp, { recursive: true });
    try {
      let program: { command: string; args: string[]; env?: Record<string, string> };
      if (pick.via === 'npx') {
        const npm = this.opts.which('npm');
        if (!npm) throw new Error('Necesita Node.js (npm) instalado: https://nodejs.org');
        // `--prefix .` in its own folder: no path with spaces reaches cmd.exe.
        writeFileSync(join(tmp, 'package.json'), '{ "private": true }\n');
        const r = await this.run(
          npm,
          [
            'install',
            '--prefix',
            '.',
            '--no-audit',
            '--no-fund',
            '--omit=dev',
            '--loglevel=error',
            pick.package,
          ],
          tmp,
        );
        if (r.code !== 0)
          throw new Error(
            `npm no pudo instalar ${pick.package}${r.output.trim() ? `:\n${lastLines(r.output)}` : '.'}`,
          );
        const p = npmProgram(tmp, pick.package, this.opts.which);
        program = {
          command: p.command,
          args: [...p.pre, ...pick.args],
          ...(pick.env ? { env: pick.env } : {}),
        };
      } else {
        const t = pick.target;
        const res = await this.fetch(t.archive, { signal: AbortSignal.timeout(15 * 60_000) });
        if (!res.ok) throw new Error(`No se pudo bajar ${e.name}: HTTP ${res.status}`);
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > MAX_ARCHIVE) throw new Error(`El archivo de ${e.name} es demasiado grande.`);
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length > MAX_ARCHIVE)
          throw new Error(`El archivo de ${e.name} es demasiado grande.`);
        const sum = createHash('sha256').update(data).digest('hex');
        if (sum !== t.sha256.toLowerCase())
          throw new Error(
            `El archivo de ${e.name} no es el que firmó la tienda (SHA-256 distinto); no se instaló.`,
          );
        const name = basename(new URL(t.archive).pathname) || 'agent';
        const file = join(tmp, `.download-${name}`);
        writeFileSync(file, data);
        const out = join(tmp, 'app');
        mkdirSync(out);
        const kind = ARCHIVE_RE.exec(name)?.[1]?.toLowerCase();
        if (kind === 'zip') extractZip(file, out);
        else if (kind) {
          const tar = this.opts.which('tar');
          if (!tar) throw new Error('Para desempaquetarlo hace falta tar, y no está.');
          // Relative names only: the folder is the cwd (Windows' tar and paths with spaces).
          const r = await this.run(tar, ['-xf', join('..', basename(file)), '-C', '.'], out);
          if (r.code !== 0)
            throw new Error(`No se pudo desempaquetar ${name}:\n${lastLines(r.output)}`);
          checkTree(out);
        } else writeFileSync(join(out, basename(t.cmd)), data);
        rmSync(file, { force: true });
        const cmd = resolve(out, t.cmd);
        if (!inside(out, cmd))
          throw new Error(`El programa de ${e.name} está fuera de su carpeta.`);
        if (!existsSync(cmd) || !statSync(cmd).isFile())
          throw new Error(`El archivo de ${e.name} no trae ${t.cmd}.`);
        if (process.platform !== 'win32') chmodSync(cmd, 0o755);
        program = {
          command: cmd,
          args: t.args ?? [],
          ...(t.env ? { env: t.env } : {}),
        };
      }
      const final = join(base, safeVersion(e.version));
      // Paths inside the folder move with it.
      const moved = (p: string) =>
        p.startsWith(tmp + sep) ? join(final, p.slice(tmp.length + 1)) : p;
      const meta: InstalledAcp = {
        id: e.id,
        agent,
        name: e.name,
        version: e.version,
        via: pick.via,
        command: moved(program.command),
        args: program.args.map(moved),
        ...(program.env ? { env: program.env } : {}),
        ...(e.homepage ? { homepage: e.homepage } : {}),
        dir: final,
      };
      writeFileSync(join(tmp, META), `${JSON.stringify(meta, null, 2)}\n`);
      if (existsSync(final)) {
        try {
          rmSync(final, { recursive: true, force: true, maxRetries: 3 });
        } catch {
          throw new Error(
            `No se pudo reemplazar ${e.name} ${e.version}: cierra sus sesiones y vuelve a intentarlo.`,
          );
        }
      }
      renameSync(tmp, final);
      this.prune(base, final);
      return meta;
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  /** Removes an agent's folder (every version). */
  remove(agent: string): void {
    const base = join(this.opts.dir, agent);
    if (!inside(this.opts.dir, base)) return;
    try {
      rmSync(base, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      throw new Error('No se pudo borrar el agente: cierra sus sesiones y vuelve a intentarlo.');
    }
  }

  /** Older versions go away (one still running stays until the next time). */
  private prune(base: string, keep: string): void {
    for (const d of readdirSync(base))
      if (join(base, d) !== keep && !d.startsWith('.tmp-'))
        try {
          rmSync(join(base, d), { recursive: true, force: true });
        } catch {
          // in use
        }
  }
}

function safeVersion(v: string): string {
  return v.replace(/[^0-9A-Za-z.-]/g, '_');
}

/** After tar: nothing may point outside (a symlink out of the folder). */
function checkTree(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isSymbolicLink()) continue;
    const p = join(e.parentPath, e.name);
    let target = '';
    try {
      target = resolve(dirname(p), readlinkSync(p));
    } catch {
      continue;
    }
    if (!inside(dir, target)) throw new Error(`El archivo trae un enlace hacia afuera: ${e.name}`);
  }
}

/** The launcher definition of an installed agent. */
export function installedAgentDef(a: InstalledAcp): AcpAgentDef {
  return {
    id: a.agent,
    name: a.name,
    command: a.command,
    args: a.args,
    ...(a.env ? { env: a.env } : {}),
    ...(a.homepage ? { homepage: a.homepage } : {}),
  };
}
