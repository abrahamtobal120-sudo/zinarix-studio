import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { childEnv } from '../terminal/env.js';
import {
  ENGINE_TARGETS_OF,
  UNITY_BUILD_CS,
  UNITY_TEMP_DIR,
  engineHints,
  hostTarget,
  matchEngine,
  parseBuildVersion,
  parseEngineLog,
  parseInstallIni,
  parseLauncherInstalled,
  parseRegBuilds,
  parseUnityResult,
  unityArgs,
  unityOutRel,
  unrealCompileArgs,
  unrealOutRel,
  unrealPackageArgs,
  unrealPlatform,
  type EngineBuildOptions,
  type EngineBuildResult,
  type EngineInstall,
  type EngineKindBuild,
  type EngineStatus,
} from '../../shared/engineBuild.js';
import { parseUproject, validProjectDir, type OtherEngineProject } from '../../shared/games.js';

/**
 * Fase 6 (plan de funciones): Unity and Unreal, driven through their own command line
 * tools like Godot. Finds the installed editors / engines (Unity Hub, the Epic launcher,
 * source builds registered by the engine, or one the user picks), checks a project
 * (Unity -batchmode compiles every script; UnrealBuildTool compiles the C++) and builds a
 * playable game (a temporary editor script with BuildPipeline for Unity; AutomationTool
 * BuildCookRun for Unreal), with the log streamed and the errors read with file:line.
 * Never a shell; the arguments are built here.
 */

export interface EngineServiceOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Where the user's pick is kept ({ unity?: exe, unreal?: engine root }). */
  configFile?: string;
  /** Unity Hub editor folders to look in (default: the Hub's own ones). */
  unityHubDirs?: string[];
  /** Folders whose UE_* children are engines (default: the launcher's ones). */
  unrealDirs?: string[];
  /** Turns an engine program + arguments into what is spawned (tests run fakes with Node). */
  launch?: (file: string, args: string[]) => { file: string; args: string[] };
  /** `reg query` of the source builds (Windows); tests replace it. */
  regBuilds?: () => Promise<string>;
}

const LOG_KEEP = 32 * 1024 * 1024;
const OUT_TAIL = 60_000;
const CHECK_TIMEOUT = 45 * 60_000;
const BUILD_TIMEOUT = 3 * 60 * 60_000;

/** A version-looking segment of a Unity editor path ("2022.3.10f1"). */
const UNITY_VER = /^\d{4}\.\d+\.\d+[abfpx]\d+$|^\d+\.\d+\.\d+[abfpx]?\d*$/;

export class EngineService {
  private readonly home: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private custom: { unity?: string; unreal?: string } | null = null;
  private readonly runs = new Map<string, { proc: ChildProcess; stopped: boolean }>();
  private regCache: Record<string, string> | null = null;

  constructor(private readonly opts: EngineServiceOptions = {}) {
    this.home = opts.home ?? homedir();
    this.env = opts.env ?? process.env;
    this.platform = opts.platform ?? process.platform;
  }

  private exe(name: string): string {
    return this.platform === 'win32' ? `${name}.exe` : name;
  }

  private config(): { unity?: string; unreal?: string } {
    if (this.custom) return this.custom;
    this.custom = {};
    if (this.opts.configFile)
      try {
        this.custom = JSON.parse(readFileSync(this.opts.configFile, 'utf8')) as never;
      } catch {
        /* no pick yet */
      }
    return this.custom!;
  }

  /** Remembers the Unity editor executable or the Unreal engine folder the user chose. */
  async setCustom(kind: EngineKindBuild, path: string | null): Promise<EngineStatus> {
    const c = { ...this.config() };
    if (path) {
      if (kind === 'unity' && !existsSync(path)) throw new Error('Ese archivo no existe.');
      if (kind === 'unreal' && !this.unrealAt(path, 'custom'))
        throw new Error(
          'Esa carpeta no es un Unreal Engine (no tiene Engine/Build/Build.version).',
        );
      c[kind] = path;
    } else delete c[kind];
    this.custom = c;
    if (this.opts.configFile) {
      await mkdir(dirname(this.opts.configFile), { recursive: true });
      await writeFile(this.opts.configFile, JSON.stringify(c), 'utf8');
    }
    return this.status();
  }

