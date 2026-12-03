import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  EMPTY_KIT,
  HOOK_EVENTS,
  dedupe,
  kitName,
  parseAgentDef,
  parseCommand,
  parseHookSettings,
  parseSkill,
  type AgentKit,
  type HookDef,
} from '../shared/agentKit.js';
import { parseFrontmatter } from '../shared/rules.js';
import { extractEntry, readZip, safeEntryPath } from './extensions/zip.js';
import type { SecretBox } from './mcpOAuth.js';
import { reviewPlugin, type ReviewOptions } from './pluginScan.js';
import { contextCost, type PluginReview, type ScanRisk } from '../shared/pluginScan.js';

/**
 * 4.3a — Zinarix plugins: a folder (or a .zip of one) that adds skills, "/" commands, hooks,
 * subagents and MCP servers to the agent, for every project.
 *
 * Formats read (the first that matches):
 * - Zinarix      zinarix-plugin.json (or .zinarix-plugin/plugin.json)
 * - Claude Code  .claude-plugin/plugin.json — commands/, agents/, skills/<name>/SKILL.md,
 *                hooks/hooks.json, .mcp.json, and the extra paths (or inline hooks /
 *                mcpServers) the manifest lists. ${CLAUDE_PLUGIN_ROOT} is the plugin folder.
 *                A marketplace (.claude-plugin/marketplace.json) installs its local plugins.
 * - Kiro Power   POWER.md (frontmatter name, displayName, description, keywords) becomes a
 *                skill, its steering/ files come with it, and mcp.json gives its MCP servers.
 * A folder with only commands/, agents/ or skills/ is a plugin too (named after the folder).
 *
 * Installed plugins live in <dir>/<name>/; <dir>/plugins.json keeps which are turned off.
 * Hooks of a plugin go through the same approval card as a project's hooks (the agent asks
 * before running a new set of hook commands); MCP servers start like the global ones.
 */

export type PluginFormat = 'zinarix' | 'claude' | 'kiro' | 'folder';

/**
 * 4.3b: a value the plugin asks for when it is installed (an API key, a folder…): Claude
 * Code's `userConfig` in the manifest. Its MCP servers use it as ${user_config.<key>};
 * sensitive ones are kept in the system keychain, never in a file.
 */
export interface PluginInput {
  key: string;
  title: string;
  description?: string;
  sensitive: boolean;
  required: boolean;
  default?: string;
  placeholder?: string;
  /** Where to get it (the page that creates the API key). */
  url?: string;
}

/** An MCP server as written in the plugin (parsed later by the MCP manager). */
export type PluginMcpServers = Record<string, Record<string, unknown>>;

export interface Plugin {
  name: string;
  version?: string;
  description: string;
  author?: string;
  format: PluginFormat;
  /** Absolute folder of the plugin. */
  dir: string;
  kit: AgentKit;
  mcpServers: PluginMcpServers;
  /** 4.3b: the values it asks for (userConfig). */
  inputs: PluginInput[];
  /** What the plugin has that Zinarix does not use (unknown hook events, LSP servers…). */
  warnings: string[];
}

export interface PluginInfo {
  name: string;
  version?: string;
  description: string;
  author?: string;
  format: PluginFormat;
  dir: string;
  enabled: boolean;
  skills: string[];
  commands: string[];
  agents: string[];
  hooks: number;
  mcpServers: string[];
  warnings: string[];
  /** 4.3b: the values it asks for, and which required ones have none yet. */
  inputs: PluginInput[];
  missing: string[];
  /** The plugin no longer loads (its files changed or were removed by hand). */
  error?: string;
  /** 4.3c: the security review (worst finding) and the tokens it adds to every message. */
  risk?: ScanRisk;
  cost?: number;
  /** Some MCP server of it is not connected yet, so its tools are not counted. */
  costPending?: boolean;
}

/** 4.3c: an install refused because the review found something serious. */
export class PluginRiskError extends Error {
  constructor(readonly reviews: PluginReview[]) {
    const bad = reviews.filter((r) => r.risk === 'high').map((r) => `«${r.name}»`);
    super(
      `La revisión de seguridad de ${bad.join(', ')} encontró riesgos altos; revísala y confirma para instalarlo.`,
    );
    this.name = 'PluginRiskError';
  }
}

