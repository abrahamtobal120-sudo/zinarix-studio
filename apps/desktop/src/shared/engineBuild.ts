/**
 * Fase 6 (plan de funciones): building Unity and Unreal projects with their own command line
 * tools, like Godot. Pure parts shared by main (the service), the AI tools and the Games
 * panel: build targets, the arguments of Unity -batchmode and of UnrealBuildTool /
 * AutomationTool, the editor script Zinarix drops in a Unity project to build it, which
 * installed engine version fits a project, and the errors of their logs (C# compiler, MSVC,
 * clang, Unreal Header Tool, Unreal log categories) with file and line.
 */

export type EngineKindBuild = 'unity' | 'unreal';
export type EngineAction = 'check' | 'build';
export type EngineTarget = 'windows' | 'mac' | 'linux' | 'android' | 'webgl' | 'ios';

export const ENGINE_TARGETS: EngineTarget[] = [
  'windows',
  'mac',
  'linux',
  'android',
  'webgl',
  'ios',
];

export function isEngineTarget(t: unknown): t is EngineTarget {
  return typeof t === 'string' && (ENGINE_TARGETS as string[]).includes(t);
}

/** Targets each engine can build to from the command line. */
export const ENGINE_TARGETS_OF: Record<EngineKindBuild, EngineTarget[]> = {
  unity: ['windows', 'mac', 'linux', 'android', 'webgl', 'ios'],
  unreal: ['windows', 'mac', 'linux', 'android', 'ios'],
};

/** The target of the computer Zinarix runs on. */
export function hostTarget(platform: string = process.platform): EngineTarget {
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux';
}

export interface EngineProblem {
  severity: 'error' | 'warning';
  /** Relative to the project folder when it is inside it, else as printed ('' = no file). */
  file: string;
  line?: number;
  col?: number;
  /** CS0103, C2065, LNK2019… */
  code?: string;
  message: string;
  count: number;
}

export interface EngineInstall {
  kind: EngineKindBuild;
  /** "2022.3.10f1" / "5.4.4". */
  version: string;
  /** Unity: the editor executable; Unreal: the engine root (the folder with Engine/). */
  path: string;
  source: 'hub' | 'env' | 'custom' | 'launcher' | 'registry' | 'default';
  /** Unreal source builds: the GUID a .uproject's EngineAssociation can name. */
  id?: string;
}

export interface EngineStatus {
  unity: EngineInstall[];
  unreal: EngineInstall[];
}

export interface EngineBuildOptions {
  action: EngineAction;
  target?: EngineTarget;
  /** Unity: development build. Unreal: Development (true) or Shipping (false, default). */
  development?: boolean;
}

export interface EngineBuildResult {
  ok: boolean;
  action: EngineAction;
  kind: EngineKindBuild;
  target?: EngineTarget;
  exitCode: number | null;
  seconds: number;
  problems: EngineProblem[];
  /** The end of the log. */
  output: string;
  /** Build: where the game was written (relative to the open folder). */
  outPath?: string;
  /** The engine version used. */
  engine: string;
  /** Things the user can fix (license, another editor open, a missing module…). */
  hints: string[];
  /** Stopped by the user or the time limit. */
  stopped: boolean;
  /** Short note (e.g. Blueprint-only project: nothing to compile). */
  note?: string;
}

// ───────────────────────── versions ─────────────────────────

const num = (v: string) =>
  v
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number);

/** Newest first: "2023.2.1f1" > "2022.3.10f1" > "2022.3.9f1". */
export function compareVersions(a: string, b: string): number {
  const x = num(a);
  const y = num(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? -1) - (x[i] ?? -1);
    if (d) return d;
  }
  return b.localeCompare(a);
}

/**
 * The installed engine that fits a project version: the exact one, else the same
 * major.minor (Unity "2022.3", Unreal "5.4"), else (newest) any, flagged as not matching.
 * Unreal EngineAssociation may also be a source build GUID.
 */
export function matchEngine(
  list: EngineInstall[],
  want: string,
): { install: EngineInstall; exact: boolean } | null {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => compareVersions(a.version, b.version));
  const w = want.trim().replace(/^\{|\}$/g, '');
  if (w) {
    const byId = sorted.find(
      (e) => e.id && e.id.replace(/^\{|\}$/g, '').toLowerCase() === w.toLowerCase(),
    );
    if (byId) return { install: byId, exact: true };
    const exact = sorted.find((e) => e.version === w);
    if (exact) return { install: exact, exact: true };
    const mm = num(w).slice(0, 2).join('.');
    const close = sorted.find((e) => num(e.version).slice(0, 2).join('.') === mm);
    if (close) return { install: close, exact: num(w).length <= 2 };
  }
  return { install: sorted[0]!, exact: !w };
}