  // ───────────── Unity editors ─────────────

  private unityHubDirs(): string[] {
    if (this.opts.unityHubDirs) return this.opts.unityHubDirs;
    const e = this.env;
    const dirs =
      this.platform === 'win32'
        ? [e.ProgramFiles, e['ProgramFiles(x86)']]
            .filter(Boolean)
            .map((p) => join(p!, 'Unity', 'Hub', 'Editor'))
        : this.platform === 'darwin'
          ? ['/Applications/Unity/Hub/Editor']
          : [join(this.home, 'Unity', 'Hub', 'Editor')];
    // Unity Hub → Preferences → Installs location.
    const hubCfg =
      this.platform === 'win32'
        ? join(e.APPDATA ?? join(this.home, 'AppData', 'Roaming'), 'UnityHub')
        : this.platform === 'darwin'
          ? join(this.home, 'Library', 'Application Support', 'UnityHub')
          : join(this.home, '.config', 'UnityHub');
    try {
      const p = JSON.parse(readFileSync(join(hubCfg, 'secondaryInstallPath.json'), 'utf8'));
      if (typeof p === 'string' && p) dirs.unshift(p);
    } catch {
      /* default location only */
    }
    return dirs;
  }

  private unityExeIn(versionDir: string): string {
    return this.platform === 'win32'
      ? join(versionDir, 'Editor', 'Unity.exe')
      : this.platform === 'darwin'
        ? join(versionDir, 'Unity.app', 'Contents', 'MacOS', 'Unity')
        : join(versionDir, 'Editor', 'Unity');
  }

  private unityVersionOf(exe: string): string {
    const parts = exe.replace(/\\/g, '/').split('/');
    return [...parts].reverse().find((s) => UNITY_VER.test(s)) ?? '';
  }

  /** Unity editors: Unity Hub's, $ZINARIX_UNITY and the one the user picked. */
  unityEditors(): EngineInstall[] {
    const out: EngineInstall[] = [];
    const add = (path: string, source: EngineInstall['source']) => {
      if (!existsSync(path) || out.some((x) => x.path === path)) return;
      out.push({ kind: 'unity', version: this.unityVersionOf(path) || '?', path, source });
    };
    const c = this.config();
    if (c.unity) add(c.unity, 'custom');
    if (this.env.ZINARIX_UNITY) add(this.env.ZINARIX_UNITY, 'env');
    for (const b of this.unityHubDirs()) {
      let vs: string[] = [];
      try {
        vs = readdirSync(b);
      } catch {
        continue;
      }
      for (const v of vs) add(this.unityExeIn(join(b, v)), 'hub');
    }
    return out;
  }

  // ───────────── Unreal engines ─────────────

  private unrealAt(
    root: string,
    source: EngineInstall['source'],
    id?: string,
  ): EngineInstall | null {
    let text = '';
    try {
      text = readFileSync(join(root, 'Engine', 'Build', 'Build.version'), 'utf8');
    } catch {
      return null;
    }
    const version = parseBuildVersion(text) || /UE_(\d+\.\d+)/.exec(root)?.[1] || '?';
    return { kind: 'unreal', version, path: root, source, ...(id ? { id } : {}) };
  }