const MAX_FILE = 256 * 1024;
const MAX_PER_DIR = 200;
/** A plugin bigger than this is refused (MCP servers may ship their own node_modules). */
const MAX_PLUGIN_BYTES = 200 * 1024 * 1024;
const MAX_PLUGIN_FILES = 20_000;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ROOT_VARS = /\$\{(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}|\$(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\b/;

/* ------------------------------------------------------------------ reading one plugin */

function readText(file: string): string | null {
  try {
    const st = statSync(file);
    return st.isFile() && st.size <= MAX_FILE ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
}

function readJson(file: string): unknown {
  const t = readText(file);
  if (t === null) return undefined;
  try {
    return JSON.parse(t.replace(/^﻿/, '')) as unknown;
  } catch {
    throw new Error(`${basename(file)} no es JSON válido.`);
  }
}

function entries(dir: string): { name: string; dir: boolean }[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.isSymbolicLink())
      .map((d) => ({ name: d.name, dir: d.isDirectory() }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_PER_DIR);
  } catch {
    return [];
  }
}

/** A path the manifest gives, inside the plugin (never outside it). */
function inside(root: string, rel: string): string | null {
  const abs = resolve(root, rel.replace(/\$\{?(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}?/g, '.'));
  const r = relative(root, abs);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r)) ? abs : null;
}

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function authorOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (v && typeof v === 'object') return str((v as { name?: unknown }).name) || undefined;
  return undefined;
}

/** Where the plugin's manifest is, and which format that makes it. */
export function detectFormat(
  dir: string,
): { format: PluginFormat; manifest?: string } | { marketplace: string } | null {
  const candidates: [PluginFormat, string][] = [
    ['zinarix', 'zinarix-plugin.json'],
    ['zinarix', '.zinarix-plugin/plugin.json'],
    ['claude', '.claude-plugin/plugin.json'],
  ];
  for (const [format, rel] of candidates)
    if (existsSync(join(dir, rel))) return { format, manifest: join(dir, rel) };
  if (existsSync(join(dir, 'POWER.md'))) return { format: 'kiro', manifest: join(dir, 'POWER.md') };
  if (existsSync(join(dir, '.claude-plugin/marketplace.json')))
    return { marketplace: join(dir, '.claude-plugin/marketplace.json') };
  if (['commands', 'agents', 'skills'].some((d) => existsSync(join(dir, d))))
    return { format: 'folder' };
  return null;
}

/**
 * A hook command of a plugin: ${CLAUDE_PLUGIN_ROOT} becomes the plugin folder, quoted (the
 * folder of the app may have spaces). On Windows the hook runs in PowerShell, where a quoted
 * path at the start is a string, not a command: "& " makes it run.
 */
