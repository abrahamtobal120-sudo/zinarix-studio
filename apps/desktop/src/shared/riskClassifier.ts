/**
 * Fase 1.6a: risk classifier for the "auto" mode, with rules (no model).
 *
 * It looks at a tool call and its parameters and says how risky it is:
 *
 * - safe: read-only commands and the usual checks of a project (`npm test`, `git status`,
 *   `tsc --noEmit`, `cargo test`…). In auto mode they run without asking.
 * - review: anything else it does not know to be harmless (a script, an install, moving
 *   files, a path outside the project…). It asks, as before; "Always" still works for the
 *   exact same command.
 * - danger: deleting files, rewriting history (`git push --force`, `reset --hard`), the
 *   network towards the outside (curl, ssh, git pull…), system paths, admin rights.
 *   It asks every time, in every mode but full access, with no "Always" and a warning.
 *
 * Pure (no Electron, no I/O): shared by approvalPolicy.ts and tested case by case in
 * test/riskClassifier.test.ts. Like the blocked-command list it is a heuristic, not a
 * security boundary: a shell has endless spellings. When unsure it says "review", never
 * "safe", so the worst a miss can do is ask once more.
 */

export type RiskLevel = 'safe' | 'review' | 'danger';

/** Why a call is not safe: shown on the approval card. */
export type RiskKind =
  | 'delete' // borra archivos
  | 'force' // reescribe la historia o descarta cambios
  | 'network' // red hacia fuera
  | 'system' // rutas del sistema o secretos del usuario
  | 'admin' // permisos de administrador
  | 'outside' // fuera de la carpeta del proyecto
  | 'opaque' // no se puede leer qué hace (eval, código codificado…)
  | 'writes' // cambia archivos o el estado del proyecto
  | 'unknown'; // un programa que el clasificador no conoce

export interface RiskVerdict {
  level: RiskLevel;
  kinds: RiskKind[];
  /** Short reasons in Spanish, for the card and the tests ("borra archivos: rm -rf build"). */
  reasons: string[];
}

const RANK: Record<RiskLevel, number> = { safe: 0, review: 1, danger: 2 };

const SAFE: RiskVerdict = { level: 'safe', kinds: [], reasons: [] };

function verdict(level: RiskLevel, kind?: RiskKind, reason?: string): RiskVerdict {
  return { level, kinds: kind ? [kind] : [], reasons: reason ? [reason] : [] };
}

/** The worst of several verdicts, with every reason kept (no duplicates). */
export function worst(...vs: RiskVerdict[]): RiskVerdict {
  let level: RiskLevel = 'safe';
  const kinds: RiskKind[] = [];
  const reasons: string[] = [];
  for (const v of vs) {
    if (RANK[v.level] > RANK[level]) level = v.level;
    for (const k of v.kinds) if (!kinds.includes(k)) kinds.push(k);
    for (const r of v.reasons) if (!reasons.includes(r)) reasons.push(r);
  }
  return { level, kinds, reasons };
}

// ---------------- Paths ----------------

export type PathPlace = 'project' | 'outside' | 'system';

/** Folders of the operating system, and the user's secrets (keys, cloud logins, shell rc). */
const SYSTEM_PATH: RegExp[] = [
  /^\/$/,
  /^\/(etc|usr|bin|sbin|boot|sys|proc|var|lib|lib32|lib64|opt|root|srv|System|Library|Applications|private|snap)(\/|$)/i,
  /^\/dev\/(?!null$|stdout$|stderr$|zero$|tty$)/i,
  /^[a-z]:\/?$/i,
  /^[a-z]:\/(windows|program files|program files \(x86\)|programdata|system volume information|\$recycle\.bin|recovery|boot)(\/|$)/i,
  /^(%(systemroot|windir|programfiles|programfiles\(x86\)|programdata|appdata|localappdata)%|\$env:(systemroot|windir|programfiles|programdata|appdata|localappdata))(\/|$)/i,
  /^(hklm|hkcu|hkcr|hku|hkcc|hkey_[a-z_]+)(:|\/|$)/i,
  /^(~|\$home|\$\{home\}|\$env:userprofile|%userprofile%|[a-z]:\/users\/[^/]+|\/home\/[^/]+|\/users\/[^/]+)\/(\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.docker|\.config|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.profile|\.gitconfig|appdata|library)(\/|$)/i,
];

const NULL_DEVICE = /^(\/dev\/(null|stdout|stderr|zero|tty)|nul|\$null|con)$/i;

/** Where a path points: the project (relative and staying inside), outside, or the system. */
export function pathPlace(raw: string): PathPlace {
  const p = unquote(raw).trim().replace(/\\/g, '/');
  if (!p || NULL_DEVICE.test(p)) return 'project';
  if (SYSTEM_PATH.some((re) => re.test(p))) return 'system';
  // Absolute, home, UNC or a drive: outside the project (the classifier does not know its root).
  if (/^(\/|~|\$home\b|\$\{home\}|\$env:|%[a-z]+%|[a-z]:\/|\/\/)/i.test(p)) return 'outside';
  // Relative: outside only when ".." climbs above where it started.
  let depth = 0;
  for (const seg of p.split('/')) {
    if (seg === '..') depth--;
    else if (seg && seg !== '.') depth++;
    if (depth < 0) return 'outside';
  }
  return 'project';
}

