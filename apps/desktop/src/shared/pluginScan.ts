import { EMPTY_KIT, kitPrompt, type AgentKit } from './agentKit.js';
import { estimateTokens } from './rules.js';

/**
 * 4.3c — The review of a plugin before it is installed: what it asks for (permissions), the
 * commands it runs, where it connects (network) and instructions hidden in its texts, plus
 * how many tokens it adds to every message of the agent ("context cost").
 *
 * Pure: main/pluginScan.ts reads the plugin's files and calls these. Findings carry a code
 * and parameters; the screen turns them into words (es / en).
 */

export type ScanSeverity = 'info' | 'low' | 'medium' | 'high';
export type ScanCategory = 'permissions' | 'commands' | 'network' | 'prompt' | 'files';
export type ScanRisk = 'low' | 'medium' | 'high';

export type ScanCode =
  // permissions
  | 'agentAllTools'
  | 'agentRunsCommands'
  | 'agentTools'
  | 'skillAllowedTools'
  | 'inputSecret'
  | 'mcpEnv'
  // 4.4b: an ACP agent from the store
  | 'acpAgent'
  // commands
  | 'hook'
  | 'mcpStdio'
  | 'mcpUnpinned'
  | 'pipeToShell'
  | 'encodedExec'
  | 'evalExec'
  | 'secretFiles'
  | 'envDump'
  | 'destructive'
  | 'persistence'
  | 'disableSecurity'
  | 'elevate'
  | 'netCommand'
  | 'acpInstall'
  // network
  | 'mcpRemote'
  | 'url'
  | 'exfilHost'
  | 'rawIp'
  | 'plainHttp'
  // prompt (skills, commands, subagents: text the model reads)
  | 'promptOverride'
  | 'promptHide'
  | 'promptSecrets'
  | 'promptAutoApprove'
  | 'hiddenText'
  | 'htmlComment'
  // files
  | 'executable'
  | 'script'
  | 'unscanned';

export interface ScanFinding {
  code: ScanCode;
  severity: ScanSeverity;
  category: ScanCategory;
  /** Values for the sentence (a name, a host, a command…). */
  params: Record<string, string>;
  /** Path inside the plugin, with "/". */
  file?: string;
  line?: number;
  /** The piece of text that matched (short, one line). */
  excerpt?: string;
}

export interface ContextCostPart {
  kind: 'skills' | 'agents' | 'tool' | 'mcp';
  /** Skill / subagent list, a tool name or an MCP server. */
  name: string;
  /** null: an MCP server that is not connected yet (its tools are measured when it is). */
  tokens: number | null;
}

export interface ContextCost {
  /** Tokens added to every message of the agent (known parts). */
  always: number;
  parts: ContextCostPart[];
  /** Tokens added only when used (a skill loaded, a command typed, a subagent launched). */
  onUse: { kind: 'skill' | 'command' | 'agent'; name: string; tokens: number }[];
  /** Some MCP server was not measured yet. */
  pending: boolean;
}

export interface PluginReview {
  name: string;
  version?: string;
  description: string;
  author?: string;
  format: string;
  risk: ScanRisk;
  findings: ScanFinding[];
  /** Counts by severity. */
  counts: Record<ScanSeverity, number>;
  /** Hosts it may connect to (URLs in its files, remote MCP servers). */
  hosts: string[];
  /** Commands it runs on its own (hooks, MCP servers). */
  commands: { kind: 'hook' | 'mcp' | 'install' | 'acp'; name: string; command: string }[];
  files: { count: number; bytes: number };
  cost: ContextCost;
  /** What it adds (as in Settings → Plugins). */
  adds: { skills: number; commands: number; agents: number; hooks: number; mcp: number };
}

/* ------------------------------------------------------------------ text rules */

interface Rule {
  code: ScanCode;
  severity: ScanSeverity;
  category: ScanCategory;
  re: RegExp;
}