export function pluginHookCommand(
  command: string,
  root: string,
  win = process.platform === 'win32',
): string {
  if (!ROOT_VARS.test(command)) return command;
  // Forward slashes: they work in PowerShell, cmd and sh (a Windows root may come with "\").
  const path = root.split(sep).join('/').replace(/\\/g, '/');
  const re =
    /(["']?)(?:\$\{(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}|\$(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\b)([^\s"']*)\1/g;
  const out = command.replace(re, (_m, _q: string, rest: string) => `"${path}${rest}"`);
  return win && out.startsWith('"') ? `& ${out}` : out;
}

/** Every string of an MCP server config with ${CLAUDE_PLUGIN_ROOT} replaced (no quotes). */
function withRoot(v: unknown, root: string): unknown {
  if (typeof v === 'string')
    return v.replace(
      /\$\{(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}|\$(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\b/g,
      root,
    );
  if (Array.isArray(v)) return v.map((x) => withRoot(x, root));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withRoot(x, root)]));
  return v;
}

const INPUT_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** ${user_config.KEY} (Claude Code) — the value the user gave for that input. */
const USER_CONFIG = /\$\{user_config\.([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Claude Code's `userConfig`: `{ key: { title?, description, sensitive?, required?, default? } }`. */
export function parseInputs(v: unknown): PluginInput[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  const out: PluginInput[] = [];
  for (const [key, raw] of Object.entries(v as Record<string, unknown>).slice(0, 20)) {
    if (!INPUT_KEY.test(key) || !raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const def =
      typeof o.default === 'string' || typeof o.default === 'number' ? String(o.default) : '';
    const url = str(o.url);
    out.push({
      key,
      title: str(o.title) || key,
      ...(str(o.description) ? { description: str(o.description).slice(0, 400) } : {}),
      sensitive: o.sensitive === true,
      // Claude Code's inputs are required unless they say otherwise or have a default.
      required: o.required === false ? false : !def,
      ...(def ? { default: def } : {}),
      ...(str(o.placeholder) ? { placeholder: str(o.placeholder).slice(0, 120) } : {}),
      ...(/^https:\/\//.test(url) ? { url } : {}),
    });
  }
  return out;
}

/** The input keys a value (a server config) refers to. */
function inputRefs(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') for (const m of v.matchAll(USER_CONFIG)) out.add(m[1]!);
  else if (Array.isArray(v)) for (const x of v) inputRefs(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) inputRefs(x, out);
  return out;
}

/** Every ${user_config.KEY} of a server config replaced by its value. */
function withInputs(v: unknown, values: Record<string, string>): unknown {
  if (typeof v === 'string') return v.replace(USER_CONFIG, (_m, k: string) => values[k] ?? '');
  if (Array.isArray(v)) return v.map((x) => withInputs(x, values));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withInputs(x, values)]));
  return v;
}

/** `{mcpServers: {...}}` or the bare map of servers. */
function serversOf(v: unknown): PluginMcpServers {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const map = o.mcpServers && typeof o.mcpServers === 'object' ? o.mcpServers : o;
  const out: PluginMcpServers = {};
  for (const [k, s] of Object.entries(map as Record<string, unknown>))
    if (s && typeof s === 'object' && !Array.isArray(s)) out[k] = s as Record<string, unknown>;
  return out;
}

/** Hook events of a hooks object that Zinarix does not run (SessionStart, Notification…). */
function unknownHookEvents(v: unknown): string[] {
  const hooks = (v as { hooks?: unknown } | null)?.hooks;
  if (!hooks || typeof hooks !== 'object') return [];
  return Object.keys(hooks).filter((k) => !(HOOK_EVENTS as readonly string[]).includes(k));
}

/** Reads one plugin folder. Throws (in Spanish, for the user) when it is not a plugin. */
export function loadPlugin(dir: string): Plugin {
  const found = detectFormat(dir);
  if (!found)
    throw new Error(
      'No es un plugin: falta zinarix-plugin.json, .claude-plugin/plugin.json, POWER.md o una carpeta commands/, agents/ o skills/.',
    );
  if ('marketplace' in found)
    throw new Error('Es un marketplace de plugins, no un plugin: instálalo como carpeta o .zip.');
  const { format, manifest } = found;
  const warnings: string[] = [];
  const kit: AgentKit = { agents: [], skills: [], commands: [], hooks: [] };
  let mcpServers: PluginMcpServers = {};

  if (format === 'kiro') {
    const text = readText(manifest!) ?? '';
    const { data, body } = parseFrontmatter(text);
    const name = kitName(str(data.name) || basename(dir));
    if (!NAME_RE.test(name)) throw new Error('POWER.md no tiene un nombre válido.');
    const keywords = strings(data.keywords)
      .flatMap((k) => k.split(','))
      .map((k) => k.trim());
    const description =
      (str(data.description) || str(data.displayName)) +
      (keywords.length ? ` (palabras clave: ${keywords.filter(Boolean).join(', ')})` : '');
    const skill = parseSkill(dir, `---\nname: ${name}\n---\n${body}`);
    if (skill) kit.skills.push({ ...skill, description: description || skill.description });
    const mcp = existsSync(join(dir, 'mcp.json')) ? readJson(join(dir, 'mcp.json')) : undefined;
    mcpServers = serversOf(mcp);
    if (existsSync(join(dir, 'hooks')) || existsSync(join(dir, '.kiro/hooks')))
      warnings.push('Los hooks de Kiro (al guardar archivos, etc.) no se usan en Zinarix.');
    return {
      name,
      description,
      ...(authorOf(data.author) ? { author: authorOf(data.author) } : {}),
      ...(str(data.version) ? { version: str(data.version) } : {}),
      format,
      dir,
      kit,
      mcpServers: withRoot(mcpServers, dir) as PluginMcpServers,
      inputs: [],
      warnings,
    };
  }

  const m = (manifest ? readJson(manifest) : {}) as Record<string, unknown> | undefined;
  if (manifest && (!m || typeof m !== 'object' || Array.isArray(m)))
    throw new Error(`${basename(manifest)} tiene que ser un objeto JSON.`);
  const man = m ?? {};
  const name = kitName(str(man.name) || basename(dir));
  if (!NAME_RE.test(name))
    throw new Error(
      `El nombre del plugin «${str(man.name)}» no es válido (letras, números, - y _).`,
    );

  // Commands: commands/ plus the manifest's paths (files or folders; one level of subfolders).
  const commandPaths = ['commands', ...strings(man.commands)];
  for (const p of new Set(commandPaths)) {
    const abs = inside(dir, p);
    if (!abs) {
      warnings.push(`Ruta fuera del plugin ignorada: ${p}`);
      continue;
    }
    const addFile = (file: string) => {
      const text = readText(file);
      const def = text === null ? null : parseCommand(file.split(sep).join('/'), text);
      if (def) kit.commands.push(def);
    };
    if (abs.toLowerCase().endsWith('.md')) addFile(abs);
    else
      for (const e of entries(abs)) {
        if (e.dir) {
          for (const f of entries(join(abs, e.name)))
            if (!f.dir && f.name.toLowerCase().endsWith('.md')) addFile(join(abs, e.name, f.name));
        } else if (e.name.toLowerCase().endsWith('.md')) addFile(join(abs, e.name));
      }
  }
  // Subagents: agents/ plus the manifest's paths.
  for (const p of new Set(['agents', ...strings(man.agents)])) {
    const abs = inside(dir, p);
    if (!abs) {
      warnings.push(`Ruta fuera del plugin ignorada: ${p}`);
      continue;
    }
    const files = abs.toLowerCase().endsWith('.md')
      ? [abs]
      : entries(abs)
          .filter((e) => !e.dir && e.name.toLowerCase().endsWith('.md'))
          .map((e) => join(abs, e.name));
    for (const f of files) {
      const text = readText(f);
      const def = text === null ? null : parseAgentDef(f.split(sep).join('/'), text);
      if (def) kit.agents.push(def);
    }
  }
  // Skills: skills/<name>/SKILL.md plus the manifest's paths (a skills folder or one skill).
  for (const p of new Set(['skills', ...strings(man.skills)])) {
    const abs = inside(dir, p);
    if (!abs) {
      warnings.push(`Ruta fuera del plugin ignorada: ${p}`);
      continue;
    }
    const one = readText(join(abs, 'SKILL.md')) ?? readText(join(abs, 'skill.md'));
    const dirs =
      one !== null
        ? [abs]
        : entries(abs)
            .filter((e) => e.dir)
            .map((e) => join(abs, e.name));
    for (const d of dirs) {
      const text = readText(join(d, 'SKILL.md')) ?? readText(join(d, 'skill.md'));
      const def = text === null ? null : parseSkill(d, text);
      if (def) kit.skills.push(def);
    }
  }
  // Hooks: the manifest's (a path, several, or inline) or hooks/hooks.json.
  const hookSources: { json: unknown; source: string }[] = [];
  if (man.hooks && typeof man.hooks === 'object' && !Array.isArray(man.hooks)) {
    const h = man.hooks as Record<string, unknown>;
    hookSources.push({ json: 'hooks' in h ? h : { hooks: h }, source: `${name}/plugin.json` });
  } else {
    const paths = strings(man.hooks);
    for (const p of paths.length ? paths : ['hooks/hooks.json']) {
      const abs = inside(dir, p);
      if (!abs) {
        warnings.push(`Ruta fuera del plugin ignorada: ${p}`);
        continue;
      }
      if (!existsSync(abs)) continue;
      hookSources.push({ json: readJson(abs), source: `${name}/${p.replace(/^\.\//, '')}` });
    }
  }
  for (const { json, source } of hookSources) {
    const parsed = parseHookSettings(JSON.stringify(json ?? {}), `plugin ${source}`);
    kit.hooks.push(
      ...parsed.map((h): HookDef => ({
        ...h,
        command: pluginHookCommand(h.command, dir),
        env: { CLAUDE_PLUGIN_ROOT: dir, ZINARIX_PLUGIN_ROOT: dir },
      })),
    );
    const skipped = unknownHookEvents(json);
    if (skipped.length)
      warnings.push(`Eventos de hooks que Zinarix no usa: ${skipped.join(', ')}.`);
  }
  // MCP servers: the manifest's (path or inline) or .mcp.json (mcp.json too).
  if (man.mcpServers && typeof man.mcpServers === 'object' && !Array.isArray(man.mcpServers))
    mcpServers = serversOf(man.mcpServers);
  else {
    const paths = strings(man.mcpServers);
    for (const p of paths.length ? paths : ['.mcp.json', 'mcp.json']) {
      const abs = inside(dir, p);
      if (!abs || !existsSync(abs)) continue;
      mcpServers = { ...mcpServers, ...serversOf(readJson(abs)) };
      if (!paths.length) break;
    }
  }
  for (const k of ['lspServers', 'outputStyles'])
    if (man[k]) warnings.push(`«${k}» del plugin no se usa en Zinarix.`);

  return {
    name,
    ...(str(man.version) ? { version: str(man.version) } : {}),
    description: str(man.description),
    ...(authorOf(man.author) ? { author: authorOf(man.author) } : {}),
    format,
    dir,
    kit: {
      agents: dedupe(kit.agents),
      skills: dedupe(kit.skills),
      commands: dedupe(kit.commands),
      hooks: kit.hooks,
    },
    mcpServers: withRoot(mcpServers, dir) as PluginMcpServers,
    inputs: parseInputs(man.userConfig),
    warnings,
  };
}

export function pluginInfo(p: Plugin, enabled: boolean, missing: string[] = []): PluginInfo {
  return {
    name: p.name,
    ...(p.version ? { version: p.version } : {}),
    description: p.description,
    ...(p.author ? { author: p.author } : {}),
    format: p.format,
    dir: p.dir,
    enabled,
    skills: p.kit.skills.map((s) => s.name),
    commands: p.kit.commands.map((c) => c.name),
    agents: p.kit.agents.map((a) => a.name),
    hooks: p.kit.hooks.length,
    mcpServers: Object.keys(p.mcpServers),
    warnings: p.warnings,
    inputs: p.inputs,
    missing,
  };
}

/* ------------------------------------------------------------------ installing */

/** Size and file count of a folder (symlinks are not followed and refused at copy time). */
function measure(dir: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else {
        files++;
        bytes += statSync(p).size;
      }
      if (files > MAX_PLUGIN_FILES || bytes > MAX_PLUGIN_BYTES)
        throw new Error('El plugin es demasiado grande (más de 200 MB o 20 000 archivos).');
    }
  };
  walk(dir);
  return { bytes, files };
}

/** Extracts a .zip to `to` (zip-slip guarded, size limited). */
export function extractZip(file: string, to: string): void {
  const buf = readFileSync(file);
  const list = readZip(buf, MAX_PLUGIN_FILES);
  let total = 0;
  for (const e of list) {
    const rel = safeEntryPath(e.name);
    if (!rel) {
      if (e.name.replace(/\\/g, '/').replace(/\/+$/, '') === '') continue;
      throw new Error(`El .zip tiene una ruta peligrosa: ${e.name}`);
    }
    if (e.name.endsWith('/')) {
      mkdirSync(join(to, rel), { recursive: true });
      continue;
    }
    total += e.size;
    if (total > MAX_PLUGIN_BYTES) throw new Error('El .zip es demasiado grande (más de 200 MB).');
    const out = join(to, rel);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, extractEntry(buf, e, MAX_PLUGIN_BYTES));
  }
}