  private async sourceBuilds(): Promise<Record<string, string>> {
    if (this.regCache) return this.regCache;
    let map: Record<string, string> = {};
    if (this.platform === 'win32') {
      const q =
        this.opts.regBuilds ??
        (() =>
          new Promise<string>((ok) =>
            execFile(
              'reg',
              ['query', 'HKCU\\Software\\Epic Games\\Unreal Engine\\Builds'],
              { windowsHide: true, timeout: 5000 },
              (_e, out) => ok(out ?? ''),
            ),
          ));
      map = parseRegBuilds(await q().catch(() => ''));
    } else {
      const ini =
        this.platform === 'darwin'
          ? join(this.home, 'Library', 'Application Support', 'Epic', 'UnrealEngine', 'Install.ini')
          : join(this.home, '.config', 'Epic', 'UnrealEngine', 'Install.ini');
      map = parseInstallIni(await readFile(ini, 'utf8').catch(() => ''));
    }
    return (this.regCache = map);
  }

  /** Unreal engines: the Epic launcher's, source builds, $ZINARIX_UNREAL and the user's pick. */
  async unrealEngines(): Promise<EngineInstall[]> {
    const out: EngineInstall[] = [];
    const add = (root: string, source: EngineInstall['source'], id?: string) => {
      const norm = root.replace(/[\\/]+$/, '');
      if (out.some((x) => x.path.toLowerCase() === norm.toLowerCase())) return;
      const e = this.unrealAt(norm, source, id);
      if (e) out.push(e);
    };
    const c = this.config();
    if (c.unreal) add(c.unreal, 'custom');
    if (this.env.ZINARIX_UNREAL) add(this.env.ZINARIX_UNREAL, 'env');
    const e = this.env;
    const launcherDat =
      this.platform === 'win32'
        ? join(
            e.ProgramData ?? 'C:\\ProgramData',
            'Epic',
            'UnrealEngineLauncher',
            'LauncherInstalled.dat',
          )
        : join(
            this.home,
            'Library',
            'Application Support',
            'Epic',
            'UnrealEngineLauncher',
            'LauncherInstalled.dat',
          );
    if (!this.opts.unrealDirs)
      for (const x of parseLauncherInstalled(await readFile(launcherDat, 'utf8').catch(() => '')))
        add(x.path, 'launcher');
    for (const [id, root] of Object.entries(await this.sourceBuilds())) add(root, 'registry', id);
    const dirs =
      this.opts.unrealDirs ??
      (this.platform === 'win32'
        ? [e.ProgramFiles, e['ProgramFiles(x86)']]
            .filter(Boolean)
            .map((p) => join(p!, 'Epic Games'))
        : this.platform === 'darwin'
          ? ['/Users/Shared/Epic Games']
          : [this.home, join(this.home, 'Epic Games')]);
    for (const d of dirs) {
      let names: string[] = [];
      try {
        names = readdirSync(d);
      } catch {
        continue;
      }
      for (const n of names) if (/^(UE_\d|UnrealEngine)/i.test(n)) add(join(d, n), 'default');
    }
    return out;
  }

  /** UnrealBuildTool / AutomationTool of an engine (UE5 layout first, then UE4). */
  unrealTool(root: string, tool: 'UnrealBuildTool' | 'AutomationTool'): string | null {
    const dn = join(root, 'Engine', 'Binaries', 'DotNET');
    for (const p of [join(dn, tool, this.exe(tool)), join(dn, this.exe(tool))])
      if (existsSync(p)) return p;
    return null;
  }

  async status(): Promise<EngineStatus> {
    return { unity: this.unityEditors(), unreal: await this.unrealEngines() };
  }

  // ───────────── open ─────────────

  /** Opens a Unity project with its editor version (or the closest one installed). */
  openUnity(root: string, p: OtherEngineProject): string {
    if (!validProjectDir(p.dir)) throw new Error('Carpeta no válida.');
    const m = matchEngine(this.unityEditors(), p.version);
    if (!m) throw new Error('No encontré Unity instalado con Unity Hub.');
    const { file, args } = this.launchOf(m.install.path, [
      '-projectPath',
      p.dir ? join(root, p.dir) : root,
    ]);
    const c = spawn(file, args, { detached: true, stdio: 'ignore' });
    c.on('error', () => undefined);
    c.unref();
    return m.install.path;
  }

  private launchOf(file: string, args: string[]) {
    return this.opts.launch ? this.opts.launch(file, args) : { file, args };
  }

