// 4.3c of docs/README-LO-QUE-FALTA.md: put a plugin into a task's copy so the bench can run
// the agent with it (`run.mjs --plugin <dir>`, `compare-plugin.mjs`).
//
// `omni agent` (the agent the bench runs) reads skills from .zinarix/skills/ and hooks from
// .zinarix/settings.json of the project, so the plugin goes there, before the bench takes its
// "before" snapshot (it is part of the project the agent gets, not a change of the agent):
//   - the plugin's files       → __plugin/<name>/          (its scripts, for the hooks)
//   - each skill               → .zinarix/skills/__<name>-<skill>/  (read_file can open it)
//   - its hooks                → merged into .zinarix/settings.json, with
//                                ${CLAUDE_PLUGIN_ROOT} = the copy in __plugin/<name>/
// Subagents, "/" commands and MCP servers are not used by `omni agent`: they are counted and
// reported as not evaluated. Formats: the same as the app (apps/desktop/src/main/plugins.ts):
// zinarix-plugin.json, .claude-plugin/plugin.json, POWER.md (Kiro) or a plain folder.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return undefined;
  }
};
const list = (v) =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
const dirs = (d) => {
  try {
    return readdirSync(d, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
};
const files = (d, ext) => {
  try {
    return readdirSync(d, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
};
const ROOT_VAR = /\$\{(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}|\$(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\b/g;

/** A path the manifest gives, inside the plugin (never outside it). */
function inside(root, rel) {
  const abs = resolve(root, rel.replace(ROOT_VAR, '.'));
  const r = relative(root, abs);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r)) ? abs : null;
}

/** Simple YAML frontmatter: `key: value` lines. */
function frontmatter(text) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return { data, body: m[2] };
}

/** What a plugin folder has, read the way the app reads it. */
export function readPlugin(dir) {
  const abs = resolve(dir);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`not a folder: ${dir}`);
  let manifest = {};
  let format = 'folder';
  for (const [f, rel] of [
    ['zinarix', 'zinarix-plugin.json'],
    ['zinarix', '.zinarix-plugin/plugin.json'],
    ['claude', '.claude-plugin/plugin.json'],
  ])
    if (existsSync(join(abs, rel))) {
      manifest = readJson(join(abs, rel)) ?? {};
      format = f;
      break;
    }
  const skills = []; // { name, dir (absolute) } or { name, power: text }
  let name = String(manifest.name || basename(abs))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-');
  if (format === 'folder' && existsSync(join(abs, 'POWER.md'))) {
    format = 'kiro';
    const { data, body } = frontmatter(readFileSync(join(abs, 'POWER.md'), 'utf8'));
    name = String(data.name || name)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-');
    skills.push({
      name,
      power: `---\nname: ${name}\ndescription: ${(data.description || data.displayName || '').replace(/\n/g, ' ')}\n---\n${body}`,
      steering: existsSync(join(abs, 'steering')) ? join(abs, 'steering') : null,
    });
  } else
    for (const p of new Set(['skills', ...list(manifest.skills)])) {
      const at = inside(abs, p);
      if (!at) continue;
      const one = ['SKILL.md', 'skill.md'].find((f) => existsSync(join(at, f)));
      const found = one ? [at] : dirs(at).map((d) => join(at, d));
      for (const d of found) {
        const file = ['SKILL.md', 'skill.md'].find((f) => existsSync(join(d, f)));
        if (!file) continue;
        const { data } = frontmatter(readFileSync(join(d, file), 'utf8'));
        skills.push({ name: String(data.name || basename(d)), dir: d });
      }
    }
  // Hooks: inline in the manifest, its paths, or hooks/hooks.json.
  const hookSets = [];
  if (manifest.hooks && typeof manifest.hooks === 'object' && !Array.isArray(manifest.hooks))
    hookSets.push('hooks' in manifest.hooks ? manifest.hooks.hooks : manifest.hooks);
  else
    for (const p of list(manifest.hooks).length ? list(manifest.hooks) : ['hooks/hooks.json']) {
      const at = inside(abs, p);
      const j = at && existsSync(at) ? readJson(at) : undefined;
      if (j && typeof j === 'object') hookSets.push(j.hooks ?? j);
    }
  const hooks = {};
  for (const set of hookSets)
    for (const [event, groups] of Object.entries(set ?? {}))
      if (Array.isArray(groups)) (hooks[event] ??= []).push(...groups);
  const count = (d) =>
    existsSync(d)
      ? files(d, '.md').length + dirs(d).reduce((n, s) => n + files(join(d, s), '.md').length, 0)
      : 0;
  let mcp = 0;
  for (const f of ['.mcp.json', 'mcp.json']) {
    const j = existsSync(join(abs, f)) ? readJson(join(abs, f)) : undefined;
    if (j) mcp += Object.keys(j.mcpServers ?? j).length;
  }
  if (manifest.mcpServers && typeof manifest.mcpServers === 'object')
    mcp += Object.keys(manifest.mcpServers).length;
  return {
    name,
    version: manifest.version,
    format,
    dir: abs,
    skills,
    hooks,
    notEvaluated: {
      agents: files(join(abs, 'agents'), '.md').length,
      commands: count(join(abs, 'commands')),
      mcp,
    },
  };
}

/** Hook command with the plugin folder in place of ${CLAUDE_PLUGIN_ROOT} (quoted). */
function hookCommand(command, root) {
  const fwd = root.replace(/\\/g, '/');
  const out = command.replace(
    /(["']?)(?:\$\{(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\}|\$(?:CLAUDE|ZINARIX)_PLUGIN_ROOT\b)([^\s"']*)\1/g,
    (_m, _q, rest) => `"${fwd}${rest}"`,
  );
  return process.platform === 'win32' && out !== command && out.startsWith('"') ? `& ${out}` : out;
}

/**
 * Puts the plugin into the task's copy `work` (see the top of the file). Returns what was
 * added, for the report.
 */
export function stagePlugin(plugin, work) {
  const home = join(work, '__plugin', plugin.name);
  mkdirSync(home, { recursive: true });
  cpSync(plugin.dir, home, {
    recursive: true,
    filter: (src) => basename(src) !== '.git' && basename(src) !== 'node_modules',
  });
  const skillsDir = join(work, '.zinarix', 'skills');
  for (const s of plugin.skills) {
    const to = join(skillsDir, `__${plugin.name}-${s.name}`.replace(/[^\w.-]+/g, '-'));
    mkdirSync(to, { recursive: true });
    if (s.power) {
      writeFileSync(join(to, 'SKILL.md'), s.power);
      if (s.steering) cpSync(s.steering, join(to, 'steering'), { recursive: true });
    } else cpSync(s.dir, to, { recursive: true });
  }
  const events = Object.keys(plugin.hooks);
  if (events.length) {
    const file = join(work, '.zinarix', 'settings.json');
    const settings = (existsSync(file) ? readJson(file) : undefined) ?? {};
    settings.hooks ??= {};
    for (const ev of events)
      (settings.hooks[ev] ??= []).push(
        ...plugin.hooks[ev].map((g) => ({
          ...g,
          hooks: (g.hooks ?? []).map((h) =>
            typeof h.command === 'string' ? { ...h, command: hookCommand(h.command, home) } : h,
          ),
        })),
      );
    mkdirSync(join(work, '.zinarix'), { recursive: true });
    writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  }
  return {
    skills: plugin.skills.map((s) => s.name),
    hooks: events.reduce((n, ev) => n + plugin.hooks[ev].length, 0),
  };
}