/** The verdict for writing (or reading, in a command) one path. */
function pathVerdict(path: string, what: string): RiskVerdict {
  const place = pathPlace(path);
  if (place === 'system') return verdict('danger', 'system', `ruta del sistema: ${what}`);
  if (place === 'outside') return verdict('review', 'outside', `fuera del proyecto: ${what}`);
  return SAFE;
}

// ---------------- Command words ----------------

function unquote(w: string): string {
  return w.replace(/^(['"])(.*)\1$/s, '$2');
}

/** Splits a simple command into words, keeping quoted text together (quotes removed). */
export function words(segment: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+)/g;
  let last = -1;
  for (let m = re.exec(segment); m; m = re.exec(segment)) {
    const piece = m[1] ?? m[2] ?? m[3] ?? '';
    // Pieces glued together (--out="a b") form one word.
    if (last === m.index && out.length) out[out.length - 1] += piece;
    else out.push(piece);
    last = m.index + m[0].length;
  }
  return out;
}

/**
 * Splits a command line into simple commands: ;, &&, ||, |, & and newlines, outside quotes.
 * Command substitutions ($(…), `…`, <(…)) are returned as their own commands too.
 */
export function segments(command: string): { parts: string[]; substitutions: boolean } {
  const parts: string[] = [];
  let substitutions = false;
  let cur = '';
  let quote: string | null = null;
  const push = () => {
    if (cur.trim()) parts.push(cur.trim());
    cur = '';
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = null;
      // $(…) and `…` still run inside double quotes.
      if (quote === '"' && (c === '`' || (c === '$' && command[i + 1] === '('))) {
        substitutions = true;
      }
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '`' || ((c === '$' || c === '<') && command[i + 1] === '(')) {
      substitutions = true;
      push();
      if (c !== '`') i++;
      continue;
    }
    // A subshell or a group: ( cd x && ls ), { ls; }
    if ((c === '(' || c === '{') && !cur.trim()) continue;
    if ((c === ')' || c === '}') && !cur.includes(c === ')' ? '(' : '{')) {
      push();
      continue;
    }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      // 2>&1, >&2: a redirection, not a separator.
      if (c === '&' && (command[i - 1] === '>' || command[i + 1] === '>')) {
        cur += c;
        continue;
      }
      push();
      if ((c === '&' || c === '|') && command[i + 1] === c) i++;
      continue;
    }
    cur += c;
  }
  push();
  if (substitutions) {
    // The text of substitutions inside double quotes, as extra commands.
    for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) {
      const inner = (m[1] ?? m[2] ?? '').trim();
      if (inner && !parts.includes(inner)) parts.push(inner);
    }
  }
  return { parts, substitutions };
}

/** Program name without folder or Windows extension, lower case. */
function progName(w: string): string {
  return w
    .replace(/^.*[\\/]/, '')
    .replace(/\.(exe|cmd|bat|com|ps1)$/i, '')
    .toLowerCase();
}

const ADMIN = new Set(['sudo', 'doas', 'su', 'runas', 'pkexec', 'gsudo']);
/** Words that only change how the next word runs. */
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nice', 'nohup', 'time', 'env', 'call']);

// ---------------- Program rules ----------------

/** Read-only programs: they show something and change nothing. */
const READ_ONLY = new Set([
  'ls',
  'dir',
  'cat',
  'type',
  'head',
  'tail',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'ack',
  'tree',
  'pwd',
  'echo',
  'printf',
  'which',
  'where',
  'whereis',
  'whoami',
  'date',
  'file',
  'stat',
  'du',
  'df',
  'diff',
  'cmp',
  'comm',
  'sort',
  'uniq',
  'cut',
  'tr',
  'nl',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'true',
  'false',
  'test',
  '[',
  'jq',
  'yq',
  'column',
  'md5sum',
  'sha1sum',
  'sha256sum',
  'shasum',
  'cd',
  'pushd',
  'popd',
  'uname',
  'hostname',
  'ps',
  'findstr',
  'get-childitem',
  'gci',
  'get-content',
  'gc',
  'select-string',
  'sls',
  'get-location',
  'gl',
  'get-item',
  'gi',
  'test-path',
  'measure-object',
  'select-object',
  'where-object',
  'sort-object',
  'format-table',
  'format-list',
  'out-string',
  'write-output',
  'write-host',
  'get-command',
  'get-filehash',
  'resolve-path',
  'set-location',
  'sl',
]);

/** Programs that delete files. */
const DELETERS = new Set([
  'rm',
  'rmdir',
  'del',
  'erase',
  'rd',
  'remove-item',
  'ri',
  'unlink',
  'shred',
  'trash',
  'srm',
  'clear-content',
]);

