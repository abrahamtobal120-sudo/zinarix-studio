#!/usr/bin/env node
// 4.4b — Brings ACP agents from the official ACP registry
// (github.com/agentclientprotocol/registry) into catalog/plugins.json as store entries
// (kind "acp"). Afterwards sign the catalog: node scripts/sign-catalog.mjs sign
//
//   node --use-system-ca scripts/acp-registry-import.mjs            -> every agent in AGENTS
//   node --use-system-ca scripts/acp-registry-import.mjs gemini goose
//   ... --dry                                                        -> print, do not write
//
// What it checks (the app checks it again): npm packages with an exact version, every
// archive with its SHA-256 (a platform without one is left out), only the 8 platforms the
// registry defines. The serial of the catalog goes up by one when something changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogFile = join(root, 'catalog', 'plugins.json');
const RAW = 'https://raw.githubusercontent.com/agentclientprotocol/registry/main';
const PLATFORMS = new Set([
  'darwin-aarch64',
  'darwin-x86_64',
  'linux-aarch64',
  'linux-aarch64-musl',
  'linux-x86_64',
  'linux-x86_64-musl',
  'windows-aarch64',
  'windows-x86_64',
]);

/**
 * The agents of the store: the registry id, the id in Zinarix's launcher (the known ones of
 * 4.4a keep theirs so the store's install replaces how they start), and the texts in Spanish.
 * `npx` replaces the registry's distribution (Junie: its archives have no SHA-256).
 */
const AGENTS = [
  {
    registry: 'claude-acp',
    id: 'claude-code',
    name: 'Claude Code',
    description:
      'El agente de Anthropic por ACP (adaptador oficial claude-agent-acp). Usa tu sesión de Claude Code o ANTHROPIC_API_KEY.',
    keywords: ['claude', 'anthropic', 'claude code', 'agente'],
  },
  {
    registry: 'codex-acp',
    id: 'codex',
    name: 'Codex',
    description:
      'El agente de OpenAI por ACP (adaptador oficial codex-acp). Usa tu sesión de Codex (codex login) u OPENAI_API_KEY.',
    keywords: ['codex', 'openai', 'gpt', 'agente'],
  },
  {
    registry: 'gemini',
    id: 'gemini',
    name: 'Gemini CLI',
    description:
      'El agente de Google en la terminal, por ACP. Inicia sesión con tu cuenta de Google o una clave de Gemini.',
    keywords: ['gemini', 'google', 'agente'],
  },
  {
    registry: 'junie',
    id: 'junie',
    name: 'Junie',
    description: 'El agente de JetBrains por ACP. Pide iniciar sesión con tu cuenta de JetBrains.',
    keywords: ['junie', 'jetbrains', 'agente'],
    npx: { package: '@jetbrains/junie-cli@1468.30.0', args: ['--acp=true'] },
    homepage: 'https://junie.jetbrains.com/docs/junie-cli-acp.html',
  },
  {
    registry: 'opencode',
    id: 'opencode',
    name: 'OpenCode',
    description:
      'Agente de código abierto que funciona con muchos proveedores de IA (y modelos locales). Se instala su programa, sin Node.js.',
    keywords: ['opencode', 'open source', 'agente', 'local'],
  },
  {
    registry: 'github-copilot-cli',
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    description:
      'El agente de GitHub Copilot en la terminal, por ACP. Usa tu suscripción de Copilot.',
    keywords: ['copilot', 'github', 'agente'],
  },
  {
    registry: 'qwen-code',
    id: 'qwen-code',
    name: 'Qwen Code',
    description: 'El agente de código de Alibaba (modelos Qwen), por ACP.',
    keywords: ['qwen', 'alibaba', 'agente'],
  },
  {
    registry: 'goose',
    id: 'goose',
    name: 'goose',
    description:
      'Agente de código abierto de Block, extensible y con cualquier proveedor de IA. Se instala su programa, sin Node.js.',
    keywords: ['goose', 'block', 'open source', 'agente'],
  },
  {
    registry: 'auggie',
    id: 'auggie',
    name: 'Auggie (Augment Code)',
    description: 'El agente de Augment Code, con su motor de contexto del repositorio, por ACP.',
    keywords: ['augment', 'auggie', 'agente'],
  },
  {
    registry: 'cline',
    id: 'cline',
    name: 'Cline',
    description: 'El agente de código abierto Cline en la terminal, por ACP.',
    keywords: ['cline', 'open source', 'agente'],
  },
  {
    registry: 'kimi-code',
    id: 'kimi-code',
    name: 'Kimi Code',
    description: 'El agente de código de Moonshot AI (modelos Kimi), por ACP.',
    keywords: ['kimi', 'moonshot', 'agente'],
  },
  {
    registry: 'mistral-vibe',
    id: 'mistral-vibe',
    name: 'Mistral Vibe',
    description: 'El agente de código de Mistral AI, por ACP. Se instala su programa, sin Node.js.',
    keywords: ['mistral', 'vibe', 'agente'],
  },
  {
    registry: 'amp-acp',
    id: 'amp',
    name: 'Amp',
    description: 'El agente Amp de Sourcegraph, por ACP. Se instala su programa, sin Node.js.',
    keywords: ['amp', 'sourcegraph', 'agente'],
  },
];

