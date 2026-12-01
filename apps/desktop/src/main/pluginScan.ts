import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import {
  contextCost,
  countFindings,
  riskOf,
  scanKitPermissions,
  scanMcpServer,
  scanText,
  tidyFindings,
  type PluginReview,
  type ScanFinding,
} from '../shared/pluginScan.js';
import { parseFrontmatter } from '../shared/rules.js';
import type { Plugin } from './plugins.js';

/**
 * 4.3c — Reads a plugin folder (installed or about to be) and reviews it: the permissions of
 * its subagents and skills, the commands it runs (hooks, MCP servers, scripts), where it
 * connects and instructions hidden in its texts, plus its context cost. No Electron.
 */

/** Tokens of the use_skill / task tools (main passes the real ones from agent.ts). */
export interface ReviewOptions {
  kitTools: { task: number; use_skill: number };
  /** Tokens of the tools of a connected MCP server of this plugin (null: not connected). */
  mcpTokens?: (server: string) => number | null;
}

const MAX_TEXT = 256 * 1024;
const MAX_SCANNED = 3000;
const SCRIPT_EXT = new Set([
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.psm1',
  '.bat',
  '.cmd',
  '.py',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.rb',
  '.pl',
  '.php',
  '.lua',
  '.vbs',
]);
const BINARY_EXT = new Set([
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.node',
  '.bin',
  '.jar',
  '.msi',
  '.scr',
  '.com',
  '.app',
  '.wasm',
]);
const PROMPT_EXT = new Set(['.md', '.mdc', '.markdown', '.txt']);
const DATA_EXT = new Set(['.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.env']);
/** Configs read on their own (their servers and hooks are reviewed one by one). */
const CONFIG_FILES = new Set(['.mcp.json', 'mcp.json', 'hooks.json']);

function readSmall(file: string, size: number): string | null {
  if (size > MAX_TEXT) return null;
  try {
    const text = readFileSync(file, 'utf8');
    // A file with NUL bytes is binary whatever its name says.
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

/** `allowed-tools` of the plugin's skills (Claude Code frontmatter). */
function skillTools(p: Plugin): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const s of p.kit.skills) {
    let text: string | null = null;
    for (const f of ['SKILL.md', 'skill.md', 'POWER.md']) {
      try {
        text = readFileSync(join(s.dir, f), 'utf8');
        break;
      } catch {
        // next name
      }
    }
    if (!text) continue;
    const { data } = parseFrontmatter(text);
    const raw = data['allowed-tools'] ?? data.allowedTools;
    const tools = (
      Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split(',') : []
    )
      .map((t) => t.trim())
      .filter(Boolean);
    if (tools.length) out[s.name] = tools;
  }
  return out;
}

/** The plugin folder written back into a command, so it reads like the plugin wrote it. */
function rootless(command: string, dir: string): string {
  const fwd = dir.split(sep).join('/');
  return command.split(fwd).join('${CLAUDE_PLUGIN_ROOT}').split(dir).join('${CLAUDE_PLUGIN_ROOT}');
}

/** `rootless` on every string of a server config. */
function rootlessDeep(v: unknown, dir: string): unknown {
  if (typeof v === 'string') return rootless(v, dir);
  if (Array.isArray(v)) return v.map((x) => rootlessDeep(x, dir));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rootlessDeep(x, dir)]));
  return v;
}