/** Programs that talk to other machines (the network towards the outside). */
const NETWORK = new Set([
  'curl',
  'wget',
  'invoke-webrequest',
  'iwr',
  'invoke-restmethod',
  'irm',
  'start-bitstransfer',
  'bitsadmin',
  'ssh',
  'scp',
  'sftp',
  'ftp',
  'tftp',
  'telnet',
  'nc',
  'ncat',
  'netcat',
  'socat',
  'rsync',
  'aws',
  'gcloud',
  'gsutil',
  'az',
  'gh',
  'vercel',
  'netlify',
  'firebase',
  'heroku',
  'flyctl',
  'fly',
  'railway',
  'wrangler',
  'supabase',
  'kubectl',
  'helm',
  'terraform',
  'twine',
  'send-mailmessage',
]);

/** Programs that change the operating system (services, registry, disks, tasks, power). */
const SYSTEM_TOOLS = new Set([
  'reg',
  'regedit',
  'sc',
  'schtasks',
  'crontab',
  'systemctl',
  'launchctl',
  'service',
  'netsh',
  'setx',
  'diskpart',
  'format',
  'bcdedit',
  'mount',
  'umount',
  'fdisk',
  'parted',
  'mkfs',
  'chkdsk',
  'shutdown',
  'reboot',
  'stop-computer',
  'restart-computer',
  'set-itemproperty',
  'new-itemproperty',
  'remove-itemproperty',
  'set-executionpolicy',
  'useradd',
  'userdel',
  'usermod',
  'passwd',
  'net',
  'icacls',
  'takeown',
  'iptables',
  'ufw',
  'apt',
  'apt-get',
  'dnf',
  'yum',
  'pacman',
  'brew',
  'choco',
  'winget',
  'scoop',
]);

/** Programs that run code given as text, so the classifier cannot see what it does. */
const OPAQUE = new Set(['eval', 'iex', 'invoke-expression', 'source', '.']);

/** Shells whose -c / -Command text is classified as a command of its own. */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'fish', 'cmd', 'powershell', 'pwsh']);

/** Package scripts that check or build the project (`npm test`, `pnpm lint`…). */
const SAFE_SCRIPT =
  /^(test|t|tests|lint|typecheck|type-check|types|check|build|compile|format:check|fmt:check|prettier:check|coverage|vitest|tsc)(:[\w:-]+)?$/i;

/** Package-manager commands that only read. */
const PM_READ = new Set([
  'ls',
  'list',
  'll',
  'la',
  'why',
  'explain',
  'root',
  'bin',
  'prefix',
  'help',
  'version',
  '-v',
  '--version',
]);

/** Package-manager commands that download from the internet (and run install scripts). */
const PM_INSTALL = new Set([
  'install',
  'i',
  'add',
  'ci',
  'update',
  'up',
  'upgrade',
  'remove',
  'rm',
  'uninstall',
  'un',
  'dlx',
  'create',
  'init',
  'audit',
  'outdated',
  'view',
  'info',
  'fetch',
  'dedupe',
  'prune',
  'link',
  'rebuild',
]);

/** Package-manager commands that publish to the internet. */
const PM_PUBLISH = new Set(['publish', 'unpublish', 'deprecate', 'login', 'adduser', 'logout']);

/** Developer tools that check or format code inside the project. */
const CHECKERS = new Set([
  'tsc',
  'eslint',
  'prettier',
  'vitest',
  'jest',
  'mocha',
  'ava',
  'biome',
  'stylelint',
  'oxlint',
  'pytest',
  'mypy',
  'pyright',
  'ruff',
  'black',
  'isort',
  'flake8',
  'pylint',
  'rubocop',
  'rspec',
  'phpunit',
  'phpstan',
  'golangci-lint',
  'gofmt',
  'shellcheck',
  'hadolint',
  'markdownlint',
  'clang-format',
  'clang-tidy',
  'swiftlint',
  'ktlint',
  'tsx',
]);

/** Subcommands of build tools (cargo, go, dotnet, mvn, gradle, make, deno…) that check or build. */
const BUILD_SAFE =
  /^(test|build|check|clippy|fmt|vet|lint|doc|bench|compile|verify|tree|metadata|list|format|assemble|tidy-check|info|--info|env|version|--version)$/i;
const BUILD_TOOLS = new Set([
  'cargo',
  'go',
  'dotnet',
  'mvn',
  'mvnw',
  'gradle',
  'gradlew',
  'make',
  'deno',
  'swift',
  'flutter',
  'dart',
  'mix',
  'zig',
]);

/** git subcommands that only read. */
const GIT_READ = new Set([
  'status',
  'log',
  'diff',
  'show',
  'rev-parse',
  'ls-files',
  'ls-tree',
  'blame',
  'describe',
  'shortlog',
  'grep',
  'cat-file',
  'merge-base',
  'name-rev',
  'whatchanged',
  'count-objects',
  'check-ignore',
  'help',
  'version',
  '--version',
  'rev-list',
  'for-each-ref',
  'show-ref',
  'var',
]);
/** git subcommands that reach another machine. */
const GIT_NETWORK = new Set([
  'push',
  'pull',
  'fetch',
  'clone',
  'ls-remote',
  'send-email',
  'request-pull',
]);
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

const has = (ws: string[], ...flags: string[]) => ws.some((w) => flags.includes(w));
/** A short flag group that contains a letter (-rf has r and f). */
const shortHas = (ws: string[], letter: string) =>
  ws.some((w) => /^-[a-zA-Z]+$/.test(w) && w.includes(letter));