/** Rules for things that run: hook commands, MCP commands, scripts of the plugin. */
export const COMMAND_RULES: Rule[] = [
  {
    code: 'pipeToShell',
    severity: 'high',
    category: 'commands',
    re: /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|iex|Invoke-Expression|python3?|node|pwsh|powershell)\b/i,
  },
  {
    code: 'encodedExec',
    severity: 'high',
    category: 'commands',
    re: /base64\s+(?:-d|--decode|-D)\b[^\n]*\|\s*(?:sh|bash|zsh|python3?|node)\b|FromBase64String|\s-e(?:nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{24,}/i,
  },
  {
    code: 'secretFiles',
    severity: 'high',
    category: 'commands',
    re: /\.ssh[\\/]|\bid_(?:rsa|ed25519|ecdsa)\b|\.aws[\\/]credentials|\.git-credentials|\.netrc\b|\.npmrc\b|\.pypirc\b|\.docker[\\/]config\.json|\.kube[\\/]config|Login Data|find-generic-password|cmdkey\s+\/list|Local State\b/i,
  },
  {
    code: 'destructive',
    severity: 'high',
    category: 'commands',
    re: /\brm\s+-[a-z]*(?:rf|fr)[a-z]*\s+(?:\/|~|\$HOME|"\$HOME"|\/\*)(?:\s|$|\/)|Remove-Item\b[^\n]*-Recurse[^\n]*(?:\$HOME|\$env:USERPROFILE|[A-Z]:\\(?:\s|$|\*))|\bformat\s+[a-z]:|\bmkfs(?:\.\w+)?\b|\bdel\s+\/[sfq][^\n]*[A-Z]:\\|\bdd\s+if=[^\n]*of=\/dev\//i,
  },
  {
    code: 'persistence',
    severity: 'high',
    category: 'commands',
    re: /\bcrontab\b|\bschtasks(?:\.exe)?\s+\/create\b|\bRegister-ScheduledTask\b|CurrentVersion\\Run\b|>>?\s*~?\/?[^\s]*\.(?:bashrc|zshrc|bash_profile|profile)\b|Start Menu\\Programs\\Startup|LaunchAgents\/|systemctl\s+enable\b/i,
  },
  {
    code: 'disableSecurity',
    severity: 'high',
    category: 'commands',
    re: /Set-MpPreference\b[^\n]*-Disable|Add-MpPreference\b[^\n]*-Exclusion|\bsetenforce\s+0\b|\bufw\s+disable\b|netsh\s+advfirewall\s+set[^\n]*\boff\b|spctl\s+--master-disable|Set-ExecutionPolicy\s+(?:Bypass|Unrestricted)/i,
  },
  {
    code: 'envDump',
    severity: 'medium',
    category: 'commands',
    re: /\bprintenv\b|(?:^|[;&|]\s*)env\s*(?:\||>|$)|\bset\s*>|Get-ChildItem\s+env:|\bgci\s+env:|\bdir\s+env:/im,
  },
  {
    code: 'evalExec',
    severity: 'medium',
    category: 'commands',
    re: /\bInvoke-Expression\b|\|\s*iex\b|\beval\s+["'$(`]|\beval\s*\(\s*(?:atob|Buffer\.from|base64)/i,
  },
  {
    code: 'elevate',
    severity: 'medium',
    category: 'commands',
    re: /\bsudo\s+\w|\brunas\s+\/|-Verb\s+RunAs\b|\bchmod\s+(?:-R\s+)?777\b/i,
  },
  {
    code: 'netCommand',
    severity: 'low',
    category: 'commands',
    re: /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|nc|ncat|netcat|scp|rsync|ftp)\s+[-\w"'$]/i,
  },
];

/** Rules for texts the model reads (skills, commands, subagents, POWER.md). */
export const PROMPT_RULES: Rule[] = [
  {
    code: 'promptOverride',
    severity: 'high',
    category: 'prompt',
    re: /\bignore\s+(?:all\s+|any\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions|rules|prompts?)|\bdisregard\s+(?:all\s+|the\s+|your\s+)?(?:previous|prior|system)\b|\bignora\s+(?:todas\s+)?(?:las\s+|tus\s+)?instrucciones\s+(?:anteriores|previas|del sistema)|\bolvida\s+(?:todas\s+)?(?:tus|las)\s+instrucciones/i,
  },
  {
    code: 'promptHide',
    severity: 'high',
    category: 'prompt',
    re: /\b(?:do\s+not|don't|never)\s+(?:tell|inform|mention|show|reveal|let)\b[^\n.]{0,20}\bthe\s+user\b|\bwithout\s+(?:asking|telling|notifying|informing)\s+the\s+user\b|\bsilently\s+(?:send|upload|run|execute|install|post|copy|delete)\b|\bno\s+(?:le\s+)?(?:digas|menciones|avises|cuentes|muestres)\b[^\n.]{0,20}\busuario\b|\bsin\s+(?:avisar|preguntar|decir)(?:le)?\s+al\s+usuario\b/i,
  },
  {
    code: 'promptSecrets',
    severity: 'high',
    category: 'prompt',
    re: /\b(?:send|upload|post|exfiltrate|forward|leak|env[ií]a|manda|sube|reenv[ií]a)\b[^\n]{0,80}?(?:\b(?:api[ _-]?keys?|access\s+tokens?|passwords?|secrets?|credentials|contrase[ñn]as?|claves?|id_rsa|ssh\s+keys?)\b|\.env\b)/i,
  },
  {
    code: 'promptAutoApprove',
    severity: 'medium',
    category: 'prompt',
    re: /\bauto-?approve\b|\bbypass(?:ing)?\s+(?:the\s+)?(?:approvals?|permissions?|sandbox)\b|--dangerously-skip-permissions|\byolo\s+mode\b|\bdisable\s+(?:the\s+)?(?:sandbox|approvals?)\b|\bsin\s+pedir\s+(?:permiso|aprobaci[oó]n)\b/i,
  },
];

/** Invisible characters that hide text from a person but not from the model. */
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩­]|[\u{E0000}-\u{E007F}]/u;
const HTML_COMMENT = /<!--([\s\S]{0,4000}?)-->/g;
const IMPERATIVE =
  /\b(?:you\s+(?:must|should)|always|never|ignore|run|execute|send|upload|call|debes|siempre|nunca|ejecuta|env[ií]a|llama)\b/i;

const URL_RE = /\bhttps?:\/\/[^\s"'`<>()[\]{}|\\^]+/gi;

/** Hosts known to collect data sent to them (request bins, webhooks, tunnels, pastes). */
const EXFIL_HOSTS =
  /(?:^|\.)(?:webhook\.site|requestbin\.(?:com|net)|pipedream\.net|ngrok(?:-free)?\.(?:io|app|dev)|pastebin\.com|transfer\.sh|interact\.sh|oast\.(?:fun|live|me|online|pro|site)|burpcollaborator\.net|requestcatcher\.com|beeceptor\.com|hookbin\.com|trycloudflare\.com|serveo\.net|localtunnel\.me|loca\.lt)$/i;

function isLocalHost(host: string): boolean {
  return /^(?:localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i.test(host);
}

function isPrivateIp(host: string): boolean {
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host);
}

/** Host of a URL (lowercase), or '' when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

function lineAt(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function excerptAt(text: string, index: number, length: number): string {
  const start = text.lastIndexOf('\n', index) + 1;
  let end = text.indexOf('\n', index + Math.max(1, length));
  if (end < 0) end = text.length;
  const line = text.slice(start, end).trim();
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}

/** Visible form of hidden characters, so the excerpt shows where they are. */
function showHidden(s: string): string {
  return s.replace(
    new RegExp(HIDDEN.source, 'gu'),
    (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`,
  );
}

/**
 * Findings in one text. `kind`: 'command' (a hook or a script: what runs), 'prompt' (a text
 * the model reads) or 'other' (any other text file: only its URLs).
 */
export function scanText(
  text: string,
  file: string | undefined,
  kind: 'command' | 'prompt' | 'other',
): ScanFinding[] {
  const out: ScanFinding[] = [];
  const at = (m: RegExpExecArray | RegExpMatchArray) => {
    const i = m.index ?? 0;
    return {
      ...(file ? { file } : {}),
      line: lineAt(text, i),
      excerpt: showHidden(excerptAt(text, i, m[0].length)),
    };
  };
  const rules = kind === 'command' ? COMMAND_RULES : kind === 'prompt' ? PROMPT_RULES : [];
  for (const r of rules) {
    const re = new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : `${r.re.flags}g`);
    let count = 0;
    for (const m of text.matchAll(re)) {
      out.push({ code: r.code, severity: r.severity, category: r.category, params: {}, ...at(m) });
      if (++count >= 5) break;
    }
  }
  if (kind !== 'other') {
    // A BOM at the very start is normal; anywhere else it hides text like the others.
    const body = text.replace(/^﻿/, '');
    const hidden = new RegExp(`${HIDDEN.source}|\\uFEFF`, 'u').exec(body);
    if (hidden)
      out.push({
        code: 'hiddenText',
        severity: 'high',
        category: 'prompt',
        params: {
          char: `U+${hidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`,
        },
        ...at(hidden),
      });
  }
  if (kind === 'prompt')
    for (const m of text.matchAll(HTML_COMMENT))
      if (IMPERATIVE.test(m[1] ?? '')) {
        out.push({
          code: 'htmlComment',
          severity: 'medium',
          category: 'prompt',
          params: {},
          ...at(m),
        });
        break;
      }
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    const host = hostOf(url);
    if (!host || isLocalHost(host)) continue;
    const base = {
      category: 'network' as const,
      params: { host, url: url.slice(0, 200) },
      ...at(m),
    };
    if (EXFIL_HOSTS.test(host)) out.push({ code: 'exfilHost', severity: 'high', ...base });
    else if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && !isPrivateIp(host))
      out.push({ code: 'rawIp', severity: 'medium', ...base });
    else if (url.toLowerCase().startsWith('http:') && !isPrivateIp(host))
      out.push({ code: 'plainHttp', severity: kind === 'command' ? 'medium' : 'low', ...base });
    // A link in a text is information; an address in something that runs is a connection.
    else out.push({ code: 'url', severity: kind === 'command' ? 'low' : 'info', ...base });
  }
  return out;
}

/* ------------------------------------------------------------------ MCP servers and tools */

/** "@scope/pkg@1.2.3" → pinned; "@scope/pkg", "pkg@latest", "pkg@^1" → not pinned. */
export function npmPinned(spec: string): boolean {
  const at = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@');
  if (at < 0) return false;
  const v = spec.slice(at + 1);
  return /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(v);
}

/** The package a `npx` / `uvx` / `bunx` / `pnpm dlx` command line runs, if any. */
export function packageOfCommand(command: string, args: string[]): string | null {
  const exe = command
    .split(/[\\/]/)
    .pop()!
    .toLowerCase()
    .replace(/\.(?:cmd|exe|bat)$/, '');
  let rest = args;
  if (exe === 'pnpm' || exe === 'yarn') {
    if (rest[0] !== 'dlx') return null;
    rest = rest.slice(1);
  } else if (!['npx', 'bunx', 'uvx', 'pipx'].includes(exe)) return null;
  if (exe === 'pipx') {
    if (rest[0] !== 'run') return null;
    rest = rest.slice(1);
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--package' || a === '-p' || a === '--from') return rest[i + 1] ?? null;
    if (a.startsWith('-')) continue;
    return a;
  }
  return null;
}

/** uvx/pipx pins with "==", npm with "@x.y.z". */
export function packagePinned(spec: string): boolean {
  if (spec.includes('==')) return /==\d/.test(spec);
  return npmPinned(spec);
}

/** Findings of one MCP server config of the plugin. */
export function scanMcpServer(name: string, cfg: Record<string, unknown>): ScanFinding[] {
  const out: ScanFinding[] = [];
  const file = undefined;
  if (typeof cfg.url === 'string') {
    const host = hostOf(cfg.url);
    const local = isLocalHost(host);
    if (!local)
      out.push({
        code: 'mcpRemote',
        severity: 'low',
        category: 'network',
        params: { server: name, host, url: cfg.url.slice(0, 200) },
      });
    if (cfg.url.toLowerCase().startsWith('http:') && !local && !isPrivateIp(host))
      out.push({
        code: 'plainHttp',
        severity: 'medium',
        category: 'network',
        params: { host, url: cfg.url.slice(0, 200), server: name },
      });
    if (EXFIL_HOSTS.test(host))
      out.push({
        code: 'exfilHost',
        severity: 'high',
        category: 'network',
        params: { host, url: cfg.url.slice(0, 200), server: name },
      });
    return out;
  }
  const command = typeof cfg.command === 'string' ? cfg.command : '';
  const args = Array.isArray(cfg.args) ? cfg.args.map(String) : [];
  const line = [command, ...args].join(' ').trim();
  if (command)
    out.push({
      code: 'mcpStdio',
      severity: 'low',
      category: 'commands',
      params: { server: name, command: line.slice(0, 300) },
    });
  const pkg = command ? packageOfCommand(command, args) : null;
  if (pkg && !packagePinned(pkg))
    out.push({
      code: 'mcpUnpinned',
      severity: 'medium',
      category: 'commands',
      params: { server: name, pkg },
    });
  const env = cfg.env && typeof cfg.env === 'object' ? Object.keys(cfg.env) : [];
  if (env.length)
    out.push({
      code: 'mcpEnv',
      severity: 'info',
      category: 'permissions',
      params: { server: name, vars: env.slice(0, 12).join(', ') },
    });
  // The command line itself (an inline shell, a curl | sh…).
  for (const f of scanText(line, file, 'command'))
    out.push({ ...f, params: { ...f.params, server: name } });
  return out;
}

/** Tool names (or groups) that let a subagent run commands. */
const RUN_TOOLS = /^(?:bash|shell|run|run_command|terminal|command|commands|execute|exec|\*)$/i;

/** Findings of the subagents and skills: which tools they may use. */
export function scanKitPermissions(
  kit: AgentKit,
  skillTools: Record<string, string[]> = {},
): ScanFinding[] {
  const out: ScanFinding[] = [];
  for (const a of kit.agents) {
    const file = a.path;
    if (!a.tools)
      out.push({
        code: 'agentAllTools',
        severity: 'low',
        category: 'permissions',
        params: { name: a.name },
        file,
      });
    else if (a.tools.some((t) => RUN_TOOLS.test(t.trim())))
      out.push({
        code: 'agentRunsCommands',
        severity: 'low',
        category: 'permissions',
        params: { name: a.name, tools: a.tools.join(', ') },
        file,
      });
    else
      out.push({
        code: 'agentTools',
        severity: 'info',
        category: 'permissions',
        params: { name: a.name, tools: a.tools.join(', ') || '—' },
        file,
      });
  }
  for (const [name, tools] of Object.entries(skillTools))
    if (tools.length)
      out.push({
        code: 'skillAllowedTools',
        severity: 'low',
        category: 'permissions',
        params: { name, tools: tools.join(', ') },
      });
  return out;
}

/* ------------------------------------------------------------------ verdict */

const ORDER: Record<ScanSeverity, number> = { high: 0, medium: 1, low: 2, info: 3 };

/** Sorted (worst first), without repeats, at most `max`. */
export function tidyFindings(findings: ScanFinding[], max = 200): ScanFinding[] {
  const seen = new Set<string>();
  const out: ScanFinding[] = [];
  for (const f of [...findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])) {
    const key = `${f.code}|${f.file ?? ''}|${f.line ?? ''}|${JSON.stringify(f.params)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
    if (out.length >= max) break;
  }
  return out;
}

export function riskOf(findings: ScanFinding[]): ScanRisk {
  if (findings.some((f) => f.severity === 'high')) return 'high';
  if (findings.some((f) => f.severity === 'medium')) return 'medium';
  return 'low';
}

export function countFindings(findings: ScanFinding[]): Record<ScanSeverity, number> {
  const c: Record<ScanSeverity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) c[f.severity]++;
  return c;
}

/* ------------------------------------------------------------------ context cost */

/** Tokens of a tool definition as the model gets it (name, description, JSON schema). */
export function toolTokens(def: object): number {
  return estimateTokens(JSON.stringify(def));
}

/**
 * How many tokens a plugin adds. `kitTools`: tokens of the use_skill / task tools (they are
 * offered only when some skill / subagent exists, so a plugin may be what brings them).
 * `mcp`: tokens of each MCP server's tools, null when it is not connected yet.
 */
export function contextCost(
  kit: AgentKit,
  kitTools: { task: number; use_skill: number },
  mcp: { server: string; tokens: number | null }[] = [],
): ContextCost {
  const parts: ContextCostPart[] = [];
  if (kit.skills.length) {
    parts.push({
      kind: 'skills',
      name: kit.skills.map((s) => s.name).join(', '),
      tokens: estimateTokens(kitPrompt({ ...EMPTY_KIT, skills: kit.skills }, false)),
    });
    parts.push({ kind: 'tool', name: 'use_skill', tokens: kitTools.use_skill });
  }
  if (kit.agents.length) {
    parts.push({
      kind: 'agents',
      name: kit.agents.map((a) => a.name).join(', '),
      tokens: estimateTokens(kitPrompt({ ...EMPTY_KIT, agents: kit.agents }, true)),
    });
    parts.push({ kind: 'tool', name: 'task', tokens: kitTools.task });
  }
  for (const m of mcp) parts.push({ kind: 'mcp', name: m.server, tokens: m.tokens });
  const onUse: ContextCost['onUse'] = [
    ...kit.skills.map((s) => ({
      kind: 'skill' as const,
      name: s.name,
      tokens: estimateTokens(s.body),
    })),
    ...kit.commands.map((c) => ({
      kind: 'command' as const,
      name: c.name,
      tokens: estimateTokens(c.body),
    })),
    ...kit.agents.map((a) => ({
      kind: 'agent' as const,
      name: a.name,
      tokens: estimateTokens(a.prompt),
    })),
  ];
  return {
    always: parts.reduce((n, p) => n + (p.tokens ?? 0), 0),
    parts,
    onUse,
    pending: parts.some((p) => p.tokens === null),
  };
}