/** Unreal Engine/Build/Build.version (JSON) → "5.4.4". */
export function parseBuildVersion(text: string): string {
  try {
    const j = JSON.parse(text) as {
      MajorVersion?: number;
      MinorVersion?: number;
      PatchVersion?: number;
    };
    if (typeof j.MajorVersion !== 'number') return '';
    return `${j.MajorVersion}.${j.MinorVersion ?? 0}.${j.PatchVersion ?? 0}`;
  } catch {
    return '';
  }
}

/** Epic launcher's LauncherInstalled.dat → installed engines (AppName "UE_5.4"). */
export function parseLauncherInstalled(text: string): { version: string; path: string }[] {
  try {
    const j = JSON.parse(text) as {
      InstallationList?: { InstallLocation?: string; AppName?: string }[];
    };
    return (j.InstallationList ?? [])
      .filter((e) => /^UE_\d/.test(e.AppName ?? '') && e.InstallLocation)
      .map((e) => ({ version: e.AppName!.slice(3), path: e.InstallLocation! }));
  } catch {
    return [];
  }
}

/** Linux ~/.config/Epic/UnrealEngine/Install.ini → { GUID: path }. */
export function parseInstallIni(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inSec = false;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith('[')) inSec = l === '[Installations]';
    else if (inSec) {
      const m = /^([^=]+)=(.+)$/.exec(l);
      if (m) out[m[1]!.trim()] = m[2]!.trim();
    }
  }
  return out;
}