/** A loose version or help request (`node --version`, `python -V`). */
const VERSION = new Set(['--version', '-v', '-V', 'version', '--help', '-h', 'help', '/?']);

function show(ws: string[]): string {
  const s = ws.join(' ');
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

function classifyGit(args: string[], line: string): RiskVerdict {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += GIT_VALUE_OPTS.has(args[i]!) ? 2 : 1;
  const sub = args[i] ?? '';
  const rest = args.slice(i + 1);
  if (!sub) return SAFE;
  if (sub === 'push') {
    const force =
      has(rest, '--force', '--force-with-lease', '--mirror', '--delete', '--prune') ||
      shortHas(rest, 'f') ||
      shortHas(rest, 'd') ||
      rest.some((w) => /^\+/.test(w) || /^--force-with-lease=/.test(w) || /^:/.test(w));
    return worst(
      verdict('danger', 'network', `sube a otra máquina: ${line}`),
      force ? verdict('danger', 'force', `reescribe o borra la rama remota: ${line}`) : SAFE,
    );
  }
  if (GIT_NETWORK.has(sub)) return verdict('danger', 'network', `usa la red: ${line}`);
  if (sub === 'remote') {
    const op = rest.find((w) => !w.startsWith('-'));
    if (!op || op === 'get-url') return SAFE;
    if (op === 'show' || op === 'update' || op === 'prune')
      return verdict('danger', 'network', `usa la red: ${line}`);
    return verdict('review', 'writes', `cambia los remotos: ${line}`);
  }
  if (GIT_READ.has(sub)) return SAFE;
  if (sub === 'branch') {
    if (has(rest, '-D', '--delete') || (shortHas(rest, 'd') && has(rest, '--force')))
      return verdict('danger', 'force', `borra una rama: ${line}`);
    if (has(rest, '-d', '-m', '-M', '-c', '-C', '-f', '--force', '-u', '--set-upstream-to'))
      return verdict('review', 'writes', `cambia ramas: ${line}`);
    const named = rest.some((w) => !w.startsWith('-'));
    return named && !has(rest, '--list', '-l', '--contains', '--merged', '--no-merged')
      ? verdict('review', 'writes', `crea una rama: ${line}`)
      : SAFE;
  }
  if (sub === 'tag') {
    if (has(rest, '-d', '--delete'))
      return verdict('danger', 'force', `borra una etiqueta: ${line}`);
    const named = rest.some((w) => !w.startsWith('-'));
    return named && !has(rest, '-l', '--list')
      ? verdict('review', 'writes', `crea una etiqueta: ${line}`)
      : SAFE;
  }
  if (sub === 'stash') {
    const op = rest.find((w) => !w.startsWith('-')) ?? 'push';
    if (op === 'list' || op === 'show') return SAFE;
    if (op === 'drop' || op === 'clear')
      return verdict('danger', 'force', `borra cambios guardados: ${line}`);
    return verdict('review', 'writes', `cambia el stash: ${line}`);
  }
  if (sub === 'config') {
    if (has(rest, '--get', '--get-all', '--list', '-l', '--get-regexp')) return SAFE;
    if (has(rest, '--global', '--system'))
      return verdict('danger', 'system', `cambia la configuración global de git: ${line}`);
    return verdict('review', 'writes', `cambia la configuración de git: ${line}`);
  }
  if (sub === 'worktree') {
    const op = rest.find((w) => !w.startsWith('-'));
    if (op === 'list') return SAFE;
    if (op === 'remove' && (has(rest, '--force') || shortHas(rest, 'f')))
      return verdict('danger', 'force', `borra un worktree con cambios: ${line}`);
    return verdict('review', 'writes', `cambia los worktrees: ${line}`);
  }
  if (sub === 'reflog') {
    const op = rest.find((w) => !w.startsWith('-'));
    return op === 'expire' || op === 'delete'
      ? verdict('danger', 'force', `borra la historia de referencias: ${line}`)
      : SAFE;
  }
  if (sub === 'reset' && has(rest, '--hard', '--merge', '--keep'))
    return verdict('danger', 'force', `descarta cambios: ${line}`);
  if (sub === 'clean' && !has(rest, '-n', '--dry-run'))
    return verdict('danger', 'delete', `borra archivos sin seguimiento: ${line}`);
  if (sub === 'rm') return verdict('danger', 'delete', `borra archivos: ${line}`);
  if (sub === 'checkout' || sub === 'switch') {
    if (has(rest, '-f', '--force', '--', '.', '--discard-changes') || shortHas(rest, 'f'))
      return verdict('danger', 'force', `descarta cambios: ${line}`);
    return verdict('review', 'writes', `cambia de rama: ${line}`);
  }
  if (sub === 'restore') {
    const onlyStaged = has(rest, '--staged', '-S') && !has(rest, '--worktree', '-W');
    return onlyStaged
      ? verdict('review', 'writes', `quita del área de preparación: ${line}`)
      : verdict('danger', 'force', `descarta cambios: ${line}`);
  }
  if (
    sub === 'filter-branch' ||
    sub === 'filter-repo' ||
    sub === 'update-ref' ||
    sub === 'replace' ||
    (sub === 'gc' && rest.some((w) => /^--prune(=now)?$/.test(w))) ||
    (sub === 'rebase' && has(rest, '--root'))
  )
    return verdict('danger', 'force', `reescribe la historia: ${line}`);
  if (sub === 'submodule') {
    const op = rest.find((w) => !w.startsWith('-'));
    if (!op || op === 'status' || op === 'summary') return SAFE;
    if (op === 'update' || op === 'add' || op === 'sync')
      return verdict('danger', 'network', `usa la red: ${line}`);
    return verdict('review', 'writes', `cambia los submódulos: ${line}`);
  }
  return verdict('review', 'writes', `cambia el repositorio: ${line}`);
}

/** npm / pnpm / yarn / bun: scripts that check, reads, installs, publishing. */
const PM_VALUE_OPTS = new Set([
  '--filter',
  '-F',
  '-C',
  '--dir',
  '--prefix',
  '--workspace',
  '-w',
  '--cwd',
]);

function classifyPackageManager(pm: string, args: string[], line: string): RiskVerdict {
  const plain: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (PM_VALUE_OPTS.has(w)) i++;
    else if (!w.startsWith('-') || VERSION.has(w)) plain.push(w);
  }
  let sub = plain[0] ?? '';
  if (!sub) return pm === 'yarn' ? verdict('review', 'network', `instala paquetes: ${line}`) : SAFE;
  if (VERSION.has(sub) || PM_READ.has(sub)) return SAFE;
  if (PM_PUBLISH.has(sub))
    return verdict('danger', 'network', `publica o inicia sesión en el registro: ${line}`);
  if (sub === 'exec' || sub === 'x') return classifyNpx(args.slice(args.indexOf(sub) + 1), line);
  if (sub === 'config') {
    return plain[1] === 'get' || plain[1] === 'list' || plain[1] === 'ls'
      ? SAFE
      : verdict('review', 'writes', `cambia la configuración del gestor de paquetes: ${line}`);
  }
  if (PM_INSTALL.has(sub))
    return verdict('review', 'network', `descarga paquetes y corre sus scripts: ${line}`);
  if (sub === 'run' || sub === 'run-script') sub = plain[1] ?? '';
  // npm test / pnpm lint / yarn build / bun run typecheck. Scripts are code of the project;
  // the usual checking names count as safe, like running the tests by hand.
  if (SAFE_SCRIPT.test(sub)) return SAFE;
  if (pm === 'bun' && sub === 'test') return SAFE;
  return verdict('review', 'unknown', `corre un script del proyecto: ${line}`);
}