  // ───────────── build ─────────────

  isRunning(key: string): boolean {
    return this.runs.has(key);
  }

  stop(key: string): boolean {
    const r = this.runs.get(key);
    if (!r) return false;
    r.stopped = true;
    killTree(r.proc, this.platform);
    return true;
  }

  /**
   * Checks (compiles) or builds a Unity / Unreal project. onData gets the log as it comes.
   * The result has the errors with file:line (relative to the project), hints for setup
   * problems and, for a build, where the game went (relative to the open folder).
   */
  async build(
    key: string,
    root: string,
    p: OtherEngineProject,
    opts: EngineBuildOptions,
    onData?: (chunk: string) => void,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<EngineBuildResult> {
    if (!validProjectDir(p.dir)) throw new Error('Carpeta no válida.');
    if (this.runs.has(key)) throw new Error('Ya hay una compilación en curso para ese proyecto.');
    const target = opts.action === 'build' ? (opts.target ?? hostTarget(this.platform)) : undefined;
    if (target && !ENGINE_TARGETS_OF[p.kind].includes(target))
      throw new Error(
        `${p.kind === 'unity' ? 'Unity' : 'Unreal'} no compila para "${target}" desde aquí.`,
      );
    const projAbs = p.dir ? join(root, p.dir) : root;
    return p.kind === 'unity'
      ? this.buildUnity(key, projAbs, p, { ...opts, target }, onData, signal, timeoutMs)
      : this.buildUnreal(key, projAbs, p, { ...opts, target }, onData, signal, timeoutMs);
  }

  private async buildUnity(
    key: string,
    projAbs: string,
    p: OtherEngineProject,
    opts: EngineBuildOptions,
    onData?: (chunk: string) => void,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<EngineBuildResult> {
    if (!existsSync(join(projAbs, 'Assets')) || !existsSync(join(projAbs, 'ProjectSettings')))
      throw new Error(
        'Esa carpeta no es un proyecto de Unity (faltan Assets/ o ProjectSettings/).',
      );
    const m = matchEngine(this.unityEditors(), p.version);
    if (!m)
      throw new Error(
        `No encontré Unity instalado${p.version ? ` (el proyecto usa ${p.version})` : ''}. Instálalo con Unity Hub o elige Unity.exe en Más → Juegos.`,
      );
    const temp = join(projAbs, 'Assets', UNITY_TEMP_DIR);
    const cleanTemp = () =>
      Promise.all([
        rm(temp, { recursive: true, force: true }),
        rm(`${temp}.meta`, { force: true }),
      ]).catch(() => undefined);
    // A build that was interrupted may have left the script: never ship it in a game.
    await cleanTemp();
    let outRel: string | undefined;
    let outAbs: string | undefined;
    if (opts.action === 'build') {
      outRel = unityOutRel(opts.target!, p.name);
      outAbs = join(projAbs, outRel);
      await mkdir(dirname(outAbs), { recursive: true });
      await mkdir(join(temp, 'Editor'), { recursive: true });
      await writeFile(join(temp, 'Editor', 'ZinarixBuild.cs'), UNITY_BUILD_CS, 'utf8');
    }
    const hints: string[] = [];
    if (!m.exact)
      hints.push(
        `El proyecto es de Unity ${p.version || '?'} y usé Unity ${m.install.version}: abrirlo con otra versión puede actualizar el proyecto. Instala la ${p.version} en Unity Hub para usar la misma.`,
      );
    try {
      const run = await this.spawnLog(
        key,
        m.install.path,
        unityArgs(projAbs, opts, outAbs),
        projAbs,
        onData,
        signal,
        timeoutMs ?? (opts.action === 'check' ? CHECK_TIMEOUT : BUILD_TIMEOUT),
      );
      const problems = parseEngineLog(run.log, projAbs);
      const summary = opts.action === 'build' ? parseUnityResult(run.log) : null;
      const compileErrors = problems.some((x) => x.severity === 'error');
      const ok =
        !run.stopped &&
        run.code === 0 &&
        !compileErrors &&
        (opts.action === 'check' || summary?.result === 'Succeeded');
      return {
        ok,
        action: opts.action,
        kind: 'unity',
        target: opts.target,
        exitCode: run.code,
        seconds: run.seconds,
        problems,
        output: tail(run.log),
        ...(ok && outRel ? { outPath: join(p.dir, outRel).replace(/\\/g, '/') } : {}),
        engine: `Unity ${m.install.version}`,
        hints: [...hints, ...engineHints(run.log, 'unity')],
        stopped: run.stopped,
        ...(summary
          ? {
              note: `Build: ${summary.result}, ${summary.errors} errors, ${summary.warnings} warnings, ${(summary.size / 1048576).toFixed(1)} MB.`,
            }
          : {}),
      };
    } finally {
      await cleanTemp();
    }
  }

  private async buildUnreal(
    key: string,
    projAbs: string,
    p: OtherEngineProject,
    opts: EngineBuildOptions,
    onData?: (chunk: string) => void,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<EngineBuildResult> {
    const file = p.file ?? readdirSync(projAbs).find((f) => f.toLowerCase().endsWith('.uproject'));
    if (!file || basename(file) !== file || !existsSync(join(projAbs, file)))
      throw new Error('No encontré el .uproject del proyecto.');
    const uproject = join(projAbs, file);
    const info = parseUproject(await readFile(uproject, 'utf8').catch(() => ''));
    const cpp = info.modules.length > 0 || existsSync(join(projAbs, 'Source'));
    const m = matchEngine(await this.unrealEngines(), info.engine || p.version);
    if (!m)
      throw new Error(
        `No encontré Unreal Engine instalado${p.version ? ` (el proyecto usa ${p.version})` : ''}. Instálalo con el Epic Games Launcher o elige su carpeta en Más → Juegos.`,
      );
    const engine = `Unreal ${m.install.version}`;
    const hints: string[] = [];
    if (!m.exact)
      hints.push(
        `El proyecto es de Unreal ${info.engine || '?'} y usé ${engine}: compilarlo con otra versión puede convertir el proyecto.`,
      );
    const t = opts.target ?? hostTarget(this.platform);
    if (opts.action === 'build' && !unrealPlatform(t))
      throw new Error(`Unreal no compila para "${t}".`);
    if ((t === 'ios' || t === 'mac') && this.platform !== 'darwin' && opts.action === 'build')
      throw new Error('Para compilar para Mac o iPhone con Unreal hace falta una Mac.');
    if (t === 'windows' && this.platform !== 'win32' && opts.action === 'build')
      throw new Error('Para compilar para Windows con Unreal hace falta Windows.');
    const name = file.replace(/\.uproject$/i, '');
    if (opts.action === 'check' && !cpp)
      return {
        ok: true,
        action: 'check',
        kind: 'unreal',
        exitCode: 0,
        seconds: 0,
        problems: [],
        output: '',
        engine,
        hints,
        stopped: false,
        note: 'Proyecto solo de Blueprints: no tiene C++ que compilar. "Compilar juego" lo cocina y empaqueta, y revisa los Blueprints al hacerlo.',
      };
    const tool = this.unrealTool(
      m.install.path,
      opts.action === 'check' ? 'UnrealBuildTool' : 'AutomationTool',
    );
    if (!tool)
      throw new Error(
        `No encontré ${opts.action === 'check' ? 'UnrealBuildTool' : 'AutomationTool'} en ${m.install.path}. ¿Es una instalación completa de Unreal?`,
      );
    let args: string[];
    let outRel: string | undefined;
    if (opts.action === 'check') {
      const editorTarget = editorTargetName(projAbs) ?? `${name}Editor`;
      args = unrealCompileArgs(uproject, name, hostTarget(this.platform));
      args[0] = editorTarget;
    } else {
      outRel = unrealOutRel(t);
      const archive = join(projAbs, outRel);
      await mkdir(archive, { recursive: true });
      args = unrealPackageArgs(uproject, { ...opts, target: t, cpp }, archive);
    }
    const run = await this.spawnLog(
      key,
      tool,
      args,
      projAbs,
      onData,
      signal,
      timeoutMs ?? (opts.action === 'check' ? CHECK_TIMEOUT : BUILD_TIMEOUT),
    );
    const problems = parseEngineLog(run.log, projAbs);
    const ok = !run.stopped && run.code === 0;
    return {
      ok,
      action: opts.action,
      kind: 'unreal',
      target: opts.action === 'build' ? t : undefined,
      exitCode: run.code,
      seconds: run.seconds,
      problems,
      output: tail(run.log),
      ...(ok && outRel ? { outPath: join(p.dir, outRel).replace(/\\/g, '/') } : {}),
      engine,
      hints: [...hints, ...engineHints(run.log, 'unreal')],
      stopped: run.stopped,
      ...(cpp ? {} : { note: 'Proyecto solo de Blueprints (sin C++).' }),
    };
  }

  private spawnLog(
    key: string,
    exe: string,
    args: string[],
    cwd: string,
    onData?: (chunk: string) => void,
    signal?: AbortSignal,
    timeoutMs = BUILD_TIMEOUT,
  ): Promise<{ code: number | null; log: string; seconds: number; stopped: boolean }> {
    const t0 = Date.now();
    return new Promise((ok, fail) => {
      const { file, args: a } = this.launchOf(exe, args);
      let proc: ChildProcess;
      try {
        proc = spawn(file, a, {
          cwd,
          env: { ...childEnv(this.env), DOTNET_CLI_TELEMETRY_OPTOUT: '1', UE_NOTIFY: '0' },
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        fail(e as Error);
        return;
      }
      const entry = { proc, stopped: false };
      this.runs.set(key, entry);
      let log = '';
      const take = (b: Buffer) => {
        const s = b.toString('utf8');
        log += s;
        if (log.length > LOG_KEEP) log = log.slice(log.length - LOG_KEEP);
        onData?.(s);
      };
      proc.stdout!.on('data', take);
      proc.stderr!.on('data', take);
      const timer = setTimeout(() => {
        entry.stopped = true;
        log += `\n[Zinarix] Time limit (${Math.round(timeoutMs / 60_000)} min): stopped.\n`;
        killTree(proc, this.platform);
      }, timeoutMs);
      const onAbort = () => {
        entry.stopped = true;
        killTree(proc, this.platform);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      let done = false;
      const end = (code: number | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.runs.delete(key);
        ok({
          code,
          log,
          seconds: Math.round((Date.now() - t0) / 100) / 10,
          stopped: entry.stopped,
        });
      };
      proc.on('error', (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.runs.delete(key);
        fail(new Error(`No pude ejecutar ${basename(exe)}: ${e.message}`));
      });
      proc.on('close', (code) => end(code));
    });
  }

  dispose(): void {
    for (const r of this.runs.values()) killTree(r.proc, this.platform);
    this.runs.clear();
  }
}

/** The editor Target.cs of an Unreal C++ project (Source/<X>Editor.Target.cs) → "<X>Editor". */
function editorTargetName(projAbs: string): string | null {
  try {
    const f = readdirSync(join(projAbs, 'Source')).find((n) => /Editor\.Target\.cs$/i.test(n));
    return f ? f.replace(/\.Target\.cs$/i, '') : null;
  } catch {
    return null;
  }
}

function tail(s: string): string {
  return s.length > OUT_TAIL ? s.slice(s.length - OUT_TAIL) : s;
}

/** Unity and Unreal start helper processes (shader compilers, the C++ compiler): stop them all. */
function killTree(proc: ChildProcess, platform: NodeJS.Platform): void {
  if (platform === 'win32' && proc.pid)
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () =>
      proc.kill(),
    );
  else proc.kill('SIGTERM');
}