const PINNED = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;

function clean(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

/** A registry agent.json → a store entry (or the reason it cannot be one). */
function toEntry(meta, a) {
  const d = meta.distribution ?? {};
  const distribution = {};
  const npx = a.npx ?? d.npx;
  if (npx) {
    if (!PINNED.test(npx.package))
      throw new Error(`${a.id}: npm sin versión exacta: ${npx.package}`);
    distribution.npx = clean({
      package: npx.package,
      args: npx.args?.length ? npx.args : undefined,
      env: npx.env && Object.keys(npx.env).length ? npx.env : undefined,
    });
  }
  if (!a.npx && d.binary) {
    const bin = {};
    for (const [k, t] of Object.entries(d.binary)) {
      if (!PLATFORMS.has(k)) continue;
      if (!t.sha256) {
        console.warn(`${a.id}: ${k} sin SHA-256, se deja fuera`);
        continue;
      }
      bin[k] = clean({
        archive: t.archive,
        sha256: t.sha256.toLowerCase(),
        // The registry has a Windows path with a backslash (goose); the store uses "/".
        cmd: t.cmd.replace(/\\/g, '/'),
        args: t.args?.length ? t.args : undefined,
        env: t.env && Object.keys(t.env).length ? t.env : undefined,
      });
    }
    if (Object.keys(bin).length) distribution.binary = bin;
  }
  if (!distribution.npx && !distribution.binary)
    throw new Error(`${a.id}: sin npx ni binarios con SHA-256`);
  const version = a.npx ? a.npx.package.split('@').pop() : meta.version;
  return clean({
    id: a.id,
    name: a.name ?? meta.name,
    description: a.description ?? meta.description,
    author: (meta.authors?.[0] ?? 'ACP').replace(/\s*<[^>]*>/, '').slice(0, 80),
    version,
    kind: 'acp',
    categories: ['Agentes'],
    keywords: [...new Set(['acp', ...(a.keywords ?? [])])],
    homepage: a.homepage ?? meta.website ?? meta.repository,
    license: meta.license?.slice(0, 60),
    requires: distribution.npx && !distribution.binary ? ['Node.js'] : undefined,
    inputs: [],
    source: { type: 'acp', distribution },
  });
}

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const only = args.filter((x) => !x.startsWith('--'));
const pick = only.length
  ? AGENTS.filter((a) => only.includes(a.id) || only.includes(a.registry))
  : AGENTS;
if (only.length && pick.length !== only.length) {
  console.error(
    `no conozco: ${only.filter((x) => !AGENTS.some((a) => a.id === x || a.registry === x)).join(', ')}`,
  );
  process.exit(2);
}

const entries = [];
let failed = 0;
for (const a of pick) {
  try {
    const res = await fetch(`${RAW}/${a.registry}/agent.json`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const e = toEntry(await res.json(), a);
    entries.push(e);
    const s = e.source.distribution;
    console.log(
      `${e.id} ${e.version}: ${[s.npx ? `npm ${s.npx.package}` : '', s.binary ? `${Object.keys(s.binary).length} binarios` : ''].filter(Boolean).join(' · ')}`,
    );
  } catch (err) {
    failed++;
    console.error(`${a.id}: ${err.cause?.code ?? err.message}`);
  }
}
if (failed) {
  console.error(`${failed} sin importar; no se escribió nada.`);
  process.exit(1);
}
if (dry) {
  console.log(JSON.stringify(entries, null, 2));
  process.exit(0);
}

const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
const before = JSON.stringify(catalog.plugins);
for (const e of entries) {
  const i = catalog.plugins.findIndex((p) => p.id === e.id);
  if (i >= 0 && catalog.plugins[i].kind !== 'acp') {
    console.error(`${e.id}: ya hay un plugin con ese id que no es un agente`);
    process.exit(1);
  }
  if (i >= 0) catalog.plugins[i] = e;
  else catalog.plugins.push(e);
}
if (JSON.stringify(catalog.plugins) === before) {
  console.log('Sin cambios.');
  process.exit(0);
}
catalog.serial += 1;
catalog.updated = new Date().toISOString().slice(0, 10);
writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(
  `catalog/plugins.json: serial ${catalog.serial}. Fírmalo: node scripts/sign-catalog.mjs sign`,
);