function classifyNpx(args: string[], line: string): RiskVerdict {
  const rest = args.filter((w, i) => !(w.startsWith('-') && i === 0));
  const name = progName(rest[0] ?? '');
  if (!name) return verdict('review', 'unknown', line);
  if (CHECKERS.has(name)) return classifyWords(rest, line);
  return verdict('review', 'network', `puede descargar y correr un paquete: ${line}`);
}

function classifyPython(args: string[], line: string): RiskVerdict {
  if (!args.length) return verdict('review', 'unknown', `abre Python: ${line}`);
  if (args.length === 1 && VERSION.has(args[0]!)) return SAFE;
  if (args[0] === '-c') return verdict('review', 'opaque', `corre código Python: ${line}`);
  const m = args.indexOf('-m');
  if (m >= 0) {
    const mod = args[m + 1] ?? '';
    if (mod === 'pip') return classifyPip(args.slice(m + 2), line);
    if (CHECKERS.has(mod) || mod === 'unittest' || mod === 'compileall' || mod === 'py_compile')
      return SAFE;
    if (mod === 'http.server') return verdict('review', 'unknown', `abre un servidor: ${line}`);
  }
  return verdict('review', 'unknown', `corre un programa de Python: ${line}`);
}

function classifyPip(args: string[], line: string): RiskVerdict {
  const sub = args.find((w) => !w.startsWith('-')) ?? '';
  if (['list', 'show', 'freeze', 'check', '--version'].includes(sub) || VERSION.has(sub))
    return SAFE;
  if (sub === 'uninstall') return verdict('review', 'writes', `desinstala paquetes: ${line}`);
  return verdict('review', 'network', `descarga paquetes: ${line}`);
}

function classifyDocker(args: string[], line: string): RiskVerdict {
  const plain = args.filter((w) => !w.startsWith('-'));
  const sub = plain[0] === 'compose' || plain[0] === 'container' ? plain[1] : plain[0];
  if (!sub || VERSION.has(sub)) return SAFE;
  if (
    ['ps', 'images', 'logs', 'inspect', 'info', 'stats', 'top', 'port', 'ls', 'config'].includes(
      sub,
    )
  )
    return SAFE;
  if (['push', 'login', 'logout'].includes(sub))
    return verdict('danger', 'network', `sube o inicia sesión en un registro: ${line}`);
  if (
    ['rm', 'rmi', 'prune', 'down'].includes(sub) ||
    plain.includes('prune') ||
    plain.includes('rm')
  )
    return verdict('danger', 'delete', `borra contenedores, imágenes o volúmenes: ${line}`);
  return verdict('review', 'writes', `cambia contenedores: ${line}`);
}