/** `reg query "HKCU\Software\Epic Games\Unreal Engine\Builds"` → { GUID: path }. */
export function parseRegBuilds(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of text.split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+REG_SZ\s+(.+?)\s*$/.exec(l);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

// ───────────────────────── Unity ─────────────────────────

/** Folder (inside Assets) where Zinarix drops its build script; removed after the build. */
export const UNITY_TEMP_DIR = 'ZinarixBuildTemp';

/** Static method -executeMethod calls. */
export const UNITY_BUILD_METHOD = 'ZinarixBuild.Build';

/** Marker line the build script prints with the build report summary. */
export const UNITY_RESULT_MARK = 'ZINARIX_RESULT ';

/**
 * Editor script that builds the player with the scenes enabled in Build Settings (the
 * same as File → Build). Reads -zxTarget, -zxOut and -zxDev; prints the report summary
 * and exits with 0 only when the build succeeded.
 */
export const UNITY_BUILD_CS = `// Written by Zinarix Studio for one build; it removes this folder afterwards.
using System;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

public static class ZinarixBuild
{
    static string Arg(string name)
    {
        var a = Environment.GetCommandLineArgs();
        var i = Array.IndexOf(a, name);
        return i >= 0 && i + 1 < a.Length ? a[i + 1] : null;
    }

    public static void Build()
    {
        try
        {
            var target = (BuildTarget)Enum.Parse(typeof(BuildTarget), Arg("-zxTarget"));
            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            if (scenes.Length == 0)
            {
                Debug.LogError("ZINARIX: there are no scenes enabled in File > Build Settings.");
                EditorApplication.Exit(2);
                return;
            }
            var options = new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = Arg("-zxOut"),
                target = target,
                targetGroup = BuildPipeline.GetBuildTargetGroup(target),
                options = Arg("-zxDev") == "1" ? BuildOptions.Development : BuildOptions.None,
            };
            var s = BuildPipeline.BuildPlayer(options).summary;
            Debug.Log("${UNITY_RESULT_MARK}{\\"result\\":\\"" + s.result + "\\",\\"errors\\":" + s.totalErrors +
                ",\\"warnings\\":" + s.totalWarnings + ",\\"size\\":" + s.totalSize +
                ",\\"seconds\\":" + (int)s.totalTime.TotalSeconds + ",\\"scenes\\":" + scenes.Length + "}");
            EditorApplication.Exit(s.result == BuildResult.Succeeded ? 0 : 1);
        }
        catch (Exception e)
        {
            Debug.LogError("ZINARIX: " + e);
            EditorApplication.Exit(3);
        }
    }
}
`;

const UNITY_TARGET: Record<
  EngineTarget,
  { build: string; cli: string; out: (n: string) => string }
> = {
  windows: { build: 'StandaloneWindows64', cli: 'Win64', out: (n) => `Builds/Windows/${n}.exe` },
  mac: { build: 'StandaloneOSX', cli: 'OSXUniversal', out: (n) => `Builds/macOS/${n}.app` },
  linux: { build: 'StandaloneLinux64', cli: 'Linux64', out: (n) => `Builds/Linux/${n}.x86_64` },
  android: { build: 'Android', cli: 'Android', out: (n) => `Builds/Android/${n}.apk` },
  webgl: { build: 'WebGL', cli: 'WebGL', out: () => 'Builds/WebGL' },
  ios: { build: 'iOS', cli: 'iOS', out: () => 'Builds/iOS' },
};

/** File-name-safe product name. */
export function safeName(name: string): string {
  return (
    name
      .replace(/[^A-Za-z0-9 _.-]+/g, '')
      .trim()
      .replace(/\s+/g, '_') || 'Game'
  );
}

/** Where a Unity build goes, relative to the project folder. */
export function unityOutRel(target: EngineTarget, name: string): string {
  return UNITY_TARGET[target].out(safeName(name));
}

/**
 * Unity command line. check: open the project in batch mode (imports assets and compiles
 * every script, the log has the compiler errors) and quit. build: also run the build script.
 * The log goes to stdout (-logFile -).
 */
export function unityArgs(projectAbs: string, opts: EngineBuildOptions, outAbs?: string): string[] {
  const base = ['-batchmode', '-nographics', '-quit', '-projectPath', projectAbs, '-logFile', '-'];
  if (opts.action === 'check') return base;
  const t = UNITY_TARGET[opts.target ?? hostTarget()];
  return [
    ...base,
    '-buildTarget',
    t.cli,
    '-executeMethod',
    UNITY_BUILD_METHOD,
    '-zxTarget',
    t.build,
    '-zxOut',
    outAbs ?? '',
    '-zxDev',
    opts.development ? '1' : '0',
  ];
}

/** The build script's summary line, when the log has it. */
export function parseUnityResult(
  log: string,
): { result: string; errors: number; warnings: number; size: number; seconds: number } | null {
  const i = log.lastIndexOf(UNITY_RESULT_MARK);
  if (i < 0) return null;
  const line = log.slice(i + UNITY_RESULT_MARK.length).split(/\r?\n/)[0] ?? '';
  try {
    return JSON.parse(line) as never;
  } catch {
    return null;
  }
}

// ───────────────────────── Unreal ─────────────────────────

const UE_PLATFORM: Record<EngineTarget, string> = {
  windows: 'Win64',
  mac: 'Mac',
  linux: 'Linux',
  android: 'Android',
  ios: 'IOS',
  webgl: '',
};

export function unrealPlatform(t: EngineTarget): string {
  return UE_PLATFORM[t];
}

/** Where an Unreal package goes, relative to the project folder. */
export function unrealOutRel(target: EngineTarget): string {
  return `Builds/${UE_PLATFORM[target]}`;
}

/**
 * UnrealBuildTool: compile the project's C++ for the editor (what the editor asks to
 * rebuild when it opens a C++ project).
 */
export function unrealCompileArgs(
  uprojectAbs: string,
  name: string,
  platform = hostTarget(),
): string[] {
  return [
    `${name}Editor`,
    UE_PLATFORM[platform],
    'Development',
    `-Project=${uprojectAbs}`,
    '-WaitMutex',
    '-NoHotReloadFromIDE',
    '-utf8output',
  ];
}

/** AutomationTool BuildCookRun: compile, cook, stage, pak and archive a playable game. */
export function unrealPackageArgs(
  uprojectAbs: string,
  opts: EngineBuildOptions & { cpp: boolean },
  archiveAbs: string,
): string[] {
  const platform = UE_PLATFORM[opts.target ?? hostTarget()];
  return [
    'BuildCookRun',
    `-project=${uprojectAbs}`,
    '-noP4',
    `-platform=${platform}`,
    `-clientconfig=${opts.development ? 'Development' : 'Shipping'}`,
    ...(opts.cpp ? ['-build'] : []),
    '-cook',
    '-stage',
    '-pak',
    '-archive',
    `-archivedirectory=${archiveAbs}`,
    '-prereqs',
    '-unattended',
    '-utf8output',
  ];
}

// ───────────────────────── logs ─────────────────────────

const SRC = String.raw`[^\s:(][^:(]*?\.(?:cs|cpp|cc|cxx|c|h|hpp|hxx|inl|mm|m|ush|usf)`;
const PATTERNS: { re: RegExp; map: (m: RegExpExecArray) => Omit<EngineProblem, 'count'> }[] = [
  // C# (Unity, UBT target rules): Assets/Player.cs(12,5): error CS1002: ; expected
  // MSVC: C:\p\Source\G\A.cpp(12): error C2065: 'x': undeclared identifier
  {
    re: new RegExp(
      String.raw`^\s*(?:\d+>)?((?:[A-Za-z]:)?${SRC})\((\d+)(?:,(\d+))?\)\s*:\s*(?:fatal\s+)?(error|warning)\s+([A-Z]{1,4}\d+)\s*:\s*(.*)$`,
      'i',
    ),
    map: (m) => ({
      severity: sev(m[4]!),
      file: m[1]!,
      line: +m[2]!,
      col: m[3] ? +m[3] : undefined,
      code: m[5],
      message: m[6]!.trim(),
    }),
  },
  // Unreal Header Tool: C:\p\Source\G\A.h(10): Error: Missing ';' …
  {
    re: new RegExp(
      String.raw`^\s*((?:[A-Za-z]:)?${SRC})\((\d+)\)\s*:\s*(Error|Warning)\s*:\s*(.*)$`,
    ),
    map: (m) => ({ severity: sev(m[3]!), file: m[1]!, line: +m[2]!, message: m[4]!.trim() }),
  },
  // clang (macOS / Linux): /p/Source/G/A.cpp:12:5: error: use of undeclared identifier 'x'
  {
    re: new RegExp(
      String.raw`^\s*((?:[A-Za-z]:)?${SRC}):(\d+):(\d+):\s*(?:fatal\s+)?(error|warning):\s*(.*)$`,
    ),
    map: (m) => ({
      severity: sev(m[4]!),
      file: m[1]!,
      line: +m[2]!,
      col: +m[3]!,
      message: m[5]!.trim(),
    }),
  },
  // Linker: A.obj : error LNK2019: unresolved external symbol …
  {
    re: /^\s*(?:\d+>)?\S*\s*:\s*(?:fatal\s+)?(error|warning)\s+(LNK\d+)\s*:\s*(.*)$/i,
    map: (m) => ({ severity: sev(m[1]!), file: '', code: m[2], message: m[3]!.trim() }),
  },
  // Unreal log categories: [..]LogCook: Error: …  / UATHelper / LogInit
  {
    re: /^(?:\[[^\]]*\])*\s*Log[A-Za-z]+:\s*(Error|Warning):\s*(.*)$/,
    map: (m) => ({ severity: sev(m[1]!), file: '', message: m[2]!.trim() }),
  },
];

