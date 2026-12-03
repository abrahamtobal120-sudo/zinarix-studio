import {
  countFindings,
  hostOf,
  riskOf,
  scanText,
  npmPinned,
  type PluginReview,
  type ScanFinding,
} from './pluginScan.js';
import type { AcpBinaryTarget, AcpDistribution, StoreEntry } from './pluginStore.js';

/**
 * 4.4b — ACP agents in the store: the pure part. Which build of an agent fits this PC, the
 * command it runs once installed, and its review before installing (the same PluginReview
 * the plugins of 4.3c get, so the store shows both the same way).
 */

/** The ACP registry's platform name: "windows-x86_64", "darwin-aarch64", "linux-x86_64-musl". */
export function acpPlatformKey(platform: string, arch: string, musl = false): string {
  const os = platform === 'win32' ? 'windows' : platform;
  const cpu = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : arch;
  return `${os}-${cpu}${musl && platform === 'linux' ? '-musl' : ''}`;
}

export type AcpPick =
  | { via: 'binary'; target: AcpBinaryTarget }
  | {
      via: 'npx';
      package: string;
      args: string[];
      env?: Record<string, string>;
    }
  | { via?: undefined; unavailable: string };

/**
 * What to install here: the archive for this platform when there is one (no Node.js needed),
 * else the npm package (needs npm). A musl Linux never takes the glibc build (they do not mix).
 */
export function pickAcpDistribution(
  dist: AcpDistribution,
  platformKey: string,
  hasNpm: boolean,
): AcpPick {
  const bin = dist.binary?.[platformKey];
  if (bin) return { via: 'binary', target: bin };
  if (dist.npx) {
    if (!hasNpm)
      return {
        unavailable: 'Necesita Node.js (npm) instalado: https://nodejs.org',
      };
    return {
      via: 'npx',
      package: dist.npx.package,
      args: dist.npx.args ?? [],
      ...(dist.npx.env ? { env: dist.npx.env } : {}),
    };
  }
  const have = Object.keys(dist.binary ?? {});
  return {
    unavailable: `No hay una versión para esta computadora (${platformKey})${
      have.length ? `; solo para ${have.join(', ')}` : ''
    }.`,
  };
}

/** "@scope/pkg@1.2.3" → "@scope/pkg". */
export function npmName(spec: string): string {
  const at = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@');
  return at > 0 ? spec.slice(0, at) : spec;
}

/** The command line shown on the card ("npm @google/gemini-cli@0.71.1 · gemini --acp"). */
export function describeAcp(pick: AcpPick, agent: string): string {
  if (!pick.via) return pick.unavailable;
  if (pick.via === 'npx') return `npm ${pick.package} · ${[agent, ...pick.args].join(' ')}`;
  const t = pick.target;
  const prog = t.cmd.replace(/^\.\//, '');
  return `${hostOf(t.archive)} · ${[prog, ...(t.args ?? [])].join(' ')}`;
}

/** The launcher id an entry's agent gets. */
export function acpAgentId(e: StoreEntry): string {
  return e.source.type === 'acp' ? (e.source.agent ?? e.id) : e.id;
}

/**
 * The review of an ACP agent before installing it. Nothing is downloaded: the signed entry
 * says what gets installed and what runs. An agent is a separate program with its own model
 * and login: it reads and writes the project only through Zinarix (with approvals), but what
 * it reads goes to its own service.
 */
export function acpReview(e: StoreEntry, pick: AcpPick): PluginReview {
  const findings: ScanFinding[] = [];
  const hosts: string[] = [];
  const commands: PluginReview['commands'] = [];
  findings.push({
    code: 'acpAgent',
    severity: 'low',
    category: 'permissions',
    params: { name: e.name },
  });
  if (pick.via === 'npx') {
    hosts.push('registry.npmjs.org');
    commands.push({
      kind: 'install',
      name: e.name,
      command: `npm install ${pick.package}`,
    });
    commands.push({
      kind: 'acp',
      name: e.name,
      command: ['node', `${npmName(pick.package)}/…`, ...pick.args].join(' '),
    });
    findings.push({
      code: 'acpInstall',
      severity: 'low',
      category: 'commands',
      params: { what: pick.package, how: 'npm' },
    });
    if (!npmPinned(pick.package))
      findings.push({
        code: 'mcpUnpinned',
        severity: 'medium',
        category: 'commands',
        params: { server: e.name, pkg: pick.package },
      });
    const line = [pick.package, ...pick.args].join(' ');
    for (const f of scanText(line, undefined, 'command'))
      findings.push({ ...f, params: { ...f.params, server: e.name } });
    if (pick.env && Object.keys(pick.env).length)
      findings.push({
        code: 'mcpEnv',
        severity: 'info',
        category: 'permissions',
        params: { server: e.name, vars: Object.keys(pick.env).slice(0, 12).join(', ') },
      });
  } else if (pick.via === 'binary') {
    const t = pick.target;
    const host = hostOf(t.archive);
    hosts.push(host);
    const prog = t.cmd.replace(/^\.\//, '');
    commands.push({ kind: 'install', name: e.name, command: t.archive });
    commands.push({ kind: 'acp', name: e.name, command: [prog, ...(t.args ?? [])].join(' ') });
    findings.push({
      code: 'acpInstall',
      severity: 'low',
      category: 'commands',
      params: { what: t.archive.split('/').pop() ?? t.archive, how: host },
    });
    if (t.archive.toLowerCase().startsWith('http:') && !/^(127\.|localhost)/.test(host))
      findings.push({
        code: 'plainHttp',
        severity: 'medium',
        category: 'network',
        params: { host, url: t.archive.slice(0, 200), server: e.name },
      });
    for (const f of scanText([prog, ...(t.args ?? [])].join(' '), undefined, 'command'))
      findings.push({ ...f, params: { ...f.params, server: e.name } });
    if (t.env && Object.keys(t.env).length)
      findings.push({
        code: 'mcpEnv',
        severity: 'info',
        category: 'permissions',
        params: { server: e.name, vars: Object.keys(t.env).slice(0, 12).join(', ') },
      });
  }
  return {
    name: e.id,
    version: e.version,
    description: e.description,
    author: e.author,
    format: 'acp',
    risk: riskOf(findings),
    findings,
    counts: countFindings(findings),
    hosts,
    commands,
    files: { count: 0, bytes: 0 },
    // A separate agent: nothing is added to the messages of Zinarix's own agent.
    cost: { always: 0, parts: [], onUse: [], pending: false },
    adds: { skills: 0, commands: 0, agents: 0, hooks: 0, mcp: 0 },
  };
}