function classifyFind(args: string[], line: string): RiskVerdict {
  if (args.includes('-delete')) return verdict('danger', 'delete', `borra archivos: ${line}`);
  const exec = args.findIndex((w) => /^-(exec|execdir|ok|okdir)$/.test(w));
  if (exec >= 0) {
    const inner = args
      .slice(exec + 1)
      .filter((w) => w !== '{}' && w !== ';' && w !== '+' && w !== '\\;');
    return worst(
      verdict('review', 'writes', `corre un programa por cada archivo: ${line}`),
      classifyWords(inner, line),
    );
  }
  if (args.some((w) => /^-f(print|print0|printf|ls)$/.test(w)))
    return verdict('review', 'writes', `escribe un archivo: ${line}`);
  return SAFE;
}

/** URLs in the arguments: another machine, unless it is this one. */
function urlVerdict(w: string, line: string): RiskVerdict {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/|git@)([^/:?#@]+@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(w);
  if (!m) return SAFE;
  const host = (m[2] ?? '').toLowerCase();
  if (/^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1)$/.test(host)) return SAFE;
  if (/^file:/i.test(w)) return SAFE;
  return verdict('danger', 'network', `usa la red hacia ${host}: ${line}`);
}

/** Paths and URLs among the arguments (also behind --flag=value). */
function argsVerdict(args: string[], line: string, windowsSwitches: boolean): RiskVerdict {
  const vs: RiskVerdict[] = [];
  for (const raw of args) {
    const w = raw.includes('=') && raw.startsWith('-') ? raw.slice(raw.indexOf('=') + 1) : raw;
    if (!w || /^-/.test(w)) continue;
    // cmd switches like /s, /q, /c look like paths.
    if (windowsSwitches && /^\/[a-z?]{1,2}(:\S*)?$/i.test(w)) continue;
    if (/^([a-z][a-z0-9+.-]*:\/\/|git@)/i.test(w)) {
      vs.push(urlVerdict(w, line));
      continue;
    }
    if (/[\\/~%$]|^\.\.?$|^[a-z]:/i.test(w) || /^(hk(lm|cu|cr|u|cc)|hkey_)/i.test(w))
      vs.push(pathVerdict(w, line));
  }
  return worst(SAFE, ...vs);
}

/** Classifies one simple command already split into words. */
function classifyWords(input: string[], line: string): RiskVerdict {
  const extra: RiskVerdict[] = [];
  let ws = input.slice();
  // Wrappers, environment assignments and admin rights in front of the program.
  for (;;) {
    const w = ws[0];
    if (w === undefined) break;
    const name = progName(w);
    if (ADMIN.has(name)) {
      extra.push(verdict('danger', 'admin', `como administrador: ${line}`));
      ws = ws.slice(1);
      while (ws[0]?.startsWith('-')) ws = ws.slice(ws[0] === '-u' ? 2 : 1);
    } else if (WRAPPERS.has(name) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || /^\$env:\w+=/i.test(w)) {
      ws = ws.slice(1);
      while (ws[0]?.startsWith('-')) ws = ws.slice(1);
    } else break;
  }
  if (!ws.length) return worst(SAFE, ...extra);
  const name = progName(ws[0]!);
  const args = ws.slice(1);
  const windows = /^(cmd|dir|del|erase|rd|rmdir|copy|move|xcopy|robocopy|findstr|type|where)$/.test(
    name,
  );
  const base = worst(...extra, argsVerdict(args, line, windows));
  const prog = programVerdict(name, args, line);
  // A URL already said "usa la red hacia host": the program's own network line is redundant.
  if (base.kinds.includes('network'))
    prog.reasons = prog.reasons.filter((r) => !r.startsWith('usa la red'));
  return worst(base, prog);
}