export function reviewPlugin(p: Plugin, opts: ReviewOptions): PluginReview {
  const findings: ScanFinding[] = [];
  let count = 0;
  let bytes = 0;
  let scanned = 0;
  let deps = 0;
  let skipped = 0;

  const rel = (abs: string) => relative(p.dir, abs).split(sep).join('/');
  const walk = (d: string, inDeps: boolean) => {
    let list;
    try {
      list = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (e.isSymbolicLink() || e.name === '.git') continue;
      const abs = join(d, e.name);
      if (e.isDirectory()) {
        walk(abs, inDeps || e.name === 'node_modules' || e.name === '__pycache__');
        continue;
      }
      let size = 0;
      try {
        size = statSync(abs).size;
      } catch {
        continue;
      }
      count++;
      bytes += size;
      const ext = extname(e.name).toLowerCase();
      const file = rel(abs);
      if (BINARY_EXT.has(ext)) {
        if (!inDeps)
          findings.push({
            code: 'executable',
            severity: 'medium',
            category: 'files',
            params: { file },
            file,
          });
        else deps++;
        continue;
      }
      // Dependencies (node_modules) are counted, not read: a published package's own code.
      if (inDeps) {
        deps++;
        continue;
      }
      if (scanned >= MAX_SCANNED) {
        skipped++;
        continue;
      }
      const kind = SCRIPT_EXT.has(ext)
        ? 'command'
        : PROMPT_EXT.has(ext)
          ? 'prompt'
          : DATA_EXT.has(ext) && !CONFIG_FILES.has(e.name)
            ? 'other'
            : null;
      if (!kind) continue;
      const text = readSmall(abs, size);
      if (text === null) {
        skipped++;
        continue;
      }
      scanned++;
      if (kind === 'command')
        findings.push({
          code: 'script',
          severity: 'info',
          category: 'files',
          params: { file },
          file,
        });
      findings.push(...scanText(text, file, kind));
    }
  };
  walk(p.dir, false);
  if (deps || skipped)
    findings.push({
      code: 'unscanned',
      severity: 'info',
      category: 'files',
      params: { deps: String(deps), skipped: String(skipped) },
    });

  // Hooks: commands that run on their own when the agent does something.
  const commands: PluginReview['commands'] = [];
  for (const h of p.kit.hooks) {
    const command = rootless(h.command, p.dir);
    const source = h.source.replace(/^plugin\s+/, '').replace(new RegExp(`^${p.name}/`), '');
    commands.push({
      kind: 'hook',
      name: `${h.event}${h.matcher ? ` (${h.matcher})` : ''}`,
      command,
    });
    findings.push({
      code: 'hook',
      severity: 'medium',
      category: 'commands',
      params: { event: h.event, matcher: h.matcher || '*', command: command.slice(0, 300) },
      file: source,
    });
    for (const f of scanText(command, source, 'command')) findings.push({ ...f, line: undefined });
  }
  // MCP servers: programs it starts, or servers on the internet it talks to.
  for (const [name, cfg] of Object.entries(p.mcpServers)) {
    if (typeof cfg.command === 'string') {
      const args = Array.isArray(cfg.args) ? cfg.args.map(String) : [];
      commands.push({
        kind: 'mcp',
        name,
        command: rootless([cfg.command, ...args].join(' '), p.dir),
      });
    }
    findings.push(...scanMcpServer(name, rootlessDeep(cfg, p.dir) as Record<string, unknown>));
  }
  // What its subagents and skills may do.
  findings.push(...scanKitPermissions(p.kit, skillTools(p)));
  for (const i of p.inputs)
    if (i.sensitive)
      findings.push({
        code: 'inputSecret',
        severity: 'info',
        category: 'permissions',
        params: { key: i.title || i.key },
      });

  const all = tidyFindings(
    findings.map((f) =>
      f.file && (f.file.includes(':') || f.file.startsWith('/'))
        ? { ...f, file: rel(f.file.split('/').join(sep)) }
        : f,
    ),
  );
  // Where it connects: remote MCP servers and addresses in what runs. A plain link (a home
  // page in the manifest, a URL in the README) is listed as information, not here.
  const hosts = [
    ...new Set(
      all
        .filter((f) => f.category === 'network' && f.params.host && f.severity !== 'info')
        .map((f) => f.params.host!),
    ),
  ].sort();
  const mcp = Object.keys(p.mcpServers).map((server) => ({
    server,
    tokens: opts.mcpTokens ? opts.mcpTokens(server) : null,
  }));
  return {
    name: p.name,
    ...(p.version ? { version: p.version } : {}),
    description: p.description,
    ...(p.author ? { author: p.author } : {}),
    format: p.format,
    risk: riskOf(all),
    findings: all,
    counts: countFindings(all),
    hosts,
    commands,
    files: { count, bytes },
    cost: contextCost(p.kit, opts.kitTools, mcp),
    adds: {
      skills: p.kit.skills.length,
      commands: p.kit.commands.length,
      agents: p.kit.agents.length,
      hooks: p.kit.hooks.length,
      mcp: Object.keys(p.mcpServers).length,
    },
  };
}
