import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ToolDefinition } from '@omni/shared';
import { redact } from '@omni/security';
import type { IntegrationId } from '../../shared/integrations.js';
import type { ComputerShot } from '../computer/computerTools.js';
import { childEnv } from '../terminal/env.js';
import { findExecutable } from '../lsp/lspProtocol.js';
import type { SystemPreview } from '../system.js';

/**
 * The contract every integration module follows (Sentry, issues, Cloudflare/Netlify…): its
 * tools, the tool group the agent loads them with, which tools only read (they run without
 * asking), an approval card for the others, and how to run them.
 */

export interface IntegrationCtx {
  /** The open project folder, when there is one. */
  root?: string;
  signal?: AbortSignal;
  /** The saved fields of a key service (Settings → Integraciones), or null. */
  creds(id: IntegrationId): Record<string, string> | null;
  /** Google sign-in with extra scopes (YouTube); undefined when Google is not available. */
  google?: {
    accessToken(scope: string): Promise<string | null>;
  };
}

export interface ToolResult {
  ok: boolean;
  content: string;
  summary: string;
  image?: ComputerShot;
  /** A project file the tool wrote (the editor reloads it). */
  changed?: string;
}

export interface IntegrationGroup {
  id: string;
  summary: string;
  prompt: string;
  hint?: RegExp;
  files?: string[];
}

export interface IntegrationModule {
  group: IntegrationGroup;
  tools: ToolDefinition[];
  /** Tools that change nothing: no approval, allowed in plan mode, run in parallel. */
  readOnly: string[];
  /**
   * The approval card of a tool that changes something (null = runs without asking), or an
   * error when the call cannot work (it goes back to the model without asking the user).
   */
  preview(
    name: string,
    a: Record<string, unknown>,
    ctx: IntegrationCtx,
  ): SystemPreview | { error: string } | null;
  run(name: string, a: Record<string, unknown>, ctx: IntegrationCtx): Promise<ToolResult>;
}

// ---------------------------------------------------------------------------------------
// Small helpers shared by the modules

export const str = (a: Record<string, unknown>, k: string): string =>
  typeof a[k] === 'string' ? (a[k] as string).trim() : '';