const UNITY_FATAL = [
  /^Scripts have compiler errors\.?/,
  /^Error building Player\b.*/,
  /^BuildFailedException:.*/,
  /^Build Finished, Result: Failure\.?/,
  /^ZINARIX: (?!.*\bwarning\b).*/,
  /^Aborting batchmode due to failure:.*/,
];

function sev(s: string): 'error' | 'warning' {
  return /^warn/i.test(s) ? 'warning' : 'error';
}

/** Normalises a printed path: forward slashes, relative to the project folder when inside it. */
export function relToProject(file: string, projectAbs: string): string {
  if (!file) return '';
  const f = file.replace(/\\/g, '/');
  const p = projectAbs.replace(/\\/g, '/').replace(/\/+$/, '');
  if (p && f.toLowerCase().startsWith(`${p.toLowerCase()}/`)) return f.slice(p.length + 1);
  return f;
}

/** Errors and warnings of a Unity or Unreal log, merged (count) and errors first. */
export function parseEngineLog(log: string, projectAbs = ''): EngineProblem[] {
  const seen = new Map<string, EngineProblem>();
  const add = (p: Omit<EngineProblem, 'count'>) => {
    const file = relToProject(p.file, projectAbs);
    const k = `${p.severity}|${file.toLowerCase()}|${p.line ?? ''}|${p.code ?? ''}|${p.message}`;
    const had = seen.get(k);
    if (had) had.count++;
    else seen.set(k, { ...p, file, count: 1 });
  };
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    if (line.length > 4000) continue;
    let hit = false;
    for (const { re, map } of PATTERNS) {
      const m = re.exec(line);
      if (m) {
        add(map(m));
        hit = true;
        break;
      }
    }
    if (hit) continue;
    const t = line.trim();
    for (const re of UNITY_FATAL)
      if (re.test(t)) {
        add({ severity: 'error', file: '', message: t.replace(/^ZINARIX:\s*/, '') });
        break;
      }
  }
  const list = [...seen.values()];
  // Unity's summary line only repeats that the errors above exist.
  const specific = list.some((p) => p.severity === 'error' && p.file);
  return list
    .filter((p) => !(specific && /^Scripts have compiler errors/.test(p.message)))
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
}