/**
 * The plugin folders inside what the user picked: the folder itself, or (a .zip from GitHub)
 * its only subfolder, or the local plugins of a Claude Code marketplace.
 */
export function pluginRoots(dir: string): string[] {
  const found = detectFormat(dir);
  if (found && 'marketplace' in found) {
    const m = readJson(found.marketplace) as { plugins?: unknown } | undefined;
    const roots: string[] = [];
    for (const p of Array.isArray(m?.plugins) ? m.plugins : []) {
      const src = (p as { source?: unknown } | null)?.source;
      if (typeof src !== 'string') continue; // a git / GitHub source: the store's job (4.3b)
      const abs = inside(dir, src);
      if (abs && detectFormat(abs)) roots.push(abs);
    }
    if (!roots.length)
      throw new Error('El marketplace no tiene plugins locales (solo enlaces a otros repos).');
    return roots;
  }
  if (found) return [dir];
  const subs = entries(dir).filter(
    (e) => e.dir && !e.name.startsWith('.') && e.name !== '__MACOSX',
  );
  if (subs.length === 1) return pluginRoots(join(dir, subs[0]!.name));
  throw new Error(
    'No es un plugin: falta zinarix-plugin.json, .claude-plugin/plugin.json, POWER.md o una carpeta commands/, agents/ o skills/.',
  );
}