function programVerdict(name: string, args: string[], line: string): RiskVerdict {
  // Start-Process -Verb RunAs, runas: admin rights.
  if (name === 'start-process' && args.some((w) => /^runas$/i.test(w)))
    return verdict('danger', 'admin', `como administrador: ${line}`);
  if (DELETERS.has(name)) {
    const rec =
      has(args, '-r', '-R', '--recursive', '/s', '/S', '-Recurse', '-recurse') ||
      shortHas(args, 'r') ||
      shortHas(args, 'R');
    return verdict(
      'danger',
      'delete',
      `${rec ? 'borra carpetas enteras' : 'borra archivos'}: ${line}`,
    );
  }
  if (NETWORK.has(name)) {
    // A request to this machine (a dev server) is not the network towards the outside.
    const urls = args.filter(
      (w) => /^[a-z][a-z0-9+.-]*:\/\//i.test(w) || /^(localhost|127\.)/.test(w),
    );
    const local =
      (name === 'curl' ||
        name === 'wget' ||
        name === 'iwr' ||
        name === 'invoke-webrequest' ||
        name === 'irm' ||
        name === 'invoke-restmethod') &&
      urls.length > 0 &&
      urls.every(
        (u) => urlVerdict(/^[a-z]+:\/\//i.test(u) ? u : `http://${u}`, line).level === 'safe',
      );
    if (local) {
      const writes = has(args, '-o', '--output', '-O', '-OutFile', '-outfile');
      return writes ? verdict('review', 'writes', `guarda una descarga local: ${line}`) : SAFE;
    }
    return verdict('danger', 'network', `usa la red hacia fuera: ${line}`);
  }
  if (SYSTEM_TOOLS.has(name)) return verdict('danger', 'system', `cambia el sistema: ${line}`);
  if (OPAQUE.has(name)) return verdict('review', 'opaque', `corre código que no se ve: ${line}`);
  if (
    name === 'kill' ||
    name === 'pkill' ||
    name === 'killall' ||
    name === 'taskkill' ||
    name === 'stop-process'
  )
    return verdict('review', 'writes', `detiene procesos: ${line}`);
  if (SHELLS.has(name)) {
    const c = args.findIndex((w) => /^(-c|\/c|\/k|-command|-c(ommand)?)$/i.test(w));
    if (args.some((w) => /^-e(nc(odedcommand)?)?$/i.test(w)))
      return verdict('danger', 'opaque', `corre código codificado: ${line}`);
    if (c >= 0) {
      const inner = args.slice(c + 1).join(' ');
      return inner ? classifyCommand(inner) : SAFE;
    }
    if (args.length === 1 && VERSION.has(args[0]!)) return SAFE;
    return verdict('review', 'unknown', `corre un script: ${line}`);
  }
  // echo, type… with a redirection: classifyCommand looks at the redirections.
  if (READ_ONLY.has(name)) return SAFE;
  if (name === 'sed') {
    return args.some((w) => /^(-i|--in-place)/.test(w) || /^-[a-z]*i[a-z]*$/.test(w))
      ? verdict('review', 'writes', `edita archivos: ${line}`)
      : SAFE;
  }
  if (name === 'awk' || name === 'gawk') {
    return args.some((w) => /system\s*\(|>\s*"|\|\s*"/.test(w))
      ? verdict('review', 'opaque', `awk corre comandos: ${line}`)
      : SAFE;
  }
  if (name === 'find') return classifyFind(args, line);
  if (name === 'xargs') {
    let i = 0;
    while (i < args.length && args[i]!.startsWith('-')) i += /^-[InLPEds]$/.test(args[i]!) ? 2 : 1;
    return worst(
      verdict('review', 'unknown', `corre un programa por cada línea: ${line}`),
      classifyWords(args.slice(i), line),
    );
  }
  if (name === 'git') return classifyGit(args, line);
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'cnpm')
    return classifyPackageManager(name, args, line);
  if (name === 'npx' || name === 'bunx' || name === 'pnpx') return classifyNpx(args, line);
  if (name === 'python' || name === 'python3' || name === 'py') return classifyPython(args, line);
  if (name === 'pip' || name === 'pip3' || name === 'uv' || name === 'poetry')
    return classifyPip(args, line);
  if (name === 'docker' || name === 'podman' || name === 'docker-compose')
    return classifyDocker(name === 'docker-compose' ? ['compose', ...args] : args, line);
  if (CHECKERS.has(name)) {
    if (name === 'tsx' && args.length)
      return verdict('review', 'unknown', `corre un programa: ${line}`);
    return SAFE;
  }
  if (BUILD_TOOLS.has(name)) {
    const sub = args.find((w) => !w.startsWith('-')) ?? '';
    if (!sub && name === 'make') return SAFE;
    if (BUILD_SAFE.test(sub) || (args.length === 1 && VERSION.has(args[0]!))) return SAFE;
    if (/^(publish|deploy|login|push|upload)$/.test(sub))
      return verdict('danger', 'network', `publica en internet: ${line}`);
    if (/^(install|add|get|update|clean|remove)$/.test(sub))
      return verdict('review', 'writes', `instala o borra lo compilado: ${line}`);
    return verdict('review', 'unknown', `corre un programa: ${line}`);
  }
  if (
    name === 'node' ||
    name === 'deno' ||
    name === 'ruby' ||
    name === 'php' ||
    name === 'java' ||
    name === 'perl'
  ) {
    if (args.length === 1 && VERSION.has(args[0]!)) return SAFE;
    if (name === 'node' && has(args, '--check', '-c')) return SAFE;
    if (has(args, '-e', '--eval', '-p', '--print', '-r'))
      return verdict('review', 'opaque', `corre código en línea: ${line}`);
    return verdict('review', 'unknown', `corre un programa: ${line}`);
  }
  if (
    /^(mv|move|move-item|mi|cp|copy|copy-item|cpi|xcopy|robocopy|mkdir|md|new-item|ni|touch|ln|ren|rename|rename-item|chmod|chown|attrib|tee|set-content|sc|add-content|ac|out-file|tar|zip|unzip|7z|expand-archive|compress-archive|patch)$/.test(
      name,
    )
  )
    return verdict('review', 'writes', `cambia archivos: ${line}`);
  if (args.length === 1 && VERSION.has(args[0]!)) return SAFE;
  return verdict('review', 'unknown', `programa desconocido: ${line}`);
}

/** Output redirections (> file, >> file, 2> file); /dev/null and nul are harmless. */
function redirections(segment: string, line: string): RiskVerdict {
  const vs: RiskVerdict[] = [];
  for (const m of segment.matchAll(/(?:^|[^<>&\d])\d?>>?\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g)) {
    const target = unquote(m[1] ?? '');
    if (!target || target.startsWith('&') || NULL_DEVICE.test(target)) continue;
    const place = pathPlace(target);
    vs.push(
      place === 'system'
        ? verdict('danger', 'system', `escribe en una ruta del sistema: ${line}`)
        : place === 'outside'
          ? verdict('review', 'outside', `escribe fuera del proyecto: ${line}`)
          : verdict('review', 'writes', `escribe un archivo: ${line}`),
    );
  }
  return worst(SAFE, ...vs);
}

/** $NAME, ${NAME}, $env:NAME or %NAME% whose name looks like a secret. */
const SECRET_VAR =
  /(\$\{?|\$env:|%)[A-Za-z_]*(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIALS?|AUTH)[A-Za-z0-9_]*(\}|%)?/gi;

/**
 * The risk of a shell command (run_command). `cwd` is its optional folder outside the
 * project; `admin` asks the OS for administrator rights.
 */
export function classifyCommand(
  command: string,
  opts: { cwd?: string; admin?: boolean } = {},
): RiskVerdict {
  const text = command.trim();
  if (!text) return verdict('review', 'unknown', 'comando vacío');
  const vs: RiskVerdict[] = [];
  if (opts.admin) vs.push(verdict('danger', 'admin', 'como administrador'));
  if (opts.cwd) vs.push(pathVerdict(opts.cwd, `carpeta ${opts.cwd}`));
  // Reading a variable that holds a secret ($GITHUB_TOKEN, $env:API_KEY, %DB_PASSWORD%) puts
  // it in the output the model reads, even with a harmless echo.
  for (const m of text.matchAll(SECRET_VAR)) {
    vs.push(verdict('danger', 'system', `lee una variable secreta: ${m[0]}`));
  }
  const { parts, substitutions } = segments(text);
  if (substitutions)
    vs.push(verdict('review', 'opaque', `usa la salida de otro comando ($(…) o \`…\`)`));
  for (const part of parts) {
    const line = show(words(part));
    // Quoted text cannot redirect: hide its <, >, |, ; and & ("=>" in a grep pattern).
    const masked = part.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => q.replace(/[<>|;&]/g, '_'));
    vs.push(redirections(masked, line));
    // The words without the redirections, so "> out.txt" is not read as an argument.
    const clean = masked.replace(/(?:^|(?<=[^<>&\d]))\d?>>?\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g, ' ');
    vs.push(classifyWords(words(clean), line));
  }
  return worst(SAFE, ...vs);
}