/** Known problems of the user's setup the log points at, as advice. */
export function engineHints(log: string, kind: EngineKindBuild): string[] {
  const out: string[] = [];
  const has = (re: RegExp) => re.test(log);
  if (kind === 'unity') {
    if (
      has(
        /another Unity instance is running|Multiple Unity instances cannot open the same project/i,
      )
    )
      out.push(
        'El proyecto está abierto en el editor de Unity: ciérralo y vuelve a intentarlo (Unity no deja abrirlo dos veces).',
      );
    if (
      has(
        /No valid Unity Editor license|License is not active|com\.unity\.editor\.headless|Cannot load ULF license/i,
      )
    )
      out.push(
        'Unity no tiene una licencia activa en esta PC: abre Unity Hub, inicia sesión y activa una licencia (Personal es gratis).',
      );
    if (
      has(
        /(Build target platform|target) .*(is not supported|not installed)|Switching to .* is disabled|No .* module loaded|Unable to select .* build target/i,
      )
    )
      out.push(
        'Falta el módulo de esa plataforma: en Unity Hub → Installs → (tu versión) → Add modules, instala el "Build Support" que necesitas.',
      );
    if (has(/Android SDK|Unable to detect SDK|JDK not found/i))
      out.push(
        'Para Android, instala en Unity Hub el módulo Android Build Support con OpenJDK y Android SDK & NDK Tools.',
      );
  } else {
    if (
      has(
        /Visual Studio 20\d\d or newer|Unable to find valid C\+\+ toolchain|No Visual C\+\+ installation|MSVC toolchain/i,
      )
    )
      out.push(
        'Falta el compilador de C++: instala Visual Studio (o Build Tools) con la carga de trabajo "Desarrollo de juegos con C++".',
      );
    if (
      has(
        /Platform \S+ is not a valid platform|SDK (?:was )?not (?:found|installed)|Missing .* SDK|Unable to find .*SDK/i,
      )
    )
      out.push(
        'Falta el SDK de esa plataforma: revísalo en Unreal → Platforms → SDK Manager (o la documentación de Epic de esa plataforma).',
      );
    if (has(/Unable to build while Live Coding is active/i))
      out.push(
        'Live Coding está activo en el editor abierto: ciérralo o pulsa Ctrl+Alt+F11 ahí en vez de compilar desde fuera.',
      );
    if (has(/Unable to delete .* \(?.*being used by another process|cannot open file .*\.dll/i))
      out.push(
        'Hay archivos en uso: cierra el editor de Unreal que tiene abierto el proyecto y vuelve a intentarlo.',
      );
    if (has(/Couldn't find target rules file|Couldn't find target rules for target/i))
      out.push(
        'El proyecto no tiene ese Target.cs: genera los archivos del proyecto (clic derecho en el .uproject → Generate Visual Studio project files) o revisa Source/.',
      );
  }
  return out;
}

/** Text for the AI: the head line, problems with file:line, and the end of the log. */
export function describeEngineResult(
  r: EngineBuildResult,
  projectRel: string,
  cut = 10_000,
): string {
  const app = r.kind === 'unity' ? 'Unity' : 'Unreal';
  const errs = r.problems.filter((p) => p.severity === 'error');
  const what = r.action === 'check' ? 'compile check' : `build for ${r.target}`;
  const head = r.stopped
    ? `${app} ${what} STOPPED after ${r.seconds}s`
    : r.ok
      ? `${app} ${what} OK in ${r.seconds}s${r.outPath ? ` → ${r.outPath}` : ''}`
      : `${app} ${what} FAILED (exit code ${r.exitCode ?? '?'}, ${errs.length} errors) in ${r.seconds}s`;
  const at = (f: string) =>
    f && projectRel && !/^([A-Za-z]:)?\//.test(f) ? `${projectRel}/${f}` : f;
  const lines = r.problems.slice(0, 60).map((p) => {
    const where = p.file
      ? `${at(p.file)}${p.line ? `:${p.line}` : ''}${p.col ? `:${p.col}` : ''}: `
      : '';
    return `${p.severity}: ${where}${p.code ? `${p.code} ` : ''}${p.message}${p.count > 1 ? ` (×${p.count})` : ''}`;
  });
  const out = r.output.trim();
  return [
    `${head} (engine ${r.engine})`,
    ...(r.note ? [r.note] : []),
    ...lines,
    ...(r.hints.length ? ['', 'Hints:', ...r.hints.map((h) => `- ${h}`)] : []),
    '',
    '--- end of the log ---',
    (out.length > cut ? `… ${out.slice(-cut)}` : out) || '(empty)',
  ].join('\n');
}