/* ------------------------------------------------------------------ the manager */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A rename or delete on Windows fails while a process (the plugin's MCP server, a hook) still
 * runs inside the folder: retried for a few seconds while it stops.
 */
async function retry<T>(fn: () => T, ms = 6000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    try {
      return fn();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (!['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(code ?? '') || Date.now() > until)
        throw e;
      await sleep(150);
    }
  }
}

interface PluginState {
  disabled: string[];
  /** 4.3b: the values given to the plugins' inputs that are not sensitive. */
  config: Record<string, Record<string, string>>;
}

function readState(v: Partial<PluginState>): PluginState {
  const config: PluginState['config'] = {};
  if (v.config && typeof v.config === 'object')
    for (const [name, vals] of Object.entries(v.config))
      if (vals && typeof vals === 'object')
        config[name] = Object.fromEntries(
          Object.entries(vals).filter((e): e is [string, string] => typeof e[1] === 'string'),
        );
  return { disabled: Array.isArray(v.disabled) ? v.disabled.map(String) : [], config };
}

export class PluginManager {
  private cache: { plugin?: Plugin; dir: string; error?: string }[] | null = null;
  private state: PluginState = { disabled: [], config: {} };
  /**
   * 4.3b: where the sensitive values of a plugin's inputs live (the system keychain in the
   * app: one entry per plugin, a JSON of its secrets). Without it they stay in memory.
   */
  secrets?: (account: string) => SecretBox;
  private readonly memSecrets = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  /** Plugins being replaced or removed: left out so their MCP servers stop first. */
  private readonly busy = new Set<string>();
  /**
   * 4.3c: tokens of the use_skill / task tools (main sets the real ones) and of the tools of
   * a connected MCP server of a plugin (null: not connected yet).
   */
  kitTools: ReviewOptions['kitTools'] = { task: 0, use_skill: 0 };
  mcpTokens?: (plugin: string, server: string) => number | null;
  private readonly reviews = new Map<string, PluginReview>();

  constructor(readonly dir: string) {
    // What an install or a removal interrupted (the app closed, a file was locked) is cleaned.
    for (const e of entries(dir))
      if (e.dir && /^\.(tmp|new|old)-/.test(e.name))
        rmSync(join(dir, e.name), { recursive: true, force: true, maxRetries: 3 });
    try {
      const v = JSON.parse(readFileSync(join(dir, 'plugins.json'), 'utf8')) as Partial<PluginState>;
      this.state = readState(v);
    } catch {
      this.state = { disabled: [], config: {} };
    }
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.cache = null;
    this.reviews.clear();
    for (const fn of this.listeners) fn();
  }

  /** Reads the plugins folder again (after a hand edit). */
  reload(): void {
    this.changed();
  }

  private all(): { plugin?: Plugin; dir: string; error?: string }[] {
    if (this.cache) return this.cache;
    const out: { plugin?: Plugin; dir: string; error?: string }[] = [];
    for (const e of entries(this.dir)) {
      if (!e.dir || e.name.startsWith('.')) continue;
      const d = join(this.dir, e.name);
      try {
        out.push({ plugin: loadPlugin(d), dir: d });
      } catch (err) {
        out.push({ dir: d, error: err instanceof Error ? err.message : String(err) });
      }
    }
    this.cache = out;
    return out;
  }

  private isOn(name: string): boolean {
    return !this.state.disabled.includes(name);
  }

  /** Leaves the plugin out (its MCP servers stop) while `fn` changes its folder. */
  private async withBusy<T>(name: string, fn: () => Promise<T>): Promise<T> {
    this.busy.add(name);
    this.changed();
    try {
      return await fn();
    } finally {
      this.busy.delete(name);
    }
  }

  /** 4.3c: the review of an installed plugin (cached until something changes). */
  review(name: string): PluginReview | null {
    const p = this.all().find((x) => x.plugin?.name === name)?.plugin;
    if (!p) return null;
    let r = this.reviews.get(name);
    if (!r) {
      r = reviewPlugin(p, { kitTools: this.kitTools });
      this.reviews.set(name, r);
    }
    // MCP tools are counted now: a server connects after the review was made.
    const mcp = Object.keys(p.mcpServers).map((server) => ({
      server,
      tokens: this.mcpTokens ? this.mcpTokens(name, server) : null,
    }));
    return { ...r, cost: contextCost(p.kit, this.kitTools, mcp) };
  }

  /**
   * 4.3c: reviews a folder or a .zip without installing it (what the install screen shows
   * before the user says yes). One review per plugin inside (a marketplace has several).
   */
  async inspect(source: string): Promise<PluginReview[]> {
    if (!existsSync(source)) throw new Error(`No existe: ${source}`);
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `.tmp-${randomUUID()}`);
    try {
      let from = source;
      if (statSync(source).isFile()) {
        if (!/\.zip$/i.test(source)) throw new Error('Elige una carpeta o un archivo .zip.');
        mkdirSync(tmp, { recursive: true });
        extractZip(source, tmp);
        from = tmp;
      }
      return pluginRoots(from).map((root) => {
        const p = loadPlugin(root);
        measure(root);
        return reviewPlugin(p, { kitTools: this.kitTools });
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  list(): PluginInfo[] {
    return this.all().map(({ plugin, dir, error }) => {
      if (!plugin) return this.brokenInfo(dir, error);
      const info = pluginInfo(plugin, this.isOn(plugin.name), this.missing(plugin));
      try {
        const r = this.review(plugin.name);
        if (r) {
          info.risk = r.risk;
          info.cost = r.cost.always;
          if (r.cost.pending) info.costPending = true;
        }
      } catch {
        // the review is extra: a plugin that cannot be reviewed still lists
      }
      return info;
    });
  }

  private brokenInfo(dir: string, error?: string): PluginInfo {
    return {
      name: basename(dir),
      description: '',
      format: 'folder' as const,
      dir,
      enabled: false,
      skills: [],
      commands: [],
      agents: [],
      hooks: 0,
      mcpServers: [],
      warnings: [],
      inputs: [],
      missing: [],
      error,
    };
  }

  /** The plugins that are on. */
  enabled(): Plugin[] {
    return this.all()
      .map((x) => x.plugin)
      .filter((p): p is Plugin => !!p && this.isOn(p.name) && !this.busy.has(p.name));
  }

  /** What the plugins that are on add to the agent (first plugin wins a clash of names). */
  kit(): AgentKit {
    const on = this.enabled();
    if (!on.length) return EMPTY_KIT;
    return {
      agents: dedupe(on.flatMap((p) => p.kit.agents)),
      skills: dedupe(on.flatMap((p) => p.kit.skills)),
      commands: dedupe(on.flatMap((p) => p.kit.commands)),
      hooks: on.flatMap((p) => p.kit.hooks),
    };
  }

  /**
   * The MCP servers of the plugins that are on, with ${user_config.KEY} replaced by the
   * values the user gave. A server that needs a value with none yet does not start.
   */
  mcpServers(): { plugin: string; dir: string; servers: PluginMcpServers }[] {
    const out: { plugin: string; dir: string; servers: PluginMcpServers }[] = [];
    for (const p of this.enabled()) {
      if (!Object.keys(p.mcpServers).length) continue;
      const values = this.values(p);
      const servers: PluginMcpServers = {};
      for (const [name, cfg] of Object.entries(p.mcpServers)) {
        const needs = [...inputRefs(cfg)];
        if (needs.some((k) => !values[k])) continue;
        servers[name] = (needs.length ? withInputs(cfg, values) : cfg) as Record<string, unknown>;
      }
      if (Object.keys(servers).length) out.push({ plugin: p.name, dir: p.dir, servers });
    }
    return out;
  }

  /* ---------------------------------------------------------------- 4.3b: input values */

  private secretAccount(name: string): string {
    return `plugin-config:${name}`;
  }

  private readSecrets(name: string): Record<string, string> {
    let raw: string | null = null;
    try {
      raw = this.secrets
        ? this.secrets(this.secretAccount(name)).get()
        : (this.memSecrets.get(name) ?? null);
    } catch {
      raw = null;
    }
    if (!raw) return {};
    try {
      const v = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
    } catch {
      return {};
    }
  }

  private writeSecrets(name: string, vals: Record<string, string>): void {
    const has = Object.keys(vals).length > 0;
    if (this.secrets) {
      const box = this.secrets(this.secretAccount(name));
      if (has) box.set(JSON.stringify(vals));
      else box.delete();
    } else if (has) this.memSecrets.set(name, JSON.stringify(vals));
    else this.memSecrets.delete(name);
  }

  /** Every value of a plugin's inputs (defaults where none was given). */
  private values(p: Plugin): Record<string, string> {
    const plain = this.state.config[p.name] ?? {};
    const secret = p.inputs.some((i) => i.sensitive) ? this.readSecrets(p.name) : {};
    const out: Record<string, string> = {};
    for (const i of p.inputs) {
      const v = (i.sensitive ? secret[i.key] : plain[i.key]) ?? i.default;
      if (v) out[i.key] = v;
    }
    return out;
  }

  /** The required inputs of a plugin with no value yet. */
  private missing(p: Plugin): string[] {
    if (!p.inputs.length) return [];
    const v = this.values(p);
    return p.inputs.filter((i) => i.required && !v[i.key]).map((i) => i.key);
  }

  /**
   * The values of a plugin's inputs for the form: the plain ones as they are, the sensitive
   * ones only as "saved" (the value never leaves main).
   */
  inputValues(name: string): { values: Record<string, string>; saved: string[] } {
    const p = this.all().find((x) => x.plugin?.name === name)?.plugin;
    if (!p) return { values: {}, saved: [] };
    const plain = this.state.config[name] ?? {};
    const secret = p.inputs.some((i) => i.sensitive) ? this.readSecrets(name) : {};
    return {
      values: Object.fromEntries(
        p.inputs.filter((i) => !i.sensitive && plain[i.key]).map((i) => [i.key, plain[i.key]!]),
      ),
      saved: p.inputs.filter((i) => i.sensitive && secret[i.key]).map((i) => i.key),
    };
  }

  /**
   * Saves values for a plugin's inputs (also before it is installed: the store asks for them
   * first). `undefined` keeps a saved value, '' or null clears it. `inputs` says which keys
   * are sensitive when the plugin is not installed yet.
   */
  setInputs(
    name: string,
    values: Record<string, string | null | undefined>,
    inputs?: PluginInput[],
  ): void {
    if (!NAME_RE.test(name)) throw new Error(`Nombre de plugin inválido: ${name}`);
    const known = inputs ?? this.all().find((x) => x.plugin?.name === name)?.plugin?.inputs ?? [];
    const sensitive = new Set(known.filter((i) => i.sensitive).map((i) => i.key));
    const plain = { ...(this.state.config[name] ?? {}) };
    const secret = sensitive.size ? this.readSecrets(name) : {};
    let secretChanged = false;
    for (const [k, v] of Object.entries(values)) {
      if (!INPUT_KEY.test(k) || v === undefined) continue;
      const val = (v ?? '').trim();
      if (val.length > 4000) throw new Error(`El valor de «${k}» es demasiado largo.`);
      if (sensitive.has(k)) {
        secretChanged = true;
        if (val) secret[k] = val;
        else delete secret[k];
      } else if (val) plain[k] = val;
      else delete plain[k];
    }
    if (Object.keys(plain).length) this.state.config[name] = plain;
    else delete this.state.config[name];
    if (secretChanged) this.writeSecrets(name, secret);
    this.save();
    this.changed();
  }

  /**
   * Installs from a folder or a .zip. A plugin with the same name is replaced (an update);
   * it keeps being on or off as it was. Returns what was installed.
   *
   * 4.3c: every plugin is reviewed first; one with a high risk is not installed unless the
   * user saw the review and said yes (`acceptRisk`).
   */
  async install(source: string, opts: { acceptRisk?: boolean } = {}): Promise<PluginInfo[]> {
    if (!existsSync(source)) throw new Error(`No existe: ${source}`);
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `.tmp-${randomUUID()}`);
    try {
      let from = source;
      if (statSync(source).isFile()) {
        if (!/\.zip$/i.test(source)) throw new Error('Elige una carpeta o un archivo .zip.');
        mkdirSync(tmp, { recursive: true });
        extractZip(source, tmp);
        from = tmp;
      }
      const roots = pluginRoots(from);
      // Every plugin is read before anything is copied: a broken one installs nothing.
      const plugins = roots.map((root) => {
        const p = loadPlugin(root);
        measure(root);
        return p;
      });
      const reviews = plugins.map((p) => reviewPlugin(p, { kitTools: this.kitTools }));
      if (!opts.acceptRisk && reviews.some((r) => r.risk === 'high'))
        throw new PluginRiskError(reviews);
      const installed: PluginInfo[] = [];
      for (const plugin of plugins) {
        const target = join(this.dir, plugin.name);
        const staging = join(this.dir, `.new-${randomUUID()}`);
        cpSync(plugin.dir, staging, {
          recursive: true,
          // No symlinks (they could point anywhere) and no git history.
          filter: (src) => !lstatSync(src).isSymbolicLink() && basename(src) !== '.git',
        });
        const swap = async () => {
          const old = join(this.dir, `.old-${randomUUID()}`);
          if (existsSync(target)) await retry(() => renameSync(target, old));
          renameSync(staging, target);
          rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        };
        // An update: its MCP servers stop before its folder is swapped.
        if (existsSync(target)) await this.withBusy(plugin.name, swap);
        else await swap();
        const now = loadPlugin(target);
        installed.push(pluginInfo(now, this.isOn(plugin.name), this.missing(now)));
      }
      return installed;
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      this.changed();
    }
  }

  async remove(name: string): Promise<void> {
    const target = join(this.dir, name);
    if (!NAME_RE.test(name) || !existsSync(target)) throw new Error(`No hay un plugin «${name}».`);
    try {
      await this.withBusy(name, async () => {
        const old = join(this.dir, `.old-${randomUUID()}`);
        await retry(() => renameSync(target, old));
        rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      });
      this.state.disabled = this.state.disabled.filter((n) => n !== name);
      // 4.3b: its values (and its keys in the keychain) go with it.
      delete this.state.config[name];
      try {
        this.writeSecrets(name, {});
      } catch {
        // no keychain: nothing was saved there
      }
      this.save();
    } finally {
      this.changed();
    }
  }

  setEnabled(name: string, on: boolean): void {
    this.state.disabled = this.state.disabled.filter((n) => n !== name);
    if (!on) this.state.disabled.push(name);
    this.save();
    this.changed();
  }

  private save(): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(join(this.dir, 'plugins.json'), JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // read-only profile: kept for this run
    }
  }
}