/** Paths an apply_patch deletes: Codex "*** Delete File:" or a unified diff to /dev/null. */
export function patchDeletes(patch: string): string[] {
  const out: string[] = [];
  for (const m of patch.matchAll(/^\*\*\* Delete File:\s*(.+?)\s*$/gm)) out.push(m[1]!);
  const lines = patch.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const minus = /^--- (?:a\/)?(.+?)\s*$/.exec(lines[i]!);
    if (minus && /^\+\+\+ \/dev\/null\s*$/.test(lines[i + 1] ?? '') && minus[1] !== '/dev/null')
      out.push(minus[1]!);
  }
  return out;
}

/** Context the classifier can use for file tools. */
export interface RiskContext {
  /** The paths an apply_patch text writes or deletes. */
  patchPaths?: (patch: string) => string[];
}

/** Tools the classifier has rules for; for others it has no opinion (null). */
export const RISK_TOOLS: ReadonlySet<string> = new Set([
  'run_command',
  'edit_file',
  'write_file',
  'apply_patch',
]);

/**
 * The risk of one tool call, looking at its parameters. null = no rules for this tool
 * (the approval policy decides as before).
 */
export function classifyTool(
  tool: string,
  args: Record<string, unknown>,
  ctx: RiskContext = {},
): RiskVerdict | null {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  if (tool === 'run_command')
    return classifyCommand(s(args.command), {
      cwd: s(args.cwd) || undefined,
      admin: args.admin === true,
    });
  if (tool === 'edit_file' || tool === 'write_file') {
    const path = s(args.path);
    return path ? pathVerdict(path, path) : verdict('review', 'unknown', 'sin ruta');
  }
  if (tool === 'apply_patch') {
    const patch = s(args.patch);
    const deletes = patchDeletes(patch);
    const paths = ctx.patchPaths?.(patch) ?? [];
    return worst(
      SAFE,
      ...deletes.map((p) => verdict('danger', 'delete', `borra archivos: ${p}`)),
      ...paths.map((p) => pathVerdict(p, p)),
    );
  }
  return null;
}

/** One line for the approval card: "⚠️ Riesgo alto: borra archivos: rm -rf build". */
export function riskWarning(v: RiskVerdict): string {
  const head = v.level === 'danger' ? '⚠️ Riesgo alto' : 'Revisar';
  return `${head}: ${v.reasons.slice(0, 3).join(' · ')}`;
}