export const num = (
  a: Record<string, unknown>,
  k: string,
  def: number,
  min: number,
  max: number,
): number => {
  const n = typeof a[k] === 'number' ? (a[k] as number) : Number(a[k]);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

export const bool = (a: Record<string, unknown>, k: string): boolean => a[k] === true;

export const strs = (a: Record<string, unknown>, k: string): string[] =>
  Array.isArray(a[k]) ? (a[k] as unknown[]).filter((x): x is string => typeof x === 'string') : [];

/** Long outputs are cut (the model gets the start and how much was left out). */
export function cut(text: string, max = 30_000): string {
  return text.length > max
    ? `${text.slice(0, max)}\n… (${text.length - max} caracteres más)`
    : text;
}

export const ok = (
  content: string,
  summary: string,
  extra: Partial<ToolResult> = {},
): ToolResult => ({
  ok: true,
  content: redact(cut(content)),
  summary,
  ...extra,
});

export const fail = (content: string, summary = 'error'): ToolResult => ({
  ok: false,
  content: redact(content),
  summary,
});

/** A key service the user has not connected yet: the model tells the user where to do it. */
export function needKeys(name: string): string {
  return `${name} no está conectado. Pide al usuario que lo conecte en Configuración → Integraciones → ${name} (allí dice dónde sacar la clave). No pidas la clave en el chat.`;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * fetch + JSON with a timeout, and the service's own error message on failure. The body is
 * JSON unless `form` (x-www-form-urlencoded, Stripe) or `raw` is given.
 */
export async function httpJson<T = unknown>(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    json?: unknown;
    form?: URLSearchParams;
    raw?: BodyInit;
    timeout?: number;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  let body: BodyInit | undefined = init.raw;
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  } else if (init.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = init.form.toString();
  }
  const timeout = AbortSignal.timeout(init.timeout ?? 30_000);
  const r = await fetch(url, {
    method: init.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  const text = await r.text();
  let j: unknown = undefined;
  try {
    j = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  if (!r.ok) {
    const o = (j ?? {}) as Record<string, unknown>;
    const err = o.error as Record<string, unknown> | string | undefined;
    const msg =
      (typeof err === 'object' && err && (err.message as string)) ||
      (typeof err === 'string' && err) ||
      (o.message as string) ||
      (o.detail as string) ||
      (Array.isArray(o.errors) && o.errors.length
        ? (o.errors as unknown[])
            .map((e) =>
              typeof e === 'string'
                ? e
                : String((e as Record<string, unknown>).message ?? JSON.stringify(e)),
            )
            .join('; ')
        : '') ||
      (Array.isArray(o.errorMessages) ? (o.errorMessages as string[]).join('; ') : '') ||
      text.slice(0, 300) ||
      r.statusText;
    const hint =
      r.status === 401
        ? ' (la clave no es válida o caducó: vuelve a ponerla en Configuración → Integraciones)'
        : r.status === 403
          ? ' (la clave no tiene permiso para esto)'
          : '';
    throw new HttpError(r.status, `${r.status}: ${redact(String(msg))}${hint}`);
  }
  return j as T;
}

// ---------------------------------------------------------------------------------------
// Command-line programs (gh, kubectl, firebase, eas, butler, steamcmd, kicad-cli, mongosh…)

export interface CliRun {
  code: number;
  out: string;
  err: string;
}

const KNOWN_DIRS: Record<string, string[]> = {
  'kicad-cli': [
    'C:\\Program Files\\KiCad\\9.0\\bin',
    'C:\\Program Files\\KiCad\\8.0\\bin',
    '/Applications/KiCad/KiCad.app/Contents/MacOS',
  ],
  steamcmd: ['C:\\steamcmd', 'C:\\Program Files (x86)\\Steam\\steamcmd'],
};

/**
 * Where a program is: its absolute path from PATH (never the project folder, so a planted
 * `kubectl.exe` in a repo does not run), a few usual install folders, or an env override
 * (ZINARIX_<NAME>, e.g. ZINARIX_KICAD_CLI).
 */
export function findCli(name: string): string | null {
  const env = process.env[`ZINARIX_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`];
  if (env && existsSync(env)) return env;
  const hit = findExecutable(name);
  if (hit) return hit;
  for (const d of KNOWN_DIRS[name] ?? []) {
    const p = findExecutable(join(d, name));
    if (p) return p;
  }
  return null;
}

/**
 * How to start a program found by findCli. Windows npm shims (firebase.cmd, eas.cmd) cannot
 * be started without a shell; instead the shim's JavaScript entry runs with node, so the
 * arguments never pass through cmd.exe (no quoting or injection problems).
 */
export function launchOf(path: string): { file: string; pre: string[] } {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(path)) return { file: path, pre: [] };
  const shim = readFileSync(path, 'utf8');
  const m = /"%(?:~dp0|dp0)%\\?([^"]+?\.(?:c?js|mjs))"/i.exec(shim);
  if (!m) throw new Error(`No se puede iniciar ${path} sin una consola.`);
  const script = resolve(dirname(path), m[1]!);
  const localNode = join(dirname(path), 'node.exe');
  const node = existsSync(localNode) ? localNode : findExecutable('node.exe');
  if (!node) throw new Error('No se encontró Node.js para iniciar ' + path);
  return { file: node, pre: [script] };
}

/**
 * Runs a program with an argument vector (never a shell line). Returns code and output; a
 * missing program throws `installHint`.
 */
export function runCli(
  name: string,
  args: string[],
  opts: {
    cwd?: string;
    timeout?: number;
    env?: Record<string, string>;
    input?: string;
    signal?: AbortSignal;
    installHint?: string;
    /** Keep the provider keys out of the child (default true: these are third-party CLIs). */
    clean?: boolean;
  } = {},
): Promise<CliRun> {
  const path = findCli(name);
  if (!path)
    return Promise.reject(
      new Error(opts.installHint ?? `${name} no está instalado (o no está en el PATH).`),
    );
  const { file, pre } = launchOf(path);
  return new Promise((res, rej) => {
    const child = execFile(
      file,
      [...pre, ...args],
      {
        cwd: opts.cwd,
        timeout: opts.timeout ?? 120_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        signal: opts.signal,
        env: {
          ...(opts.clean === false
            ? (process.env as Record<string, string>)
            : childEnv(process.env)),
          NO_COLOR: '1',
          FORCE_COLOR: '0',
          CI: '1',
          ...opts.env,
        },
      },
      (err, stdout, stderr) => {
        const e = err as
          (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
        if (e && typeof e.code === 'string') {
          if (e.code === 'ENOENT')
            return rej(new Error(opts.installHint ?? `${name} no está instalado.`));
          if (e.code === 'ABORT_ERR') return rej(new Error('Cancelado.'));
          if (e.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return rej(e);
        }
        if (e?.killed) return rej(new Error(`${name} tardó demasiado y se detuvo.`));
        res({
          code: e ? (typeof e.code === 'number' ? e.code : 1) : 0,
          out: String(stdout),
          err: String(stderr),
        });
      },
    );
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

/** Last lines of a failed run, for the model. */
export function tail(text: string, lines = 40): string {
  const all = text.trimEnd().split(/\r?\n/);
  return all.length > lines ? `…\n${all.slice(-lines).join('\n')}` : all.join('\n');
}

/** A path inside the open project (relative or absolute), or an error. */
export function inProject(root: string | undefined, p: string): string {
  if (!root) throw new Error('Abre una carpeta de proyecto primero.');
  if (!p) throw new Error('Falta la ruta.');
  const abs = isAbsolute(p) ? resolve(p) : resolve(root, p);
  const rel = relative(root, abs);
  if (rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`La ruta debe estar dentro del proyecto: ${p}`);
  return abs;
}

/** Width and height of a PNG (from its header), for images handed back to the model. */
export function pngShot(data: Buffer): ComputerShot {
  const png = data.length > 24 && data.readUInt32BE(0) === 0x89504e47;
  return {
    mediaType: png ? 'image/png' : 'image/jpeg',
    data: data.toString('base64'),
    width: png ? data.readUInt32BE(16) : 0,
    height: png ? data.readUInt32BE(20) : 0,
  };
}

/** Safe identifiers for CLI arguments: never something that starts like an option. */
export function argSafe(v: string, what: string): string {
  if (!v || v.startsWith('-') || /[\0\r\n]/.test(v))
    throw new Error(`${what} no válido: ${v || '(vacío)'}`);
  return v;
}

export type { SystemPreview };
